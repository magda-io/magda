export interface CataloguePageContext {
    datasetId?: string;
    distributionId?: string;
    organisationId?: string;
    searchQuery?: string;
    pageUrl?: string;
}

/** Read-only app-relative destinations only; never forward arbitrary URLs.
 * Keep in sync with the managed runtime resolver and test both boundaries.
 */
export function cataloguePath(input: unknown): string | undefined {
    if (
        typeof input !== "string" ||
        input.length > 4096 ||
        !input.startsWith("/") ||
        input.startsWith("//") ||
        /[\\\u0000-\u0020\u007f#]/.test(input)
    )
        return;
    const [path, query, ...extra] = input.split("?");
    if (extra.length) return;
    if (path === "/search") {
        if (query === undefined || query === "") return "/search";
        // URLSearchParams is forgiving of malformed escapes; reject them first.
        if (/%(?![0-9a-f]{2})/i.test(query)) return;
        try {
            decodeURIComponent(query.replace(/\+/g, " "));
        } catch (_) {
            return;
        }
        const params = new URLSearchParams(query);
        const keys = Array.from(params.keys());
        if (keys.length !== 1 || keys[0] !== "q") return;
        const q = params.get("q")!;
        if (q.length > 1000 || /[\u0000-\u001f\u007f]/.test(q)) return;
        return `/search?${new URLSearchParams({ q }).toString()}`;
    }
    if (query !== undefined) return;
    const parts = path.split("/").slice(1);
    if (
        !(
            parts.length === 2 &&
            ["dataset", "organisations"].includes(parts[0])
        ) &&
        !(
            parts.length === 4 &&
            parts[0] === "dataset" &&
            parts[2] === "distribution"
        )
    )
        return;
    const indices = parts.length === 4 ? [1, 3] : [1];
    for (const index of indices) {
        let id: string;
        try {
            id = decodeURIComponent(parts[index]);
        } catch (_) {
            return;
        }
        if (
            !id ||
            id.length > 512 ||
            /[/%\\\u0000-\u001f\u007f?#]/.test(id) ||
            id === "." ||
            id === ".." ||
            (index === 1 &&
                parts[0] === "dataset" &&
                ["add", "list", "edit", "draft", "drafts"].includes(
                    id.toLowerCase()
                ))
        )
            return;
        parts[index] = encodeURIComponent(id);
    }
    return `/${parts.join("/")}`;
}

/** history v4 decodes URI pathname characters (including spaces), while keeping
 * escaped separators. Canonicalize committed router segments separately from
 * raw, untrusted Markdown destinations. Never relax the link boundary for this.
 */
function committedPath(pathname: string): string | undefined {
    try {
        return (
            pathname
                .replace(/\/+$/, "")
                .split("/")
                .map((segment) =>
                    encodeURIComponent(decodeURIComponent(segment))
                )
                .join("/")
                // DatasetPage and DistributionPage redirect their base routes to
                // these read-only detail views. Keep the submitted reference URL
                // canonical without widening the untrusted link/runtime boundary.
                .replace(
                    /^(\/dataset\/[^/]+(?:\/distribution\/[^/]+)?)\/details$/,
                    "$1"
                )
        );
    } catch (_) {
        return;
    }
}

/** Only committed route IDs and explicitly public search terms, no raw HTML,
 * private query parameters, record bodies, credentials or stale Redux metadata.
 */
export function catalogueContext(
    location: { pathname: string; search: string },
    baseUrl: string
): CataloguePageContext | null {
    const routePath = committedPath(location.pathname);
    const queryValues = new URLSearchParams(location.search).getAll("q");
    if (routePath === "/search" && queryValues.length > 1) return null;
    const path = cataloguePath(
        routePath === "/search"
            ? `/search?${new URLSearchParams({
                  q: queryValues[0] || ""
              }).toString()}`
            : routePath
    );
    if (!path) return null;
    // Distribution history views can render an older record. The bounded
    // reference schema has no version, so do not mislabel that view as current.
    if (
        path.startsWith("/dataset/") &&
        new URLSearchParams(location.search).has("version")
    )
        return null;
    const parts = path.split("/");
    const pageUrl = `${baseUrl.replace(/\/+$/, "")}${path}`;
    if (path.startsWith("/search")) {
        return {
            searchQuery:
                new URLSearchParams(path.split("?")[1] || "").get("q") || "",
            pageUrl
        };
    }
    if (parts[1] === "organisations")
        return { organisationId: decodeURIComponent(parts[2]), pageUrl };
    return {
        datasetId: decodeURIComponent(parts[2]),
        ...(parts.length === 5
            ? { distributionId: decodeURIComponent(parts[4]) }
            : {}),
        pageUrl
    };
}

export function isChatbotRoute(pathname: string): boolean {
    const path = committedPath(pathname);
    return (
        !!path &&
        (["/home", "/search", "/drafts", "/all-datasets", "/error"].includes(
            path
        ) ||
            /^\/page\/[^/]+$/.test(path) ||
            path === "/organisations" ||
            !!cataloguePath(path))
    );
}
