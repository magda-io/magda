import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot, Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import AgentWorkspacePage, { AgentWorkspaceReady } from "./AgentWorkspacePage";
import * as apis from "../../api-clients/AgentWorkspaceApis";

jest.mock("react", () =>
    jest.requireActual(
        require.resolve("react", {
            paths: [require.resolve("react-dom")]
        })
    )
);

jest.mock("../../config", () => ({ config: { baseUrl: "http://localhost/" } }));
jest.mock("rsuite/Button", () => {
    const { createElement, forwardRef } = require("react");
    return forwardRef(
        (
            { startIcon, appearance, color, loading, children, ...rest }: any,
            ref: any
        ) =>
            createElement(
                "button",
                { ...rest, ref, "data-appearance": appearance },
                startIcon,
                children
            )
    );
});
jest.mock("rsuite/ButtonToolbar", () => "div");
jest.mock("rsuite/Loader", () => "div");
jest.mock("rsuite/Message", () => "div");
jest.mock("rsuite/Modal", () => {
    const { createElement } = require("react");
    const Part = ({ children }: any) => createElement("div", null, children);
    const Modal: any = ({ open, children }: any) =>
        open ? createElement("div", { role: "dialog" }, children) : null;
    Modal.Header = Part;
    Modal.Title = Part;
    Modal.Body = Part;
    Modal.Footer = Part;
    return Modal;
});
jest.mock("rsuite/Panel", () => "div");
jest.mock("./Breadcrumb", () => () => null);
jest.mock("./SideNavigation", () => () => null);
jest.mock("./NoModelAccessNotice", () => () => null);
jest.mock("../../api-clients/AgentWorkspaceApis", () => ({
    AGENT_WORKSPACE_RUNTIME_URL: "/api/v0/agent/runtime/",
    deleteAgentWorkspace: jest.fn(),
    getAgentWorkspaceStatus: jest.fn(),
    isAgentWorkspacePollingState: jest.fn(),
    isAgentWorkspaceRunning: jest.fn(),
    resetAgentWorkspace: jest.fn(),
    resumeAgentWorkspace: jest.fn(),
    startAgentWorkspace: jest.fn(),
    startAgentWorkspaceStatusPolling: jest.fn()
}));

