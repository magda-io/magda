import { randomUUID } from "node:crypto";
import { Command } from "commander";
import { clientFromProfile, MagdaClient } from "../client.js";
import { REGISTRY_RECORDS } from "../endpoints.js";
import { MgdApiError, UsageError } from "../errors.js";
import { note, printData, resolveMode } from "../output.js";
import { findExactOrganisations, findNearOrganisations } from "../orgLookup.js";
import { slugify } from "../orgNames.js";
import { buildOrganisationRecord, Organisation } from "../publisher.js";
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
            const name =
                (opts.name as string | undefined)?.trim() || slugify(title);
            if (!title || !name) {
                throw new UsageError("An organisation title is required.");
            }
            const client = await clientFromProfile();
            const duplicates = await exactMatches(client, [title, name]);
            if (duplicates.length) {
                const d = duplicates[0];
                throw new UsageError(
                    `An organisation named "${d.title}" already exists (${d.id}). ` +
                        `Use \`mgd publisher set --org ${d.id} <datasetId>\` instead.`,
                    "organisation-exists"
                );
            }
            const { matches: near, warnings } = await findNearOrganisations(
                client,
                title
            );
            warnings.forEach((w) => note(`Warning: ${w}`));
            const owner = await fetchOwner(client);
            const record = buildOrganisationRecord({
                id: randomUUID(),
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
}
