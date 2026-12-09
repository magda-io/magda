import { randomUUID } from "node:crypto";
import { Command } from "commander";
import { clientFromProfile, eventIdFrom, MagdaClient } from "../client.js";
import { REGISTRY_RECORDS, registryRecord } from "../endpoints.js";
import { MgdApiError, UsageError } from "../errors.js";
import { note, printData, resolveMode } from "../output.js";
import { findExactOrganisations, findNearOrganisations } from "../orgLookup.js";
import { slugify } from "../orgNames.js";
import {
    buildOrganisationRecord,
    getOrganisation,
    Organisation,
    publisherPatch
} from "../publisher.js";
import { bumpRecordVersion } from "../versionAspect.js";
import { suggestPublishers } from "../publisherSuggest.js";
import { fetchOwner } from "./dataset.js";

async function exactMatches(
    client: MagdaClient,
    texts: string[]
): Promise<Organisation[]> {
    const found = new Map<string, Organisation>();
    for (const text of new Set(texts)) {
        for (const o of await findExactOrganisations(client, text)) {
            found.set(o.id, o);
        }
    }
    return [...found.values()];
}

type SetResult =
    | {
          datasetId: string;
          ok: true;
          versionNumber?: number;
          unchanged?: true;
      }
    | { datasetId: string; ok: false; error: string };

/**
 * Assign `org` to one dataset: one record PATCH (both publisher fields
 * together), then a version bump, as for `dataset update`.
 */
async function setDatasetPublisher(
    client: MagdaClient,
    datasetId: string,
    org: Organisation,
    creatorId: string | undefined,
    replace: boolean
): Promise<SetResult> {
    try {
        const record = await client.json<any>(
            "GET",
            registryRecord(datasetId),
            {
                query: [
                    ["optionalAspect", "dataset-publisher"],
                    ["optionalAspect", "dcat-dataset-strings"]
                ]
            }
        );
        // Already set: write nothing, so no empty event or version.
        if (
            record?.aspects?.["dataset-publisher"]?.publisher === org.id &&
            record?.aspects?.["dcat-dataset-strings"]?.publisher === org.title
        ) {
            return { datasetId, ok: true, unchanged: true };
        }
        const current = record?.aspects?.["dataset-publisher"]?.publisher;
        if (current && current !== org.id && !replace) {
            return {
                datasetId,
                ok: false,
                error: `Dataset ${datasetId} already has publisher ${current}; pass --replace to change it.`
            };
        }
        const res = await client.request("PATCH", registryRecord(datasetId), {
            headers: { "content-type": "application/json" },
            body: JSON.stringify(publisherPatch(record, org))
        });
        const version = await bumpRecordVersion(client, datasetId, {
            eventId: eventIdFrom(res),
            now: new Date(),
            title: record?.aspects?.["dcat-dataset-strings"]?.title,
            creatorId,
            description: `Publisher set to ${org.title}`
        });
        return {
            datasetId,
            ok: true,
            ...(version ? { versionNumber: version.currentVersionNumber } : {})
        };
    } catch (e) {
        return {
            datasetId,
            ok: false,
            error: e instanceof Error ? e.message : String(e)
        };
    }
}

