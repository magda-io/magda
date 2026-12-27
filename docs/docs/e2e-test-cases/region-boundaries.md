# Region boundary tiles and index recovery

This test covers the default region filter with the deployment-local tile service and the region-index completion marker. See the [region boundary architecture](../architecture/region-boundaries.md) and [upgrade guide](../migration/8.0.0-region-tiles.md).

## Prerequisites

- A test cluster running MAGDA `next` with [#4093](https://github.com/magda-io/magda/pull/4093) and [#4095](https://github.com/magda-io/magda/pull/4095), the default region sources and `global.regionTiles.enabled: true`, without a custom region mapping, tile URL or gateway routes.
- Browser developer tools (Network and Console); cluster access to read indexer logs and status. Restart the indexer only in a test deployment where this is safe.
- Two searchable datasets with known spatial coverage wholly inside different, non-adjacent regions for a representative layer (e.g. SA2). Use existing test records or create temporary datasets with spatial coverage; record their IDs and clear any other search filters.

## Steps and expected results

### 1. Complete the region index

Check the region tile service is ready. From a terminal with access to the test namespace, port-forward the indexer service:

```sh
kubectl port-forward -n <namespace> svc/indexer 18080:80
```

In another terminal:

```sh
curl -fsS http://127.0.0.1:18080/v0/status/ready
```

Wait for `missingRegionTypes: []` in the JSON response (a successful readiness probe on its own is insufficient). If the index is still loading, this field lists missing types; if state is unknown it is `null`. With the default files at the v8 integration, expect 68,052 regions across ten region types in the completed regions index, including the two non-map types. To verify the count if OpenSearch access is available, use the region index's count API and an aggregation by `regionType` on the active version 28 index.

### 2. Exercise the map

Open dataset search, expand the Region filter and open the boundary map. Open developer tools before refreshing the page and disable browser cache for the run.

| Check | Expected |
| --- | --- |
| Switch between States/Territories, SA1, SA2, SA3, SA4, LGA, Electoral Divisions and Postal Areas; pan and zoom over populated areas. | All eight layers draw, including `CED_2021` under the Electoral Divisions (`ELB`) region type. |
| Click a region on each layer. Clear the filter between selections. | Correct region name/selection, boundary highlight and dataset search constrained by that region. |
| Select the representative region containing one known dataset from the fixture, then the non-adjacent region containing the other. | Each selection includes its own dataset and excludes the other. |
| Inspect the network, console and page's Content Security Policy (CSP). Optionally block `tiles.magda.io` in developer tools and repeat. | Boundary requests use the deployment API origin and `/api/v0/region-tiles/<layer>/<z>/<x>/<y>`; no requests to `tiles.magda.io`, no tile-related CSP errors, and the policy no longer lists `tiles.magda.io`. Empty ocean tiles need not have a body. |
| Inspect the map attribution. | “Boundaries © ABS” is visible alongside the basemap credit and links to the data licence details. |
| Request `/api/v0/region-tiles/catalog`, `/api/v0/region-tiles/health` and `/api/v0/region-tiles/_/metrics` through the default gateway. | Martin's operational endpoints are not exposed; no catalogue, health or metrics payload from Martin. |

### 3. Restart a completed indexer

After step 1 completes, record the indexer status and index count. Restart only the indexer, not OpenSearch:

```sh
kubectl rollout restart -n <namespace> deployment/indexer
kubectl rollout status -n <namespace> deployment/indexer
kubectl logs -n <namespace> deployment/indexer
```

Re-establish the port-forward if necessary. Expected: the indexer starts normally, `missingRegionTypes` is still `[]`, the region count is unchanged and logs show the region index is already complete without reloading every region file. Repeat a region selection to confirm spatial search still works.

### Additional qualification (disposable cluster)

- Interrupt a fresh region-index load by stopping the indexer while some types are still incomplete (verify using status/logs); keep OpenSearch. Restart it and check only unmarked types are loaded, the final count matches the expected count and status becomes `[]`.
- Repeat the map and network checks on a real deployment under a non-root `global.externalUrl` path. Verify the prefixed tile URLs and no tile-related CSP errors.

Do not delete or rebuild the region index in a shared production cluster for this test.

## Recorded results

### Observed against a real deployment

Implementation validation on **dev.magda.io, 27 December 2026**:

- All eight map layers drew and clicking a region selected it and filtered datasets.
- No requests to `tiles.magda.io` were observed; the ABS boundary credit was visible.
- All eight layers passed the browser check without tile-related CSP errors, and the CSP no longer lists `tiles.magda.io`.
- Martin's catalogue, health and metrics endpoints were not reachable through the default gateway routes.
- The complete index held 68,052 regions (10 region types); restarting the indexer did not reload the completed index.

These are the recorded observations from the implementation and follow-up validation, not a record that every assertion in the procedure above was individually verified. In particular, the two-dataset fixture assertion was not separately recorded for that deployment.

### Automated and other implementation evidence

- [RegionIndexLoaderSpec](../../../magda-int-test/src/test/scala/au/csiro/data61/magda/spatial/RegionIndexLoaderSpec.scala) exercises interrupted loads, recovery, retries, rejected regions and completion tracking against OpenSearch; see [#4095](https://github.com/magda-io/magda/pull/4095).
- [region-tiles-render.sh](../../../deploy/helm/magda-core/tests/region-tiles-render.sh) covers default routes, overrides, opt-out and sub-path template rendering. [#4093](https://github.com/magda-io/magda/pull/4093) also records browser checks using a local proxy to simulate a sub-path, before the electoral layer changed, and gateway operational-endpoint checks.

### Not yet qualified on a real deployment

- Interrupting the region indexer during an active load and recovering after restarting it (covered by automated tests).
- A real deployment under a non-root sub-path with the final data/configuration (Helm render coverage; earlier proxy simulation is not equivalent to this deployment test).

## Cleanup

Clear the region filter, remove any temporary test datasets, turn off browser request blocking/cache overrides and stop the port-forward. Leave the completed index intact.
