import http, { IncomingMessage, ServerResponse } from "node:http";
import { Duplex } from "node:stream";
import { AgentKubernetesClient } from "./kubernetes.js";
import {
    AgentAuthorizationError,
    AuthOptions,
    authenticateWorkspaceToken
} from "./auth.js";
import { AuthenticatedUser, ManagerConfig, SandboxClaim } from "./types.js";
import type { ActivitySnapshotToken } from "./webSocketActivity.js";
import {
    DshSessionStatusFrameParser,
    ForegroundActivityTracker,
    runningSessionIds
} from "./webSocketActivity.js";

const DROP_REQUEST_HEADERS = new Set([
    "host",
    "cookie",
    "x-magda-session",
    "x-magda-tenant-id",
    "x-magda-api-key",
    "x-magda-api-key-id",
    "authorization",
    "proxy-authorization"
]);

/** DSH Web's attachment upload route, streamed rather than buffered. */
export const DSH_UPLOAD_PATH = "/api/session/uploadFileBinary";
export const DEFAULT_RUNTIME_MAX_UPLOAD_BYTES = 1024 * 1024 * 1024;
/**
 * How long a proxied DSH request may go without any data before the proxy ends
 * it. Some DSH commands answer only when their work is done: the Compact
 * command (`/compact`) waits for the model to write the summary, which takes
 * minutes on a slow local model (#4002).
 */
export const DEFAULT_RUNTIME_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

/**
 * How long a slash command (`commands/execute`) may wait for DSH before the
 * proxy starts its answer and keeps it alive. A proxy in front of the site
 * (a CDN, a load balancer) often ends a request that sends nothing for a
 * minute or two, which cut `/compact` off on a slow model (#4034).
 */
export const DEFAULT_RUNTIME_COMMAND_KEEPALIVE_MS = 15 * 1000;

/** Whether a request runs a slash command, such as `/compact`. */
export function isSlashCommand(method: string | undefined, path: string) {
    return (
        (method || "GET").toUpperCase() === "POST" &&
        new URL(path, "http://runtime.invalid").pathname ===
            "/api/commands/execute"
    );
}

/** Whether a response's content type is JSON. */
function isJson(contentType: string | undefined) {
    return (
        (contentType || "").split(";", 1)[0].trim().toLowerCase() ===
        "application/json"
    );
}

/** The runtime sent nothing for the idle timeout; answered with 504. */
class RuntimeTimeoutError extends Error {}

function proxyErrorAnswer(error: unknown): [number, string] {
    return error instanceof RuntimeTimeoutError
        ? [504, error.message]
        : [502, "Agent runtime unavailable"];
}

/**
 * A long-lived proxied stream: a WebSocket's socket, or the response of an
 * SSE stream. Both end on Workspace reset and access revocation.
 */
interface ProxiedStream {
    destroy(): unknown;
    once(event: "close" | "error", listener: () => void): unknown;
}

/** Whether a response is a Server-Sent Events stream. */
export function isEventStream(contentType: string | undefined) {
    return (
        (contentType || "").split(";", 1)[0].trim().toLowerCase() ===
        "text/event-stream"
    );
}

export function isStreamedUpload(method: string | undefined, path: string) {
    return (
        (method || "GET").toUpperCase() === "POST" &&
        new URL(path, "http://runtime.invalid").pathname === DSH_UPLOAD_PATH
    );
}

function sendJson(res: ServerResponse, status: number, message: string) {
    if (res.headersSent || res.writableEnded) return;
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify({ message }));
}

/** Limits for reading the rest of a request after answering it early. */
export interface LingerLimits {
    lingerSeconds: number;
    maxDiscardBytes: number;
}

// Connections closing after an early answer: see `lingerAfterResponse`.
const closingSockets = new WeakSet<Duplex>();

/**
 * Whether `socket` is closing after an early answer. The Manager's server
 * drops any further request or upgrade on it (see server.ts).
 */
export function isClosingConnection(socket: Duplex) {
    return closingSockets.has(socket);
}

export const DEFAULT_LINGER_LIMITS: LingerLimits = {
    lingerSeconds: 5,
    maxDiscardBytes: 16 * 1024 * 1024
};

/** Whether `req` has a body that hasn't fully arrived yet. */
function hasIncompleteBody(req: IncomingMessage) {
    if (req.complete || req.readableEnded) return false;
    return (
        Number(req.headers["content-length"]) > 0 ||
        req.headers["transfer-encoding"] !== undefined
    );
}

/**
 * Lingering close after a response sent before the request body has arrived
 * (e.g. 401 or 413 for an upload). The Gateway forwards the response and
 * stops sending the body, but if this end closed the connection while body
 * bytes were still arriving, the Gateway could lose the response. So the rest
 * of the body is read and discarded within `limits` before the connection
 * closes. The response says `Connection: close`, so the connection is never
 * reused; Node would end it as soon as the response finished, so that is
 * deferred here. Call before the response's headers are written.
 */
