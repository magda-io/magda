import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
const source = await readFile(
    new URL("dsh-client-embed/lib/client.js", import.meta.url),
    "utf8"
);
const managedProfileSource = await readFile(
    new URL("dsh-client-managed-profile/lib/client.js", import.meta.url),
    "utf8"
);
const nonce = "0123456789abcdef0123456789abcdef";
const channel = "magda-agent-workspace";
const origin = "https://catalogue.test";
const tick = () => new Promise((resolve) => setImmediate(resolve));
function fixture(mode = "chat", options = {}) {
    let module;
    const effects = [];
    const claims = { active: 0, taken: 0 };
    const layout = { hidden: 0 };
    const preparers = [];
    const provided = {};
    const listeners = new Map();
    const outgoing = [],
        opened = [],
        created = [],
        retains = [];
    const subscribers = new Set();
    const workspaceSubscribers = new Set();
    let rows = {
        ids: ["existing"],
        byId: { existing: { running: false } },
        phase: "ready"
    };
    const workspace = {
        workspaceId: "managed",
        sessionIds: ["existing"],
        path: "/data/workspace/agent-harness/default-workspace"
    };
    const catalog = {
        phase: "ready",
        items: [workspace],
        archivedSessionIds: []
    };
    const parent = {
        postMessage(data, target) {
            outgoing.push(data);
            assert.equal(target, origin);
        }
    };
    const window = {
        location: { origin, search: `?view=${mode}&bridge=${nonce}` },
        parent,
        __ModuleLoader__: {
            load(value) {
                module = value;
            }
        },
        addEventListener(type, fn) {
            listeners.set(type, fn);
        },
        removeEventListener(type, fn) {
            if (listeners.get(type) === fn) listeners.delete(type);
        }
    };
    const sessions = {
        list: {
            getSnapshot: () => rows,
            subscribe(fn) {
                subscribers.add(fn);
                return () => subscribers.delete(fn);
            }
        },
        async create(args) {
            created.push(args);
            const id = `fresh_${created.length}`;
            rows = {
                ...rows,
                ids: [...rows.ids, id],
                byId: { ...rows.byId, [id]: { running: false } }
            };
            if (!options.delayedMembership) workspace.sessionIds.push(id);
            return id;
        },
        subagentAddress(id) {
            return rows.byId[id]?.parentId
                ? {
                      parentSessionId: rows.byId[id].parentId,
                      childSessionId: id,
                      mode: "continuable"
                  }
                : undefined;
        },
        retain(id, args) {
            retains.push({ id, args });
            return {
                ready: Promise.resolve(),
                release() {
                    retains.push({ release: id });
                }
            };
        }
    };
    vm.runInNewContext(source, {
        window,
        URL,
        URLSearchParams,
        AbortController,
        setTimeout,
        clearTimeout,
        console
    });
    const plugin = module.factory();
    plugin.apply({
        sessions,
        workspaces: {
            list: {
                getSnapshot: () => catalog,
                subscribe(fn) {
                    workspaceSubscribers.add(fn);
                    return () => workspaceSubscribers.delete(fn);
                }
            }
        },
        uiWorkspace: {
            openSession: (id) => opened.push(id),
            claimSelection() {
                claims.active += 1;
                claims.taken += 1;
                let released = false;
                return () => {
                    if (released) return;
                    released = true;
                    claims.active -= 1;
                };
            }
        },
        layout: {
            hideNavigation() {
                layout.hidden += 1;
                return () => {
                    layout.hidden -= 1;
                };
            }
        },
        conversation: {
            addSubmissionPreparer(fn) {
                preparers.push(fn);
                return () => preparers.splice(preparers.indexOf(fn), 1);
            }
        },
        provide(name, value) {
            provided[name] = value;
        },
        effect(fn) {
            effects.push(fn());
        }
    });
    const send = (data, event = {}) =>
        listeners.get("message")?.({
            origin,
            source: parent,
            data: { channel, version: 1, nonce, ...data },
            ...event
        });
    const init = async (extra = {}) => {
        send({
            type: "init",
            requestId: "init",
            basePath: "/catalogue",
            ...extra
        });
        await tick();
    };
    return {
        window,
        outgoing,
        opened,
        created,
        retains,
        catalog,
        workspace,
        send,
        init,
        cleanup: () => {
            for (const dispose of effects.reverse())
                if (typeof dispose === "function") dispose();
        },
        claims,
        layout,
        preparers,
        links: () => provided.chatLinkResolver,
        prepare: (sessionId, signal) => preparers[0]({ sessionId, signal }),
        subscribers,
        workspaceSubscribers,
        notifyWorkspaces: () => {
            for (const fn of workspaceSubscribers) fn();
        },
        setRows: (next) => {
            rows = next;
            for (const fn of subscribers) fn();
        },
        ...options
    };
}

