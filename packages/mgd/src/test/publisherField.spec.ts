import { expect } from "chai";
import { Command } from "commander";
import { registerDatasetCommands } from "../commands/dataset.js";
import { startMockServer, MockRoute } from "./mockServer.js";
import { captureStdout } from "./captureStdout.js";

async function captureStderr<T>(fn: () => Promise<T>) {
    const orig = process.stderr.write;
    let err = "";
    (process.stderr as any).write = (chunk: any) => {
        err += String(chunk);
        return true;
    };
    try {
        const value = await fn();
        return { value, err };
    } finally {
        process.stderr.write = orig;
    }
}

const whoami: MockRoute = {
    method: "GET",
    path: "/v0/auth/users/whoami",
    body: { id: "u1", orgUnitId: "ou1" }
};

function datasetRoute(aspects: Record<string, unknown>): MockRoute {
    return {
        method: "GET",
        path: "/v0/registry/records/ds-1",
        body: {
            id: "ds-1",
            name: "Rainfall",
            aspects: {
                "dataset-distributions": { distributions: [] },
                "dcat-dataset-strings": { title: "Rainfall" },
                ...aspects
            }
        }
    };
}

const orgRoute: MockRoute = {
    method: "GET",
    path: "/v0/registry/records/org-1",
    body: {
        id: "org-1",
        name: "bom",
        aspects: { "organization-details": { title: "BoM", name: "bom" } }
    }
};

const bulkPublish: MockRoute = {
    method: "PUT",
    path: "/v0/registry/records/aspects/publishing",
    body: [1]
};

async function run(argv: string[], routes: MockRoute[]) {
    const server = await startMockServer(routes);
    const orig = process.env.MGD_BASE_URL;
    process.env.MGD_BASE_URL = server.url;
    try {
        const program = new Command();
        registerDatasetCommands(program);
        const { value: out, err } = await captureStderr(() =>
            captureStdout(() => program.parseAsync(argv, { from: "user" }))
        );
        return { out, err };
    } finally {
        if (orig === undefined) delete process.env.MGD_BASE_URL;
        else process.env.MGD_BASE_URL = orig;
        await server.close();
    }
}

describe("publisher in dataset command output", () => {
    it("dataset publish reports a missing publisher as null, with a note", async () => {
        const json = await run(
            ["dataset", "publish", "ds-1", "--json"],
            [datasetRoute({}), bulkPublish]
        );
        expect(JSON.parse(json.out).publisher).to.equal(null);
        // A plain null is easy for an agent to skip: say what to do.
        expect(JSON.parse(json.out).publisherNote).to.equal(
            "Note: no publishing organisation is set. See `mgd publisher suggest ds-1`."
        );

        const human = await run(
            ["dataset", "publish", "ds-1"],
            [datasetRoute({}), bulkPublish]
        );
        expect(human.err).to.contain("no publishing organisation is set");
        expect(human.err).to.contain("mgd publisher suggest ds-1");
    });

    it("dataset publish reports the resolved publisher and no note", async () => {
        const routes = [
            datasetRoute({ "dataset-publisher": { publisher: "org-1" } }),
            orgRoute,
            bulkPublish
        ];
        const json = await run(
            ["dataset", "publish", "ds-1", "--json"],
            routes
        );
        expect(JSON.parse(json.out).publisher).to.deep.equal({
            id: "org-1",
            title: "BoM",
            name: "bom"
        });
        expect(JSON.parse(json.out)).not.to.have.property("publisherNote");
        const human = await run(["dataset", "publish", "ds-1"], routes);
        expect(human.err).not.to.contain("no publishing organisation");
    });

    it("dataset create --publish reports the publisher; a draft create doesn't", async () => {
        const created: MockRoute = {
            method: "POST",
            path: "/v0/registry/records",
            handler: (_req, res, recorded) => {
                res.writeHead(200, {
                    "content-type": "application/json",
                    "x-magda-event-id": "7"
                }).end(recorded.body.toString());
            }
        };
        const versionPut: MockRoute = {
            method: "PUT",
            path: /\/aspects\/version$/,
            body: {}
        };
        const published = await run(
            ["dataset", "create", "--title", "T", "--publish", "--json"],
            [whoami, created, versionPut]
        );
        const out = JSON.parse(published.out);
        expect(out.publisher).to.equal(null);
        expect(out.aspects.publishing.state).to.equal("published");

        const draft = await run(
            ["dataset", "create", "--title", "T", "--json"],
            [whoami, created, versionPut]
        );
        expect(JSON.parse(draft.out)).not.to.have.property("publisher");
    });

    it("dataset update reports the publisher", async () => {
        const result = await run(
            ["dataset", "update", "ds-1", "--title", "X", "--json"],
            [
                whoami,
                datasetRoute({}),
                {
                    method: "GET",
                    path:
                        "/v0/registry/records/ds-1/aspects/dcat-dataset-strings",
                    body: { title: "Rainfall" }
                },
                {
                    method: "PUT",
                    path: /\/aspects\/(dcat-dataset-strings|version)$/,
                    headers: { "x-magda-event-id": "9" },
                    body: {}
                },
                {
                    method: "GET",
                    path: "/v0/registry/records/ds-1/aspects/version",
                    status: 404,
                    body: {}
                }
            ]
        );
        expect(JSON.parse(result.out).publisher).to.equal(null);
    });
});
