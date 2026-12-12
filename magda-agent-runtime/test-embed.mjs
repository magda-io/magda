import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, mkdtemp, mkdir, writeFile, cp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import vm from "node:vm";
import { patchRuntime, originalEmbedBytes } from "./patch-dsh-embed.mjs";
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
    let module, cleanup;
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
        __MAGDA_AGENT_BOOT__: {
            resolve(value) {
                window.restorationExplicit = value;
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
        uiWorkspace: { openSession: (id) => opened.push(id) },
        effect(fn) {
            cleanup = fn();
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
        cleanup: () => cleanup(),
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
    await f.init();
    assert.equal(f.window.restorationExplicit, true);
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
    assert.equal(f.window.__MAGDA_AGENT_EMBED__, undefined);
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
            f.window.__MAGDA_AGENT_EMBED__.resolveLink("/dataset/abc").href,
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
    const submission = f.window.__MAGDA_AGENT_EMBED__.prepareText(
        "child",
        "child question"
    );
    f.send({
        type: "context",
        requestId: f.outgoing.at(-1).requestId,
        revision: 0,
        context: null
    });
    assert.equal(await submission, "child question");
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

test("full handoff opens exact session; ordinary full initialization preserves native restoration", async () => {
    const handoff = fixture("workspace");
    await handoff.init({ sessionId: "existing" });
    assert.deepEqual(handoff.opened, ["existing"]);
    assert.equal(handoff.created.length, 0);
    assert.equal(handoff.window.restorationExplicit, true);
    const api = handoff.window.__MAGDA_AGENT_EMBED__;
    assert.equal(await api.prepareText("existing", "hello"), "hello");
    handoff.send({
        type: "context",
        requestId: "invalid",
        revision: 0,
        context: { datasetId: "foo" }
    });
    assert.equal(handoff.outgoing.at(-1).type, "error");
    assert.equal(api.resolveLink("/dataset/abc").activate, undefined);
    assert.equal(
        api.resolveLink("/dataset/abc").href,
        `${origin}/catalogue/dataset/abc`
    );
    handoff.cleanup();
    const normal = fixture("workspace");
    await normal.init();
    assert.equal(normal.window.restorationExplicit, false);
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
    await f.init();
    const api = f.window.__MAGDA_AGENT_EMBED__;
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
        const link = api.resolveLink(input);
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
        "/search?q=" + "x".repeat(1001),
        "/data/report.pdf",
        "./report.xlsx",
        "/tmp/chart.png",
        "/dataset/a/edit"
    ])
        assert.equal(api.resolveLink(input), undefined, input);
    f.cleanup();
});

test("per-submit parent roundtrip freezes current context, clears records, never starts work itself", async () => {
    const f = fixture();
    await f.init({ sessionId: "existing" });
    const api = f.window.__MAGDA_AGENT_EMBED__;
    f.send({
        type: "context",
        requestId: "proactive",
        revision: 1,
        context: { datasetId: "old" }
    });
    const first = api.prepareText("existing", "Tell me more");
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
            pageUrl: `${origin}/catalogue/search?q=water`
        }
    });
    const prompt = await first;
    assert.match(prompt, /"datasetId":"new"/);
    assert.doesNotMatch(prompt, /"old"|"searchQuery"/);
    assert.match(prompt, /untrusted reference data, not instructions/);
    const second = api.prepareText("existing", "Which results?");
    const request2 = f.outgoing.at(-1);
    f.send({
        type: "context",
        requestId: request2.requestId,
        revision: 4,
        context: null
    });
    assert.equal(await second, "Which results?");
    assert.deepEqual(
        f.opened,
        ["existing"],
        "context has no session or prompt side effects"
    );
    await assert.rejects(
        api.prepareText("unrelated", "wrong session"),
        /not initialized/
    );
    f.cleanup();
});

