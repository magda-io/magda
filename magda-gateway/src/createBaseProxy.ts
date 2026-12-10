import httpProxy from "http-proxy";
import express from "express";
import { hasIncompleteBody } from "./createEarlyRejectionMiddleware.js";
import { ClientRequest, IncomingHttpHeaders, IncomingMessage } from "http";
import { Duplex } from "stream";
import getNoCacheHeaders from "magda-typescript-common/src/express/getNoCacheHeaders.js";
import groupBy from "lodash/groupBy.js";

import {
    MAGDA_TENANT_ID_HEADER,
    MAGDA_ADMIN_PORTAL_ID
} from "magda-typescript-common/src/registry/TenantConsts.js";
import { GenericProxyRouterOptions } from "./createGenericProxyRouter.js";
import { rejectWebSocketHandshake } from "./WebSocketUpgradeHandler.js";

// default time allowed for the upstream to answer a WebSocket handshake (seconds)
export const DEFAULT_WEBSOCKET_HANDSHAKE_TIMEOUT = 60;

const DO_NOT_PROXY_HEADERS = [
    "Proxy-Authorization",
    "Proxy-Authenticate",
    "Authorization",
    "Cookie",
    "Cookie2",
    "Set-Cookie",
    "Set-Cookie2"
];

const doNotProxyHeaderLookup = groupBy(
    DO_NOT_PROXY_HEADERS.map((x) => x.toLowerCase()),
    (x: string) => x
);

/**
 * For maximum compatibility, we don't assume header name will be all lowercase here.
 * We already tried to cover the situation that the header name might be in different case by accessing either:
 * `Cache-Control` or `cache-control`.
 * This function make it more generic and cover the `cache-Control` case as well.
 *
 * @param {IncomingHttpHeaders} headers
 * @param {string} headerName
 * @returns
 */
function getHeaderValue(headers: IncomingHttpHeaders, headerName: string) {
    const headerKeys = Object.keys(headers);
    // use `for` so we can break & return value easier
    for (let i = 0; i < headerKeys.length; i++) {
        if (headerKeys[i].toLowerCase() === headerName.toLowerCase()) {
            return headers[headerKeys[i]];
        }
    }
    return undefined;
}

/**
 * Set header value by header name
 * This function will make sure any existing header value (even with different cases) is overwritten
 *
 * @param {IncomingHttpHeaders} headers
 * @param {string} headerName
 * @param {string} value
 * @returns
 */
function setHeaderValue(
    headers: IncomingHttpHeaders,
    headerName: string,
    value: string
) {
    const headerKeys = Object.keys(headers);
    // use `for` so we can break & return value easier
    for (let i = 0; i < headerKeys.length; i++) {
        if (headerKeys[i].toLowerCase() === headerName.toLowerCase()) {
            headers[headerKeys[i]] = undefined;
            headers[headerName] = value;
            return;
        }
    }
    headers[headerName] = value;
}

/**
 * As we set `ignorePath`=true, we need append req.path to proxyReq.path.
 * We need to use req.url to include query string.
 */
function appendRequestPath(proxyReq: ClientRequest, req: IncomingMessage) {
    if (req.url !== "/") {
        if (
            proxyReq.path[proxyReq.path.length - 1] === "/" &&
            req.url[0] === "/"
        ) {
            proxyReq.path = proxyReq.path + req.url.substr(1);
        } else {
            proxyReq.path = proxyReq.path + req.url;
        }
    }
}

/**
 * Presume that we've already got whatever auth details we need out of the request and so remove it now.
 * If we keep it it causes scariness upstream - like anything that goes through the TerriaJS proxy will
 * be leaking auth details to wherever it proxies to.
 */
function removeDoNotProxyHeaders(proxyReq: ClientRequest) {
    const headerNames = proxyReq.getHeaderNames();
    for (let i = 0; i < headerNames.length; i++) {
        const headerName = headerNames[i];
        if (!!doNotProxyHeaderLookup[headerName]) {
            proxyReq.removeHeader(headerName);
        }
    }
}

function isSocket(res: any): res is Duplex {
    return !!res && typeof res.writeHead !== "function";
}

/**
 * State of one proxied WebSocket connection, keyed by the client socket.
 */
interface WebSocketProxyState {
    // the upstream answered `101` and the connection is now a WebSocket byte stream
    upgraded: boolean;
    // the upstream didn't answer the handshake in time
    timedOut: boolean;
}

const webSocketProxyStates = new WeakMap<Duplex, WebSocketProxyState>();

// The upstream request of each proxied HTTP request.
const upstreamRequests = new WeakMap<IncomingMessage, ClientRequest>();
// Requests whose upstream answered with an error before their body arrived.
const upstreamRejected = new WeakSet<IncomingMessage>();

