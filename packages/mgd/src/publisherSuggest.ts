/**
 * `mgd publisher suggest` (#3905): gather and rank publishing-organisation
 * candidates for the agent's question card. Read-only: it never applies a
 * default or writes anything.
 */
import { MagdaClient } from "./client.js";
import {
    AUTH_BATCH_DECISION,
    orgUnit,
    REGISTRY_RECORDS,
    registryRecord
} from "./endpoints.js";
import {
    findExactOrganisations,
    findNearOrganisations,
    organisationsExist
} from "./orgLookup.js";
import {
    buildOrganisationRecord,
    getOrganisation,
    Organisation,
    organisationFromRecord,
    PublisherRef,
    resolvePublisher
} from "./publisher.js";
import { deriveSiteUrl } from "./recordBuilders.js";
import { aspectQueryPart } from "./orgNames.js";

/**
 * Why a candidate is offered: "name-match", "name-near", "site-default",
 * "source-publisher", "created-by-you", "recent:<count>", "hint-match",
 * "hint-near" or "org-unit-match". (A plain string: Prettier 2.0 can't parse
 * template literal types.)
 */
export type Reason = string;

export type HintReason =
    | "name-near"
    | "hint-match"
    | "hint-near"
    | "org-unit-match";

export interface Candidate extends Organisation {
    reasons: Reason[];
    strong: boolean;
}

export interface RankInput {
    /** Exact matches for names the user stated. */
    stated: Organisation[];
    siteDefault?: Organisation;
    /** Publishers of the datasets this one derives from or replaces. */
    sources: Organisation[];
    /** Organisations the user owns. */
    created: Organisation[];
    /** Publishers of the user's recent datasets, with how many use each. */
    recent: Array<{ org: Organisation; count: number }>;
    /** How many of the user's recent datasets have a publisher. */
    recentWithPublisher: number;
    /** Matches for names found in the data, the org unit, or near names. */
    hinted: Array<{ org: Organisation; reason: HintReason }>;
}

/**
 * Rank candidates in the design's order (stated name, site default, source
 * publisher, created by the user, recent publishers, hints), one row per
 * organisation with all its reasons. A recent publisher is strong only when
 * it's on every one of at least 3 recent datasets with a publisher.
 */
export function rankCandidates(input: RankInput, limit: number): Candidate[] {
    const rows = new Map<string, Candidate & { rank: number; order: number }>();
    let order = 0;
    const add = (
        org: Organisation,
        rank: number,
        reason: Reason,
        strong: boolean
    ) => {
        const row = rows.get(org.id);
        if (row) {
            if (!row.reasons.includes(reason)) row.reasons.push(reason);
            row.strong = row.strong || strong;
            if (rank < row.rank) {
                row.rank = rank;
                row.order = order++;
            }
            return;
        }
        rows.set(org.id, {
            ...org,
            reasons: [reason],
            strong,
            rank,
            order: order++
        });
    };
    input.stated.forEach((o) => add(o, 1, "name-match", true));
    if (input.siteDefault) add(input.siteDefault, 2, "site-default", true);
    input.sources.forEach((o) => add(o, 3, "source-publisher", true));
    input.created.forEach((o) => add(o, 4, "created-by-you", false));
    [...input.recent]
        .sort((a, b) => b.count - a.count)
        .forEach(({ org, count }) =>
            add(
                org,
                5,
                `recent:${count}`,
                input.recentWithPublisher >= 3 &&
                    count === input.recentWithPublisher
            )
        );
    input.hinted.forEach(({ org, reason }) => add(org, 6, reason, false));
    return [...rows.values()]
        .sort((a, b) => a.rank - b.rank || a.order - b.order)
        .slice(0, limit)
        .map(({ rank, order, ...row }) => row);
}

/**
 * The site's `defaultOrganizationId`, from the web server's
 * `/server-config.js`. `id` is absent when it isn't set; `warning` says why
 * it couldn't be read.
 */
