import {} from "mocha";
import { expect } from "chai";
import sinon from "sinon";
import express from "express";
import request from "supertest";
import jwt from "jsonwebtoken";
import { Client } from "minio";
import createApiRouter from "../createApiRouter.js";
import MagdaMinioClient from "../MagdaMinioClient.js";
import AuthorizedRegistryClient, {
    AuthorizedRegistryOptions
} from "magda-typescript-common/src/registry/AuthorizedRegistryClient.js";
import AuthDecisionQueryClient from "magda-typescript-common/src/opa/AuthDecisionQueryClient.js";
import { AuthDecisionReqConfig } from "magda-typescript-common/src/opa/AuthDecisionQueryClient.js";
import AuthDecision, {
    UnconditionalTrueDecision,
    UnconditionalFalseDecision
} from "magda-typescript-common/src/opa/AuthDecision.js";

const jwtSecret = "squirrel";
const USER_ID = "b1fddd6f-e230-4068-bd2c-1a21844f1598";

const minioClientOpts = {
    endPoint: process.env["MINIO_HOST"] as string,
    port: Number(process.env["MINIO_PORT"]),
    useSSL: false,
    accessKey: process.env["MINIO_ACCESS_KEY"] as string,
    secretKey: process.env["MINIO_SECRET_KEY"] as string,
    region: "unspecified-region"
};

function sessionHeader() {
    return jwt.sign({ userId: USER_ID }, jwtSecret);
}

describe("Cache-Control of storage API responses", () => {
    const bucketName = "magda-cache-control-test-bucket";
    const rawClient = new Client(minioClientOpts);
    const body = Buffer.from("0123456789ABCDEFGHIJ");
    let decision: AuthDecision;
    let app: express.Application;

    before(async () => {
        try {
            await rawClient.makeBucket(bucketName, minioClientOpts.region);
        } catch (e) {
            // ignore already-exists
        }
        // an uploader can store any Cache-Control with the object
        await rawClient.putObject(bucketName, "file.txt", body, body.length, {
            "Content-Type": "text/plain",
            "Cache-Control": "public, max-age=31536000"
        });
    });

    beforeEach(() => {
        decision = UnconditionalTrueDecision;
        app = express();
        const registryOptions: AuthorizedRegistryOptions = {
            baseUrl: "http://registry.example.com",
            jwtSecret,
            userId: "00000000-0000-4000-8000-000000000000",
            tenantId: 0,
            maxRetries: 0
        };
        const authDecisionClient = sinon.createStubInstance(
            AuthDecisionQueryClient
        );
        authDecisionClient.getAuthDecision = authDecisionClient.getAuthDecision.callsFake(
            async (_c: AuthDecisionReqConfig, _t?: string) => decision
        );
        app.use(
            "/v0",
            createApiRouter({
                jwtSecret,
                objectStoreClient: new MagdaMinioClient(minioClientOpts),
                authDecisionClient,
                registryClient: new AuthorizedRegistryClient(registryOptions),
                tenantId: 0,
                uploadLimit: "100mb",
                autoCreateBuckets: false,
                defaultBuckets: [],
                defaultDatasetBucket: "magda-datasets",
                recommendedPartSize: "16mb",
                maxPartSize: "64mb",
                multipartUploadExpiry: "24h",
                incompleteUploadExpiryDays: 7
            })
        );
    });

    it("sends `private, no-cache` on a download, not the Cache-Control stored with the object", async () => {
        const res = await request(app)
            .get(`/v0/${bucketName}/file.txt`)
            .set("X-Magda-Session", sessionHeader())
            .expect(200);
        expect(res.text).to.equal(body.toString());
        expect(res.headers["cache-control"]).to.equal("private, no-cache");
    });

    it("sends `private, no-cache` on a partial download", async () => {
        const res = await request(app)
            .get(`/v0/${bucketName}/file.txt`)
            .set("X-Magda-Session", sessionHeader())
            .set("Range", "bytes=0-3")
            .expect(206);
        expect(res.headers["cache-control"]).to.equal("private, no-cache");
    });

    it("sends `private, no-cache` when the requester may not read the object", async () => {
        decision = UnconditionalFalseDecision;
        const res = await request(app)
            .get(`/v0/${bucketName}/file.txt`)
            .set("X-Magda-Session", sessionHeader())
            .expect(403);
        expect(res.headers["cache-control"]).to.equal("private, no-cache");
    });

    it("sends `private, no-cache` when the object doesn't exist", async () => {
        const res = await request(app)
            .get(`/v0/${bucketName}/no-such-file.txt`)
            .set("X-Magda-Session", sessionHeader())
            .expect(404);
        expect(res.headers["cache-control"]).to.equal("private, no-cache");
    });

    it("accepts an `application/octet-stream` PUT larger than 100 KB (up to uploadLimit)", async () => {
        const big = Buffer.alloc(200 * 1024, 7);
        await request(app)
            .put(`/v0/${bucketName}/big.bin`)
            .set("X-Magda-Session", sessionHeader())
            .set("Content-Type", "application/octet-stream")
            .send(big)
            .expect(200);
        const stat = await rawClient.statObject(bucketName, "big.bin");
        expect(stat.size).to.equal(big.length);
        await rawClient.removeObject(bucketName, "big.bin");
    });
});
