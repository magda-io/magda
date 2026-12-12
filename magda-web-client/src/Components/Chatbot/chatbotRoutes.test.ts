import { matchPath } from "react-router-dom";
import { chatbotPageRoutes, matchesChatbotRoute } from "./chatbotRoutes";

// Freeze the original legacy Switch coverage independently of the production
// definitions, including its broad prefixes, case handling and exact flags.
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

describe("shared chatbot UI route policy (not a catalogue security boundary)", () => {
    it("retains the original legacy route definitions and order", () => {
        expect(
            chatbotPageRoutes.map(({ path, exact }) =>
                exact ? { path, exact } : { path }
            )
        ).toEqual(originalLegacyRoutes);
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
    ])("preserves legacy Switch matching for %s", (pathname) => {
        expect(matchesChatbotRoute(pathname, "legacy")).toBe(
            originalLegacyRoutes.some((route) => !!matchPath(pathname, route))
        );
    });

    it.each([
        "/home",
        "/home///",
        "/search",
        "/organisations",
        "/organisations/org",
        "/drafts",
        "/all-datasets",
        "/dataset/d",
        "/dataset/with space/details",
        "/dataset/d/details/",
        "/dataset/d/distribution/f",
        "/dataset/d/distribution/f/details/",
        "/page/about",
        "/error"
    ])("recognises the supported agent UI page %s", (pathname) => {
        expect(matchesChatbotRoute(pathname, "agent")).toBe(true);
    });

    it.each([
        "/",
        "/settings/agent-workspace",
        "/admin",
        "/login",
        "/suggest",
        "/HOME",
        "/dataset/add",
        "/dataset/list",
        "/dataset/edit",
        "/dataset/draft",
        "/dataset/drafts",
        "/dataset/EDIT/details",
        "/dataset/%65dit/details",
        "/dataset/add/step",
        "/dataset/d/edit",
        "/dataset/d/details/edit",
        "/dataset/d/distribution/f/details/edit",
        "/dataset/d/distribution/f/versions",
        "/organisations/org/edit",
        "/page/about/nested",
        "/dataset/%zz",
        "/dataset/%E0"
    ])(
        "retains agent action/admin/unknown-view exclusions for %s",
        (pathname) => {
            expect(matchesChatbotRoute(pathname, "agent")).toBe(false);
        }
    );

    it("keeps intentional agent exclusions separate from legacy prefix coverage", () => {
        for (const pathname of [
            "/dataset/add",
            "/dataset/d/edit",
            "/organisations/org/edit",
            "/page/about/nested"
        ]) {
            expect(matchesChatbotRoute(pathname, "legacy")).toBe(true);
            expect(matchesChatbotRoute(pathname, "agent")).toBe(false);
        }
    });
});
