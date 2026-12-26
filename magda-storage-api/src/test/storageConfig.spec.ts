import {} from "mocha";
import { expect } from "chai";
import sinon from "sinon";
import express from "express";
import request from "supertest";
import yargs from "yargs";
import { readFileSync } from "node:fs";
import createApiRouter from "../createApiRouter.js";
import MagdaMinioClient from "../MagdaMinioClient.js";
import { bucketArgOptions } from "../bucketArgOptions.js";
import AuthorizedRegistryClient from "magda-typescript-common/src/registry/AuthorizedRegistryClient.js";
import AuthDecisionQueryClient from "magda-typescript-common/src/opa/AuthDecisionQueryClient.js";

describe("GET /v0/storage/config", () => {
    function appWith(defaultBuckets: string[]) {
        const app = express();
        app.use(
            "/v0",
            createApiRouter({
                jwtSecret: "squirrel",
                // never contacted: the route reads only the router options
                objectStoreClient: new MagdaMinioClient({
                    endPoint: "localhost",
                    port: 9000,
                    useSSL: false,
                    accessKey: "unused",
                    secretKey: "unused",
                    region: "unspecified-region"
                }),
                authDecisionClient: sinon.createStubInstance(
                    AuthDecisionQueryClient
                ),
                registryClient: sinon.createStubInstance(
                    AuthorizedRegistryClient
                ),
                tenantId: 0,
                uploadLimit: "100mb",
                autoCreateBuckets: false,
                defaultBuckets,
                defaultDatasetBucket: "site-datasets",
                recommendedPartSize: "16mb",
                maxPartSize: "64mb",
                multipartUploadExpiry: "24h",
                incompleteUploadExpiryDays: 7
            })
        );
        return app;
    }

    it("tells anyone the dataset bucket, the default buckets, the size and part limits and the upload expiries", async () => {
        const res = await request(appWith(["site-datasets", "site-extra"])).get(
            "/v0/config"
        );
        expect(res.status).to.equal(200);
        expect(res.body).to.deep.equal({
            version: JSON.parse(
                readFileSync(
                    new URL("../../package.json", import.meta.url),
                    "utf8"
                )
            ).version,
            defaultDatasetBucket: "site-datasets",
            defaultBuckets: ["site-datasets", "site-extra"],
            uploadLimit: "100mb",
            uploadLimitBytes: 104857600,
            recommendedPartSize: "16mb",
            recommendedPartSizeBytes: 16777216,
            maxPartSize: "64mb",
            maxPartSizeBytes: 67108864,
            minPartSizeBytes: 5242880,
            maxParts: 10000,
            multipartUploadExpiry: "24h",
            multipartUploadExpirySeconds: 86400,
            incompleteUploadExpiryDays: 7,
            autoCreateBuckets: false
        });
    });
});

describe("storage API bucket arguments", () => {
    const parse = (args: string[]) =>
        yargs([]).options(bucketArgOptions).parse(args);

    it("receives the chart's --defaultBuckets as an array of strings", () => {
        // what the chart renders with and without `defaultBuckets` set
        expect(
            parse(["--defaultBuckets", "a", "b"]).defaultBuckets
        ).to.deep.equal(["a", "b"]);
        expect(
            parse(["--defaultBuckets", "magda-datasets"]).defaultBuckets
        ).to.deep.equal(["magda-datasets"]);
    });

    it("keeps numeric-looking bucket names as strings", () => {
        const argv = parse([
            "--defaultBuckets",
            "1234",
            "1e3",
            "--defaultDatasetBucket",
            "007"
        ]);
        expect(argv.defaultBuckets).to.deep.equal(["1234", "1e3"]);
        expect(argv.defaultDatasetBucket).to.equal("007");
    });

    it("defaults both to magda-datasets", () => {
        const argv = parse([]);
        expect(argv.defaultBuckets).to.deep.equal(["magda-datasets"]);
        expect(argv.defaultDatasetBucket).to.equal("magda-datasets");
    });
});