function lingerAfterResponse(
    req: IncomingMessage,
    res: ServerResponse,
    { lingerSeconds, maxDiscardBytes }: LingerLimits
) {
    res.setHeader("connection", "close");
    const socket = req.socket;
    closingSockets.add(socket);
    // Node's HTTP server calls `socket.destroySoon()` as soon as a
    // `Connection: close` response finishes; it ends the connection and stops
    // reading, which would cut the Gateway off while it's still writing the
    // rejected body. So the call is ignored on this one socket while the body
    // is discarded, and the original is restored and called by `close`.
    // Answering `keep-alive` instead isn't an option: clients would reuse a
    // connection that is about to close.
    const destroySoon = socket.destroySoon;
    socket.destroySoon = () => undefined;
    let discarded = 0;
    let bodyDone = false;
    let responseDone = false;
    let limitReached = false;
    let forceClose: NodeJS.Timeout | undefined;
    const close = () => {
        if (!responseDone || !(bodyDone || limitReached)) return;
        clearTimeout(timer);
        clearTimeout(forceClose);
        socket.destroySoon = destroySoon;
        if (bodyDone) socket.destroySoon();
        else socket.destroy();
    };
    const stop = () => {
        if (limitReached) return;
        limitReached = true;
        req.pause();
        forceClose = setTimeout(() => socket.destroy(), lingerSeconds * 1000);
        close();
    };
    const timer = setTimeout(stop, lingerSeconds * 1000);
    req.on("data", (chunk: Buffer) => {
        discarded += chunk.length;
        if (discarded > maxDiscardBytes) stop();
    });
    req.once("end", () => {
        bodyDone = true;
        close();
    });
    res.once("finish", () => {
        responseDone = true;
        close();
    });
    socket.once("close", () => {
        // Closed early (e.g. the Gateway went away): nothing left to do.
        clearTimeout(timer);
        clearTimeout(forceClose);
        socket.destroySoon = destroySoon;
    });
    req.resume();
}

/**
 * Answer an error, lingering (see above) when the request body hasn't fully
 * arrived. A response that has already started can't be replaced, so its
 * connection is closed instead.
 */
function rejectRequest(
    req: IncomingMessage,
    res: ServerResponse,
    status: number,
    message: string,
    limits: LingerLimits
) {
    if (res.headersSent) {
        if (!res.writableEnded) res.destroy();
        return;
    }
    if (hasIncompleteBody(req)) lingerAfterResponse(req, res, limits);
    sendJson(res, status, message);
}

interface RuntimeTarget {
    sandbox: string;
    host: string;
}

const MEANINGFUL_RPC_OPERATIONS = new Set([
    "$events/result",
    // A slash command the user typed, such as /compact.
    "commands/execute",
    "attachment",
    "cancel",
    "close",
    "create",
    "delete",
    "fork",
    "pause",
    "prompt",
    "remove",
    "rename",
    "resume",
    "selectModel",
    "update",
    "updateQueue",
    "write"
]);

// The user opening and reading a file preview. Generic names such as `read`
// and `stat`, so these match the whole `namespace/method`. The workspace
// file change feed and listings are left out: the page makes them on its own.
const MEANINGFUL_PREVIEW_OPERATIONS = new Set([
    "officeToPdf/render",
    "workspaceFiles/read",
    "workspaceFiles/readBytes",
    "workspaceFiles/stat"
]);

export function isMeaningfulRuntimeRequest(
    method: string | undefined,
    path: string
) {
    if (
        !["POST", "PUT", "PATCH", "DELETE"].includes(
            (method || "GET").toUpperCase()
        )
    ) {
        return false;
    }
    const pathname = new URL(path, "http://runtime.invalid").pathname;
    const endpoint = pathname.startsWith("/api/")
        ? pathname.slice("/api/".length)
        : "";
    const operation =
        endpoint === "$events/result" || endpoint === "commands/execute"
            ? endpoint
            : endpoint.split("/").at(-1) || "";
    return (
        MEANINGFUL_RPC_OPERATIONS.has(operation) ||
        MEANINGFUL_PREVIEW_OPERATIONS.has(endpoint)
    );
}

export function upstreamHeaders(
    headers: IncomingMessage["headers"],
    externalAuthority: string,
    cookie?: string
): http.OutgoingHttpHeaders {
    const result: http.OutgoingHttpHeaders = {};
    for (const [name, value] of Object.entries(headers)) {
        if (!DROP_REQUEST_HEADERS.has(name.toLowerCase())) result[name] = value;
    }
    result.host = externalAuthority;
    if (cookie) result.cookie = cookie;
    return result;
}

function socketResponse(socket: Duplex, status: number, message: string) {
    socket.end(
        `HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\n` +
            "Connection: close\r\n" +
            "Content-Type: text/plain\r\n" +
            `Content-Length: ${Buffer.byteLength(message)}\r\n\r\n${message}`
    );
}

function responseHeaders(
    statusLine: string,
    headers: IncomingMessage["headers"]
) {
    const lines = [statusLine];
    for (const [key, value] of Object.entries(headers)) {
        if (key.toLowerCase() === "set-cookie" || value === undefined) continue;
        for (const item of Array.isArray(value) ? value : [value]) {
            lines.push(`${key}: ${item}`);
        }
    }
    return `${lines.join("\r\n")}\r\n\r\n`;
}

