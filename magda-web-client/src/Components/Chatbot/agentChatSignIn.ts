import { isAgentChatbotRoute } from "./agentChatbotRoutes";

/**
 * Where auth plugins return a visitor who signed in from the "Sign in to
 * chat" button. Under /sign-in-redirect, next to the general landing route.
 */
export const CHAT_SIGN_IN_REDIRECT_PATH = "/sign-in-redirect/chat-to-magda";

/**
 * The app path to return to after signing in: a page where the Chat to Magda
 * launcher appears, on this site. Unlike /sign-in-redirect it never accepts an
 * external URL, so the auth plugins' allowed external redirect domains do not
 * apply here.
 * @returns the path with its query, or undefined when it is not such a page.
 */
export function chatReturnPath(value: unknown): string | undefined {
    if (
        typeof value !== "string" ||
        value.length > 4096 ||
        !value.startsWith("/") ||
        value.startsWith("//") ||
        /[\\\u0000-\u001f\u007f]/.test(value)
    )
        return;
    let url: URL;
    try {
        url = new URL(value, "http://magda.invalid");
    } catch (_) {
        return;
    }
    if (url.origin !== "http://magda.invalid") return;
    if (!isAgentChatbotRoute(url.pathname)) return;
    return url.pathname + url.search;
}

/**
 * The landing route, with the page to return to. Auth plugins need the full
 * href (with any UI base path): pass it through `history.createHref`.
 */
export function chatSignInLocation(returnPath: string) {
    return {
        pathname: CHAT_SIGN_IN_REDIRECT_PATH,
        search: `?redirectTo=${encodeURIComponent(returnPath)}`
    };
}
