/**
 * Which storage bucket holds a site's dataset files (#3706).
 *
 * MAGDA's `global.defaultDatasetBucket` is a deployment setting, and the
 * `magda://storage-api/<datasetId>/<distId>/<file>` URLs in records don't name
 * the bucket. The web client reads it from the site's `/server-config.js`;
 * mgd does the same unless `--bucket`, `MGD_BUCKET` or the profile's `bucket`
 * says otherwise.
 */

/** magda's own default for `global.defaultDatasetBucket`. */
export const DATASETS_BUCKET_DEFAULT = "magda-datasets";

const SERVER_CONFIG_TIMEOUT_MS = 10_000;

/**
 * The site root for an API base URL: magda serves the API under `/api` and
 * `/server-config.js` at the root.
 */
export function siteRootUrl(baseUrl: string): string {
    return baseUrl.replace(/\/+$/, "").replace(/\/api$/, "");
}

/**
 * `defaultDatasetBucket` from a `/server-config.js` body
 * (`window.magda_server_config = {...};`), or undefined if it isn't there.
 */
export function parseServerConfigBucket(script: string): string | undefined {
    const start = script.indexOf("{");
    const end = script.lastIndexOf("}");
    if (start < 0 || end < start) return undefined;
    try {
        const bucket = JSON.parse(script.slice(start, end + 1))
            ?.defaultDatasetBucket;
        return typeof bucket === "string" && bucket.trim()
            ? bucket.trim()
            : undefined;
    } catch {
        return undefined;
    }
}

/**
 * Ask the site which bucket it stores dataset files in. Best effort: any
 * failure means "the site didn't say".
 */
export async function fetchSiteDatasetsBucket(
    baseUrl: string
): Promise<string | undefined> {
    try {
        const res = await fetch(`${siteRootUrl(baseUrl)}/server-config.js`, {
            signal: AbortSignal.timeout(SERVER_CONFIG_TIMEOUT_MS)
        });
        if (!res.ok) return undefined;
        return parseServerConfigBucket(await res.text());
    } catch {
        return undefined;
    }
}
