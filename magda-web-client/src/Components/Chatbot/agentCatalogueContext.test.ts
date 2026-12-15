import { catalogueContext, cataloguePath } from "./agentCatalogueContext";
import {
    forgetSearchBoxQueries,
    noteSearchBoxQuery
} from "helpers/searchBoxQueries";

afterEach(() => forgetSearchBoxQueries());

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
        "/search?q=" + "a".repeat(257)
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
            searchQueryFrom: "link",
            pageUrl: "https://magda.test/search?q=water+quality"
        });
    });
    it("accepts search text up to 256 characters", () => {
        expect(cataloguePath("/search?q=" + "a".repeat(256))).toBe(
            "/search?q=" + "a".repeat(256)
        );
        expect(
            catalogueContext(
                { pathname: "/search", search: "?q=" + "a".repeat(257) },
                "https://magda.test/"
            )
        ).toBeNull();
    });
    it("says whether the search text was entered in Magda's search box", () => {
        const context = () =>
            catalogueContext(
                { pathname: "/search", search: "?q=water+quality&page=2" },
                "https://magda.test/"
            );
        expect(context()?.searchQueryFrom).toBe("link");
        noteSearchBoxQuery("water quality");
        expect(context()?.searchQueryFrom).toBe("search-box");
        noteSearchBoxQuery("rain");
        expect(context()?.searchQueryFrom).toBe("search-box");
        expect(
            catalogueContext(
                { pathname: "/search", search: "?q=" },
                "https://magda.test/"
            )
        ).toEqual({ searchQuery: "", pageUrl: "https://magda.test/search?q=" });
    });
    it("remembers only the latest 20 search box entries", () => {
        for (let i = 0; i <= 20; i++) noteSearchBoxQuery(`q${i}`);
        const from = (q: string) =>
            catalogueContext(
                { pathname: "/search", search: `?q=${q}` },
                "https://magda.test/"
            )?.searchQueryFrom;
        expect(from("q0")).toBe("link");
        expect(from("q1")).toBe("search-box");
        expect(from("q20")).toBe("search-box");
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
        "extracts canonical context from the real read-only detail view %s",
        (pathname, datasetId, distributionId) => {
            const canonical =
                `/dataset/${encodeURIComponent(datasetId!)}` +
                (distributionId
                    ? `/distribution/${encodeURIComponent(distributionId)}`
                    : "");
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
            searchQueryFrom: "link",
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
            expect(
                catalogueContext({ pathname, search: "" }, "https://magda.test")
            ).toBeNull();
        }
    );
});