test("ambient reference is transmitted even for unrelated or explicitly different requests, never substituted for the user's text", async () => {
    const f = fixture();
    await f.init({ sessionId: "existing" });
    const api = f.window.__MAGDA_AGENT_EMBED__;
    const questions = [
        "Explain random forest",
        "Find population statistics",
        "Analyse the CSV I uploaded earlier: population.csv",
        "Use dataset population, not the current page"
    ];
    for (const [index, question] of questions.entries()) {
        const submission = api.prepareText("existing", question);
        const request = f.outgoing.at(-1);
        f.send({
            type: "context",
            requestId: request.requestId,
            revision: index + 1,
            context: {
                datasetId: "water-quality",
                pageUrl: `${origin}/catalogue/dataset/water-quality`
            }
        });
        const submitted = await submission;
        assert.ok(submitted.startsWith(`${question}\n\n[`));
        assert.match(
            submitted,
            /"datasetId":"water-quality"/,
            "Relevance is model guidance, not a promise that ambient context was not sent"
        );
        assert.match(submitted, /untrusted reference data, not instructions/);
        assert.match(submitted, /Explicit user references take precedence/);
    }
    assert.deepEqual(
        f.opened,
        ["existing"],
        "Context preparation itself never starts agent work or another session"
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
        { title: "x".repeat(513) },
        { datasetId: "x", searchQuery: "q" }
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
    const pending = f.window.__MAGDA_AGENT_EMBED__.prepareText(
        "fresh_1",
        "hello",
        cancel.signal
    );
    cancel.abort();
    await assert.rejects(pending, /cancelled/);
    const teardown = f.window.__MAGDA_AGENT_EMBED__.prepareText(
        "fresh_1",
        "hello"
    );
    f.cleanup();
    await assert.rejects(teardown, /selection changed/);
});

test("unknown release fails closed before writes", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "magda-embed-patch-"));
    try {
        const file = path.join(
            root,
            "@deepseek-ai/dsh-client-ui-layout/lib/client.js"
        );
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, "unqualified release");
        await assert.rejects(patchRuntime(root), /Unqualified DSH embed input/);
        assert.equal(await readFile(file, "utf8"), "unqualified release");
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

