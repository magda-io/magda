import React from "react";
import { createRoot, Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { matchPath, Router } from "react-router-dom";
import { createMemoryHistory } from "history";
import { config } from "../../config";
import ChatBoxRoutes from "./ChatBoxRoutes";

jest.mock("react", () =>
    jest.requireActual(
        require.resolve("react", { paths: [require.resolve("react-dom")] })
    )
);
jest.mock("../../config", () => ({
    config: { enableChatbot: true, useAgentWorkspaceForChatbot: false }
}));
let mockMounts = 0;
let mockUnmounts = 0;
jest.mock("./ChatBoxLaunchButton", () => {
    const React = jest.requireActual(
        require.resolve("react", { paths: [require.resolve("react-dom")] })
    );
    const { useRouteMatch } = jest.requireActual("react-router-dom");
    return function LegacyLauncher() {
        const match = useRouteMatch();
        const [open, setOpen] = React.useState(false);
        React.useEffect(() => {
            mockMounts++;
            return () => {
                mockUnmounts++;
            };
        }, []);
        return (
            <button
                data-route-match={JSON.stringify(match)}
                onClick={() => setOpen(!open)}
            >
                {open ? "Legacy chat open" : "Legacy chat closed"}
            </button>
        );
    };
});

// Independent snapshot of the original legacy Switch's coverage and order.
const originalLegacyRoutes = [
    { path: "/home", exact: true },
    { path: "/organisations(/)*(.)*" },
    { path: "/search", exact: true },
    { path: "/drafts", exact: true },
    { path: "/all-datasets", exact: true },
    { path: "/dataset/:datasetId/distribution/:distributionId" },
    { path: "/dataset/:datasetId" },
    { path: "/page/:pageId" },
    { path: "/error", exact: true }
];

describe("original legacy ChatBoxRoutes Switch and Route definitions", () => {
    let root: Root;
    let container: HTMLDivElement;
    let history: ReturnType<typeof createMemoryHistory>;
    const render = () =>
        act(() =>
            root.render(
                <Router history={history}>
                    <ChatBoxRoutes />
                </Router>
            )
        );
    beforeAll(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    });
    beforeEach(() => {
        mockMounts = 0;
        mockUnmounts = 0;
        config.enableChatbot = true;
        config.useAgentWorkspaceForChatbot = false;
        history = createMemoryHistory({ initialEntries: ["/home"] });
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
    });

    it.each([
        "/",
        "/home",
        "/home/",
        "/home/nested",
        "/HOME",
        "/search",
        "/search/nested",
        "/drafts",
        "/all-datasets",
        "/error",
        "/error/nested",
        "/organisations",
        "/organisations/",
        "/organisations/org",
        "/organisations/org/edit",
        "/organisations-other",
        "/dataset",
        "/dataset/d",
        "/dataset/d/",
        "/dataset/d/details",
        "/dataset/d/details/nested",
        "/dataset/add",
        "/dataset/add/step",
        "/dataset/edit",
        "/DATASET/D",
        "/dataset/d/distribution/f",
        "/dataset/d/distribution/f/details",
        "/dataset/d/distribution/f/versions",
        "/page/about",
        "/page/about/nested",
        "/settings/agent-workspace",
        "/admin",
        "/login"
    ])(
        "preserves original rendered legacy coverage and first match for %s",
        (pathname) => {
            act(() => history.replace(pathname));
            render();
            const expected = originalLegacyRoutes
                .map((route) => matchPath(pathname, route))
                .find(Boolean);
            const button = container.querySelector("button");
            expect(!!button).toBe(!!expected);
            if (expected)
                expect(
                    JSON.parse(button!.getAttribute("data-route-match")!)
                ).toEqual(expected);
        }
    );

    it("keeps one stateful legacy launcher across matching route changes and Back/Forward", () => {
        render();
        act(() => container.querySelector("button")!.click());
        const button = container.querySelector("button");
        for (const pathname of [
            "/search",
            "/dataset/d",
            "/dataset/d/details",
            "/dataset/d/distribution/f/details",
            "/organisations/org/edit",
            "/page/about/nested",
            "/error"
        ]) {
            act(() => history.push(pathname));
            expect(container.querySelector("button")).toBe(button);
            expect(button?.textContent).toBe("Legacy chat open");
        }
        act(() => history.goBack());
        act(() => history.goForward());
        expect(container.querySelector("button")).toBe(button);
        expect(mockMounts).toBe(1);
        expect(mockUnmounts).toBe(0);
    });

    it("retains the original specific Route match and params for legacy descendants", () => {
        render();
        act(() => history.push("/dataset/d/details"));
        expect(
            JSON.parse(
                container
                    .querySelector("button")!
                    .getAttribute("data-route-match")!
            )
        ).toEqual({
            path: "/dataset/:datasetId",
            url: "/dataset/d",
            isExact: false,
            params: { datasetId: "d" }
        });
        act(() => history.push("/dataset/d/distribution/f/details"));
        expect(
            JSON.parse(
                container
                    .querySelector("button")!
                    .getAttribute("data-route-match")!
            )
        ).toEqual({
            path: "/dataset/:datasetId/distribution/:distributionId",
            url: "/dataset/d/distribution/f",
            isExact: false,
            params: { datasetId: "d", distributionId: "f" }
        });
        expect(mockMounts).toBe(1);
        expect(mockUnmounts).toBe(0);
    });

    it("disconnects the legacy route child on unsupported pages as before", () => {
        render();
        act(() => history.push("/settings/agent-workspace"));
        expect(container.querySelector("button")).toBeNull();
        expect(mockUnmounts).toBe(1);
        act(() => history.push("/home"));
        expect(container.querySelector("button")?.textContent).toBe(
            "Legacy chat closed"
        );
        expect(mockMounts).toBe(2);
    });

    it.each(["master disabled", "agent selected"])(
        "does not mount legacy content when %s",
        (condition) => {
            if (condition === "master disabled") config.enableChatbot = false;
            else config.useAgentWorkspaceForChatbot = true;
            render();
            expect(container.querySelector("button")).toBeNull();
            expect(mockMounts).toBe(0);
        }
    );
});
