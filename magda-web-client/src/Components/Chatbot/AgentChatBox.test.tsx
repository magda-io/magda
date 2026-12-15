import React from "react";
import { createRoot, Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { Router } from "react-router-dom";
import { createMemoryHistory } from "history";
import AgentChatBox from "./AgentChatBox";
import {
    createWorkspaceOpeningPreparation,
    WorkspaceOpeningPreparation
} from "../Settings/agentWorkspaceOpeningPreparation";
import * as apis from "../../api-clients/AgentWorkspaceApis";

jest.mock("react", () =>
    jest.requireActual(
        require.resolve("react", { paths: [require.resolve("react-dom")] })
    )
);
jest.mock("../../config", () => ({
    config: { uiBaseUrl: "/catalogue/", featureFlags: { agentWorkspace: true } }
}));
jest.mock(
    "rsuite/Button",
    () => ({ children, appearance, loading, size, ...props }: any) => (
        <button {...props}>{children}</button>
    )
);
jest.mock("rsuite/Loader", () => ({ content }: any) => (
    <div data-testid="loader">{content}</div>
));
jest.mock("rsuite/IconButton", () => ({ icon, appearance, ...props }: any) => (
    <button {...props}>{icon}</button>
));
jest.mock("rsuite/Whisper", () => ({ children }: any) => children);
jest.mock("rsuite/Tooltip", () => ({ children }: any) => (
    <span>{children}</span>
));
jest.mock("rsuite/Message", () => ({ children, header, ...props }: any) => (
    <div {...props}>
        {header}
        {children}
    </div>
));
jest.mock("rsuite/Drawer", () => {
    const Part = ({ children }: any) => <div>{children}</div>;
    const Drawer: any = ({
        open,
        children,
        onClose,
        className,
        size,
        "aria-labelledby": labelledBy
    }: any) =>
        open ? (
            <section
                role="dialog"
                aria-labelledby={labelledBy}
                className={className}
                data-size={size}
            >
                <button onClick={onClose}>Drawer close</button>
                {children}
            </section>
        ) : null;
    Drawer.Header = Part;
    Drawer.Title = Part;
    Drawer.Body = Part;
    return Drawer;
});
jest.mock("rsuite/Modal", () => {
    const Part = ({ children }: any) => <div>{children}</div>;
    const Modal: any = ({ open, children }: any) =>
        open ? <div role="alertdialog">{children}</div> : null;
    Modal.Header = Part;
    Modal.Title = Part;
    Modal.Body = Part;
    Modal.Footer = Part;
    return Modal;
});
jest.mock("../Settings/AgentWorkspacePage", () => ({
    STATE_DETAILS: {
        SUSPENDED: { title: "Suspended", description: "Resume to continue" },
        ALLOCATING: { title: "Allocating", description: "Please wait" }
    },
    SkillSyncStatusBanner: () => null
}));
jest.mock("../Settings/NoModelAccessNotice", () => () => null);
jest.mock("../../api-clients/AgentWorkspaceApis", () => ({
    AGENT_WORKSPACE_RUNTIME_URL: "/api/v0/agent/runtime/",
    getAgentWorkspaceStatus: jest.fn(),
    startAgentWorkspace: jest.fn(),
    resumeAgentWorkspace: jest.fn(),
    isAgentWorkspacePollingState: jest.fn(),
    startAgentWorkspaceStatusPolling: jest.fn()
}));

const mocked = apis as jest.Mocked<typeof apis>;
describe("Agent Chat drawer lifecycle and continuity", () => {
    let container: HTMLDivElement;
    let root: Root;
    let history: ReturnType<typeof createMemoryHistory>;
    let onClose: jest.Mock;
    let openingPreparation: WorkspaceOpeningPreparation;
    const flush = () =>
        act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });
    const render = () =>
        act(() =>
            root.render(
                <Router history={history}>
                    <AgentChatBox
                        userId="user-a"
                        onClose={onClose}
                        openingPreparation={openingPreparation}
                    />
                </Router>
            )
        );
    const button = (label: string) =>
        Array.from(container.querySelectorAll("button")).find(
            (node) =>
                node.textContent === label ||
                node.getAttribute("aria-label") === label
        ) as HTMLButtonElement;
    const click = (label: string) =>
        act(() =>
            button(label).dispatchEvent(
                new MouseEvent("click", { bubbles: true })
            )
        );
    const frame = () => container.querySelector("iframe")!;
    const event = (data: any) =>
        act(() =>
            window.dispatchEvent(
                new MessageEvent("message", {
                    origin: window.location.origin,
                    source: frame().contentWindow,
                    data: {
                        channel: "magda-agent-workspace",
                        version: 1,
                        nonce: new URL(frame().src).searchParams.get("bridge"),
                        ...(data.type === "session"
                            ? { requestId: "host-1" }
                            : {}),
                        ...data
                    }
                })
            )
        );
    const handshake = () => {
        const post = jest
            .spyOn(frame().contentWindow!, "postMessage")
            .mockImplementation(() => undefined);
        event({ type: "ready", mode: "chat" });
        return post;
    };
    beforeAll(() => {
        Object.defineProperty(window, "crypto", {
            configurable: true,
            value: require("crypto").webcrypto
        });
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    });
    beforeEach(() => {
        jest.clearAllMocks();
        sessionStorage.clear();
        mocked.getAgentWorkspaceStatus.mockResolvedValue({ state: "READY" });
        mocked.startAgentWorkspace.mockResolvedValue({ state: "ALLOCATING" });
        mocked.resumeAgentWorkspace.mockResolvedValue({ state: "READY" });
        mocked.isAgentWorkspacePollingState.mockImplementation((state) =>
            ["READY", "ALLOCATING", "RESUMING"].includes(state || "")
        );
        mocked.startAgentWorkspaceStatusPolling.mockReturnValue(jest.fn());
        history = createMemoryHistory({ initialEntries: ["/dataset/first"] });
        onClose = jest.fn();
        openingPreparation = createWorkspaceOpeningPreparation();
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        jest.restoreAllMocks();
    });

    it("automatically starts once on deliberate opening without another button and survives rerenders/visibility", async () => {
        mocked.getAgentWorkspaceStatus.mockResolvedValue({ state: "ABSENT" });
        let complete!: (status: apis.AgentWorkspaceStatus) => void;
        mocked.startAgentWorkspace.mockImplementation(
            () =>
                new Promise((resolve) => {
                    complete = resolve;
                })
        );
        render();
        await flush();
        expect(frame()).toBeNull();
        expect(button("Start Agent Workspace")).toBeUndefined();
        expect(container.textContent).toContain("Preparing your assistant");
        expect(container.textContent).toContain("About Magda Agent Workspace");
        expect(container.textContent).toContain("pauses after inactivity");
        render();
        act(() => document.dispatchEvent(new Event("visibilitychange")));
        expect(mocked.startAgentWorkspace).toHaveBeenCalledTimes(1);
        expect(mocked.getAgentWorkspaceStatus).toHaveBeenCalledTimes(1);
        await act(async () => {
            complete({ state: "ALLOCATING" });
            await Promise.resolve();
        });
        expect(mocked.startAgentWorkspaceStatusPolling).toHaveBeenCalledWith(
            expect.any(Function),
            2000
        );
        expect(container.textContent).toContain("Preparing your assistant…");
    });

    it("automatically resumes on initial opening and mounts the remembered conversation without inference", async () => {
        sessionStorage.setItem(
            "magda.agent-chat.session.user-a",
            "chat-remembered"
        );
        mocked.getAgentWorkspaceStatus.mockResolvedValue({
            state: "SUSPENDED"
        });
        mocked.resumeAgentWorkspace.mockResolvedValue({ state: "READY" });
        render();
        await flush();
        expect(mocked.resumeAgentWorkspace).toHaveBeenCalledTimes(1);
        expect(button("Resume conversation")).toBeUndefined();
        const post = handshake();
        expect(post).toHaveBeenCalledWith(
            expect.objectContaining({
                type: "init",
                sessionId: "chat-remembered"
            }),
            window.location.origin
        );
        expect(
            post.mock.calls.some(([message]) => message.type === "prompt")
        ).toBe(false);
    });

    it("does not recreate a workspace that becomes absent after opening preparation", async () => {
        render();
        await flush();
        mocked.getAgentWorkspaceStatus.mockResolvedValue({ state: "ABSENT" });
        const poll = mocked.startAgentWorkspaceStatusPolling.mock.calls.slice(
            -1
        )[0][0];
        await act(async () => poll());
        expect(mocked.startAgentWorkspace).not.toHaveBeenCalled();
        expect(button("Start Agent Workspace")).toBeDefined();
        render();
        act(() => history.push("/dataset/second"));
        await flush();
        expect(mocked.startAgentWorkspace).not.toHaveBeenCalled();
        click("Start Agent Workspace");
        await flush();
        expect(mocked.startAgentWorkspace).toHaveBeenCalledTimes(1);
    });

    it("requires a status check and explicit recovery after an unknown resume outcome", async () => {
        mocked.getAgentWorkspaceStatus.mockResolvedValue({
            state: "SUSPENDED"
        });
        mocked.resumeAgentWorkspace.mockRejectedValueOnce(
            new Error("Resume response lost")
        );
        render();
        await flush();
        expect(mocked.resumeAgentWorkspace).toHaveBeenCalledTimes(1);
        expect(container.textContent).toContain("Resume response lost");
        expect(button("Resume conversation")).toBeUndefined();
        expect(button("Check status / Retry")).toBeDefined();
        render();
        await flush();
        expect(mocked.resumeAgentWorkspace).toHaveBeenCalledTimes(1);
        click("Check status / Retry");
        await flush();
        expect(mocked.getAgentWorkspaceStatus).toHaveBeenCalledTimes(2);
        expect(mocked.resumeAgentWorkspace).toHaveBeenCalledTimes(1);
        click("Resume conversation");
        await flush();
        expect(mocked.resumeAgentWorkspace).toHaveBeenCalledTimes(2);
        expect(frame()).not.toBeNull();
    });

    it("keeps the same iframe/source and lifecycle requests through repeated expansion and supported navigation", async () => {
        render();
        await flush();
        const original = frame();
        const src = original.src;
        const calls = mocked.getAgentWorkspaceStatus.mock.calls.length;
        for (const next of [
            "/search?q=water",
            "/dataset/second",
            "/dataset/second/distribution/file",
            "/home"
        ]) {
            click("Full screen");
            act(() => history.push(next));
            click("Exit full screen");
            expect(frame()).toBe(original);
            expect(frame().src).toBe(src);
        }
        act(() => history.goBack());
        expect(frame()).toBe(original);
        expect(mocked.getAgentWorkspaceStatus).toHaveBeenCalledTimes(calls);
        expect(mocked.startAgentWorkspace).not.toHaveBeenCalled();
        expect(mocked.resumeAgentWorkspace).not.toHaveBeenCalled();
    });

    it("warns before active close, lets the user continue viewing and disconnects only after confirmation", async () => {
        render();
        await flush();
        handshake();
        event({ type: "session", sessionId: "chat-one", busy: true });
        click("Drawer close");
        expect(onClose).not.toHaveBeenCalled();
        expect(container.querySelector('[role="alertdialog"]')).not.toBeNull();
        expect(container.textContent).toContain(
            "does not explicitly stop the task"
        );
        click("Continue viewing");
        expect(onClose).not.toHaveBeenCalled();
        expect(frame()).not.toBeNull();
        click("Drawer close");
        click("Close chat");
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("closes without a warning before the runtime reports the session's activity", async () => {
        render();
        await flush();
        handshake();
        click("Drawer close");
        expect(container.querySelector('[role="alertdialog"]')).toBeNull();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("starts a new chat quietly when the remembered one is gone", async () => {
        // Signing out removes the Workspace's conversations, but the tab
        // still remembers the last one.
        sessionStorage.setItem("magda.agent-chat.session.user-a", "gone");
        render();
        await flush();
        const post = handshake();
        expect(post).toHaveBeenLastCalledWith(
            expect.objectContaining({ type: "init", sessionId: "gone" }),
            window.location.origin
        );
        event({
            type: "error",
            requestId: "host-1",
            code: "session-unavailable",
            message: "Session is missing or archived; start a new chat"
        });
        expect(
            sessionStorage.getItem("magda.agent-chat.session.user-a")
        ).toBeNull();
        expect(post).toHaveBeenLastCalledWith(
            expect.objectContaining({ type: "new-session" }),
            window.location.origin
        );
        expect(container.textContent).not.toContain("missing or archived");
        event({ type: "session", sessionId: "fresh", busy: false });
        expect(sessionStorage.getItem("magda.agent-chat.session.user-a")).toBe(
            "fresh"
        );
    });

    it("keeps the remembered chat when the Workspace is slow to connect", async () => {
        sessionStorage.setItem("magda.agent-chat.session.user-a", "slow");
        render();
        await flush();
        const post = handshake();
        const before = frame();
        event({
            type: "error",
            requestId: "host-1",
            code: "workspace-not-ready",
            message: "Workspace is not ready"
        });
        expect(sessionStorage.getItem("magda.agent-chat.session.user-a")).toBe(
            "slow"
        );
        expect(post).not.toHaveBeenLastCalledWith(
            expect.objectContaining({ type: "new-session" }),
            window.location.origin
        );
        expect(container.textContent).toContain(
            "taking longer than usual to connect"
        );
        expect(container.textContent).toContain("start a new Workspace");
        // No reset in the drawer: only Settings starts a new Workspace.
        expect(button("Start New Workspace")).toBeUndefined();
        click("Retry");
        expect(frame()).not.toBe(before);
        const retried = handshake();
        expect(retried).toHaveBeenLastCalledWith(
            expect.objectContaining({ type: "init", sessionId: "slow" }),
            window.location.origin
        );
        event({
            type: "session",
            requestId: "host-2",
            sessionId: "slow",
            busy: false
        });
        expect(container.textContent).not.toContain("longer than usual");
        expect(button("Open in Agent Workspace").disabled).toBe(false);
    });

    it("links a slow Workspace to Agent Workspace settings and closes the drawer", async () => {
        sessionStorage.setItem("magda.agent-chat.session.user-a", "slow");
        render();
        await flush();
        handshake();
        event({
            type: "error",
            requestId: "host-1",
            code: "workspace-not-ready",
            message: "Workspace is not ready"
        });
        const link = Array.from(container.querySelectorAll("a")).find(
            (node) => node.textContent === "Agent Workspace settings"
        )!;
        expect(link.getAttribute("href")).toBe("/settings/agent-workspace");
        act(() => {
            link.dispatchEvent(
                new MouseEvent("click", { bubbles: true, button: 0 })
            );
        });
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(history.location.pathname).toBe("/settings/agent-workspace");
        expect(history.location.search).toBe("");
        expect(sessionStorage.getItem("magda.agent-chat.session.user-a")).toBe(
            "slow"
        );
    });

    it("still reports a chat that disappears while open", async () => {
        render();
        await flush();
        const post = handshake();
        event({ type: "session", sessionId: "chat-one", busy: false });
        event({
            type: "error",
            code: "session-unavailable",
            message: "Chat session is missing or archived; start a new chat"
        });
        expect(container.textContent).toContain("missing or archived");
        expect(post).not.toHaveBeenLastCalledWith(
            expect.objectContaining({ type: "new-session" }),
            window.location.origin
        );
    });

    it("hands off the exact active session only after confirmation", async () => {
        render();
        await flush();
        handshake();
        event({ type: "session", sessionId: "chat-one", busy: true });
        click("Open in Agent Workspace");
        expect(history.location.pathname).toBe("/dataset/first");
        click("Continue in Agent Workspace");
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(history.location.pathname).toBe("/settings/agent-workspace");
        expect(history.location.search).toBe("?sessionId=chat-one");
        expect(mocked.startAgentWorkspace).not.toHaveBeenCalled();
    });

    it("guards active navigation to unsupported routes but permits supported catalogue transitions", async () => {
        const confirm = jest.fn(
            (_message: string, settle: (accepted: boolean) => void) =>
                settle(false)
        );
        history = createMemoryHistory({
            initialEntries: ["/dataset/first"],
            getUserConfirmation: confirm
        });
        render();
        await flush();
        handshake();
        event({ type: "session", sessionId: "chat-one", busy: true });
        act(() => history.push("/dataset/second"));
        expect(confirm).not.toHaveBeenCalled();
        act(() => history.push("/settings/account"));
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(history.location.pathname).toBe("/dataset/second");
        confirm.mockImplementation((_message, settle) => settle(true));
        act(() => history.push("/settings/account"));
        expect(history.location.pathname).toBe("/settings/account");
    });

    it("starts New Chat only after active-task confirmation and never provisions another workspace", async () => {
        render();
        await flush();
        const post = handshake();
        event({ type: "session", sessionId: "chat-one", busy: true });
        post.mockClear();
        click("+ New Chat");
        expect(post).not.toHaveBeenCalled();
        click("Continue viewing");
        expect(post).not.toHaveBeenCalled();
        click("+ New Chat");
        click("Start new chat");
        expect(post).toHaveBeenCalledWith(
            expect.objectContaining({ type: "new-session" }),
            window.location.origin
        );
        expect(mocked.startAgentWorkspace).not.toHaveBeenCalled();
        expect(mocked.resumeAgentWorkspace).not.toHaveBeenCalled();
    });

    it("single-flights duplicate New Chat clicks and disables stale-session handoff until acknowledgement", async () => {
        render();
        await flush();
        const post = handshake();
        expect(button("+ New Chat").disabled).toBe(true);
        event({ type: "session", sessionId: "chat-one", busy: false });
        post.mockClear();
        const newButton = button("+ New Chat");
        act(() => {
            newButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
            newButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        });
        const commands = post.mock.calls
            .map((call) => call[0])
            .filter((command) => command.type === "new-session");
        expect(commands).toHaveLength(1);
        expect(button("+ New Chat").disabled).toBe(true);
        expect(button("Open in Agent Workspace").disabled).toBe(true);
        event({
            type: "session",
            requestId: commands[0].requestId,
            sessionId: "chat-two",
            busy: false
        });
        expect(button("+ New Chat").disabled).toBe(false);
        expect(button("Open in Agent Workspace").disabled).toBe(false);
        click("Open in Agent Workspace");
        expect(history.location.search).toBe("?sessionId=chat-two");
    });

    it("rejects malformed bridge types without throwing or changing session selection", async () => {
        render();
        await flush();
        const post = handshake();
        event({ type: "session", sessionId: "chat-one", busy: false });
        post.mockClear();
        for (const type of ["__proto__", "constructor", {}, []])
            expect(() => event({ type })).not.toThrow();
        expect(post).not.toHaveBeenCalled();
        click("Open in Agent Workspace");
        expect(history.location.search).toBe("?sessionId=chat-one");
    });

    it("restores the dedicated conversation on close/reopen instead of making another session", async () => {
        render();
        await flush();
        handshake();
        event({ type: "session", sessionId: "chat-one", busy: false });
        click("Drawer close");
        expect(onClose).toHaveBeenCalledTimes(1);
        act(() => root.render(null));
        render();
        await flush();
        const post = handshake();
        expect(post).toHaveBeenLastCalledWith(
            expect.objectContaining({ type: "init", sessionId: "chat-one" }),
            window.location.origin
        );
        expect(mocked.startAgentWorkspace).not.toHaveBeenCalled();
    });

    it("reopens the last selected chat after suspension and deliberate resume without closing the drawer", async () => {
        render();
        await flush();
        handshake();
        event({ type: "session", sessionId: "chat-latest", busy: false });
        mocked.getAgentWorkspaceStatus.mockResolvedValue({
            state: "SUSPENDED"
        });
        await act(async () => {
            await mocked.startAgentWorkspaceStatusPolling.mock.calls[0][0]();
        });
        expect(frame()).toBeNull();
        mocked.resumeAgentWorkspace.mockResolvedValue({ state: "READY" });
        click("Resume conversation");
        await flush();
        const post = handshake();
        expect(post).toHaveBeenLastCalledWith(
            expect.objectContaining({ type: "init", sessionId: "chat-latest" }),
            window.location.origin
        );
    });

    it("keeps a named titleless dialog with exactly three accessible toolbar actions", async () => {
        render();
        await flush();
        const dialog = container.querySelector('[role="dialog"]')!;
        const label = document.getElementById(
            dialog.getAttribute("aria-labelledby")!
        );
        expect(label?.textContent).toBe("Chat to Magda");
        expect(label?.className).toBe("magda-agent-chat-dialog-label");
        expect(container.querySelector(".rs-drawer-title")).toBeNull();
        expect(
            container.querySelectorAll(".magda-agent-chat-toolbar button")
        ).toHaveLength(3);
        expect(button("Open in Agent Workspace").disabled).toBe(true);
        expect(button("+ New Chat").disabled).toBe(true);
        expect(button("Full screen").getAttribute("title")).toBe("Full screen");
        const original = frame();
        click("Full screen");
        expect(button("Exit full screen").getAttribute("aria-pressed")).toBe(
            "true"
        );
        expect(frame()).toBe(original);
    });

    it("wraps host focus boundaries without entering native iframe controls or remounting", async () => {
        render();
        await flush();
        const original = frame();
        jest.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([
            {}
        ] as any);
        const start = container.querySelector<HTMLElement>(
            '[data-chat-focus-boundary="start"]'
        )!;
        const end = container.querySelector<HTMLElement>(
            '[data-chat-focus-boundary="end"]'
        )!;
        act(() => end.focus());
        expect(document.activeElement).toBe(button("Drawer close"));
        act(() => start.focus());
        expect(document.activeElement).toBe(original);
        handshake();
        event({ type: "session", sessionId: "chat-one", busy: true });
        click("Drawer close");
        expect(start.tabIndex).toBe(-1);
        expect(end.tabIndex).toBe(-1);
        click("Continue viewing");
        expect(start.tabIndex).toBe(0);
        expect(end.tabIndex).toBe(0);
        expect(frame()).toBe(original);
        expect(mocked.startAgentWorkspace).not.toHaveBeenCalled();
        expect(mocked.resumeAgentWorkspace).not.toHaveBeenCalled();
    });

    it("preserves the READY iframe on transient status errors and shows an inline warning", async () => {
        render();
        await flush();
        const original = frame();
        mocked.getAgentWorkspaceStatus.mockRejectedValueOnce(
            new Error("Temporary status network error")
        );
        const poll = mocked.startAgentWorkspaceStatusPolling.mock.calls[0][0];
        await act(async () => poll());
        expect(frame()).toBe(original);
        expect(
            container.querySelector(".magda-agent-chat-lifecycle")
        ).toBeNull();
        expect(container.querySelector('[role="alert"]')?.textContent).toBe(
            "Temporary status network error"
        );
        expect(mocked.startAgentWorkspace).not.toHaveBeenCalled();
        expect(mocked.resumeAgentWorkspace).not.toHaveBeenCalled();
    });

    it("snapshots a fast committed navigation before the next parent render without retaining a previous distribution", async () => {
        render();
        await flush();
        const post = handshake();
        event({ type: "session", sessionId: "chat-one", busy: false });
        act(() => {
            history.push("/dataset/new/distribution/file?secret=private");
            event({
                type: "request-context",
                requestId: "fast-1",
                sessionId: "chat-one"
            });
        });
        expect(
            post.mock.calls.find(
                ([data]) =>
                    data.type === "context" && data.requestId === "fast-1"
            )?.[0].context
        ).toEqual({
            datasetId: "new",
            distributionId: "file",
            pageUrl: "http://localhost/catalogue/dataset/new/distribution/file"
        });
        act(() => {
            history.push("/home");
            event({
                type: "request-context",
                requestId: "fast-2",
                sessionId: "chat-one"
            });
        });
        expect(
            post.mock.calls.find(
                ([data]) =>
                    data.type === "context" && data.requestId === "fast-2"
            )?.[0].context
        ).toBeNull();
        expect(mocked.startAgentWorkspace).not.toHaveBeenCalled();
        expect(mocked.resumeAgentWorkspace).not.toHaveBeenCalled();
    });

    it("supplies automatic committed context and clears previous records on inapplicable pages without any context UI", async () => {
        render();
        await flush();
        const original = frame();
        const post = handshake();
        event({ type: "session", sessionId: "chat-one", busy: false });
        act(() => history.push("/search?q=water&token=private"));
        event({
            type: "request-context",
            requestId: "turn-1",
            sessionId: "chat-one"
        });
        expect(post).toHaveBeenLastCalledWith(
            expect.objectContaining({
                type: "context",
                context: {
                    searchQuery: "water",
                    searchQueryFrom: "link",
                    pageUrl: "http://localhost/catalogue/search?q=water"
                }
            }),
            window.location.origin
        );
        expect(container.querySelector(".magda-agent-chat-context")).toBeNull();
        expect(button("Clear page context")).toBeUndefined();
        expect(container.textContent).not.toContain(
            "No live page context shared"
        );
        act(() => history.push("/home"));
        event({
            type: "request-context",
            requestId: "turn-2",
            sessionId: "chat-one"
        });
        expect(post).toHaveBeenLastCalledWith(
            expect.objectContaining({ type: "context", context: null }),
            window.location.origin
        );
        expect(frame()).toBe(original);
    });
});