export class RuntimeProxy {
    private readonly cookieJar = new Map<string, string>();
    private readonly cookieExchanges = new Map<string, Promise<string>>();
    private readonly sockets = new Map<string, Set<ProxiedStream>>();
    private readonly lastActivityWrite = new Map<string, number>();
    private readonly pendingActivityWrite = new Map<string, number>();
    private readonly activityWrites = new Map<string, Promise<void>>();
    private readonly authOptions: AuthOptions;
    private readonly foregroundActivity: ForegroundActivityTracker;
    // How often a running turn or a pending meaningful request renews activity.
    private readonly renewalIntervalMs: number;
    // Browser-side WebSocket or SSE response -> the user whose
    // `agentWorkspace/access` admitted it. Long-lived streams are re-authorized
    // periodically so revocation (or a deleted user) closes them, not only new
    // HTTP requests.
    private readonly authorizedSockets = new Map<
        ProxiedStream,
        AuthenticatedUser
    >();
    private socketAuthTimer: NodeJS.Timeout | undefined;
    private socketAuthCheck: Promise<void> | undefined;

    constructor(
        private readonly config: ManagerConfig,
        private readonly kubernetes: AgentKubernetesClient,
        private readonly onMeaningfulActivity: (
            userId: string,
            activityTime: Date
        ) => Promise<void> = async () => undefined
    ) {
        this.authOptions = {
            jwtSecret: config.jwtSecret,
            authApiUrl: config.authApiUrl
        };
        this.renewalIntervalMs = Math.max(
            1_000,
            Math.min(60_000, (config.idleSuspendSeconds * 1000) / 3)
        );
        this.foregroundActivity = new ForegroundActivityTracker(
            onMeaningfulActivity,
            this.renewalIntervalMs,
            undefined,
            undefined,
            (message) => console.info(message)
        );
    }

    private stripRuntimePrefix(url = "/"): string | undefined {
        const prefix = this.config.runtimePrefix.replace(/\/$/, "");
        if (url === prefix) return "/";
        if (url.startsWith(`${prefix}/`)) return url.slice(prefix.length);
        if (url.startsWith(`${prefix}?`)) return `/${url.slice(prefix.length)}`;
        return undefined;
    }

    private async targetForUser(userId: string): Promise<RuntimeTarget> {
        const status = await this.kubernetes.status(userId);
        if (status.state !== "READY") {
            throw new AgentAuthorizationError(
                status.state === "ABSENT"
                    ? "No Agent Workspace exists for this user"
                    : `Agent Workspace is not ready (${status.state})`,
                status.state === "ABSENT" ? 404 : 409
            );
        }
        const claim = (await this.kubernetes.getClaim(userId)) as SandboxClaim;
        const sandbox = claim.status?.sandbox?.name;
        if (!sandbox) {
            throw new AgentAuthorizationError(
                "Agent Workspace runtime is unavailable",
                503
            );
        }
        const sandboxResource = await this.kubernetes.getSandbox(sandbox);
        const host =
            sandboxResource?.status?.serviceFQDN ||
            claim.status?.sandbox?.serviceFQDN ||
            `${sandbox}.${this.config.namespace}.svc.cluster.local`;
        return { sandbox, host };
    }

    private async authenticate(req: IncomingMessage) {
        const path = this.stripRuntimePrefix(req.url);
        if (!path) throw new AgentAuthorizationError("Not found", 404);
        const token = req.headers["x-magda-session"];
        const user = await authenticateWorkspaceToken(
            Array.isArray(token) ? token[0] : token,
            this.authOptions
        );
        return { user, path, target: await this.targetForUser(user.id) };
    }

    private exchangeToken(
        target: RuntimeTarget,
        token: string
    ): Promise<string> {
        return new Promise((resolve, reject) => {
            const request = http.request(
                {
                    host: target.host,
                    port: this.config.sandboxPort,
                    path: `/?token=${encodeURIComponent(token)}`,
                    headers: { host: this.config.externalAuthority }
                },
                (response) => {
                    response.resume();
                    const setCookie = response.headers["set-cookie"]?.[0];
                    if (response.statusCode !== 303 || !setCookie) {
                        reject(
                            new Error(
                                `Agent runtime sign-in returned HTTP ${response.statusCode}`
                            )
                        );
                        return;
                    }
                    resolve(setCookie.split(";", 1)[0]);
                }
            );
            request.setTimeout(10_000, () =>
                request.destroy(new Error("Agent runtime sign-in timed out"))
            );
            request.on("error", reject);
            request.end();
        });
    }

    private async cookie(target: RuntimeTarget, refresh = false) {
        if (!refresh) {
            const cached = this.cookieJar.get(target.sandbox);
            if (cached) return cached;
        } else {
            this.cookieJar.delete(target.sandbox);
        }
        const inFlight = this.cookieExchanges.get(target.sandbox);
        if (inFlight) return inFlight;
        const exchange = (async () => {
            const token = await this.kubernetes.readLaunchToken(target.sandbox);
            const cookie = await this.exchangeToken(target, token);
            this.cookieJar.set(target.sandbox, cookie);
            return cookie;
        })().finally(() => this.cookieExchanges.delete(target.sandbox));
        this.cookieExchanges.set(target.sandbox, exchange);
        return exchange;
    }

