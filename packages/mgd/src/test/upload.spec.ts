import { expect } from "chai";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MagdaClient } from "../client.js";
import {
    planParts,
    uploadFile,
    SINGLE_SHOT_MAX,
    multipartThreshold,
    choosePartSize,
    parseByteSize
} from "../transfer.js";
import { MgdApiError, UsageError } from "../errors.js";
import { startMockServer } from "./mockServer.js";

describe("planParts", () => {
    it("splits a file into fixed-size parts with a short tail", () => {
        expect(planParts(25, 10)).to.deep.equal([
            { partNumber: 1, start: 0, end: 10 },
            { partNumber: 2, start: 10, end: 20 },
            { partNumber: 3, start: 20, end: 25 }
        ]);
    });
    it("handles empty files as one empty part", () => {
        expect(planParts(0, 10)).to.deep.equal([
            { partNumber: 1, start: 0, end: 0 }
        ]);
    });
});

const MiB = 1024 * 1024;

describe("parseByteSize", () => {
    it("reads bytes, or kb/mb/gb in steps of 1024 as the storage API does", () => {
        expect(parseByteSize("1048576")).to.equal(1048576);
        expect(parseByteSize("16mb")).to.equal(16 * MiB);
        expect(parseByteSize("16 MiB")).to.equal(16 * MiB);
        expect(parseByteSize("512KB")).to.equal(512 * 1024);
        expect(parseByteSize("1gb")).to.equal(1024 * MiB);
    });

    it("refuses anything else", () => {
        for (const bad of ["", "abc", "1.5mb", "-1", "16tb", "0"]) {
            expect(() => parseByteSize(bad), bad).to.throw(UsageError);
        }
    });
});

describe("multipartThreshold", () => {
    it("is 16 MiB when the site doesn't say", () => {
        expect(multipartThreshold({})).to.equal(SINGLE_SHOT_MAX);
    });

    it("follows the site's recommended part size", () => {
        expect(
            multipartThreshold({ recommendedPartSizeBytes: 32 * MiB })
        ).to.equal(32 * MiB);
    });

    it("stays under the site's single-request upload limit", () => {
        expect(
            multipartThreshold({
                uploadLimitBytes: 10 * MiB,
                recommendedPartSizeBytes: 16 * MiB
            })
        ).to.be.below(10 * MiB);
    });
});

