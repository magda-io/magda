#!/usr/bin/env node
// Builds the Qwen local-model agent preset patch from the pinned DSH's own
// `standard` preset (#3998), at image build time:
//
//   build-preset-patch.mjs <dsh node_modules directory> <output file>
//
// The patch overrides `preset-standard` with DSH's shipped declaration
// unchanged except for one row: the compaction engine, `compaction-basic`,
// becomes dsh-qwen38-local-qol's backend, configured as the plugin's own
// `qwen38` preset configures it. Every other tool, prompt and policy of the
// preset is DSH's, so a DSH upgrade carries over by rebuilding the image.
// The build fails if the shipped declaration no longer has the expected shape.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

export const STOCK_ENGINE = "@deepseek-ai/dsh-compaction-basic";
export const QWEN_ENGINE = "dsh-qwen38-local-qol/backend";

// A `!!js` scalar as DSH's entry-list YAML dialect parses it.
export const jsExpr = (source) => ({ __jsExpr: source });

// The plugin's qwen38 preset configures its backend with maxTokens 24576 (the
// summary's minimum output cap; Helm's qwenLocal.summaryMaxTokens) and
// headroomTokens 0 (the backend sets the guard below the context window).
export const QWEN_ENGINE_CONFIG = {
    maxTokens: jsExpr(
        "JSON.parse(process.env.MAGDA_LLM_MODEL_CONFIG).qwenLocal.summaryMaxTokens"
    ),
    headroomTokens: 0
};

// What to do when the pinned DSH's preset no longer has the expected shape:
// usually after a DSH update.
export const SHAPE_FIX =
    "DSH's standard preset (@deepseek-ai/dsh-web-app/presets/standard.patch.yml) has changed shape. " +
    "Update magda-agent-runtime/qwen-local/build-preset-patch.mjs (and its test in test-runtime.mjs) to the new shape, " +
    "still replacing only the compaction-basic engine; see docs/docs/architecture/agent-workspace.md, " +
    '"Qwen models served locally".';

function shapeError(problem) {
    return new Error(`build-preset-patch: ${problem}. ${SHAPE_FIX}`);
}

function only(items, predicate, what) {
    const found = items.filter(predicate);
    if (found.length !== 1) {
        throw shapeError(`expected exactly one ${what}, found ${found.length}`);
    }
    return found[0];
}

/**
 * Turn the parsed entries of DSH's `presets/standard.patch.yml` into the
 * override patch entries. Pure: the input is not modified.
 */
export function buildQwenPreset(entries) {
    if (!Array.isArray(entries)) {
        throw shapeError("the stock preset patch is not a list");
    }
    const insert = only(
        entries,
        (entry) =>
            Array.isArray(entry?.insert) &&
            entry.insert.some((row) => row?.id === "preset-standard"),
        "insert of preset-standard"
    );
    const row = structuredClone(
        only(
            insert.insert,
            (r) => r?.id === "preset-standard",
            "preset-standard row"
        )
    );
    if (row.config?.id !== "standard" || !Array.isArray(row.config.plugins)) {
        throw shapeError("preset-standard is not the standard preset");
    }
    const group = only(
        row.config.plugins,
        (plugin) => plugin?.id === "compaction",
        "compaction group"
    );
    if (group.group !== true || !Array.isArray(group.config)) {
        throw shapeError("the compaction row is not a group");
    }
    const engine = only(
        group.config,
        (plugin) => plugin?.id === "compaction-basic",
        "compaction-basic row"
    );
    if (engine.name !== STOCK_ENGINE || engine.config !== undefined) {
        throw shapeError(
            `compaction-basic is no longer the unconfigured ${STOCK_ENGINE}`
        );
    }
    engine.name = QWEN_ENGINE;
    engine.config = structuredClone(QWEN_ENGINE_CONFIG);
    return [{ id: row.id, name: row.name, config: row.config }];
}

function main([nodeModules, output]) {
    if (!nodeModules || !output) {
        console.error(
            "usage: build-preset-patch.mjs <dsh node_modules directory> <output file>"
        );
        process.exit(64);
    }
    const require = createRequire(path.join(path.resolve(nodeModules), "_.js"));
    const yaml = require("js-yaml");
    // DSH's entry-list dialect (dsh-app-boot): JSON schema plus `!!js`.
    const JsExpr = new yaml.Type("tag:yaml.org,2002:js", {
        kind: "scalar",
        resolve: (data) => typeof data === "string",
        construct: (data) => jsExpr(data),
        predicate: (data) =>
            data !== null && typeof data === "object" && "__jsExpr" in data,
        represent: (data) => data.__jsExpr
    });
    const schema = yaml.JSON_SCHEMA.extend(JsExpr);
    const source = path.join(
        nodeModules,
        "@deepseek-ai/dsh-web-app/presets/standard.patch.yml"
    );
    const entries = buildQwenPreset(
        yaml.load(fs.readFileSync(source, "utf8"), { schema })
    );
    const header = [
        "# Generated at image build time by build-preset-patch.mjs from DSH's",
        "# @deepseek-ai/dsh-web-app/presets/standard.patch.yml: the standard preset",
        `# with its compaction engine replaced by ${QWEN_ENGINE}.`,
        "# Loaded only for a model with qwenLocal set (see magda-agent-entrypoint).",
        ""
    ].join("\n");
    fs.writeFileSync(
        output,
        header + yaml.dump(entries, { schema, lineWidth: -1, noRefs: true })
    );
    // Round trip: the output must parse back to the same entries.
    const parsed = yaml.load(fs.readFileSync(output, "utf8"), { schema });
    if (JSON.stringify(parsed) !== JSON.stringify(entries)) {
        throw new Error(
            "build-preset-patch: the written patch does not round-trip"
        );
    }
    console.log(`build-preset-patch: wrote ${output}`);
}

if (
    process.argv[1] &&
    fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
    main(process.argv.slice(2));
}