export default function createBaseProxy(
    options: GenericProxyRouterOptions
): httpProxy {
    const proxyOptions: httpProxy.ServerOptions = {
        ignorePath: true,
        changeOrigin: true
    };

    if (options.proxyTimeoutMs !== undefined) {
        proxyOptions.proxyTimeout = options.proxyTimeoutMs;
        proxyOptions.timeout = options.proxyTimeoutMs;
    }

    const proxy = httpProxy.createProxyServer(proxyOptions);

    (proxy as any).before(
        "web",
        "stream",
        (req: any, _res: any, _options: any) => {
            if (req.headers.expect) {
                req.__expectHeader = req.headers.expect;
                delete req.headers.expect;
            }
        }
    );

    proxy.on("error", function (err, req, res) {
        if (isSocket(res)) {
            // WebSocket (`proxy.ws`) error: `res` is the client socket.
            // http-proxy reports errors of the upstream request and, after the upgrade, of the
            // upstream socket through this same event.
            const state = webSocketProxyStates.get(res);
            if (res.destroyed || !res.writable) {
                // the client is gone (e.g. it disconnected while the upstream was connecting),
                // or a response is already being sent and the socket is closing
                return;
            }
            if (state?.upgraded) {
                // HTTP is over: never write an HTTP response into the WebSocket stream
                console.error(err);
                res.destroy();
                return;
            }
            if (state?.timedOut) {
                console.error("WebSocket handshake timed out: " + req.url);
                rejectWebSocketHandshake(res, 504);
                return;
            }
            console.error(err);
            rejectWebSocketHandshake(res, 502);
            return;
        }
        if (upstreamRejected.has(req)) {
            // The upstream rejected the request before its body arrived and
            // may close its connection: writing the rest of the body there
            // fails, but its response is still being forwarded.
            return;
        }
        console.error(err);
        if (res.headersSent) {
            // Never write over a response that has started; a truncated one
            // must end as a failed connection, not look complete.
            if (!res.writableEnded) res.destroy();
            return;
        }
        res.writeHead(502, { "Content-Type": "text/plain" });
        res.end("Something went wrong.");
    });

    proxy.on("proxyReq", function (proxyReq, req, res) {
        upstreamRequests.set(req, proxyReq);
        appendRequestPath(proxyReq, req);

        if ((req as any).__expectHeader) {
            proxyReq.setHeader("Expect", (req as any).__expectHeader);
        }

        removeDoNotProxyHeaders(proxyReq);
    });

    // WebSocket upgrade requests (`proxy.ws`) emit `proxyReqWs` instead of `proxyReq`.
    // Apply the same path & credential header handling as ordinary requests.
    proxy.on("proxyReqWs", function (proxyReq, req) {
        appendRequestPath(proxyReq, req);
        removeDoNotProxyHeaders(proxyReq);
    });

    proxy.on("proxyRes", function (proxyRes, req, res) {
        const proxyReq = upstreamRequests.get(req);
        if (
            (proxyRes.statusCode || 0) >= 400 &&
            hasIncompleteBody(req) &&
            proxyReq
        ) {
            // An early rejection, e.g. 401/403/413 for an upload: stop sending
            // the body upstream and forward the response as usual. The client
            // side discards the rest (createEarlyRejectionMiddleware). Keep the
            // upstream request until its response has arrived in full, so the
            // rejection isn't cut short, then close it: its body is
            // incomplete, so the connection can't be reused.
            upstreamRejected.add(req);
            req.unpipe(proxyReq);
            const closeUpstream = () => proxyReq.destroy();
            proxyRes.once("end", closeUpstream);
            proxyRes.once("close", closeUpstream);
        }
        // An upstream response cut off mid-way (its connection dropped) would
        // otherwise leave the client waiting: end it as a failed connection.
        proxyRes.once("close", () => {
            if (!proxyRes.complete && !res.writableEnded) res.destroy();
        });
        const reqCacheControlHeaderVal = getHeaderValue(
            req.headers,
            "Cache-Control"
        );
        if (
            typeof reqCacheControlHeaderVal === "string" &&
            reqCacheControlHeaderVal.toLowerCase().indexOf("no-cache") !== -1
        ) {
            // when incoming request specifically ask for a no-cache response
            // we set the following header to make sure not only CDN will not cache it but also web browser will not cache it
            const noCacheHeaders = getNoCacheHeaders();
            // Keep the upstream's no-transform: a response that sends pieces
            // at intervals (keepalives, model streams) relies on it to stop
            // compression, ours included, from holding them back (#4034).
            const upstreamCacheControl = getHeaderValue(
                proxyRes.headers,
                "Cache-Control"
            );
            if (
                typeof upstreamCacheControl === "string" &&
                /(^|,)\s*no-transform\s*(,|$)/i.test(upstreamCacheControl)
            ) {
                noCacheHeaders["Cache-Control"] += ", no-transform";
            }
            (Object.keys(noCacheHeaders) as Array<
                keyof typeof noCacheHeaders
            >).forEach((headerName) =>
                setHeaderValue(
                    proxyRes.headers,
                    headerName,
                    noCacheHeaders[headerName]
                )
            );
        } else if (
            // Add a default cache time (`private, max-age=60` unless configured
            // otherwise via helm) on GETs, so browsers can reuse responses of
            // heavy APIs for a short while. Clients ask for a fresh response
            // with a `no-cache` request header (the branch above).
            req.method === "GET" &&
            options.defaultCacheControl &&
            !reqCacheControlHeaderVal &&
            !getHeaderValue(proxyRes.headers, "Cache-Control")
        ) {
            // An error (e.g. a 403 before sign-in) mustn't be reused once the
            // cause is gone.
            proxyRes.headers["Cache-Control"] =
                (proxyRes.statusCode || 0) >= 400
                    ? "private, no-store"
                    : options.defaultCacheControl;
        }

        /**
         * Remove security sensitive headers
         * `server` header is from scala APIs
         * Proxied content has to be filtered from here
         * while other content (produced locally by gateway) has been
         * taken care of by `app.disable("x-powered-by");` in index.js
         */
        Object.keys(proxyRes.headers).forEach((headerKey) => {
            const headerKeyLowerCase = headerKey.toLowerCase();
            if (
                headerKeyLowerCase === "x-powered-by" ||
                headerKeyLowerCase === "server"
            ) {
                proxyRes.headers[headerKey] = undefined;
            }
        });
    });

    /**
     * Set the tenant id header.
     * Returns the error message when the tenant can't be determined (the caller must reject the request).
     */
    function setTenantHeader(
        proxyReq: ClientRequest,
        req: IncomingMessage
    ): string | undefined {
        if (options.tenantMode.multiTenantsMode === true) {
            const theRequest = <express.Request>req;
            const domainName = theRequest.hostname.toLowerCase();

            if (domainName === options.tenantMode.magdaAdminPortalName) {
                proxyReq.setHeader(
                    MAGDA_TENANT_ID_HEADER,
                    MAGDA_ADMIN_PORTAL_ID
                );
            } else {
                const tenant = options.tenantMode.tenantsLoader.tenantsTable.get(
                    domainName
                );

                if (tenant !== undefined) {
                    proxyReq.setHeader(MAGDA_TENANT_ID_HEADER, tenant.id);
                } else {
                    // If await reloadTenants() then set header, an error message will occur:
                    //   "Error [ERR_HTTP_HEADERS_SENT]: Cannot set headers after they are sent to the client"
                    // So we just let user try again.
                    // See https://github.com/nodejitsu/node-http-proxy/issues/1328
                    options.tenantMode.tenantsLoader.reloadTenants();
                    return `Unable to process ${domainName} right now. Please try again shortly.`;
                }
            }
        } else {
            proxyReq.setHeader(MAGDA_TENANT_ID_HEADER, MAGDA_ADMIN_PORTAL_ID);
        }
        return undefined;
    }

    proxy.on("proxyReq", function (proxyReq, req, res) {
        const errorMessage = setTenantHeader(proxyReq, req);
        if (errorMessage) {
            res.writeHead(400, { "Content-Type": "text/plain" });
            res.end(errorMessage);
        }
    });

    const handshakeTimeoutMs =
        (typeof options.websocketHandshakeTimeout === "number" &&
        options.websocketHandshakeTimeout > 0
            ? options.websocketHandshakeTimeout
            : DEFAULT_WEBSOCKET_HANDSHAKE_TIMEOUT) * 1000;

    proxy.on("proxyReqWs", function (proxyReq, req, socket) {
        const state: WebSocketProxyState = { upgraded: false, timedOut: false };
        webSocketProxyStates.set(socket, state);

        const errorMessage = setTenantHeader(proxyReq, req);
        if (errorMessage) {
            proxyReq.destroy();
            rejectWebSocketHandshake(socket, 400, errorMessage);
            return;
        }

        // http-proxy neither closes the upstream when the client socket goes away (before or after
        // the upgrade) nor limits how long the upstream may take to answer the handshake.
        let upstreamSocket: Duplex | undefined;
        const handshakeTimer = setTimeout(() => {
            state.timedOut = true;
            proxyReq.destroy(new Error("WebSocket handshake timed out"));
        }, handshakeTimeoutMs);
        handshakeTimer.unref();

        // The client socket is half-open (http.Server's `allowHalfOpen`), so a client that leaves
        // with a FIN only emits `end`, not `close`.
        const onClientGone = () => {
            clearTimeout(handshakeTimer);
            proxyReq.destroy();
            upstreamSocket?.destroy();
            socket.destroy();
        };
        if (socket.destroyed || socket.readableEnded) {
            onClientGone();
            return;
        }
        socket.once("end", onClientGone);
        socket.once("close", onClientGone);

        // a non-101 response is relayed to the client as is
        proxyReq.once("response", () => clearTimeout(handshakeTimer));
        // registered before http-proxy's own `upgrade` listener, so runs first
        proxyReq.once("upgrade", (_proxyRes, proxySocket) => {
            clearTimeout(handshakeTimer);
            state.upgraded = true;
            upstreamSocket = proxySocket;
            if (socket.destroyed) {
                proxySocket.destroy();
                return;
            }
            proxySocket.once("close", () => socket.destroy());
        });
    });

    return proxy;
}
