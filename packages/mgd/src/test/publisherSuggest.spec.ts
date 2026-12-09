import { expect } from "chai";
import { Command } from "commander";
import { registerPublisherCommands } from "../commands/publisher.js";
import { rankCandidates } from "../publisherSuggest.js";
import { startMockServer, MockRoute } from "./mockServer.js";
import { captureStdout } from "./captureStdout.js";

const o = (id: string, title = id.toUpperCase()) => ({ id, title });
const empty = {
    stated: [],
    sources: [],
    created: [],
    recent: [],
    recentWithPublisher: 0,
    hinted: []
};

describe("rankCandidates", () => {
    it("orders by source: site default, source publisher, then recent", () => {
        const rows = rankCandidates(
            {
                ...empty,
                siteDefault: o("site"),
                sources: [o("src")],
                recent: [
                    { org: o("r1"), count: 4 },
                    { org: o("r2"), count: 1 }
                ],
                recentWithPublisher: 5
            },
            3
        );
        expect(rows.map((r) => [r.id, r.strong])).to.deep.equal([
            ["site", true],
            ["src", true],
            ["r1", false]
        ]);
        expect(rows[2].reasons).to.deep.equal(["recent:4"]);
    });

    it("merges one organisation from several sources into one row", () => {
        const rows = rankCandidates(
            {
                ...empty,
                sources: [o("a")],
                created: [o("a"), o("b")],
                hinted: [{ org: o("a"), reason: "hint-match" }]
            },
            3
        );
        expect(rows.map((r) => r.id)).to.deep.equal(["a", "b"]);
        expect(rows[0].reasons).to.deep.equal([
            "source-publisher",
            "created-by-you",
            "hint-match"
        ]);
    });

    it("makes a recent publisher strong only when it's on all of at least 3 datasets", () => {
        const strong = (count: number, total: number) =>
            rankCandidates(
                {
                    ...empty,
                    recent: [{ org: o("r"), count }],
                    recentWithPublisher: total
                },
                3
            )[0].strong;
        expect(strong(3, 3)).to.equal(true);
        expect(strong(2, 2)).to.equal(false);
        expect(strong(3, 4)).to.equal(false);
    });

    it("never makes hints strong, but a stated exact name is", () => {
        const rows = rankCandidates(
            {
                ...empty,
                stated: [o("s")],
                hinted: [
                    { org: o("h"), reason: "hint-match" },
                    { org: o("u"), reason: "org-unit-match" }
                ]
            },
            3
        );
        expect(rows.map((r) => [r.id, r.strong, r.reasons[0]])).to.deep.equal([
            ["s", true, "name-match"],
            ["h", false, "hint-match"],
            ["u", false, "org-unit-match"]
        ]);
    });

    it("respects the limit", () => {
        const rows = rankCandidates(
            { ...empty, created: [o("a"), o("b"), o("c"), o("d")] },
            3
        );
        expect(rows).to.have.length(3);
    });
});

// --- the command, against a mock site --------------------------------------

const orgRecord = (id: string, title: string) => ({
    id,
    name: id,
    aspects: { "organization-details": { title, name: id } }
});

interface Site {
    serverConfig?: { status?: number; body: string };
    decision?: { status?: number; body: unknown };
    orgs?: Record<string, string>;
    exact?: Record<string, string[]>;
}

function siteRoutes(site: Site): MockRoute[] {
    const orgs = site.orgs ?? {};
    return [
        {
            method: "GET",
            path: "/server-config.js",
            handler: (_req, res) => {
                const c = site.serverConfig ?? {
                    body: "window.magda_server_config = {};"
                };
                res.writeHead(c.status ?? 200, {
                    "content-type": "application/javascript"
                }).end(c.body);
            }
        },
        {
            method: "GET",
            path: "/v0/auth/users/whoami",
            body: { id: "u1", orgUnitId: "ou1" }
        },
        {
            method: "GET",
            path: "/v0/auth/orgunits/ou1",
            body: { id: "ou1", name: "Water Data Unit" }
        },
        {
            method: "POST",
            path: "/v0/auth/opa/batchDecision",
            status: site.decision?.status ?? 200,
            body: site.decision?.body ?? { results: [true] }
        },
        {
            method: "GET",
            path: "/v0/search/organisations",
            body: { organisations: [] }
        },
        {
            method: "GET",
            path: /^\/v0\/registry\/records\/[^/]+$/,
            handler: (req, res) => {
                const id = decodeURIComponent(
                    (req.url || "").split("?")[0].split("/").pop()!
                );
                const body = orgs[id]
                    ? orgRecord(id, orgs[id])
                    : id === "ds-1"
                    ? {
                          id,
                          name: id,
                          aspects: {
                              "dcat-dataset-strings": { title: "Rainfall" }
                          }
                      }
                    : undefined;
                res.writeHead(body ? 200 : 404, {
                    "content-type": "application/json"
                }).end(JSON.stringify(body ?? { message: "not found" }));
            }
        },
        {
            method: "GET",
            path: "/v0/registry/records",
            handler: (req, res) => {
                const q = new URL(req.url || "", "http://x").searchParams;
                let records: unknown[] = [];
                const or = q.getAll("aspectOrQuery");
                if (or.length) {
                    const text = or[0].split(":?")[1].toLowerCase();
                    records = (site.exact?.[text] ?? []).map((id) =>
                        orgRecord(id, orgs[id])
                    );
                } else if (q.get("limit") === "1") {
                    records = Object.keys(orgs)
                        .slice(0, 1)
                        .map((id) => orgRecord(id, orgs[id]));
                } else if (
                    (q.get("aspectQuery") || "").startsWith(
                        "organization-details.title:~"
                    )
                ) {
                    const token = q.get("aspectQuery")!.split(":~")[1];
                    records = Object.entries(orgs)
                        .filter(([, t]) => t.toLowerCase().includes(token))
                        .map(([id, t]) => orgRecord(id, t));
                }
                res.writeHead(200, { "content-type": "application/json" }).end(
                    JSON.stringify({ records })
                );
            }
        }
    ];
}

