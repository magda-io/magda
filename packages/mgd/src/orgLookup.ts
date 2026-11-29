/**
 * Organisation lookups for `mgd publisher` (#3905). Exact matches come from
 * the registry; near matches combine the search API's fuzzy organisation
 * search with a registry prefilter on each significant word, which also finds
 * an organisation created too recently to be indexed. No full scan.
 */
import { MagdaClient } from "./client.js";
import { REGISTRY_RECORDS, SEARCH_ORGANISATIONS } from "./endpoints.js";
import {
    escapeLike,
    escapeRegex,
    isNearMatch,
    normaliseOrgName,
    significantTokens,
    similarity
} from "./orgNames.js";
import { Organisation, organisationFromRecord } from "./publisher.js";

export const SEARCH_UNAVAILABLE =
    "Organisation search is unavailable; near matches may be incomplete.";

async function queryOrganisations(
    client: MagdaClient,
    query: [string, string][]
): Promise<Organisation[]> {
    const page = await client.json<any>("GET", REGISTRY_RECORDS, {
        query: [["aspect", "organization-details"], ...query]
    });
    return ((page?.records ?? []) as any[])
        .map(organisationFromRecord)
        .filter((o): o is Organisation => Boolean(o));
}

/** Organisations whose title or name equals `text`, ignoring case. */
export async function findExactOrganisations(
    client: MagdaClient,
    text: string
): Promise<Organisation[]> {
    const value = escapeLike(text.trim());
    if (!value) return [];
    return queryOrganisations(client, [
        ["aspectOrQuery", `organization-details.title:?${value}`],
        ["aspectOrQuery", `organization-details.name:?${value}`],
        ["limit", "10"]
    ]);
}

/** Organisations whose names look like `text` but aren't equal to it. */
export async function findNearOrganisations(
    client: MagdaClient,
    text: string,
    opts: { limit?: number } = {}
): Promise<{ matches: Organisation[]; warnings: string[] }> {
    const warnings: string[] = [];
    const candidates = new Map<string, Organisation>();
    try {
        const result = await client.json<any>("GET", SEARCH_ORGANISATIONS, {
            query: { query: text, limit: 20 }
        });
        for (const o of (result?.organisations ?? []) as any[]) {
            const title = o?.name || o?.title;
            if (o?.identifier && title) {
                candidates.set(o.identifier, { id: o.identifier, title });
            }
        }
    } catch {
        warnings.push(SEARCH_UNAVAILABLE);
    }
    for (const token of significantTokens(text)) {
        const found = await queryOrganisations(client, [
            [
                "aspectQuery",
                `organization-details.title:~${escapeRegex(token)}`
            ],
            ["limit", "20"]
        ]);
        // Registry records are authoritative over the search index.
        for (const o of found) candidates.set(o.id, o);
    }
    const matches = [...candidates.values()]
        .filter((o) => isNearMatch(text, o.title))
        .filter(
            (o) => normaliseOrgName(o.name || "") !== normaliseOrgName(text)
        )
        .sort((a, b) => similarity(text, b.title) - similarity(text, a.title))
        .slice(0, opts.limit ?? 3);
    return { matches, warnings };
}

/** Whether the user can read at least one organisation. */
export async function organisationsExist(client: MagdaClient) {
    return (await queryOrganisations(client, [["limit", "1"]])).length > 0;
}
