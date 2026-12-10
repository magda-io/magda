import {
    catalogueContext,
    cataloguePath,
    isChatbotRoute
} from "./agentCatalogueContext";

describe("catalogue navigation boundary", () => {
    it.each([
        ["/dataset/abc-123", "/dataset/abc-123"],
        [
            "/dataset/a%3Ab/distribution/file.csv",
            "/dataset/a%3Ab/distribution/file.csv"
        ],
        ["/organisations/org-123", "/organisations/org-123"],
        ["/dataset/a%20b", "/dataset/a%20b"],
        ["/search?q=water%20quality", "/search?q=water+quality"],
        ["/search?q=rain%26water", "/search?q=rain%26water"],
        ["/search", "/search"]
    ])("accepts read-only destination %s", (path, expected) =>
        expect(cataloguePath(path)).toBe(expected)
    );
    it.each([
        "https://evil.test/dataset/a",
        "//evil.test/search",
        "/api/v0/registry/records/a",
        "/settings/agent-workspace",
        "/dataset/add",
        "/dataset/list",
        "/dataset/edit",
        "/dataset/%65dit",
        "/dataset/a/edit",
        "/dataset/../a",
        "/dataset/%2e%2e",
        "/dataset/a%2Fb",
        "/dataset/a%252fb",
        "/dataset/a\\b",
        "/dataset/a#anchor",
        "/dataset/a?redirect=evil",
        "/search?redirect=https://evil.test",
        "/search?q=a&q=b",
        "/search?q=%zz",
        "/search?q=%ff",
        "/search?q=a%00b",
        "/search?q=a?x=b",
        "/search?q=a&filter=b",
        "/dataset/",
        "/dataset/a b",
        "/search?q=" + "a".repeat(1001)
    ])("rejects unsafe or ambiguous destination %s", (path) =>
        expect(cataloguePath(path)).toBeUndefined()
    );
    it("does not include private parameters or stale record metadata", () => {
        expect(
            catalogueContext(
                {
                    pathname: "/dataset/current/distribution/file",
                    search: "?token=secret"
                },
                "https://magda.test/catalogue/"
            )
        ).toEqual({
            datasetId: "current",
            distributionId: "file",
            pageUrl:
                "https://magda.test/catalogue/dataset/current/distribution/file"
        });
        expect(
            catalogueContext(
                { pathname: "/home", search: "" },
                "https://magda.test/"
            )
        ).toBeNull();
        expect(
            catalogueContext(
                { pathname: "/search", search: "?q=water+quality" },
                "https://magda.test/"
            )
        ).toEqual({
            searchQuery: "water quality",
            pageUrl: "https://magda.test/search?q=water+quality"
        });
    });
    it("covers original catalogue pages without retaining clients on Settings/admin", () => {
        [
            "/home",
            "/search",
            "/organisations",
            "/organisations/org",
            "/drafts",
            "/all-datasets",
            "/dataset/d",
            "/dataset/d/distribution/f",
            "/page/about",
            "/error"
        ].forEach((path) => expect(isChatbotRoute(path)).toBe(true));
        [
            "/settings/agent-workspace",
            "/admin",
            "/login",
            "/dataset/add"
        ].forEach((path) => expect(isChatbotRoute(path)).toBe(false));
    });
});