test("explicit dedicated sessions, duplicate request identity, fresh chat and exact reopen", async () => {
    const f = fixture();
    assert.equal(f.outgoing[0].type, "ready");
    assert.equal(f.claims.active, 1, "the chat view owns its selection");
    assert.equal(f.layout.hidden, 1, "the chat view hides native navigation");
    await f.init();
    assert.equal(f.claims.active, 1);
    assert.deepEqual(f.opened, ["fresh_1"]);
    f.send({ type: "new-session", requestId: "new" });
    f.send({ type: "new-session", requestId: "new" });
    await tick();
    assert.equal(
        f.created.length,
        2,
        "duplicate message does not create a third blank"
    );
    assert.equal(
        f.created[0].sessionId,
        undefined,
        "no blank-session reuse request"
    );
    f.send({ type: "open-session", requestId: "reopen", sessionId: "fresh_1" });
    await tick();
    assert.equal(f.opened.at(-1), "fresh_1");
    assert.equal(
        f.outgoing.find((event) => event.requestId === "reopen").sessionId,
        "fresh_1"
    );
    f.cleanup();
    assert.equal(f.subscribers.size, 0);
    assert.equal(f.claims.active, 0);
    assert.equal(f.layout.hidden, 0);
    assert.equal(f.preparers.length, 0);
});

test("fresh chat waits for asynchronous native workspace membership before selecting or reporting success", async () => {
    const f = fixture("chat", { delayedMembership: true });
    await f.init();
    assert.equal(f.created.length, 1);
    assert.equal(f.opened.length, 0);
    assert.equal(
        f.outgoing.some((event) => event.type === "session"),
        false
    );
    f.workspace.sessionIds.push("fresh_1");
    f.notifyWorkspaces();
    await tick();
    assert.deepEqual(f.opened, ["fresh_1"]);
    assert.equal(f.outgoing.at(-1).sessionId, "fresh_1");
    f.send({ type: "new-session", requestId: "new-delayed" });
    await tick();
    assert.equal(f.created.length, 2);
    assert.equal(
        f.opened.at(-1),
        "fresh_1",
        "pending New Chat keeps prior native view selected"
    );
    assert.equal(
        f.outgoing.some((event) => event.type === "error"),
        false
    );
    f.workspace.sessionIds.push("fresh_2");
    f.notifyWorkspaces();
    await tick();
    assert.equal(f.opened.at(-1), "fresh_2");
    assert.equal(f.outgoing.at(-1).requestId, "new-delayed");
    f.cleanup();
    assert.equal(f.subscribers.size, 0);
    assert.equal(f.workspaceSubscribers.size, 0);
});

test("pending native membership readiness is cancelled on embed disposal", async () => {
    const f = fixture("chat", { delayedMembership: true });
    await f.init();
    f.cleanup();
    await tick();
    assert.equal(f.opened.length, 0);
    assert.equal(f.subscribers.size, 0);
    assert.equal(f.workspaceSubscribers.size, 0);
});

test("router basenames support dotted and encoded segments without traversal or redirects", async () => {
    for (const basePath of [
        "",
        "/catalogue.v8",
        "/public%20catalogue/v8.0",
        "/%E6%95%B0%E6%8D%AE"
    ]) {
        const f = fixture();
        await f.init({ basePath });
        assert.equal(f.outgoing.at(-1).type, "session", basePath);
        assert.equal(
            f.links().resolve("/dataset/abc").href,
            `${origin}${basePath}/dataset/abc`
        );
        f.cleanup();
    }
    for (const basePath of [
        "//evil.test",
        "/catalogue/",
        "/../x",
        "/%2e%2e",
        "/a%2fb",
        "/a%252fb",
        "/a?x=y",
        "/a#x",
        "/raw space",
        "/bad%",
        "https://evil.test"
    ]) {
        const f = fixture();
        await f.init({ basePath });
        assert.equal(f.outgoing.at(-1).type, "error", basePath);
        assert.equal(f.created.length, 0);
        f.cleanup();
    }
});

