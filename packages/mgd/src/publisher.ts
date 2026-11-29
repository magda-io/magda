import { MagdaClient } from "./client.js";
import { MgdApiError } from "./errors.js";
import { registryRecord } from "./endpoints.js";

/** A publishing organisation: a registry record with `organization-details`. */
export interface Organisation {
    id: string;
    title: string;
    name?: string;
}

/** A dataset's publisher, or `null` when it has none. */
export type PublisherRef = Organisation | null;

export function organisationFromRecord(record: any): Organisation | undefined {
    const details = record?.aspects?.["organization-details"];
    if (!record?.id || !details) return undefined;
    const title = details.title || details.name || record.name || record.id;
    const name = details.name || record.name;
    return { id: record.id, title, ...(name ? { name } : {}) };
}

/**
 * Read an organisation record. `undefined` when it doesn't exist, can't be
 * read, or isn't an organisation.
 */
export async function getOrganisation(
    client: MagdaClient,
    id: string
): Promise<Organisation | undefined> {
    try {
        const record = await client.json<any>("GET", registryRecord(id), {
            query: [["aspect", "organization-details"]]
        });
        return organisationFromRecord(record);
    } catch (e) {
        if (e instanceof MgdApiError && [400, 403, 404].includes(e.status)) {
            return undefined;
        }
        throw e;
    }
}

/** Resolve a `dataset-publisher.publisher` id to an organisation. */
export async function resolvePublisher(
    client: MagdaClient,
    publisherId: unknown
): Promise<PublisherRef> {
    if (typeof publisherId !== "string" || !publisherId) return null;
    return (
        (await getOrganisation(client, publisherId)) ?? {
            id: publisherId,
            title: publisherId
        }
    );
}

/** A dataset's current publisher (`null` when it has none). */
export async function readDatasetPublisher(
    client: MagdaClient,
    datasetId: string
): Promise<PublisherRef> {
    const record = await client.json<any>("GET", registryRecord(datasetId), {
        query: [["optionalAspect", "dataset-publisher"]]
    });
    return resolvePublisher(
        client,
        record?.aspects?.["dataset-publisher"]?.publisher
    );
}

/**
 * Like `readDatasetPublisher`, but `undefined` when it can't be read: the
 * command that wrote the dataset has succeeded and must not fail on this.
 */
export async function tryReadDatasetPublisher(
    client: MagdaClient,
    datasetId: string
): Promise<PublisherRef | undefined> {
    try {
        return await readDatasetPublisher(client, datasetId);
    } catch {
        return undefined;
    }
}

export function publisherNote(datasetId: string): string {
    return `Note: no publishing organisation is set. See \`mgd publisher suggest ${datasetId}\`.`;
}

/** `{ publisher }` for JSON output, or `{}` when it couldn't be read. */
export function publisherField(publisher: PublisherRef | undefined) {
    return publisher === undefined ? {} : { publisher };
}

/**
 * A new organisation record. It carries only `access-control.ownerId`: an
 * `orgUnitId` would hide it from the public and from other org units, so it
 * wouldn't be usable as a site-wide publisher. `ownerId` satisfies an
 * ownership-constrained create permission (e.g. Data Stewards).
 */
export function buildOrganisationRecord(args: {
    id: string;
    title: string;
    name: string;
    ownerId?: string;
}) {
    return {
        id: args.id,
        name: args.name,
        aspects: {
            "organization-details": { title: args.title, name: args.name },
            ...(args.ownerId
                ? { "access-control": { ownerId: args.ownerId } }
                : {})
        }
    };
}
