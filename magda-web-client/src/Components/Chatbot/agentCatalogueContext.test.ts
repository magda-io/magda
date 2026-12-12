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
        "/dataset/a/details",
        "/dataset/a/distribution/f/details",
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
    it.each([
        ["/dataset/current/details", "current", undefined],
        ["/dataset/current/details/", "current", undefined],
        ["/dataset/with space/details", "with space", undefined],
        ["/dataset/current/distribution/file/details", "current", "file"],
        [
            "/dataset/current/distribution/file%20name/details/",
            "current",
            "file name"
        ]
    ])(
        "keeps the real read-only detail view %s eligible with canonical context",
        (pathname, datasetId, distributionId) => {
            const canonical =
                `/dataset/${encodeURIComponent(datasetId!)}` +
                (distributionId
                    ? `/distribution/${encodeURIComponent(distributionId)}`
                    : "");
            expect(isChatbotRoute(pathname!)).toBe(true);
            expect(
                catalogueContext(
                    { pathname: pathname!, search: "?q=water&token=secret" },
                    "https://magda.test/catalogue/"
                )
            ).toEqual({
                datasetId,
                ...(distributionId ? { distributionId } : {}),
                pageUrl: `https://magda.test/catalogue${canonical}`
            });
        }
    );
    it.each(["0", "2", "", "invalid"])(
        "keeps historical view access but omits unversioned ambient context for version=%s",
        (version) => {
            for (const pathname of [
                "/dataset/current/details",
                "/dataset/current/distribution/file/details"
            ]) {
                expect(isChatbotRoute(pathname)).toBe(true);
                expect(
                    catalogueContext(
                        { pathname, search: `?version=${version}&q=water` },
                        "https://magda.test"
                    )
                ).toBeNull();
            }
        }
    );
    it("does not treat an unrelated version parameter as a record-history view", () => {
        expect(
            catalogueContext(
                { pathname: "/search", search: "?q=water&version=2" },
                "https://magda.test"
            )
        ).toEqual({
            searchQuery: "water",
            pageUrl: "https://magda.test/search?q=water"
        });
        expect(
            catalogueContext(
                { pathname: "/organisations/org", search: "?version=2" },
                "https://magda.test"
            )
        ).toEqual({
            organisationId: "org",
            pageUrl: "https://magda.test/organisations/org"
        });
    });
    it.each([
        "/dataset/add/details",
        "/dataset/list/details",
        "/dataset/%65dit/details",
        "/dataset/draft/details",
        "/dataset/current/edit",
        "/dataset/current/details/edit",
        "/dataset/current/distribution/file/details/edit",
        "/dataset/current/distribution/file/versions",
        "/dataset/current/distribution/file%2Fsecret/details",
        "/dataset/current/distribution/file%252Fsecret/details"
    ])(
        "does not mistake an unsafe or unknown subroute %s for a details alias",
        (pathname) => {
            expect(isChatbotRoute(pathname)).toBe(false);
            expect(
                catalogueContext({ pathname, search: "" }, "https://magda.test")
            ).toBeNull();
        }
    );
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
