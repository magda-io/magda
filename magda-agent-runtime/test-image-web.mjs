#!/usr/bin/env node
/**
 * Real, built-image Web qualification; no source loader, build, browser, or keys.
 * Run ONLY in a disposable, pristine image/container, as its default nonroot user:
 *   docker run --rm --network none -e MAGDA_IMAGE_TEST=1 \
 *     -v "$PWD/magda-agent-runtime/test-image-web.mjs:/tmp/test-image-web.mjs:ro" \
 *     --entrypoint node IMAGE /tmp/test-image-web.mjs
 * `--network none` still permits the loopback fixtures and prevents any egress.
 * Stock entrypoint hard-codes /data/{config,workspace}; temporary symlinks below
 * redirect those two empty directories into /tmp. No existing user data accepted.
 * This is NOT a Manager, Kubernetes, KAS, ingress, or browser-rendering test.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
    access,
    lstat,
    mkdir,
    mkdtemp,
    readFile,
    readdir,
    readlink,
    realpath,
    rm,
    rmdir,
    stat,
    symlink,
    writeFile
} from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const ASSEMBLY = "/usr/local/lib/magda-agent/dsh/node_modules";
const ENTRYPOINT = "/usr/local/bin/magda-agent-entrypoint";
const BOOTSTRAP = "/usr/local/bin/magda-agent-bootstrap";
const TIMEOUT = 360_000;
const secrets = new Set();
const children = new Set();
const servers = new Set();
const sockets = new Set();
const redirects = [];
const controller = new AbortController();
let root;
let markerOwned = false;
let lastStage = "preconditions";
const check = (condition, message) => {
    if (!condition) throw new Error(message);
};
const redact = (text) => {
    let safe = String(text).replace(/(\btoken=)[^\s&"'<>)]*/gi, "$1<redacted>");
    for (const secret of secrets) safe = safe.replaceAll(secret, "<redacted>");
    return safe;
};
function stage(message) {
    controller.signal.throwIfAborted();
    lastStage = message;
    console.log(`image-web: ${message}`);
}
const onSignal = () => controller.abort(new Error("test interrupted"));
process.on("SIGTERM", onSignal);
process.on("SIGINT", onSignal);
const watchdog = setTimeout(
    () => controller.abort(new Error("overall test timeout")),
    TIMEOUT
);
watchdog.unref();

