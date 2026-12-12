import { isAgentChatbotRoute } from "./agentChatbotRoutes";

describe("agent chatbot UI routes (independent of legacy routes and context validation)", () => {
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
    ])("recognises the supported UI page %s", (pathname) => {
        expect(isAgentChatbotRoute(pathname)).toBe(true);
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
        "excludes action/admin/unknown views and malformed paths: %s",
        (pathname) => {
            expect(isAgentChatbotRoute(pathname)).toBe(false);
        }
    );
});
