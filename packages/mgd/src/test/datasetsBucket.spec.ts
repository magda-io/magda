import { expect } from "chai";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Command } from "commander";
import { parseServerConfigBucket, siteRootUrl } from "../datasetsBucket.js";
import { MagdaClient } from "../client.js";
import { registerDistCommands } from "../commands/dist.js";
import { registerDatasetCommands } from "../commands/dataset.js";
import { registerFileCommands } from "../commands/file.js";
import { MgdApiError } from "../errors.js";
import { startMockServer, MockRoute } from "./mockServer.js";
import { captureStdout } from "./captureStdout.js";

/** A site's `/server-config.js`, as magda-web-server serves it. */
function serverConfigRoute(bucket: string): MockRoute {
    return {
        method: "GET",
        path: "/server-config.js",
        headers: { "content-type": "application/javascript" },
        body:
            "window.magda_server_config = " +
            JSON.stringify({ baseUrl: "/", defaultDatasetBucket: bucket }) +
            ";"
    };
}

/** The storage API's `GET /v0/storage/config`. */
function storageConfigRoute(
    defaultDatasetBucket: string,
    defaultBuckets = [defaultDatasetBucket]
): MockRoute {
    return {
        method: "GET",
        path: /\/v0\/storage\/config$/,
        body: { defaultDatasetBucket, defaultBuckets }
    };
}

/** Requests for storage objects (not for the storage config). */
function storageRequests(requests: { method: string; url: string }[]) {
    return requests.filter(
        (r) =>
            r.url.startsWith("/v0/storage/") && r.url !== "/v0/storage/config"
    );
}

describe("parseServerConfigBucket", () => {
    it("reads defaultDatasetBucket from server-config.js", () => {
        expect(
            parseServerConfigBucket(
                'window.magda_server_config = {"x":1,"defaultDatasetBucket":"site-bucket"};'
            )
        ).to.equal("site-bucket");
    });

    it("returns undefined when the bucket is missing, empty or unreadable", () => {
        expect(parseServerConfigBucket("window.magda_server_config = {};")).to
            .be.undefined;
        expect(
            parseServerConfigBucket(
                'window.magda_server_config = {"defaultDatasetBucket":"  "};'
            )
        ).to.be.undefined;
        expect(parseServerConfigBucket("<html>not found</html>")).to.be
            .undefined;
        expect(parseServerConfigBucket("window.magda_server_config = {;")).to.be
            .undefined;
    });
});

describe("siteRootUrl", () => {
    it("drops a trailing /api from the API base URL", () => {
        expect(siteRootUrl("https://example.com/api")).to.equal(
            "https://example.com"
        );
        expect(siteRootUrl("https://example.com/magda/api/")).to.equal(
            "https://example.com/magda"
        );
        expect(siteRootUrl("http://127.0.0.1:6100")).to.equal(
            "http://127.0.0.1:6100"
        );
    });
});

