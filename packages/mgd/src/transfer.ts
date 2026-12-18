import fs from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import fsp from "node:fs/promises";
import path from "node:path";
import { openAsBlob } from "node:fs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { UsageError, MgdApiError } from "./errors.js";
import { note } from "./output.js";
import { MagdaClient } from "./client.js";
import {
    storageUpload,
    multipartInitiate,
    multipartPart,
    multipartComplete,
    multipartAbort
} from "./endpoints.js";
import { DATASETS_BUCKET_DEFAULT } from "./recordBuilders.js";

export function resolveDownloadUrl(
    downloadUrl: string,
    datasetsBucket: string = DATASETS_BUCKET_DEFAULT
): { kind: "storage"; path: string } | { kind: "external"; url: string } {
    if (downloadUrl.startsWith("magda://storage-api/")) {
        const rest = downloadUrl.slice("magda://storage-api/".length);
        const segments = rest
            .split("/")
            .map((s) => encodeURIComponent(decodeURIComponent(s)));
        return {
            kind: "storage",
            path: `/v0/storage/${datasetsBucket}/${segments.join("/")}`
        };
    }
    if (/^https?:\/\//.test(downloadUrl)) {
        return { kind: "external", url: downloadUrl };
    }
    throw new UsageError(`Unsupported download URL: ${downloadUrl}`);
}

export type RangeFetcher = (rangeStart?: number) => Promise<Response>;

export interface DownloadOptions {
    resume?: boolean;
    onProgress?: (done: number, total?: number) => void;
}

export async function downloadToFile(
    fetchRange: RangeFetcher,
    outputPath: string | "-",
    opts: DownloadOptions = {}
): Promise<{ bytes: number; resumedFrom: number }> {
    if (outputPath === "-") {
        const res = await fetchRange();
        let bytes = 0;
        if (res.body) {
            const counter = countBytes((n) => (bytes += n));
            await pipeline(
                Readable.fromWeb(res.body as any),
                counter,
                process.stdout
            );
        }
        return { bytes, resumedFrom: 0 };
    }

    const partPath = outputPath + ".part";
    let resumedFrom = 0;
    if (opts.resume) {
        try {
            resumedFrom = (await fsp.stat(partPath)).size;
        } catch {
            resumedFrom = 0;
        }
    }

    let res = await fetchRange(resumedFrom > 0 ? resumedFrom : undefined);
    if (resumedFrom > 0 && res.status !== 206) {
        note("Server does not support resume; restarting download.");
        resumedFrom = 0;
    }

    const total = contentTotal(res, resumedFrom);
    let bytes = resumedFrom;
    const out = fs.createWriteStream(partPath, {
        flags: resumedFrom > 0 ? "a" : "w"
    });
    if (res.body) {
        const counter = countBytes((n) => {
            bytes += n;
            opts.onProgress?.(bytes, total);
        });
        await pipeline(Readable.fromWeb(res.body as any), counter, out);
    } else {
        out.end();
    }
    await fsp.rename(partPath, outputPath);
    return { bytes, resumedFrom };
}

function contentTotal(res: Response, offset: number): number | undefined {
    const contentRange = res.headers.get("content-range");
    if (contentRange) {
        const m = /\/(\d+)$/.exec(contentRange);
        if (m) return Number(m[1]);
    }
    const len = res.headers.get("content-length");
    if (len) return offset + Number(len);
    return undefined;
}

function countBytes(onChunk: (n: number) => void): Transform {
    return new Transform({
        transform(chunk, _enc, cb) {
            onChunk((chunk as Buffer).length);
            cb(null, chunk);
        }
    });
}

export const SINGLE_SHOT_MAX = 16 * 1024 * 1024;

/** The most parts a multipart upload can have. */
export const MAX_PARTS = 10_000;
/**
 * The most parts mgd uses on a site that doesn't report `maxParts`. Older
 * storage APIs refuse a "complete" request over 100 KB, which a list of about
 * 1,650 parts reaches; 1,500 parts with 32-character etags is about 92 KB.
 */
export const LEGACY_MAX_PARTS = 1_500;
/** Attempts at each part before the upload is abandoned. */
const PART_ATTEMPTS = 3;
/** The smallest part (except the last) a multipart upload accepts. */
export const MIN_PART_SIZE = 5 * 1024 * 1024;
const MiB = 1024 * 1024;
/** Room for the form encoding around a single-request upload's file. */
const FORM_OVERHEAD_BYTES = 64 * 1024;