    private commandKeepaliveMs() {
        return (
            this.config.runtimeCommandKeepaliveMs ??
            DEFAULT_RUNTIME_COMMAND_KEEPALIVE_MS
        );
    }

    /**
     * Start a slash command's answer if DSH hasn't answered it within the
     * keepalive delay, and send a space at that interval until it does. DSH
     * answers a command with a JSON envelope and HTTP 200, also when the
     * command fails, and its client parses the body with `response.json()`,
     * which skips leading whitespace. Returns a function that stops the
     * keepalives.
     */
    private keepCommandAlive(res: ServerResponse) {
        const delayMs = this.commandKeepaliveMs();
        let interval: NodeJS.Timeout | undefined;
        const start = setTimeout(() => {
            if (res.headersSent || res.writableEnded) return;
            res.writeHead(200, {
                "content-type": "application/json; charset=utf-8",
                // Keep the Gateway's compression and nginx from holding the
                // keepalives back.
                "cache-control": "no-store, no-transform",
                "x-accel-buffering": "no"
            });
            res.write(" ");
            interval = setInterval(() => res.write(" "), delayMs);
        }, delayMs);
        const stop = () => {
            clearTimeout(start);
            clearInterval(interval);
        };
        res.once("finish", stop);
        res.once("close", stop);
        return stop;
    }

    private idleTimeoutMs() {
        return (
            this.config.runtimeIdleTimeoutMs ?? DEFAULT_RUNTIME_IDLE_TIMEOUT_MS
        );
    }

    private lingerLimits(): LingerLimits {
        return this.config.runtimeLingerLimits || DEFAULT_LINGER_LIMITS;
    }

    /**
     * The DSH cookie for a streamed upload. A stream can't be resent after a
     * 401, so a cached cookie is checked first. DSH authenticates before
     * routing, and its upload handler refuses a request without the
     * octet-stream type (415) before reading a body, so the check has no
     * side effects.
     */
    private async uploadCookie(target: RuntimeTarget): Promise<string> {
        const cached = this.cookieJar.get(target.sandbox);
        if (!cached) return this.cookie(target);
        const status = await new Promise<number>((resolve, reject) => {
            const check = http.request(
                {
                    host: target.host,
                    port: this.config.sandboxPort,
                    method: "POST",
                    path: DSH_UPLOAD_PATH,
                    headers: {
                        host: this.config.externalAuthority,
                        cookie: cached,
                        "content-length": "0"
                    }
                },
                (response) => {
                    response.resume();
                    resolve(response.statusCode || 0);
                }
            );
            check.setTimeout(10_000, () =>
                check.destroy(new Error("Agent runtime cookie check timed out"))
            );
            check.on("error", reject);
            check.end();
        });
        return status === 401 ? this.cookie(target, true) : cached;
    }

    /**
     * Keep renewing activity while a meaningful request waits for its answer.
     * Some answer only when their work is done, such as the Compact command,
     * which DSH runs outside a turn, so no running status renews it. Renewal
     * ends with the response: when it finishes, when the client leaves, or
     * when the idle timeout ends the request.
     */
    private renewWhilePending(userId: string, res: ServerResponse) {
        const timer = setInterval(
            () => void this.touchActivity(userId).catch(() => undefined),
            this.renewalIntervalMs
        );
        timer.unref?.();
        const stop = () => clearInterval(timer);
        res.once("finish", stop);
        res.once("close", stop);
    }

    private touchActivity(userId: string): Promise<void> {
        const now = Date.now();
        const existing = this.activityWrites.get(userId);
        if (
            !existing &&
            !this.pendingActivityWrite.has(userId) &&
            now - (this.lastActivityWrite.get(userId) || 0) <
                Math.min(30_000, this.renewalIntervalMs)
        ) {
            return Promise.resolve();
        }
        this.pendingActivityWrite.set(
            userId,
            Math.max(this.pendingActivityWrite.get(userId) || 0, now)
        );
        if (existing) return existing;

        let write: Promise<void>;
        write = (async () => {
            while (this.pendingActivityWrite.has(userId)) {
                const activityTime = this.pendingActivityWrite.get(userId)!;
                this.pendingActivityWrite.delete(userId);
                try {
                    await this.onMeaningfulActivity(
                        userId,
                        new Date(activityTime)
                    );
                    this.lastActivityWrite.set(
                        userId,
                        Math.max(
                            this.lastActivityWrite.get(userId) || 0,
                            activityTime
                        )
                    );
                } catch (error) {
                    // Preserve the newest unpersisted activity. The next
                    // qualifying request starts a fresh bounded attempt. Do not
                    // send this request to DSH without its durable lease.
                    this.pendingActivityWrite.set(
                        userId,
                        Math.max(
                            this.pendingActivityWrite.get(userId) || 0,
                            activityTime
                        )
                    );
                    console.error(
                        "Could not update Agent Workspace activity",
                        error
                    );
                    throw error;
                }
            }
        })().finally(() => {
            if (this.activityWrites.get(userId) === write) {
                this.activityWrites.delete(userId);
            }
        });
        this.activityWrites.set(userId, write);
        return write;
    }

