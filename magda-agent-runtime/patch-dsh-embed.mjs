import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Release 1.0.5 / a32caf75031439f3a4804abbc321686ab602449f only.
// These optional browser seams do not alter session storage or server APIs.
const lite =
    '(new URLSearchParams(window.location.search).get("view") === "chat")';
const patches = [
    [
        "dsh-client-ui-layout/lib/client.js",
        "dd16dc40a3e7135c412055cdf0420ee723e0070a14e09409d5e41e14cbe5d2ef",
        [
            [
                "const sidebarCollapsed = narrow ? !layoutInfo.narrowExpanded : layoutInfo.sidebar === 0;",
                `const magdaLite = ${lite};\n\t\t\tconst sidebarCollapsed = magdaLite || (narrow ? !layoutInfo.narrowExpanded : layoutInfo.sidebar === 0);`
            ],
            [
                'const collapsedWidth = darwin || document.documentElement.hasAttribute("data-windows-titlebar") ? 0 : 56;',
                'const collapsedWidth = magdaLite || darwin || document.documentElement.hasAttribute("data-windows-titlebar") ? 0 : 56;'
            ],
            [
                '() => renderSlot("sidebar", {',
                '() => magdaLite ? null : renderSlot("sidebar", {'
            ],
            [
                "const leadingMounted = darwin && sidebarCollapsed;",
                "const leadingMounted = !magdaLite && darwin && sidebarCollapsed;"
            ],
            [
                "toggleSidebar() {\n\t\t\t\tthis.panels.toggleSidebar();",
                `toggleSidebar() {\n\t\t\t\tif (${lite}) return;\n\t\t\t\tthis.panels.toggleSidebar();`
            ]
        ]
    ],
    [
        "dsh-client-ui-sidebar/lib/client.js",
        "467df06cde0cca1b9b98f6e82f06f17f2bcd4248af9c9ca0650444ce13a4249f",
        [
            [
                "function apply(ctx) {",
                `function apply(ctx) {\n\t\t\tif (${lite}) return;`
            ]
        ]
    ],
    [
        "dsh-client-ui-workspace/lib/client.js",
        "1b55f9739c5be601f15cfe57f2f29c65e7092fdbe40f1b71587b51e2b5ff62e9",
        [
            [
                'selection = (0, _deepseek_ai_dsh_client_store.createSnapshotStore)({}, { persist: { name: "dsh.sessions.current" } });',
                `selection = (0, _deepseek_ai_dsh_client_store.createSnapshotStore)({}, ${lite} ? undefined : { persist: { name: "dsh.sessions.current" } });`
            ],
            [
                "async restoreSelection(workspaces, sessions) {",
                "async restoreSelection(workspaces, sessions) {\n\t\t\t\tif (window.__MAGDA_AGENT_BOOT__ && (await window.__MAGDA_AGENT_BOOT__.selection || this.lifetime.signal.aborted)) return;"
            ],
            [
                "startSession(workspaceId, options) {",
                `startSession(workspaceId, options) {\n\t\t\t\tif (${lite}) return;`
            ]
        ]
    ],
    [
        "dsh-client-ui-conversation/lib/client.js",
        "3194a8f6b24bd85ebe9637187dd7d490eaa91fae4d1d8f052b6743298541b784",
        [
            [
                "async sendSession(session, text, attachmentIds, mode, signal) {",
                `async sendSession(session, text, attachmentIds, mode, signal) {\n\t\t\t\tif (${lite}) {\n\t\t\t\t\tif (!window.__MAGDA_AGENT_EMBED__) throw new Error("Magda chat bridge is not ready");\n\t\t\t\t\ttext = await window.__MAGDA_AGENT_EMBED__.prepareText(session.sessionId, text, signal);\n\t\t\t\t}`
            ],
            // Optional native HeroShell slots: the surrounding hero, preset and
            // composer remain native, and absent owners get the exact old tree.
            [
                '(0, react_jsx_runtime.jsxs)("span", {\n\t\t\t\t\t\t\tclassName: HeroShell_module_css_default.titleGroup,\n\t\t\t\t\t\t\tchildren: [(0, react_jsx_runtime.jsx)("span", { children: t("hero.headline") }), (0, react_jsx_runtime.jsx)("span", {\n\t\t\t\t\t\t\t\tclassName: HeroShell_module_css_default.previewBadge,\n\t\t\t\t\t\t\t\tchildren: t("hero.preview")\n\t\t\t\t\t\t\t})]\n\t\t\t\t\t\t})',
                'renderSlot("conversation.hero.brand.title", { className: HeroShell_module_css_default.titleGroup }, { fallback: (0, react_jsx_runtime.jsxs)("span", {\n\t\t\t\t\t\t\tclassName: HeroShell_module_css_default.titleGroup,\n\t\t\t\t\t\t\tchildren: [(0, react_jsx_runtime.jsx)("span", { children: t("hero.headline") }), (0, react_jsx_runtime.jsx)("span", {\n\t\t\t\t\t\t\t\tclassName: HeroShell_module_css_default.previewBadge,\n\t\t\t\t\t\t\t\tchildren: t("hero.preview")\n\t\t\t\t\t\t\t})]\n\t\t\t\t\t\t}) })'
            ],
            [
                '}), (0, react_jsx_runtime.jsx)("div", { className: HeroShell_module_css_default.body })]',
                '}), renderSlot("conversation.hero.description", {}), (0, react_jsx_runtime.jsx)("div", { className: HeroShell_module_css_default.body })]'
            ],
            [
                '"conversation.hero.workspace": {\n\t\t\t\t\t\tkind: "single",',
                '"conversation.hero.brand.title": { kind: "single", scope: "root" },\n\t\t\t\t\t"conversation.hero.description": { kind: "single", scope: "root" },\n\t\t\t\t\t"conversation.hero.workspace": {\n\t\t\t\t\t\tkind: "single",'
            ]
        ]
    ],
    [
        "dsh-web-frontend/dist/assets/index-DjTxlw_T.js",
        "1025347df55c126eaaf3b4f2afc22ab2c149620d29322bc41952ee28b355a839",
        [
            // A stable React component makes cached streaming blocks consult the current
            // per-document owner, before either file classification or sanitisation.
            [
                "function P8(e,n,o,s=!0,a=!1){const u=a?void 0:j8(e);return u!==void 0?l.jsx(Fb,{file:u,glyph:s,children:n},o):N8(yc(e),n,o,s)}",
                'function P8(e,n,o,s=!0,a=!1){return l.jsx(MagdaOwnedAnchor,{url:e,glyph:s,streaming:a,children:n},o)}function MagdaOwnedAnchor({url:e,glyph:n,streaming:o,children:s}){const a=window.__MAGDA_AGENT_EMBED__?.resolveLink(e);if(a)return l.jsx("a",{href:a.href,target:"_blank",rel:"noopener noreferrer",onClick:a.activate?u=>{if(u.button!==0||u.metaKey||u.ctrlKey||u.shiftKey||u.altKey)return;u.preventDefault();a.activate()}:void 0,children:s});const u=o?void 0:j8(e);return u!==void 0?l.jsx(Fb,{file:u,glyph:n,children:s}):N8(yc(e),s,void 0,n)}'
            ]
        ]
    ]
];
const boot = `(() => { const q = new URLSearchParams(window.location.search); if (window.parent !== window && /^[A-Za-z0-9_-]{16,128}$/.test(q.get("bridge") || "")) { let resolve; const selection = new Promise(done => { resolve = done; }); window.__MAGDA_AGENT_BOOT__ = { selection, resolve }; } })();\n`;

