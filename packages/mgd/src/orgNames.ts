/**
 * Pure helpers for comparing organisation names (#3905): normalising,
 * near-duplicate detection, slugs and query escaping.
 */

const STOPWORDS = new Set([
    "and",
    "of",
    "for",
    "the",
    "department",
    "office",
    "group",
    "pty",
    "ltd",
    "inc"
]);

export function normaliseOrgName(s: string): string {
    return s
        .toLowerCase()
        .replace(/&/g, " and ")
        .replace(/[^\p{L}\p{N}\s]+/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/^the /, "");
}

function tokens(s: string): string[] {
    const normalised = normaliseOrgName(s);
    return normalised ? normalised.split(" ") : [];
}

function levenshtein(a: string, b: string): number {
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const cur = [i];
        for (let j = 1; j <= b.length; j++) {
            cur[j] = Math.min(
                prev[j] + 1,
                cur[j - 1] + 1,
                prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
            );
        }
        prev = cur;
    }
    return prev[b.length];
}

/**
 * Whether two different names look like the same organisation: a small
 * edit distance (a typo), or one name's words all appearing in the other's
 * with at least two meaningful words in common (an extra word). Names that
 * are equal after normalising are an exact match, not a near one.
 */
export function isNearMatch(a: string, b: string): boolean {
    const x = normaliseOrgName(a);
    const y = normaliseOrgName(b);
    if (!x || !y || x === y) return false;
    if (1 - levenshtein(x, y) / Math.max(x.length, y.length) >= 0.85) {
        return true;
    }
    const [small, large] =
        tokens(x).length <= tokens(y).length
            ? [new Set(tokens(x)), new Set(tokens(y))]
            : [new Set(tokens(y)), new Set(tokens(x))];
    const shared = [...small].filter((t) => large.has(t));
    return (
        shared.length === small.size &&
        shared.filter((t) => !STOPWORDS.has(t)).length >= 2
    );
}

/** The similarity used to order near matches (1 is identical). */
export function similarity(a: string, b: string): number {
    const x = normaliseOrgName(a);
    const y = normaliseOrgName(b);
    if (!x || !y) return 0;
    return 1 - levenshtein(x, y) / Math.max(x.length, y.length);
}

export function slugify(title: string): string {
    return normaliseOrgName(title)
        .replace(/\s+/g, "-")
        .replace(/[^a-z0-9-]/g, "")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "");
}

/** Words worth searching for: at least 4 characters and not a stopword. */
export function significantTokens(s: string): string[] {
    return tokens(s).filter((t) => t.length >= 4 && !STOPWORDS.has(t));
}

export function escapeRegex(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Escape `%`, `_` and `\` so a registry `:?` (ILIKE) lookup is exact. */
export function escapeLike(s: string): string {
    return s.replace(/[\\%_]/g, "\\$&");
}

/**
 * Encode an `aspectQuery` path or value for the registry, which splits the
 * query at its last operator and then URL-decodes each part a second time
 * (`AspectQuery.parse`). As the web client does, form-encode the part here;
 * the HTTP query encoding is added on top. Without this, a `:` splits the
 * query in the wrong place, `+` becomes a space, and `%` fails to decode.
 */
export function aspectQueryPart(s: string): string {
    return encodeURIComponent(s)
        .replace(/%20/g, "+")
        .replace(/[!~'()]/g, (c) => "%" + c.charCodeAt(0).toString(16));
}