async function exists(file) {
    try {
        return await lstat(file);
    } catch (error) {
        if (error.code === "ENOENT") return undefined;
        throw error;
    }
}
function launch(command, args, env) {
    const child = spawn(command, args, {
        env,
        cwd: root,
        detached: true,
        stdio: ["pipe", "pipe", "pipe"]
    });
    const running = { child, output: "", closed: false, error: undefined };
    running.done = new Promise((resolve) => {
        child.once("error", (error) => {
            running.error = error;
        });
        child.once("close", (code, signal) => {
            running.closed = true;
            resolve({ code, signal });
        });
    });
    const capture = (chunk) => {
        running.output = (running.output + chunk.toString()).slice(-80_000);
    };
    child.stdout.on("data", capture);
    child.stderr.on("data", capture);
    child.stdin.on("error", () => {});
    children.add(running);
    return running;
}
function signalGroup(running, signal) {
    if (running.child.pid === undefined) return;
    try {
        process.kill(-running.child.pid, signal);
    } catch (error) {
        if (error.code !== "ESRCH") throw error;
    }
}
async function stop(running) {
    signalGroup(running, "SIGTERM");
    let timer;
    try {
        await Promise.race([
            running.done,
            new Promise((resolve) => {
                timer = setTimeout(resolve, 8_000);
            })
        ]);
    } finally {
        clearTimeout(timer);
        // Kill the entire owned process group, including descendants of a dead wrapper.
        signalGroup(running, "SIGKILL");
    }
    let hardTimer;
    try {
        await Promise.race([
            running.done,
            new Promise((_, reject) => {
                hardTimer = setTimeout(
                    () =>
                        reject(
                            new Error("owned child did not close after SIGKILL")
                        ),
                    3_000
                );
            })
        ]);
    } finally {
        clearTimeout(hardTimer);
        children.delete(running);
    }
}
async function until(fn, ms, description) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        controller.signal.throwIfAborted();
        const value = await fn();
        if (value) return value;
        await delay(100, undefined, { signal: controller.signal });
    }
    throw new Error(`timeout: ${description}`);
}
async function request(url, { method = "GET", headers = {}, body } = {}) {
    const target = new URL(url);
    check(
        target.protocol === "http:" && target.hostname === "127.0.0.1",
        "request escaped loopback HTTP"
    );
    return new Promise((resolve, reject) => {
        const req = http.request(
            target,
            {
                method,
                headers,
                agent: false,
                signal: AbortSignal.any([
                    controller.signal,
                    AbortSignal.timeout(10_000)
                ])
            },
            (res) => {
                const chunks = [];
                let size = 0;
                res.on("data", (chunk) => {
                    size += chunk.length;
                    if (size > 32 * 1024 * 1024)
                        res.destroy(new Error("response too large"));
                    else chunks.push(chunk);
                });
                res.once("error", reject);
                res.once("end", () =>
                    resolve({
                        status: res.statusCode,
                        headers: res.headers,
                        text: Buffer.concat(chunks).toString("utf8")
                    })
                );
            }
        );
        req.once("error", reject);
        req.end(body);
    });
}
async function rpc(origin, cookie, method, args) {
    const reply = await request(`${origin}/api/${method}`, {
        method: "POST",
        headers: { cookie, origin, "content-type": "application/json" },
        body: JSON.stringify({
            type: "client-request",
            rpcId: randomUUID(),
            method,
            payload: { args }
        })
    });
    check(reply.status === 200, `${method}: HTTP ${reply.status}`);
    const envelope = JSON.parse(reply.text);
    check(
        envelope.type === "server-response" && envelope.result?.ok === true,
        `${method}: RPC failed (${
            envelope.result?.error?.code || "bad envelope"
        })`
    );
    return envelope.result.value;
}
async function fixture(handler) {
    const server = http.createServer((req, res) => {
        Promise.resolve(handler(req, res)).catch(() => {
            if (!res.headersSent) res.writeHead(500);
            res.end();
        });
    });
    servers.add(server);
    server.requestTimeout = 10_000;
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    return `http://127.0.0.1:${server.address().port}`;
}
function responseEvents(text, inputTokens = 10) {
    const message = {
        id: "msg_image_fixture",
        type: "message",
        status: "completed",
        role: "assistant",
        content: [{ type: "output_text", text, annotations: [], logprobs: [] }]
    };
    const response = {
        id: "resp_image_fixture",
        object: "response",
        created_at: 1,
        status: "completed",
        model: "image-test-model",
        output: [message],
        error: null,
        usage: {
            input_tokens: inputTokens,
            output_tokens: 2,
            total_tokens: inputTokens + 2,
            input_tokens_details: { cached_tokens: 0 },
            output_tokens_details: { reasoning_tokens: 0 }
        }
    };
    return [
        {
            type: "response.created",
            response: { ...response, status: "in_progress", output: [] }
        },
        {
            type: "response.output_item.added",
            output_index: 0,
            item: { ...message, status: "in_progress", content: [] }
        },
        {
            type: "response.content_part.added",
            item_id: message.id,
            output_index: 0,
            content_index: 0,
            part: { type: "output_text", text: "", annotations: [] }
        },
        {
            type: "response.output_text.delta",
            item_id: message.id,
            output_index: 0,
            content_index: 0,
            delta: text
        },
        {
            type: "response.output_text.done",
            item_id: message.id,
            output_index: 0,
            content_index: 0,
            text
        },
        {
            type: "response.content_part.done",
            item_id: message.id,
            output_index: 0,
            content_index: 0,
            part: message.content[0]
        },
        { type: "response.output_item.done", output_index: 0, item: message },
        { type: "response.completed", response }
    ]
        .map(
            (event, sequence_number) =>
                `event: ${event.type}\ndata: ${JSON.stringify({
                    ...event,
                    sequence_number
                })}\n\n`
        )
        .join("");
}
// A Chat Completions stream, as dsh-qwen38-local-qol's adapter reads it (#3998).
function chatEvents(text, promptTokens = 10) {
    const frame = (choices, extra = {}) =>
        `data: ${JSON.stringify({
            id: "chatcmpl-image-fixture",
            object: "chat.completion.chunk",
            created: 1,
            model: "image-test-model",
            choices,
            ...extra
        })}\n\n`;
    return [
        frame([{ index: 0, delta: { role: "assistant", content: text } }]),
        frame([{ index: 0, delta: {}, finish_reason: "stop" }]),
        frame([], {
            usage: {
                prompt_tokens: promptTokens,
                completion_tokens: 2,
                total_tokens: promptTokens + 2
            }
        }),
        "data: [DONE]\n\n"
    ].join("");
}
async function connect(WebSocket, origin, headers, rejectedStatus) {
    const socket = new WebSocket(
        `${origin.replace("http:", "ws:")}/api/remote.mux`,
        { headers, handshakeTimeout: 10_000, followRedirects: false }
    );
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    await new Promise((resolve, reject) => {
        const finish = (error) => {
            clearTimeout(timer);
            controller.signal.removeEventListener("abort", abort);
            if (error) reject(error);
            else resolve();
        };
        const abort = () => {
            socket.terminate();
            finish(new Error("WebSocket test aborted"));
        };
        const timer = setTimeout(() => {
            socket.terminate();
            finish(new Error("WebSocket handshake timeout"));
        }, 12_000);
        controller.signal.addEventListener("abort", abort, { once: true });
        socket.once("open", () =>
            finish(
                rejectedStatus === undefined
                    ? undefined
                    : new Error("unauthorized WebSocket opened")
            )
        );
        socket.once("error", () =>
            finish(new Error("WebSocket handshake failed"))
        );
        socket.once("unexpected-response", (req, res) => {
            const status = res.statusCode;
            res.resume();
            finish(
                status === rejectedStatus
                    ? undefined
                    : new Error(`WebSocket rejection HTTP ${status}`)
            );
            req.destroy();
        });
    });
    return socket;
}
async function cursor(WebSocket, origin, cookie, sessionId) {
    const socket = await connect(WebSocket, origin, { cookie, origin });
    const streamId = randomUUID();
    try {
        return await new Promise((resolve, reject) => {
            const finish = (error, value) => {
                clearTimeout(timer);
                controller.signal.removeEventListener("abort", abort);
                socket.removeListener("message", message);
                if (error) reject(error);
                else resolve(value);
            };
            const abort = () => finish(new Error("session/follow aborted"));
            const timer = setTimeout(
                () => finish(new Error("session/follow snapshot timeout")),
                10_000
            );
            const message = (data) => {
                try {
                    const frame = JSON.parse(data.toString());
                    if (frame.streamId !== streamId) return;
                    if (
                        frame.type === "item" &&
                        frame.value?.type === "snapshot" &&
                        Number.isSafeInteger(frame.value.cursor)
                    )
                        finish(undefined, frame.value.cursor);
                    else if (frame.type === "error" || frame.type === "end")
                        finish(
                            new Error("session/follow ended before snapshot")
                        );
                } catch {
                    finish(new Error("invalid session/follow frame"));
                }
            };
            controller.signal.addEventListener("abort", abort, { once: true });
            socket.on("message", message);
            socket.once("error", () =>
                finish(new Error("session/follow socket error"))
            );
            socket.send(
                JSON.stringify({
                    type: "open",
                    streamId,
                    endpoint: "session/follow",
                    payload: {
                        args: {
                            request: { address: { kind: "session", sessionId } }
                        }
                    }
                })
            );
        });
    } finally {
        socket.terminate();
    }
}
async function history(WebSocket, origin, cookie, sessionId) {
    const throughSeq = await cursor(WebSocket, origin, cookie, sessionId);
    return rpc(origin, cookie, "session/page", {
        request: {
            address: { kind: "session", sessionId },
            throughSeq,
            maxMessages: 20
        }
    });
}
async function redirectEmptyDataDirectory(name, target) {
    const file = `/data/${name}`;
    const previous = await exists(file);
    check(
        !previous ||
            (previous.isDirectory() && (await readdir(file)).length === 0),
        `/data/${name} must be absent or an empty real directory`
    );
    // A failed later step must still restore any directory already removed.
    const entry = { file, previous, linked: false };
    redirects.push(entry);
    if (previous) await rmdir(file);
    await symlink(target, file);
    entry.linked = true;
}

