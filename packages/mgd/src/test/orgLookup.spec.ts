import { expect } from "chai";
import { MagdaClient } from "../client.js";
import {
    findExactOrganisations,
    findNearOrganisations,
    organisationsExist
} from "../orgLookup.js";
import { startMockServer, MockRoute } from "./mockServer.js";

const org = (id: string, title: string) => ({
    id,
    name: id,
    aspects: { "organization-details": { title, name: id } }
});

async function withServer<T>(
    routes: MockRoute[],
    fn: (client: MagdaClient, requests: { url: string }[]) => Promise<T>
) {
    const server = await startMockServer(routes);
    try {
        return await fn(
            new MagdaClient({ baseUrl: server.url }),
            server.requests
        );
    } finally {
        await server.close();
    }
}

const params = (url: string) => new URL(url, "http://x").searchParams;

/**
 * Split and decode an aspectQuery the way the registry does
 * (`AspectQuery.parse`): split at the last operator, then URL-decode the
 * value a second time.
 */
function asRegistryParses(q: string): [string, string, string] {
    const m = /^(.+)(:[!><=?~|]*)(.+)$/.exec(q)!;
    const decode = (v: string) => decodeURIComponent(v.replace(/\+/g, " "));
    return [decode(m[1]), m[2], decode(m[3])];
}

describe("organisation lookups", () => {
    it("finds exact matches by title or name, case-insensitively", async () => {
        await withServer(
            [
                {
                    method: "GET",
                    path: "/v0/registry/records",
                    body: { records: [org("org-1", "Bureau of Meteorology")] }
                }
            ],
            async (client, requests) => {
                const found = await findExactOrganisations(
                    client,
                    "bureau of meteorology"
                );
                expect(found).to.deep.equal([
                    {
                        id: "org-1",
                        title: "Bureau of Meteorology",
                        name: "org-1"
                    }
                ]);
                const q = params(requests[0].url);
                expect(q.getAll("aspect")).to.deep.equal([
                    "organization-details"
                ]);
                expect(
                    q.getAll("aspectOrQuery").map(asRegistryParses)
                ).to.deep.equal([
                    [
                        "organization-details.title",
                        ":?",
                        "bureau of meteorology"
                    ],
                    ["organization-details.name", ":?", "bureau of meteorology"]
                ]);
            }
        );
    });

    it("merges search and prefilter candidates, keeping only near matches", async () => {
        await withServer(
            [
                {
                    method: "GET",
                    path: "/v0/search/organisations",
                    body: {
                        hitCount: 2,
                        organisations: [
                            {
                                identifier: "org-1",
                                name: "Bureau of Meteorology"
                            },
                            {
                                identifier: "org-2",
                                name: "Bureau of Statistics"
                            }
                        ]
                    }
                },
                {
                    method: "GET",
                    path: "/v0/registry/records",
                    body: {
                        records: [
                            org("org-1", "Bureau of Meteorology"),
                            org("org-3", "Bureau of Meteorology Research")
                        ]
                    }
                }
            ],
            async (client) => {
                const { matches, warnings } = await findNearOrganisations(
                    client,
                    "Bureau of Meterology"
                );
                expect(matches.map((m) => m.id)).to.deep.equal(["org-1"]);
                expect(warnings).to.deep.equal([]);
            }
        );
    });

    it("falls back to the registry prefilter with a warning when search is unavailable", async () => {
        await withServer(
            [
                {
                    method: "GET",
                    path: "/v0/search/organisations",
                    status: 500,
                    body: { message: "down" }
                },
                {
                    method: "GET",
                    path: "/v0/registry/records",
                    body: { records: [org("org-1", "Corella Plains Research")] }
                }
            ],
            async (client) => {
                const { matches, warnings } = await findNearOrganisations(
                    client,
                    "Corella Plains Research Grp"
                );
                expect(matches.map((m) => m.id)).to.deep.equal(["org-1"]);
                expect(warnings).to.deep.equal([
                    "Organisation search is unavailable; near matches may be incomplete."
                ]);
            }
        );
    });

    it("escapes regex metacharacters in the prefilter query", async () => {
        await withServer(
            [
                {
                    method: "GET",
                    path: "/v0/search/organisations",
                    body: { organisations: [] }
                },
                {
                    method: "GET",
                    path: "/v0/registry/records",
                    body: { records: [] }
                }
            ],
            async (client, requests) => {
                await findNearOrganisations(client, "Acme (Water) Holdings");
                const queries = requests
                    .filter((r) => r.url.startsWith("/v0/registry/records"))
                    .map((r) => params(r.url).get("aspectQuery"));
                expect(queries).to.include("organization-details.title:~acme");
                expect(queries).to.include("organization-details.title:~water");
                for (const q of queries) expect(q).not.to.match(/[()]/);
            }
        );
    });

    for (const name of [
        "Health: Victoria",
        "R+D Unit",
        "100% Renewables",
        "Water (Data) Unit"
    ]) {
        it(`sends "${name}" so the registry reads it back unchanged`, async () => {
            await withServer(
                [
                    {
                        method: "GET",
                        path: "/v0/registry/records",
                        body: { records: [] }
                    }
                ],
                async (client, requests) => {
                    await findExactOrganisations(client, name);
                    const [, op, value] = asRegistryParses(
                        params(requests[0].url).getAll("aspectOrQuery")[0]
                    );
                    expect(op).to.equal(":?");
                    // Still LIKE-escaped: `%` must not act as a wildcard.
                    expect(value).to.equal(name.replace(/%/g, "\\%"));
                }
            );
        });
    }

    it("drops search-index candidates that aren't readable organisations, and survives a prefilter error", async () => {
        await withServer(
            [
                {
                    method: "GET",
                    path: "/v0/search/organisations",
                    body: {
                        organisations: [
                            {
                                identifier: "gone",
                                name: "Bureau of Meteorology"
                            }
                        ]
                    }
                },
                {
                    method: "GET",
                    path: "/v0/registry/records",
                    status: 500,
                    body: { message: "down" }
                },
                {
                    method: "GET",
                    path: "/v0/registry/records/gone",
                    status: 404,
                    body: { message: "not found" }
                }
            ],
            async (client) => {
                const { matches, warnings } = await findNearOrganisations(
                    client,
                    "Bureau of Meterology"
                );
                expect(matches).to.deep.equal([]);
                expect(warnings.join(" ")).to.contain("registry");
            }
        );
    });

    it("reports whether any organisation is readable", async () => {
        await withServer(
            [
                {
                    method: "GET",
                    path: "/v0/registry/records",
                    body: { records: [] }
                }
            ],
            async (client, requests) => {
                expect(await organisationsExist(client)).to.equal(false);
                expect(params(requests[0].url).get("limit")).to.equal("1");
            }
        );
    });
});
