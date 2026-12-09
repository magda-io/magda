import assert from "node:assert/strict";
import http, { RequestListener } from "node:http";
import net, { AddressInfo } from "node:net";
import { once } from "node:events";
import jwt from "jsonwebtoken";
import createApp, { LlmServicesConfig } from "../createApp.js";
import { ADMIN_ROLE } from "./fakeAuthApi.js";
import { UsageSettlement, UsageSink } from "../metering/settlement.js";
import ProviderReachability, {
    MODEL_UNAVAILABLE_MESSAGE,
    parseProviderCheckOptions,
    parseProviderEndpoints
} from "../ProviderReachability.js";

const jwtSecret = "llm-services-test-secret";
const userId = "00000000-0000-4000-8000-000000000001";
const session = jwt.sign({ userId }, jwtSecret, { algorithm: "HS256" });
const MODEL = "magda-agent-default";

class RecordingSink implements UsageSink {
    settlements: UsageSettlement[] = [];
    async settle(settlement: UsageSettlement) {
        this.settlements.push(settlement);
    }
}

async function listen(handler: RequestListener) {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    return { server, url: new URL(`http://127.0.0.1:${port}`) };
}

async function close(server: http.Server | net.Server) {
    if (server instanceof http.Server) server.closeAllConnections();
    server.close();
    await once(server, "close");
}

/** A port nothing listens on: bound once, then released. */
async function closedPort() {
    const server = net.createServer();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    await close(server);
    return port;
}

