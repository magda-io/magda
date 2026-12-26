#!/usr/bin/env bash
# Region tiles (#4092): the bundled tile service, its gateway routes, the
# search API's tile URL template, the CSP and the opt-out validation.
set -euo pipefail
chart="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

render() {
    local name=$1
    shift
    helm template qualification "$chart" --namespace qualification "$@" >"$tmp/$name.yaml"
}

render default
render subpath --set global.externalUrl=https://example.com/magda/
render disabled-template --set global.regionTiles.enabled=false \
    --set-string 'search-api.appConfig.regionTileUrlTemplate=https://my-tiles.example.com/{layer}/{z}/{x}/{y}.pbf'
render disabled-mapping --set global.regionTiles.enabled=false \
    --set 'search-api.appConfig.regionMapping.regionWmsMap.STE.layerName=STE_2021' \
    --set-string 'search-api.appConfig.regionMapping.regionWmsMap.STE.server=https://my-tiles.example.com/STE_2021/{z}/{x}/{y}'
render enabled-mapping \
    --set 'search-api.appConfig.regionMapping.regionWmsMap.STE.layerName=STE_2021' \
    --set-string 'search-api.appConfig.regionMapping.regionWmsMap.STE.server=https://my-tiles.example.com/STE_2021/{z}/{x}/{y}'
render enabled-template \
    --set-string 'search-api.appConfig.regionTileUrlTemplate=https://my-tiles.example.com/{layer}/{z}/{x}/{y}'
render headless --set tags.all=false --set tags.gateway=true --set tags.search-api=true \
    --set global.regionTiles.enabled=false
render broad-route --set 'gateway.additionalRoutes.region-tiles.to=http://my-tiles:8080' \
    --set 'gateway.additionalRoutes.region-tiles.auth=false'
render source-override --set 'gateway.additionalRoutes.region-tiles/SA2_2021.to=http://my-tiles:8080/SA2'
render custom-routes --set 'gateway.routes.search.to=http://search-api/v0' \
    --set 'gateway.routes.search.auth=true'
# what a preview deployment sets for the images built from this repo
render global-image --set global.image.tag=my-branch \
    --set global.image.repository=registry.example.com/magda
render image-override --set global.image.tag=my-branch \
    --set region-tiles.image.tag=custom
render custom-sources --set 'gateway.regionTiles.sources={STE_2021,MY_REGIONS}'

# Opting out with a web client and search API needs an alternative.
if helm template qualification "$chart" --namespace qualification \
    --set global.regionTiles.enabled=false >"$tmp/fail.yaml" 2>"$tmp/fail.err"; then
    echo "expected global.regionTiles.enabled=false without an alternative to fail" >&2
    exit 1
fi
grep -q "regionTileUrlTemplate" "$tmp/fail.err"

node - "$tmp" <<'NODE'
const assert = require("assert/strict");
const fs = require("fs");
const path = require("path");
const dir = process.argv[2];
// Built-in Node only: the Helm CI image need not have npm dependencies.
function docs(name) {
    return fs
        .readFileSync(path.join(dir, `${name}.yaml`), "utf8")
        .split(/^---$/m)
        .filter((d) => d.trim());
}
function find(name, kind, objName) {
    return docs(name).find(
        (d) =>
            new RegExp(`^kind: ${kind}$`, "m").test(d) &&
            new RegExp(`^  name: "?${objName}"?$`, "m").test(d)
    );
}
// a JSON value stored as a quoted string in a ConfigMap
function cmJson(doc, key) {
    const m = doc.match(new RegExp(`^  ${key.replace(".", "\\.")}: (".*")$`, "m"));
    assert.ok(m, `${key} not found`);
    return JSON.parse(JSON.parse(m[1]));
}
const routes = (name) => cmJson(find(name, "ConfigMap", "gateway-config"), "routes.json");
// HOCON: the app config JSON with an `include "application"` line
function searchConf(name) {
    const doc = find(name, "ConfigMap", "search-api-app-conf");
    const m = doc.match(/^  deploy-application\.conf: (".*")$/m);
    assert.ok(m, "deploy-application.conf not found");
    return JSON.parse(JSON.parse(m[1]).replace(/^\s*include "application"$/m, ""));
}
const sources = ["STE_2021", "SA1_2021", "SA2_2021", "SA3_2021", "SA4_2021", "LGA_2023", "CED_2021", "POA_2021"];
const tileRoutes = (r) => Object.keys(r).filter((k) => k.startsWith("region-tiles")).sort();

