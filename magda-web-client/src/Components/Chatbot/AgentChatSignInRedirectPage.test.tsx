import React from "react";
import { createRoot, Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { Route, Router, Switch } from "react-router-dom";
import { createMemoryHistory } from "history";
import { useSelector } from "react-redux";
import { config } from "../../config";
import AgentChatSignInRedirectPage from "./AgentChatSignInRedirectPage";
import { chatReturnPath, chatSignInLocation } from "./agentChatSignIn";
import { checkModelAccess } from "../Settings/NoModelAccessNotice";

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
        featureFlags: { agentWorkspace: true }
    }
}));
jest.mock("../Settings/agentWorkspaceAccess", () => ({
    canAccessAgentWorkspace: (user: any) =>
        !!user?.id && user.workspaceAccess === true
}));
jest.mock("../Settings/NoModelAccessNotice", () => ({
    checkModelAccess: jest.fn(),
    NoAccessHelpContent: ({ help }: any) => (
        <p>{help?.text || "Please contact system admin for access."}</p>
    )
}));
jest.mock("rsuite/Loader", () => ({ content }: any) => <div>{content}</div>);
jest.mock("rsuite/Message", () => ({ children }: any) => (
    <div role="alert">{children}</div>
));

describe("chat sign-in return path", () => {
    it.each([
        ["/search?q=water", "/search?q=water"],
        ["/dataset/a%3Ab/distribution/f", "/dataset/a%3Ab/distribution/f"],
        ["/organisations/org-1", "/organisations/org-1"],
        ["/home", "/home"],
        ["/search/../dataset/x", "/dataset/x"],
        ["/search?q=a#frag", "/search?q=a"]
    ])("returns to the chat page %s", (value, expected) =>
        expect(chatReturnPath(value)).toBe(expected)
    );
    it.each([
        undefined,
        "",
        "search",
        "//evil.test/search",
        "https://evil.test/search",
        "/\\evil.test",
        "/settings/agent-workspace",
        "/account",
        "/dataset/add",
        "/dataset/../settings",
        "/search?q=a\u0000b",
        "/search?q=" + "a".repeat(4096)
    ])("refuses %s", (value) => expect(chatReturnPath(value)).toBeUndefined());
    it("encodes the page into the landing route", () =>
        expect(chatSignInLocation("/search?q=a&b")).toEqual({
            pathname: "/sign-in-redirect/chat-to-magda",
            search: "?redirectTo=%2Fsearch%3Fq%3Da%26b"
        }));
});