    /**
     * Buffer the request body up to `runtimeMaxBodyBytes`. An oversized body
     * is rejected with 413 as soon as it's known to be too large; the caller
     * answers with `rejectRequest`, which discards the rest within bounds.
     */
    private readBody(req: IncomingMessage): Promise<Buffer> {
        const limit = this.config.runtimeMaxBodyBytes;
        const tooLarge = () =>
            new AgentAuthorizationError(
                "Agent runtime request body is too large",
                413
            );
        if (Number(req.headers["content-length"]) > limit) {
            return Promise.reject(tooLarge());
        }
        return new Promise((resolve, reject) => {
            const chunks: Buffer[] = [];
            let size = 0;
            const onData = (chunk: Buffer) => {
                size += chunk.length;
                if (size > limit) {
                    chunks.length = 0;
                    req.off("data", onData);
                    req.pause();
                    reject(tooLarge());
                    return;
                }
                chunks.push(chunk);
            };
            req.on("data", onData);
            req.on("end", () => resolve(Buffer.concat(chunks)));
            req.on("error", reject);
        });
    }

    private observeSessionList(
        userId: string,
        path: string,
        response: IncomingMessage,
        snapshotToken: ActivitySnapshotToken | undefined
    ) {
        if (path.split("?", 1)[0] !== "/api/session/list") return;
        const chunks: Buffer[] = [];
        let size = 0;
        let settled = false;
        const cancel = () => {
            if (settled) return;
            settled = true;
            this.foregroundActivity.cancelSnapshot(userId, snapshotToken);
        };
        response.on("data", (chunk: Buffer) => {
            if (settled) return;
            size += chunk.length;
            if (size > 1024 * 1024) {
                chunks.length = 0;
                cancel();
                return;
            }
            chunks.push(Buffer.from(chunk));
        });
        response.once("end", () => {
            if (settled) return;
            try {
                const value = JSON.parse(
                    Buffer.concat(chunks).toString("utf8")
                );
                this.foregroundActivity.replaceSnapshot(
                    userId,
                    runningSessionIds(value),
                    snapshotToken
                );
                settled = true;
            } catch {
                // DSH owns response validation; observation must not affect it.
                cancel();
            }
        });
        response.once("aborted", cancel);
        response.once("error", cancel);
        response.once("close", cancel);
    }

    private forwardHttp(
        req: IncomingMessage,
        res: ServerResponse,
        auth: Awaited<ReturnType<RuntimeProxy["authenticate"]>>,
        body: Buffer,
        cookie: string,
        snapshotToken: ActivitySnapshotToken | undefined,
        attempt = 0,
        stopKeepalive: () => void = () => undefined
    ) {
        const cancelSnapshot = () =>
            this.foregroundActivity.cancelSnapshot(auth.user.id, snapshotToken);
        const requestHeaders = upstreamHeaders(
            req.headers,
            this.config.externalAuthority,
            cookie
        );
        if (isSlashCommand(req.method, auth.path)) {
            // A kept-alive command's answer follows the keepalive spaces as it
            // is, so ask for it uncompressed: the runtime gzips responses
            // without a known length (compression: gzip). It's a small JSON
            // envelope; the Gateway still compresses it for the browser.
            requestHeaders["accept-encoding"] = "identity";
        }
        const upstream = http.request(
            {
                host: auth.target.host,
                port: this.config.sandboxPort,
                method: req.method,
                path: auth.path,
                headers: requestHeaders
            },
            async (upstreamResponse) => {
                if (upstreamResponse.statusCode === 401 && attempt === 0) {
                    upstreamResponse.resume();
                    try {
                        const freshCookie = await this.cookie(
                            auth.target,
                            true
                        );
                        this.forwardHttp(
                            req,
                            res,
                            auth,
                            body,
                            freshCookie,
                            snapshotToken,
                            1,
                            stopKeepalive
                        );
                    } catch (error) {
                        cancelSnapshot();
                        stopKeepalive();
                        if (res.headersSent) {
                            if (!res.writableEnded) res.destroy();
                            return;
                        }
                        res.writeHead(502);
                        res.end("Agent runtime authentication failed");
                    }
                    return;
                }
                stopKeepalive();
                const status = upstreamResponse.statusCode || 502;
                if (res.headersSent) {
                    // A kept-alive command: its status and headers are sent.
                    // Only DSH's uncompressed JSON success can follow them;
                    // anything else ends as a failed connection, like a
                    // response cut off mid-way.
                    if (
                        status >= 200 &&
                        status < 300 &&
                        isJson(upstreamResponse.headers["content-type"]) &&
                        !upstreamResponse.headers["content-encoding"]
                    ) {
                        upstreamResponse.pipe(res);
                        upstreamResponse.once("close", () => {
                            if (
                                !upstreamResponse.complete &&
                                !res.writableEnded
                            ) {
                                res.destroy();
                            }
                        });
                    } else {
                        cancelSnapshot();
                        console.error(
                            `Agent runtime answered a kept-alive command with ${status} ${
                                upstreamResponse.headers["content-type"] || ""
                            }`
                        );
                        upstreamResponse.resume();
                        res.destroy();
                    }
                    return;
                }
                if (status >= 200 && status < 300) {
                    this.observeSessionList(
                        auth.user.id,
                        auth.path,
                        upstreamResponse,
                        snapshotToken
                    );
                } else {
                    cancelSnapshot();
                }
                const headers = { ...upstreamResponse.headers };
                delete headers["set-cookie"];
                res.writeHead(status, headers);
                if (
                    status >= 200 &&
                    status < 300 &&
                    isEventStream(upstreamResponse.headers["content-type"])
                ) {
                    // An SSE stream is idle between events by design. The idle
                    // timeout has covered the wait for the response; from now
                    // on the stream lasts while its client is connected, and
                    // ends like a WebSocket on reset or access revocation.
                    upstream.setTimeout(0);
                    this.trackSocket(auth.target.sandbox, res);
                    this.trackAuthorizedSocket(res, auth.user);
                }
                upstreamResponse.pipe(res);
                // A response cut off mid-way (its connection dropped) would
                // otherwise leave the client waiting: pipe() doesn't end the
                // destination. End it as a failed connection, as the Gateway
                // does (#3930).
                upstreamResponse.once("close", () => {
                    if (!upstreamResponse.complete && !res.writableEnded) {
                        res.destroy();
                    }
                });
            }
        );
        upstream.setTimeout(this.idleTimeoutMs(), () =>
            upstream.destroy(
                new RuntimeTimeoutError("Agent runtime request timed out")
            )
        );
        res.once("close", () => {
            if (!res.writableEnded) {
                cancelSnapshot();
                upstream.destroy();
            }
        });
        upstream.on("error", (error) => {
            cancelSnapshot();
            stopKeepalive();
            console.error("Agent runtime HTTP proxy error", error);
            if (res.headersSent) {
                // Never write over a response that has started; a truncated
                // one must end as a failed connection, not look complete.
                if (!res.writableEnded) res.destroy();
                return;
            }
            const [status, message] = proxyErrorAnswer(error);
            res.writeHead(status);
            res.end(message);
        });
        upstream.end(body);
    }