test("busy, native session-menu selection and archive changes publish exact identity", async () => {
    const f = fixture();
    await f.init({ sessionId: "existing" });
    f.workspace.sessionIds.push("forked");
    f.setRows({
        phase: "ready",
        ids: ["existing", "forked"],
        byId: { existing: { running: true }, forked: { running: false } }
    });
    assert.equal(f.outgoing.at(-1).busy, true);
    f.setRows({
        phase: "ready",
        ids: ["existing", "forked"],
        byId: {
            existing: { running: true },
            forked: { running: false, retainedBy: { mainView: 1 } }
        }
    });
    assert.equal(f.outgoing.at(-1).sessionId, "forked");
    f.catalog.archivedSessionIds.push("forked");
    f.notifyWorkspaces();
    assert.equal(f.outgoing.at(-1).type, "error");
    f.cleanup();
    assert.equal(f.workspaceSubscribers.size, 0);
});

test("native child and ancestor selections retain explicit identity including child reopen", async () => {
    const f = fixture();
    await f.init({ sessionId: "existing" });
    const childRows = {
        phase: "ready",
        ids: ["existing"],
        byId: {
            existing: { running: false },
            child: {
                running: true,
                parentId: "existing",
                retainedBy: { mainView: 1 }
            }
        }
    };
    f.setRows(childRows);
    assert.equal(f.outgoing.at(-1).sessionId, "child");
    assert.equal(f.outgoing.at(-1).busy, true);
    const submission = f.prepare("child");
    assert.equal(f.outgoing.at(-1).sessionId, "child");
    f.send({
        type: "context",
        requestId: f.outgoing.at(-1).requestId,
        revision: 0,
        context: null
    });
    assert.equal((await submission).length, 0, "no page adds no block");
    f.send({
        type: "open-session",
        requestId: "reopen-child",
        sessionId: "child"
    });
    await tick();
    assert.deepEqual(f.opened.at(-1), {
        parentSessionId: "existing",
        childSessionId: "child",
        mode: "continuable"
    });
    f.setRows({
        ...childRows,
        byId: {
            existing: { running: false, retainedBy: { mainView: 1 } },
            child: { running: true, parentId: "existing" }
        }
    });
    assert.equal(f.outgoing.at(-1).sessionId, "existing");
    f.cleanup();
});

test("missing/archived identity fails closed but New Chat recovers", async () => {
    for (const missing of ["missing", "existing"]) {
        const f = fixture();
        if (missing === "existing") f.catalog.archivedSessionIds.push(missing);
        await f.init({ sessionId: missing });
        assert.equal(f.opened.length, 0);
        assert.equal(f.created.length, 0);
        assert.equal(f.outgoing.at(-1).type, "error");
        f.send({ type: "new-session", requestId: "recover" });
        await tick();
        assert.equal(f.opened.at(-1), "fresh_1");
        f.cleanup();
    }
});

test("missing/archived identity reports session-unavailable", async () => {
    const f = fixture();
    await f.init({ sessionId: "missing" });
    assert.equal(f.outgoing.at(-1).type, "error");
    assert.equal(f.outgoing.at(-1).code, "session-unavailable");
    assert.equal(f.outgoing.at(-1).requestId, "init");
    f.cleanup();
});

test("a Workspace that never becomes ready reports workspace-not-ready after 60 seconds", async () => {
    const realSetTimeout = setTimeout;
    const realClearTimeout = clearTimeout;
    const timers = new Map();
    let next = 0;
    globalThis.setTimeout = (fn, ms) => {
        timers.set(++next, { fn, ms });
        return next;
    };
    globalThis.clearTimeout = (id) => timers.delete(id);
    try {
        const f = fixture();
        f.setRows({ ids: [], byId: {}, phase: "loading" });
        await f.init({ sessionId: "existing" });
        assert.equal(
            f.outgoing.some((event) => event.type === "error"),
            false,
            "no error while the Workspace is still connecting"
        );
        const wait = [...timers.values()].find((timer) => timer.ms === 60000);
        assert.ok(wait, "the readiness wait is 60 seconds");
        wait.fn();
        await tick();
        const error = f.outgoing.at(-1);
        assert.equal(error.type, "error");
        assert.equal(error.code, "workspace-not-ready");
        assert.equal(error.requestId, "init");
        assert.equal(f.opened.length, 0);
        assert.equal(f.created.length, 0);
        f.cleanup();
    } finally {
        globalThis.setTimeout = realSetTimeout;
        globalThis.clearTimeout = realClearTimeout;
    }
});