beforeAll(() => {
    Object.defineProperty(window, "crypto", {
        configurable: true,
        value: require("crypto").webcrypto
    });
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

const failedSync = {
    status: "failed" as const,
    attemptedAt: "2026-10-15T00:00:00.000Z",
    completedAt: "2026-10-15T00:00:01.000Z",
    counts: {
        installed: 0,
        updated: 0,
        unchanged: 0,
        removed: 0,
        skipped: 0,
        failed: 1
    }
};

describe("AgentWorkspaceReady", () => {
    it("keeps the runtime iframe available while surfacing sync failure guidance", () => {
        const html = renderToStaticMarkup(
            <AgentWorkspaceReady
                skillSync={failedSync}
                onRetrySkillSync={() => undefined}
            />
        );
        expect(html).toContain('title="Agent Workspace"');
        expect(html).toContain("/api/v0/agent/runtime/");
        expect(html).toContain("Workspace remains available");
        expect(html).toContain("Retry / Re-check skill sync");
    });

    it("does not show recovery guidance after successful sync", () => {
        const html = renderToStaticMarkup(
            <AgentWorkspaceReady
                skillSync={{ ...failedSync, status: "success" }}
            />
        );
        expect(html).toContain('title="Agent Workspace"');
        expect(html).not.toContain("Workspace remains available");
    });
});

describe("AgentWorkspaceReady handoff URL", () => {
    it("reads the handed-off conversation once and removes it from the address", () => {
        Object.defineProperty(window, "crypto", {
            configurable: true,
            value: require("crypto").webcrypto
        });
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        const { Router } = require("react-router-dom");
        const { createMemoryHistory } = require("history");
        const history = createMemoryHistory({
            initialEntries: [
                "/settings/agent-workspace?tab=a&sessionId=chat-one"
            ]
        });
        const container = document.createElement("div");
        document.body.appendChild(container);
        const root = createRoot(container);
        act(() =>
            root.render(
                <Router history={history}>
                    <AgentWorkspaceReady />
                </Router>
            )
        );
        expect(history.location.pathname).toBe("/settings/agent-workspace");
        expect(history.location.search).toBe("?tab=a");
        expect(history.action).toBe("REPLACE");
        expect(container.querySelector("iframe")).not.toBeNull();
        act(() => root.unmount());
        container.remove();
    });
});

describe("AgentWorkspacePage full screen", () => {
    const mocked = apis as jest.Mocked<typeof apis>;
    let container: HTMLDivElement;
    let root: Root;

    const flush = () => act(() => new Promise((r) => setTimeout(r, 0)));
    const page = () =>
        container.querySelector(".agent-workspace-page") as HTMLElement;
    const buttonNamed = (name: string) =>
        Array.from(container.querySelectorAll("button")).find(
            (b) => b.textContent === name
        ) as HTMLButtonElement | undefined;
    const click = (name: string) =>
        act(() => {
            buttonNamed(name)!.dispatchEvent(
                new MouseEvent("click", { bubbles: true })
            );
        });
    const lifecycleCalls = () =>
        [
            mocked.getAgentWorkspaceStatus,
            mocked.startAgentWorkspace,
            mocked.resumeAgentWorkspace,
            mocked.deleteAgentWorkspace,
            mocked.resetAgentWorkspace
        ].map((fn) => fn.mock.calls.length);

    beforeEach(async () => {
        mocked.isAgentWorkspaceRunning.mockImplementation(
            ((state?: string) => state === "READY") as any
        );
        mocked.isAgentWorkspacePollingState.mockReturnValue(false);
        mocked.getAgentWorkspaceStatus.mockResolvedValue({
            state: "READY"
        } as any);
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        act(() => root.render(<AgentWorkspacePage />));
        await flush();
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
    });

    it("toggles between full screen and the normal layout", () => {
        expect(buttonNamed("Full screen")).toBeDefined();
        click("Full screen");
        expect(
            page().classList.contains("agent-workspace-page--full-screen")
        ).toBe(true);
        const exit = buttonNamed("Exit full screen")!;
        expect(exit.getAttribute("aria-pressed")).toBe("true");
        click("Exit full screen");
        expect(
            page().classList.contains("agent-workspace-page--full-screen")
        ).toBe(false);
        expect(buttonNamed("Full screen")!.getAttribute("aria-pressed")).toBe(
            "false"
        );
    });

    it("keeps the same runtime iframe across toggles", () => {
        const before = container.querySelector("iframe")!;
        const src = before.getAttribute("src");
        click("Full screen");
        click("Exit full screen");
        click("Full screen");
        const after = container.querySelector("iframe")!;
        expect(after).toBe(before);
        expect(after.getAttribute("src")).toBe(src);
    });

    it("makes no lifecycle requests when toggling", () => {
        const before = lifecycleCalls();
        click("Full screen");
        click("Exit full screen");
        expect(lifecycleCalls()).toEqual(before);
    });

    it("gives every toolbar button a border and an icon", async () => {
        mocked.getAgentWorkspaceStatus.mockResolvedValue({
            state: "READY",
            skillSync: { ...failedSync, status: "success" }
        } as any);
        act(() => {
            document.dispatchEvent(new Event("visibilitychange"));
        });
        await flush();
        const buttons = Array.from(
            container.querySelectorAll(".agent-workspace-toolbar button")
        );
        expect(buttons.map((b) => b.textContent)).toEqual([
            "Skills: up to date",
            "Full screen",
            "Terminate Workspace",
            "Start New Workspace"
        ]);
        buttons.forEach((b) => {
            expect(b.getAttribute("data-appearance")).toBe("ghost");
            expect(b.querySelector("svg")).not.toBeNull();
        });
    });

    it("shows a different icon for Exit full screen", () => {
        const icon = () =>
            container
                .querySelector(".agent-workspace-toolbar button[aria-pressed]")!
                .querySelector("svg")!.outerHTML;
        const before = icon();
        click("Full screen");
        expect(icon()).not.toBe(before);
    });

    it("places the button before Terminate Workspace", () => {
        const names = Array.from(
            container.querySelectorAll(".agent-workspace-toolbar button")
        ).map((b) => b.textContent);
        expect(names.indexOf("Full screen")).toBeGreaterThanOrEqual(0);
        expect(names.indexOf("Full screen")).toBeLessThan(
            names.indexOf("Terminate Workspace")
        );
    });

    it("returns to the normal layout when the workspace leaves READY", async () => {
        click("Full screen");
        mocked.getAgentWorkspaceStatus.mockResolvedValue({
            state: "SUSPENDED"
        } as any);
        act(() => {
            document.dispatchEvent(new Event("visibilitychange"));
        });
        await flush();
        expect(container.querySelector("iframe")).toBeNull();
        expect(
            page().classList.contains("agent-workspace-page--full-screen")
        ).toBe(false);
        expect(
            document.documentElement.classList.contains(
                "agent-workspace-scroll-locked"
            )
        ).toBe(false);
    });
});