describe("choosePartSize", () => {
    const site = {
        recommendedPartSizeBytes: 16 * MiB,
        maxPartSizeBytes: 64 * MiB,
        maxParts: 10000
    };

    function chooseError(...args: Parameters<typeof choosePartSize>): any {
        try {
            choosePartSize(...args);
        } catch (e) {
            return e;
        }
        return undefined;
    }

    it("keeps an automatic part size within the site's maximum", () => {
        expect(
            choosePartSize(1024 * MiB, { ...site, maxPartSizeBytes: 8 * MiB })
        ).to.equal(8 * MiB);
    });

    it("raises an automatic part size to the site's minimum", () => {
        expect(
            choosePartSize(100 * MiB, {
                ...site,
                recommendedPartSizeBytes: 1 * MiB
            })
        ).to.equal(5 * MiB);
        expect(
            choosePartSize(100 * MiB, {
                ...site,
                recommendedPartSizeBytes: 1 * MiB,
                minPartSizeBytes: 6 * MiB
            })
        ).to.equal(6 * MiB);
    });

    it("refuses when the site's maximum part size is below its minimum", () => {
        const err = chooseError(100 * MiB, {
            ...site,
            maxPartSizeBytes: 2 * MiB
        });
        expect(err).to.be.instanceOf(MgdApiError);
        expect(err.code).to.equal("invalid-storage-config");
        expect(err.hint).to.include("storage-api.maxPartSize");
        // a file that fits in one part doesn't need the minimum
        expect(
            choosePartSize(1 * MiB, { ...site, maxPartSizeBytes: 2 * MiB })
        ).to.equal(2 * MiB);
    });

    it("keeps to 1,500 parts on a site that doesn't report maxParts", () => {
        // older storage APIs refuse a longer part list when completing
        const legacy = { recommendedPartSizeBytes: 16 * MiB };
        const size = 1501 * 16 * MiB;
        const partSize = choosePartSize(size, legacy);
        expect(Math.ceil(size / partSize)).to.be.at.most(1500);
        expect(choosePartSize(1500 * 16 * MiB, legacy)).to.equal(16 * MiB);
        expect(() => choosePartSize(size, legacy, 16 * MiB)).to.throw(
            UsageError,
            /1,500 parts/
        );
    });

    it("follows the site's maxParts", () => {
        const size = 4000 * 16 * MiB;
        expect(choosePartSize(size, { ...site, maxParts: 5000 })).to.equal(
            16 * MiB
        );
        const partSize = choosePartSize(size, { ...site, maxParts: 2000 });
        expect(Math.ceil(size / partSize)).to.be.at.most(2000);
    });

    it("uses the recommended part size when the file fits in 10,000 parts", () => {
        expect(choosePartSize(1024 * MiB, site)).to.equal(16 * MiB);
    });

    it("uses bigger parts so the file fits in 10,000 parts", () => {
        const size = 200 * 1000 * MiB; // 10,000 parts of 20 MiB
        const partSize = choosePartSize(size, site);
        expect(partSize).to.equal(20 * MiB);
        expect(Math.ceil(size / partSize)).to.be.at.most(10000);
    });

    it("refuses a file too large for the site's maximum part size", () => {
        let err: any;
        try {
            choosePartSize(64 * MiB * 10000 + 1, site);
        } catch (e) {
            err = e;
        }
        expect(err).to.be.instanceOf(MgdApiError);
        expect(err.status).to.equal(413);
        expect(err.code).to.equal("file-too-large");
        expect(err.hint).to.include("storage-api.maxPartSize");
    });

    it("checks a requested part size against the site's limits", () => {
        expect(choosePartSize(100 * MiB, site, 8 * MiB)).to.equal(8 * MiB);
        // above the maximum
        expect(() => choosePartSize(100 * MiB, site, 128 * MiB)).to.throw(
            UsageError,
            /maximum/
        );
        // below the 5 MiB minimum, with more than one part
        expect(() => choosePartSize(100 * MiB, site, 1 * MiB)).to.throw(
            UsageError,
            /minimum/
        );
        // too small for 10,000 parts
        expect(() => choosePartSize(60 * 1000 * MiB, site, 5 * MiB)).to.throw(
            UsageError,
            /10,000 parts/
        );
        // a single part may be smaller than the minimum
        expect(choosePartSize(1 * MiB, site, 2 * MiB)).to.equal(2 * MiB);
    });
});

