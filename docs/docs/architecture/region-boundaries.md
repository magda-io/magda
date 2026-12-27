# Region boundary architecture

**Applies to:** MAGDA `next` (v8.0.0 integration, [#4093](https://github.com/magda-io/magda/pull/4093) and [#4095](https://github.com/magda-io/magda/pull/4095)), using the released [magda-region-tiles 1.0.0](https://github.com/magda-io/magda-region-tiles/releases/tag/v1.0.0) chart and image.

The region filter in dataset search has two related but distinct data paths: vector tiles for displaying and selecting boundaries, and region geometries in OpenSearch for spatial search. The tile service does not participate in search queries or populate the region index.

![Deployment-local boundary tiles, search and region indexing](./_resources/region-tiles-architecture.svg)

## Components and request flow

1. The web client retrieves the region mapping from the search API through the gateway, `GET /api/v0/search/region-types` (internally `/v0/region-types`). The mapping supplies each region type's tile URL template, MVT layer name, ID and name properties, and attribution.
2. Leaflet fetches the Mapbox Vector Tiles (MVT) directly using those templates. With the default chart configuration, the requests go to the same API origin and through the gateway:
   `GET /api/v0/region-tiles/<layer>/{z}/{x}/{y}`. The gateway forwards them to `http://region-tiles:3000/<layer>/{z}/{x}/{y}`. Coordinates are XYZ; the bundled tiles cover zoom levels 0–12 and do not use a `.pbf` suffix.
3. The `region-tiles` Kubernetes service (ClusterIP, port 3000) runs [Martin](https://maplibre.org/martin/) with eight immutable PMTiles archives included in its image. It serves pre-generated, read-only public data; no database, cloud credentials, persistent volume or runtime data download is needed for the default service. See the [tile service's HTTP interface](https://github.com/magda-io/magda-region-tiles#http-interface) for caching and response semantics.
4. Clicking a feature selects its configured region type and ID. Search API resolves the spatial filter using the indexed region geometry in OpenSearch. Independently, the indexer loads region files from configured HTTP sources into that index.

The default map contains the following sources; the electoral region type key remains `ELB` even though the tile source is `CED_2021`.

| Region type | Martin source / MVT layer |
| --- | --- |
| STE | `STE_2021` |
| SA1 | `SA1_2021` |
| SA2 | `SA2_2021` |
| SA3 | `SA3_2021` |
| SA4 | `SA4_2021` |
| LGA | `LGA_2023` |
| ELB | `CED_2021` |
| POA | `POA_2021` |

The authoritative feature-property and URL contract is [regionMapping.json](../../../magda-search-api/src/main/resources/regionMapping.json). Map feature IDs must resolve to the region IDs in the index; the map's tile properties and the NDJSON file's property names need not be identical. In particular, the index uses a simplified STE source with older property names. The index also includes `COUNTRY` and `OFFSHORE_TERRITORIES`, which have no corresponding tile layers.

This architecture covers the region boundary overlay only. The existing raster basemap and [Terria preview/full map](../preview-map-content-security-policy.md) have their own configuration and external dependencies. It does not make the whole deployment offline.

## Gateway exposure and tile URL configuration

The [gateway Helm template](../../../deploy/helm/internal-charts/gateway/templates/configmap.yaml) adds one unauthenticated read-only route (configured for GET) for each known source in `gateway.regionTiles.sources`. The route target ends in a slash, so a request to just the source is forwarded with a trailing slash and returns 404 instead of Martin's TileJSON with an internal service URL. Martin's health, catalogue and metrics endpoints are not routed by these default routes. An explicit operator-provided route takes precedence, including a broad `region-tiles` route; operators must preserve the source-only exposure if changing the routes. The old tile host is removed from the default CSP `connectSrc`.

The search API uses the following precedence (see [RegionMapping.scala](../../../magda-search-api/src/main/scala/au/csiro/data61/magda/api/RegionMapping.scala)):

1. `search-api.appConfig.regionMapping`: a complete mapping, returned as configured rather than merged.
2. `search-api.appConfig.regionTileUrlTemplate`: sets the `server` of every built-in region type, substituting its `layerName` for `{layer}` and preserving `{z}`, `{x}` and `{y}`. A non-blank template must be an HTTP(S) URL or a path beginning with a single slash and contain all four placeholders; an invalid template stops the search API from starting when it is used.
3. The default template is `/api/v0/region-tiles/{layer}/{z}/{x}/{y}`. When the tile service is enabled, the [Helm configuration](../../../deploy/helm/internal-charts/search-api/templates/_helpers.tpl) supplies this template with the path of `global.externalUrl` prepended, unless an explicit mapping or template is set. For example, a deployment under `/catalogue` uses `/catalogue/api/v0/region-tiles/...`.

The [web client](../../../magda-web-client/src/helpers/regionTileUrl.ts) resolves a template starting with a single slash against the origin of the URL from which it fetched the mapping, not against the UI's own origin or base tag. This keeps tenant domains, sub-paths supplied in the template and separate UI/API origins consistent. Absolute URLs and other templates are left unchanged; the client preserves the XYZ placeholders.

`magda-core` enables its tile chart by default via `global.regionTiles.enabled`. Turning this off removes the bundled service and its generated gateway routes. If the web server and search API are enabled, Helm requires a non-blank external template or a complete mapping override. There is no automatic fallback tile host. See the [v8 region-tiles migration guide](../migration/8.0.0-region-tiles.md) for upgrades, overrides, CSP/CORS, opting out and older deployments.

## Region index loading and recovery

The indexer obtains NDJSON region geometries from HTTP sources defined in [common.conf](../../../magda-scala-common/src/main/resources/common.conf) (`indexer.appConfig.regionSources` can override them). The default sources are in [magda-regions v2.0.0](https://github.com/magda-io/magda-regions/releases/tag/v2.0.0) except for electoral divisions, which use `CED_2021.ndjson` from [v2.1.0](https://github.com/magda-io/magda-regions/releases/tag/v2.1.0). See [Region Mapping Files](../region-files.md) for configuration and correcting input files.

The default region index is version 28. [RegionIndexLoader](../../../magda-scala-common/src/main/scala/au/csiro/data61/magda/search/elasticsearch/RegionIndexLoader.scala) runs in the background when the index is created or already exists (including after snapshot restore). It records progress in the region index mapping's `_meta.loadedRegionTypes`, a map of completed region type names to counts. A type is marked complete only after a successful non-empty load with no rejected or failed regions, followed by an index refresh. The marker is therefore stored with the index rather than with the indexer Pod or its download cache.

- A restarted indexer skips marked types and loads missing ones. Document IDs are derived from the region type and ID, so replay overwrites rather than duplicates documents. An older index without markers is loaded once again.
- A failed download, empty load or transient indexing failure is retried without blocking the other types. Retry delays start at 30 seconds and double up to 30 minutes by default (`regionLoader.retryInitialDelay` and `regionLoader.retryMaxDelay`).
- A type containing geometries rejected by OpenSearch's document parser remains incomplete; it is retried after restart rather than repeatedly submitting the same rejected data. Other indexing errors, such as a write block, are retried while running. See the [region file correction instructions](../region-files.md).
- Concurrent indexers re-read the mapping before recording a completed type. Simultaneous mapping writes may lose one progress entry; the missing type can be loaded again on restart. Progress is not a distributed lock.
- The [file loader](../../../magda-scala-common/src/main/scala/au/csiro/data61/magda/spatial/RegionLoader.scala) caches by source URL and type, writes to a unique temporary file and atomically moves a successful download into place. Unreadable cached files are removed. The default cache is local to the indexer container; a persistent cache is optional and is not the progress marker.

The indexer's internal `GET /v0/status/ready` (service port 80) includes `missingRegionTypes` once the indexer is ready: an empty list means all configured types are marked complete; a non-empty list identifies incomplete types; `null` means the state could not be determined. Loading is asynchronous and does not gate Pod readiness or dataset indexing. A successful readiness probe alone does not prove the region index is complete.

## Where the tiles come from

![Build and release flow for PMTiles and matching region index files](./_resources/region-tiles-release.svg)

The maintained build pipeline in [magda-region-tiles](https://github.com/magda-io/magda-region-tiles) downloads checksum-pinned ABS boundary data (including the pinned mirror for the older 2023 source), generates tiles and NDJSON with GDAL and tippecanoe, packs and validates the tiles, and prepares PMTiles archives, a manifest and checksums. It can be run locally or through the repository's **Build tile data** workflow. The tile artifacts are published in a versioned `data-v*` GitHub release after review; the default image build fetches the pinned release, verifies checksums and embeds the archives in the image. The independently versioned service image and OCI chart are published to GHCR. At runtime the tile service only reads these archives.

In data release 1.0.0, seven layers are the original tiles repacked without re-tiling (byte for byte after decompression); only `CED_2021` was newly generated. The reproducible build can regenerate all eight from ABS sources. The same build produces the NDJSON region files for publishing separately in magda-regions; it does not automatically publish the index files there.

When introducing new or changed boundaries, coordinate:

- the new archive/source ID, data release, tile service image/chart and MAGDA chart dependency;
- the matching NDJSON release and indexer source configuration;
- the search API's region mapping (including region IDs and MVT properties) and gateway source list;
- the region index version in both [common.conf](../../../magda-scala-common/src/main/resources/common.conf) (`elasticSearch.indices.regions.version`) and [IndexDefinition.scala](../../../magda-scala-common/src/main/scala/au/csiro/data61/magda/search/elasticsearch/IndexDefinition.scala) (`IndexDefinition.regions`, `version`); increment both to the same new version so changed geometries are loaded into a new index instead of being skipped by existing completion markers.

See the [tile data and service release runbook](https://github.com/magda-io/magda-region-tiles/blob/main/docs/runbooks/release.md) for the build, validation and release procedure.

## Data source and licence

All eight default boundary tile layers are sourced from ABS Australian Statistical Geography Standard (ASGS) Edition 3 main and non-ABS structures (2021, updated 2023), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), separate from MAGDA's Apache 2.0 code licence. The default mapping supplies the credit **Boundaries © ABS**, displayed by the region map with a link to the [data licences and redistribution notices](https://github.com/magda-io/magda-region-tiles/blob/main/DATA_LICENSES.md). Custom mappings should supply the appropriate attribution for their data.

## Related documentation

- [ADR 0021 — Serve region tiles from each deployment](../adrs/0021-deployment-local-region-tiles.md)
- [ADR 0022 — Use ABS electoral divisions](../adrs/0022-abs-electoral-divisions.md)
- [Region boundary E2E test case](../e2e-test-cases/region-boundaries.md)
- [v8 migration and upgrade guidance](../migration/8.0.0-region-tiles.md)