// default: service deployed, one read-only route per source, local template, no old host
assert.ok(find("default", "Deployment", "qualification-region-tiles"), "region-tiles Deployment");
assert.ok(find("default", "Service", "region-tiles"), "region-tiles Service");
let r = routes("default");
assert.deepEqual(tileRoutes(r), sources.map((s) => `region-tiles/${s}`).sort());
for (const s of sources) {
    assert.deepEqual(r[`region-tiles/${s}`], {
        to: `http://region-tiles:3000/${s}/`,
        methods: ["get"],
        auth: false,
        statusCheck: false
    });
}
assert.ok(r.search && r.registry, "default routes kept");
assert.equal(searchConf("default").regionTileUrlTemplate, "/api/v0/region-tiles/{layer}/{z}/{x}/{y}");
for (const name of ["default", "subpath", "disabled-template", "headless"]) {
    assert.ok(!docs(name).join("\n").includes("tiles.magda.io"), `${name}: no tiles.magda.io`);
}
const gw = find("default", "ConfigMap", "gateway-config");
const helmet = cmJson(gw, "helmet.json");
assert.deepEqual(helmet.contentSecurityPolicy.directives.connectSrc, ["'self'"]);
assert.ok(helmet.contentSecurityPolicy.directives.imgSrc.includes("https://tile.openstreetmap.org"));

// sub-path deployment
assert.equal(searchConf("subpath").regionTileUrlTemplate, "/magda/api/v0/region-tiles/{layer}/{z}/{x}/{y}");

// opted out with an alternative: no service, no routes, explicit config kept
for (const name of ["disabled-template", "disabled-mapping", "headless"]) {
    assert.ok(!find(name, "Deployment", "qualification-region-tiles"), `${name}: no Deployment`);
    if (find(name, "ConfigMap", "gateway-config")) assert.deepEqual(tileRoutes(routes(name)), [], `${name}: no routes`);
}
assert.equal(
    searchConf("disabled-template").regionTileUrlTemplate,
    "https://my-tiles.example.com/{layer}/{z}/{x}/{y}.pbf"
);
assert.equal(searchConf("disabled-mapping").regionTileUrlTemplate, undefined);
assert.equal(searchConf("headless").regionTileUrlTemplate, undefined);

// an explicit mapping or template wins over the default template
assert.equal(searchConf("enabled-mapping").regionTileUrlTemplate, undefined);
assert.equal(
    searchConf("enabled-mapping").regionMapping.regionWmsMap.STE.server,
    "https://my-tiles.example.com/STE_2021/{z}/{x}/{y}"
);
assert.equal(searchConf("enabled-template").regionTileUrlTemplate, "https://my-tiles.example.com/{layer}/{z}/{x}/{y}");

// an operator's broad route replaces the per-source routes
r = routes("broad-route");
assert.deepEqual(tileRoutes(r), ["region-tiles"]);
assert.equal(r["region-tiles"].to, "http://my-tiles:8080");

// an operator's per-source route is kept, the others are added
r = routes("source-override");
assert.deepEqual(tileRoutes(r), sources.map((s) => `region-tiles/${s}`).sort());
assert.equal(r["region-tiles/SA2_2021"].to, "http://my-tiles:8080/SA2");
assert.equal(r["region-tiles/STE_2021"].to, "http://region-tiles:3000/STE_2021/");

// a complete custom route list gets the tile routes too, and nothing else
r = routes("custom-routes");
assert.deepEqual(Object.keys(r).filter((k) => !k.startsWith("region-tiles")), ["search"]);
assert.equal(tileRoutes(r).length, sources.length);

// custom source list
assert.deepEqual(tileRoutes(routes("custom-sources")), ["region-tiles/MY_REGIONS", "region-tiles/STE_2021"]);

// the service has its own releases: `global.image` (e.g. a branch tag) doesn't apply, its own `image` does
const image = (name, deployment) =>
    find(name, "Deployment", deployment).match(/^\s+image: "?([^"\s]+)"?$/m)[1];
const tilesImage = image("default", "qualification-region-tiles");
assert.match(tilesImage, /^ghcr\.io\/magda-io\/magda-region-tiles:\d+\.\d+\.\d+/);
assert.equal(image("global-image", "gateway"), "registry.example.com/magda/magda-gateway:my-branch");
assert.equal(image("global-image", "qualification-region-tiles"), tilesImage);
assert.equal(image("image-override", "qualification-region-tiles"), "ghcr.io/magda-io/magda-region-tiles:custom");
console.log("region tiles render checks passed");
NODE