describe("uploadFile", () => {
    let tmp: string;
    beforeEach(async () => {
        tmp = await fs.mkdtemp(path.join(os.tmpdir(), "mgd-ul-"));
    });
    afterEach(async () => {
        await fs.rm(tmp, { recursive: true, force: true });
    });

    it("uses single-shot for small files", async () => {
        const local = path.join(tmp, "small.csv");
        await fs.writeFile(local, "a,b\n1,2\n");
        const server = await startMockServer([
            {
                method: "POST",
                path: /^\/v0\/storage\/upload\//,
                body: { message: "ok" }
            }
        ]);
        try {
            const client = new MagdaClient({ baseUrl: server.url });
            const result = await uploadFile(client, {
                localPath: local,
                bucket: "magda-datasets",
                key: "ds1/d1/small.csv",
                recordId: "ds1"
            });
            expect(result.multipart).to.equal(false);
            const req = server.requests.find((r) =>
                r.url.startsWith("/v0/storage/upload/")
            )!;
            expect(req.url).to.contain(
                "/v0/storage/upload/magda-datasets/ds1/d1"
            );
            expect(req.url).to.contain("recordId=ds1");
            expect(req.headers["content-type"]).to.contain(
                "multipart/form-data"
            );
        } finally {
            await server.close();
        }
    });

    it("uses multipart for large files and completes with collected etags", async function () {
        this.timeout(10000);
        const local = path.join(tmp, "big.bin");
        // 2.5 "parts" of 8 bytes with a forced tiny part size for the test
        await fs.writeFile(local, Buffer.alloc(20, 1));
        const parts: any[] = [];
        const server = await startMockServer([
            {
                method: "POST",
                path: /multipart\/initiate/,
                body: {
                    uploadId: "tok",
                    recommendedPartSizeBytes: 8,
                    maxPartSizeBytes: 64,
                    minPartSize: 1
                }
            },
            {
                method: "PUT",
                path: /multipart\/part/,
                handler: (req, res, recorded) => {
                    const url = new URL(recorded.url, "http://x");
                    const partNumber = Number(
                        url.searchParams.get("partNumber")
                    );
                    parts.push({ partNumber, size: recorded.body.length });
                    res.writeHead(200, {
                        "content-type": "application/json"
                    }).end(
                        JSON.stringify({
                            partNumber,
                            etag: `etag-${partNumber}`
                        })
                    );
                }
            },
            {
                method: "POST",
                path: /multipart\/complete/,
                body: { message: "done" }
            }
        ]);
        try {
            const client = new MagdaClient({ baseUrl: server.url });
            const result = await uploadFile(client, {
                localPath: local,
                bucket: "magda-datasets",
                key: "ds1/d1/big.bin",
                // force the multipart path without a 16MB fixture:
                singleShot: false,
                forceMultipart: true
            });
            expect(result.multipart).to.equal(true);
            expect(parts.map((p) => p.size)).to.deep.equal([8, 8, 4]);
            const completeReq = server.requests.at(-1)!;
            const body = JSON.parse(completeReq.body.toString());
            expect(body.parts).to.deep.equal([
                { partNumber: 1, etag: "etag-1" },
                { partNumber: 2, etag: "etag-2" },
                { partNumber: 3, etag: "etag-3" }
            ]);
        } finally {
            await server.close();
        }
    });

    it("aborts the multipart session when a part fails", async () => {
        const local = path.join(tmp, "big.bin");
        await fs.writeFile(local, Buffer.alloc(20, 1));
        let aborted = false;
        const server = await startMockServer([
            {
                method: "POST",
                path: /multipart\/initiate/,
                body: { uploadId: "tok", recommendedPartSizeBytes: 8 }
            },
            {
                method: "PUT",
                path: /multipart\/part/,
                status: 502,
                body: { message: "part failed" }
            },
            {
                method: "DELETE",
                path: /multipart\/abort/,
                handler: (_req, res) => {
                    aborted = true;
                    res.writeHead(200, {
                        "content-type": "application/json"
                    }).end("{}");
                }
            }
        ]);
        try {
            const client = new MagdaClient({ baseUrl: server.url });
            let err: unknown;
            try {
                await uploadFile(client, {
                    localPath: local,
                    bucket: "b",
                    key: "k/big.bin",
                    forceMultipart: true,
                    retryDelayMs: 1
                });
            } catch (e) {
                err = e;
            }
            expect(err).to.be.instanceOf(Error);
            expect(aborted).to.equal(true);
        } finally {
            await server.close();
        }
    });

    it("falls back to single-shot when initiate 404s", async () => {
        const local = path.join(tmp, "big.bin");
        await fs.writeFile(local, Buffer.alloc(20, 1));
        const server = await startMockServer([
            {
                method: "POST",
                path: /multipart\/initiate/,
                status: 404,
                body: { message: "no route" }
            },
            {
                method: "POST",
                path: /^\/v0\/storage\/upload\//,
                body: { message: "ok" }
            }
        ]);
        try {
            const client = new MagdaClient({ baseUrl: server.url });
            const result = await uploadFile(client, {
                localPath: local,
                bucket: "b",
                key: "k/big.bin",
                forceMultipart: true
            });
            expect(result.multipart).to.equal(false);
        } finally {
            await server.close();
        }
    });

    /**
     * A storage API that reports `config` and accepts a multipart upload.
     * The first attempt at part `failPart` gets `failWith` (default: a 503).
     */
    function multipartSite(
        config: Record<string, unknown>,
        failPart?: number,
        failWith: (res: any, partNumber: number) => void = (res) =>
            res.writeHead(503).end("busy"),
        initiate: Record<string, unknown> = {}
    ) {
        const attempts: number[] = [];
        const partSizes: number[] = [];
        let failed = false;
        const routes = [
            {
                method: "GET",
                path: "/v0/storage/config",
                body: { defaultDatasetBucket: "b", ...config }
            },
            {
                method: "POST",
                path: /multipart\/initiate/,
                body: {
                    uploadId: "tok",
                    recommendedPartSizeBytes: 1024,
                    maxPartSizeBytes: 4096,
                    minPartSize: 1,
                    ...initiate
                }
            },
            {
                method: "PUT",
                path: /multipart\/part/,
                handler: (_req: any, res: any, recorded: any) => {
                    const partNumber = Number(
                        new URL(recorded.url, "http://x").searchParams.get(
                            "partNumber"
                        )
                    );
                    attempts.push(partNumber);
                    partSizes.push(recorded.body.length);
                    if (partNumber === failPart && !failed) {
                        failed = true;
                        failWith(res, partNumber);
                        return;
                    }
                    res.writeHead(200, {
                        "content-type": "application/json"
                    }).end(
                        JSON.stringify({ partNumber, etag: `e${partNumber}` })
                    );
                }
            },
            { method: "POST", path: /multipart\/complete/, body: {} },
            { method: "DELETE", path: /multipart\/abort/, body: {} },
            { method: "POST", path: /^\/v0\/storage\/upload\//, body: {} }
        ];
        return { routes, attempts, partSizes };
    }

    /** `uploadFile`'s error, or undefined if it succeeded. */
    async function uploadError(
        routes: any[],
        opts: Partial<Parameters<typeof uploadFile>[1]> & { size: number }
    ): Promise<{ err: any; requests: string[] }> {
        const local = path.join(tmp, "big.bin");
        await fs.writeFile(local, Buffer.alloc(opts.size, 1));
        const server = await startMockServer(routes);
        try {
            const client = new MagdaClient({ baseUrl: server.url });
            const err = await uploadFile(client, {
                localPath: local,
                bucket: "b",
                key: "k/big.bin",
                retryDelayMs: 1,
                ...opts
            }).then(
                () => undefined,
                (e) => e
            );
            return {
                err,
                requests: server.requests.map(
                    (r) => `${r.method} ${r.url.split("?")[0].split("/b/")[0]}`
                )
            };
        } finally {
            await server.close();
        }
    }

    it("retries a part whose response is cut off", async () => {
        const { routes, attempts } = multipartSite(
            { maxParts: 10000 },
            2,
            (res) => {
                res.writeHead(200, {
                    "content-type": "application/json",
                    "content-length": "100"
                });
                // headers and the start of the body arrive, then the
                // connection drops while mgd reads the rest
                res.write('{"partNumber":');
                setTimeout(() => res.socket.destroy(), 50);
            }
        );
        const { err } = await uploadError(routes, {
            size: 3000,
            forceMultipart: true
        });
        expect(err).to.equal(undefined);
        expect(attempts).to.deep.equal([1, 2, 2, 3]);
    });

    it("retries a part when the connection drops before the answer", async () => {
        const { routes, attempts } = multipartSite(
            { maxParts: 10000 },
            2,
            (res) => res.socket.destroy()
        );
        const { err } = await uploadError(routes, {
            size: 3000,
            forceMultipart: true
        });
        expect(err).to.equal(undefined);
        expect(attempts).to.deep.equal([1, 2, 2, 3]);
    });

    it("retries a part whose response has no etag", async () => {
        const { routes, attempts } = multipartSite(
            { maxParts: 10000 },
            2,
            (res, partNumber) =>
                res
                    .writeHead(200, { "content-type": "application/json" })
                    .end(JSON.stringify({ partNumber }))
        );
        const { err } = await uploadError(routes, {
            size: 3000,
            forceMultipart: true
        });
        expect(err).to.equal(undefined);
        expect(attempts).to.deep.equal([1, 2, 2, 3]);
    });

    it("doesn't retry a part the site refuses", async () => {
        const { routes, attempts } = multipartSite(
            { maxParts: 10000 },
            2,
            (res) =>
                res
                    .writeHead(413, { "content-type": "application/json" })
                    .end(JSON.stringify({ message: "too large" }))
        );
        const { err, requests } = await uploadError(routes, {
            size: 3000,
            forceMultipart: true
        });
        expect(err).to.be.instanceOf(MgdApiError);
        expect(err.status).to.equal(413);
        expect(attempts).to.deep.equal([1, 2]);
        expect(requests.at(-1)).to.match(/^DELETE .*abort/);
    });

    it("gives up on a part after three attempts", async () => {
        const { routes, attempts } = multipartSite({ maxParts: 10000 });
        const part = routes.find((r: any) => r.method === "PUT")!;
        part.handler = (_req: any, res: any, recorded: any) => {
            attempts.push(
                Number(
                    new URL(recorded.url, "http://x").searchParams.get(
                        "partNumber"
                    )
                )
            );
            res.writeHead(503).end("busy");
        };
        const { err, requests } = await uploadError(routes, {
            size: 3000,
            forceMultipart: true
        });
        expect(err).to.be.instanceOf(MgdApiError);
        expect(err.status).to.equal(503);
        expect(attempts).to.deep.equal([1, 1, 1]);
        expect(requests.at(-1)).to.match(/^DELETE .*abort/);
    });

    it("doesn't retry completing the upload", async () => {
        const { routes } = multipartSite({ maxParts: 10000 });
        const complete = routes.find((r: any) =>
            /complete/.test(String(r.path))
        )!;
        Object.assign(complete, { status: 503, body: { message: "busy" } });
        const { err, requests } = await uploadError(routes, {
            size: 3000,
            forceMultipart: true
        });
        expect(err).to.be.instanceOf(MgdApiError);
        expect(requests.filter((r) => /complete/.test(r))).to.have.length(1);
    });

    it("keeps parts within the limits the upload session reports", async () => {
        const { routes, partSizes } = multipartSite(
            { recommendedPartSizeBytes: 8192, maxParts: 10000 },
            undefined,
            undefined,
            { recommendedPartSizeBytes: 8192, maxPartSizeBytes: 1000 }
        );
        const { err } = await uploadError(routes, {
            size: 3000,
            forceMultipart: true
        });
        expect(err).to.equal(undefined);
        expect(Math.max(...partSizes)).to.be.at.most(1000);
    });

    describe("an upload session that doesn't report maxParts", () => {
        // 1,600 one-byte parts: fine with 10,000 parts, too many for 1,500
        const tinyParts = {
            recommendedPartSizeBytes: 1,
            maxPartSizeBytes: 1,
            minPartSizeBytes: 1
        };

        it("keeps to 1,500 parts, even after the config reported 10,000", async () => {
            // e.g. an older replica answered during a rolling upgrade
            const { routes, attempts } = multipartSite(
                { ...tinyParts, maxParts: 10000 },
                undefined,
                undefined,
                { ...tinyParts, minPartSize: 1 }
            );
            const { err, requests } = await uploadError(routes, {
                size: 1600,
                forceMultipart: true
            });
            expect(err).to.be.instanceOf(MgdApiError);
            expect(err.code).to.equal("file-too-large");
            expect(attempts).to.deep.equal([]);
            expect(requests.at(-1)).to.match(/^DELETE .*abort/);
        });

        it("uses the session's own maxParts when it reports one", async () => {
            // the site refuses the first part, so the test stops once mgd
            // has planned 1,600 parts and started sending them
            const { routes, attempts } = multipartSite(
                { ...tinyParts, maxParts: 10000 },
                1,
                (res) =>
                    res
                        .writeHead(400, { "content-type": "application/json" })
                        .end(JSON.stringify({ message: "stop here" })),
                { ...tinyParts, minPartSize: 1, maxParts: 10000 }
            );
            const { err } = await uploadError(routes, {
                size: 1600,
                forceMultipart: true
            });
            expect(err).to.be.instanceOf(MgdApiError);
            expect(err.status).to.equal(400);
            expect(attempts).to.deep.equal([1]);
        });
    });

    describe("--part-size on a file that needs more than 1,500 parts", () => {
        /** A sparse 32 GiB file: 2,048 parts of 16 MiB. */
        async function bigFile(): Promise<string> {
            const local = path.join(tmp, "huge.bin");
            const handle = await fs.open(local, "w");
            await handle.truncate(2048 * 16 * MiB);
            await handle.close();
            return local;
        }

        /** Upload `local` to a site with `routes`; the requests it made. */
        async function tryUpload(routes: any[], local: string) {
            const server = await startMockServer(routes);
            try {
                const client = new MagdaClient({ baseUrl: server.url });
                const err = await uploadFile(client, {
                    localPath: local,
                    bucket: "b",
                    key: "k/huge.bin",
                    partSize: 16 * MiB
                }).then(
                    () => undefined,
                    (e) => e
                );
                return {
                    err,
                    requests: server.requests.map(
                        (r) => `${r.method} ${r.url.split("?")[0]}`
                    )
                };
            } finally {
                await server.close();
            }
        }

        // stop at the upload session: these tests are about what comes before
        const refuseSession = {
            method: "POST",
            path: /multipart\/initiate/,
            status: 400,
            body: { message: "stop here" }
        };

        it("waits for the upload session when the config lookup fails", async () => {
            const { err, requests } = await tryUpload(
                [
                    {
                        // not the storage API's answer (and not retried)
                        method: "GET",
                        path: "/v0/storage/config",
                        headers: { "content-type": "text/html" },
                        body: "<html>proxy error</html>"
                    },
                    refuseSession
                ],
                await bigFile()
            );
            expect(err).to.be.instanceOf(MgdApiError);
            expect(err.message).to.match(/stop here/);
            expect(requests.some((r) => /initiate/.test(r))).to.equal(true);
        });

        it("is refused up front on a site known to be older", async () => {
            // no config endpoint (404): an older storage API
            const { err, requests } = await tryUpload(
                [refuseSession],
                await bigFile()
            );
            expect(err).to.be.instanceOf(UsageError);
            expect(err.message).to.match(/1,500 parts/);
            expect(requests.some((r) => /initiate/.test(r))).to.equal(false);
        });
    });

    it("refuses --single-shot for a file over the site's single-request limit", async () => {
        const { routes } = multipartSite({
            uploadLimitBytes: 65 * 1024 + 100
        });
        const { err, requests } = await uploadError(routes, {
            size: 3000,
            singleShot: true
        });
        expect(err).to.be.instanceOf(MgdApiError);
        expect(err.code).to.equal("file-too-large");
        expect(err.hint).to.match(/--single-shot/);
        expect(requests).to.deep.equal(["GET /v0/storage/config"]);
    });

    it("refuses to fall back to a single request the site's limit rules out", async () => {
        const { routes } = multipartSite({
            uploadLimitBytes: 65 * 1024 + 100
        });
        const init = routes.find((r: any) => /initiate/.test(String(r.path)))!;
        Object.assign(init, { status: 404, body: { message: "no route" } });
        const { err, requests } = await uploadError(routes, {
            size: 3000,
            forceMultipart: true
        });
        expect(err).to.be.instanceOf(MgdApiError);
        expect(err.code).to.equal("file-too-large");
        expect(requests.some((r) => r.startsWith("POST /v0/storage/upload"))).to
            .be.false;
    });

    it("uses multipart for a file over the site's single-request limit", async () => {
        const local = path.join(tmp, "mid.bin");
        await fs.writeFile(local, Buffer.alloc(3000, 1));
        const { routes } = multipartSite({ uploadLimitBytes: 65 * 1024 + 100 });
        const server = await startMockServer(routes as any);
        try {
            const client = new MagdaClient({ baseUrl: server.url });
            const result = await uploadFile(client, {
                localPath: local,
                bucket: "b",
                key: "k/mid.bin"
            });
            expect(result.multipart).to.equal(true);
            expect(
                server.requests.some((r) =>
                    r.url.startsWith("/v0/storage/upload/")
                )
            ).to.equal(false);
        } finally {
            await server.close();
        }
    });

    it("refuses a file too large for the site before starting an upload", async () => {
        const local = path.join(tmp, "big.bin");
        await fs.writeFile(local, Buffer.alloc(20000, 1));
        // 20,000 bytes need parts of 2 bytes; the site allows 1
        const { routes } = multipartSite({
            recommendedPartSizeBytes: 1,
            maxPartSizeBytes: 1
        });
        const server = await startMockServer(routes as any);
        try {
            const client = new MagdaClient({ baseUrl: server.url });
            const err = await uploadFile(client, {
                localPath: local,
                bucket: "b",
                key: "k/big.bin"
            }).then(
                () => undefined,
                (e) => e
            );
            expect(err).to.be.instanceOf(MgdApiError);
            expect(err.code).to.equal("file-too-large");
            expect(
                server.requests.map((r) => `${r.method} ${r.url.split("?")[0]}`)
            ).to.deep.equal(["GET /v0/storage/config"]);
        } finally {
            await server.close();
        }
    });

    it("checks --part-size before starting an upload", async () => {
        const local = path.join(tmp, "big.bin");
        await fs.writeFile(local, Buffer.alloc(20, 1));
        const { routes } = multipartSite({ maxPartSizeBytes: 64 * MiB });
        const server = await startMockServer(routes as any);
        try {
            const client = new MagdaClient({ baseUrl: server.url });
            const err = await uploadFile(client, {
                localPath: local,
                bucket: "b",
                key: "k/big.bin",
                forceMultipart: true,
                partSize: 128 * MiB
            }).then(
                () => undefined,
                (e) => e
            );
            expect(err).to.be.instanceOf(UsageError);
            expect(
                server.requests.some((r) => /initiate/.test(r.url))
            ).to.equal(false);
        } finally {
            await server.close();
        }
    });

    it("retries a failed part instead of abandoning the upload", async () => {
        const local = path.join(tmp, "big.bin");
        await fs.writeFile(local, Buffer.alloc(3000, 1));
        const { routes, attempts } = multipartSite({}, 2);
        const server = await startMockServer(routes as any);
        try {
            const client = new MagdaClient({ baseUrl: server.url });
            const result = await uploadFile(client, {
                localPath: local,
                bucket: "b",
                key: "k/big.bin",
                forceMultipart: true,
                retryDelayMs: 1
            });
            expect(result.multipart).to.equal(true);
            expect(attempts).to.deep.equal([1, 2, 2, 3]);
        } finally {
            await server.close();
        }
    });
});
