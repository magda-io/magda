import { expect } from "chai";
import { Command } from "commander";
import { registerPublisherCommands } from "../commands/publisher.js";
import { publisherPatch } from "../publisher.js";
import { startMockServer, MockRoute, RecordedRequest } from "./mockServer.js";
import { captureStdout } from "./captureStdout.js";

const orgRoute: MockRoute = {
    method: "GET",
    path: "/v0/registry/records/org-1",
    body: {
        id: "org-1",
        name: "bom",
        aspects: {
            "organization-details": { title: "Bureau of Meteorology" }
        }
    }
};

function dataset(id: string, withDcat = true): MockRoute {
    return {
        method: "GET",
        path: `/v0/registry/records/${id}`,
        body: {
            id,
            name: id,
            aspects: withDcat
                ? { "dcat-dataset-strings": { title: `Title ${id}` } }
                : {}
        }
    };
}

const patchRoute: MockRoute = {
    method: "PATCH",
    path: /^\/v0\/registry\/records\/[^/]+$/,
    handler: (_req, res) => {
        res.writeHead(200, {
            "content-type": "application/json",
            "x-magda-event-id": "42"
        }).end("{}");
    }
};

const versionRoutes: MockRoute[] = [
    {
        method: "GET",
        path: /\/aspects\/version$/,
        body: {
            currentVersionNumber: 0,
            versions: [
                {
                    versionNumber: 0,
                    createTime: "2026-01-01T00:00:00.000Z",
                    description: "initial",
                    title: "t",
                    eventId: 1
                }
            ]
        }
    },
    { method: "PUT", path: /\/aspects\/version$/, body: {} }
];
const whoami: MockRoute = {
    method: "GET",
    path: "/v0/auth/users/whoami",
    body: { id: "u1" }
};

async function run(argv: string[], routes: MockRoute[]) {
    const server = await startMockServer(routes);
    const orig = process.env.MGD_BASE_URL;
    process.env.MGD_BASE_URL = server.url;
    try {
        const program = new Command();
        registerPublisherCommands(program);
        let error: unknown;
        const out = await captureStdout(() =>
            program.parseAsync(argv, { from: "user" }).catch((e) => (error = e))
        );
        const patches = (server.requests as RecordedRequest[])
            .filter((r) => r.method === "PATCH")
            .map((r) => ({ url: r.url, ops: JSON.parse(r.body.toString()) }));
        const versionPuts = server.requests.filter(
            (r) => r.method === "PUT" && r.url.endsWith("/aspects/version")
        );
        return { out, error, patches, versionPuts };
    } finally {
        if (orig === undefined) delete process.env.MGD_BASE_URL;
        else process.env.MGD_BASE_URL = orig;
        await server.close();
    }
}

const org = { id: "org-1", title: "Bureau of Meteorology" };