/** A model server that accepts connections and counts them. */
async function modelServer(listenPort = 0) {
    let connections = 0;
    const server = net.createServer((socket) => {
        connections += 1;
        socket.destroy();
    });
    server.listen(listenPort, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    return {
        server,
        url: `http://127.0.0.1:${port}/v1`,
        connections: () => connections
    };
}

describe("LLM Services when the model server can't be reached (#4027)", function (this: Mocha.Suite) {
    this.timeout(10000);
    const originalFetch = global.fetch;

    beforeEach(() => {
        // whoami: an administrator, so admission needs no profile or database
        global.fetch = async () =>
            Response.json({ id: userId, roles: [ADMIN_ROLE] });
    });

    afterEach(() => {
        global.fetch = originalFetch;
    });

    async function withApp(
        providerEndpoints: Record<string, string>,
        run: (
            appUrl: URL,
            liteLlmRequests: () => number,
            sink: RecordingSink
        ) => Promise<void>,
        overrides: Partial<LlmServicesConfig> = {}
    ) {
        let liteLlmRequests = 0;
        const liteLlm = await listen((req, res) => {
            liteLlmRequests += 1;
            req.resume();
            req.on("end", () => {
                res.writeHead(200, { "content-type": "application/json" });
                res.end(
                    JSON.stringify({
                        choices: [{ message: { content: "hello" } }],
                        usage: { prompt_tokens: 3, completion_tokens: 1 }
                    })
                );
            });
        });
        const sink = new RecordingSink();
        const app = await listen(
            createApp({
                jwtSecret,
                authApiUrl: "http://authorization-api.test/v0",
                liteLlmUrl: liteLlm.url,
                liteLlmKey: "master-key",
                allowedModels: new Set([MODEL]),
                usageSink: sink,
                providerReachability: new ProviderReachability(
                    parseProviderEndpoints(JSON.stringify(providerEndpoints)),
                    { connectTimeoutMs: 300 }
                ),
                ...overrides
            })
        );
        try {
            await run(app.url, () => liteLlmRequests, sink);
        } finally {
            await close(app.server);
            await close(liteLlm.server);
        }
    }

    function post(appUrl: URL, path: string, body: object) {
        return originalFetch(new URL(`/v0${path}`, appUrl), {
            method: "POST",
            headers: {
                "content-type": "application/json",
                "X-Magda-Session": session
            },
            body: JSON.stringify(body)
        });
    }

    it("answers a stream at once with one error event that says the model service is unavailable", async () => {
        const port = await closedPort();
        await withApp(
            { [MODEL]: `http://127.0.0.1:${port}/v1` },
            async (appUrl, liteLlmRequests, sink) => {
                const started = Date.now();
                const response = await post(appUrl, "/v1/chat/completions", {
                    model: MODEL,
                    stream: true
                });
                assert.equal(response.status, 200);
                assert.match(
                    response.headers.get("content-type") || "",
                    /^text\/event-stream/
                );
                assert.equal(
                    response.headers.get("cache-control"),
                    "private, no-store, no-transform"
                );
                const text = await response.text();
                assert.ok(Date.now() - started < 2000);
                assert.equal(
                    text,
                    `data: ${JSON.stringify({
                        error: {
                            message: MODEL_UNAVAILABLE_MESSAGE,
                            type: "service_unavailable",
                            code: "llm_model_unavailable"
                        }
                    })}\n\ndata: [DONE]\n\n`
                );
                assert.equal(liteLlmRequests(), 0);
                await new Promise((resolve) => setTimeout(resolve, 100));
                assert.equal(sink.settlements.length, 0);
            }
        );
    });

    it("answers a non-streaming request with 503 and the same message", async () => {
        const port = await closedPort();
        await withApp(
            { [MODEL]: `http://127.0.0.1:${port}/v1` },
            async (appUrl, liteLlmRequests, sink) => {
                const response = await post(appUrl, "/v1/chat/completions", {
                    model: MODEL
                });
                assert.equal(response.status, 503);
                // OpenAI SDKs retry 5xx answers unless told not to
                assert.equal(response.headers.get("x-should-retry"), "false");
                assert.deepEqual(await response.json(), {
                    error: {
                        message: MODEL_UNAVAILABLE_MESSAGE,
                        code: "llm_model_unavailable"
                    }
                });
                assert.equal(liteLlmRequests(), 0);
                assert.equal(sink.settlements.length, 0);
            }
        );
    });

    it("ends a Responses stream with a Responses error event", async () => {
        const port = await closedPort();
        await withApp(
            { [MODEL]: `http://127.0.0.1:${port}/v1` },
            async (appUrl) => {
                const response = await post(appUrl, "/v1/responses", {
                    model: MODEL,
                    stream: true
                });
                assert.equal(response.status, 200);
                assert.equal(
                    await response.text(),
                    `event: error\ndata: ${JSON.stringify({
                        type: "error",
                        code: "llm_model_unavailable",
                        message: MODEL_UNAVAILABLE_MESSAGE,
                        param: null,
                        sequence_number: 0
                    })}\n\n`
                );
            }
        );
    });

    it("fails fast when the model server doesn't answer at all", async () => {
        // A non-routable address: the connection attempt never completes.
        await withApp(
            { [MODEL]: "http://10.255.255.1:8000/v1" },
            async (appUrl, liteLlmRequests) => {
                const started = Date.now();
                const response = await post(appUrl, "/v1/chat/completions", {
                    model: MODEL
                });
                assert.equal(response.status, 503);
                assert.ok(Date.now() - started < 2000);
                assert.equal(liteLlmRequests(), 0);
            }
        );
    });

    it("forwards requests while the model server is reachable, checking it at most once per interval", async () => {
        const model = await modelServer();
        try {
            await withApp(
                { [MODEL]: model.url },
                async (appUrl, liteLlmRequests, sink) => {
                    for (let i = 0; i < 3; i += 1) {
                        const response = await post(
                            appUrl,
                            "/v1/chat/completions",
                            { model: MODEL }
                        );
                        assert.equal(response.status, 200);
                        await response.json();
                    }
                    assert.equal(liteLlmRequests(), 3);
                    assert.equal(model.connections(), 1);
                    assert.equal(sink.settlements.length, 3);
                }
            );
        } finally {
            await close(model.server);
        }
    });

    it("forwards a model without a known endpoint unchecked", async () => {
        await withApp({}, async (appUrl, liteLlmRequests) => {
            const response = await post(appUrl, "/v1/chat/completions", {
                model: MODEL
            });
            assert.equal(response.status, 200);
            assert.equal(liteLlmRequests(), 1);
        });
    });

    it("checks again soon after a failure, so a restarted server is used", async () => {
        const port = await closedPort();
        const reachability = new ProviderReachability(
            new Map([[MODEL, { host: "127.0.0.1", port }]]),
            { connectTimeoutMs: 300, downTtlMs: 100 }
        );
        assert.equal(await reachability.isReachable(MODEL), false);
        // The server starts on the same address.
        const model = await modelServer(port);
        try {
            // Within the failure's short cache, still unreachable...
            assert.equal(await reachability.isReachable(MODEL), false);
            await new Promise((resolve) => setTimeout(resolve, 150));
            // ...then checked again.
            assert.equal(await reachability.isReachable(MODEL), true);
        } finally {
            await close(model.server);
        }
    });

    it("notices a server that stops once its last success has expired", async () => {
        const model = await modelServer();
        const { port } = model.server.address() as AddressInfo;
        const reachability = new ProviderReachability(
            new Map([[MODEL, { host: "127.0.0.1", port }]]),
            { connectTimeoutMs: 300, upTtlMs: 100 }
        );
        assert.equal(await reachability.isReachable(MODEL), true);
        await close(model.server);
        // Within the success's short cache, still reported reachable...
        assert.equal(await reachability.isReachable(MODEL), true);
        await new Promise((resolve) => setTimeout(resolve, 150));
        // ...then checked again.
        assert.equal(await reachability.isReachable(MODEL), false);
    });

    it("parses the check's timings from the environment", () => {
        assert.deepEqual(parseProviderCheckOptions({}), {
            connectTimeoutMs: 3000,
            upTtlMs: 5000,
            downTtlMs: 5000
        });
        assert.deepEqual(
            parseProviderCheckOptions({
                PROVIDER_CHECK_CONNECT_TIMEOUT_SECONDS: "2",
                PROVIDER_CHECK_REACHABLE_CACHE_SECONDS: "30",
                PROVIDER_CHECK_UNREACHABLE_CACHE_SECONDS: "0"
            }),
            { connectTimeoutMs: 2000, upTtlMs: 30000, downTtlMs: 0 }
        );
        for (const [name, value] of [
            ["PROVIDER_CHECK_CONNECT_TIMEOUT_SECONDS", "0"],
            ["PROVIDER_CHECK_CONNECT_TIMEOUT_SECONDS", "61"],
            ["PROVIDER_CHECK_REACHABLE_CACHE_SECONDS", "-1"],
            ["PROVIDER_CHECK_UNREACHABLE_CACHE_SECONDS", "1.5"],
            ["PROVIDER_CHECK_UNREACHABLE_CACHE_SECONDS", "3601"]
        ]) {
            assert.throws(
                () => parseProviderCheckOptions({ [name]: value }),
                new RegExp(name),
                `${name}=${value}`
            );
        }
    });

    it("checks every request with no cache", async () => {
        const model = await modelServer();
        try {
            const { port } = model.server.address() as AddressInfo;
            const reachability = new ProviderReachability(
                new Map([[MODEL, { host: "127.0.0.1", port }]]),
                { upTtlMs: 0 }
            );
            for (let i = 0; i < 3; i += 1) {
                assert.equal(await reachability.isReachable(MODEL), true);
            }
            // The server may count the last connection just after the client.
            await new Promise((resolve) => setTimeout(resolve, 50));
            assert.equal(model.connections(), 3);
        } finally {
            await close(model.server);
        }
    });

    it("parses the endpoints from the environment", () => {
        assert.deepEqual(
            [
                ...parseProviderEndpoints(
                    JSON.stringify({
                        a: "http://omlx.internal:8000/v1",
                        b: "https://models.example.test/v1",
                        c: "http://models.example.test/v1"
                    })
                )
            ],
            [
                ["a", { host: "omlx.internal", port: 8000 }],
                ["b", { host: "models.example.test", port: 443 }],
                ["c", { host: "models.example.test", port: 80 }]
            ]
        );
        assert.deepEqual([...parseProviderEndpoints(undefined)], []);
        assert.deepEqual([...parseProviderEndpoints("")], []);
        assert.throws(
            () => parseProviderEndpoints("[]"),
            /MODEL_PROVIDER_ENDPOINTS must be a JSON object/
        );
        assert.throws(
            () => parseProviderEndpoints('{"a": "not a url"}'),
            /MODEL_PROVIDER_ENDPOINTS\.a must be an http\(s\) URL/
        );
    });
});
