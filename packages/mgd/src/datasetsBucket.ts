/**
 * Which storage bucket holds a site's dataset files (#3706).
 *
 * MAGDA's `global.defaultDatasetBucket` is a deployment setting, and the
 * `magda://storage-api/<datasetId>/<distId>/<file>` URLs in records don't name
 * the bucket. Unless `--bucket`, `MGD_BUCKET` or the profile's `bucket` says
 * otherwise, mgd asks the storage API (`GET /v0/storage/config`). A storage
 * API too old to have that endpoint answers 404: mgd then reads the site's
 * `/server-config.js`, as the web client does.
 */
import { MgdApiError } from "./errors.js";
import { note } from "./output.js";
import type { MagdaClient } from "./client.js";

/** What mgd uses from `GET /v0/storage/config`. */
export interface StorageConfig {
    defaultDatasetBucket?: string;
    /** Buckets the storage API creates on startup; not every bucket. */
    defaultBuckets?: string[];
    /** Largest single-request upload body. */
    uploadLimitBytes?: number;
    recommendedPartSizeBytes?: number;
    maxPartSizeBytes?: number;
    /** Smallest part, except the last, of a multipart upload. */
    minPartSizeBytes?: number;
    /** Most parts of a multipart upload; older storage APIs don't say. */
    maxParts?: number;
}

function positiveInteger(value: unknown): number | undefined {
    return Number.isSafeInteger(value) && (value as number) > 0
        ? (value as number)
        : undefined;
}

/** magda's own default for `global.defaultDatasetBucket`. */
export const DATASETS_BUCKET_DEFAULT = "magda-datasets";

/** How long mgd waits for the site to say which bucket it uses. */
export const SITE_CONFIG_TIMEOUT_MS = 10_000;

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
    const bucket = parseServerConfig(script)?.defaultDatasetBucket;
    return typeof bucket === "string" && bucket.trim()
        ? bucket.trim()
        : undefined;
}

/**
 * The object a `/server-config.js` body assigns to
 * `window.magda_server_config`, or undefined if `script` isn't one.
 */
function parseServerConfig(
    script: string
): Record<string, unknown> | undefined {
    const start = script.indexOf("{");
    const end = script.lastIndexOf("}");
    if (!/magda_server_config/.test(script) || start < 0 || end < start)
        return undefined;
    try {
        const config = JSON.parse(script.slice(start, end + 1));
        return config && typeof config === "object" && !Array.isArray(config)
            ? config
            : undefined;
    } catch {
        return undefined;
    }
}

/** The fields mgd uses from a `GET /v0/storage/config` response body. */
export function parseStorageConfig(body: unknown): StorageConfig | undefined {
    if (!body || typeof body !== "object" || Array.isArray(body))
        return undefined;
    const config = body as Record<string, unknown>;
    const { defaultDatasetBucket, defaultBuckets } = config;
    const sizes: Partial<StorageConfig> = {};
    for (const key of [
        "uploadLimitBytes",
        "recommendedPartSizeBytes",
        "maxPartSizeBytes",
        "minPartSizeBytes",
        "maxParts"
    ] as const) {
        const value = positiveInteger(config[key]);
        if (value !== undefined) sizes[key] = value;
    }
    return {
        ...sizes,
        ...(typeof defaultDatasetBucket === "string" &&
        defaultDatasetBucket.trim()
            ? { defaultDatasetBucket: defaultDatasetBucket.trim() }
            : {}),
        ...(Array.isArray(defaultBuckets)
            ? {
                  defaultBuckets: defaultBuckets.filter(
                      (b): b is string => typeof b === "string" && !!b
                  )
              }
            : {})
    };
}

/**
 * Run a storage request on `bucket`. If the storage API refuses it (400, 403
 * or 404) and `bucket` isn't one the site uses, say which bucket the site
 * keeps dataset files in: a wrong bucket otherwise looks like a credentials or
 * permission problem.
 */
export async function withBucketHint<T>(
    client: MagdaClient,
    bucket: string,
    action: () => Promise<T>
): Promise<T> {
    try {
        return await action();
    } catch (e) {
        if (!(e instanceof MgdApiError) || ![400, 403, 404].includes(e.status))
            throw e;
        const hint = await bucketHint(client, bucket);
        if (!hint) throw e;
        throw new MgdApiError(
            e.message,
            e.status,
            e.code,
            e.hint ? `${e.hint} ${hint}` : hint,
            e.outcome,
            e.details
        );
    }
}

async function bucketHint(
    client: MagdaClient,
    bucket: string
): Promise<string | undefined> {
    let config: StorageConfig | undefined;
    try {
        config = await client.storageConfig();
    } catch {
        return undefined;
    }
    const siteBucket = config?.defaultDatasetBucket;
    if (!siteBucket || siteBucket === bucket) return undefined;
    const others = (config?.defaultBuckets ?? []).filter(
        (b) => b !== siteBucket
    );
    if (others.includes(bucket)) return undefined;
    return (
        `This site keeps dataset files in bucket "${siteBucket}"` +
        (others.length ? ` (it also creates: ${others.join(", ")})` : "") +
        `, not "${bucket}". Check --bucket, MGD_BUCKET and the profile's bucket.`
    );
}

/**
 * Warn when a dataset file is stored in a bucket other than the one the site
 * reports. Records don't name the bucket, so the web client (and mgd without
 * the same override) would look for the file in the site's bucket.
 */
export async function warnIfNotSiteBucket(
    client: MagdaClient,
    bucket: string
): Promise<void> {
    let siteBucket: string | undefined;
    try {
        siteBucket = (await client.storageConfig())?.defaultDatasetBucket;
    } catch {
        return;
    }
    if (!siteBucket || siteBucket === bucket) return;
    note(
        `Warning: storing the file in bucket "${bucket}", but this site serves dataset files from "${siteBucket}". ` +
            `Records don't name the bucket, so the web client won't be able to download it. ` +
            `Unless that's intended, drop --bucket, MGD_BUCKET or the profile's bucket; ` +
            `to store a file in another bucket on purpose, use \`mgd file upload\`.`
    );
}

/**
 * Ask an older site's web server (`/server-config.js`) which bucket it stores
 * dataset files in. Undefined means the site doesn't say: no such file (404),
 * or a configuration without the bucket. A failure to read it is an error, as
 * guessing could pick the wrong bucket on a site with its own.
 */
export async function fetchSiteDatasetsBucket(
    baseUrl: string
): Promise<string | undefined> {
    const url = `${siteRootUrl(baseUrl)}/server-config.js`;
    const hint =
        "mgd asks the site which bucket holds dataset files. " +
        "Pass --bucket or set MGD_BUCKET to name it yourself.";
    let script: string;
    try {
        const res = await fetch(url, {
            signal: AbortSignal.timeout(SITE_CONFIG_TIMEOUT_MS)
        });
        if (res.status === 404) return undefined;
        if (!res.ok) {
            throw new MgdApiError(
                `Could not read the site's configuration (${url}): ${res.status} ${res.statusText}`,
                res.status,
                "site-config-unavailable",
                hint
            );
        }
        script = await res.text();
    } catch (e) {
        if (e instanceof MgdApiError) throw e;
        throw new MgdApiError(
            `Could not read the site's configuration (${url}): ${
                (e as Error).message
            }`,
            0,
            "network-error",
            hint
        );
    }
    if (!parseServerConfig(script)) {
        throw new MgdApiError(
            `The site's configuration (${url}) isn't valid: it isn't a magda server-config.js.`,
            200,
            "invalid-site-config",
            hint
        );
    }
    return parseServerConfigBucket(script);
}
