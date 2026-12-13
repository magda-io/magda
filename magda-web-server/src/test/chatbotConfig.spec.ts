import { expect } from "chai";
import yargs from "yargs";
import getChatbotConfig, { chatbotOptions } from "../chatbotConfig.js";

function parseConfig(
    config: Record<string, unknown> = {},
    args: string[] = []
) {
    return yargs(args).options(chatbotOptions).config(config).parse();
}

describe("chatbot runtime configuration", () => {
    it("defaults both switches to false for existing non-Helm deployments", () => {
        expect(getChatbotConfig(parseConfig())).to.deep.equal({
            enableChatbot: false,
            useAgentWorkspaceForChatbot: false
        });
    });

    for (const master of [false, true]) {
        for (const selector of [false, true]) {
            for (const workspace of [false, true]) {
                it(`master=${master}, agent selector=${selector}, workspace=${workspace}`, () => {
                    const argv = parseConfig({
                        enableChatbot: master,
                        useAgentWorkspaceForChatbot: selector,
                        featureFlags: { agentWorkspace: workspace }
                    });
                    if (master && selector && !workspace) {
                        expect(() => getChatbotConfig(argv)).to.throw(
                            "require featureFlags.agentWorkspace=true"
                        );
                    } else {
                        expect(getChatbotConfig(argv)).to.deep.equal({
                            enableChatbot: master,
                            useAgentWorkspaceForChatbot: selector
                        });
                    }
                });
            }
        }
    }

    it("shows the sign-in prompt unless it is turned off", () => {
        expect(parseConfig().showChatbotSignInPrompt).to.equal(true);
        expect(
            parseConfig({ showChatbotSignInPrompt: false })
                .showChatbotSignInPrompt
        ).to.equal(false);
        expect(
            parseConfig({}, ["--showChatbotSignInPrompt=false"])
                .showChatbotSignInPrompt
        ).to.equal(false);
    });

    it("keeps omitted selector in legacy mode even with workspace enabled", () => {
        expect(
            getChatbotConfig(
                parseConfig({
                    enableChatbot: true,
                    featureFlags: { agentWorkspace: true }
                })
            )
        ).to.deep.equal({
            enableChatbot: true,
            useAgentWorkspaceForChatbot: false
        });
    });

    it("rejects missing workspace flag without falling back to local inference", () => {
        expect(() =>
            getChatbotConfig({
                enableChatbot: true,
                useAgentWorkspaceForChatbot: true
            })
        ).to.throw("global.agentWorkspace.enabled=true");
    });

    it("requires a boolean true workspace flag, not a truthy string", () => {
        expect(() =>
            getChatbotConfig({
                enableChatbot: true,
                useAgentWorkspaceForChatbot: true,
                featureFlags: { agentWorkspace: "false" }
            })
        ).to.throw("require featureFlags.agentWorkspace=true");
    });

    it("accepts explicit CLI opt-in and false override for rollback", () => {
        const config = {
            enableChatbot: true,
            useAgentWorkspaceForChatbot: true,
            featureFlags: { agentWorkspace: true }
        };
        expect(
            getChatbotConfig(
                parseConfig(config, ["--useAgentWorkspaceForChatbot=false"])
            )
        ).to.deep.equal({
            enableChatbot: true,
            useAgentWorkspaceForChatbot: false
        });
        expect(
            getChatbotConfig(
                parseConfig({ featureFlags: { agentWorkspace: true } }, [
                    "--enableChatbot",
                    "--useAgentWorkspaceForChatbot"
                ])
            )
        ).to.deep.equal({
            enableChatbot: true,
            useAgentWorkspaceForChatbot: true
        });
    });

    it("explicitly returns public JSON booleans without mutating legacy settings", () => {
        const config = {
            enableChatbot: true,
            featureFlags: { agentWorkspace: false },
            llmExtensionId: "custom-extension"
        };
        const before = JSON.stringify(config);
        const publicConfig = { ...config, ...getChatbotConfig(config) };
        expect(JSON.parse(JSON.stringify(publicConfig))).to.deep.equal({
            ...config,
            useAgentWorkspaceForChatbot: false
        });
        expect(JSON.stringify(config)).to.equal(before);
    });
});
