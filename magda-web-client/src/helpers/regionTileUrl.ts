/**
 * Region tile URL templates come from the search API's `region-types`
 * response. A template that starts with a single `/` is a path on the origin
 * of that API (e.g. `/api/v0/region-tiles/SA2_2021/{z}/{x}/{y}`), so it's
 * resolved against the URL the mapping was fetched from: not against the web
 * client's own origin or `<base>` tag, which can differ (e.g. a separate dev
 * UI). Absolute and other templates are left unchanged.
 *
 * The origin is prepended as a string, so the `{z}`, `{x}` and `{y}`
 * placeholders aren't percent-encoded.
 */
export function resolveRegionTileUrl(server: unknown, apiUrl: string): unknown {
    if (
        typeof server !== "string" ||
        !server.startsWith("/") ||
        server.startsWith("//")
    ) {
        return server;
    }
    let origin: string;
    try {
        origin = new URL(apiUrl).origin;
    } catch (e) {
        return server;
    }
    if (!origin || origin === "null") {
        return server;
    }
    return origin + server;
}

/**
 * Returns a copy of a `region-types` response with every region's `server`
 * resolved by `resolveRegionTileUrl`.
 */
export function resolveRegionMappingUrls<T extends { regionWmsMap?: any }>(
    json: T,
    apiUrl: string
): T {
    if (!json?.regionWmsMap || typeof json.regionWmsMap !== "object") {
        return json;
    }
    const regionWmsMap = {};
    Object.keys(json.regionWmsMap).forEach((key) => {
        const region = json.regionWmsMap[key];
        regionWmsMap[key] =
            region && typeof region === "object" && "server" in region
                ? {
                      ...region,
                      server: resolveRegionTileUrl(region.server, apiUrl)
                  }
                : region;
    });
    return { ...json, regionWmsMap };
}
