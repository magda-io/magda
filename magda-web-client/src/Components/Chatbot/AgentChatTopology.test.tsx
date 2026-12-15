import React from "react";
import { createRoot, Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { Router } from "react-router-dom";
import { createMemoryHistory } from "history";
import AppContainer from "../../AppContainer";
import { config } from "../../config";

// Exercise the real AppContainer/Footer/ErrorHandler/ChatBoxRoutes ownership tree.
// Only application services and the expensive drawer/runtime surface are mocked;
// this integration intentionally makes no network or workspace lifecycle calls.
jest.mock("react", () =>
    jest.requireActual(
        require.resolve("react", { paths: [require.resolve("react-dom")] })
    )
);
let mockState: any;
let mockSmallViewport = false;
let mockShowError = true;
const mockOpenings = new Set<any>();
let mockDrawerMounts = 0;
let mockDrawerUnmounts = 0;
jest.mock("react-redux", () => ({
    useSelector: (selector: any) => selector(mockState),
    connect: (select: any, actions: any) => (Component: any) => (
        props: any
    ) => {
        const React = require("react");
        const bound =
            typeof actions === "function" ? actions(() => undefined) : actions;
        return React.createElement(Component, {
            ...(select ? select(mockState) : {}),
            ...bound,
            ...props
        });
    }
}));
jest.mock("../../config", () => ({
    config: {
        enableChatbot: true,
        useAgentWorkspaceForChatbot: true,
        featureFlags: { agentWorkspace: true },
        fallbackUrl: "",
        showNotificationBanner: false
    }
}));
jest.mock("../../actions/userManagementActions", () => ({
    requestWhoAmI: () => ({ type: "TEST_WHOAMI" })
}));
jest.mock("../../actions/contentActions", () => ({
    fetchContent: () => ({ type: "TEST_CONTENT" })
}));
jest.mock("../../actions/topNotificationAction", () => ({
    hideTopNotification: () => ({ type: "TEST_DISMISS" })
}));
jest.mock("../../externalPluginComponents", () => ({
    getPluginFooter: () => null
}));
jest.mock("../../helpers/popupUtils", () => ({ inPopUpMode: () => false }));
jest.mock("../../helpers/siteLinks", () => ({
    getFooterLinkProps: (link: any) => ({ href: link.href }),
    fullPageLoadOnClick: () => undefined
}));
jest.mock("../Common/CommonLink", () => ({ children, ...props }: any) => (
    <a {...props}>{children}</a>
));
jest.mock("../Common/Responsive", () => ({
    Small: ({ children }: any) => children(mockSmallViewport),
    Medium: ({ children }: any) => children(!mockSmallViewport)
}));
jest.mock("../Common/Banner", () => () => null);
jest.mock("../Common/Notification", () => () => null);
jest.mock("../i18n/MagdaDocumentTitle", () => ({ children }: any) => (
    <>{children}</>
));
jest.mock("../SQLConsole/SQLConsoleRoutes", () => () => null);
jest.mock("../../Routes", () => ({
    __esModule: true,
    default: function MockRoutes() {
        const React = require("react");
        const { useLocation } = require("react-router-dom");
        const ErrorHandler = require("../Error/ErrorHandler").default;
        const location = useLocation();
        return (
            <main data-route={location.pathname}>
                {mockShowError ? (
                    <ErrorHandler
                        error={{
                            title: "Catalogue error",
                            detail:
                                "Actual error/footer chatbot-route consumers coexist"
                        }}
                    />
                ) : null}
            </main>
        );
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
jest.mock("./ChatBoxLaunchButton", () => ({
    __esModule: true,
    default: () => (
        <button data-legacy-launcher="true">Legacy WebGPU launcher</button>
    )
}));
jest.mock("./AgentChatBox", () => ({
    __esModule: true,
    default: function MockAgentChatBox({
        userId,
        onClose,
        openingPreparation
    }: any) {
        const React = require("react");
        mockOpenings.add(openingPreparation);
        React.useEffect(() => {
            mockDrawerMounts++;
            return () => {
                mockDrawerUnmounts++;
            };
        }, []);
        return (
            <section data-agent-drawer="true">
                <iframe
                    title="Topology agent runtime"
                    src={`about:blank#${userId}`}
                />
                <button onClick={onClose}>Close topology drawer</button>
            </section>
        );
    }
}));

describe("Chatbot routing ownership in the actual application/footer/error topology", () => {
    let root: Root;
    let container: HTMLDivElement;
    let history: ReturnType<typeof createMemoryHistory>;
    const agentButtons = () =>
        Array.from(container.querySelectorAll("button")).filter(
            (button) => button.textContent === "Chat to Magda"
        );
    const frame = () =>
        container.querySelector<HTMLIFrameElement>(
            'iframe[title="Topology agent runtime"]'
        );
    const render = (Component: any = AppContainer) =>
        act(() =>
            root.render(
                <Router history={history}>
                    <Component />
                </Router>
            )
        );
    const flush = () =>
        act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });
    const open = async () => {
        expect(agentButtons()).toHaveLength(1);
        act(() =>
            agentButtons()[0].dispatchEvent(
                new MouseEvent("click", { bubbles: true })
            )
        );
        await flush();
        expect(container.querySelectorAll("[data-agent-drawer]")).toHaveLength(
            1
        );
        expect(container.querySelectorAll("iframe")).toHaveLength(1);
    };
    beforeAll(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    });
    beforeEach(() => {
        mockSmallViewport = false;
        mockShowError = true;
        mockOpenings.clear();
        mockDrawerMounts = 0;
        mockDrawerUnmounts = 0;
        sessionStorage.clear();
        config.enableChatbot = true;
        config.useAgentWorkspaceForChatbot = true;
        config.featureFlags.agentWorkspace = true;
        mockState = {
            userManagement: {
                user: { id: "topology-user", workspaceAccess: true },
                isSigningOut: false
            },
            content: {
                footerMediumNavs: [
                    {
                        label: "Medium footer",
                        links: [{ label: "Medium docs", href: "/page/docs" }]
                    }
                ],
                footerSmallNavs: [
                    {
                        label: "Small footer",
                        links: [{ label: "Small docs", href: "/page/docs" }]
                    }
                ],
                footerCopyRightItems: []
            },
            topNotification: { visible: false }
        };
        history = createMemoryHistory({ initialEntries: ["/home"] });
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
    });

    it("has one stable agent owner despite simultaneous real Footer and ErrorHandler route consumers", async () => {
        render();
        expect(
            container.querySelectorAll('footer[aria-label="footer"]')
        ).toHaveLength(1);
        expect(
            container.querySelectorAll(".au-page-alerts--error")
        ).toHaveLength(1);
        expect(agentButtons()).toHaveLength(1);
        expect(
            container.querySelectorAll(".magda-chat-box-outer-container")
        ).toHaveLength(1);
        expect(
            container.querySelectorAll("[data-legacy-launcher]")
        ).toHaveLength(0);
        expect(frame()).toBeNull();
        expect(mockOpenings.size).toBe(0);
        await open();
        const original = frame();
        const src = original!.src;
        const intent = Array.from(mockOpenings)[0];
        expect(intent.pending).toBe(true);
        for (const route of [
            "/search?q=water",
            "/dataset/first",
            "/dataset/first/details?q=",
            "/dataset/first/distribution/file/details",
            "/dataset/first/distribution/file/details?version=0",
            "/error",
            "/home"
        ]) {
            act(() => history.push(route));
            mockSmallViewport = !mockSmallViewport;
            mockState.content.footerCopyRightItems = mockSmallViewport
                ? [
                      {
                          logoSrc: "/footer.svg",
                          logoAlt: "Footer logo",
                          href: "/home"
                      }
                  ]
                : [];
            render();
            await flush();
            expect(agentButtons()).toHaveLength(1);
            expect(
                container.querySelectorAll(".magda-chat-box-outer-container")
            ).toHaveLength(1);
            expect(
                container.querySelectorAll("[data-legacy-launcher]")
            ).toHaveLength(0);
            expect(frame()).toBe(original);
            expect(frame()!.src).toBe(src);
            expect(mockOpenings.size).toBe(1);
            expect(Array.from(mockOpenings)[0]).toBe(intent);
            expect(intent.pending).toBe(true);
            expect(mockDrawerMounts).toBe(1);
            expect(mockDrawerUnmounts).toBe(0);
            expect(container.textContent).toContain(
                mockSmallViewport ? "Small footer" : "Medium footer"
            );
        }
        act(() => history.goBack());
        expect(frame()).toBe(original);
        act(() => history.goForward());
        expect(frame()).toBe(original);
        act(() => document.dispatchEvent(new Event("visibilitychange")));
        expect(mockOpenings.size).toBe(1);
    });

    it("keeps legacy Footer/ErrorHandler consumers legacy-only and never creates an agent owner", async () => {
        config.useAgentWorkspaceForChatbot = false;
        mockShowError = false;
        render();
        expect(
            container.querySelectorAll("[data-legacy-launcher]")
        ).toHaveLength(1);
        expect(agentButtons()).toHaveLength(0);
        mockShowError = true;
        render();
        // Preserve the existing two legacy consumer locations; do not silently
        // change WebGPU ownership while guaranteeing no duplicate agent host.
        expect(
            container.querySelectorAll("[data-legacy-launcher]")
        ).toHaveLength(2);
        act(() => history.push("/dataset/first/details"));
        await flush();
        expect(
            container.querySelectorAll("[data-legacy-launcher]")
        ).toHaveLength(2);
        expect(agentButtons()).toHaveLength(0);
        expect(frame()).toBeNull();
        expect(mockOpenings.size).toBe(0);
        expect(mockDrawerMounts).toBe(0);
    });
});