describe("MagdaClient.datasetsBucket", () => {
    it("uses an explicit bucket without asking the site", async () => {
        const server = await startMockServer([serverConfigRoute("site")]);
        try {
            const client = new MagdaClient({
                baseUrl: server.url,
                bucket: "profile-bucket"
            });
            expect(await client.datasetsBucket("flag-bucket")).to.equal(
                "flag-bucket"
            );
            expect(server.requests).to.have.length(0);
        } finally {
            await server.close();
        }
    });

    it("uses the configured bucket without asking the site", async () => {
        const server = await startMockServer([serverConfigRoute("site")]);
        try {
            const client = new MagdaClient({
                baseUrl: server.url,
                bucket: "profile-bucket"
            });
            expect(await client.datasetsBucket()).to.equal("profile-bucket");
            expect(server.requests).to.have.length(0);
        } finally {
            await server.close();
        }
    });

    it("asks the storage API once when nothing is configured", async () => {
        const server = await startMockServer([
            storageConfigRoute("api-bucket"),
            serverConfigRoute("site")
        ]);
        try {
            const client = new MagdaClient({ baseUrl: `${server.url}/api` });
            expect(await client.datasetsBucket()).to.equal("api-bucket");
            expect(await client.datasetsBucket()).to.equal("api-bucket");
            expect(server.requests.map((r) => r.url)).to.deep.equal([
                "/api/v0/storage/config"
            ]);
        } finally {
            await server.close();
        }
    });

    it("asks server-config.js, at the site root, when the storage API has no config endpoint", async () => {
        const server = await startMockServer([serverConfigRoute("site")]);
        try {
            const client = new MagdaClient({ baseUrl: `${server.url}/api` });
            expect(await client.datasetsBucket()).to.equal("site");
            expect(await client.datasetsBucket()).to.equal("site");
            expect(server.requests.map((r) => r.url)).to.deep.equal([
                "/api/v0/storage/config",
                "/server-config.js"
            ]);
        } finally {
            await server.close();
        }
    });

    it("reports a failing storage API instead of guessing the bucket", async () => {
        const server = await startMockServer([
            {
                method: "GET",
                path: /\/v0\/storage\/config$/,
                status: 503,
                body: { message: "unavailable" }
            },
            serverConfigRoute("site")
        ]);
        try {
            const client = new MagdaClient({ baseUrl: server.url });
            const err = await client.datasetsBucket().then(
                () => undefined,
                (e) => e
            );
            expect(err).to.be.instanceOf(MgdApiError);
            expect(err.status).to.equal(503);
            expect(err.hint).to.match(/--bucket/);
            expect(err.hint).to.match(/MGD_BUCKET/);
            expect(server.requests.some((r) => r.url === "/server-config.js"))
                .to.be.false;
        } finally {
            await server.close();
        }
    });

    it("reports a storage config without a dataset bucket", async () => {
        const server = await startMockServer([
            { method: "GET", path: "/v0/storage/config", body: {} },
            serverConfigRoute("site")
        ]);
        try {
            const client = new MagdaClient({ baseUrl: server.url });
            const err = await client.datasetsBucket().then(
                () => undefined,
                (e) => e
            );
            expect(err).to.be.instanceOf(MgdApiError);
            expect(err.code).to.equal("invalid-storage-config");
            expect(err.hint).to.match(/--bucket/);
        } finally {
            await server.close();
        }
    });

    it("reports a storage config response that isn't JSON", async () => {
        const server = await startMockServer([
            {
                method: "GET",
                path: "/v0/storage/config",
                headers: { "content-type": "text/html" },
                body: "<html>not the storage API</html>"
            },
            serverConfigRoute("site")
        ]);
        try {
            const client = new MagdaClient({ baseUrl: server.url });
            const err = await client.datasetsBucket().then(
                () => undefined,
                (e) => e
            );
            expect(err).to.be.instanceOf(MgdApiError);
            expect(err.code).to.equal("invalid-storage-config");
            expect(server.requests.some((r) => r.url === "/server-config.js"))
                .to.be.false;
        } finally {
            await server.close();
        }
    });

    /** The error `datasetsBucket()` rejects with on a site with these routes. */
    async function bucketError(routes: MockRoute[]): Promise<any> {
        const server = await startMockServer(routes);
        try {
            const client = new MagdaClient({ baseUrl: server.url });
            return await client.datasetsBucket().then(
                (bucket) => bucket,
                (e) => e
            );
        } finally {
            await server.close();
        }
    }

    it("uses magda-datasets when an older site's server-config.js names no bucket", async () => {
        const result = await bucketError([
            {
                method: "GET",
                path: "/server-config.js",
                headers: { "content-type": "application/javascript" },
                body: 'window.magda_server_config = {"baseUrl":"/"};'
            }
        ]);
        expect(result).to.equal("magda-datasets");
    });

    it("reports a failing server-config.js on an older site instead of guessing", async () => {
        const err = await bucketError([
            {
                method: "GET",
                path: "/server-config.js",
                status: 503,
                body: { message: "unavailable" }
            }
        ]);
        expect(err).to.be.instanceOf(MgdApiError);
        expect(err.status).to.equal(503);
        expect(err.hint).to.match(/--bucket/);
        expect(err.hint).to.match(/MGD_BUCKET/);
    });

    it("reports an unreachable server-config.js on an older site", async () => {
        const err = await bucketError([
            {
                method: "GET",
                path: "/server-config.js",
                handler: (req) => req.socket.destroy()
            }
        ]);
        expect(err).to.be.instanceOf(MgdApiError);
        expect(err.code).to.equal("network-error");
        expect(err.hint).to.match(/--bucket/);
    });

    it("reports a server-config.js that isn't a site configuration", async () => {
        const err = await bucketError([
            {
                method: "GET",
                path: "/server-config.js",
                headers: { "content-type": "text/html" },
                body: "<html>sign in</html>"
            }
        ]);
        expect(err).to.be.instanceOf(MgdApiError);
        expect(err.code).to.equal("invalid-site-config");
        expect(err.hint).to.match(/--bucket/);
    });

    it("falls back to magda-datasets when the site doesn't say", async () => {
        const server = await startMockServer([]);
        try {
            const client = new MagdaClient({ baseUrl: server.url });
            expect(await client.datasetsBucket()).to.equal("magda-datasets");
        } finally {
            await server.close();
        }
    });
});

