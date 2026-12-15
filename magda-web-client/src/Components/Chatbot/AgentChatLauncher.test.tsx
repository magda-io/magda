import React from "react";
import { createRoot, Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { Router } from "react-router-dom";
import { createMemoryHistory } from "history";
import { useSelector } from "react-redux";
import { config } from "../../config";
import AgentChatLauncher from "./AgentChatLauncher";

jest.mock("react", () =>
    jest.requireActual(
        require.resolve("react", { paths: [require.resolve("react-dom")] })
    )
);
jest.mock("react-redux", () => ({ useSelector: jest.fn() }));
jest.mock("../../config", () => ({
    config: {
        enableChatbot: true,
        useAgentWorkspaceForChatbot: true,
        showChatbotSignInButton: true,
        featureFlags: { agentWorkspace: true }
    }
}));
jest.mock("../Settings/agentWorkspaceAccess", () => ({
    canAccessAgentWorkspace: (user: any) =>
        !!user?.id && user.workspaceAccess === true
}));
jest.mock("rsuite/ButtonToolbar", () => ({ children, ...props }: any) => (
    <div {...props}>{children}</div>
));
jest.mock(
    "rsuite/IconButton",
    () => ({ children, icon, appearance, ...props }: any) => (
        <button {...props}>{children}</button>
    )
);
jest.mock("rsuite/Loader", () => ({ content }: any) => <div>{content}</div>);
const mockOpenings = new Set<any>();
jest.mock("./AgentChatBox", () => ({
    __esModule: true,
    default: ({ userId, onClose, openingPreparation }: any) => {
        mockOpenings.add(openingPreparation);
        return (
            <section>
                <iframe
                    title="Test agent runtime"
                    src={`about:blank#${userId}`}
                />
                <button onClick={onClose}>Close agent drawer</button>
            </section>
        );
    }
}));

describe("Agent Chat stable launcher ownership and access", () => {
    let container: HTMLDivElement;
    let root: Root;
    let history: ReturnType<typeof createMemoryHistory>;
    let state: any;
    const render = () =>
        act(() =>
            root.render(
                <Router history={history}>
                    <AgentChatLauncher />
                </Router>
            )
        );
    const flush = () =>
        act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });
    const click = (text: string) =>
        act(() => {
            Array.from(container.querySelectorAll("button"))
                .find((button) => button.textContent === text)!
                .dispatchEvent(new MouseEvent("click", { bubbles: true }));
        });
    const frame = () => container.querySelector("iframe");
    // The launcher's exact label; "Sign in to Chat to Magda" also contains it.
    const launcher = () =>
        Array.from(container.querySelectorAll("button")).some(
            (button) => button.textContent === "Chat to Magda"
        );
    beforeAll(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    });
    beforeEach(() => {
        jest.clearAllMocks();
        mockOpenings.clear();
        sessionStorage.clear();
        config.enableChatbot = true;
        config.useAgentWorkspaceForChatbot = true;
        config.featureFlags.agentWorkspace = true;
        config.showChatbotSignInButton = true;
        state = {
            userManagement: {
                user: { id: "user-a", workspaceAccess: true },
                isSigningOut: false
            }
        };
        (useSelector as jest.Mock).mockImplementation((selector) =>
            selector(state)
        );
        history = createMemoryHistory({ initialEntries: ["/home"] });
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
    });

    it("does not mount a runtime until intentional launcher activation", async () => {
        render();
        await flush();
        expect(frame()).toBeNull();
        act(() => history.push("/dataset/first"));
        act(() => history.push("/dataset/first/details?q="));
        expect(launcher()).toBe(true);
        expect(frame()).toBeNull();
        click("Chat to Magda");
        await flush();
        expect(frame()).not.toBeNull();
    });

    it("offers the launcher on the real dataset/distribution redirects without preparing a workspace", async () => {
        render();
        for (const path of [
            "/dataset/first",
            "/dataset/first/details?q=",
            "/dataset/first/distribution/file",
            "/dataset/first/distribution/file/details?q=",
            "/dataset/first/distribution/file/details?q=&version=0"
        ]) {
            act(() => history.push(path));
            await flush();
            expect(launcher()).toBe(true);
            expect(frame()).toBeNull();
            expect(mockOpenings.size).toBe(0);
        }
    });

    it("creates one intent per actual closed-to-open click, never while already open", async () => {
        render();
        expect(mockOpenings.size).toBe(0);
        click("Chat to Magda");
        click("Chat to Magda");
        await flush();
        expect(mockOpenings.size).toBe(1);
        const first = Array.from(mockOpenings)[0];
        first.acceptStatus("READY");
        render();
        click("Chat to Magda");
        act(() => history.push("/dataset/second"));
        act(() => history.push("/dataset/second/details?q="));
        act(() => document.dispatchEvent(new Event("visibilitychange")));
        await flush();
        expect(mockOpenings.size).toBe(1);
        click("Close agent drawer");
        expect(first.pending).toBe(false);
        click("Chat to Magda");
        await flush();
        expect(mockOpenings.size).toBe(2);
        expect(Array.from(mockOpenings)[1].pending).toBe(true);
    });

    it.each(["revocation", "logout", "identity", "navigation", "unmount"])(
        "invalidates an unused opening on %s without transferring it to another surface",
        async (reason) => {
            render();
            click("Chat to Magda");
            await flush();
            const original = Array.from(mockOpenings)[0];
            expect(original.pending).toBe(true);
            if (reason === "revocation")
                state.userManagement.user.workspaceAccess = false;
            if (reason === "logout") state.userManagement.isSigningOut = true;
            if (reason === "identity")
                state.userManagement.user = {
                    id: "user-b",
                    workspaceAccess: true
                };
            if (reason === "navigation")
                act(() => history.push("/settings/agent-workspace"));
            if (reason === "unmount") {
                act(() => root.unmount());
                root = createRoot(container);
            } else render();
            await flush();
            expect(original.pending).toBe(false);
            expect(frame()).toBeNull();
            expect(mockOpenings.size).toBe(1);
        }
    );

    it("keeps the same open drawer through home/search/dataset/distribution and back-forward", async () => {
        render();
        click("Chat to Magda");
        await flush();
        const original = frame();
        for (const path of [
            "/search?q=water",
            "/dataset/first",
            "/dataset/first/details?q=",
            "/dataset/second/distribution/file",
            "/dataset/second/distribution/file/details?q=",
            "/dataset/second/distribution/file/details?q=&version=0",
            "/dataset/with%20space/distribution/file%20name",
            "/organisations/org",
            "/home"
        ]) {
            act(() => history.push(path));
            expect(frame()).toBe(original);
        }
        act(() => history.goBack());
        expect(frame()).toBe(original);
        act(() => history.goForward());
        expect(frame()).toBe(original);
    });

    it.each(["master", "selector", "workspace", "anonymous", "denied"])(
        "does not offer agent chat when %s access is unavailable",
        async (condition) => {
            if (condition === "master") config.enableChatbot = false;
            if (condition === "selector")
                config.useAgentWorkspaceForChatbot = false;
            if (condition === "workspace")
                config.featureFlags.agentWorkspace = false;
            if (condition === "anonymous")
                state.userManagement.user = undefined;
            if (condition === "denied")
                state.userManagement.user.workspaceAccess = false;
            render();
            await flush();
            expect(launcher()).toBe(false);
            expect(frame()).toBeNull();
        }
    );

    describe("signed-out visitors", () => {
        beforeEach(() => {
            state.userManagement.user = { id: "" };
        });

        it("offers Sign in to Chat to Magda and returns to the same page after signing in", async () => {
            history.push("/search?q=water");
            render();
            await flush();
            expect(container.textContent).toContain("Sign in to Chat to Magda");
            click("Sign in to Chat to Magda");
            expect(history.location.pathname).toBe("/account");
            expect(history.location.state).toEqual({
                redirectTo:
                    "/sign-in-redirect/chat-to-magda?redirectTo=%2Fsearch%3Fq%3Dwater"
            });
            expect(frame()).toBeNull();
            expect(mockOpenings.size).toBe(0);
        });

        it.each(["setting", "route", "loading", "signing-out", "master"])(
            "shows no sign-in button when %s rules it out",
            async (condition) => {
                if (condition === "setting")
                    config.showChatbotSignInButton = false;
                if (condition === "route")
                    history.push("/settings/agent-workspace");
                if (condition === "loading")
                    state.userManagement.isFetchingWhoAmI = true;
                if (condition === "signing-out")
                    state.userManagement.isSigningOut = true;
                if (condition === "master") config.enableChatbot = false;
                render();
                await flush();
                expect(container.textContent).not.toContain(
                    "Sign in to Chat to Magda"
                );
            }
        );

        it("replaces the sign-in button with the launcher once signed in", async () => {
            render();
            await flush();
            expect(container.textContent).toContain("Sign in to Chat to Magda");
            state.userManagement.user = { id: "user-a", workspaceAccess: true };
            render();
            await flush();
            expect(container.textContent).not.toContain(
                "Sign in to Chat to Magda"
            );
            expect(launcher()).toBe(true);
            expect(frame()).toBeNull();
        });
    });

    it("immediately disconnects and clears selection on logout without reopening after sign-in", async () => {
        sessionStorage.setItem("magda.agent-chat.session.user-a", "session-a");
        render();
        click("Chat to Magda");
        await flush();
        expect(frame()).not.toBeNull();
        state.userManagement.isSigningOut = true;
        render();
        expect(frame()).toBeNull();
        expect(
            sessionStorage.getItem("magda.agent-chat.session.user-a")
        ).toBeNull();
        state.userManagement.isSigningOut = false;
        render();
        await flush();
        expect(frame()).toBeNull();
    });

    it("disconnects on permission revocation, user change and unsupported routes", async () => {
        render();
        click("Chat to Magda");
        await flush();
        state.userManagement.user.workspaceAccess = false;
        render();
        expect(frame()).toBeNull();
        state.userManagement.user = { id: "user-b", workspaceAccess: true };
        render();
        await flush();
        expect(frame()).toBeNull();
        click("Chat to Magda");
        await flush();
        expect(frame()).not.toBeNull();
        act(() => history.push("/settings/agent-workspace"));
        expect(frame()).toBeNull();
        act(() => history.push("/home"));
        await flush();
        expect(frame()).toBeNull();
    });

    it("an explicitly closed drawer stays disconnected across catalogue navigation", async () => {
        render();
        click("Chat to Magda");
        await flush();
        click("Close agent drawer");
        expect(frame()).toBeNull();
        act(() => history.push("/dataset/first"));
        await flush();
        expect(frame()).toBeNull();
    });
});
