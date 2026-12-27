# ADR 0022: Use ABS Commonwealth electoral divisions for the ELB region type

- **Status:** Accepted; implemented on `next` in [#4093](https://github.com/magda-io/magda/pull/4093), with data in [magda-region-tiles 1.0.0](https://github.com/magda-io/magda-region-tiles/releases/tag/v1.0.0) and [magda-regions v2.1.0](https://github.com/magda-io/magda-regions/releases/tag/v2.1.0).
- **Date:** 2026-12-27 (documented after implementation).
- **Related:** [#4092](https://github.com/magda-io/magda/issues/4092), [ADR 0021](./0021-deployment-local-region-tiles.md), [data licences](https://github.com/magda-io/magda-region-tiles/blob/main/DATA_LICENSES.md).

## Context

MAGDA's previous electoral boundaries (`ELB_2021`) came from the Australian Electoral Commission (AEC). The [AEC data licence](https://www.aec.gov.au/Electorates/gis/licence.htm) limits what further recipients may do with the data (see also the [magda-regions data licence notice](https://github.com/magda-io/magda-regions/blob/v2.1.0/README.md)). In particular, bundling and redistributing boundaries in an open-source service creates a reason to prefer consistently open boundary data, not merely data that is available for download.

The Australian Bureau of Statistics (ABS) publishes its statistical approximation of the same 2021 Commonwealth electoral divisions (`CED_2021`) under CC BY 4.0, like the other seven region tile layers.

## Decision

Use ABS `CED_2021` both for the map tiles and the region index. Retain the logical region type key `ELB` and division names as region IDs, but use `CED_NAME_2021` for the tile ID and name properties and matching index file. Bump the region index version from 27 to 28.

## Alternatives considered

- **Keep the AEC electoral layer.** More closely represents the official electoral boundaries, but retains a different, more restrictive licence for this layer when redistributing the bundled data.
- **Omit electoral divisions from the bundle.** Avoids redistribution of AEC data, but removes a useful default map/filter layer or leaves another external dependency.
- **Use ABS tiles but keep the old AEC index geometry.** Preserves the old search geometry but creates a mismatch between displayed and queried boundaries. This is not the default v8 architecture.

## Consequences

- All eight bundled layers have the same open data licence (CC BY 4.0), separate from MAGDA's Apache 2.0 licence. The map credits the ABS.
- The 151 divisions and division names are unchanged, so existing selections and saved links continue to identify the same divisions.
- ABS divisions are constructed from Mesh Blocks; edges may differ from the official AEC boundaries, and the ABS geometries stop at the coast. Datasets near boundaries may match differently; datasets exclusively offshore no longer match a coastal electoral division.
- These are statistical geographies, not authoritative boundaries for determining which electorate an address is in.
- A version 28 region index is built on upgrade; the other seven tile layers are unchanged. Operators who override default electoral sources must keep the tile and search geometries consistent.

See the [v8 migration guide](../migration/8.0.0-region-tiles.md#electoral-divisions) for upgrade behaviour and the [region boundary architecture](../architecture/region-boundaries.md) for the current loading and mapping contracts.