/** What the storage API reports about upload sizes; any may be unknown. */
export interface UploadLimits {
    uploadLimitBytes?: number;
    recommendedPartSizeBytes?: number;
    maxPartSizeBytes?: number;
    minPartSizeBytes?: number;
    maxParts?: number;
}

const BYTE_UNITS: Record<string, number> = {
    "": 1,
    b: 1,
    kb: 1024,
    kib: 1024,
    mb: MiB,
    mib: MiB,
    gb: 1024 * MiB,
    gib: 1024 * MiB
};

/**
 * A size such as `1048576`, `16mb` or `16 MiB`: kb, mb and gb are steps of
 * 1024, as the storage API reads its own size settings.
 */
export function parseByteSize(value: string): number {
    const m = /^\s*(\d+)\s*([a-z]*)\s*$/i.exec(value);
    const unit = m ? BYTE_UNITS[m[2].toLowerCase()] : undefined;
    const size = m && unit ? Number(m[1]) * unit : NaN;
    if (!Number.isSafeInteger(size) || size <= 0) {
        throw new UsageError(
            `Expected a size in bytes, or with kb, mb or gb (got: ${value}).`
        );
    }
    return size;
}

/** The smallest file uploaded in parts, unless multipart is forced. */
export function multipartThreshold(limits: UploadLimits): number {
    const singleRequestMax = limits.uploadLimitBytes
        ? limits.uploadLimitBytes - FORM_OVERHEAD_BYTES
        : Infinity;
    return Math.max(
        1,
        Math.min(
            limits.recommendedPartSizeBytes ?? SINGLE_SHOT_MAX,
            singleRequestMax
        )
    );
}

/**
 * The part size for a multipart upload of `fileSize` bytes: `requested`
 * (`--part-size`) if the site's limits allow it, else the site's recommended
 * size, raised (to whole MiB) when the file would need more parts than the
 * site allows, and kept between the site's minimum and maximum part size.
 * Throws before anything is uploaded when no part size can work.
 */
export function choosePartSize(
    fileSize: number,
    limits: UploadLimits,
    requested?: number
): number {
    const min = limits.minPartSizeBytes ?? MIN_PART_SIZE;
    const max = limits.maxPartSizeBytes;
    const maxParts = limits.maxParts ?? LEGACY_MAX_PARTS;
    const needed = Math.ceil(fileSize / maxParts);
    if (requested !== undefined) {
        if (!Number.isSafeInteger(requested) || requested <= 0)
            throw new UsageError(
                `--part-size must be a positive number of bytes (got: ${requested}).`
            );
        if (max !== undefined && requested > max)
            throw new UsageError(
                `--part-size ${requested} is above this site's maximum part size of ${max} bytes.`
            );
        if (requested < min && requested < fileSize)
            throw new UsageError(
                `--part-size ${requested} is below the minimum part size of ${min} bytes.`
            );
        if (requested < needed)
            throw new UsageError(
                `--part-size ${requested} would need more than ${maxParts.toLocaleString(
                    "en-US"
                )} parts for this ${fileSize}-byte file; use at least ${needed}.`
            );
        return requested;
    }
    if (max !== undefined && needed > max) {
        throw new MgdApiError(
            `The file is too large for this site: ${fileSize} bytes needs parts of at least ${needed} bytes, ` +
                `but the largest part the site accepts is ${max} bytes (at most ${
                    max * maxParts
                } bytes per file).`,
            413,
            "file-too-large",
            "Ask the site's administrator to raise storage-api.maxPartSize."
        );
    }
    const recommended = limits.recommendedPartSizeBytes ?? SINGLE_SHOT_MAX;
    let size =
        needed <= recommended ? recommended : Math.ceil(needed / MiB) * MiB;
    size = Math.max(size, min);
    if (max !== undefined) size = Math.min(size, max);
    if (size < min && size < fileSize) {
        throw new MgdApiError(
            `This site's storage settings rule out uploads in parts: its largest part (${max} bytes) ` +
                `is smaller than the smallest part it accepts (${min} bytes).`,
            0,
            "invalid-storage-config",
            "Ask the site's administrator to fix storage-api.maxPartSize."
        );
    }
    return size;
}

/**
 * Refuse, before uploading, a single-request upload of a file larger than
 * the site accepts in one request. Unknown limits are left to the server.
 */
