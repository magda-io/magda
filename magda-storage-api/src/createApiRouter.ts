import express, { Request, Response } from "express";
import { readFileSync } from "node:fs";
import { require } from "@magda/esm-utils";
import MagdaMinioClient from "./MagdaMinioClient.js";
import { MAX_PARTS, MIN_PART_SIZE } from "./multipartLimits.js";
const { fileParser } = require("express-multipart-file-parser");
const bytes = require("bytes");
import { getUserId } from "magda-typescript-common/src/authorization-api/authMiddleware.js";
import AuthorizedRegistryClient from "magda-typescript-common/src/registry/AuthorizedRegistryClient.js";
import AuthDecisionQueryClient from "magda-typescript-common/src/opa/AuthDecisionQueryClient.js";
import {
    requireStorageBucketPermission,
    requireStorageObjectPermission
} from "./storageAuthMiddlewares.js";
import {
    StorageBucketMetaData,
    StorageObjectMetaData,
    OBJECT_OWNER_ID_META_KEY
} from "./common.js";
import ServerError from "magda-typescript-common/src/ServerError.js";
import { isValidS3ObjectKey } from "magda-typescript-common/src/getStorageUrl.js";
import { parseRangeHeader } from "./rangeHeader.js";
import registerMultipartRoutes from "./registerMultipartRoutes.js";
import { uploadTokenLifetimeSeconds } from "./multipartToken.js";
/** This storage API's version, from its package.json (next to `src`/`dist`). */
const VERSION: string = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8")
).version;

export interface ApiRouterOptions {
    registryClient: AuthorizedRegistryClient;
    objectStoreClient: MagdaMinioClient;
    jwtSecret: string;
    tenantId: number;
    uploadLimit: string;
    authDecisionClient: AuthDecisionQueryClient;
    autoCreateBuckets: boolean;
    defaultBuckets: string[];
    /** The bucket dataset files are stored in (`global.defaultDatasetBucket`). */
    defaultDatasetBucket: string;
    recommendedPartSize: string;
    maxPartSize: string;
    multipartUploadExpiry: string;
    incompleteUploadExpiryDays: number;
}

interface FileRequest extends Request {
    files?: {
        fieldname: string;
        originalname: string;
        encoding: string;
        mimetype: string;
        buffer: Buffer;
    }[];
}