describe("publisher set", () => {
    it("patches only the mirror field when dcat-dataset-strings exists", () => {
        expect(
            publisherPatch(
                { aspects: { "dcat-dataset-strings": { title: "x" } } },
                org
            )
        ).to.deep.equal([
            {
                op: "add",
                path: "/aspects/dataset-publisher",
                value: { publisher: "org-1" }
            },
            {
                op: "add",
                path: "/aspects/dcat-dataset-strings/publisher",
                value: "Bureau of Meteorology"
            }
        ]);
    });

    it("adds the whole mirror aspect when it's missing", () => {
        expect(publisherPatch({ aspects: {} }, org)[1]).to.deep.equal({
            op: "add",
            path: "/aspects/dcat-dataset-strings",
            value: { publisher: "Bureau of Meteorology" }
        });
    });

    it("writes both fields in one record PATCH and bumps the version", async () => {
        const { out, patches, versionPuts } = await run(
            ["publisher", "set", "--org", "org-1", "ds-1", "--json"],
            [orgRoute, dataset("ds-1"), patchRoute, whoami, ...versionRoutes]
        );
        expect(patches).to.have.length(1);
        expect(patches[0].url).to.equal("/v0/registry/records/ds-1");
        expect(patches[0].ops.map((o: any) => o.path)).to.deep.equal([
            "/aspects/dataset-publisher",
            "/aspects/dcat-dataset-strings/publisher"
        ]);
        expect(versionPuts).to.have.length(1);
        const version = JSON.parse(versionPuts[0].body.toString());
        expect(version.currentVersionNumber).to.equal(1);
        expect(version.versions[1].description).to.equal(
            "Publisher set to Bureau of Meteorology"
        );
        expect(JSON.parse(out)).to.deep.equal({
            organisation: {
                id: "org-1",
                title: "Bureau of Meteorology",
                name: "bom"
            },
            results: [{ datasetId: "ds-1", ok: true, versionNumber: 1 }]
        });
    });

    it("does nothing when the dataset already has that publisher", async () => {
        const { out, patches, versionPuts } = await run(
            ["publisher", "set", "--org", "org-1", "ds-1", "--json"],
            [
                orgRoute,
                {
                    method: "GET",
                    path: "/v0/registry/records/ds-1",
                    body: {
                        id: "ds-1",
                        aspects: {
                            "dataset-publisher": { publisher: "org-1" },
                            "dcat-dataset-strings": {
                                title: "t",
                                publisher: "Bureau of Meteorology"
                            }
                        }
                    }
                },
                patchRoute,
                whoami,
                ...versionRoutes
            ]
        );
        expect(patches).to.have.length(0);
        expect(versionPuts).to.have.length(0);
        expect(JSON.parse(out).results).to.deep.equal([
            { datasetId: "ds-1", ok: true, unchanged: true }
        ]);
    });

    const withOtherPublisher: MockRoute = {
        method: "GET",
        path: "/v0/registry/records/ds-1",
        body: {
            id: "ds-1",
            aspects: {
                "dataset-publisher": { publisher: "org-other" },
                "dcat-dataset-strings": { title: "t", publisher: "Other" }
            }
        }
    };

    it("won't replace a different publisher without --replace", async () => {
        const { error, out, patches } = await run(
            ["publisher", "set", "--org", "org-1", "ds-1", "--json"],
            [orgRoute, withOtherPublisher, patchRoute, whoami, ...versionRoutes]
        );
        expect(patches).to.have.length(0);
        const r = JSON.parse(out).results[0];
        expect(r.ok).to.equal(false);
        expect(r.error).to.contain("org-other");
        expect(r.error).to.contain("--replace");
        expect((error as Error).message).to.contain("1 of 1");
    });

    it("replaces a different publisher with --replace", async () => {
        const { patches } = await run(
            [
                "publisher",
                "set",
                "--org",
                "org-1",
                "ds-1",
                "--replace",
                "--json"
            ],
            [orgRoute, withOtherPublisher, patchRoute, whoami, ...versionRoutes]
        );
        expect(patches).to.have.length(1);
    });

    it("refuses an id that isn't an organisation, without writing", async () => {
        const { error, patches } = await run(
            ["publisher", "set", "--org", "nope", "ds-1"],
            [dataset("ds-1"), patchRoute]
        );
        expect((error as Error).name).to.equal("UsageError");
        expect(patches).to.have.length(0);
    });

    it("reports each dataset of a batch and fails if any failed", async () => {
        const { out, error, patches } = await run(
            [
                "publisher",
                "set",
                "--org",
                "org-1",
                "ds-1",
                "ds-missing",
                "ds-3",
                "--json"
            ],
            [
                orgRoute,
                dataset("ds-1"),
                dataset("ds-3", false),
                patchRoute,
                whoami,
                ...versionRoutes
            ]
        );
        expect(patches.map((p) => p.url)).to.deep.equal([
            "/v0/registry/records/ds-1",
            "/v0/registry/records/ds-3"
        ]);
        const { results } = JSON.parse(out);
        expect(results.map((r: any) => [r.datasetId, r.ok])).to.deep.equal([
            ["ds-1", true],
            ["ds-missing", false],
            ["ds-3", true]
        ]);
        expect(results[1].error).to.be.a("string");
        expect((error as Error).message).to.contain("1 of 3");
    });
});
