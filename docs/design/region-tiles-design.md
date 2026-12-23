# Self-hosted region boundary tiles

## Status

**Proposed — design for review. The format is decided from benchmarks on the real tile set: Martin with PMTiles archives (section 3.3). Not released yet.**

This proposal targets the MAGDA `next` branch. It defines a new independently released module, `magda-io/magda-region-tiles`, and the integration changes required in MAGDA core. The implementation is Martin serving immutable local PMTiles archives. The format and the resource defaults were chosen by benchmarking NGINX, Martin + MBTiles and Martin + PMTiles with the existing tile collection.

## 1. Motivation and scope

MAGDA's dataset search region filter displays Mapbox Vector Tiles (MVT) hosted in the publicly accessible GCS bucket at `https://tiles.magda.io`. Continuing to operate this shared bucket entails storage and request/egress costs for the project, and introduces a central runtime dependency for every MAGDA deployment. The bucket may be retired.

Make a standard MAGDA installation self-contained for **region boundary overlays**, with no obligation to run an object-store service or obtain the tiles over the public internet after deploying the module. Provide a separate repository/image/chart so deployers can install the service independently (including with compatible older MAGDA releases), and preserve the ability to supply external or custom tiles.

### Goals

- Preserve the eight existing Australian boundary layers, MVT feature properties (IDs, types and names), geometries and zoom coverage. Initially change hosting only, not boundary versions or spatial search behaviour.
- Make local region tiles the default in `magda-core` while allowing opt-out and explicit external mappings.
- Share the same public, read-only geographical tiles across tenants without requiring OPA, a database server, cloud credentials, a PVC, tile-generation jobs or an internet connection at runtime for bundled tiles.
- Minimise operational, CPU, memory and node/image storage costs; reuse maintained open-source serving software rather than build a new application API.
- Ship reproducible, versioned images and an OCI Helm chart via the existing MAGDA release conventions.

> **Update, 24 December 2026: the electoral layer changes.** `ELB_2021` is replaced by `CED_2021`, the ABS version of the same 2021 divisions, on the map and in the region index. The AEC's licence limits what the people who receive the data may do with it, while the ABS data is CC BY 4.0 like the other layers. Division names and region IDs stay the same, and boundaries differ slightly. The region index version goes from 27 to 28, so this layer is an exception to the hosting-only goal and to the non-goals below. The other seven layers are unchanged. Where this document says `ELB_2021` / `Elect_div`, the implementation uses `CED_2021` / `CED_NAME_2021`.

### Non-goals

- Replacing the region index, changing the search query engine, re-indexing datasets/regions or updating boundary vintages.
- Serving raster basemaps, making all map features air-gapped, dynamically generating tiles or adding PostGIS, write APIs, user-specific tiles or general-purpose tile management.
- Replacing TerriaJS preview-map region definitions/tiles or distributing `magda-regions` indexer NDJSON through the tile server in this change.
- Automatically supporting legacy pre-v4.1 layers or every third-party deployment that consumes the public hostname.

## 2. Current MAGDA implementation

![Current tile and region-index architecture](./_resources/region-tiles-current.svg)

The tile server is already decoupled from the frontend. The search API serves region metadata including a URL template; it does not request MVT tiles itself.

