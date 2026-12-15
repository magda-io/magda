export const chatbotOptions = {
    enableChatbot: {
        describe: "Whether or not enable chatbot feature (master switch).",
        default: false,
        type: "boolean" as const
    },
    useAgentWorkspaceForChatbot: {
        describe:
            "Use Agent Workspace instead of browser-local WebLLM for Chat to Magda. " +
            "Requires enableChatbot and featureFlags.agentWorkspace; no automatic fallback.",
        default: false,
        type: "boolean" as const
    },
    showChatbotSignInButton: {
        describe:
            "In the Agent Workspace-backed Chat to Magda, show signed-out visitors a " +
            '"Sign in to Chat to Magda" button on the pages where the launcher appears.',
        default: true,
        type: "boolean" as const
    }
};

/**
 * Resolve the public chatbot selector and reject an unusable deployment before
 * listening. Helm derives featureFlags.agentWorkspace from global.agentWorkspace.enabled;
 * non-Helm operators must supply the same existing feature flag themselves.
 * The selector is inert while the master switch is off.
 */
export default function getChatbotConfig(config: {
    enableChatbot?: boolean;
    useAgentWorkspaceForChatbot?: boolean;
    featureFlags?: unknown;
}) {
    const enableChatbot = config.enableChatbot === true;
    const useAgentWorkspaceForChatbot =
        config.useAgentWorkspaceForChatbot === true;
    const agentWorkspaceEnabled =
        typeof config.featureFlags === "object" &&
        config.featureFlags !== null &&
        "agentWorkspace" in config.featureFlags &&
        config.featureFlags.agentWorkspace === true;

    if (
        enableChatbot &&
        useAgentWorkspaceForChatbot &&
        !agentWorkspaceEnabled
    ) {
        throw new Error(
            "Invalid chatbot configuration: enableChatbot=true and " +
                "useAgentWorkspaceForChatbot=true require featureFlags.agentWorkspace=true " +
                "(Helm: global.agentWorkspace.enabled=true). " +
                "Enable Agent Workspace or set useAgentWorkspaceForChatbot=false to use legacy WebLLM."
        );
    }

    return { enableChatbot, useAgentWorkspaceForChatbot };
}
