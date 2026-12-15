/** Where Chat to Magda remembers each user's open chat in this tab. */
export const agentChatSessionKey = (userId: string) =>
    `magda.agent-chat.session.${userId}`;

/**
 * Forget every remembered chat in this tab. Signing out removes the
 * Workspace and its conversations, so none of them can be reopened.
 */
export function forgetAgentChatSessions() {
    try {
        for (const key of Object.keys(sessionStorage))
            if (key.startsWith(agentChatSessionKey("")))
                sessionStorage.removeItem(key);
    } catch (_) {
        /* optional storage */
    }
}