| Component | Current behaviour / relevant source |
| --- | --- |
| Search API mapping | [`regionMapping.json`](../../magda-search-api/src/main/resources/regionMapping.json) defines `regionWmsMap`, layer names, URLs, region code/name properties, aliases, bounding boxes and zoom metadata. |
| Search API endpoint | [`SearchApi.scala`](../../magda-search-api/src/main/scala/au/csiro/data61/magda/api/SearchApi.scala) returns the built-in resource, or the complete `regionMapping` app configuration if present, from `GET /v0/region-types` (gateway: `/api/v0/search/region-types`). |
| Web client | [`regionMappingActions.ts`](../../magda-web-client/src/actions/regionMappingActions.ts) retrieves the mapping. [`regionMappingReducer.ts`](../../magda-web-client/src/reducers/regionMappingReducer.ts) stores `regionWmsMap`. |
| Region panel | [`RegionMap.js`](../../magda-web-client/src/Components/Dataset/Search/Facets/RegionMap.js) creates `L.TileLayer.MVTSource({ url: regionData.server, ... })`, sets the map maximum zoom to 12, and uses `regionProp` to identify/highlight features. [`FacetRegion.js`](../../magda-web-client/src/Components/Dataset/Search/Facets/FacetRegion.js) extracts the feature's configured ID and name when clicked. |
| MVT transport | The web client uses [`TerriaJS/Leaflet.MapboxVectorTile`](https://github.com/TerriaJS/Leaflet.MapboxVectorTile/blob/master/src/MVTSource.js), which fetches a URL with XYZ placeholders and decodes a successful binary XHR response. It does not require a `.pbf` extension. |
| Region indexing | [`common.conf`](../../magda-scala-common/src/main/resources/common.conf), [`RegionLoader.scala`](../../magda-scala-common/src/main/scala/au/csiro/data61/magda/spatial/RegionLoader.scala) and [`magda-regions`](https://github.com/magda-io/magda-regions) define independent NDJSON region sources used by the indexer to populate OpenSearch. |
| Gateway CSP | [`magda-core/values.yaml`](../../deploy/helm/magda-core/values.yaml) allows `https://tiles.magda.io` in `helmet.contentSecurityPolicy.directives.connectSrc`; development/preview configs and gateway fixtures also reference this origin. |
| Migration | [v4.1.0 migration notes](../docs/migration/4.1.0.md) document the region index v27 upgrade to 2021/2023 boundaries and a full older mapping override. |

Example: `https://tiles.magda.io/SA2_2021/12/3766/2459.pbf`.

The default mapping contains these eight layers. Keep the **region type key**, **source/layer ID** and **feature property names and types** unchanged for this migration; do not assume all names and IDs are numeric or use the same field. All eight map sources are MVT, with native zoom range 0–12 (`serverMaxZoom` metadata is 28; the current UI caps zoom at 12).

| Region key | Source ID / MVT layer | Region ID property | Name property |
| --- | --- | --- | --- |
| STE | `STE_2021` | `STATE_CODE_2021` | `STATE_NAME_2021` |
| SA1 | `SA1_2021` | `SA1_CODE_2021` | `SA1_CODE_2021` |
| SA2 | `SA2_2021` | `SA2_CODE_2021` | `SA2_NAME_2021` |
| SA3 | `SA3_2021` | `SA3_CODE_2021` | `SA3_NAME_2021` |
| SA4 | `SA4_2021` | `SA4_CODE_2021` | `SA4_NAME_2021` |
| LGA | `LGA_2023` | `LGA_CODE_2023` | `LGA_NAME_2023` |
| ELB | `ELB_2021` | `Elect_div` | `Elect_div` |
| POA | `POA_2021` | `POA_CODE_2021` | `POA_CODE_2021` |

The indexer downloads a different set of files (e.g. `SA2_2021.ndjson`) from [`magda-regions` v2.0.0](https://github.com/magda-io/magda-regions/releases/tag/v2.0.0) according to `indexer.appConfig.regionSources`. Some index sources differ from the map overlay (notably the simplified STE source uses `STE_CODE11`/`STE_NAME11`, whereas the overlay uses 2021 fields). These are existing contracts, not reasons to replace or regenerate index sources. No change to `regionsIndexVersion`, region source configuration, OpenSearch mapping, indexer or spatial filter/query behaviour is needed for a hosting-only change.

Other map dependencies are distinct: `web-server.regionFacetBaseMap` configures the region panel's raster basemap (OpenStreetMap by default); the [preview/full map CSP documentation](../docs/preview-map-content-security-policy.md) describes Terria's own boundary services and region-mapped CSVs. Leave these untouched. This proposal removes the public MAGDA tile bucket dependency only, not all external map dependencies.

## 3. Options and resource assessment

### 3.1. Existing data characteristics

Measured on the maintainer's copy of the static tiles (all eight layers):

| Quantity | Value |
| --- | ---: |
| Tiles | 1,123,298 |
| Directories | 7,945 |
| Tile bytes | 849,216,501 (~849 MB / 810 MiB) |
| Allocated disk space on the source filesystem | 4.82 GB (5.7× the tile bytes) |
| Mean / largest tile | 756 bytes / 3.3 MB (SA1, zoom 4) |
| Distinct tiles | 222,421 (20%) |

The tiles are uncompressed MVT, none are empty, and all layers cover zoom 0–12. The size on disk is a small-file problem, not 4.82 GB of MVT payload: the mean tile is far smaller than a disk block. 80% of the tiles repeat another tile of their layer (mostly the inside of a large region), so an archive that stores identical tiles once saves space on top of packing. A million small files also mean many directory/inode lookups, archive entries and image extract/delete operations, and Kubernetes monitors both available space and inodes for node pressure ([Kubernetes documentation](https://kubernetes.io/docs/concepts/scheduling-eviction/node-pressure-eviction/)).

### 3.2. Candidate solutions

| Criterion | A: NGINX + existing PBF files | B: Martin + MBTiles | C: Martin + PMTiles | D: PostGIS/on-demand |
| --- | --- | --- | --- | --- |
| Runtime storage | Directory of individual files | Read-only local SQLite archives | Read-only compact tile archives | Spatial database |
| Compatible with current Leaflet client | Yes, identical URL shape | Yes, configurable URL | Yes, same interface as MBTiles | Yes, if compatible MVT |
| HTTP request path | File lookup and read | Indexed SQLite lookup / cache | Archive directory lookup / cache | Spatial query and tile encoding |
| Idle/per-request CPU | Very low; likely lowest without compression | Low; somewhat more lookup overhead on misses | Low; similar trade-off | Higher |
| Application memory | Low | Cache, SQLite connections/page caches and service overhead | Cache/directory buffers and service overhead | Higher |
| Kernel metadata overhead | High for accessed small files | Much lower | Much lower | Database-dependent |
| Disk allocation / inode use | Many files and block slack | Few files; packed payload, index/page overhead | Few files; packed payload and directory metadata | Database-dependent |
| Container image unpack/delete | Many filesystem operations | Few archive files | Few archive files | More infrastructure |
| Registry transfer size | Depends on tar/compression; logical size is not the image size | Depends on archive and layer compression | Depends on archive and layer compression | Depends on DB load/image strategy |
| Data conversion | None | One-time import or direct generation | One-time conversion/import | Import and database setup |
| Exact legacy `.pbf` path | Yes | Native endpoint lacks suffix | Native endpoint lacks suffix | Configurable |
| Runtime dependencies | NGINX only | Martin (embedded SQLite; no DB server) | Martin | Server + spatial DB |
| Maintenance | Very low | Low | Low | Higher |

**Recommendation:** choose an archive-backed service (Martin with PMTiles, see section 3.3). NGINX is the baseline and a credible fallback, especially for a smaller tile set or a deployment with plenty of storage/inodes and a strict requirement for the original URL shape. Dynamic PostGIS tiling adds unnecessary operational complexity for immutable public boundaries and is excluded from the MVP.

NGINX can send files efficiently with `sendfile` and use a bounded `open_file_cache` ([NGINX core directives](https://nginx.org/en/docs/http/ngx_http_core_module.html)); it is likely to have the smallest application CPU/memory footprint. The larger issue is the storage and deployment cost of over a million filesystem entries on the nodes. Martin serves local archives without PostGIS ([tile sources](https://maplibre.org/martin/sources-tiles/), [MBTiles](https://maplibre.org/martin/sources-mbtiles/), [PMTiles](https://maplibre.org/martin/sources-pmtiles/)). MBTiles adds indexed SQL lookup and SQLite page caches; PMTiles uses a packed directory and is particularly appropriate for immutable data. Martin's docs describe MBTiles as somewhat faster and PMTiles as typically smaller, with little difference when cached; on this dataset PMTiles was both smaller and at least as fast (section 3.3). Serving PMTiles directly from NGINX using HTTP ranges would require PMTiles-aware clients; current MAGDA Leaflet clients expect individual XYZ tile responses.

If the runtime uses normal extracted image layers, the static files must be created/deleted individually on each node even if the compressed registry blob is smaller. Immutable layers are generally shared by pods on the same node, so estimate data storage per distinct node with the image cached, not per replica. On three nodes the unpacked data alone is ~14.6 GB as static files versus ~1 GB as PMTiles. Node image storage is not the same as a pod's writable ephemeral-storage allocation. Allow room for rolling-upgrade image overlap and monitor `imagefs` disk/inodes.

Martin currently documents a 512 MB default total cache budget, divided among tile, PMTiles directory, font and sprite caches ([configuration](https://maplibre.org/martin/config-file/)). This is a capacity, not an immediate RSS allocation. For this use case the tile cache is off and only a small PMTiles directory cache is kept (section 3.3); account for the OS page cache, SQLite connections, runtime allocations and concurrency. NGINX can also cache file metadata, and per-file kernel cache entries may be significant as access becomes broad. Application RSS alone is therefore not the full cluster memory cost. Compare equivalent wire encoding (pre-compressed versus on-demand gzip) and account for the gateway's own overhead.

### 3.3. Benchmark results and decision

**Decision: Martin 2.1.0 + PMTiles**, no tile cache, an 8 MB PMTiles directory cache, 2 workers and one replica. Requests 25m CPU / 64Mi memory, memory limit 256Mi, no CPU limit.

The three prototypes ran on minikube (arm64, 5 CPUs, one node) with the real tile set and the same request mixes. The full results, the harness and its limits are in [`magda-region-tiles/bench`](https://github.com/magda-io/magda-region-tiles/blob/main/bench/RESULTS.md).

| | A: NGINX, static files | B: Martin + MBTiles | C: Martin + PMTiles |
| --- | ---: | ---: | ---: |
| Unpacked data on a node | 4.77–4.87 GB | 725 MB flat, 376 MB normalised | **324 MB** |
| Inodes | 1.13 million | 9 | **9** |
| Image size in the registry | 287–357 MB | 339–364 MB | 325 MB |
| Pull + extract on a clean node (local registry) | 67–109 s | 2.6–4.6 s | **2.7–3.3 s** |
| Image removal | 6–19 s | ~0.1 s | ~0.1 s |
| Direct, 50 clients: requests/s, p95 | 10,600–17,300, 8–14 ms | 19,300, 7.1 ms | 24,800, 5.6 ms |
| Cold tiles, 10 clients: requests/s, p95 | ~5,300, 4–5 ms | 18,600, 1.5 ms | 22,400, 1.3 ms |
| CPU per tile (direct) | 0.04–0.07 ms | ~0.1 ms | ~0.05 ms |
| Application memory under load | 15 MiB | 200–240 MiB | **30–50 MiB** |
| Through MAGDA's gateway, 10 clients: requests/s, p95 | 306, 91 ms | 326, 92 ms | 312, 94 ms |

(B without a tile cache and normalised, C with the directory cache only, except where stated.)

- **Node cost decides against static files.** They need 1.13 million inodes and 15 times the disk on every node, and over a minute more to pull or upgrade. NGINX's low application memory is partly offset by ~90 MiB of kernel memory for the files it opened.
- **Behind the gateway, the server makes no difference.** The gateway uses 0.5–0.8 ms of CPU per request, 4–6 times what Martin does, and its default 200m CPU limit throttles it at about 300 tile requests/s (about 25 region panel views per second). To serve more, raise the gateway's CPU or replicas.
- **PMTiles over MBTiles**: smaller, and about a seventh of the memory in Martin. MBTiles got close to the 256Mi limit.
- **Keep the PMTiles directory cache.** With `cache.size_mb: 0` alone, Martin also turns off the directory cache and uses 4–6 times the CPU per tile. A separate 8 MB directory cache avoids that; a 32 MB tile cache on top made no clear difference.
- **Parity**: every tile of every archive was read back and compared with the original. All 1,123,298 match byte for byte after gunzipping, with none missing or extra.

## 4. Proposed deployment architecture

![Proposed local tile service behind the MAGDA gateway](./_resources/region-tiles-proposed.svg)

- `magda-region-tiles` is an independently packaged HTTP service. The default image contains the server and all eight validated archives, mounted/read as immutable data. No cloud credential, external data URL, init-time download, separate database or PVC is necessary.
- A Kubernetes ClusterIP service, proposed name `region-tiles`, listens on port 3000. It is exposed by the existing gateway and ingress/TLS on the deployment's origin. Cluster-local DNS is not returned to a browser.
- MAGDA's search API continues to provide authoritative `regionWmsMap` metadata and the browser continues to request a tile directly based on the returned template. Spatial filtering continues to query OpenSearch independently.
- A single small replica is initially sufficient, subject to benchmarking; the service is stateless with respect to requests and can scale out using identical images.
- Only public read-only region sources should be exposed. No new authentication policy or user-specific response is needed for public tiles. Existing site-level access control remains applicable.

### 4.1. HTTP contract

Martin's [native endpoints](https://maplibre.org/martin/using/) include `GET /{sourceID}/{z}/{x}/{y}`, `GET /{sourceID}` (TileJSON), `GET /catalog` and `/health`. Keep stable source IDs explicitly mapped to the eight archives. Use XYZ/Web Mercator coordinates with native zoom 0–12. For example:

```http
GET /SA2_2021/12/3766/2459
```

Publicly via the gateway on a root deployment:

```text
https://magda.example.com/api/v0/region-tiles/SA2_2021/12/3766/2459
```

The URL lacks the previous `.pbf` suffix, but the client uses the URL template and binary response, not its extension. Test browser decoding through the gateway with correct MVT MIME type (e.g. `application/vnd.mapbox-vector-tile`), content encoding, response length and validators. Compressed data must not be delivered to a client as unlabelled compressed bytes or double-compressed in the proxy. If there is a concrete requirement for the old URL suffix, use an explicit compatibility rewrite/route rather than changing MVT payloads or creating a custom tile application. The NGINX fallback can retain `.pbf` exactly.

Missing tile requests within valid layers (e.g. ocean areas) must not cause server errors: Martin answers `204`, and the current Leaflet plugin draws nothing for it. Invalid coordinates/unknown sources should be rejected; prevent arbitrary file access. `GET` and `HEAD` only for browser-facing routes (confirm `HEAD` support in the chosen pinned server). Keep health and operational/admin endpoints cluster-internal; disable unused web UI, mutation/reload endpoints and any remote source discovery. If the chosen server exposes operational endpoints on the same listener, restrict gateway routing to known source prefixes (section 6.1). Public TileJSON may be exposed for an individual known source, provided URLs do not advertise cluster-internal hosts or broken prefixes; the MVP does not depend on TileJSON or catalogue discovery. Martin builds those URLs from the request's `Host`, which the gateway sets to the internal service, so the gateway doesn't expose TileJSON (section 6.1).

Caching: set explicit tile `Cache-Control` and `ETag`/`Last-Modified` as supported. For unversioned URLs choose a bounded TTL (e.g. one day initially) to avoid stale tiles after upgrade; use long-lived `immutable` caching only for URLs that include an immutable asset version. Don't cache transient failures indefinitely. Avoid caching user-dependent responses publicly; these boundary tiles are public and identical for all users/tenants. Confirm normal gateway compression, credential stripping, cache handling and no extra auth/policy overhead per request. Monitor requests, response latency/size, invalid requests, 5xx and readiness. Use reasonable request concurrency/rate bounds and bounded logs to avoid resource pressure. No directory listing or tile-data writes from HTTP requests.

## 5. Separate repository and packaging

Proposed repository: `magda-io/magda-region-tiles`. It owns packaging, serving, tests, deployment chart and the reproducible release pipeline. Do not commit the large archive files or 1.13 million static files to Git. Initially it can be primarily a build/configuration project rather than an application repository.

| Repository | Responsibility |
| --- | --- |
| [`boundary-tiles` (`magda` branch)](https://github.com/magda-io/boundary-tiles/tree/magda) | Offline generation of boundaries/MVT and mapping metadata (GDAL, Tippecanoe) |
| [`magda-regions`](https://github.com/magda-io/magda-regions) | Distribute NDJSON region source files for indexing |
| `magda-region-tiles` (new) | Package, verify and serve immutable region tiles, release image and Helm chart |
| [`magda`](https://github.com/magda-io/magda) | Default integration, gateway routing, client URL configuration and documentation |

Proposed layout (adapt scripts to the selected format):

```text
magda-region-tiles/
├── Dockerfile
├── config/
│   ├── martin.yaml
│   └── tilesets.json
├── scripts/
│   ├── import-existing-tiles.py
│   ├── generate-tiles.sh
│   └── validate-tiles.py
├── helm/magda-region-tiles/
│   ├── Chart.yaml
│   ├── values.yaml
│   └── templates/
│       ├── deployment.yaml
│       └── service.yaml
├── tests/fixtures/
├── tests/integration/
├── .github/workflows/
│   ├── ci.yml
│   ├── generate-tiles.yml
│   └── release.yml
├── README.md
├── DATA_LICENSES.md
└── LICENSE
```

![Offline tile import, reproducible generation, validation and release pipeline](./_resources/region-tiles-release.svg)

### 5.1. Initial migration: preserve existing vector tiles

1. Preserve the maintainer's copy and/or a complete export of the existing bucket before shutdown. Include all tile files, metadata/encoding where available, the layer definitions and a frozen inventory. Keep a durable backup separate from the public bucket. Compare inventories and representative live responses while available; don't assume the local copy contains every old layer. Verify the eight current layers and actual tile/data counts, min/max zoom, bounds and byte size. Identify any legacy consumers/layers before retiring the host.
2. Create a release manifest per source including source ID, boundary version and attribution, expected CRS/XYZ scheme and zoom range, feature schema, file/tile counts, original data checksums, archive checksum and the generation/import tool versions. Preserve existing properties/geometry/FID (do not re-tile for the initial release).
3. Pack tiles offline into candidate archive formats. For MBTiles, include spec-compliant metadata and an indexed schema; consider a normalised, deduplicating schema if the data contains identical compressed tiles ([MBTiles schemas](https://maplibre.org/martin/mbtiles-schema/)). For PMTiles, use a pinned converter or an intermediate MBTiles archive; preserve source metadata. Compare content after HTTP/gzip decoding (or byte-for-byte PBF equivalence after decoding); no coordinate, payload, feature ID/name/type or layer differences are intended.
4. Test archive integrity, source catalogue IDs, real tile decoding and representative feature selection. Validate every source and preferably compare all exported tile-coordinate sets and decoded-content hashes. Do not rewrite `FID` or regenerate the region lookup index in the import.
5. Publish the chosen validated artefact as an independently versioned, immutable data layer and build the server image from it. Record the archive sizes and format decision in the design/ADR at selection time.

MBTiles conversion detail: the [MBTiles 1.3 spec](https://github.com/mapbox/mbtiles-spec/blob/master/1.3/spec.md) uses TMS row ordering, so import `tile_row = (2^z - 1) - y` when input paths are XYZ. `format=pbf` represents gzip-compressed MVT bytes; detect existing gzip content and compress only if needed. Serving returns decoded MVT to the browser by HTTP content negotiation. Preserve coordinate IDs, metadata, unique index and layer properties; validate round-trip with the original XYZ path. For example, the sample XYZ `12/3766/2459` has MBTiles row `1636`. For PMTiles validate its archive coordinate index and compression similarly without double encoding. Do not silently discard tiny or empty payloads without confirming expected missing-tile behaviour.

### 5.2. Future boundary generation

The existing [`boundary-tiles/gulpfile.js`](https://github.com/magda-io/boundary-tiles/blob/magda/gulpfile.js) converts source geodata to EPSG:4326 NDJSON, assigns `FID`, invokes Tippecanoe and emits XYZ PBF files. Despite its `mbtiles` directory name, the current generator uses `outputToDirectory` and `noTileCompression: true`. It reads `BOUNDARYTYPESCONFIG` or defaults to `config.json5`; the MAGDA pipeline must explicitly use `./config-magda.json5` ([source config](https://github.com/magda-io/boundary-tiles/blob/magda/config-magda.json5)).

Future generation can produce archives directly using Tippecanoe's `-o <layer>.mbtiles` ([Tippecanoe documentation](https://github.com/felt/tippecanoe)), with standard tile compression enabled. Preserve `layer`, zoom 0–12, `noTileSizeLimit`, `simplifyOnlyLowZooms` and `fullDetail: 32 - maximumZoom`, plus validated original source-specific options. Check the pinned wrapper's exact option spelling or call the CLI directly; convert to PMTiles if selected. Do not change feature geometry simplification or dropping rules without a separate explicit boundary upgrade. Pin GDAL, Tippecanoe, Node/wrapper versions, source files and hashes; verify output is reproducible/semantically equivalent. Respect ABS/AEC data redistribution and attribution, document the source and applicable licenses (the release must not assume that the source-code license covers the boundary data).

An intentional future boundary vintage/schema update must be coordinated with the `magda-regions` files, region mapping/index schema and index version/migration as appropriate. This proposal does not require such an upgrade.

### 5.3. Images and OCI chart

- Default image: `ghcr.io/magda-io/magda-region-tiles:1.0.0` (illustrative version) with a pinned Martin release and all eight archives. Build linux/amd64 and linux/arm64 images; architecture-independent archive layer can be shared across server-only releases where practical. Pin image and data digests; produce checksums, SBOM and license notices using existing release conventions. Don't ship GDAL, Tippecanoe, original source files, build tools, cloud credentials or unneeded static duplicates in the runtime image.
- Optional `:1.0.0-slim` variant (server only) for custom layers from a read-only local mount. Expose configuration to mount user archives and set stable source IDs. Keep the default bundled path available without an init container/HTTP download or PVC. Standalone deployers may supply their own volume; do not introduce one as a mandatory dependency. Do not mount archive storage as memory-backed `emptyDir`.
- Publish chart at `oci://ghcr.io/magda-io/charts/magda-region-tiles` using MAGDA's conventions; support configurable image (repository/tag/digest/pull policy/secrets), replicas/resources, cache/threads, source config, read-only extra volumes/mounts, service port, probes and security context. Support optional scheduling preferences/topology/disruption controls consistent with other MAGDA modules.
- Run non-root with no unnecessary privileges, read-only root filesystem where possible and no service-account token if not needed. Limit temp space if required by the chosen server; configuration should be read-only. Do not use hostPath to supply the default data. Pin and regularly update serving software for vulnerabilities.
- Default health endpoint `/health` is cluster-internal. Liveness tests process health; readiness must fail if required archives are missing/corrupt or sources aren't available (validate at startup or probe an actual required tile/source). If the pinned server fails startup on invalid sources, verify that behaviour by test. Readiness should not hash all archive bytes on every probe. Custom source deployments can configure expected source IDs.
- Stateless replicas serve identical content. Persist/version image data so it survives pod deletion and can be pulled from an image mirror for restricted networks. No Internet access from the runtime service is needed for the default bundle.

## 6. MAGDA core integration

### 6.1. Gateway routing

The gateway already supports [`additionalRoutes`](../../deploy/helm/internal-charts/gateway/README.md) merged into `defaultRoutes`, or a complete custom `routes` list. [`createGenericProxyRouter.ts`](../../magda-gateway/src/createGenericProxyRouter.ts) and [`createBaseProxy.ts`](../../magda-gateway/src/createBaseProxy.ts) route `/api/v0/<prefix>` and append the remaining path to the upstream. No new proxy implementation is needed.

An illustrative broad route to show the existing config mechanism is:

```yaml
gateway:
  additionalRoutes:
    region-tiles:
      to: http://region-tiles:3000
      methods: [get, head]
      auth: false
      accessControl: false
```

For the built-in Martin deployment, prefer generating an allowlisted set of source-prefix routes (one for each of the eight default layers), rather than exposing the whole Martin listener/API. For example:

```yaml
gateway:
  additionalRoutes:
    region-tiles/SA2_2021:
      to: http://region-tiles:3000/SA2_2021/
      methods: [get, head]
      auth: false
      accessControl: false
      statusCheck: false
```

This maps the same client path `/api/v0/region-tiles/SA2_2021/12/3766/2459` to Martin's `/SA2_2021/12/3766/2459`; `/health`, `/config`, `/metrics`, `/reload`, and other non-source endpoints are not exposed by this mapping. The trailing slash in `to` matters: a request for just `/api/v0/region-tiles/SA2_2021` becomes `/SA2_2021/`, which Martin answers with `404`, instead of its TileJSON with the internal service URL. Prove the route restriction and no fall-through to unsafe upstream endpoints with integration tests. For custom archives, expose explicitly configured source IDs through equivalent routes or a deployer-managed external HTTPS service. The service interface and URL template do not change if a broad path is used with a backend that safely restricts its public surface.

Add conditional default routes in the gateway chart's [`templates/configmap.yaml`](../../deploy/helm/internal-charts/gateway/templates/configmap.yaml), after computing the effective routes (`additionalRoutes` takes precedence over `routes` today). An explicit operator-supplied broad `region-tiles` route suppresses generation of all built-in per-source routes; otherwise, generate only missing source routes and preserve explicit per-source overrides. This prevents a more specific generated route from taking precedence over an intentional broad override. Do not replace unrelated configured routes or enable unused endpoints. Coordinate the service name/port/source list and enabled flag with the `magda-core` chart. When the bundled service is disabled, don't install built-in routes. Handle `global.externalUrl` non-root base path (the gateway mounts its router under that path) and tenant domains. Site-level access control, ingress, HTTPS and proxy rules continue to apply. Confirm no user-specific headers/cookies are exposed to the tile server and that gateway default response caching does not override explicit tile cache headers.

### 6.2. Search API configuration

Existing support for `search-api.appConfig.regionMapping` replaces the entire mapping. Keep that contract for deployments that specify custom region IDs/layers, unusual URLs or historical boundaries. Add a new optional string `regionTileUrlTemplate` to the Scala search API configuration, so normal deployments can change just the routing template without copying all eight definitions.

```yaml
search-api:
  appConfig:
    regionTileUrlTemplate: "/api/v0/region-tiles/{layer}/{z}/{x}/{y}"
```

Precedence (highest first):

1. Explicit `regionMapping` object: return it as provided today, **do not rewrite** its `server` values even if a URL template is also configured.
2. Explicit `regionTileUrlTemplate`: substitute `{layer}` with each `layerName` in the built-in `regionWmsMap`, retain `{z}`, `{x}`, `{y}` for client tile requests; don't change any other mapping metadata or ordering. Validate non-empty templates, expected placeholders and supported HTTP(S) or deployment-relative forms (reject malformed/unexpected schemes; use literal string replacement, not regex). Do not proxy/fetch the template server-side. Prefer using `{layer}` for per-layer paths, and validate supplied values consistently.
3. Deployment-local default: `magda-core` supplies `/<configured-prefix>/api/v0/region-tiles/{layer}/{z}/{x}/{y}` (root deployment uses `/api/v0/...`) when enabled. No hidden fallback to `tiles.magda.io`. With no chart-supplied prefix or explicit template, the standalone search API uses the root-relative local template and starts normally; it need not reach the tile server. Headless deployments that only run search queries may leave this unused. Document that callers rendering a region panel must deploy a compatible route/service or explicitly configure their alternative template/mapping. Validate the opt-out/alternative requirement at the standard core chart boundary when the region panel is deployed, not at search API startup or in a standalone/headless chart. Do not break installations supplying explicit custom mappings/routes; test standalone chart rendering separately.

Representative `GET /api/v0/search/region-types` excerpt, not a complete mapping:

```json
{
  "regionWmsMap": {
    "SA2": {
      "layerName": "SA2_2021",
      "server": "/api/v0/region-tiles/SA2_2021/{z}/{x}/{y}",
      "serverType": "MVT",
      "regionProp": "SA2_CODE_2021",
      "nameProp": "SA2_NAME_2021"
    }
  }
}
```

Render the default template from the path portion of `global.externalUrl` in the search-api Helm app-config helper ([`_helpers.tpl`](../../deploy/helm/internal-charts/search-api/templates/_helpers.tpl)), normalising trailing slashes; use the existing application config mechanism and maintain precedence. No assumption that the UI and APIs are served from root or even the same domain. Avoid using a single absolute domain for all tenants: same-origin API paths retain the current tenant origin. Update client mapping retrieval/resolution (e.g. `regionMappingActions.ts`) to resolve deployment-relative server templates against the actual region-types response/API URL, not against a potentially different web client origin or HTML base tag. Preserve XYZ placeholders unescaped (test resolution and substitution); leave configured absolute URLs untouched. Support root/subpath deployments, multi-tenant domains, separate dev UI/API origins and reverse proxies with proper external URL configuration. In an explicitly cross-origin deployment, configure CORS/CSP for the API/tile origin as necessary. Document relative URL semantics for third-party API clients.

External override example (including NGINX fallback and old `.pbf` format):

```yaml
search-api:
  appConfig:
    regionTileUrlTemplate: "https://my-tiles.example.com/{layer}/{z}/{x}/{y}.pbf"
```

### 6.3. Helm dependency and values

Follow external OCI chart dependencies already in [`magda-core/Chart.yaml`](../../deploy/helm/magda-core/Chart.yaml), e.g. preview-map and embedding API. Add the separate chart dependency (versions are illustrative):

```yaml
- name: magda-region-tiles
  version: "1.0.0"
  alias: region-tiles
  repository: oci://ghcr.io/magda-io/charts
  condition: global.regionTiles.enabled
  tags:
    - all
    - region-tiles
```

The shared `global.regionTiles.enabled` flag must coordinate chart inclusion, gateway routes and search-api default template (review Helm condition/tag interaction and partial core installations; an enabled global flag should not accidentally enable unrelated modules). For a normal `magda-core` deployment the proposed values are:

```yaml
global:
  regionTiles:
    enabled: true
region-tiles:
  replicas: 1
  resources:
    requests:
      cpu: 25m
      memory: 64Mi
    limits:
      memory: 256Mi
```

Example opt-out with an alternative service:

```yaml
global:
  regionTiles:
    enabled: false
search-api:
  appConfig:
    regionTileUrlTemplate: "https://my-tiles.example.com/{layer}/{z}/{x}/{y}.pbf"
```

The override is not a runtime fallback; outages must be observable instead of silently going back to the public MAGDA hostname. If a standard core deployment with a region panel opts out, fail chart validation unless a complete `regionMapping` or alternate URL template is supplied. Headless/partial chart deployments (e.g. no web client, or standalone search API) must still render and start without that requirement. An unused relative default URL in a headless API is not an error. Generate stable routes/names for custom source mounts when enabled or document deployer-supplied explicit routes. A user-supplied alternative route should have precedence over the built-in one. Ensure Helm upgrades/rollbacks work with mixed server/chart versions, and coordinate dependency publication before core release.

### 6.4. CSP, UI and docs

The default route uses the API's existing public origin; `connectSrc: ["'self'"]` already permits same-origin tile XHR. Remove the old MAGDA tile hostname specifically from default CSP allowlists and applicable dev/preview Helm values and test fixtures once the replacement is enabled. Preserve unrelated CSP entries and separate preview-map policies; don't change raster tile `imgSrc` entries. External tile hosts (including explicitly retained legacy tiles) must be added to `connectSrc`, with CORS configured by their owners if cross-origin. Update relevant Helm documentation and migration guide; historical v4.1.0 notes should remain historically accurate, with pointers to the migration path if useful.

## 7. Backwards-compatible stand-alone deployment and migration

Existing releases that offer the `regionMapping` override can use a separately installed tile chart **without a MAGDA core upgrade**:

1. Install the standalone `magda-region-tiles` chart (or a compatible NGINX service) on the same namespace/network; choose a compatible dataset release and stable service DNS. Test actual tile requests internally.
2. Add the gateway routes as in 6.1. Where a release supports `gateway.additionalRoutes`, preserve the effective route list; for releases or installations using custom `gateway.routes`, add the new routes to that effective list instead of accidentally replacing it.
3. Obtain the **complete** region mapping JSON matching that deployment's region index/version and replace the `server` templates only. The following example uses root same-origin, Martin URL format, and the eight modern source IDs (use appropriate external absolute URL for older cross-origin clients and a prefix for subpath deployment):

   ```sh
   jq --arg base '/api/v0/region-tiles' '
     .regionWmsMap |= with_entries(
       .value.server = ($base + "/" + .value.layerName + "/{z}/{x}/{y}")
     )
     | {"search-api": {"appConfig": {"regionMapping": .}}}
   ' regionMapping.json > region-tiles-values.json
   ```

   Supply `region-tiles-values.json` as an extra Helm values file alongside the route settings. JSON is accepted as YAML values. Do not provide only a partial `SA2` override: the current endpoint returns the entire override instead of merging with the bundled mapping. If a legacy mapping includes old `FID_*` source IDs it requires corresponding preserved legacy tiles; do not redirect it to a newer, incompatible region vintage. Support for those archives is demand-driven. For NGINX, append `.pbf` to the generated URL.
4. Ensure the returned region types are correct and test full filter usage, including feature selection, highlights and datasets returned. Only remove the old CSP origin after clients stop fetching from it; external tile users keep the relevant allowlist.
5. Roll out chart/default config to development and representative production/tenant deployments. Document the temporary overrides, core upgrade path and rollback (pin previous validated image/data digest and template/mapping; the old bucket is not a dependable rollback after decommissioning). Verify that requests to `tiles.magda.io` can be blocked without affecting the region panel. Don't retire the bucket until validated assets and publicly documented migration instructions are available; operators of old deployments and independent consumers need notice and time to migrate. Preserve the backup and published data versions.

## 8. Benchmark and validation plan

**Done for the backend choice: the results and the decision are in section 3.3.** This section keeps the plan they followed.

The chosen backend must be justified using the maintainer's actual copy, not generic server benchmarks. Do a small standalone spike before finalising image/chart versions and limits. Build A (static files + NGINX), B (Martin + MBTiles, consider normalised/deduplicated format) and C (Martin + PMTiles). Pin server versions. Use identical tile corpus, zooms and response semantics; measure local native and through MAGDA gateway; don't confuse compressed transfer size with unpacked disk allocation. Disable on-demand compression or compare equally pre-compressed responses where applicable. Record host architecture, filesystem/runtime/storage driver, CPU/memory limits, concurrency, caching settings and sample counts. For each archive format record actual size, tile count, coordinate coverage and decoded-content parity.

| Metric / case | Purpose |
| --- | --- |
| Actual regular-file/directory counts, allocated/logical bytes; `df -i` | Establish baseline and inode pressure |
| Image compressed layers and unpacked layer disk/inode allocation | Separate registry/network from node storage costs |
| Cold image pull/extract time on a fresh node; warm start; image removal and upgrade overlap | Measure autoscale/upgrade impact |
| Idle RSS and container working-set/cache; steady and peak memory; kernel cache/inodes | Size pod and node resources; cache 0 vs small (~32 MB) vs optional default for Martin |
| CPU/request or CPU per 1,000 requests, requests/s, p50/p95/p99 latency and error rate | Compare warm and cold requests at same compression and concurrency |
| Tiles at low zoom (national coverage, all layers), high zoom SA1/SA2, repeated hot tiles, random/far regions, no tile/ocean areas, largest tiles | Reflect region panel workload and worst cases |
| Resource use/throughput through the gateway as well as direct HTTP | Verify proxy is not the bottleneck or source of unexpected decoding problems |
| Single/parallel users; sustained load and short bursts | Detect memory/CPU pressure; choose resource limits and verify scaling needs |

For comparisons, predefine a repeatable request corpus and representative concurrent users (include single-user interactive bursts, and increasing concurrency, e.g. 1/10/50 clients), run at least several repeated trials with consistent cold/warm definitions, timings and settings. Use real tile sizes and max tiles as well as small average tiles. Don't drop the OS page cache on a shared production node; use isolated test nodes for cold trials. Set an acceptable UI latency/error baseline relative to the existing NGINX prototype; archive-backed solutions should not create noticeable region-panel regressions. The chosen format must substantially reduce inode/extraction burden and have node/image storage and runtime requirements suitable for MAGDA's typical cluster sizes. Prefer the smaller/simpler archive when both meet parity and latency goals; choose NGINX if the archive cost/compatibility or runtime regressions outweigh the node-storage advantage. Record results and the decision before publishing the default image.

### Test and acceptance checklist

- [ ] All eight required archive sources exist with expected names, coordinate range, layer names and feature property schema. Check representative PBF decoding, SHA/content equivalence after normalisation of transport encoding, coordinate-set equivalence, full integrity checks, and text/numeric ID type parity. Confirm sample tile `SA2_2021/12/3766/2459` matches the saved original. Test gzip/uncompressed negotiation, correct MIME, `GET`/`HEAD`, conditional cache response, unknown layer, missing ocean tiles, malformed/out-of-range coordinates and maximum zoom. No write/admin routes exposed.
- [ ] Standalone server image and independent chart start without runtime egress to GCS, S3 or GitHub data downloads; non-root and read-only assets, predictable readiness/liveness failure when required data is absent, valid amd64 and arm64 builds. Verify custom mount/slim variant if shipped. Verify measured image/node resource figures and update resource values accordingly.
- [ ] Search API unit tests: default URL, configured template expansion for all layers, preserved `{z}/{x}/{y}`, unchanged feature/metadata/ordering, exact existing full mapping override precedence, invalid config handling and old-style absolute external template.
- [ ] Helm render tests: normal default routes/dependency/URL/CSP, disabled service with custom mapping/template, custom `routes`/`additionalRoutes`, broad route overrides suppressing generated source routes, explicit per-source overrides, headless/partial installations, external chart standalone, root and non-root `global.externalUrl`. No old public dependency in default runtime configuration, no unrelated routes/CSP changes, no exposure of Martin operational endpoints.
- [ ] Browser end-to-end: default STE, all region types (include SA1, SA2, POA and ELB), map pan/zoom, clicks, region code/name selection, selected-feature highlights and dataset search results; observe browser console for errors. Verify same-origin, tenant domains, subpath and separate web UI/API origin as applicable. Ensure raster base map and Terria preview/full map unaffected.
- [ ] Validate no spatial index recreation/version change required. Block the old `tiles.magda.io` origin and repeat the region filter test suite. Confirm optional external URL+CSP/CORS and old release mapping override work; test rollout/rollback with stable archive versions and cache expiry.
- [ ] Verify ABS/AEC data licensing and provenance, release checksums and reproducibility, publish standalone migration docs, and notify legacy/external consumers before shutting down public tiles.

## 9. Delivery sequence

| Phase | Work and exit criteria |
| --- | --- |
| 1 — Preservation | Secure copy of the existing tile collection and manifest, licensing, counts, source IDs, expected properties and representative tile hashes. Start now, before decommissioning the public bucket. |
| 2 — Prototype / decision | Build NGINX vs Martin MBTiles vs Martin PMTiles with existing tiles; record benchmark and correctness results; select serving format, limits, cache settings, HTTP route/encoding behaviour. |
| 3 — Standalone module | Create `magda-io/magda-region-tiles`; reliable import and future generation workflows, image(s), source config, chart, tests, release pipeline and standalone documentation. Release the service first so older deployments can migrate. |
| 4 — MAGDA integration | Add configuration and relative URL resolution, conditional OCI dependency and routes, CSP cleanup, compatibility tests, migration docs; no indexer changes. |
| 5 — Rollout | Validate on `dev.magda.io` and representative tenant/subpath deployments, verify blocked old host, provide migration examples and backup/rollback path, retire bucket only after migration readiness. |

## 10. Follow-up / future extensions

- Immutable versioned tile URLs (e.g. `/api/v0/region-tiles/v1/SA2_2021/{z}/{x}/{y}`) and longer public caching; requires routing/version management and is not a blocker for the MVP.
- Data bundles for other countries, domain-specific boundaries (catchments, biosecurity/agricultural regions, networks), or user-mounted archives. To support spatial filtering, coordinate custom tiles and the associated `indexer.appConfig.regionSources` / region metadata and versioning.
- Optional mirrored deployment artefacts for highly restricted networks, optional compatibility rewriting for exact legacy `.pbf` paths, and legacy boundary bundles only if a real deployment needs them.
- Consider a separate mirror of indexer NDJSON and raster/preview map dependencies if an entirely offline MAGDA installation is required. Those are independent projects.

## References

- [MAGDA v4.1.0 migration](https://github.com/magda-io/magda/blob/1d01e35446d78c7ea20bef7f4ac246c99001d3d7/docs/docs/migration/4.1.0.md) and [default region mapping](https://github.com/magda-io/magda/blob/1d01e35446d78c7ea20bef7f4ac246c99001d3d7/magda-search-api/src/main/resources/regionMapping.json).
- [Boundary tile generation](https://github.com/magda-io/boundary-tiles/tree/magda), [MAGDA source config](https://github.com/magda-io/boundary-tiles/blob/magda/config-magda.json5), [region files](https://github.com/magda-io/magda-regions).
- [MBTiles 1.3](https://github.com/mapbox/mbtiles-spec/blob/master/1.3/spec.md), [Tippecanoe](https://github.com/felt/tippecanoe), [Martin endpoints](https://maplibre.org/martin/using/), [Martin configuration](https://maplibre.org/martin/config-file/), [Martin tile sources](https://maplibre.org/martin/sources-tiles/).
- [NGINX HTTP core module](https://nginx.org/en/docs/http/ngx_http_core_module.html), [NGINX precompressed files](https://nginx.org/en/docs/http/ngx_http_gzip_static_module.html), [Kubernetes node-pressure eviction](https://kubernetes.io/docs/concepts/scheduling-eviction/node-pressure-eviction/).
