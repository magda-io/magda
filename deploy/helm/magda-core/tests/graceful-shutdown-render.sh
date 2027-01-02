#!/usr/bin/env bash
# Graceful shutdown (#4075): the HTTP service Deployments get a preStop sleep and
# a terminationGracePeriodSeconds that covers it, configurable through
# `global.gracefulShutdown` and each chart's own `gracefulShutdown`.
set -euo pipefail
chart="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# every service with the hook, incl. the opt-in ones
all=(--set global.agentWorkspace.enabled=true --set global.llmServices.enabled=true
    --set tags.correspondence-api=true --set tags.search-api-node=true
    --set tags.semantic-search-api=true --set registry-api.deployments.readOnly.enable=true
    --set global.enableMultiTenants=true)

render() {
    local name=$1
    shift
    helm template qualification "$chart" --namespace qualification "${all[@]}" "$@" >"$tmp/$name.yaml"
}

render default
render disabled --set global.gracefulShutdown.enabled=false
render custom --set global.gracefulShutdown.preStopSleepSeconds=5 \
    --set global.gracefulShutdown.terminationGracePeriodSeconds=45
render chart-override --set authorization-api.gracefulShutdown.preStopSleepSeconds=20 \
    --set authorization-api.gracefulShutdown.terminationGracePeriodSeconds=60 \
    --set gateway.gracefulShutdown.enabled=false \
    --set storage-api.gracefulShutdown.preStopSleepSeconds=15
render chart-enable --set global.gracefulShutdown.enabled=false \
    --set gateway.gracefulShutdown.enabled=true

expect_failure() {
    local message=$1
    shift
    if helm template qualification "$chart" --namespace qualification "$@" >/dev/null 2>"$tmp/fail.err"; then
        echo "expected $* to fail" >&2
        exit 1
    fi
    if ! grep -qF "$message" "$tmp/fail.err"; then
        echo "expected the error for $* to contain: $message" >&2
        cat "$tmp/fail.err" >&2
        exit 1
    fi
}
expect_failure "terminationGracePeriodSeconds (10) must be greater than gracefulShutdown.preStopSleepSeconds (10)" \
    --set global.gracefulShutdown.terminationGracePeriodSeconds=10
expect_failure "terminationGracePeriodSeconds (30) must be greater than gracefulShutdown.preStopSleepSeconds (40)" \
    --set gateway.gracefulShutdown.preStopSleepSeconds=40
expect_failure "gracefulShutdown.preStopSleepSeconds must be at least 1 (got 0)" \
    --set global.gracefulShutdown.preStopSleepSeconds=0

node - "$tmp" <<'NODE'
const assert = require("assert/strict");
const fs = require("fs");
const path = require("path");
const dir = process.argv[2];
// Built-in Node only: the Helm CI image need not have npm dependencies.
function deployment(name, objName) {
    const doc = fs
        .readFileSync(path.join(dir, `${name}.yaml`), "utf8")
        .split(/^---$/m)
        .find((d) => /^kind: Deployment$/m.test(d) && new RegExp(`^  name: "?${objName}"?$`, "m").test(d));
    assert.ok(doc, `${name}: Deployment ${objName} not found`);
    return doc;
}
function gracePeriod(doc) {
    const m = doc.match(/^      terminationGracePeriodSeconds: (\d+)$/m);
    return m ? Number(m[1]) : undefined;
}
// container name -> preStop sleep seconds (undefined: no preStop hook)
function preStopSleeps(doc) {
    const lines = doc.split("\n");
    const start = lines.indexOf("      containers:");
    assert.ok(start >= 0, "containers not found");
    const section = [];
    for (const line of lines.slice(start + 1)) {
        if (/^ {0,6}[A-Za-z]/.test(line)) break; // the next Pod spec field, e.g. volumes
        section.push(line);
    }
    const item = section[0].match(/^(\s*- )/)[1];
    const result = {};
    let current;
    for (const line of section) {
        if (line.startsWith(item)) {
            current = [];
            result[line.match(/name: "?([^"\s]+)/)[1]] = current;
        }
        current.push(line);
    }
    for (const [name, c] of Object.entries(result)) {
        const text = c.join("\n");
        const m = text.match(/\n\s+lifecycle:\n\s+preStop:\n\s+exec:\n\s+command:\n\s+- sleep\n\s+- "(\d+)"\n/);
        assert.equal(/preStop/.test(text), Boolean(m), `${name}: unexpected preStop format`);
        result[name] = m ? Number(m[1]) : undefined;
    }
    return result;
}
// Deployment -> its containers
const services = {
    gateway: ["gateway"],
    "authorization-api": ["authorization-api", "opa"],
    "registry-api-full": ["registry-api-full"],
    "registry-api-read-only": ["registry-api-read-only"],
    "search-api": ["search-api"],
    "search-api-node": ["search-api-node"],
    "storage-api": ["storage-api"],
    "content-api": ["content-api"],
    "llm-services": ["llm-services"],
    "agent-manager": ["agent-manager"],
    "admin-api": ["admin-api"],
    "correspondence-api": ["correspondence-api"],
    "tenant-api": ["tenant-api"],
    web: ["web"],
    "semantic-search-api": ["semantic-search-api"]
};
function check(name, deploymentName, sleep, grace) {
    const doc = deployment(name, deploymentName);
    const expected = Object.fromEntries(services[deploymentName].map((c) => [c, sleep]));
    assert.deepEqual(preStopSleeps(doc), expected, `${name}: ${deploymentName} preStop`);
    assert.equal(gracePeriod(doc), grace, `${name}: ${deploymentName} terminationGracePeriodSeconds`);
}

for (const d of Object.keys(services)) {
    // default: 10s sleep, 30s grace period
    check("default", d, 10, 30);
    // disabled: nothing rendered, Kubernetes defaults apply
    check("disabled", d, undefined, undefined);
    // custom global values reach every chart
    check("custom", d, 5, 45);
}
// the init container that loads OPA policies has no hook
assert.ok(!/policy-files-loader[\s\S]*preStop/.test(deployment("default", "authorization-api")));
// Deployments that aren't HTTP request paths are left alone
assert.equal(gracePeriod(deployment("default", "indexer")), undefined);

// a chart's own values win over the global ones, key by key
check("chart-override", "authorization-api", 20, 60);
check("chart-override", "gateway", undefined, undefined);
check("chart-override", "storage-api", 15, 30);
check("chart-override", "search-api", 10, 30);
check("chart-enable", "gateway", 10, 30);
check("chart-enable", "search-api", undefined, undefined);
console.log("graceful shutdown render checks passed");
NODE