async function suggest(argv: string[], site: Site) {
    const server = await startMockServer(siteRoutes(site));
    const orig = process.env.MGD_BASE_URL;
    process.env.MGD_BASE_URL = server.url;
    try {
        const program = new Command();
        registerPublisherCommands(program);
        const out = await captureStdout(() =>
            program.parseAsync(["publisher", "suggest", ...argv, "--json"], {
                from: "user"
            })
        );
        return JSON.parse(out);
    } finally {
        if (orig === undefined) delete process.env.MGD_BASE_URL;
        else process.env.MGD_BASE_URL = orig;
        await server.close();
    }
}

describe("publisher suggest", () => {
    it("offers a set site default first, as strong", async () => {
        const result = await suggest([], {
            serverConfig: {
                body:
                    'window.magda_server_config = {"defaultOrganizationId":"org-9"};'
            },
            orgs: { "org-9": "Example Agency" }
        });
        expect(result.siteDefault).to.deep.equal({
            id: "org-9",
            title: "Example Agency",
            name: "org-9"
        });
        expect(result.existing[0]).to.include({ id: "org-9", strong: true });
        expect(result.existing[0].reasons).to.deep.equal(["site-default"]);
        expect(result.canCreate).to.equal(true);
        expect(result.organisationsExist).to.equal(true);
        expect(result.orgUnitName).to.equal("Water Data Unit");
    });

    it("ignores an unset site default without a warning", async () => {
        const result = await suggest([], {});
        expect(result.siteDefault).to.equal(null);
        expect(result.warnings).to.deep.equal([]);
        expect(result.organisationsExist).to.equal(false);
    });

    it("warns when server-config.js isn't the config script", async () => {
        const result = await suggest([], {
            serverConfig: { body: "<!doctype html><html></html>" }
        });
        expect(result.siteDefault).to.equal(null);
        expect(result.warnings.join(" ")).to.contain("site default");
    });

    it("warns when the site default isn't a readable organisation", async () => {
        const result = await suggest([], {
            serverConfig: {
                body:
                    'window.magda_server_config = {"defaultOrganizationId":"gone"};'
            }
        });
        expect(result.siteDefault).to.equal(null);
        expect(result.warnings.join(" ")).to.contain("gone");
    });

    it("reports canCreate false, with a warning, when the check fails", async () => {
        const denied = await suggest([], {
            decision: { body: { results: [false] } }
        });
        expect(denied.canCreate).to.equal(false);
        expect(denied.warnings).to.deep.equal([]);
        const broken = await suggest([], {
            decision: { status: 500, body: { message: "down" } }
        });
        expect(broken.canCreate).to.equal(false);
        expect(broken.warnings.join(" ")).to.contain("create");
    });

    it("checks stated names and hints for exact and near matches", async () => {
        const result = await suggest(
            ["--name", "Bureau of Meterology", "--hint", "BoM"],
            {
                orgs: { "org-1": "Bureau of Meteorology", "org-2": "BoM" },
                exact: { bom: ["org-2"] }
            }
        );
        const byName = Object.fromEntries(
            result.names.map((n: any) => [n.name, n])
        );
        expect(byName["Bureau of Meterology"]).to.include({
            from: "name",
            exact: null
        });
        expect(
            byName["Bureau of Meterology"].near.map((o: any) => o.id)
        ).to.deep.equal(["org-1"]);
        expect(byName["BoM"].from).to.equal("hint");
        expect(byName["BoM"].exact.id).to.equal("org-2");
        expect(byName["Water Data Unit"].from).to.equal("orgUnit");
        // A hint's exact match is offered, but not as strong.
        const org2 = result.existing.find((e: any) => e.id === "org-2");
        expect(org2).to.include({ strong: false });
        expect(org2.reasons).to.include("hint-match");
    });

    it("reports each dataset's current publisher", async () => {
        const result = await suggest(["ds-1"], {});
        expect(result.datasets).to.deep.equal([
            { id: "ds-1", title: "Rainfall", publisher: null }
        ]);
    });
});