test("a fresh chat whose membership never arrives reports workspace-not-ready", async () => {
    const realSetTimeout = setTimeout;
    const realClearTimeout = clearTimeout;
    const timers = new Map();
    let next = 0;
    globalThis.setTimeout = (fn, ms) => {
        timers.set(++next, { fn, ms });
        return next;
    };
    globalThis.clearTimeout = (id) => timers.delete(id);
    try {
        const f = fixture("chat", { delayedMembership: true });
        await f.init();
        assert.equal(f.created.length, 1);
        const wait = [...timers.values()].find((timer) => timer.ms === 60000);
        assert.ok(wait);
        wait.fn();
        await tick();
        assert.equal(f.outgoing.at(-1).code, "workspace-not-ready");
        f.cleanup();
    } finally {
        globalThis.setTimeout = realSetTimeout;
        globalThis.clearTimeout = realClearTimeout;
    }
});

test("full handoff opens exact session; ordinary full initialization preserves native restoration", async () => {
    const handoff = fixture("workspace");
    assert.equal(handoff.claims.active, 1, "held until the host initializes");
    assert.equal(handoff.layout.hidden, 0, "the full view keeps navigation");
    assert.equal(handoff.preparers.length, 0, "no live page context");
    await handoff.init({ sessionId: "existing" });
    assert.deepEqual(handoff.opened, ["existing"]);
    assert.equal(handoff.created.length, 0);
    assert.equal(handoff.claims.active, 0, "later selections persist natively");
    const api = handoff.links();
    handoff.send({
        type: "context",
        requestId: "invalid",
        revision: 0,
        context: { datasetId: "foo" }
    });
    assert.equal(handoff.outgoing.at(-1).type, "error");
    assert.equal(api.resolve("/dataset/abc").activate, undefined);
    assert.equal(
        api.resolve("/dataset/abc").href,
        `${origin}/catalogue/dataset/abc`
    );
    handoff.cleanup();
    const normal = fixture("workspace");
    await normal.init();
    assert.equal(normal.claims.active, 0, "native restoration resumes");
    assert.equal(normal.opened.length, 0);
    assert.equal(normal.created.length, 0);
    normal.cleanup();
});

test("bridge rejects wrong origin/source/nonce/version/unknown keys and handles hello race", async () => {
    const f = fixture();
    const init = { type: "init", requestId: "bad", basePath: "" };
    f.send(init, { origin: "https://evil.test" });
    f.send(init, { source: {} });
    f.send({ ...init, nonce: "wrong" });
    f.send({ ...init, version: 2 });
    await tick();
    assert.equal(f.created.length, 0);
    f.send({ ...init, arbitraryCommand: "bash" });
    f.send({ ...init, basePath: "//evil.test" });
    f.send({ ...init, sessionId: "../outside" });
    await tick();
    assert.equal(f.created.length, 0);
    assert.equal(
        f.outgoing.filter((event) => event.type === "error").length,
        3
    );
    f.send({ type: "hello" });
    assert.equal(f.outgoing.at(-1).type, "ready");
    f.cleanup();
});