    /**
     * Stream a DSH attachment upload with backpressure, so the Manager's
     * memory doesn't grow with the file. Every answer is sent only after the
     * body has been read to the end (see `readBody`).
     */
    private async forwardStreamedUpload(
        req: IncomingMessage,
        res: ServerResponse,
        auth: Awaited<ReturnType<RuntimeProxy["authenticate"]>>
    ) {
        const limit =
            this.config.runtimeMaxUploadBytes ??
            DEFAULT_RUNTIME_MAX_UPLOAD_BYTES;
        const tooLarge = `Agent runtime upload is larger than the ${limit}-byte limit`;
        if (Number(req.headers["content-length"]) > limit) {
            throw new AgentAuthorizationError(tooLarge, 413);
        }
        // An upload is an explicit user action. Persist the lease before DSH
        // starts work, and renew it while a long upload streams.
        await this.touchActivity(auth.user.id);
        const cookie = await this.uploadCookie(auth.target);
        const limits = this.lingerLimits();
        let size = 0;
        let lastTouch = Date.now();
        let forwarding = true;
        let answered = false;
        const answer = (status: number, message: string) => {
            if (answered) return;
            answered = true;
            forwarding = false;
            upstream.destroy();
            rejectRequest(req, res, status, message, limits);
        };
        // Don't pass the gateway's `Connection: close` on: DSH would then
        // close the connection when it answers early (e.g. 401), and the rest
        // of the upload would fail to write.
        const headers = upstreamHeaders(
            req.headers,
            this.config.externalAuthority,
            cookie
        );
        delete headers.connection;
        delete headers["keep-alive"];
        const upstream = http.request(
            {
                host: auth.target.host,
                port: this.config.sandboxPort,
                method: req.method,
                path: auth.path,
                headers
            },
            async (upstreamResponse) => {
                if (answered) {
                    upstreamResponse.resume();
                    return;
                }
                // DSH normally answers after reading the whole body. If it
                // answers early, stop sending the rest; the answer goes out
                // straight away and the rest is discarded within bounds.
                answered = true;
                forwarding = false;
                void this.touchActivity(auth.user.id).catch(() => undefined);
                if (upstreamResponse.statusCode === 401) {
                    upstreamResponse.resume();
                    upstream.destroy();
                    // Renew the cookie now, so a retry streams straight away. If
                    // that fails the retry tries again; log it for diagnosis.
                    await this.cookie(auth.target, true).catch((error) =>
                        console.error(
                            `Agent runtime cookie renewal failed for ${auth.target.sandbox}`,
                            error
                        )
                    );
                    rejectRequest(
                        req,
                        res,
                        503,
                        "Agent runtime session expired; retry the upload",
                        limits
                    );
                    return;
                }
                if (hasIncompleteBody(req)) {
                    lingerAfterResponse(req, res, limits);
                }
                const responseHeaders = { ...upstreamResponse.headers };
                delete responseHeaders["set-cookie"];
                // The client's connection is its own (see above).
                delete responseHeaders.connection;
                delete responseHeaders["keep-alive"];
                res.writeHead(
                    upstreamResponse.statusCode || 502,
                    responseHeaders
                );
                upstreamResponse.pipe(res);
                upstreamResponse.on("error", () => res.destroy());
                upstreamResponse.on("end", () => {
                    if (!upstream.writableEnded) upstream.destroy();
                });
            }
        );
        upstream.setTimeout(this.idleTimeoutMs(), () =>
            upstream.destroy(
                new RuntimeTimeoutError("Agent runtime upload timed out")
            )
        );
        upstream.on("error", (error) => {
            if (answered) return;
            if (!res.destroyed) {
                console.error("Agent runtime upload proxy error", error);
            }
            answer(...proxyErrorAnswer(error));
        });
        upstream.on("drain", () => {
            if (forwarding) req.resume();
        });
        res.once("close", () => {
            if (!res.writableEnded) upstream.destroy();
        });
        req.on("data", (chunk: Buffer) => {
            if (!forwarding) return;
            size += chunk.length;
            if (size > limit) {
                answer(413, tooLarge);
                return;
            }
            if (Date.now() - lastTouch > 60_000) {
                lastTouch = Date.now();
                void this.touchActivity(auth.user.id).catch(() => undefined);
            }
            if (!upstream.write(chunk)) req.pause();
        });
        req.on("end", () => {
            if (forwarding) upstream.end();
        });
    }