function checkSingleRequest(
    size: number,
    limits: UploadLimits,
    hint: string
): void {
    if (!limits.uploadLimitBytes) return;
    const max = limits.uploadLimitBytes - FORM_OVERHEAD_BYTES;
    if (size <= max) return;
    throw new MgdApiError(
        `The file (${size} bytes) is larger than this site accepts in one request (about ${max} bytes).`,
        413,
        "file-too-large",
        hint
    );
}

/**
 * The site's upload limits as its storage API reports them, or undefined if
 * they can't be found out right now. A storage API without the config
 * endpoint (404), or one that doesn't report `maxParts`, is older: its
 * limits are known to be the older ones.
 */
async function siteUploadLimits(
    client: MagdaClient
): Promise<UploadLimits | undefined> {
    let config: Awaited<ReturnType<MagdaClient["storageConfig"]>>;
    try {
        config = await client.storageConfig();
    } catch {
        // The upload itself will report a storage API that can't be reached.
        return undefined;
    }
    return {
        uploadLimitBytes: config?.uploadLimitBytes,
        recommendedPartSizeBytes: config?.recommendedPartSizeBytes,
        maxPartSizeBytes: config?.maxPartSizeBytes,
        minPartSizeBytes: config?.minPartSizeBytes,
        maxParts: config?.maxParts
    };
}

/** The part limits an `initiate` response gives for its upload session. */
function sessionLimits(init: any): UploadLimits {
    const positive = (v: unknown) =>
        Number.isSafeInteger(v) && (v as number) > 0
            ? (v as number)
            : undefined;
    const limits: UploadLimits = {};
    const recommended = positive(init?.recommendedPartSizeBytes);
    const max = positive(init?.maxPartSizeBytes);
    const min = positive(init?.minPartSize);
    const maxParts = positive(init?.maxParts);
    if (recommended) limits.recommendedPartSizeBytes = recommended;
    if (max) limits.maxPartSizeBytes = max;
    if (min) limits.minPartSizeBytes = min;
    if (maxParts) limits.maxParts = maxParts;
    return limits;
}

export interface PartPlan {
    partNumber: number;
    start: number;
    end: number;
}

export function planParts(fileSize: number, partSize: number): PartPlan[] {
    if (fileSize === 0) return [{ partNumber: 1, start: 0, end: 0 }];
    const parts: PartPlan[] = [];
    let start = 0;
    let partNumber = 1;
    while (start < fileSize) {
        const end = Math.min(start + partSize, fileSize);
        parts.push({ partNumber, start, end });
        start = end;
        partNumber++;
    }
    return parts;
}

export interface UploadOptions {
    localPath: string;
    bucket: string;
    key: string;
    recordId?: string;
    contentType?: string;
    partSize?: number;
    singleShot?: boolean;
    forceMultipart?: boolean;
    onProgress?: (done: number, total: number) => void;
    /** Base delay before re-sending a failed part (default 300 ms). */
    retryDelayMs?: number;
}

export interface UploadResult {
    bucket: string;
    key: string;
    size: number;
    multipart: boolean;
}