export async function readSiteDefaultId(
    baseUrl: string
): Promise<{ id?: string; warning?: string }> {
    const url = deriveSiteUrl(baseUrl) + "server-config.js";
    const unreadable = {
        warning:
            "Couldn't read the site default organisation; not offering one."
    };
    try {
        const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
        if (!res.ok) return unreadable;
        const text = (await res.text()).trim();
        const match = /^window\.magda_server_config\s*=\s*([\s\S]*?);?$/.exec(
            text
        );
        if (!match) return unreadable;
        const config = JSON.parse(match[1]);
        const id = config?.defaultOrganizationId;
        return typeof id === "string" && id ? { id } : {};
    } catch {
        return unreadable;
    }
}

/**
 * Whether the user may create an organisation: a full decision on the record
 * `publisher create` would write. `undefined` when it couldn't be decided.
 */
export async function canCreateOrganisation(
    client: MagdaClient,
    ownerId: string | undefined
): Promise<boolean | undefined> {
    const record = buildOrganisationRecord({
        id: "00000000-0000-4000-8000-000000000000",
        title: "probe",
        name: "probe",
        ownerId
    });
    try {
        const result = await client.json<any>("POST", AUTH_BATCH_DECISION, {
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                operationUri: "object/record/create",
                items: [
                    {
                        object: {
                            record: {
                                id: record.id,
                                name: record.name,
                                ...record.aspects
                            }
                        }
                    }
                ]
            })
        });
        return Array.isArray(result?.results)
            ? result.results[0] === true
            : undefined;
    } catch {
        return undefined;
    }
}

export interface NameCheck {
    name: string;
    from: "name" | "hint" | "orgUnit";
    exact: Organisation | null;
    near: Organisation[];
}

export interface SuggestResult {
    datasets: Array<{
        id: string;
        title: string;
        publisher: PublisherRef;
        error?: string;
    }>;
    siteDefault: Organisation | null;
    canCreate: boolean;
    organisationsExist: boolean;
    existing: Candidate[];
    names: NameCheck[];
    orgUnitName: string | null;
    warnings: string[];
}

async function listOrganisations(
    client: MagdaClient,
    query: [string, string][]
): Promise<any[]> {
    const page = await client.json<any>("GET", REGISTRY_RECORDS, { query });
    return page?.records ?? [];
}