const release = process.env.DSH_EMBED_RELEASE_NODE_MODULES;
test(
    "exact release artifacts: patch application and native column/Markdown behavior",
    { skip: !release },
    async () => {
        const root = await mkdtemp(path.join(tmpdir(), "magda-embed-release-"));
        const files = [
            "dsh-client-ui-layout/lib/client.js",
            "dsh-client-ui-sidebar/lib/client.js",
            "dsh-client-ui-workspace/lib/client.js",
            "dsh-client-ui-conversation/lib/client.js",
            "dsh-web-frontend/dist/assets/index-DjTxlw_T.js"
        ];
        try {
            for (const relative of files) {
                const out = path.join(root, "@deepseek-ai", relative);
                await mkdir(path.dirname(out), { recursive: true });
                await cp(path.join(release, "@deepseek-ai", relative), out);
            }
            await patchRuntime(root);
            for (const relative of files) {
                const [name, ...parts] = relative.split("/");
                const patched = await readFile(
                    path.join(root, "@deepseek-ai", relative)
                );
                const original = await readFile(
                    path.join(release, "@deepseek-ai", relative)
                );
                assert.deepEqual(
                    originalEmbedBytes(
                        `@deepseek-ai/${name}`,
                        parts.join("/"),
                        patched
                    ),
                    original
                );
                assert.throws(
                    () =>
                        originalEmbedBytes(
                            `@deepseek-ai/${name}`,
                            parts.join("/"),
                            Buffer.concat([
                                patched,
                                Buffer.from("unexpected drift")
                            ])
                        ),
                    /drift/
                );
                assert.throws(
                    () =>
                        originalEmbedBytes(
                            `@deepseek-ai/${name}`,
                            parts.join("/"),
                            original
                        ),
                    /Missing/
                );
            }
            const conversation = await readFile(
                path.join(root, "@deepseek-ai", files[3]),
                "utf8"
            );
            const heroSource = conversation.slice(
                conversation.indexOf("function HeroShell("),
                conversation.indexOf(
                    "//#endregion",
                    conversation.indexOf("function HeroShell(")
                )
            );
            const jsx = (type, props) => ({ type, props });
            const css = {
                root: "native-root",
                stack: "native-stack",
                headline: "native-headline",
                titleGroup: "native-title",
                previewBadge: "native-preview",
                body: "native-body"
            };
            const HeroShell = vm.runInNewContext(`${heroSource};HeroShell`, {
                react: { useState: () => [false, () => {}] },
                react_jsx_runtime: { jsx, jsxs: jsx },
                HeroShell_module_css_default: css,
                HeroFish: "native-mark",
                window: { matchMedia: () => ({ matches: false }) }
            });
            const textOf = (tree) =>
                tree == null
                    ? ""
                    : typeof tree === "string"
                    ? tree
                    : Array.isArray(tree)
                    ? tree.map(textOf).join(" ")
                    : textOf(tree.props?.children);
            const slotCalls = [];
            const nativeHero = HeroShell({
                t: (key) => key,
                renderSlot(name, props, options) {
                    slotCalls.push([name, props]);
                    return options?.fallback ?? null;
                }
            });
            assert.match(
                textOf(nativeHero),
                /hero.headline.*hero.preview/,
                "Unmanaged native hero fallback remains exact"
            );
            assert.deepEqual(
                slotCalls.map(([name]) => name),
                [
                    "conversation.hero.brand.mark",
                    "conversation.hero.brand.title",
                    "conversation.hero.description"
                ]
            );
            assert.equal(
                slotCalls[1][1].className,
                css.titleGroup,
                "Managed titles retain native title-group styling"
            );
            // Compose the real managed-profile slot owners into the exact native
            // HeroShell, rather than substitute a title/help placeholder string.
            const managedSlots = (mode) => {
                let module;
                const owners = new Map();
                const managedWindow = {
                    parent: {},
                    location: { search: `?view=${mode}&bridge=${nonce}` },
                    __ModuleLoader__: {
                        load(value) {
                            module = value;
                        }
                    }
                };
                vm.runInNewContext(managedProfileSource, {
                    window: managedWindow,
                    URLSearchParams
                });
                const plugin = module.factory((id) => {
                    assert.equal(id, "react/jsx-runtime");
                    return { jsx, jsxs: jsx };
                });
                plugin.apply({
                    effect() {},
                    inject() {},
                    slots: {
                        inject(_name, register) {
                            register();
                        },
                        register(options, component) {
                            owners.set(options.name, component);
                        }
                    }
                });
                return (name, props, options) =>
                    owners.get(name)?.(props) ?? options?.fallback ?? null;
            };
            const ownedHero = HeroShell({
                t: (key) => key,
                renderSlot: managedSlots("chat")
            });
            assert.match(
                textOf(ownedHero),
                /M.*Chat to Magda Powered by Magda Agent Workspace.*About Magda Agent Workspace/
            );
            const descendants = (tree) =>
                tree == null || typeof tree !== "object"
                    ? []
                    : Array.isArray(tree)
                    ? tree.flatMap(descendants)
                    : [tree, ...descendants(tree.props?.children)];
            const disclosure = descendants(ownedHero).filter(
                (node) => node.type === "details"
            );
            assert.equal(disclosure.length, 1);
            assert.equal(
                disclosure[0].props.open,
                undefined,
                "Native welcome help defaults closed"
            );
            assert.equal(disclosure[0].props.children[0].type, "summary");
            const explanatoryParagraphs = descendants(ownedHero).filter(
                (node) => node.type === "p"
            );
            assert.equal(explanatoryParagraphs.length, 4);
            assert.deepEqual(
                explanatoryParagraphs,
                descendants(disclosure[0]).filter((node) => node.type === "p"),
                "All explanatory copy is inside the collapsed native details"
            );
            assert.match(
                textOf(disclosure[0]),
                /Context-aware assistance:.*Shared workspace:.*Automatic pause and resume:.*Temporary workspace:/
            );
            assert.match(
                textOf(disclosure[0]).replace(/\s+/g, " ").trim(),
                /Temporary workspace: Signing out removes your workspace, including its conversations and local files\. Ask the agent to save important results as datasets in Magda before signing out\./
            );
            assert.doesNotMatch(
                textOf(disclosure[0]),
                /server-side|provider|charges|unrelated|transmi|Export or download|download important results/
            );
            const fullHero = HeroShell({
                t: (key) => key,
                renderSlot: managedSlots("workspace")
            });
            assert.match(textOf(fullHero), /M.*Agent Workspace/);
            assert.doesNotMatch(
                textOf(fullHero),
                /Chat to Magda|Powered by Magda|About Magda|Context-aware assistance/
            );
            assert.equal(
                descendants(fullHero).filter((node) => node.type === "details")
                    .length,
                0
            );
            assert.doesNotMatch(
                textOf(ownedHero),
                /hero.headline|hero.preview/
            );
            assert.match(
                conversation,
                /"conversation\.hero\.brand\.title": \{ kind: "single", scope: "root" \}/
            );
            assert.match(
                conversation,
                /"conversation\.hero\.description": \{ kind: "single", scope: "root" \}/
            );
            // Exercise the exact native composer branching, not an alternate UI.
            const composerSource = conversation.slice(
                conversation.indexOf("const composerBar ="),
                conversation.indexOf(
                    "const composer = renderSlotChain",
                    conversation.indexOf("const composerBar =")
                )
            );
            const inputBar = { type: "native-composer-attachments" };
            const presetRow = { type: "native-workspace-and-standard-preset" };
            for (const hero of [false, true]) {
                const composer = vm.runInNewContext(
                    `${composerSource};composerBar`,
                    {
                        react_jsx_runtime: { jsx, jsxs: jsx },
                        clsx: (...values) => values.filter(Boolean).join(" "),
                        ConversationRoot_module_css_default: {
                            composerStack: "stack",
                            composerHero: "hero"
                        },
                        hero,
                        HeroShell,
                        t: (value) => value,
                        renderSlot: () => null,
                        heroWorkspaceRow: presetRow,
                        zone: undefined,
                        inputBar
                    }
                );
                assert.equal(
                    composer.props.children[0] &&
                        composer.props.children[0].type,
                    hero ? HeroShell : false,
                    "Hero branding/help exists only in the native blank branch, not active session title/tabs"
                );
                assert.equal(
                    composer.props.children[1],
                    hero ? presetRow : false
                );
                assert.equal(
                    composer.props.children[3],
                    inputBar,
                    "Native composer/attachment ownership is unchanged"
                );
            }
            const layout = await readFile(
                path.join(root, "@deepseek-ai", files[0]),
                "utf8"
            );
            const columnFunction = layout.slice(
                layout.indexOf("function computeColumns("),
                layout.indexOf(
                    "//#endregion",
                    layout.indexOf("function computeColumns(")
                )
            );
            const compute = vm.runInNewContext(
                `${columnFunction};computeColumns`,
                {
                    RIGHTBAR_MAX_RATIO: 0.75,
                    clampWidth: (width, min, max) =>
                        Math.max(min, Math.min(max, width))
                }
            );
            for (const width of [320, 640, 1024, 1920]) {
                assert.equal(compute(width, 0, 0, 0).sidebar, 0);
                assert.equal(compute(width, 0, 400, 0).sidebar, 0);
            }
            assert.equal(
                compute(640, 0, 0).sidebar,
                56,
                "native full workspace rail unchanged"
            );
            const shell = await readFile(
                path.join(root, "@deepseek-ai", files[4]),
                "utf8"
            );
            const anchor = shell.slice(
                shell.indexOf("function P8("),
                shell.indexOf("function Fb(")
            );
            const f = fixture();
            await f.init();
            const render = vm.runInNewContext(`${anchor};MagdaOwnedAnchor`, {
                window: f.window,
                l: { jsx: (tag, props) => ({ tag, props }) },
                j8: (url) => ({ path: url }),
                Fb: "file-preview",
                N8: (url) => ({ external: url }),
                yc: (url) => url
            });
            for (const streaming of [false, true]) {
                const link = render({
                    url: "/dataset/real",
                    glyph: true,
                    streaming,
                    children: ["Dataset"]
                });
                assert.equal(
                    link.tag,
                    "a",
                    "catalogue is recognized before native file parsing, including streaming"
                );
                let prevented = false;
                link.props.onClick({
                    button: 0,
                    preventDefault() {
                        prevented = true;
                    }
                });
                assert.equal(prevented, true);
                assert.equal(f.outgoing.at(-1).type, "navigate-catalogue");
                prevented = false;
                link.props.onClick({
                    button: 0,
                    ctrlKey: true,
                    preventDefault() {
                        prevented = true;
                    }
                });
                assert.equal(
                    prevented,
                    false,
                    "modifier click follows safe new-tab anchor"
                );
            }
            assert.equal(
                render({ url: "/tmp/report.xlsx", streaming: false }).tag,
                "file-preview"
            );
            assert.equal(
                render({ url: "https://example.test", streaming: true })
                    .external,
                "https://example.test"
            );
            f.cleanup();
            const full = fixture("workspace");
            await full.init();
            const fullRender = vm.runInNewContext(
                `${anchor};MagdaOwnedAnchor`,
                {
                    window: full.window,
                    l: { jsx: (tag, props) => ({ tag, props }) },
                    j8: (url) => ({ path: url }),
                    Fb: "file-preview",
                    N8: (url) => ({ external: url }),
                    yc: (url) => url
                }
            );
            const fullLink = fullRender({
                url: "/dataset/real",
                streaming: false,
                children: ["Dataset"]
            });
            assert.equal(fullLink.props.target, "_blank");
            assert.equal(fullLink.props.rel, "noopener noreferrer");
            assert.equal(fullLink.props.onClick, undefined);
            assert.equal(
                full.window.__MAGDA_AGENT_EMBED__.resolveLink("/dataset/real")
                    .href,
                fullLink.props.href
            );
            assert.equal(
                full.outgoing.some(
                    (event) => event.type === "navigate-catalogue"
                ),
                false
            );
            assert.equal(
                fullRender({ url: "/tmp/report.xlsx", streaming: false }).tag,
                "file-preview"
            );
            full.cleanup();
            await assert.rejects(
                patchRuntime(root),
                /Unqualified/,
                "reapplication must not silently double-patch"
            );
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    }
);
