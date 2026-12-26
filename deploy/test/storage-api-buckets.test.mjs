import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    cpSync,
    mkdtempSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";

// Render the actual storage-api chart and shared helpers without downloading
// its minio dependency: the deployment only needs minio's `minio.fullname`.
const deployRoot = fileURLToPath(new URL("../", import.meta.url));
const fixture = mkdtempSync(path.join(tmpdir(), "magda-storage-api-helm-"));
const chart = path.join(fixture, "charts/storage-api");
mkdirSync(path.join(fixture, "charts"));
cpSync(path.join(deployRoot, "helm/internal-charts/storage-api"), chart, {
    recursive: true
});
cpSync(
    path.join(deployRoot, "helm/magda-common"),
    path.join(fixture, "charts/magda-common"),
    { recursive: true }
);
const chartYaml = path.join(chart, "Chart.yaml");
writeFileSync(
    chartYaml,
    readFileSync(chartYaml, "utf8").replace(/^dependencies:[\s\S]*$/m, "")
);
rmSync(path.join(chart, "Chart.lock"), { force: true });
// A built checkout has the packaged minio subchart here: leave it out too.
rmSync(path.join(chart, "charts"), { recursive: true, force: true });
writeFileSync(
    path.join(chart, "templates/_minio-stub.tpl"),
    '{{- define "minio.fullname" -}}"magda-minio"{{- end -}}\n'
);
writeFileSync(
    path.join(fixture, "Chart.yaml"),
    "apiVersion: v2\nname: storage-api-buckets-test\nversion: 1.0.0\n"
);
after(() => {
    assert.equal(path.dirname(fixture), tmpdir());
    assert.ok(path.basename(fixture).startsWith("magda-storage-api-helm-"));
    rmSync(fixture, { recursive: true });
});

/** `helm template` of the storage-api deployment. */
function render(globalValues, storageApi = {}) {
    const valuesPath = path.join(fixture, "test-values.json");
    writeFileSync(
        valuesPath,
        JSON.stringify({
            global: {
                image: { repository: "example", tag: "test" },
                rollingUpdate: { maxUnavailable: 0 },
                ...globalValues
            },
            "storage-api": storageApi
        })
    );
    const result = spawnSync(
        "helm",
        [
            "template",
            "test",
            fixture,
            "--values",
            valuesPath,
            "--show-only",
            "charts/storage-api/templates/deployment.yaml"
        ],
        { encoding: "utf8" }
    );
    assert.ifError(result.error);
    return result;
}

/** The storage-api container's command, as the list Kubernetes receives. */
function storageApiCommand(globalValues, storageApi = {}) {
    const result = render(globalValues, storageApi);
    assert.equal(result.status, 0, result.stderr);
    const command = result.stdout.match(/command: (\[[\s\S]*?\])\n/)?.[1];
    assert.ok(command, result.stdout);
    // The template writes the list in JSON style, with trailing commas.
    return JSON.parse(command.replace(/,(\s*\])/, "$1"));
}

/** The values following `flag` in `command`, up to the next flag. */
function argValues(command, flag) {
    const start = command.indexOf(flag);
    if (start < 0) return undefined;
    const rest = command.slice(start + 1);
    const end = rest.findIndex((arg) => arg.startsWith("--"));
    return end < 0 ? rest : rest.slice(0, end);
}

test("passes global.defaultDatasetBucket as --defaultDatasetBucket", () => {
    const command = storageApiCommand({
        defaultDatasetBucket: "site-datasets"
    });
    assert.deepEqual(argValues(command, "--defaultDatasetBucket"), [
        "site-datasets"
    ]);
    // with no `defaultBuckets`, the dataset bucket is the one created
    assert.deepEqual(argValues(command, "--defaultBuckets"), [
        "site-datasets"
    ]);
});

test("passes every entry of defaultBuckets", () => {
    const command = storageApiCommand(
        { defaultDatasetBucket: "site-datasets" },
        { defaultBuckets: ["site-datasets", "site-extra"] }
    );
    assert.deepEqual(argValues(command, "--defaultBuckets"), [
        "site-datasets",
        "site-extra"
    ]);
    assert.deepEqual(argValues(command, "--defaultDatasetBucket"), [
        "site-datasets"
    ]);
});

test("leaves the storage API's default when global.defaultDatasetBucket is blank", () => {
    const command = storageApiCommand(
        { defaultDatasetBucket: "" },
        { autoCreateBuckets: false }
    );
    assert.equal(argValues(command, "--defaultDatasetBucket"), undefined);
});

/** Asserts the render fails, naming the settings that fix it. */
function assertBlankBucketFailure(result) {
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /blank bucket name/);
    assert.match(result.stderr, /global\.defaultDatasetBucket/);
    assert.match(result.stderr, /storage-api\.autoCreateBuckets/);
}

test("fails when it would create a bucket from a blank global.defaultDatasetBucket", () => {
    assertBlankBucketFailure(render({ defaultDatasetBucket: "" }));
    assertBlankBucketFailure(render({ defaultDatasetBucket: "  " }));
});

test("fails when defaultBuckets has a blank entry", () => {
    assertBlankBucketFailure(
        render(
            { defaultDatasetBucket: "site-datasets" },
            { defaultBuckets: ["site-datasets", ""] }
        )
    );
});

test("allows a blank bucket name when it creates no buckets", () => {
    const command = storageApiCommand(
        { defaultDatasetBucket: "" },
        { autoCreateBuckets: false }
    );
    assert.deepEqual(argValues(command, "--autoCreateBuckets"), ["false"]);
});