export async function uploadFile(
    client: MagdaClient,
    opts: UploadOptions
): Promise<UploadResult> {
    const size = (await fsp.stat(opts.localPath)).size;
    const discovered = await siteUploadLimits(client);
    const siteLimits = discovered ?? {};
    const wantMultipart =
        opts.forceMultipart ||
        (!opts.singleShot && size >= multipartThreshold(siteLimits));

    if (wantMultipart) {
        // Fail before starting an upload session if the site's limits rule
        // the upload out; the session's own limits are checked again below.
        // Limits that couldn't be found out are left to the session: only
        // the fixed ones (at most MAX_PARTS parts) apply here.
        choosePartSize(
            size,
            discovered ?? { maxParts: MAX_PARTS },
            opts.partSize
        );
    } else {
        checkSingleRequest(
            size,
            siteLimits,
            "Leave out --single-shot to upload it in parts."
        );
        await singleShotUpload(client, opts, size);
        return { bucket: opts.bucket, key: opts.key, size, multipart: false };
    }

    let init: any;
    try {
        init = await client.json<any>(
            "POST",
            multipartInitiate(opts.bucket, opts.key),
            {
                query: { recordId: opts.recordId },
                headers: {
                    "content-type":
                        opts.contentType ?? "application/octet-stream"
                }
            }
        );
    } catch (e) {
        if (e instanceof MgdApiError && e.status === 404) {
            checkSingleRequest(
                size,
                siteLimits,
                "This site's storage API doesn't take uploads in parts. Ask the site's administrator to raise storage-api.uploadLimit."
            );
            if (!siteLimits.uploadLimitBytes && size >= SINGLE_SHOT_MAX) {
                note(
                    "Server lacks multipart upload support; attempting single-shot upload of a large file — this may exceed the server's body-size limit."
                );
            }
            await singleShotUpload(client, opts, size);
            return {
                bucket: opts.bucket,
                key: opts.key,
                size,
                multipart: false
            };
        }
        throw e;
    }

    const uploadId: string = init.uploadId;
    const etags: { partNumber: number; etag: string }[] = [];

    const handle = await fsp.open(opts.localPath, "r");
    try {
        // The session's own answer sets the part count: a storage API that
        // doesn't report maxParts there is older, even if the config came
        // from a newer one (e.g. replicas part way through an upgrade).
        const session = sessionLimits(init);
        const partSize = choosePartSize(
            size,
            { ...siteLimits, ...session, maxParts: session.maxParts },
            opts.partSize
        );
        for (const part of planParts(size, partSize)) {
            const length = part.end - part.start;
            const buffer = Buffer.alloc(length);
            if (length > 0) {
                await handle.read(buffer, 0, length, part.start);
            }
            etags.push(
                await uploadPart(
                    client,
                    opts,
                    uploadId,
                    part.partNumber,
                    new Uint8Array(buffer)
                )
            );
            opts.onProgress?.(part.end, size);
        }
        await client.json("POST", multipartComplete(opts.bucket, opts.key), {
            query: { uploadId },
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ parts: etags })
        });
    } catch (e) {
        try {
            await client.request(
                "DELETE",
                multipartAbort(opts.bucket, opts.key),
                { query: { uploadId } }
            );
        } catch {
            // best-effort abort; the server's lifecycle rule cleans up eventually
        }
        throw e;
    } finally {
        await handle.close();
    }
    return { bucket: opts.bucket, key: opts.key, size, multipart: true };
}

/**
 * Upload one part, retrying the whole exchange (sending it, then reading and
 * checking its etag) when it fails in a way a retry may fix: a network
 * failure, a 5xx, or an answer that is cut off or has no etag. Re-sending a
 * part replaces it, so this is safe; a 4xx isn't retried.
 */
async function uploadPart(
    client: MagdaClient,
    opts: UploadOptions,
    uploadId: string,
    partNumber: number,
    body: Uint8Array
): Promise<{ partNumber: number; etag: string }> {
    const baseDelay = opts.retryDelayMs ?? 300;
    for (let attempt = 1; ; attempt++) {
        try {
            const res = await client.json<any>(
                "PUT",
                multipartPart(opts.bucket, opts.key),
                {
                    query: { uploadId, partNumber },
                    headers: { "content-type": "application/octet-stream" },
                    body
                }
            );
            if (typeof res?.etag !== "string" || !res.etag) {
                throw new MgdApiError(
                    `The storage API's answer for part ${partNumber} has no etag.`,
                    200,
                    "response-unreadable",
                    undefined,
                    "unknown"
                );
            }
            return { partNumber, etag: res.etag };
        } catch (e) {
            const retryable =
                e instanceof MgdApiError &&
                (e.status === 0 ||
                    e.status >= 500 ||
                    e.code === "response-unreadable");
            if (!retryable || attempt >= PART_ATTEMPTS) throw e;
            await sleep(baseDelay * 2 ** (attempt - 1));
        }
    }
}

async function singleShotUpload(
    client: MagdaClient,
    opts: UploadOptions,
    size: number
): Promise<void> {
    const fileName = path.basename(opts.key);
    const keyPrefix = path.dirname(opts.key);
    const blob = await openAsBlob(opts.localPath, {
        type: opts.contentType ?? "application/octet-stream"
    });
    const form = new FormData();
    form.append(fileName, blob, fileName);
    await client.request(
        "POST",
        storageUpload(opts.bucket, keyPrefix === "." ? "" : keyPrefix),
        {
            query: { recordId: opts.recordId },
            body: form
        }
    );
    opts.onProgress?.(size, size);
}