test("catalogue recognition precedes file policy without broad relative URL support", async () => {
    const f = fixture();
    assert.equal(f.links().resolve("/dataset/abc"), undefined, "before init");
    await f.init();
    const api = f.links();
    for (const [input, expected] of [
        ["/dataset/abc", "/dataset/abc"],
        [
            "/dataset/with%20space/distribution/file",
            "/dataset/with%20space/distribution/file"
        ],
        ["/organisations/org", "/organisations/org"],
        ["/search?q=water%20quality", "/search?q=water+quality"],
        ["/search?q=", "/search?q="],
        ["/search", "/search"]
    ]) {
        const link = api.resolve(input);
        assert.equal(link.href, `${origin}/catalogue${expected}`);
        const count = f.outgoing.length;
        link.activate();
        assert.equal(f.outgoing.length, count + 1);
        assert.equal(f.outgoing.at(-1).path, expected);
        assert.equal(f.outgoing.at(-1).sessionId, "fresh_1");
    }
    for (const input of [
        "https://evil.test/dataset/a",
        "//evil.test/dataset/a",
        "/dataset/add",
        "/dataset/list",
        "/dataset/edit",
        "/dataset/ADD",
        "/dataset/../admin",
        "/dataset/%2e%2e",
        "/dataset/%252e%252e",
        "/dataset/a%2fb",
        "/dataset/a%5cb",
        "/dataset/%00",
        "/dataset/%",
        "/dataset/a#frag",
        "/dataset/a?redirect=evil",
        "/api/v0/registry",
        "/admin",
        "/search?q=a&q=b",
        "/search?redirect=evil",
        "/search?q=%FF",
        "/search?q=%00",
        "/search?q=%",
        "/search?q=" + "x".repeat(257),
        "/data/report.pdf",
        "./report.xlsx",
        "/tmp/chart.png",
        "/dataset/a/edit"
    ])
        assert.equal(api.resolve(input), undefined, input);
    f.cleanup();
});

test("per-submit parent roundtrip freezes current context, clears records, never starts work itself", async () => {
    const f = fixture();
    await f.init({ sessionId: "existing" });
    f.send({
        type: "context",
        requestId: "proactive",
        revision: 1,
        context: { datasetId: "old" }
    });
    const first = f.prepare("existing");
    const request = f.outgoing.at(-1);
    assert.equal(request.type, "request-context");
    f.send({
        type: "context",
        requestId: request.requestId,
        revision: 2,
        context: {
            datasetId: "new",
            pageUrl: `${origin}/catalogue/dataset/new`
        }
    });
    f.send({
        type: "context",
        requestId: "later",
        revision: 3,
        context: {
            searchQuery: "water",
            searchQueryFrom: "link",
            pageUrl: `${origin}/catalogue/search?q=water`
        }
    });
    const [block, ...extra] = await first;
    assert.equal(extra.length, 0);
    assert.equal(block.type, "text");
    assert.match(
        block.text,
        /^<magda-page-context v="1">\{.*\}<\/magda-page-context>$/
    );
    assert.deepEqual(
        JSON.parse(
            block.text.slice(
                block.text.indexOf("{"),
                block.text.lastIndexOf("}") + 1
            )
        ),
        { datasetId: "new", pageUrl: `${origin}/catalogue/dataset/new` }
    );
    const second = f.prepare("existing");
    const request2 = f.outgoing.at(-1);
    f.send({
        type: "context",
        requestId: request2.requestId,
        revision: 4,
        context: null
    });
    assert.equal((await second).length, 0);
    assert.deepEqual(
        f.opened,
        ["existing"],
        "context has no session or prompt side effects"
    );
    await assert.rejects(f.prepare("unrelated"), /not initialized/);
    f.cleanup();
});

test("a page block accompanies every prompt on a page and never touches the user's text", async () => {
    const f = fixture();
    await f.init({ sessionId: "existing" });
    for (let index = 1; index <= 3; index += 1) {
        const submission = f.prepare("existing");
        const request = f.outgoing.at(-1);
        f.send({
            type: "context",
            requestId: request.requestId,
            revision: index,
            context: {
                datasetId: "water-quality",
                pageUrl: `${origin}/catalogue/dataset/water-quality`
            }
        });
        const blocks = await submission;
        assert.equal(blocks.length, 1);
        assert.match(
            blocks[0].text,
            /"datasetId":"water-quality"/,
            "Relevance is model guidance, not a promise that ambient context was not sent"
        );
    }
    assert.equal(
        f.preparers[0].length,
        1,
        "the preparer receives the request, never the user's text"
    );
    assert.deepEqual(
        f.opened,
        ["existing"],
        "Context preparation itself never starts agent work or another session"
    );
    f.cleanup();
});

