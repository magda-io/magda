import {
    agentChatSessionKey,
    forgetAgentChatSessions
} from "./agentChatSession";

describe("remembered Chat to Magda sessions", () => {
    it("forgets every user's remembered chat and nothing else", () => {
        sessionStorage.setItem(agentChatSessionKey("user-a"), "chat-a");
        sessionStorage.setItem(agentChatSessionKey("user-b"), "chat-b");
        sessionStorage.setItem("other", "kept");
        forgetAgentChatSessions();
        expect(
            sessionStorage.getItem(agentChatSessionKey("user-a"))
        ).toBeNull();
        expect(
            sessionStorage.getItem(agentChatSessionKey("user-b"))
        ).toBeNull();
        expect(sessionStorage.getItem("other")).toBe("kept");
    });
});