    async handleHttp(req: IncomingMessage, res: ServerResponse) {
        let snapshotUserId: string | undefined;
        let snapshotToken: ActivitySnapshotToken | undefined;
        try {
            const auth = await this.authenticate(req);
            if (isStreamedUpload(req.method, auth.path)) {
                await this.forwardStreamedUpload(req, res, auth);
                return;
            }
            const meaningful = isMeaningfulRuntimeRequest(
                req.method,
                auth.path
            );
            snapshotUserId = auth.user.id;
            snapshotToken =
                auth.path.split("?", 1)[0] === "/api/session/list"
                    ? this.foregroundActivity.beginSnapshot(auth.user.id)
                    : undefined;
            const body = await this.readBody(req);
            // Persist the lease before DSH begins work. Otherwise KAS can
            // enforce the previous shutdownTime while a near-expiry mutation is
            // still in flight. If persistence fails, reject without executing.
            if (meaningful) await this.touchActivity(auth.user.id);
            const cookie = await this.cookie(auth.target);
            if (meaningful) this.renewWhilePending(auth.user.id, res);
            const stopKeepalive = isSlashCommand(req.method, auth.path)
                ? this.keepCommandAlive(res)
                : undefined;
            this.forwardHttp(
                req,
                res,
                auth,
                body,
                cookie,
                snapshotToken,
                0,
                stopKeepalive
            );
        } catch (error) {
            if (snapshotUserId) {
                this.foregroundActivity.cancelSnapshot(
                    snapshotUserId,
                    snapshotToken
                );
            }
            // Answers any rejection straight away, including one sent before
            // the body has arrived (authentication, Workspace state, size).
            const proxyError = error as AgentAuthorizationError;
            rejectRequest(
                req,
                res,
                proxyError.status || 502,
                proxyError.message,
                this.lingerLimits()
            );
        }
    }

    private trackSocket(sandbox: string, ...pair: ProxiedStream[]) {
        const set = this.sockets.get(sandbox) || new Set<ProxiedStream>();
        pair.forEach((socket) => set.add(socket));
        this.sockets.set(sandbox, set);
        let closed = false;
        const close = () => {
            if (closed) return;
            closed = true;
            pair.forEach((socket) => {
                set.delete(socket);
                socket.destroy();
            });
            if (!set.size) this.sockets.delete(sandbox);
        };
        pair.forEach((socket) => {
            socket.once("close", close);
            socket.once("error", close);
        });
    }

    private trackAuthorizedSocket(
        socket: ProxiedStream,
        user: AuthenticatedUser
    ) {
        this.authorizedSockets.set(socket, user);
        socket.once("close", () => {
            this.authorizedSockets.delete(socket);
            if (!this.authorizedSockets.size && this.socketAuthTimer) {
                clearInterval(this.socketAuthTimer);
                this.socketAuthTimer = undefined;
            }
        });
        if (!this.socketAuthTimer) {
            this.socketAuthTimer = setInterval(
                () => void this.recheckSocketAuthorization(),
                (this.config.runtimeAuthRecheckSeconds || 60) * 1000
            );
            this.socketAuthTimer.unref();
        }
    }

