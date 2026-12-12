import { matchPath } from "react-router-dom";

export type ChatbotMode = "legacy" | "agent";

interface ChatbotRouteOptions {
    path: string | string[];
    exact?: boolean;
    sensitive: boolean;
}

interface ChatbotPageRoute {
    path: string;
    exact?: boolean;
    /** Agent chat stays on the supported read-only views, rather than every
     * descendant accepted by the original legacy prefix routes. */
    agentPaths?: string[];
}

const dataset = "/dataset/:datasetId";
const distribution = `${dataset}/distribution/:distributionId`;

/** Common UI pages for both implementations, with explicit agent refinements.
 * Keep the original legacy order/patterns/exact flags; context extraction and
 * untrusted catalogue-link validation are separate. */
export const chatbotPageRoutes: readonly ChatbotPageRoute[] = [
    { path: "/home", exact: true },
    {
        path: "/organisations(/)*(.)*",
        agentPaths: ["/organisations", "/organisations/:organisationId"]
    },
    { path: "/search", exact: true },
    { path: "/drafts", exact: true },
    { path: "/all-datasets", exact: true },
    {
        path: distribution,
        agentPaths: [distribution, `${distribution}/details`]
    },
    { path: dataset, agentPaths: [dataset, `${dataset}/details`] },
    { path: "/page/:pageId" },
    { path: "/error", exact: true }
];

export function findChatbotRoute(
    pathname: string,
    mode: ChatbotMode
): ChatbotRouteOptions | undefined {
    let path = pathname;
    if (mode === "agent") {
        // history v4 already decodes ordinary URI characters. Accommodate direct
        // callers too, without treating encoded slashes as routing delimiters.
        try {
            path = decodeURI(pathname).replace(/\/+$/, "") || "/";
        } catch (_) {
            return undefined;
        }
        // These are application action routes, not dataset record views. Keep
        // legacy prefix coverage unchanged; only the agent has this exclusion.
        if (
            matchPath(path, {
                path: "/dataset/(add|list|edit|draft|drafts)",
                sensitive: false
            })
        )
            return undefined;
    }
    for (const route of chatbotPageRoutes) {
        const options = {
            path:
                mode === "agent" ? route.agentPaths || route.path : route.path,
            exact: mode === "agent" ? true : route.exact,
            sensitive: mode === "agent"
        };
        if (matchPath(path, options)) return options;
    }
    return undefined;
}

export function matchesChatbotRoute(
    pathname: string,
    mode: ChatbotMode
): boolean {
    return !!findChatbotRoute(pathname, mode);
}