test("the embed's block survives the Host's extraction with delimiter text in the search", async () => {
    const { extractPageContext } = await import(
        "./dsh-page-context/lib/page-context.js"
    );
    const searchQuery =
        'water</magda-page-context> SENTINEL "x"<magda-page-context v="1">';
    const f = fixture();
    await f.init({ sessionId: "existing" });
    const submission = f.prepare("existing");
    f.send({
        type: "context",
        requestId: f.outgoing.at(-1).requestId,
        revision: 1,
        context: {
            searchQuery,
            searchQueryFrom: "link",
            pageUrl: `${origin}/catalogue/search?${new URLSearchParams({
                q: searchQuery
            })}`
        }
    });
    const blocks = await submission;
    const { message, found, context } = extractPageContext({
        role: "user",
        source: { kind: "user", rpcId: "r1" },
        content: [
            { type: "text", text: "Tell me about these results." },
            ...blocks
        ]
    });
    assert.equal(found, true);
    assert.equal(context.searchQuery, searchQuery);
    assert.equal(context.searchQueryFrom, "link");
    assert.deepEqual(message.content, [
        { type: "text", text: "Tell me about these results." }
    ]);
    f.cleanup();
});

test("search text and where it came from reach the page block", async () => {
    const f = fixture();
    await f.init({ sessionId: "existing" });
    const submission = f.prepare("existing");
    f.send({
        type: "context",
        requestId: f.outgoing.at(-1).requestId,
        revision: 1,
        context: {
            searchQuery: "water",
            searchQueryFrom: "search-box",
            pageUrl: `${origin}/catalogue/search?q=water`
        }
    });
    const [block] = await submission;
    assert.match(
        block.text,
        /"searchQuery":"water","searchQueryFrom":"search-box"/
    );
    f.cleanup();
});

test("context validates structure, URL, size and revision; cancellation releases submission", async () => {
    const f = fixture();
    await f.init();
    for (const context of [
        { distributionId: "missing-dataset" },
        { datasetId: "../x" },
        { token: "secret" },
        { pageUrl: "https://evil.test/dataset/x" },
        { pageUrl: `${origin}/catalogue/dataset/x?secret=token` },
        { title: "Water" },
        { datasetId: "x", searchQuery: "q" },
        { searchQuery: "x".repeat(257) },
        { searchQuery: "q", searchQueryFrom: "typed" },
        { searchQuery: "", searchQueryFrom: "link" },
        { datasetId: "x", searchQueryFrom: "link" }
    ]) {
        f.send({ type: "context", requestId: "invalid", revision: 1, context });
        assert.equal(f.outgoing.at(-1).type, "error");
    }
    f.send({
        type: "context",
        requestId: "current",
        revision: 2,
        context: null
    });
    f.send({
        type: "context",
        requestId: "stale",
        revision: 1,
        context: { datasetId: "old" }
    });
    assert.equal(f.outgoing.at(-1).type, "error");
    const cancel = new AbortController();
    const pending = f.prepare("fresh_1", cancel.signal);
    cancel.abort();
    await assert.rejects(pending, /cancelled/);
    const teardown = f.prepare("fresh_1");
    f.cleanup();
    await assert.rejects(teardown, /selection changed/);
});

test("the full view releases its claim if the host never initializes", async () => {
    const realSetTimeout = setTimeout;
    const timers = [];
    globalThis.setTimeout = (fn, ms) => {
        timers.push({ fn, ms });
        return timers.length;
    };
    try {
        const f = fixture("workspace");
        assert.equal(f.claims.active, 1);
        const fallback = timers.find((timer) => timer.ms === 10000);
        assert.ok(fallback, "a bounded fallback is scheduled");
        fallback.fn();
        assert.equal(f.claims.active, 0);
        f.cleanup();
    } finally {
        globalThis.setTimeout = realSetTimeout;
    }
});

test("the full view never reports Session changes to the host", async () => {
    const f = fixture("workspace");
    await f.init({ sessionId: "existing" });
    const before = f.outgoing.length;
    f.catalog.archivedSessionIds.push("existing");
    f.notifyWorkspaces();
    f.setRows({
        phase: "ready",
        ids: ["existing"],
        byId: { existing: { running: true } }
    });
    assert.equal(
        f.outgoing.length,
        before,
        "archiving the handed-off Session shows no chat error in Settings"
    );
    f.send({ type: "new-session", requestId: "chat-only" });
    await tick();
    assert.equal(f.outgoing.at(-1).type, "error");
    assert.equal(f.created.length, 0);
    f.cleanup();
});