export default function createApiRouter(options: ApiRouterOptions) {
    const router: express.Router = express.Router();
    let hasDefaultBucketsCreated = false;

    async function initialization() {
        try {
            if (options.autoCreateBuckets) {
                console.info("Ensuring that default buckets exist...");

                for (const bucket of options.defaultBuckets) {
                    console.info(`Creating default bucket ${bucket}`);
                    await options.objectStoreClient.createBucket(bucket);
                    await options.objectStoreClient.ensureIncompleteUploadExpiryRule(
                        bucket,
                        options.incompleteUploadExpiryDays
                    );
                }
                console.info("Finished creating default buckets");
            } else {
                console.info(
                    "Skipping creation of default buckets. (autoCreateBuckets: false)"
                );
            }
            hasDefaultBucketsCreated = true;
        } catch (e) {
            console.log("Failed to create default buckets...");
            throw e;
        }
    }

    initialization().catch((e) => {
        console.error(e);
        console.log("Initialization Failed! Exiting now...");
        process.exit(1);
    });

    // Every object download is access-checked, so its response (and any
    // error) depends on who asks: only the requester's own browser may keep
    // it, and must check with us before reusing it.
    router.use((req, res, next) => {
        if (req.method === "GET" || req.method === "HEAD") {
            res.setHeader("Cache-Control", "private, no-cache");
        }
        next();
    });

    // Liveness probe
    router.get("/status/live", function (_req, res) {
        res.status(200).send("OK");
    });

    // Readiness probe
    router.get("/status/ready", function (_req, res) {
        if (hasDefaultBucketsCreated) {
            res.status(200).send("OK");
        } else {
            res.status(503).send("Default buckets are yet to created.");
        }
    });

    /**
     * @apiGroup Storage
     *
     * @api {get} /v0/storage/config Get the storage configuration
     *
     * @apiDescription Returns this storage API's version, the bucket that
     * dataset files are stored in, the upload size limits and how long uploads
     * may take. Records refer to dataset files as
     * `magda://storage-api/{datasetId}/{distributionId}/{fileName}`, which
     * doesn't name the bucket: clients such as `mgd` use `defaultDatasetBucket`
     * to resolve it. `version` is the storage API's package version. Needs no
     * authentication.
     *
     * `defaultBuckets` lists the buckets this API creates on startup when
     * `autoCreateBuckets` is on. It isn't a list of every bucket: buckets can be
     * created in other ways, and none is created when `autoCreateBuckets` is
     * off.
     *
     * Sizes are given as configured and in bytes. A multipart upload has at
     * most `maxParts` parts, each at most `maxPartSizeBytes` and, except the
     * last, at least `minPartSizeBytes`. `multipartUploadExpiry` is
     * how long a multipart upload session (its `uploadId`) stays valid, as
     * configured and in seconds (null if it isn't a valid expiry).
     * `incompleteUploadExpiryDays` is when the bucket lifecycle rule removes
     * an unfinished multipart upload. `autoCreateBuckets` says whether this
     * API creates `defaultBuckets` on startup.
     *
     * @apiSuccessExample {json} 200
     *    {
     *        "version": "8.0.0",
     *        "defaultDatasetBucket": "magda-datasets",
     *        "defaultBuckets": ["magda-datasets"],
     *        "uploadLimit": "100mb",
     *        "uploadLimitBytes": 104857600,
     *        "recommendedPartSize": "16mb",
     *        "recommendedPartSizeBytes": 16777216,
     *        "maxPartSize": "64mb",
     *        "maxPartSizeBytes": 67108864,
     *        "minPartSizeBytes": 5242880,
     *        "maxParts": 10000,
     *        "multipartUploadExpiry": "24h",
     *        "multipartUploadExpirySeconds": 86400,
     *        "incompleteUploadExpiryDays": 7,
     *        "autoCreateBuckets": true
     *    }
     */
    router.get("/config", function (_req, res) {
        res.status(200).json({
            version: VERSION,
            defaultDatasetBucket: options.defaultDatasetBucket,
            defaultBuckets: options.defaultBuckets,
            uploadLimit: options.uploadLimit,
            uploadLimitBytes: bytes(options.uploadLimit),
            recommendedPartSize: options.recommendedPartSize,
            recommendedPartSizeBytes: bytes(options.recommendedPartSize),
            maxPartSize: options.maxPartSize,
            maxPartSizeBytes: bytes(options.maxPartSize),
            minPartSizeBytes: MIN_PART_SIZE,
            maxParts: MAX_PARTS,
            multipartUploadExpiry: options.multipartUploadExpiry,
            multipartUploadExpirySeconds: uploadTokenLifetimeSeconds(
                options.multipartUploadExpiry
            ),
            incompleteUploadExpiryDays: options.incompleteUploadExpiryDays,
            autoCreateBuckets: options.autoCreateBuckets
        });
    });

    // Multipart upload routes MUST be registered before the global body parsers
    // (so the part route controls its own body parsing) and before the generic
    // `/:bucket/*` routes (so `multipart` isn't matched as a bucket name).
    registerMultipartRoutes(router, options);

    // JSON files are interpreted as text
    router.use(
        express.text({
            type: ["text/*", "application/json"],
            limit: options.uploadLimit
        })
    );
    router.use(
        express.raw({
            type: ["image/*", "application/octet-stream"],
            limit: options.uploadLimit
        })
    );

    /**
     * @apiGroup Storage
     *
     * @api {put} /v0/storage/buckets/{bucketid} Request to create a new bucket
     *
     * @apiDescription Creates a new bucket with a specified name.
     *
     * @apiParam (Path) {string} bucketid The name of the bucket to be created
     * @apiParam (body) {string} [orgUnitId] (Optional) The id of the orgUnit that the bucket belongs to.
     * @apiParamExample {json} Request-Example:
     *     {
     *        "orgUnitId": "1e8aca17-2615-4cdf-91ec-f877cf9e6bdc"
     *     }
     *
     * @apiSuccessExample {json} 201
     *    {
     *        "message":"Bucket my-bucket created successfully in unspecified-region 🎉"
     *    }
     *
     * @apiSuccessExample {json} 201
     *    {
     *        "message": "Bucket my-bucket already exists 👍"
     *    }
     * @apiErrorExample {json} 500
     *    {
     *        "message": "Bucket creation failed. This has been logged and we are looking into this."
     *    }
     */
    router.put(
        "/buckets/:bucketid",
        getUserId(options.jwtSecret),
        requireStorageBucketPermission(
            options.authDecisionClient,
            options.objectStoreClient,
            "storage/bucket/create",
            async (req: Request, res: Response) => req?.params?.bucketid,
            async (req: Request, res: Response) => {
                const metaData: StorageBucketMetaData = {
                    region: options.objectStoreClient.region,
                    ownerId: res?.locals?.userId,
                    orgUnitId: req?.body?.orgUnitId
                };
                return metaData;
            }
        ),
        async function (req, res) {
            try {
                const bucketId = req.params.bucketid;
                if (!bucketId) {
                    return res
                        .status(400)
                        .send(
                            "Please specify a bucket name in the request URL."
                        );
                }

                const encodedBucketname = bucketId; //encodeURIComponent(bucketId);
                const createBucketRes = await options.objectStoreClient.createBucket(
                    encodedBucketname
                );
                await options.objectStoreClient.ensureIncompleteUploadExpiryRule(
                    encodedBucketname,
                    options.incompleteUploadExpiryDays
                );
                return res.status(201).send({
                    message: createBucketRes.message
                });
            } catch (err) {
                console.error(err);
                return res.status(500).send({
                    message:
                        "Bucket creation failed. This has been logged and we are looking into this."
                });
            }
        }
    );

    /**
     * @apiDefine Storage Storage API
     */

    /**
     * @apiGroup Storage
     *
     * @api {get} /v0/storage/{bucket}/{path} Request to download an object in {bucket} at path {path}
     *
     * @apiDescription Downloads an object.
     *
     * Supports HTTP range requests. The response always advertises an
     * `Accept-Ranges: bytes` header. When the request carries a `Range` header
     * with a single satisfiable byte range (e.g. `bytes=0-1023`, `bytes=1024-`,
     * or `bytes=-512`), the response is `206 Partial Content` containing only the
     * requested bytes plus a `Content-Range: bytes {start}-{end}/{size}` header —
     * enabling resumable and seekable downloads of large objects. A request with
     * no `Range` header returns the full object with `200`. Only a single range is
     * supported (multipart/byteranges responses are not returned).
     *
     * Please note:
     * Besides users have `storage/object/read` permission, a user also has access to a file when:
     * - the file is associated with a record
     * - the user has `object/record/read` permission to an existing record.
     *
     * @apiParam (Request path) {string} bucket The name of the bucket under which the requested object is
     * @apiParam (Request path) {string} path The name of the object being requested
     * @apiParam (Request header) {string} [Range] Optional single byte range (e.g. `bytes=0-1023`). When present and satisfiable, the response is `206 Partial Content`.
     *
     * @apiSuccessExample {binary} 200
     *      <Full contents of the file. Response includes `Accept-Ranges: bytes`.>
     *
     * @apiSuccessExample {binary} 206
     *      <Requested byte range of the file. Response includes `Content-Range: bytes {start}-{end}/{size}`.>
     *
     * @apiErrorExample {text} 404
     *      "Cannot locate storage object: {bucket}/{path}"
     *
     * @apiErrorExample {text} 416
     *      (Requested range not satisfiable. Empty body; the `Content-Range` response header reports the total object size.)
     *
     * @apiErrorExample {text} 500
     *      "Unknown error"
     */
    router.get(
        "/:bucket/*",
        requireStorageObjectPermission(
            options.authDecisionClient,
            options.registryClient,
            options.objectStoreClient,
            "storage/object/read",
            // bucket name
            async (req: Request, res: Response) => req?.params?.bucket,
            // object id / path
            async (req: Request, res: Response) => req?.params?.[0],
            undefined,
            (req, res, next) => {
                // when storage object not exist
                res.status(404).send(
                    `Cannot locate storage object: ${req.params.bucket}/${req.params[0]}`
                );
            }
        ),
        async function (req, res) {
            const path = req.params[0];
            const bucket = req.params.bucket;
            const encodeBucketname = encodeURIComponent(bucket);

            try {
                const object = options.objectStoreClient.getFile(
                    encodeBucketname,
                    path
                );

                const headers = await object.headers();

                const rawContentLength = headers["Content-Length"];
                const totalSize =
                    typeof rawContentLength === "number"
                        ? rawContentLength
                        : parseInt(rawContentLength as any, 10);

                res.setHeader("Accept-Ranges", "bytes");

                // copy through all headers except Content-Length (set per
                // response type) and the Cache-Control stored with the
                // object (the uploader's choice: set for all responses above)
                if (typeof headers === "object") {
                    Object.keys(headers).forEach((headerName) => {
                        const value = headers[headerName];
                        if (
                            typeof value !== "undefined" &&
                            headerName !== "Content-Length" &&
                            headerName.toLowerCase() !== "cache-control"
                        ) {
                            res.setHeader(headerName, value as any);
                        }
                    });
                }

                const parsedRange = parseRangeHeader(
                    req.headers.range,
                    totalSize
                );

                if (parsedRange === "invalid") {
                    res.setHeader("Content-Range", `bytes */${totalSize}`);
                    res.status(416).end();
                    return;
                }

                if (parsedRange) {
                    const { start, end } = parsedRange;
                    const chunkLength = end - start + 1;
                    res.status(206);
                    res.setHeader(
                        "Content-Range",
                        `bytes ${start}-${end}/${totalSize}`
                    );
                    res.setHeader("Content-Length", chunkLength);
                    const stream = await options.objectStoreClient.getPartialObject(
                        encodeBucketname,
                        path,
                        start,
                        chunkLength
                    );
                    stream.on("error", (_e: any) => {
                        if (!res.headersSent) {
                            res.status(500);
                        }
                        res.end();
                    });
                    stream.pipe(res);
                    return;
                }

                // no range → full object
                if (!isNaN(totalSize)) {
                    res.setHeader("Content-Length", totalSize);
                }
                const stream = await object.createStream();
                if (stream) {
                    stream.on("error", (_e: any) => {
                        res.status(500).send("Unknown error");
                    });
                    stream.pipe(res);
                } else {
                    throw new ServerError("Failed to create stream.", 500);
                }
            } catch (e) {
                if (e instanceof ServerError) {
                    res.status(e.statusCode).send(e.message);
                } else {
                    res.status(500).send(`Failed to get storage object: ${e}`);
                }
            }
        }
    );

    /**
     * @apiGroup Storage
     *
     * @api {post} /v0/storage/upload/{bucket}/{path} Request to upload a file to {bucket}, in the directory {path}
     *
     *
     * @apiDescription Uploads a object (file) as "form post"
     * Please note:
     * Besides users have `storage/object/upload` permission, a user also has access to a file when:
     * - the file is associated with a record
     * - the user has `object/record/update` or `object/record/create` permission to an existing record.
     *
     * The uploader becomes the owner of a new object. When the upload replaces an existing object, the existing object's owner is kept.
     *
     * @apiParam (Request body) {File[]} a list of file attachment. Please note: we only allow one file to be uploaded for one API call
     * @apiParam (Request path) {string} bucket The name of the bucket to which to upload to
     * @apiParam (Request path) {string} path The path in the bucket to put the file in
     * @apiParam (Request query) {string} recordId A record id to associate this file with - a user will only
     *      be allowed to access this file if they're also allowed to access the associated record. Should be
     *      url encoded.
     *
     * @apiSuccessExample {string} 200 Successfully uploaded 2 files.
     * {
     *      "etag": "cafbab71cd98120b777799598f0d4808-1",
     *      "versionId": "xxx-xxx-323x-xx-xx33"
     * }
     *
     * @apiErrorExample {string} 500
     *      Internal server error.
     */
    router.post(
        "/upload/:bucket*",
        getUserId(options.jwtSecret),
        fileParser({ rawBodyOptions: { limit: options.uploadLimit } }),
        requireStorageObjectPermission(
            options.authDecisionClient,
            options.registryClient,
            options.objectStoreClient,
            "storage/object/upload",
            // retrieve bucket name
            async (req: Request, res: Response) => req?.params?.bucket,
            // retrieve object id / path
            async (req: FileRequest, res: Response) => {
                if (!req?.files?.length) {
                    throw new ServerError(
                        "Cannot locate any files in request body",
                        400
                    );
                }
                const rawPath = req.params[0] as string;
                const pathNoLeadingSlash = rawPath.startsWith("/")
                    ? rawPath.slice(1)
                    : rawPath;
                const path = pathNoLeadingSlash.endsWith("/")
                    ? pathNoLeadingSlash.slice(pathNoLeadingSlash.length - 1)
                    : pathNoLeadingSlash;

                const file = req.files[0];

                const fileid = file.originalname;
                const fullPath = path !== "" ? path + "/" + fileid : fileid;

                if (!isValidS3ObjectKey(fullPath)) {
                    throw new ServerError(
                        `object key: ${fullPath} is not valid storage object key.`,
                        400
                    );
                }

                res.locals.objectName = fullPath;

                return fullPath;
            },
            // create auth decision context data
            async (req: FileRequest, res: Response) => {
                if (!req?.files?.length) {
                    throw new ServerError(
                        "Cannot locate any files in request body",
                        400
                    );
                }
                if (req.files.length > 1) {
                    throw new ServerError(
                        "Only one file is allowed to be upload for one API call",
                        400
                    );
                }
                const file = req.files[0];
                const metaData: StorageObjectMetaData = {
                    recordId: req?.query?.recordId as string,
                    contentType: file.mimetype,
                    cacheControl: req?.headers?.["cache-control"] as string,
                    ownerId: res?.locals?.userId,
                    orgUnitId: req?.query?.orgUnitId as string
                };
                metaData.size = file.buffer.length;
                return metaData;
            }
        ),
        async (req: FileRequest, res: Response) => {
            try {
                const recordId = res?.locals?.storageObjectRecordId as
                    | string
                    | undefined;

                const bucket = req.params.bucket;
                const encodeBucketname = encodeURIComponent(bucket);

                const file = req.files[0];
                const metaData: any = {
                    "Content-Type": file.mimetype,
                    "Content-Length": file.buffer.length
                };
                if (recordId) {
                    metaData["magda-record-id"] = recordId;
                }
                if (res?.locals?.storageObjectOwnerId) {
                    metaData[OBJECT_OWNER_ID_META_KEY] =
                        res.locals.storageObjectOwnerId;
                }
                if (req?.query?.orgUnitId) {
                    metaData["magda-org-unit-id"] = req.query.orgUnitId;
                }
                if (req?.headers?.["cache-control"]) {
                    metaData["Cache-Control"] = req.headers["cache-control"];
                }

                const uploadInfo = await options.objectStoreClient.putFile(
                    encodeBucketname,
                    res.locals.objectName,
                    file.buffer,
                    metaData
                );

                res.status(200).send(uploadInfo);
            } catch (e) {
                if (e instanceof ServerError) {
                    res.status(e.statusCode).send(e.message);
                } else {
                    res.status(500).send("Failed to upload file: " + e);
                }
            }
        }
    );

    /**
     * @apiGroup Storage
     *
     * @api {put} /v0/storage/{bucket}/{filePath}?{recordId} Request to upload an object to {bucket} with name {filePath}
     *
     * @apiDescription Uploads an object.
     * Please note:
     * Besides users have `storage/object/upload` permission, a user also has access to a file when:
     * - the file is associated with a record
     * - the user has `object/record/update` or `object/record/create` permission to an existing record.
     *
     * The uploader becomes the owner of a new object. When the upload replaces an existing object, the existing object's owner is kept.
     *
     * @apiParam (Request path) {string} bucket The name of the bucket to which to upload to
     * @apiParam (Request path) {string} filePath The path of the file to delete
     * @apiParam (Request query) {string} recordId A record id to associate this file with - a user will only
     *      be allowed to access this file if they're also allowed to access the associated record. Should be
     *      url encoded.
     * @apiParam (Request query) {string} [orgUnitId] (Optional) The id of the orgUnit that the bucket belongs to.
     *
     * @apiSuccessExample {json} 200
     *    {
     *        "message":"File uploaded successfully",
     *        "etag":"edd88378a7900bf663a5fa386386b585-1",
     *        "versionId": "xxxxxxxx"
     *    }
     *
     * @apiErrorExample {json} 400
     *    {
     *        "message":"No content.",
     *    }
     *
     * @apiErrorExample {json} 500
     *    {
     *        "message":"Encountered error while uploading file. This has been logged and we are looking into this."
     *    }
     */
    router.put(
        "/:bucket/*",
        getUserId(options.jwtSecret),
        requireStorageObjectPermission(
            options.authDecisionClient,
            options.registryClient,
            options.objectStoreClient,
            "storage/object/upload",
            // retrieve bucket name
            async (req: Request, res: Response) => req?.params?.bucket,
            // retrieve object id / path
            async (req: Request, res: Response) => {
                const objectKey = req?.params?.[0] ? req.params[0] : "";
                if (!objectKey || !isValidS3ObjectKey(objectKey)) {
                    throw new ServerError(
                        `object key: ${objectKey} is not valid storage object key.`,
                        400
                    );
                }
                return objectKey;
            },
            // create auth decision context data
            async (req: Request, res: Response) => {
                const metaData: StorageObjectMetaData = {
                    recordId: req?.query?.recordId as string,
                    contentType: req?.headers?.["content-type"] as string,
                    cacheControl: req?.headers?.["cache-control"] as string,
                    ownerId: res?.locals?.userId,
                    orgUnitId: req?.query?.orgUnitId as string
                };
                const size = parseInt(
                    req?.headers?.["content-length"] as string
                );
                if (!isNaN(size)) {
                    metaData.size = size;
                }
                return metaData;
            }
        ),
        async function (req, res) {
            const path = req.params[0];
            const bucket = req.params.bucket;

            const recordId = res?.locals?.storageObjectRecordId as
                | string
                | undefined;

            const encodeBucketname = encodeURIComponent(bucket);
            const content = req.body;
            const contentType = req.headers["content-type"];
            const contentLength = parseInt(req?.headers?.["content-length"]);

            if (
                !isNaN(contentLength) &&
                !contentLength &&
                typeof req.body !== "string"
            ) {
                return res.status(400).json({ message: "No Content." });
            }

            const metaData: any = {
                "Content-Type": contentType,
                "Content-Length": contentLength
            };
            if (recordId) {
                metaData["magda-record-id"] = recordId;
            }
            if (res?.locals?.storageObjectOwnerId) {
                metaData[OBJECT_OWNER_ID_META_KEY] =
                    res.locals.storageObjectOwnerId;
            }
            if (req?.query?.orgUnitId) {
                metaData["magda-org-unit-id"] = req.query.orgUnitId;
            }
            if (req?.headers?.["cache-control"]) {
                metaData["Cache-Control"] = req.headers["cache-control"];
            }
            return options.objectStoreClient
                .putFile(encodeBucketname, path, content, metaData)
                .then((uploadedObjectInfo) => {
                    return res.status(200).send({
                        message: "File uploaded successfully",
                        etag: uploadedObjectInfo.etag,
                        versionId: uploadedObjectInfo.versionId
                    });
                })
                .catch((err: Error) => {
                    console.error(err);
                    // Sending 500 for everything for the moment
                    return res.status(500).send({
                        message:
                            "Encountered error while uploading file. " +
                            "This has been logged and we are looking into this."
                    });
                });
        }
    );

    /**
     * @apiGroup Storage
     *
     * @api {delete} /v0/storage/{bucket}/{filePath} Request to delete an object at {bucket} with path {filePath}
     *
     * @apiDescription Deletes an object. This is a hard delete, and cannot be undone.
     * Please note:
     * Besides users have `storage/object/delete` permission, a user also has access to a file when:
     * - the file is associated with a record
     * - the user has `object/record/delete` permission to an existing record.
     *
     * @apiParam (Request path) {string} bucket The name of the bucket where the object resides
     * @apiParam (Request path) {string} filePath The name of the object to be deleted
     *
     * @apiSuccessExample {json} 200
     *    {
     *        // when `false`, indicate the storage object doesn't exist. Thus, no need for deletion.
     *        "deleted": true
     *    }
     *
     * @apiErrorExample {json} 500
     *    {
     *        "message": "Encountered error while deleting file. This has been logged and we are looking into this."
     *    }
     */
    router.delete(
        "/:bucket/*",
        requireStorageObjectPermission(
            options.authDecisionClient,
            options.registryClient,
            options.objectStoreClient,
            "storage/object/delete",
            // retrieve bucket name
            async (req: Request, res: Response) => req?.params?.bucket,
            // retrieve object id / path
            async (req: Request, res: Response) => req?.params?.[0],
            undefined,
            (req, res, next) => {
                // when storage object not exist
                res.status(200).send({
                    deleted: false
                });
            }
        ),
        async function (req, res) {
            try {
                const filePath = req.params[0];
                const bucket = req.params.bucket;

                const encodeBucketname = encodeURIComponent(bucket);
                const deletionSuccess = await options.objectStoreClient.deleteFile(
                    encodeBucketname,
                    filePath
                );
                if (deletionSuccess) {
                    res.status(200).send({
                        deleted: true
                    });
                } else {
                    throw new ServerError(
                        `Failed to delete the file ${filePath} in bucket ${bucket}.`
                    );
                }
            } catch (e) {
                console.error(e);
                if (e instanceof ServerError) {
                    res.status(e.statusCode).send({ message: e.message });
                } else {
                    res.status(500).send({
                        message: `Failed to delete the file: ${e}`
                    });
                }
            }
        }
    );

    router.all;

    return router;
}