export async function suggestPublishers(
    client: MagdaClient,
    opts: {
        datasetIds: string[];
        sources: string[];
        names: string[];
        hints: string[];
        limit: number;
        owner?: { id?: string; orgUnitId?: string };
    }
): Promise<SuggestResult> {
    const warnings = new Set<string>();
    const owner = opts.owner;

    const datasets: SuggestResult["datasets"] = [];
    for (const id of opts.datasetIds) {
        try {
            const record = await client.json<any>("GET", registryRecord(id), {
                query: [
                    ["optionalAspect", "dataset-publisher"],
                    ["optionalAspect", "dcat-dataset-strings"]
                ]
            });
            datasets.push({
                id,
                title:
                    record?.aspects?.["dcat-dataset-strings"]?.title ||
                    record?.name ||
                    id,
                publisher: await resolvePublisher(
                    client,
                    record?.aspects?.["dataset-publisher"]?.publisher
                )
            });
        } catch (e) {
            datasets.push({
                id,
                title: id,
                publisher: null,
                error: e instanceof Error ? e.message : String(e)
            });
        }
    }

    let siteDefault: Organisation | null = null;
    const site = await readSiteDefaultId(client.opts.baseUrl);
    if (site.warning) warnings.add(site.warning);
    if (site.id) {
        siteDefault = (await getOrganisation(client, site.id)) ?? null;
        if (!siteDefault) {
            warnings.add(
                `The site default organisation (${site.id}) isn't an organisation you can read; not offering it.`
            );
        }
    }

    const decision = await canCreateOrganisation(client, owner?.id);
    if (decision === undefined) {
        warnings.add(
            "Couldn't check whether you can create organisations; not offering to create one."
        );
    }

    const sources: Organisation[] = [];
    for (const id of opts.sources) {
        try {
            const record = await client.json<any>("GET", registryRecord(id), {
                query: [["optionalAspect", "dataset-publisher"]]
            });
            const pid = record?.aspects?.["dataset-publisher"]?.publisher;
            const org = pid ? await getOrganisation(client, pid) : undefined;
            if (org) sources.push(org);
        } catch {
            warnings.add(`Couldn't read the source dataset ${id}.`);
        }
    }

    const created: Organisation[] = [];
    const recent: RankInput["recent"] = [];
    let recentWithPublisher = 0;
    if (owner?.id) {
        const ownerQuery: [string, string] = [
            "aspectQuery",
            `access-control.ownerId:${aspectQueryPart(owner.id)}`
        ];
        try {
            for (const r of await listOrganisations(client, [
                ["aspect", "organization-details"],
                ["aspect", "access-control"],
                ownerQuery,
                ["limit", "10"]
            ])) {
                const org = organisationFromRecord(r);
                if (org) created.push(org);
            }
        } catch {
            warnings.add("Couldn't list the organisations you created.");
        }
        try {
            const counts = new Map<string, number>();
            for (const r of await listOrganisations(client, [
                ["aspect", "dataset-publisher"],
                ["aspect", "access-control"],
                ownerQuery,
                ["orderBy", "dcat-dataset-strings.modified"],
                ["limit", "50"]
            ])) {
                const pid = r?.aspects?.["dataset-publisher"]?.publisher;
                if (typeof pid !== "string" || !pid) continue;
                recentWithPublisher++;
                counts.set(pid, (counts.get(pid) ?? 0) + 1);
            }
            const top = [...counts].sort((a, b) => b[1] - a[1]);
            for (const [pid, count] of top.slice(0, opts.limit)) {
                const org = await getOrganisation(client, pid);
                if (org) recent.push({ org, count });
            }
        } catch {
            warnings.add(
                "Couldn't read the publishers of your recent datasets."
            );
        }
    }

    let orgUnitName: string | null = null;
    if (owner?.orgUnitId) {
        try {
            const unit = await client.json<any>(
                "GET",
                orgUnit(owner.orgUnitId)
            );
            orgUnitName = typeof unit?.name === "string" ? unit.name : null;
        } catch {
            // An org unit name is only a hint.
        }
    }

    const toCheck: Array<{ name: string; from: NameCheck["from"] }> = [
        ...opts.names.map((name) => ({ name, from: "name" as const })),
        ...opts.hints.map((name) => ({ name, from: "hint" as const })),
        ...(orgUnitName
            ? [{ name: orgUnitName, from: "orgUnit" as const }]
            : [])
    ];
    const names: NameCheck[] = [];
    const stated: Organisation[] = [];
    const hinted: RankInput["hinted"] = [];
    for (const { name, from } of toCheck) {
        const exact = (await findExactOrganisations(client, name))[0] ?? null;
        const { matches: near, warnings: w } = await findNearOrganisations(
            client,
            name
        );
        w.forEach((x) => warnings.add(x));
        names.push({ name, from, exact, near });
        if (exact) {
            if (from === "name") stated.push(exact);
            else
                hinted.push({
                    org: exact,
                    reason: from === "orgUnit" ? "org-unit-match" : "hint-match"
                });
        }
        for (const org of near) {
            hinted.push({
                org,
                reason: from === "name" ? "name-near" : "hint-near"
            });
        }
    }

    return {
        datasets,
        siteDefault,
        canCreate: decision === true,
        organisationsExist: await organisationsExist(client).catch(() => true),
        existing: rankCandidates(
            {
                stated,
                siteDefault: siteDefault ?? undefined,
                sources,
                created,
                recent,
                recentWithPublisher,
                hinted
            },
            opts.limit
        ),
        names,
        orgUnitName,
        warnings: [...warnings]
    };
}