describe("chat sign-in landing page", () => {
    let container: HTMLDivElement;
    let root: Root;
    let history: ReturnType<typeof createMemoryHistory>;
    let state: any;
    const render = (url: string) => {
        history = createMemoryHistory({ initialEntries: [url] });
        act(() =>
            root.render(
                <Router history={history}>
                    <Switch>
                        <Route
                            path="/sign-in-redirect/chat-to-magda"
                            component={AgentChatSignInRedirectPage}
                        />
                        <Route render={() => <p>Elsewhere</p>} />
                    </Switch>
                </Router>
            )
        );
    };
    const flush = () =>
        act(async () => {
            for (let i = 0; i < 5; i++) await Promise.resolve();
        });
    beforeAll(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    });
    beforeEach(() => {
        config.enableChatbot = true;
        (checkModelAccess as jest.Mock).mockImplementation(async () => null);
        state = {
            userManagement: {
                user: { id: "user-a", workspaceAccess: true },
                isFetchingWhoAmI: false
            }
        };
        (useSelector as jest.Mock).mockImplementation((selector) =>
            selector(state)
        );
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
    });

    it("returns an account with access to the page it came from", async () => {
        render(
            "/sign-in-redirect/chat-to-magda?redirectTo=%2Fsearch%3Fq%3Dwater&result=success"
        );
        await flush();
        expect(history.location.pathname).toBe("/search");
        expect(history.location.search).toBe("?q=water");
    });

    it("returns to the home page when the page is not a chat page", async () => {
        render(
            "/sign-in-redirect/chat-to-magda?redirectTo=https%3A%2F%2Fevil.test%2Fsearch&result=success"
        );
        await flush();
        expect(history.location.pathname).toBe("/home");
    });

    it("sends a failed sign-in back to the sign-in page, which returns here next time", async () => {
        render(
            "/sign-in-redirect/chat-to-magda?redirectTo=%2Fdataset%2Fa&result=failure&errorMessage=Bad+password"
        );
        await flush();
        expect(history.location.pathname).toBe("/account");
        expect(history.location.state).toEqual({
            signInError: "Bad password",
            redirectTo:
                "/sign-in-redirect/chat-to-magda?redirectTo=%2Fdataset%2Fa"
        });
    });

    it("waits for the account to load before deciding", async () => {
        state.userManagement = { user: { id: "" }, isFetchingWhoAmI: true };
        render("/sign-in-redirect/chat-to-magda?redirectTo=%2Fhome");
        await flush();
        expect(container.textContent).toContain(
            "Checking your access to Chat to Magda"
        );
        expect(history.location.pathname).toBe(
            "/sign-in-redirect/chat-to-magda"
        );
    });

    it("explains missing Agent Workspace access", async () => {
        state.userManagement.user.workspaceAccess = false;
        render(
            "/sign-in-redirect/chat-to-magda?redirectTo=%2Fdataset%2Fa&result=success"
        );
        await flush();
        expect(container.textContent).toContain("Agent Workspace access.");
        expect(container.textContent).not.toContain("LLM model access.");
        expect(container.textContent).toContain(
            "Please contact your system administrator for access."
        );
        expect(container.querySelector("a")!.getAttribute("href")).toBe(
            "/dataset/a"
        );
    });

    it("explains missing LLM model access with the operator's help text", async () => {
        (checkModelAccess as jest.Mock).mockImplementation(async () => ({
            help: { text: "Ask the data team." }
        }));
        render(
            "/sign-in-redirect/chat-to-magda?redirectTo=%2Fhome&result=success"
        );
        await flush();
        expect(container.textContent).not.toContain("Agent Workspace access.");
        expect(container.textContent).toContain("LLM model access.");
        expect(container.textContent).toContain("Ask the data team.");
    });

    it("checks model access for the signed-in account, not the loading one", async () => {
        // Real order: the page mounts while whoami loads, then the account arrives.
        state.userManagement = { user: { id: "" }, isFetchingWhoAmI: true };
        (checkModelAccess as jest.Mock).mockImplementation(async () => ({
            help: { text: "Ask the data team." }
        }));
        render(
            "/sign-in-redirect/chat-to-magda?redirectTo=%2Fhome&result=success"
        );
        await flush();
        state.userManagement = {
            user: { id: "user-a", workspaceAccess: true },
            isFetchingWhoAmI: false
        };
        act(() =>
            root.render(
                <Router history={history}>
                    <Switch>
                        <Route
                            path="/sign-in-redirect/chat-to-magda"
                            component={AgentChatSignInRedirectPage}
                        />
                        <Route render={() => <p>Elsewhere</p>} />
                    </Switch>
                </Router>
            )
        );
        await flush();
        expect(history.location.pathname).toBe(
            "/sign-in-redirect/chat-to-magda"
        );
        expect(container.textContent).toContain("LLM model access.");
    });

    it("lists both when both are missing", async () => {
        state.userManagement.user.workspaceAccess = false;
        (checkModelAccess as jest.Mock).mockImplementation(async () => ({
            help: null
        }));
        render(
            "/sign-in-redirect/chat-to-magda?redirectTo=%2Fhome&result=success"
        );
        await flush();
        expect(container.textContent).toContain("Agent Workspace access.");
        expect(container.textContent).toContain("LLM model access.");
    });

    it("just returns to the page when Chat to Magda is turned off", async () => {
        config.enableChatbot = false;
        state.userManagement.user.workspaceAccess = false;
        render(
            "/sign-in-redirect/chat-to-magda?redirectTo=%2Fhome&result=success"
        );
        await flush();
        expect(history.location.pathname).toBe("/home");
    });
});
