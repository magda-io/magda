(() => {
    const CHANNEL = "magda-agent-workspace";
    // Longest search text accepted as page context or from a chat link. Keep
    // in sync with the web client and dsh-page-context.
    const MAX_SEARCH_QUERY = 256;
    // How long a command waits for the Workspace's sessions and workspaces
    // to arrive over its WebSocket before reporting workspace-not-ready.
    const READY_TIMEOUT_MS = 60000;
    const token = (value, min = 1) =>
        typeof value === "string" &&
        new RegExp(`^[A-Za-z0-9_-]{${min},128}$`).test(value);
    const plain = (value) =>
        value !== null && typeof value === "object" && !Array.isArray(value);
    const keys = (value, allowed) =>
        plain(value) &&
        Object.keys(value).every((key) => allowed.includes(key));
    const bounded = (value, max) =>
        typeof value === "string" &&
        value.length > 0 &&
        value.length <= max &&
        !/[\u0000-\u001f\u007f]/u.test(value);
    const recordId = (value) =>
        bounded(value, 512) &&
        !/[\\/%?#]/u.test(value) &&
        value !== "." &&
        value !== "..";
    const segment = (value) => {
        try {
            if (/%(?![a-f\d]{2})/i.test(value)) return;
            const decoded = decodeURIComponent(value);
            return recordId(decoded) ? encodeURIComponent(decoded) : undefined;
        } catch {
            return;
        }
    };
    const base = (value) =>
        typeof value === "string" &&
        (value === "" ||
            (value.length <= 2048 &&
                value.startsWith("/") &&
                !/[\u0000-\u0020\u007f\\?#]/.test(value) &&
                value
                    .slice(1)
                    .split("/")
                    .every(
                        (part) => part !== "" && segment(part) !== undefined
                    )));
    // Recognition is deliberately independent from view-specific activation.
    function cataloguePath(value) {
        if (
            !bounded(value, 4096) ||
            /[\u0000-\u0020\u007f]/.test(value) ||
            !value.startsWith("/") ||
            value.startsWith("//") ||
            /[\\#]/.test(value)
        )
            return;
        const [path, query, extra] = value.split("?");
        if (extra !== undefined) return;
        if (path === "/search") {
            if (query === undefined || query === "") return "/search";
            if (/%(?![a-f\d]{2})/i.test(query)) return;
            try {
                decodeURIComponent(query.replace(/\+/g, " "));
            } catch {
                return;
            }
            const params = new URLSearchParams(query);
            if (
                [...params.keys()].some((key) => key !== "q") ||
                params.getAll("q").length !== 1
            )
                return;
            const q = params.get("q");
            if (q !== "" && !bounded(q, MAX_SEARCH_QUERY)) return;
            return `/search?${new URLSearchParams({ q }).toString()}`;
        }
        if (query !== undefined) return;
        const parts = path.split("/");
        if (
            parts[1] === "dataset" &&
            (parts.length === 3 ||
                (parts.length === 5 && parts[3] === "distribution"))
        ) {
            const id = segment(parts[2]);
            if (
                !id ||
                ["add", "list", "edit", "draft", "drafts"].includes(
                    decodeURIComponent(id).toLowerCase()
                )
            )
                return;
            if (parts.length === 3) return `/dataset/${id}`;
            const distribution = segment(parts[4]);
            return distribution
                ? `/dataset/${id}/distribution/${distribution}`
                : undefined;
        }
        if (parts[1] === "organisations" && parts.length === 3) {
            const id = segment(parts[2]);
            return id ? `/organisations/${id}` : undefined;
        }
    }
    function pageContext(value, origin, basePath) {
        if (value === null) return null;
        if (
            !keys(value, [
                "datasetId",
                "distributionId",
                "organisationId",
                "searchQuery",
                "searchQueryFrom",
                "pageUrl"
            ]) ||
            JSON.stringify(value).length > 8192
        )
            throw new Error("Invalid page context");
        const result = {};
        for (const key of ["datasetId", "distributionId", "organisationId"]) {
            if (value[key] !== undefined) {
                if (!recordId(value[key]))
                    throw new Error("Invalid record identity");
                result[key] = value[key];
            }
        }
        if (result.distributionId && !result.datasetId)
            throw new Error("Distribution requires dataset");
        if (result.organisationId && result.datasetId)
            throw new Error("Ambiguous page context");
        if (value.searchQuery !== undefined) {
            if (
                (value.searchQuery !== "" &&
                    !bounded(value.searchQuery, MAX_SEARCH_QUERY)) ||
                result.datasetId ||
                result.organisationId
            )
                throw new Error("Invalid search context");
            result.searchQuery = value.searchQuery;
        }
        if (value.searchQueryFrom !== undefined) {
            if (
                !["search-box", "link"].includes(value.searchQueryFrom) ||
                !result.searchQuery
            )
                throw new Error("Invalid search context");
            result.searchQueryFrom = value.searchQueryFrom;
        }
        if (value.pageUrl !== undefined) {
            if (!bounded(value.pageUrl, 4096))
                throw new Error("Invalid page URL");
            const url = new URL(value.pageUrl, origin);
            if (
                url.origin !== origin ||
                url.username ||
                url.password ||
                url.hash
            )
                throw new Error("Invalid page URL");
            // Validate authored path before URL's dot-segment normalization.
            const authored = value.pageUrl.startsWith(`${origin}/`)
                ? value.pageUrl.slice(origin.length)
                : value.pageUrl;
            const path = authored.startsWith(`${basePath}/`)
                ? cataloguePath(authored.slice(basePath.length))
                : undefined;
            if (!path) throw new Error("Invalid page URL");
            const parts = path.split("/");
            if (
                (result.datasetId &&
                    (parts[1] !== "dataset" ||
                        decodeURIComponent(parts[2]) !== result.datasetId)) ||
                (result.distributionId &&
                    (parts[3] !== "distribution" ||
                        decodeURIComponent(parts[4]) !==
                            result.distributionId)) ||
                (result.organisationId &&
                    (parts[1] !== "organisations" ||
                        decodeURIComponent(parts[2]) !==
                            result.organisationId)) ||
                (result.searchQuery !== undefined &&
                    (!path.startsWith("/search") ||
                        (new URLSearchParams(path.split("?")[1]).get("q") ??
                            "") !== result.searchQuery))
            )
                throw new Error("Page URL and record context disagree");
            result.pageUrl = `${origin}${basePath}${path}`;
        }
        return Object.freeze(result);
    }
    // Host-side twin: magda-agent-runtime/dsh-page-context consumes this block.
    // Escaping `<` keeps every value from spelling the closing tag; the Host
    // takes only a well-formed block at the very end of the prompt.
    const pageContextBlock = (context) =>
        `<magda-page-context v="1">${JSON.stringify(context).replace(
            /</g,
            "\\u003c"
        )}</magda-page-context>`;
    window.__ModuleLoader__.load({
        id: "@magda/dsh-client-embed",
        factory() {
            return {
                inject: [
                    "sessions",
                    "workspaces",
                    "uiWorkspace",
                    "layout",
                    "conversation"
                ],
                apply(ctx) {
                    const query = new URLSearchParams(window.location.search);
                    const mode =
                        query.get("view") === "chat" ? "chat" : "workspace";
                    const nonce = query.get("bridge");
                    if (!token(nonce, 16) || window.parent === window) return;
                    // Claim before the catalogs settle, so native restoration
                    // never opens the Session another same-origin frame saved.
                    let releaseSelection = ctx.uiWorkspace.claimSelection();
                    const releaseClaim = () => {
                        releaseSelection?.();
                        releaseSelection = undefined;
                    };
                    ctx.effect(
                        () => releaseClaim,
                        "magda embed: selection claim"
                    );
                    if (mode === "chat") {
                        ctx.effect(
                            () => ctx.layout.hideNavigation(),
                            "magda embed: lite navigation"
                        );
                    } else {
                        // The full view without a handoff returns selection to
                        // native restoration; never hold it if the host is silent.
                        const fallback = setTimeout(releaseClaim, 10000);
                        ctx.effect(
                            () => () => clearTimeout(fallback),
                            "magda embed: selection fallback"
                        );
                    }
                    ctx.effect(() => {
                        const sessions = ctx.sessions;
                        const workspaces = ctx.workspaces;
                        const origin = window.location.origin;
                        let basePath = "";
                        let initialized = false;
                        let selected;
                        let disposed = false;
                        const lifetime = new AbortController();
                        let sequence = Promise.resolve();
                        let revision = -1;
                        let serial = 0;
                        const requests = new Map();
                        const replies = new Map();
                        const emit = (type, data = {}) => {
                            if (!disposed)
                                window.parent.postMessage(
                                    {
                                        channel: CHANNEL,
                                        version: 1,
                                        nonce,
                                        type,
                                        ...data
                                    },
                                    origin
                                );
                        };
                        const state = (requestId) => {
                            if (!selected) return;
                            const row = sessions.list.getSnapshot().byId[
                                selected
                            ];
                            emit("session", {
                                ...(requestId ? { requestId } : {}),
                                sessionId: selected,
                                busy: row?.running === true
                            });
                        };
                        const ready = () =>
                            sessions.list.getSnapshot().phase === "ready" &&
                            workspaces.list.getSnapshot().phase === "ready";
                        const waitFor = (predicate, message) =>
                            new Promise((resolve, reject) => {
                                if (lifetime.signal.aborted) {
                                    reject(new Error("Embed disposed"));
                                    return;
                                }
                                if (predicate()) {
                                    resolve();
                                    return;
                                }
                                const abort = () => {
                                    cleanup();
                                    reject(new Error("Embed disposed"));
                                };
                                const timeout = setTimeout(() => {
                                    cleanup();
                                    // A slow Workspace connection is not a lost chat:
                                    // the host keeps the chat and offers a retry.
                                    const error = new Error(message);
                                    error.code = "workspace-not-ready";
                                    reject(error);
                                }, READY_TIMEOUT_MS);
                                lifetime.signal.addEventListener(
                                    "abort",
                                    abort,
                                    { once: true }
                                );
                                const check = () => {
                                    if (predicate()) {
                                        cleanup();
                                        resolve();
                                    }
                                };
                                const a = sessions.list.subscribe(check);
                                const b = workspaces.list.subscribe(check);
                                const cleanup = () => {
                                    clearTimeout(timeout);
                                    a();
                                    b();
                                    lifetime.signal.removeEventListener(
                                        "abort",
                                        abort
                                    );
                                };
                            });
                        const belongs = (id) => {
                            const catalog = workspaces.list.getSnapshot();
                            const list = sessions.list.getSnapshot();
                            const visited = new Set();
                            while (
                                token(id) &&
                                !visited.has(id) &&
                                list.byId[id] &&
                                !catalog.archivedSessionIds.includes(id)
                            ) {
                                if (
                                    catalog.items.some((item) =>
                                        item.sessionIds.includes(id)
                                    )
                                )
                                    return true;
                                visited.add(id);
                                id = list.byId[id].parentId;
                            }
                            return false;
                        };
                        const choose = async (id) => {
                            await waitFor(ready, "Workspace is not ready");
                            if (disposed) throw new Error("Embed disposed");
                            const snapshot = workspaces.list.getSnapshot();
                            if (id !== undefined) {
                                if (
                                    !token(id) ||
                                    !sessions.list.getSnapshot().byId[id] ||
                                    snapshot.archivedSessionIds.includes(id)
                                )
                                    throw new Error(
                                        "Session is missing or archived; start a new chat"
                                    );
                                if (!belongs(id))
                                    throw new Error(
                                        "Session does not belong to managed workspace"
                                    );
                            } else {
                                let workspace =
                                    snapshot.items.length === 1
                                        ? snapshot.items[0]
                                        : undefined;
                                if (!workspace && snapshot.items.length === 0)
                                    workspace = await workspaces.initializeDefault(
                                        lifetime.signal
                                    );
                                if (!workspace)
                                    throw new Error(
                                        "Expected one managed workspace"
                                    );
                                // Never use startSession/connectWorkspace: those deliberately reuse blanks.
                                id = await sessions.create({
                                    workspaceId: workspace.workspaceId
                                });
                                // Session creation publishes its row before resolving, but the
                                // Workspace membership arrives on a separate native snapshot.
                                // A blank native composer stays inert until that membership exists.
                                await waitFor(
                                    () =>
                                        ready() &&
                                        sessions.list.getSnapshot().byId[id] !==
                                            undefined &&
                                        workspaces.list
                                            .getSnapshot()
                                            .items.some(
                                                (item) =>
                                                    item.workspaceId ===
                                                        workspace.workspaceId &&
                                                    item.sessionIds.includes(id)
                                            ) &&
                                        !workspaces.list
                                            .getSnapshot()
                                            .archivedSessionIds.includes(id),
                                    "Created chat is not available in its workspace; close and reopen to retry"
                                );
                            }
                            if (disposed) return;
                            const target = sessions.subagentAddress?.(id) ?? id;
                            const reference = sessions.retain(target, {
                                source: "magdaEmbed",
                                signal: lifetime.signal
                            });
                            try {
                                await reference.ready;
                                if (disposed) return;
                                ctx.uiWorkspace.openSession(target);
                                selected = id;
                            } finally {
                                reference.release();
                            }
                        };
                        // Recognised catalogue links: the parent SPA navigates in
                        // Chat to Magda; ordinary Workspace opens a new tab.
                        ctx.provide("chatLinkResolver", {
                            resolve(value) {
                                const path = initialized
                                    ? cataloguePath(value)
                                    : undefined;
                                if (!path) return;
                                return {
                                    href: `${origin}${basePath}${path}`,
                                    activate:
                                        mode === "chat"
                                            ? () => {
                                                  if (selected)
                                                      emit(
                                                          "navigate-catalogue",
                                                          {
                                                              path,
                                                              sessionId: selected
                                                          }
                                                      );
                                              }
                                            : undefined
                                };
                            }
                        });
                        const requestPage = (sessionId, signal) =>
                            new Promise((resolve, reject) => {
                                const requestId = `turn_${++serial}`;
                                const finish = (error, value) => {
                                    clearTimeout(timer);
                                    signal?.removeEventListener("abort", abort);
                                    requests.delete(requestId);
                                    if (error) reject(error);
                                    else resolve(value);
                                };
                                const abort = () =>
                                    finish(new Error("Submission cancelled"));
                                const timer = setTimeout(
                                    () =>
                                        finish(
                                            new Error(
                                                "Current catalogue page is unavailable; retry submission"
                                            )
                                        ),
                                    5000
                                );
                                requests.set(requestId, (value) =>
                                    finish(null, value)
                                );
                                signal?.addEventListener("abort", abort, {
                                    once: true
                                });
                                if (signal?.aborted) {
                                    abort();
                                    return;
                                }
                                emit("request-context", {
                                    requestId,
                                    sessionId
                                });
                            });
                        // Page context travels as a separate prompt block that the
                        // Host plugin replaces with a sourced snapshot message.
                        const releasePreparer =
                            mode === "chat"
                                ? ctx.conversation.addSubmissionPreparer(
                                      async ({ sessionId, signal }) => {
                                          if (
                                              !initialized ||
                                              !selected ||
                                              !belongs(sessionId)
                                          )
                                              throw new Error(
                                                  "Chat session not initialized"
                                              );
                                          const asked = selected;
                                          const snapshot = await requestPage(
                                              asked,
                                              signal
                                          );
                                          if (disposed || selected !== asked)
                                              throw new Error(
                                                  "Chat selection changed"
                                              );
                                          return snapshot === null
                                              ? []
                                              : [
                                                    {
                                                        type: "text",
                                                        text: pageContextBlock(
                                                            snapshot
                                                        )
                                                    }
                                                ];
                                      }
                                  )
                                : undefined;
                        const onMessage = (event) => {
                            if (
                                event.origin !== origin ||
                                event.source !== window.parent
                            )
                                return;
                            const data = event.data;
                            if (
                                !plain(data) ||
                                data.channel !== CHANNEL ||
                                data.version !== 1 ||
                                data.nonce !== nonce
                            )
                                return;
                            if (
                                data.type === "hello" &&
                                keys(data, [
                                    "channel",
                                    "version",
                                    "nonce",
                                    "type"
                                ])
                            ) {
                                emit("ready", { mode });
                                return;
                            }
                            if (!token(data.requestId)) return;
                            const common = [
                                "channel",
                                "version",
                                "nonce",
                                "type",
                                "requestId"
                            ];
                            try {
                                if (data.type === "context") {
                                    if (
                                        mode !== "chat" ||
                                        !initialized ||
                                        !keys(data, [
                                            ...common,
                                            "revision",
                                            "context"
                                        ]) ||
                                        !Number.isSafeInteger(data.revision) ||
                                        data.revision < 0
                                    )
                                        throw new Error(
                                            "Invalid context command"
                                        );
                                    const incoming = pageContext(
                                        data.context,
                                        origin,
                                        basePath
                                    );
                                    if (data.revision < revision)
                                        throw new Error(
                                            "Stale context revision"
                                        );
                                    revision = data.revision;
                                    // Only a matching per-submit response can release that submission.
                                    requests.get(data.requestId)?.(incoming);
                                    emit("ack", {
                                        requestId: data.requestId,
                                        revision
                                    });
                                    return;
                                }
                                if (
                                    ![
                                        "init",
                                        "new-session",
                                        "open-session"
                                    ].includes(data.type)
                                )
                                    return;
                                const allowed =
                                    data.type === "init"
                                        ? [...common, "sessionId", "basePath"]
                                        : data.type === "open-session"
                                        ? [...common, "sessionId"]
                                        : common;
                                if (
                                    !keys(data, allowed) ||
                                    (data.sessionId !== undefined &&
                                        !token(data.sessionId)) ||
                                    (data.type === "open-session" &&
                                        !token(data.sessionId))
                                )
                                    throw new Error("Invalid session command");
                                if (
                                    data.type === "init" &&
                                    !base(data.basePath)
                                )
                                    throw new Error(
                                        "Invalid catalogue base path"
                                    );
                                if (replies.has(data.requestId)) {
                                    replies.get(data.requestId).then(
                                        () => state(data.requestId),
                                        () => {}
                                    );
                                    return;
                                }
                                if (data.type !== "init" && !initialized)
                                    throw new Error("Initialize embed first");
                                if (
                                    mode === "workspace" &&
                                    data.type !== "init"
                                )
                                    throw new Error(
                                        "Session commands are for Chat to Magda"
                                    );
                                const operation = sequence.then(async () => {
                                    if (data.type === "init") {
                                        if (initialized) {
                                            state(data.requestId);
                                            return;
                                        }
                                        basePath = data.basePath;
                                        initialized = true;
                                    }
                                    // The full view without a handoff leaves native restoration in control.
                                    if (
                                        mode === "workspace" &&
                                        !data.sessionId
                                    ) {
                                        releaseClaim();
                                        emit("ack", {
                                            requestId: data.requestId
                                        });
                                        return;
                                    }
                                    try {
                                        await choose(data.sessionId);
                                    } finally {
                                        // A handoff opens its Session once; the
                                        // full view then persists selections again.
                                        if (mode === "workspace")
                                            releaseClaim();
                                    }
                                    state(data.requestId);
                                });
                                replies.set(data.requestId, operation);
                                if (replies.size > 128)
                                    replies.delete(replies.keys().next().value);
                                sequence = operation.catch((error) =>
                                    emit("error", {
                                        requestId: data.requestId,
                                        code:
                                            error.code === "workspace-not-ready"
                                                ? error.code
                                                : "session-unavailable",
                                        message: error.message
                                    })
                                );
                            } catch (error) {
                                emit("error", {
                                    requestId: data.requestId,
                                    code: "invalid-command",
                                    message: error.message
                                });
                            }
                        };
                        window.addEventListener("message", onMessage);
                        // Only the chat view tracks its Session for the host; the
                        // full view's selection belongs to the user after handoff.
                        const reconcile = () => {
                            if (mode !== "chat") return;
                            if (selected && ready() && !belongs(selected)) {
                                selected = undefined;
                                emit("error", {
                                    code: "session-unavailable",
                                    message:
                                        "Chat session is missing or archived; start a new chat"
                                });
                            } else {
                                // Native session-menu actions (for example Fork) can deliberately
                                // change this frame's main view. Publish that exact identity too.
                                const active = Object.keys(
                                    sessions.list.getSnapshot().byId
                                ).find(
                                    (id) =>
                                        sessions.list.getSnapshot().byId[id]
                                            ?.retainedBy?.mainView > 0
                                );
                                if (
                                    selected &&
                                    active &&
                                    active !== selected &&
                                    belongs(active)
                                )
                                    selected = active;
                                state();
                            }
                        };
                        const unsubscribe = sessions.list.subscribe(reconcile);
                        const unsubscribeWorkspaces = workspaces.list.subscribe(
                            reconcile
                        );
                        emit("ready", { mode });
                        return () => {
                            disposed = true;
                            lifetime.abort();
                            window.removeEventListener("message", onMessage);
                            unsubscribe();
                            unsubscribeWorkspaces();
                            releasePreparer?.();
                            for (const finish of requests.values())
                                finish(null);
                            requests.clear();
                        };
                    }, "magda embed: validated parent bridge");
                }
            };
        }
    });
})();