// Reverse only this exact, fingerprint-verified patch for the existing release
// artifact verifier. Any drift in either the patched or original bytes fails.
export function originalEmbedBytes(name, relative, bytes) {
    const entry = patches.find(
        ([file]) => `@deepseek-ai/${file}` === `${name}/${relative}`
    );
    if (!entry) return bytes;
    const [file, expected, changes] = entry;
    let source = bytes.toString("utf8");
    if (file.startsWith("dsh-client-ui-workspace/")) {
        if (!source.startsWith(boot))
            throw new Error(`Missing embed bootstrap: ${file}`);
        source = source.slice(boot.length);
    }
    for (const [before, after] of [...changes].reverse()) {
        if (source.split(after).length !== 2)
            throw new Error(`Missing or repeated embed patch: ${file}`);
        source = source.replace(after, before);
    }
    if (createHash("sha256").update(source).digest("hex") !== expected)
        throw new Error(`Embed artifact drift: ${file}`);
    return Buffer.from(source);
}

export async function patchRuntime(root) {
    const pending = [];
    for (const [relative, expected, changes] of patches) {
        const file = path.join(root, "@deepseek-ai", relative);
        const source = await readFile(file, "utf8");
        const digest = createHash("sha256").update(source).digest("hex");
        if (digest !== expected)
            throw new Error(
                `Unqualified DSH embed input: ${relative}: ${digest}`
            );
        let output = source;
        for (const [before, after] of changes) {
            if (output.split(before).length !== 2)
                throw new Error(
                    `DSH embed patch expected one match: ${relative}: ${before}`
                );
            output = output.replace(before, after);
        }
        if (relative.startsWith("dsh-client-ui-workspace/"))
            output = boot + output;
        pending.push([file, output]);
    }
    // All release fingerprints and replacement counts must pass before any write.
    for (const [file, output] of pending) await writeFile(file, output);
    return pending.map(([file]) => file);
}
if (
    process.argv[1] &&
    path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
    if (!process.argv[2])
        throw new Error(
            "Usage: node patch-dsh-embed.mjs <runtime node_modules>"
        );
    for (const file of await patchRuntime(path.resolve(process.argv[2])))
        console.log(`Patched ${file}`);
}
