# ADR 0021: Serve region tiles from each deployment using Martin and bundled PMTiles

- **Status:** Accepted; implemented on `next` in [#4093](https://github.com/magda-io/magda/pull/4093); tile service released as [magda-region-tiles 1.0.0](https://github.com/magda-io/magda-region-tiles/releases/tag/v1.0.0).
- **Date:** 2026-12-27 (documented after implementation).
- **Related:** [#4092](https://github.com/magda-io/magda/issues/4092), [region boundary architecture](../architecture/region-boundaries.md), [full benchmark](https://github.com/magda-io/magda-region-tiles/blob/main/bench/RESULTS.md).

## Context

Before v8.0.0 the region filter fetched public vector tiles directly from `tiles.magda.io`, hosted in a shared GCS bucket. Every MAGDA deployment depended on that central service, with ongoing hosting and traffic costs for the project. The tiles are immutable public boundaries, and the web client already obtains tile URL templates from the search API; no dynamic tile rendering or spatial database is required to display them.

![Before v8.0.0: external boundary tile hosting](../architecture/_resources/region-tiles-before-v8.svg)

The original collection had about 1.12 million tiles, many smaller than a filesystem block and many duplicates. The deployment cost of unpacking individual files, rather than the compressed registry transfer size alone, was the important consideration.

## Decision

Ship a standalone, independently versioned tile service image and OCI chart with Martin serving local read-only PMTiles archives, bundled by default. Make it a default dependency of `magda-core`, expose only configured layer paths through the existing gateway, and use same-origin tile URL templates. Preserve explicit mapping and tile-server overrides.

Use an 8 MB PMTiles directory cache with the application tile cache disabled: the small directory cache avoids unnecessary directory decompression, and in the benchmark a larger tile cache was not necessary.

## Alternatives considered

- **Retain the shared public bucket.** Low burden for individual deployments, but retains the external runtime dependency and central cost; the bucket may be retired.
- **NGINX with individual static PBF files.** Simple, very low application memory and compatible with the old URL shape. The cost is more than a million filesystem entries per node, much slower image extraction and higher allocated disk usage.
- **Martin with MBTiles.** Packed data and quick extraction; no separate database server. Compared with PMTiles, the tested SQLite archives used more storage and significantly more application memory.
- **PostGIS with on-demand tiling.** Useful for changing data or arbitrary spatial queries, but unnecessarily adds a database, operational overhead and runtime tile generation for this fixed set of boundaries.

### Evidence for the archive choice

The [23 December 2026 benchmark](https://github.com/magda-io/magda-region-tiles/blob/main/bench/RESULTS.md) compared the original eight layers (before replacing the electoral layer with the similarly sized ABS layer). Selected results:

| Metric | NGINX static files | Martin + MBTiles | Martin + PMTiles |
| --- | ---: | ---: | ---: |
| Unpacked data layer | 4.77–4.87 GB | 376–725 MB | 324 MB |
| Data files / inodes | ~1.13 million | 9 | 9 |
| Pull + extract (local registry, clean node) | 67–109 s | 2.6–4.6 s | 2.7–3.3 s |
| Peak anonymous memory | 15 MiB | 203–239 MiB | 31 MiB with gzip (48 MiB without) |

NGINX also used kernel memory for file metadata. The registry images were similar in size; the significant differences were extraction, allocated storage and inode consumption. Behind the same MAGDA gateway (200m CPU limit) all three variants served around 300 tile requests/s for the panel-session workload: the gateway was the bottleneck. This was a single-node ARM64 minikube experiment with a local registry and shared load-generator CPUs; it is comparative evidence, not a production capacity guarantee.

## Consequences

- Default deployments no longer depend on the public bucket for boundary tiles; tiles can be served without runtime data downloads, a database or a mandatory PVC.
- Immutable data consumes node image storage but is shared by Pods using the same cached layers on a node. Image versions can be pinned, and node disk must accommodate upgrades.
- The service and tile data have independently versioned releases, and changes to boundaries must be coordinated with the region index and mapping.
- This does not remove the indexer's separate region-file downloads or other map dependencies. Custom archives and external tile servers remain possible.
- Public layer routes are deliberately narrower than the Martin service itself; broad custom gateway routes can change that exposure.

See [region boundary architecture](../architecture/region-boundaries.md) for the implemented request, configuration and release contracts, and the [migration guide](../migration/8.0.0-region-tiles.md) for deployment instructions.