describe("commands use the site's bucket (#3706)", () => {
    const saved: Record<string, string | undefined> = {};
    let tmp: string;
    beforeEach(async () => {
        tmp = await fs.mkdtemp(path.join(os.tmpdir(), "mgd-bucket-"));
        for (const k of ["MGD_BASE_URL", "MGD_BUCKET", "XDG_CONFIG_HOME"]) {
            saved[k] = process.env[k];
            delete process.env[k];
        }
        // no stored profile: only MGD_BASE_URL
        process.env.XDG_CONFIG_HOME = tmp;
    });
    afterEach(async () => {
        for (const [k, v] of Object.entries(saved)) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
        await fs.rm(tmp, { recursive: true, force: true });
    });

    /** Runs the command against `routes`; `requests` also receives them on failure. */
    async function run(
        register: (program: Command) => void,
        argv: string[],
        routes: MockRoute[],
        requests?: { method: string; url: string }[]
    ) {
        const server = await startMockServer(routes);
        process.env.MGD_BASE_URL = server.url;
        try {
            const program = new Command();
            register(program);
            await captureStdout(() =>
                program.parseAsync(argv, { from: "user" })
            );
            return server.requests;
        } finally {
            requests?.push(...server.requests);
            await server.close();
        }
    }

    /** What `fn` writes to stderr (warnings and notes). */
    async function captureStderr(fn: () => Promise<unknown>) {
        const orig = process.stderr.write;
        let out = "";
        (process.stderr as any).write = (chunk: any) => {
            out += String(chunk);
            return true;
        };
        try {
            await fn();
        } finally {
            process.stderr.write = orig;
        }
        return out;
    }

    const downloadRoutes = (): MockRoute[] => [
        {
            method: "GET",
            path: /records\/dist-1\/aspects\/dcat-distribution-strings$/,
            body: { downloadURL: "magda://storage-api/ds-1/dist-1/a.csv" }
        },
        {
            method: "GET",
            path: /^\/v0\/storage\/(?!config$)/,
            headers: { "content-type": "text/csv" },
            body: "a,b\n"
        }
    ];

    it("dist download reads from the bucket the storage API reports", async () => {
        const out = path.join(tmp, "a.csv");
        const requests = await run(
            registerDistCommands,
            ["dist", "download", "dist-1", "-o", out],
            [
                storageConfigRoute("site-bucket"),
                serverConfigRoute("other-bucket"),
                ...downloadRoutes()
            ]
        );
        expect(storageRequests(requests).map((r) => r.url)).to.deep.equal([
            "/v0/storage/site-bucket/ds-1/dist-1/a.csv"
        ]);
        expect(requests.some((r) => r.url === "/server-config.js")).to.be.false;
        expect(await fs.readFile(out, "utf8")).to.equal("a,b\n");
    });

    it("dist download asks server-config.js when the storage API has no config endpoint", async () => {
        const requests = await run(
            registerDistCommands,
            ["dist", "download", "dist-1", "-o", path.join(tmp, "a.csv")],
            [serverConfigRoute("legacy-bucket"), ...downloadRoutes()]
        );
        expect(
            requests
                .map((r) => r.url)
                .filter((u) => !u.startsWith("/v0/registry/"))
        ).to.deep.equal([
            "/v0/storage/config",
            "/server-config.js",
            "/v0/storage/legacy-bucket/ds-1/dist-1/a.csv"
        ]);
    });

    it("dist download reports an invalid storage config instead of guessing", async () => {
        const err = await failure(
            registerDistCommands,
            ["dist", "download", "dist-1", "-o", path.join(tmp, "a.csv")],
            [
                {
                    method: "GET",
                    path: "/v0/storage/config",
                    headers: { "content-type": "text/html" },
                    body: "<html></html>"
                },
                serverConfigRoute("legacy-bucket"),
                ...downloadRoutes()
            ]
        );
        expect(err).to.be.instanceOf(MgdApiError);
        expect(err.code).to.equal("invalid-storage-config");
    });

    it("dist download takes --bucket", async () => {
        const requests = await run(
            registerDistCommands,
            [
                "dist",
                "download",
                "dist-1",
                "-o",
                path.join(tmp, "a.csv"),
                "--bucket",
                "other"
            ],
            [storageConfigRoute("site-bucket"), ...downloadRoutes()]
        );
        expect(storageRequests(requests).map((r) => r.url)).to.deep.equal([
            "/v0/storage/other/ds-1/dist-1/a.csv"
        ]);
    });

    it("MGD_BUCKET overrides the site's bucket", async () => {
        process.env.MGD_BUCKET = "env-bucket";
        const requests = await run(
            registerDistCommands,
            ["dist", "download", "dist-1", "-o", path.join(tmp, "a.csv")],
            [storageConfigRoute("site-bucket"), ...downloadRoutes()]
        );
        expect(storageRequests(requests).map((r) => r.url)).to.deep.equal([
            "/v0/storage/env-bucket/ds-1/dist-1/a.csv"
        ]);
        expect(requests.some((r) => r.url === "/v0/storage/config")).to.equal(
            false
        );
    });

    it("dataset add-file uploads to the site's bucket", async () => {
        const local = path.join(tmp, "new.csv");
        await fs.writeFile(local, "x\n");
        const requests = await run(
            registerDatasetCommands,
            ["dataset", "add-file", "ds-1", local],
            [
                storageConfigRoute("site-bucket"),
                {
                    method: "GET",
                    path: "/v0/auth/users/whoami",
                    body: { id: "u1" }
                },
                {
                    method: "GET",
                    path: /^\/v0\/registry\/records\/ds-1$/,
                    body: {
                        id: "ds-1",
                        aspects: { publishing: { state: "draft" } }
                    }
                },
                { method: "POST", path: /^\/v0\/storage\/upload\//, body: {} },
                { method: "POST", path: "/v0/registry/records", body: {} },
                {
                    method: "GET",
                    path: /aspects\/dataset-distributions$/,
                    body: { distributions: [] }
                },
                { method: "GET", path: /aspects\//, status: 404, body: {} },
                { method: "PUT", path: /aspects\//, body: {} }
            ]
        );
        const uploads = storageRequests(requests);
        expect(uploads).to.have.length(1);
        expect(uploads[0].url).to.match(
            /^\/v0\/storage\/upload\/site-bucket\/ds-1\//
        );
    });

    it("dist replace-file uploads to and cleans up in the site's bucket", async () => {
        const local = path.join(tmp, "new.csv");
        await fs.writeFile(local, "x\n");
        const requests = await run(
            registerDistCommands,
            ["dist", "replace-file", "dist-1", local],
            [
                storageConfigRoute("site-bucket"),
                {
                    method: "GET",
                    path: "/v0/auth/users/whoami",
                    body: { id: "u1" }
                },
                {
                    method: "GET",
                    path: /^\/v0\/registry\/records\/dist-1$/,
                    body: {
                        id: "dist-1",
                        aspects: {
                            "dcat-distribution-strings": {
                                title: "old.csv",
                                downloadURL:
                                    "magda://storage-api/ds-1/dist-1/old.csv"
                            }
                        }
                    }
                },
                {
                    method: "GET",
                    path: "/v0/registry/records",
                    body: { records: [{ id: "ds-1" }] }
                },
                { method: "POST", path: /^\/v0\/storage\/upload\//, body: {} },
                {
                    method: "GET",
                    path: /aspects\/dcat-distribution-strings$/,
                    body: { title: "old.csv" }
                },
                { method: "PUT", path: /aspects\//, body: {} },
                { method: "DELETE", path: /^\/v0\/storage\//, body: {} }
            ]
        );
        const storage = storageRequests(requests);
        expect(storage.map((r) => `${r.method} ${r.url}`)).to.deep.equal([
            "POST /v0/storage/upload/site-bucket/ds-1/dist-1?recordId=ds-1",
            "DELETE /v0/storage/site-bucket/ds-1/dist-1/old.csv"
        ]);
    });

    /** A dataset ds-1 whose distribution dist-1 has `downloadURL`. */
    function removeRoutes(downloadURL: string): MockRoute[] {
        return [
            {
                method: "GET",
                path: "/v0/registry/records",
                body: {
                    records: [
                        {
                            id: "ds-1",
                            aspects: {
                                "dataset-distributions": {
                                    distributions: ["dist-1"]
                                }
                            }
                        }
                    ]
                }
            },
            {
                method: "GET",
                path: /^\/v0\/registry\/records\/dist-1$/,
                body: {
                    id: "dist-1",
                    aspects: {
                        "dcat-distribution-strings": { downloadURL }
                    }
                }
            },
            {
                method: "GET",
                path: /aspects\/dataset-distributions$/,
                body: { distributions: ["dist-1"] }
            },
            { method: "GET", path: /aspects\//, status: 404, body: {} },
            { method: "PUT", path: /aspects\//, body: {} },
            {
                method: "DELETE",
                path: /^\/v0\/registry\/records\/dist-1$/,
                body: {}
            },
            { method: "DELETE", path: /^\/v0\/storage\//, body: {} }
        ];
    }

    const changes = (requests: { method: string; url: string }[]) =>
        requests.filter((r) => r.method !== "GET");

    it("dist remove deletes files from the site's bucket", async () => {
        const requests = await run(
            registerDistCommands,
            ["dist", "remove", "dist-1"],
            [
                storageConfigRoute("site-bucket"),
                ...removeRoutes("magda://storage-api/ds-1/dist-1/a.csv")
            ]
        );
        expect(
            storageRequests(requests).map((r) => `${r.method} ${r.url}`)
        ).to.deep.equal(["DELETE /v0/storage/site-bucket/ds-1/dist-1/a.csv"]);
    });

    it("dist remove changes nothing when the bucket can't be found", async () => {
        const requests: { method: string; url: string }[] = [];
        const err = await failure(
            registerDistCommands,
            ["dist", "remove", "dist-1"],
            [
                {
                    method: "GET",
                    path: "/v0/storage/config",
                    status: 503,
                    body: { message: "unavailable" }
                },
                ...removeRoutes("magda://storage-api/ds-1/dist-1/a.csv")
            ],
            requests
        );
        expect(err).to.be.instanceOf(MgdApiError);
        expect(err.hint).to.include("--bucket");
        expect(err.hint).to.include("--keep-files");
        expect(changes(requests)).to.deep.equal([]);
    });

    it("dist remove doesn't look up the bucket for an external file", async () => {
        const requests = await run(
            registerDistCommands,
            ["dist", "remove", "dist-1"],
            removeRoutes("https://example.com/a.csv")
        );
        expect(requests.some((r) => r.url.startsWith("/v0/storage/"))).to.be
            .false;
        expect(requests.some((r) => r.url === "/server-config.js")).to.be.false;
    });

    it("dist remove --keep-files doesn't contact the storage API", async () => {
        const requests = await run(
            registerDistCommands,
            ["dist", "remove", "dist-1", "--keep-files"],
            removeRoutes("magda://storage-api/ds-1/dist-1/a.csv")
        );
        expect(requests.some((r) => r.url.startsWith("/v0/storage/"))).to.be
            .false;
        expect(changes(requests).map((r) => r.method)).to.include("DELETE");
    });

    async function failure(
        register: (program: Command) => void,
        argv: string[],
        routes: MockRoute[],
        requests?: { method: string; url: string }[]
    ): Promise<any> {
        return run(register, argv, routes, requests).then(
            () => undefined,
            (e) => e
        );
    }

    // what the storage API answers for a bucket that doesn't exist (#3706)
    const wrongBucketUpload: MockRoute = {
        method: "POST",
        path: /^\/v0\/storage\/upload\//,
        status: 400,
        body: {
            message:
                "Cannot fetch storage object metadata: S3Error: Valid and authorized credentials required"
        }
    };

    it("names the site's bucket when a storage request to another bucket fails", async () => {
        const local = path.join(tmp, "a.csv");
        await fs.writeFile(local, "x\n");
        const err = await failure(
            registerFileCommands,
            ["file", "upload", local, "--bucket", "magda-datasets"],
            [
                storageConfigRoute("site-bucket", ["site-bucket"]),
                wrongBucketUpload
            ]
        );
        expect(err).to.be.instanceOf(MgdApiError);
        expect(err.status).to.equal(400);
        expect(err.hint).to.include('"site-bucket"');
        expect(err.hint).to.include('"magda-datasets"');
    });

    it("adds no bucket hint when the request used the site's bucket", async () => {
        const local = path.join(tmp, "a.csv");
        await fs.writeFile(local, "x\n");
        const err = await failure(
            registerFileCommands,
            ["file", "upload", local, "--bucket", "site-bucket"],
            [storageConfigRoute("site-bucket"), wrongBucketUpload]
        );
        expect(err).to.be.instanceOf(MgdApiError);
        expect(err.hint).to.equal(undefined);
    });

    it("hints when dist download reads from another bucket", async () => {
        const err = await failure(
            registerDistCommands,
            [
                "dist",
                "download",
                "dist-1",
                "-o",
                path.join(tmp, "a.csv"),
                "--bucket",
                "magda-datasets"
            ],
            [
                storageConfigRoute("site-bucket"),
                downloadRoutes()[0],
                {
                    method: "GET",
                    path: /^\/v0\/storage\//,
                    status: 404,
                    body: { message: "no such object" }
                }
            ]
        );
        expect(err).to.be.instanceOf(MgdApiError);
        expect(err.hint).to.include('"site-bucket"');
    });

    const addFileRoutes = (): MockRoute[] => [
        { method: "GET", path: "/v0/auth/users/whoami", body: { id: "u1" } },
        {
            method: "GET",
            path: /^\/v0\/registry\/records\/ds-1$/,
            body: { id: "ds-1", aspects: { publishing: { state: "draft" } } }
        },
        { method: "POST", path: /^\/v0\/storage\/upload\//, body: {} },
        { method: "POST", path: "/v0/registry/records", body: {} },
        {
            method: "GET",
            path: /aspects\/dataset-distributions$/,
            body: { distributions: [] }
        },
        { method: "GET", path: /aspects\//, status: 404, body: {} },
        { method: "PUT", path: /aspects\//, body: {} }
    ];

    it("dataset add-file warns when the file goes to a bucket the site doesn't serve it from", async () => {
        const local = path.join(tmp, "new.csv");
        await fs.writeFile(local, "x\n");
        process.env.MGD_BUCKET = "env-bucket";
        const stderr = await captureStderr(() =>
            run(
                registerDatasetCommands,
                ["dataset", "add-file", "ds-1", local],
                [storageConfigRoute("site-bucket"), ...addFileRoutes()]
            )
        );
        expect(stderr).to.include('"env-bucket"');
        expect(stderr).to.include('"site-bucket"');
        expect(stderr).to.match(/web/i);
    });

    it("dataset add-file doesn't warn when the file goes to the site's bucket", async () => {
        const local = path.join(tmp, "new.csv");
        await fs.writeFile(local, "x\n");
        const stderr = await captureStderr(() =>
            run(
                registerDatasetCommands,
                [
                    "dataset",
                    "add-file",
                    "ds-1",
                    local,
                    "--bucket",
                    "site-bucket"
                ],
                [storageConfigRoute("site-bucket"), ...addFileRoutes()]
            )
        );
        expect(stderr).to.not.include("site-bucket");
    });
});
