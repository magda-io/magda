import React from "react";
import { createRoot, Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import AgentWorkspaceRuntime from "./AgentWorkspaceRuntime";

jest.mock("react", () =>
    jest.requireActual(
        require.resolve("react", { paths: [require.resolve("react-dom")] })
    )
);
jest.mock("rsuite/Message", () => ({ children }: any) => (
    <div role="alert">{children}</div>
));
jest.mock("../../config", () => ({
    config: { baseUrl: "http://localhost/api", uiBaseUrl: "/catalogue/" }
}));
jest.mock("../../api-clients/AgentWorkspaceApis", () => ({
    AGENT_WORKSPACE_RUNTIME_URL: "/api/v0/agent/runtime/"
}));

describe("Agent Workspace host bridge", () => {
    let container: HTMLDivElement;
    let root: Root;
    let frame: HTMLIFrameElement;
    let post: jest.SpyInstance;
    let props: any;
    const render = () =>
        act(() => root.render(<AgentWorkspaceRuntime {...props} />));
    const event = (data: any, overrides: any = {}) =>
        act(() => {
            window.dispatchEvent(
                new MessageEvent("message", {
                    origin: window.location.origin,
                    source: frame.contentWindow,
                    data: {
                        channel: "magda-agent-workspace",
                        version: 1,
                        nonce: new URL(frame.src).searchParams.get("bridge"),
                        ...data
                    },
                    ...overrides
                })
            );
        });
    beforeAll(() => {
        Object.defineProperty(window, "crypto", {
            configurable: true,
            value: require("crypto").webcrypto
        });
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    });
    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        props = {
            mode: "chat",
            sessionId: "session-1",
            onSession: jest.fn(),
            onNavigate: jest.fn(),
            onReady: jest.fn(),
            getContext: jest.fn(() => ({
                datasetId: "new",
                pageUrl: "http://localhost/catalogue/dataset/new"
            }))
        };
        render();
        frame = container.querySelector("iframe")!;
        post = jest
            .spyOn(frame.contentWindow!, "postMessage")
            .mockImplementation(() => undefined);
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        post.mockRestore();
    });
    it("handshakes once with exact runtime origin and trusted UI basename", () => {
        event({ type: "ready", mode: "chat" });
        event({ type: "ready", mode: "chat" });
        expect(post).toHaveBeenCalledTimes(1);
        expect(post).toHaveBeenLastCalledWith(
            expect.objectContaining({
                type: "init",
                basePath: "/catalogue",
                sessionId: "session-1"
            }),
            window.location.origin
        );
    });
    it("neither sends nor serves live page context in ordinary Workspace even if a caller supplies it", () => {
        act(() => root.unmount());
        post.mockRestore();
        root = createRoot(container);
        props.mode = "workspace";
        props.context = { datasetId: "must-not-leak" };
        render();
        frame = container.querySelector("iframe")!;
        post = jest
            .spyOn(frame.contentWindow!, "postMessage")
            .mockImplementation(() => undefined);
        event({ type: "ready", mode: "workspace" });
        event({ type: "session", sessionId: "session-1", busy: false });
        event({
            type: "request-context",
            requestId: "forbidden",
            sessionId: "session-1"
        });
        props.context = { datasetId: "also-private" };
        render();
        expect(new URL(frame.src).searchParams.get("view")).toBe("workspace");
        expect(props.getContext).not.toHaveBeenCalled();
        expect(
            post.mock.calls.some(
                ([message]) =>
                    ["context", "set-context"].includes(message.type) ||
                    message.context !== undefined
            )
        ).toBe(false);
    });
    it("rejects cross-origin, wrong source, version and nonce messages", () => {
        event({ type: "ready", mode: "chat" }, { origin: "https://evil.test" });
        event({ type: "ready", mode: "chat" }, { source: window });
        event({ type: "ready", mode: "chat", nonce: "other" });
        event({ type: "ready", mode: "chat", version: 2 });
        expect(post).not.toHaveBeenCalled();
    });
    it("does not navigate or serve context before session identity resolves", () => {
        event({
            type: "navigate-catalogue",
            sessionId: "session-1",
            path: "/dataset/a"
        });
        event({
            type: "request-context",
            sessionId: "session-1",
            requestId: "r1"
        });
        expect(props.onNavigate).not.toHaveBeenCalled();
        expect(post).not.toHaveBeenCalled();
    });
    it("uses an atomic current context snapshot for every deliberate submit", () => {
        event({ type: "ready", mode: "chat" });
        event({ type: "session", sessionId: "session-1", busy: false });
        post.mockClear();
        event({
            type: "request-context",
            sessionId: "wrong",
            requestId: "turn-0"
        });
        expect(post).not.toHaveBeenCalled();
        event({
            type: "request-context",
            sessionId: "session-1",
            requestId: "turn-1"
        });
        expect(post).toHaveBeenLastCalledWith(
            expect.objectContaining({
                type: "context",
                requestId: "turn-1",
                revision: 1,
                context: {
                    datasetId: "new",
                    pageUrl: "http://localhost/catalogue/dataset/new"
                }
            }),
            window.location.origin
        );
        props.getContext.mockReturnValue(null);
        event({
            type: "request-context",
            sessionId: "session-1",
            requestId: "turn-2"
        });
        expect(post).toHaveBeenLastCalledWith(
            expect.objectContaining({ revision: 2, context: null }),
            window.location.origin
        );
    });
    it("allows only current-session canonical catalogue navigation", () => {
        event({ type: "ready", mode: "chat" });
        event({ type: "session", sessionId: "session-1", busy: false });
        [
            "/dataset/add",
            "//evil.test",
            "/search?q=a&q=b",
            "/dataset/a/edit",
            "/api/v0/x"
        ].forEach((path) =>
            event({ type: "navigate-catalogue", sessionId: "session-1", path })
        );
        event({
            type: "navigate-catalogue",
            sessionId: "other",
            path: "/dataset/a"
        });
        expect(props.onNavigate).not.toHaveBeenCalled();
        event({
            type: "navigate-catalogue",
            sessionId: "session-1",
            path: "/search?q=water%20quality"
        });
        expect(props.onNavigate).toHaveBeenCalledWith(
            "/search?q=water+quality"
        );
    });
    it("never accepts live context or navigation in ordinary workspace", () => {
        props.mode = "workspace";
        render();
        event({ type: "session", sessionId: "session-1", busy: false });
        post.mockClear();
        event({
            type: "request-context",
            sessionId: "session-1",
            requestId: "turn-1"
        });
        event({
            type: "navigate-catalogue",
            sessionId: "session-1",
            path: "/dataset/a"
        });
        expect(props.getContext).not.toHaveBeenCalled();
        expect(props.onNavigate).not.toHaveBeenCalled();
        expect(post).not.toHaveBeenCalled();
    });
    it("keeps iframe/source when context or surrounding layout rerenders", () => {
        const src = frame.src;
        props.context = { datasetId: "b" };
        render();
        props.context = null;
        render();
        expect(container.querySelector("iframe")).toBe(frame);
        expect(frame.src).toBe(src);
    });
    it("removes bridge and iframe on intentional unmount", () => {
        act(() => root.unmount());
        root = createRoot(container);
        props.onNavigate.mockClear();
        event({
            type: "navigate-catalogue",
            sessionId: "session-1",
            path: "/dataset/a"
        });
        expect(props.onNavigate).not.toHaveBeenCalled();
        expect(container.querySelector("iframe")).toBeNull();
    });
});
