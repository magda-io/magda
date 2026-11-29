import { expect } from "chai";
import { Command } from "commander";
import { registerPublisherCommands } from "../commands/publisher.js";
import { startMockServer, MockRoute } from "./mockServer.js";
import { captureStdout } from "./captureStdout.js";

const org = (id: string, title: string) => ({
    id,
    name: id,
    aspects: { "organization-details": { title, name: id } }
});

/** Registry record listing: exact lookups vs. the near-match prefilter. */
function recordsRoute(exact: unknown[], prefilter: unknown[]): MockRoute {
    return {
        method: "GET",
        path: "/v0/registry/records",
        handler: (req, res) => {
            const q = new URL(req.url || "", "http://x").searchParams;
            const records = q.has("aspectOrQuery") ? exact : prefilter;
            res.writeHead(200, { "content-type": "application/json" }).end(
                JSON.stringify({ records })
            );
        }
    };
}

const whoami: MockRoute = {
    method: "GET",
    path: "/v0/auth/users/whoami",
    body: { id: "u1", orgUnitId: "ou1" }
};
const search: MockRoute = {
    method: "GET",
    path: "/v0/search/organisations",
    body: { organisations: [] }
};
const created: MockRoute = {
    method: "POST",
    path: "/v0/registry/records",
    handler: (_req, res, recorded) => {
        res.writeHead(200, { "content-type": "application/json" }).end(
            recorded.body.toString()
        );
    }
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
        const post = server.requests.find((r) => r.method === "POST");
        return {
            out,
            error,
            posted: post && JSON.parse(post.body.toString())
        };
    } finally {
        if (orig === undefined) delete process.env.MGD_BASE_URL;
        else process.env.MGD_BASE_URL = orig;
        await server.close();
    }
}

describe("publisher create", () => {
    it("writes a valid organisation owned by the user, with no org unit", async () => {
        const { out, posted } = await run(
            ["publisher", "create", "Corella Grower Network", "--json"],
            [whoami, recordsRoute([], []), search, created]
        );
        expect(posted.id).to.match(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
        );
        expect(posted.name).to.equal("corella-grower-network");
        expect(posted.aspects["organization-details"]).to.deep.equal({
            title: "Corella Grower Network",
            name: "corella-grower-network"
        });
        // An orgUnitId would hide the organisation outside that org unit.
        expect(posted.aspects["access-control"]).to.deep.equal({
            ownerId: "u1"
        });
        expect(JSON.parse(out)).to.deep.equal({
            id: posted.id,
            title: "Corella Grower Network",
            name: "corella-grower-network",
            near: []
        });
    });

    it("uses --name for the slug", async () => {
        const { posted } = await run(
            ["publisher", "create", "Bureau of Meteorology", "--name", "bom"],
            [whoami, recordsRoute([], []), search, created]
        );
        expect(posted.aspects["organization-details"].name).to.equal("bom");
    });

    it("refuses an exact duplicate without writing", async () => {
        const { error, posted } = await run(
            ["publisher", "create", "bureau of meteorology"],
            [
                whoami,
                recordsRoute([org("org-1", "Bureau of Meteorology")], []),
                search,
                created
            ]
        );
        expect(posted).to.equal(undefined);
        expect((error as Error).name).to.equal("UsageError");
        expect((error as Error).message).to.contain("org-1");
    });

    it("creates despite a near match, and reports it", async () => {
        const { out, posted } = await run(
            ["publisher", "create", "Corella Plains Research Grp", "--json"],
            [
                whoami,
                recordsRoute([], [org("org-1", "Corella Plains Research")]),
                search,
                created
            ]
        );
        expect(posted).not.to.equal(undefined);
        expect(JSON.parse(out).near).to.deep.equal([
            { id: "org-1", title: "Corella Plains Research", name: "org-1" }
        ]);
    });

    it("explains a permission denial", async () => {
        const { error } = await run(
            ["publisher", "create", "New Org"],
            [
                whoami,
                recordsRoute([], []),
                search,
                {
                    method: "POST",
                    path: "/v0/registry/records",
                    status: 403,
                    body: { message: "forbidden" }
                }
            ]
        );
        expect((error as any).status).to.equal(403);
        expect((error as Error).message).to.contain(
            "your account can't create organisations"
        );
    });
});