export function registerPublisherCommands(program: Command): void {
    const publisher = program
        .command("publisher")
        .description(
            "Find, create and assign dataset publishing organisations"
        );

    publisher
        .command("create <title>")
        .description(
            "Create a new site-wide publishing organisation (refuses an exact duplicate)"
        )
        .option("--name <slug>", "machine name (default: a slug of the title)")
        .option("--json", "output JSON")
        .action(async (title: string, opts) => {
            title = title.trim();
            if (!title) {
                throw new UsageError("An organisation title is required.");
            }
            const id = randomUUID();
            const client = await clientFromProfile();
            // Only the title decides a duplicate: it's what users see, and
            // what `suggest` checks.
            const duplicates = await exactMatches(client, [title]);
            if (duplicates.length) {
                const d = duplicates[0];
                throw new UsageError(
                    `An organisation titled "${d.title}" already exists (${d.id}). ` +
                        `Ask the user whether to use it instead; don't set it without asking.`,
                    "organisation-exists"
                );
            }
            // Organisation names aren't unique in the registry, but keep a
            // derived one distinct; an explicit --name must be free.
            const explicitName = (opts.name as string | undefined)?.trim();
            let name = explicitName || slugify(title);
            const nameTaken =
                !!name && (await exactMatches(client, [name])).length > 0;
            if (explicitName && nameTaken) {
                throw new UsageError(
                    `The organisation name "${explicitName}" is already used; choose another --name.`,
                    "organisation-name-exists"
                );
            }
            if (!name || nameTaken) {
                name = `${name || "org"}-${id.slice(0, 8)}`;
            }
            const { matches: near, warnings } = await findNearOrganisations(
                client,
                title
            );
            warnings.forEach((w) => note(`Warning: ${w}`));
            const owner = await fetchOwner(client);
            const record = buildOrganisationRecord({
                id,
                title,
                name,
                ownerId: owner?.id
            });
            try {
                await client.json("POST", REGISTRY_RECORDS, {
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify(record)
                });
            } catch (e) {
                if (e instanceof MgdApiError && e.status === 403) {
                    throw new MgdApiError(
                        "Permission denied: your account can't create organisations.",
                        e.status,
                        e.code,
                        "Choose an existing organisation, or ask an administrator to create one.",
                        e.outcome,
                        e.details
                    );
                }
                throw e;
            }
            const result = { id: record.id, title, name, near };
            if (resolveMode(opts) === "human") {
                process.stdout.write(record.id + "\n");
                note(`Created organisation "${title}" (${record.id}).`);
                if (near.length) {
                    note(
                        `Similar existing organisations: ${near
                            .map((o) => `${o.title} (${o.id})`)
                            .join(", ")}`
                    );
                }
            } else {
                printData("json", result);
            }
        });

    publisher
        .command("set <datasetIds...>")
        .description(
            "Set the publishing organisation of one or more datasets (both dataset-publisher and the DCAT publisher name)"
        )
        .requiredOption("--org <orgId>", "organisation record id")
        .option(
            "--replace",
            "also replace a different publisher a dataset already has"
        )
        .option("--json", "output JSON")
        .action(async (datasetIds: string[], opts) => {
            const client = await clientFromProfile();
            const org = await getOrganisation(client, opts.org);
            if (!org) {
                throw new UsageError(
                    `"${opts.org}" isn't an organisation you can read. Find one with \`mgd publisher suggest\`.`,
                    "not-an-organisation"
                );
            }
            const creatorId = (await fetchOwner(client))?.id;
            const results: SetResult[] = [];
            for (const id of datasetIds) {
                results.push(
                    await setDatasetPublisher(
                        client,
                        id,
                        org,
                        creatorId,
                        Boolean(opts.replace)
                    )
                );
            }
            if (resolveMode(opts) === "human") {
                for (const r of results) {
                    note(
                        r.ok
                            ? `Dataset ${r.datasetId}: publisher ${
                                  "unchanged" in r ? "is already" : "set to"
                              } "${org.title}".`
                            : `Dataset ${r.datasetId}: failed: ${r.error}`
                    );
                }
            } else {
                printData("json", { organisation: org, results });
            }
            const failed = results.filter((r) => !r.ok).length;
            if (failed) {
                throw new Error(
                    `${failed} of ${results.length} datasets weren't updated.`
                );
            }
        });

    publisher
        .command("suggest [datasetIds...]")
        .description(
            "Suggest publishing organisations for datasets (read-only): ranked existing organisations, whether you can create one, and exact/near matches for names"
        )
        .option(
            "--source <datasetId>",
            "a dataset this one derives from or replaces (repeatable)",
            collect,
            []
        )
        .option(
            "--name <text>",
            "a name the user stated or typed (repeatable)",
            collect,
            []
        )
        .option(
            "--hint <text>",
            "a name found in the data or metadata (repeatable)",
            collect,
            []
        )
        .option("--limit <n>", "most existing organisations to suggest", "3")
        .option("--json", "output JSON")
        .action(async (datasetIds: string[], opts) => {
            const limit = Number(opts.limit);
            if (!Number.isInteger(limit) || limit < 1) {
                throw new UsageError("--limit must be a positive integer.");
            }
            const client = await clientFromProfile();
            const result = await suggestPublishers(client, {
                datasetIds,
                sources: opts.source,
                names: opts.name,
                hints: opts.hint,
                limit,
                owner: await fetchOwner(client)
            });
            if (resolveMode(opts) !== "human") {
                printData("json", result);
                return;
            }
            for (const d of result.datasets) {
                process.stdout.write(
                    `dataset\t${d.id}\t${d.title}\tpublisher: ${
                        d.publisher ? d.publisher.title : "none"
                    }\n`
                );
            }
            for (const c of result.existing) {
                process.stdout.write(
                    `existing\t${c.id}\t${c.title}\t${c.reasons.join(",")}${
                        c.strong ? "\tstrong" : ""
                    }\n`
                );
            }
            for (const n of result.names) {
                process.stdout.write(
                    `name\t${n.name}\t${n.from}\texact: ${
                        n.exact ? n.exact.id : "none"
                    }\tnear: ${n.near.map((o) => o.id).join(",") || "none"}\n`
                );
            }
            note(
                `Can create organisations: ${
                    result.canCreate ? "yes" : "no"
                }. ` + `Site default: ${result.siteDefault?.title ?? "none"}.`
            );
            result.warnings.forEach((w) => note(`Warning: ${w}`));
        });
}

function collect(value: string, previous: string[]): string[] {
    return [...previous, value];
}
