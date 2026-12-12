import { matchPath } from "react-router-dom";

/** Agent UI visibility only; independent of legacy chatbot routes, context
 * extraction and strict untrusted catalogue-link validation. */
const agentChatbotPaths = [
    "/home",
    "/search",
    "/drafts",
    "/all-datasets",
    "/organisations",
    "/organisations/:organisationId",
    "/dataset/:datasetId",
    "/dataset/:datasetId/details",
    "/dataset/:datasetId/distribution/:distributionId",
    "/dataset/:datasetId/distribution/:distributionId/details",
    "/page/:pageId",
    "/error"
];

export function isAgentChatbotRoute(pathname: string): boolean {
    let path: string;
    try {
        // Match committed history paths without turning encoded slashes into
        // delimiters; tolerate trailing slashes from catalogue redirects.
        path = decodeURI(pathname).replace(/\/+$/, "") || "/";
    } catch (_) {
        return false;
    }
    if (matchPath(path, { path: "/dataset/(add|list|edit|draft|drafts)" }))
        return false;
    return !!matchPath(path, {
        path: agentChatbotPaths,
        exact: true,
        sensitive: true
    });
}
