import {} from "mocha";
import { expect } from "chai";
import sinon from "sinon";
import express from "express";
import compression from "compression";
import http from "http";
import { AddressInfo } from "net";
import Authenticator from "../Authenticator.js";
import setupTenantMode from "../setupTenantMode.js";
import createGenericProxyRouter from "../createGenericProxyRouter.js";
import AuthDecisionQueryClient from "magda-typescript-common/src/opa/AuthDecisionQueryClient.js";

function listen(server: http.Server): Promise<number> {
    return new Promise((resolve) =>
        server.listen(0, "127.0.0.1", () =>
            resolve((server.address() as AddressInfo).port)
        )
    );
}

/**
 * A response that keeps a slow answer alive with spaces (Agent Manager's slash
 * commands, #4034) or keepalives (LLM Services' model streams) marks itself
 * `no-transform`, so the Gateway's compression passes each piece on at once.
 */
describe("a no-transform response through the Gateway's compression", function () {
    this.timeout(10_000);

    let upstream: http.Server;
    let gateway: http.Server;
    let gatewayPort: number;

    beforeEach(async () => {
        upstream = http.createServer((req, res) => {
            req.resume();
            res.writeHead(200, {
                "content-type": "application/json; charset=utf-8",
                "cache-control": "no-store, no-transform"
            });
            res.write(" ");
            const timer = setInterval(() => res.write(" "), 150);
            setTimeout(() => {
                clearInterval(timer);
                res.end('{"kind":"success"}');
            }, 900);
            res.on("close", () => clearInterval(timer));
        });
        const upstreamPort = await listen(upstream);
        const authenticator = sinon.createStubInstance(Authenticator);
        authenticator.applyToRoute = (): void => undefined;
        const app = express();
        app.use(compression());
        app.use(
            "/api/v0",
            createGenericProxyRouter({
                authenticator,
                jwtSecret: "secret",
                authClient: sinon.createStubInstance(AuthDecisionQueryClient),
                tenantMode: setupTenantMode({ enableMultiTenants: false }),
                routes: {
                    up: {
                        to: `http://127.0.0.1:${upstreamPort}/up`,
                        methods: ["all"]
                    }
                }
            })
        );
        gateway = http.createServer(app);
        gatewayPort = await listen(gateway);
    });

    afterEach(async () => {
        for (const server of [gateway, upstream]) {
            server.closeAllConnections();
            await new Promise((resolve) => server.close(resolve));
        }
    });

    function post(requestHeaders: http.OutgoingHttpHeaders) {
        return new Promise<{
            headers: http.IncomingHttpHeaders;
            firstChunkMs: number;
            endMs: number;
            body: string;
        }>((resolve, reject) => {
            const started = Date.now();
            const req = http.request(
                {
                    host: "127.0.0.1",
                    port: gatewayPort,
                    method: "POST",
                    path: "/api/v0/up/commands/execute",
                    headers: {
                        "content-type": "application/json",
                        "accept-encoding": "gzip, deflate, br",
                        ...requestHeaders
                    }
                },
                (res) => {
                    let firstChunkMs = -1;
                    const chunks: Buffer[] = [];
                    res.on("data", (chunk: Buffer) => {
                        if (firstChunkMs < 0)
                            firstChunkMs = Date.now() - started;
                        chunks.push(chunk);
                    });
                    res.on("end", () =>
                        resolve({
                            headers: res.headers,
                            firstChunkMs,
                            endMs: Date.now() - started,
                            body: Buffer.concat(chunks).toString("utf8")
                        })
                    );
                    res.on("error", reject);
                }
            );
            req.on("error", reject);
            req.end("[]");
        });
    }

    for (const [name, requestHeaders] of [
        ["a plain request", {}],
        // e.g. a browser with developer tools' "Disable cache"
        ["a request that asks for no-cache", { "cache-control": "no-cache" }]
    ] as const) {
        it(`passes each piece on uncompressed for ${name}`, async () => {
            const answer = await post(requestHeaders);
            expect(answer.headers["content-encoding"]).to.equal(undefined);
            expect(answer.headers["cache-control"]).to.contain("no-transform");
            // The first space arrives long before the answer ends.
            expect(answer.firstChunkMs).to.be.below(answer.endMs - 400);
            expect(JSON.parse(answer.body)).to.deep.equal({ kind: "success" });
        });
    }
});