let failed;
try {
    check(
        process.env.MAGDA_IMAGE_TEST === "1",
        "set MAGDA_IMAGE_TEST=1 in a disposable container; refuses existing user data"
    );
    check(
        process.platform === "linux" &&
            Number(process.versions.node.split(".")[0]) === 22,
        "requires runtime Linux Node22"
    );
    check(process.getuid() !== 0, "must run as image nonroot user");
    await access(ENTRYPOINT, constants.X_OK);
    await access(BOOTSTRAP, constants.R_OK);
    check(
        !(await exists("/data/.created-at")),
        "requires pristine /data (existing creation marker refused)"
    );
    check(
        (await readdir("/data")).every((name) =>
            ["workspace", "config"].includes(name)
        ),
        "requires pristine /data (unexpected entries refused)"
    );
    for (const name of ["workspace", "config"]) {
        const entry = await exists(`/data/${name}`);
        check(
            !entry ||
                (entry.isDirectory() &&
                    (await readdir(`/data/${name}`)).length === 0),
            `existing /data/${name} data refused`
        );
    }
    const provenance = JSON.parse(
        await readFile("/usr/local/share/magda-agent/dsh-source.json", "utf8")
    );
    check(
        /^[a-f0-9]{40}$/.test(provenance.sha) &&
            provenance.packages?.some((pkg) => pkg.name === "@deepseek-ai/dsh"),
        "source provenance missing CLI identity"
    );
    check(
        (
            await realpath("/usr/local/lib/node_modules/@deepseek-ai/dsh")
        ).startsWith(`${ASSEMBLY}/`),
        "global CLI does not resolve to isolated runtime assembly"
    );
    const WebSocket = createRequire(
        `${ASSEMBLY}/@deepseek-ai/dsh/package.json`
    )("ws");
    root = await mkdtemp("/tmp/magda-image-web-");
    for (const name of ["config", "workspace", "home", "data", "agents"])
        await mkdir(path.join(root, name), { recursive: true, mode: 0o700 });
    await redirectEmptyDataDirectory("config", path.join(root, "config"));
    await redirectEmptyDataDirectory("workspace", path.join(root, "workspace"));
    markerOwned = true;
    // Deliberately do not inherit credentials, DSH flags, Node preload hooks, or proxies.
    const env = {
        PATH: "/usr/local/bin:/usr/bin:/bin",
        LANG: "C.UTF-8",
        HOME: path.join(root, "home"),
        TMPDIR: root,
        DSH_HOME: path.join(root, "home/dsh"),
        DSH_AGENTS_HOME: path.join(root, "agents"),
        XDG_CONFIG_HOME: path.join(root, "config"),
        XDG_DATA_HOME: path.join(root, "data"),
        XDG_CACHE_HOME: path.join(root, "cache"),
        DSH_TELEMETRY_DISABLED: "1",
        DSH_TELEMETRY_MODE: "DISABLED",
        DSH_PERMISSION_MODE: "workspace-write",
        DSH_BUNDLED_SKILL_DIR: "/usr/local/lib/magda-agent/skills",
        DSH_BROWSER_AUTH: "true",
        DSH_LAUNCH_TOKEN_FILE: path.join(root, "launch-token"),
        MAGDA_PYTHON_CACHE_ROOT: path.join(
            root,
            "workspace/agent-harness/default-workspace/.cache"
        ),
        UV_CACHE_DIR: path.join(
            root,
            "workspace/agent-harness/default-workspace/.cache/uv"
        ),
        PIP_CACHE_DIR: path.join(
            root,
            "workspace/agent-harness/default-workspace/.cache/pip"
        ),
        MAGDA_PYTHON_TMPDIR: path.join(
            root,
            "workspace/agent-harness/default-workspace/.tmp"
        ),
        MAGDA_PYTHON_VENV_ROOT: path.join(
            root,
            "workspace/agent-harness/default-workspace/.venvs"
        ),
        UV_PYTHON_INSTALL_DIR: path.join(
            root,
            "workspace/agent-harness/default-workspace/.python"
        ),
        UV_PYTHON_INSTALL_BIN: "0",
        UV_PYTHON_DOWNLOADS: "manual",
        UV_PYTHON_PREFERENCE: "system",
        PIP_REQUIRE_VIRTUALENV: "true",
        MAGDA_R_HOME: path.join(
            root,
            "workspace/agent-harness/default-workspace/.R"
        ),
        MAGDA_R_LIBRARY_ROOT: path.join(
            root,
            "workspace/agent-harness/default-workspace/.R/library"
        ),
        MAGDA_R_CACHE_ROOT: path.join(
            root,
            "workspace/agent-harness/default-workspace/.cache"
        ),
        MAGDA_R_TMPDIR: path.join(
            root,
            "workspace/agent-harness/default-workspace/.tmp"
        ),
        MAGDA_R_REPOSITORY_URL: process.env.MAGDA_R_REPOSITORY_URL,
        npm_config_cache: path.join(
            root,
            "workspace/agent-harness/default-workspace/.cache/npm"
        ),
        npm_config_prefix: path.join(
            root,
            "workspace/agent-harness/default-workspace/.npm-global"
        ),
        MAGDA_NODE_TMPDIR: path.join(
            root,
            "workspace/agent-harness/default-workspace/.tmp"
        )
    };
    const assistantMarker = `image-web-assistant-${randomUUID()}`;
    const inflateMarker = `image-web-overflow-${randomUUID()}`;
    let overflowed = false;
    const qwenInflateMarker = `image-web-qwen-overflow-${randomUUID()}`;
    let qwenOverflowed = false;
    const userMarker = `image-web-user-${randomUUID()}`;
    const llmRequests = [];
    const llm = await fixture(async (req, res) => {
        const chat = req.url.endsWith("/chat/completions");
        if (
            req.method !== "POST" ||
            !(chat || req.url.endsWith("/responses"))
        ) {
            res.writeHead(404);
            res.end();
            return;
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
            size += chunk.length;
            check(size < 8 * 1024 * 1024, "mock LLM request too large");
            chunks.push(chunk);
        }
        const body = JSON.parse(Buffer.concat(chunks).toString());
        llmRequests.push({
            body,
            authorization: req.headers.authorization,
            url: req.url
        });
        res.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-store"
        });
        // Usage above the context window is a context overflow: DSH compacts
        // the session and retries, as it would for a long session. Once only,
        // so the retry succeeds.
        const latestInput = JSON.stringify(body.input?.slice?.(-1) ?? "");
        const overflow = !overflowed && latestInput.includes(inflateMarker);
        if (overflow) overflowed = true;
        if (chat) {
            const latest = JSON.stringify(body.messages?.slice?.(-1) ?? "");
            const qwenOverflow =
                !qwenOverflowed && latest.includes(qwenInflateMarker);
            if (qwenOverflow) qwenOverflowed = true;
            // Usage above the plugin's compaction threshold (80% of 131,072),
            // below the window, so the next step compacts first. The answer is
            // long enough to be the retained recent part, leaving the earlier
            // turns to summarise.
            res.end(
                qwenOverflow
                    ? chatEvents(
                          `${assistantMarker} ${"retained text ".repeat(
                              12_000
                          )}`,
                          120_000
                      )
                    : chatEvents(assistantMarker)
            );
            return;
        }
        res.end(responseEvents(assistantMarker, overflow ? 200_000 : 10));
    });
    const magda = await fixture((req, res) => {
        // Empty catalog/skills fixture; no real MAGDA endpoint is contacted.
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
            JSON.stringify({ records: [], hasMore: false, nextPageToken: "" })
        );
    });
    const payload = {
        version: 1,
        userId: "image-fixture-user",
        magda: {
            baseUrl: magda,
            apiKeyId: "image-fixture-key-id",
            apiKey: "image-fixture-magda-key"
        },
        // Only per-user values: the model config is Pod env (#3965).
        llm: {
            baseUrl: `${llm}/v1`,
            authorization: "image-fixture-llm-key"
        }
    };
    // MAGDA_LLM_MODEL_CONFIG, as the Helm helper agent-services.workspaceModelJson
    // renders it (without the provider model, which stays out of the
    // Workspace). Each stage below restarts the runtime with another config.
    const MODEL = "image-test-model";
    const defaultEfforts = {
        low: "low",
        medium: "medium",
        high: "high",
        xhigh: "xhigh",
        max: "max"
    };
    const modelConfig = (overrides) =>
        JSON.stringify({
            alias: MODEL,
            displayName: "Image Test Model",
            contextWindow: 128000,
            maxTokens: 2048,
            imageInput: false,
            reasoningEfforts: defaultEfforts,
            reasoningEffort: "medium",
            auxiliaryReasoningEffort: "medium",
            ...overrides
        });
    const bootstrap = async (value) => {
        const running = launch(process.execPath, [BOOTSTRAP], {
            ...env,
            MAGDA_AGENT_BOOTSTRAP_DATA_ROOT: root,
            MAGDA_AGENT_BOOTSTRAP_SKIP_RESTART: "1"
        });
        running.child.stdin.end(JSON.stringify(value));
        await until(() => running.closed, 10_000, "bootstrap exit");
        const result = await running.done;
        check(result.code === 0 && !running.error, "bootstrap failed");
        await stop(running);
    };
    stage("bootstrap per-user credentials, without the model config");
    await bootstrap(payload);
    const envFile = path.join(root, "config/magda-agent.env");
    check(
        !/MAGDA_LLM_(?:MODEL|REASONING|CONTEXT|MAX_TOKENS)/.test(
            await readFile(envFile, "utf8")
        ),
        "bootstrap persisted a model value"
    );
    for (const relative of [
        "config/mgd/config.json",
        "config/magda-agent.env",
        "config/magda-agent-bootstrap.json"
    ]) {
        check(
            ((await stat(path.join(root, relative))).mode & 0o777) === 0o600,
            `bootstrap file mode is not 0600: ${relative}`
        );
    }
    const savedConfig = JSON.parse(
        await readFile(path.join(root, "config/mgd/config.json"), "utf8")
    );
    check(
        savedConfig.profiles[savedConfig.activeProfile].baseUrl === magda,
        "bootstrap MAGDA endpoint mismatch"
    );
    const start = async (port = "0") => {
        await rm(env.DSH_LAUNCH_TOKEN_FILE, { force: true });
        const running = launch(
            ENTRYPOINT,
            ["--host", "127.0.0.1", "--port", port],
            env
        );
        running.child.stdin.end();
        const ready = await until(
            async () => {
                check(
                    !running.closed && !running.error,
                    "stock entrypoint exited before readiness"
                );
                if (!(await exists(env.DSH_LAUNCH_TOKEN_FILE)))
                    return undefined;
                const token = (
                    await readFile(env.DSH_LAUNCH_TOKEN_FILE, "utf8")
                ).trim();
                check(
                    /^[A-Za-z0-9_-]{43}$/.test(token),
                    "malformed wrapper token file"
                );
                secrets.add(token);
                const match = /dsh web: (http:\/\/[^\s]+)/.exec(running.output);
                if (!match) return undefined;
                const url = new URL(match[1]);
                check(
                    url.hostname === "127.0.0.1" && url.pathname === "/",
                    "launch URL was not loopback root"
                );
                check(
                    !running.output.includes(token),
                    "wrapper leaked launch token into output"
                );
                check(
                    ((await stat(env.DSH_LAUNCH_TOKEN_FILE)).mode & 0o777) ===
                        0o600,
                    "launch-token mode is not 0600"
                );
                return { running, token, origin: url.origin };
            },
            60_000,
            "stock entrypoint launch-token handoff"
        );
        return ready;
    };
    stage("refuse to start without the model config");
    {
        const running = launch(
            ENTRYPOINT,
            ["--host", "127.0.0.1", "--port", "0"],
            env
        );
        running.child.stdin.end();
        await until(() => running.closed, 30_000, "entrypoint refusal");
        const result = await running.done;
        check(
            result.code !== 0 &&
                running.output.includes(
                    "MAGDA_LLM_MODEL_CONFIG must be the deployment's model config JSON"
                ),
            "entrypoint started without MAGDA_LLM_MODEL_CONFIG"
        );
        await stop(running);
    }
    stage("stock entrypoint startup and anonymous HTTP/WS rejection");
    // Stage A: the default model, with cheaper titles and compaction.
    env.MAGDA_LLM_MODEL_CONFIG = modelConfig({
        auxiliaryReasoningEffort: "low"
    });
    const first = await start();
    check(
        (await request(`${first.origin}/`)).status === 401,
        "anonymous index was not rejected"
    );
    check(
        (await request(`${first.origin}/?token=invalid`)).status === 401,
        "invalid launch token was not rejected"
    );
    const anonymousRpc = await request(
        `${first.origin}/api/settings/describe`,
        {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                type: "client-request",
                rpcId: "anonymous",
                method: "settings/describe",
                payload: { args: {} }
            })
        }
    );
    check(anonymousRpc.status === 401, "anonymous RPC was not rejected");
    await connect(WebSocket, first.origin, { origin: first.origin }, 401);
    stage("launch-token redirect/cookie exchange and delivered Web assets");
    const exchange = await request(`${first.origin}/?token=${first.token}`);
    check(
        exchange.status === 303 && exchange.headers.location === "./",
        "launch-token exchange did not redirect to clean root"
    );
    check(
        exchange.headers["cache-control"] === "no-store" &&
            exchange.headers["referrer-policy"] === "no-referrer",
        "launch-token exchange lacks privacy headers"
    );
    const setCookie = exchange.headers["set-cookie"]?.find((value) =>
        value.startsWith("dsh-auth-")
    );
    check(
        setCookie &&
            setCookie.includes("HttpOnly") &&
            setCookie.includes("SameSite=Strict") &&
            setCookie.includes("Path=/"),
        "launch-token exchange lacks protected cookie"
    );
    const cookie = setCookie.split(";", 1)[0];
    secrets.add(cookie);
    const duplicate = await request(
        `${first.origin}/?token=${first.token}&token=${first.token}`
    );
    check(
        duplicate.status === 401,
        "duplicate launch-token query was accepted"
    );
    const page = await request(`${first.origin}/`, { headers: { cookie } });
    check(
        page.status === 200 &&
            /text\/html/.test(page.headers["content-type"] || ""),
        "authenticated index unavailable"
    );
    const rawBoot = /globalThis\["__DSH_BOOT__"\] = ([\s\S]*?)<\/script>/.exec(
        page.text
    )?.[1];
    check(rawBoot, "served page lacks injected DSH boot graph");
    const boot = JSON.parse(rawBoot);
    check(
        boot.entries?.some(
            (entry) => entry.id === "@magda/dsh-client-managed-profile"
        ),
        "managed client plugin absent from live boot graph"
    );
    for (const disabled of [
        "ui-settings-models",
        "ui-settings-plugins",
        "ui-plugin-manager"
    ]) {
        check(
            !boot.entries.some(
                (entry) => entry.id === `@deepseek-ai/dsh-client-${disabled}`
            ),
            `disabled managed UI plugin loaded: ${disabled}`
        );
    }
    const assets = new Map();
    for (const match of page.text.matchAll(/<(script|link)\b[^>]*>/gi)) {
        const tag = match[0];
        const value = /\b(?:src|href)=["']([^"']+)["']/i.exec(tag)?.[1];
        if (
            !value ||
            !(
                match[1].toLowerCase() === "script" ||
                /\brel=["']stylesheet["']/i.test(tag)
            )
        )
            continue;
        const decoded = value.replaceAll("&amp;", "&");
        const url = new URL(decoded, `${first.origin}/`);
        check(
            url.origin === first.origin,
            "index referenced a non-loopback asset"
        );
        assets.set(url.href, /\.css(?:\?|$)/.test(url.pathname) ? "css" : "js");
    }
    for (const batch of boot.batches || [])
        assets.set(new URL(batch.url, `${first.origin}/`).href, "js");
    const managed = boot.entries.find(
        (entry) => entry.id === "@magda/dsh-client-managed-profile"
    );
    assets.set(new URL(managed.url, `${first.origin}/`).href, "managed");
    check(
        [...assets.values()].includes("css") &&
            [...assets.values()].includes("js"),
        "index lacks JS/CSS assets"
    );
    for (const [url, kind] of assets) {
        const asset = await request(url, { headers: { cookie } });
        check(
            asset.status === 200 && asset.text.length > 20,
            `served ${kind} asset missing or empty`
        );
        check(
            !/^\s*<!doctype html/i.test(asset.text),
            `${kind} asset fell back to HTML`
        );
        check(
            (kind === "css" ? /text\/css/ : /(?:java|ecma)script/).test(
                asset.headers["content-type"] || ""
            ),
            `${kind} asset MIME type incorrect`
        );
        if (kind === "managed")
            check(
                asset.text.includes("magda-managed-dsh-profile"),
                "managed plugin bundle not actually served"
            );
    }
    await rpc(first.origin, cookie, "settings/describe", {});
    const isTitleRequest = ({ body }) =>
        JSON.stringify(body).includes(
            "Create a concise title for an AI coding-assistant session"
        );
    const isCompactionRequest = ({ body }) =>
        JSON.stringify(body).includes(
            "Do NOT mention this summarization request"
        );
    const isTurnRequest = (sent) =>
        sent.body.tools?.length > 0 &&
        !isTitleRequest(sent) &&
        !isCompactionRequest(sent);
    // DSH asks for a title once a session's first prompt is answered.
    const titleRequestsAfter = async (from) => {
        await until(
            () => llmRequests.slice(from).some(isTitleRequest),
            30_000,
            "session title request"
        );
        return llmRequests.slice(from).filter(isTitleRequest);
    };
    const effortOf = (sent) => sent.body.reasoning?.effort;
    // Requests may send `effort: "none"` only where the model declares
    // `off: none` and the deployment chose it (#3963).
    const checkNoDisabledReasoning = (requests) =>
        check(
            !requests.some((sent) => effortOf(sent) === "none"),
            "a provider request disabled reasoning (effort none)"
        );
    // The levels DSH's reasoning selector would offer for Magda's model; other
    // providers' catalog models are listed too.
    const offeredEfforts = async (origin) => {
        const catalog = await rpc(origin, cookie, "session/modelCatalog", {});
        const efforts = [];
        let found = false;
        JSON.stringify(catalog, (key, value) => {
            if (value?.id === MODEL && typeof value === "object") {
                found = true;
                if (Array.isArray(value.reasoning?.efforts))
                    efforts.push(
                        ...value.reasoning.efforts.map((effort) => effort.id)
                    );
            }
            return value;
        });
        check(found, `model catalog omitted ${MODEL}`);
        return efforts;
    };
    // One new session and prompt: its first turn request and title request.
    const promptNewSession = async (origin, text) => {
        const from = llmRequests.length;
        const session = await rpc(origin, cookie, "session/create", {
            request: {}
        });
        const prompted = await rpc(origin, cookie, "session/prompt", {
            request: {
                requestId: randomUUID(),
                sessionId: session.sessionId,
                mode: "queue",
                content: [{ type: "text", text }]
            }
        });
        check(prompted.accepted === true, "session prompt was not accepted");
        const [title] = await titleRequestsAfter(from);
        const turn = llmRequests.slice(from).find(isTurnRequest);
        check(turn, "no turn request for the prompt");
        return {
            turn,
            title,
            requests: llmRequests.slice(from),
            sessionId: session.sessionId
        };
    };
    const checkEfforts = (situation, sent, expected) => {
        for (const [name, request] of Object.entries(sent))
            check(
                expected[name] === undefined
                    ? request.body.reasoning === undefined
                    : effortOf(request) === expected[name],
                `${situation}: ${name} sent ${JSON.stringify(
                    request.body.reasoning
                )}, expected ${expected[name] ?? "no reasoning option"}`
            );
    };
    stage("authenticated remote.mux session/follow and local mock LLM turn");
    // The model's own levels; #3963: no Off level, which the default model
    // can't use.
    const efforts = await offeredEfforts(first.origin);
    check(
        JSON.stringify(efforts) === JSON.stringify(Object.keys(defaultEfforts)),
        `model catalog offered reasoning efforts ${JSON.stringify(efforts)}`
    );
    const created = await rpc(first.origin, cookie, "session/create", {
        request: {}
    });
    check(
        typeof created.sessionId === "string",
        "session/create omitted session id"
    );
    const prompted = await rpc(first.origin, cookie, "session/prompt", {
        request: {
            requestId: randomUUID(),
            sessionId: created.sessionId,
            mode: "queue",
            content: [{ type: "text", text: userMarker }]
        }
    });
    check(prompted.accepted === true, "session prompt was not accepted");
    const hasMarker = (page, marker, type) =>
        page.records?.some(
            (record) =>
                record.type === "event" &&
                record.event?.type === type &&
                JSON.stringify(record.event.data).includes(marker)
        );
    await until(
        async () =>
            hasMarker(
                await history(
                    WebSocket,
                    first.origin,
                    cookie,
                    created.sessionId
                ),
                assistantMarker,
                "assistant/message"
            ),
        30_000,
        "assistant history from local Responses fixture"
    );
    const requestWithTools = llmRequests.find(({ body }) =>
        body.tools?.some((tool) => tool.name === "magda_agent_skill_publish")
    );
    check(
        requestWithTools,
        "managed Agent Skill tools absent from real provider request"
    );
    check(
        requestWithTools.authorization ===
            `Bearer ${payload.llm.authorization}`,
        "provider did not use bootstrap authorization"
    );
    check(
        JSON.stringify(requestWithTools.body).includes(
            "Reusable workflows in MAGDA Agent Workspace"
        ),
        "managed workflow guidance absent from real provider request"
    );
    check(
        requestWithTools.body.model === MODEL,
        "provider did not use the configured model alias"
    );
    // Stage A: turns at reasoningEffort, the title at auxiliaryReasoningEffort.
    const titleRequests = await titleRequestsAfter(0);
    // Room for reasoning tokens as well as the title text (#3963).
    check(
        titleRequests[0].body.max_output_tokens === 1024,
        `title request output cap was ${titleRequests[0].body.max_output_tokens}`
    );
    checkEfforts(
        "auxiliary effort low",
        {
            turn: requestWithTools,
            title: titleRequests[0]
        },
        { turn: "medium", title: "low" }
    );
    stage("context compaction at the auxiliary effort");
    // A follow-up prompt that overflows the context: DSH compacts the session
    // and retries, at the provider default effort.
    check(
        (
            await rpc(first.origin, cookie, "session/prompt", {
                request: {
                    requestId: randomUUID(),
                    sessionId: created.sessionId,
                    mode: "queue",
                    content: [
                        { type: "text", text: `${inflateMarker} ${userMarker}` }
                    ]
                }
            })
        ).accepted === true,
        "follow-up prompt was not accepted"
    );
    await until(
        () => llmRequests.some(isCompactionRequest),
        60_000,
        "context compaction request"
    );
    checkEfforts(
        "auxiliary effort low",
        {
            compaction: llmRequests.find(isCompactionRequest)
        },
        { compaction: "low" }
    );
    checkNoDisabledReasoning(llmRequests);
    // DSH's Office skills and their interpreter tool reach the real provider
    // request by default, without any user, mgd or project skill setup.
    check(
        requestWithTools.body.tools?.some(
            (tool) => tool.name === "load_workspace_dependencies"
        ),
        "load_workspace_dependencies absent from real provider request"
    );
    const catalog = JSON.stringify(
        llmRequests.map(({ body }) => body.input ?? body)
    );
    for (const skill of ["office-docx", "office-pptx", "office-xlsx"])
        check(
            catalog.includes(skill),
            `${skill} absent from the model's skill catalog: ${catalog
                .slice(
                    Math.max(0, catalog.indexOf("python-dependencies") - 400)
                )
                .slice(0, 1200)}`
        );
    const markerFile = path.join(
        root,
        "workspace/image-web-persistence-marker"
    );
    await writeFile(markerFile, userMarker, { mode: 0o600 });
    const createdAt = await readFile("/data/.created-at", "utf8");
    stage("stop/start persistence, cookie survival and old-token rejection");
    await stop(first.running);
    // Stage B: the restarted runtime uses the model config it's started with,
    // as a resumed Workspace does after the Manager refreshes it (#3965).
    // Efforts left to the provider: no reasoning option at all.
    env.MAGDA_LLM_MODEL_CONFIG = modelConfig({
        reasoningEffort: "",
        auxiliaryReasoningEffort: ""
    });
    // Cookies are authority-bound: retain the first port across the restart.
    env.DSH_PUBLIC_URL = first.origin;
    const second = await start(new URL(first.origin).port);
    check(second.token !== first.token, "restart reused launch token");
    check(
        (await request(`${second.origin}/?token=${first.token}`)).status ===
            401,
        "old process token remained valid after restart"
    );
    const persisted = await request(`${first.origin}/`, {
        headers: { cookie }
    });
    check(
        persisted.status === 200,
        "browser cookie did not survive same-authority restart"
    );
    check(
        (await readFile(markerFile, "utf8")) === userMarker &&
            (await readFile("/data/.created-at", "utf8")) === createdAt,
        "workspace/creation marker did not persist"
    );
    const persistedHistory = await history(
        WebSocket,
        first.origin,
        cookie,
        created.sessionId
    );
    check(
        hasMarker(persistedHistory, assistantMarker, "assistant/message") &&
            JSON.stringify(persistedHistory).includes(userMarker),
        "session history did not survive restart"
    );
    check(
        ((await stat(path.join(env.DSH_HOME, ".credentials.yaml"))).mode &
            0o777) ===
            0o600,
        "persistent browser credential mode is not 0600"
    );
    stage("efforts left to the provider");
    const leftToProvider = await promptNewSession(
        second.origin,
        `${userMarker}-provider`
    );
    checkEfforts(
        'reasoningEffort ""',
        { turn: leftToProvider.turn, title: leftToProvider.title },
        {}
    );
    checkNoDisabledReasoning(llmRequests);
    await stop(second.running);

    stage("reasoning off, declared as off: none and chosen");
    const offEfforts = { off: "none", ...defaultEfforts };
    env.MAGDA_LLM_MODEL_CONFIG = modelConfig({
        reasoningEfforts: offEfforts,
        reasoningEffort: "off",
        auxiliaryReasoningEffort: "off"
    });
    const third = await start(new URL(first.origin).port);
    const offeredWithOff = await offeredEfforts(third.origin);
    check(
        JSON.stringify(offeredWithOff) ===
            JSON.stringify(["off", ...Object.keys(defaultEfforts)]),
        `model catalog offered reasoning efforts ${JSON.stringify(
            offeredWithOff
        )}`
    );
    const off = await promptNewSession(third.origin, `${userMarker}-off`);
    checkEfforts(
        "reasoningEffort off",
        { turn: off.turn, title: off.title },
        { turn: "none", title: "none" }
    );
    const beforeNonReasoning = llmRequests.length;
    await stop(third.running);

    stage("a model that doesn't reason");
    env.MAGDA_LLM_MODEL_CONFIG = modelConfig({
        reasoningEfforts: false,
        reasoningEffort: "",
        auxiliaryReasoningEffort: ""
    });
    const fourth = await start(new URL(first.origin).port);
    const offeredNone = await offeredEfforts(fourth.origin);
    check(
        offeredNone.length === 0,
        `model that doesn't reason offered ${JSON.stringify(offeredNone)}`
    );
    const nonReasoning = await promptNewSession(
        fourth.origin,
        `${userMarker}-plain`
    );
    checkEfforts(
        "reasoningEfforts false",
        { turn: nonReasoning.turn, title: nonReasoning.title },
        {}
    );
    checkNoDisabledReasoning(llmRequests.slice(beforeNonReasoning));
    for (const token of secrets)
        check(
            !fourth.running.output.includes(token),
            "child output leaked an authentication secret"
        );
    // Without qwenLocal the Qwen layer stays off (#3998): the standard adapter
    // sends every model request to the Responses API.
    check(
        [first, second, third, fourth].every(
            (started) =>
                !started.running.output.includes(
                    "Qwen local-model support enabled"
                )
        ),
        "a Workspace without qwenLocal enabled the Qwen local-model layer"
    );
    check(
        llmRequests.length > 0 &&
            llmRequests.every((sent) => sent.url.endsWith("/v1/responses")),
        "a model request without qwenLocal did not use the Responses API"
    );
    await stop(fourth.running);

    stage("a Qwen model served locally: dsh-qwen38-local-qol (#3998)");
    // The plugin's adapter replaces the standard one on the same route and
    // credential, through Chat Completions; the standard preset uses its
    // compaction backend. The values are what Helm renders for qwenLocal: {}.
    env.MAGDA_LLM_MODEL_CONFIG = modelConfig({
        contextWindow: 131072,
        maxTokens: 16384,
        reasoningEfforts: {
            off: "none",
            low: "low",
            medium: "medium",
            xhigh: "xhigh"
        },
        reasoningEffort: "medium",
        auxiliaryReasoningEffort: "medium",
        qwenLocal: {
            dialect: "omlx",
            thinkingBudgets: { low: 2048, medium: 4096, xhigh: 8192 },
            compactThresholdPct: 80,
            summaryMaxTokens: 24576,
            summarize: {
                images: "strip",
                keepTurns: 5,
                toolChars: 2000,
                capRatio: 0.75
            }
        }
    });
    const beforeQwen = llmRequests.length;
    const fifth = await start(new URL(first.origin).port);
    check(
        fifth.running.output.includes("Qwen local-model support enabled"),
        "entrypoint did not enable the Qwen local-model layer"
    );
    const qwenOffered = await offeredEfforts(fifth.origin);
    check(
        JSON.stringify(qwenOffered) ===
            JSON.stringify(["off", "low", "medium", "xhigh"]),
        `Qwen model catalog offered reasoning efforts ${JSON.stringify(
            qwenOffered
        )}`
    );
    const qwen = await promptNewSession(fifth.origin, `${userMarker}-qwen`);
    const qwenRequests = () => llmRequests.slice(beforeQwen);
    check(
        qwenRequests().every((sent) =>
            sent.url.endsWith("/v1/chat/completions")
        ),
        "a Qwen request did not use Chat Completions on the Magda route"
    );
    check(
        qwen.turn.authorization === `Bearer ${payload.llm.authorization}` &&
            qwen.turn.body.model === MODEL &&
            qwen.turn.body.stream_options?.include_usage === true,
        "Qwen turn did not use the bootstrap credential, alias and usage"
    );
    check(
        qwen.turn.body.tools?.some(
            (tool) => tool.function?.name === "magda_agent_skill_publish"
        ),
        "managed tools absent from the Qwen turn"
    );
    const thinking = ({ body }) =>
        JSON.stringify({
            enable: body.chat_template_kwargs?.enable_thinking,
            effort: body.reasoning_effort,
            budget: body.thinking_budget
        });
    check(
        thinking(qwen.turn) ===
            JSON.stringify({ enable: true, effort: "medium", budget: 4096 }),
        `Qwen turn thinking controls ${thinking(qwen.turn)}`
    );
    check(
        thinking(qwen.title) === JSON.stringify({ enable: false }),
        `Qwen title thinking controls ${thinking(qwen.title)}`
    );
    // A follow-up whose usage passes the compaction threshold: the plugin
    // compacts at the next step boundary, before the next prompt's request.
    const qwenPrompt = async (text) =>
        check(
            (
                await rpc(fifth.origin, cookie, "session/prompt", {
                    request: {
                        requestId: randomUUID(),
                        sessionId: qwen.sessionId,
                        mode: "queue",
                        content: [{ type: "text", text }]
                    }
                })
            ).accepted === true,
            "Qwen follow-up prompt was not accepted"
        );
    await qwenPrompt(qwenInflateMarker);
    await until(
        async () =>
            JSON.stringify(
                await history(WebSocket, fifth.origin, cookie, qwen.sessionId)
            ).includes('"turn":2,"reason":{"kind":"completed"}'),
        30_000,
        "Qwen turn above the compaction threshold"
    );
    await qwenPrompt(`${userMarker}-qwen-after`);
    await until(
        () => qwenRequests().some(isCompactionRequest),
        60_000,
        "Qwen context compaction request"
    );
    const qwenCompaction = qwenRequests().find(isCompactionRequest);
    // The plugin's backend: thinking off, and the summary's output cap derived
    // from the context window with summaryMaxTokens as its floor.
    check(
        thinking(qwenCompaction) === JSON.stringify({ enable: false }) &&
            qwenCompaction.body.max_tokens === 24576,
        `Qwen compaction request ${thinking(qwenCompaction)} max_tokens ${
            qwenCompaction.body.max_tokens
        }`
    );
    await stop(fifth.running);

    stage("a Qwen model with some of the plugin's levels declared");
    // The plugin's efforts option, from reasoningEfforts: it offers exactly
    // the declared levels, here without off. Titles still run thinking off.
    env.MAGDA_LLM_MODEL_CONFIG = modelConfig({
        contextWindow: 131072,
        maxTokens: 16384,
        reasoningEfforts: { low: "low", medium: "medium" },
        reasoningEffort: "medium",
        auxiliaryReasoningEffort: "medium",
        qwenLocal: {
            dialect: "omlx",
            thinkingBudgets: { low: 2048, medium: 4096 },
            compactThresholdPct: 80,
            summaryMaxTokens: 24576,
            summarize: {
                images: "strip",
                keepTurns: 5,
                toolChars: 2000,
                capRatio: 0.75
            }
        }
    });
    const sixth = await start(new URL(first.origin).port);
    const partialOffered = await offeredEfforts(sixth.origin);
    check(
        JSON.stringify(partialOffered) === JSON.stringify(["low", "medium"]),
        `Qwen model with low and medium declared offered ${JSON.stringify(
            partialOffered
        )}`
    );
    const partial = await promptNewSession(
        sixth.origin,
        `${userMarker}-qwen-partial`
    );
    check(
        thinking(partial.turn) ===
            JSON.stringify({ enable: true, effort: "medium", budget: 4096 }) &&
            thinking(partial.title) === JSON.stringify({ enable: false }),
        `Qwen model with low and medium declared: turn ${thinking(
            partial.turn
        )}, title ${thinking(partial.title)}`
    );
    await stop(sixth.running);
    for (const running of children)
        for (const token of secrets)
            check(
                !running.output.includes(token),
                "child output leaked an authentication secret"
            );
    console.log(
        `image-web: PASS source=${provenance.sha}; bootstrap, auth, assets, managed plugins, WS, mock LLM, restart/history, model config and reasoning efforts (turn, title, compaction), Qwen local-model layer`
    );
    console.log(
        "image-web: caveat: stock launch token is process-scoped/reusable, not consumed by exchange; no browser rendering or Manager/KAS/ingress validation"
    );
} catch (error) {
    failed = error;
} finally {
    clearTimeout(watchdog);
    process.off("SIGTERM", onSignal);
    process.off("SIGINT", onSignal);
    for (const socket of sockets) socket.terminate();
    for (const running of [...children]) {
        if (failed)
            console.error(
                `image-web: captured child output (redacted):\n${redact(
                    running.output
                )}`
            );
        try {
            await stop(running);
        } catch (error) {
            failed ||= error;
        }
    }
    for (const server of servers) {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
    }
    try {
        if (markerOwned) await rm("/data/.created-at", { force: true });
        for (const entry of redirects.reverse()) {
            if (entry.linked) {
                check(
                    (await lstat(entry.file)).isSymbolicLink() &&
                        (await readlink(entry.file)).startsWith(`${root}/`),
                    "refusing to remove changed /data fixture link"
                );
                await rm(entry.file);
            }
            if (entry.previous)
                await mkdir(entry.file, { mode: entry.previous.mode & 0o777 });
        }
        if (root) {
            check(
                root.startsWith("/tmp/magda-image-web-"),
                "refusing unexpected cleanup path"
            );
            await rm(root, { recursive: true, force: true });
        }
    } catch (error) {
        failed ||= error;
    }
}
if (failed) {
    console.error(
        `image-web: FAIL during ${lastStage}: ${redact(
            failed.message || failed
        )}`
    );
    process.exitCode = 1;
}