    /**
     * Re-run the same session + `agentWorkspace/access` check for every open
     * DSH WebSocket and SSE stream. A definitive denial (401/403) closes that
     * user's streams;
     * a transient authorization outage keeps them until the next check.
     */
    recheckSocketAuthorization(): Promise<void> {
        if (this.socketAuthCheck) return this.socketAuthCheck;
        this.socketAuthCheck = (async () => {
            const byToken = new Map<string, ProxiedStream[]>();
            for (const [socket, user] of this.authorizedSockets) {
                const sockets = byToken.get(user.sessionToken) || [];
                sockets.push(socket);
                byToken.set(user.sessionToken, sockets);
            }
            await Promise.all(
                [...byToken].map(async ([token, sockets]) => {
                    try {
                        await authenticateWorkspaceToken(
                            token,
                            this.authOptions
                        );
                    } catch (error) {
                        const status = (error as AgentAuthorizationError)
                            .status;
                        if (status !== 401 && status !== 403) {
                            console.warn(
                                "Could not re-authorize Agent Workspace streams; keeping them open",
                                status
                            );
                            return;
                        }
                        console.log(
                            JSON.stringify({
                                event: "agent-websocket-access-revoked",
                                userId: this.authorizedSockets.get(sockets[0])
                                    ?.id,
                                sockets: sockets.length,
                                status
                            })
                        );
                        sockets.forEach((socket) => socket.destroy());
                    }
                })
            );
        })().finally(() => {
            this.socketAuthCheck = undefined;
        });
        return this.socketAuthCheck;
    }

    private connectWebSocket(
        req: IncomingMessage,
        socket: Duplex,
        head: Buffer,
        auth: Awaited<ReturnType<RuntimeProxy["authenticate"]>>,
        cookie: string,
        attempt = 0
    ) {
        const upstream = http.request({
            host: auth.target.host,
            port: this.config.sandboxPort,
            method: "GET",
            path: auth.path,
            headers: upstreamHeaders(
                req.headers,
                this.config.externalAuthority,
                cookie
            )
        });
        upstream.on("upgrade", (response, upstreamSocket, upstreamHead) => {
            const activityOwner = Symbol("dsh-websocket");
            this.foregroundActivity.connect(auth.user.id, activityOwner);
            const parser = new DshSessionStatusFrameParser(
                ({ agentId, running }) =>
                    this.foregroundActivity.status(
                        auth.user.id,
                        agentId,
                        running,
                        activityOwner
                    ),
                (reason) =>
                    console.warn(
                        `Foreground activity: stopped observing a runtime WebSocket of user ${auth.user.id}: ${reason}`
                    )
            );
            upstreamSocket.on("data", (chunk: Buffer) => parser.push(chunk));
            upstreamSocket.once("close", () =>
                this.foregroundActivity.disconnect(auth.user.id, activityOwner)
            );
            socket.write(
                responseHeaders(
                    "HTTP/1.1 101 Switching Protocols",
                    response.headers
                )
            );
            if (upstreamHead.length) {
                parser.push(upstreamHead);
                socket.write(upstreamHead);
            }
            if (head.length) upstreamSocket.write(head);
            upstreamSocket.pipe(socket).pipe(upstreamSocket);
            this.trackSocket(auth.target.sandbox, socket, upstreamSocket);
            this.trackAuthorizedSocket(socket, auth.user);
        });
        upstream.on("response", async (response) => {
            response.resume();
            if (response.statusCode === 401 && attempt === 0) {
                try {
                    this.connectWebSocket(
                        req,
                        socket,
                        head,
                        auth,
                        await this.cookie(auth.target, true),
                        1
                    );
                    return;
                } catch {
                    // Fall through to the stable proxy error below.
                }
            }
            socketResponse(
                socket,
                response.statusCode || 502,
                "Agent runtime rejected the WebSocket connection"
            );
        });
        upstream.on("error", () =>
            socketResponse(socket, 502, "Agent runtime unavailable")
        );
        upstream.end();
    }

    async handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
        socket.on("error", () => socket.destroy());
        try {
            const auth = await this.authenticate(req);
            // Opening the DSH Remote stream and its protocol-level ping/pong do
            // not count as activity. The proxy observes only the explicit
            // api-session/status running signal to protect foreground turns.
            this.connectWebSocket(
                req,
                socket,
                head,
                auth,
                await this.cookie(auth.target)
            );
        } catch (error) {
            const proxyError = error as AgentAuthorizationError;
            socketResponse(
                socket,
                proxyError.status || 502,
                proxyError.message
            );
        }
    }

    hasSandboxSockets(sandbox: string) {
        return (this.sockets.get(sandbox)?.size || 0) > 0;
    }

    async closeUserSockets(userId: string) {
        const claim = await this.kubernetes.getClaim(userId);
        const sandbox = claim?.status?.sandbox?.name;
        if (sandbox) this.closeSandboxSockets(sandbox);
    }

    closeSandboxSockets(sandbox: string) {
        this.cookieJar.delete(sandbox);
        this.cookieExchanges.delete(sandbox);
        this.sockets.get(sandbox)?.forEach((socket) => socket.destroy());
        this.sockets.delete(sandbox);
    }

    closeAll() {
        if (this.socketAuthTimer) clearInterval(this.socketAuthTimer);
        this.socketAuthTimer = undefined;
        this.authorizedSockets.clear();
        this.sockets.forEach((sockets) =>
            sockets.forEach((socket) => socket.destroy())
        );
        this.sockets.clear();
        this.cookieJar.clear();
        this.cookieExchanges.clear();
        this.lastActivityWrite.clear();
        this.pendingActivityWrite.clear();
        this.foregroundActivity.close();
    }
}
