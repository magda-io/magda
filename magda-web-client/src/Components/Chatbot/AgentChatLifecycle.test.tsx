import React from "react";
import { createRoot, Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import AgentChatLifecycle from "./AgentChatLifecycle";
import type { AgentWorkspaceState } from "../../api-clients/AgentWorkspaceApis";

jest.mock("react", () =>
    jest.requireActual(
        require.resolve("react", { paths: [require.resolve("react-dom")] })
    )
);
jest.mock("rsuite/Button", () => ({ children, appearance, ...props }: any) => (
    <button {...props}>{children}</button>
));
jest.mock("rsuite/Loader", () => ({ size, vertical }: any) => (
    <div data-spinner={size} data-vertical={vertical} />
));
jest.mock(
    "rsuite/Message",
    () => ({ children, type, showIcon, ...props }: any) => (
        <aside data-type={type} {...props}>
            {children}
        </aside>
    )
);

describe("Chatbot lifecycle presentation (no lifecycle policy or requests)", () => {
    let root: Root;
    let container: HTMLDivElement;
    let props: React.ComponentProps<typeof AgentChatLifecycle>;
    const render = () =>
        act(() => root.render(<AgentChatLifecycle {...props} />));
    beforeAll(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    });
    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        props = {
            loading: false,
            onStart: jest.fn(),
            onResume: jest.fn(),
            onRefresh: jest.fn()
        };
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
    });

    it.each([
        [undefined, true, undefined, "Checking your workspace…", true],
        ["ABSENT", false, "start", "Preparing your assistant…", true],
        ["ALLOCATING", false, undefined, "Preparing your assistant…", true],
        ["BOOTSTRAPPING", false, undefined, "Preparing your assistant…", true],
        ["SUSPENDED", false, "resume", "Resuming your conversation…", true],
        ["RESUMING", false, undefined, "Resuming your conversation…", true],
        ["SUSPENDING", false, undefined, "Pausing your assistant…", true],
        ["DELETING", false, undefined, "Removing the workspace…", true],
        ["SUSPENDED", false, undefined, "Your assistant is paused", false],
        ["ABSENT", false, undefined, "Your assistant is not running", false],
        ["FAILED", false, undefined, "Unable to prepare your assistant", false],
        ["DEGRADED", false, undefined, "Your assistant is unavailable", false]
    ] as const)(
        "presents %s with one accurate heading and appropriate activity symbol",
        (state, loading, action, heading, busy) => {
            props = {
                ...props,
                status: state ? { state } : undefined,
                loading,
                action
            };
            render();
            expect(container.querySelectorAll("h1,h2,h3")).toHaveLength(1);
            expect(container.querySelector("h2")?.textContent).toBe(heading);
            expect(!!container.querySelector("[data-spinner]")).toBe(busy);
            if (busy)
                expect(
                    container
                        .querySelector("[data-spinner]")
                        ?.getAttribute("data-spinner")
                ).toBe("lg");
            else
                expect(
                    container.querySelector(
                        ".magda-agent-chat-status-symbol svg"
                    )
                ).not.toBeNull();
            expect(
                container
                    .querySelector('[role="status"]')
                    ?.getAttribute("aria-live")
            ).toBe("polite");
            expect(
                container
                    .querySelector(".magda-agent-chat-status-symbol")
                    ?.getAttribute("aria-hidden")
            ).toBe("true");
            const info = container.querySelector(
                ".magda-agent-chat-workspace-information"
            )!;
            expect(info.getAttribute("data-type")).toBe("info");
            expect(info.textContent).toContain("About Magda Agent Workspace");
            expect(info.textContent).toContain("catalogue page you're viewing");
            expect(info.textContent).toContain(
                "Continue your conversations and access your files"
            );
            expect(info.textContent).toContain("Automatic pause and resume:");
            expect(info.textContent).toContain("pauses after inactivity");
            expect(info.textContent).toContain("Signing out removes");
            expect(info.textContent).toContain("conversations and local files");
            expect(info.textContent).toContain(
                "Temporary workspace: Signing out removes your workspace, including its conversations and local files. Ask the agent to save important results as datasets in Magda before signing out."
            );
            for (const technicalCopy of [
                "Export, download",
                "download important results",
                "configured server-side model",
                "provider inference charges",
                "does not send a prompt",
                "each submitted message",
                "unrelated"
            ])
                expect(info.textContent).not.toContain(technicalCopy);
            expect(props.onStart).not.toHaveBeenCalled();
            expect(props.onResume).not.toHaveBeenCalled();
            expect(props.onRefresh).not.toHaveBeenCalled();
        }
    );

    it("uses the agreed resume description without changing its progress or actions", () => {
        props.status = { state: "RESUMING" };
        render();
        expect(container.querySelector('[role="status"] p')?.textContent).toBe(
            "Restoring your saved conversations and files."
        );
        expect(container.querySelectorAll("button")).toHaveLength(0);
        expect(container.querySelector("[data-spinner]")).not.toBeNull();
    });

    it.each([
        ["SUSPENDED", "Resume conversation", "onResume"],
        ["ABSENT", "Start Agent Workspace", "onStart"],
        ["FAILED", "Check status / Retry", "onRefresh"],
        ["DEGRADED", "Check status / Retry", "onRefresh"]
    ] as const)(
        "offers only explicit recovery for %s",
        (state, label, callback) => {
            props.status = { state };
            render();
            const buttons = container.querySelectorAll("button");
            expect(buttons).toHaveLength(1);
            expect(buttons[0].textContent).toBe(label);
            act(() => buttons[0].click());
            expect(props[callback]).toHaveBeenCalledTimes(1);
            render();
            expect(props[callback]).toHaveBeenCalledTimes(1);
        }
    );

    it.each([
        "ALLOCATING",
        "BOOTSTRAPPING",
        "RESUMING",
        "SUSPENDING",
        "DELETING"
    ] as AgentWorkspaceState[])(
        "never offers lifecycle mutations while observing %s",
        (state) => {
            props.status = { state };
            render();
            expect(container.querySelectorAll("button")).toHaveLength(0);
        }
    );

    it("hides paused/absent recovery controls during an automatic start/resume or current-state check", () => {
        for (const [state, action] of [
            ["ABSENT", "start"],
            ["SUSPENDED", "resume"]
        ] as const) {
            props = { ...props, status: { state }, action };
            render();
            expect(container.querySelectorAll("button")).toHaveLength(0);
            props = { ...props, action: undefined, loading: true };
            render();
            expect(container.querySelectorAll("button")).toHaveLength(0);
        }
    });

    it("shows lost-request diagnostics once with status-check recovery and no false spinner", () => {
        props.requestError = "Resume response lost; the outcome is unknown.";
        render();
        expect(container.querySelector("h2")?.textContent).toBe(
            "Unable to prepare your assistant"
        );
        expect(container.querySelector('[role="alert"]')?.textContent).toBe(
            props.requestError
        );
        expect(
            container.querySelector('[role="alert"]')?.getAttribute("data-type")
        ).toBe("error");
        expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);
        expect(container.querySelector("[data-spinner]")).toBeNull();
        expect(container.querySelector("button")?.textContent).toBe(
            "Check status / Retry"
        );
        expect(container.textContent).not.toContain("Resume conversation");
        render();
        expect(props.onRefresh).not.toHaveBeenCalled();
    });

    it.each([
        "SUSPENDING",
        "DELETING",
        "RESUMING",
        "BOOTSTRAPPING",
        "SUSPENDED",
        "ABSENT"
    ] as AgentWorkspaceState[])(
        "prioritizes an unconfirmed status error over retained %s and requires GET-first recovery",
        (state) => {
            props.status = { state };
            props.requestError = "Status connection failed";
            render();
            expect(container.querySelector("h2")?.textContent).toBe(
                "Unable to check your workspace"
            );
            expect(container.querySelector("[data-spinner]")).toBeNull();
            expect(container.querySelectorAll("button")).toHaveLength(1);
            expect(container.querySelector("button")?.textContent).toBe(
                "Check status / Retry"
            );
            expect(container.querySelector('[role="alert"]')?.textContent).toBe(
                "Status connection failed"
            );
        }
    );

    it.each([
        ["BOOTSTRAPPING", "info"],
        ["FAILED", "error"],
        ["DEGRADED", "warning"]
    ] as const)(
        "keeps %s backend detail in a secondary %s Message",
        (state, type) => {
            props.status = { state, message: "Useful backend diagnostic" };
            render();
            const diagnostic = Array.from(
                container.querySelectorAll("aside")
            ).find((node) => node.textContent === "Useful backend diagnostic")!;
            expect(diagnostic.getAttribute("data-type")).toBe(type);
            expect(container.querySelector("h2")?.textContent).not.toBe(
                "Useful backend diagnostic"
            );
        }
    );
});
