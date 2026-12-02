// Deterministic contract tests for #3995: MAGDA's catalogue-first DSH prompt
// section. Model behaviour is qualified separately on a real Workspace.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const here = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const read = (relative) => readFile(here(relative), "utf8");

const dockerfile = await read("Dockerfile");
const entrypoint = await read("entrypoint.sh");
const cordisPatch = await read("magda.cordis.patch.yml");
const packageJson = JSON.parse(await read("package.json"));

// --- Image wiring -----------------------------------------------------------
assert.match(
    dockerfile,
    /COPY component\/dsh-catalogue-guidance\/ \\\n\s+\/usr\/local\/lib\/node_modules\/@deepseek-ai\/dsh\/node_modules\/@magda\/dsh-catalogue-guidance\//
);
assert.match(
    entrypoint,
    /for managed_plugin in (?:\S+ )*dsh-catalogue-guidance(?: \S+)*; do/,
    "The plugin must be linked into the Web profile"
);
assert.ok(
    packageJson.config.docker.include
        .split(" ")
        .includes("dsh-catalogue-guidance"),
    "Docker context must include dsh-catalogue-guidance"
);
assert.match(
    cordisPatch,
    /- insert:\n(?:\s+.*\n)*?\s+- id: magda-catalogue-guidance\n\s+name: "@magda\/dsh-catalogue-guidance"/,
    "The guidance must be an inserted, separately named plugin row"
);

// --- Plugin contract --------------------------------------------------------
const plugin = await import(here("dsh-catalogue-guidance/lib/index.js"));
const manifest = JSON.parse(await read("dsh-catalogue-guidance/package.json"));
assert.equal(manifest.name, "@magda/dsh-catalogue-guidance");
assert.equal(manifest.dsh, undefined, "The guidance plugin is host-only");
assert.deepEqual(plugin.inject, ["systemPrompt"]);
const sections = [];
const effects = [];
plugin.apply({
    effect(callback, label) {
        effects.push(label);
        return callback();
    },
    systemPrompt: {
        section(section) {
            sections.push(section);
            return () => undefined;
        }
    }
});
assert.equal(effects.length, 1);
assert.equal(sections.length, 1);
const [section] = sections;
assert.equal(section.name, "magda:catalogue-first");
// The same placement bounds as the workflow-capture section (see
// test-workflow-capture.mjs), and a slot of its own.
assert.ok(section.order > 9000 && section.order < 9900);
const capture = await import(
    here("dsh-workflow-capture-guidance/lib/index.js")
);
assert.notEqual(section.name, capture.SECTION_NAME);
assert.notEqual(section.order, capture.SECTION_ORDER);
assert.equal(
    section.complete,
    undefined,
    "The guidance must never replace the prompt"
);
assert.equal(section.interpolate, false);
assert.equal(
    typeof section.text,
    "string",
    "Static text keeps the prompt cacheable"
);
assert.ok(section.text.length < 2000, "The prompt addition must stay small");
for (const required of [
    /already signed in as the user/,
    /`magda-mgd` skill/,
    /`mgd search datasets "<terms>"`/,
    /not in the working tree/,
    /before asking for an upload, a path or a URL, or looking on the web/,
    /several .*match.*ask the user which one/,
    /nothing suitable.*say so/,
    /already in the working tree or attached.*use it directly/,
    /confirm before .*(?:chang|publish)/
])
    assert.match(section.text, required);
assert.doesNotMatch(
    section.text,
    /DSH|https?:\/\/|[0-9a-f]{8}-[0-9a-f]{4}-/i,
    "The text must not name DSH or hard-code instances or identifiers"
);

console.log("test-catalogue-guidance: ok");
