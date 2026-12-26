/**
 * Fixed limits of an S3 multipart upload, as this storage API applies them.
 * Reported in `GET /v0/storage/config` and the "initiate" response so clients
 * can plan an upload that will complete.
 */

/** The most parts one upload can have (S3's limit). */
export const MAX_PARTS = 10000;

/** The smallest part, except the last, an upload accepts (S3's limit). */
export const MIN_PART_SIZE = 5 * 1024 * 1024;

/**
 * The longest etag "complete" accepts. Part etags this API returns are 32
 * characters (an MD5 in hex); the margin allows other S3-compatible stores.
 */
export const MAX_ETAG_LENGTH = 128;

/**
 * The largest "complete" request body: a list of MAX_PARTS parts with etags
 * of MAX_ETAG_LENGTH characters is under 1.6 MB.
 */
export const COMPLETE_BODY_LIMIT = "2mb";

/**
 * Why a "complete" request's `parts` list can't be used, or undefined if it
 * can: at most MAX_PARTS entries, each with a whole partNumber from 1 to
 * MAX_PARTS (listed once) and a non-empty etag of at most MAX_ETAG_LENGTH
 * characters.
 */
export function invalidPartsReason(parts: unknown): string | undefined {
    if (!Array.isArray(parts) || !parts.length) {
        return "Request body must include a non-empty `parts` array.";
    }
    if (parts.length > MAX_PARTS) {
        return `An upload has at most ${MAX_PARTS} parts; the request lists ${parts.length}.`;
    }
    const seen = new Set<number>();
    for (const p of parts) {
        const partNumber = p?.partNumber;
        if (
            !Number.isInteger(partNumber) ||
            partNumber < 1 ||
            partNumber > MAX_PARTS
        ) {
            return `Each part's partNumber must be a whole number from 1 to ${MAX_PARTS}.`;
        }
        if (
            typeof p?.etag !== "string" ||
            !p.etag ||
            p.etag.length > MAX_ETAG_LENGTH
        ) {
            return `Each part's etag must be a non-empty string of at most ${MAX_ETAG_LENGTH} characters.`;
        }
        if (seen.has(partNumber)) {
            return `Part ${partNumber} is listed more than once.`;
        }
        seen.add(partNumber);
    }
    return undefined;
}
