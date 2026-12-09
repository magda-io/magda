import "mocha";
import http from "node:http";
import { AddressInfo } from "node:net";
import pg from "pg";
import express from "express";
import request from "supertest";
import { expect } from "chai";
import createOrgUnitApiRouter from "../../apiRouters/createOrgUnitApiRouter.js";
import createOpaRouter from "../../createOpaRouter.js";
import NestedSetModelQueryer from "../../NestedSetModelQueryer.js";
import Database from "../../Database.js";
import AuthDecisionQueryClient from "magda-typescript-common/src/opa/AuthDecisionQueryClient.js";
import getTestDBConfig from "../getTestDBConfig.js";

// #4010: org unit routes with an `authObject/orgUnit` permission that has an org unit
// ownership constraint. Runs the real router against the test Postgres and a real OPA
// loaded with `magda-opa/policies` at OPA_URL (CI starts one); skipped without OPA.
const opaUrl = process.env["OPA_URL"] || "http://localhost:8181/";

const USER_ID = "00000000-0000-4000-8000-000000000123";

const ORG_UNIT_OPERATIONS = [
    "authObject/orgUnit/create",
    "authObject/orgUnit/read",
    "authObject/orgUnit/update",
    "authObject/orgUnit/delete"
];

function orgUnitPermission(orgUnitOwnershipConstraint: boolean) {
    return {
        id: "00000000-0000-4000-8000-0000000000aa",
        name: "org unit permission",
        resourceId: "00000000-0000-4000-8000-0000000000ab",
        resourceUri: "authObject/orgUnit",
        userOwnershipConstraint: false,
        orgUnitOwnershipConstraint,
        preAuthorisedConstraint: false,
        allowExemption: false,
        operations: ORG_UNIT_OPERATIONS.map((uri) => ({ uri }))
    };
}

describe("Org unit API router: org unit constrained permissions (integration, real OPA)", function (this: Mocha.Suite) {
    this.timeout(30000);

    const dbConfig = getTestDBConfig();
    const testDbName = `test_org_units_${Date.now()}_${Math.floor(
        Math.random() * 1e6
    )}`;
    let pool: pg.Pool;
    let orgQueryer: NestedSetModelQueryer;
    let opaServer: http.Server;
    let app: express.Express;

    // the current user's permissions and org unit id
    let userPermissions: any[];
    let userOrgUnitId: string;

    // org unit ids, by name; see `createTree`
    let ids: Record<string, string>;

    before(async function () {
        try {
            const res = await fetch(new URL("health", opaUrl));
            if (!res.ok) throw new Error(`OPA health ${res.status}`);
        } catch (e) {
            console.warn(`Skipping: no OPA at ${opaUrl} (${e})`);
            this.skip();
        }
        const adminPool = new pg.Pool({ ...dbConfig });
        await adminPool.query(`CREATE DATABASE "${testDbName}"`);
        await adminPool.end();
        pool = new pg.Pool({ ...dbConfig, database: testDbName });
        await pool.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
        await pool.query(`CREATE TABLE "org_units" (
            "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
            "name" varchar(250) NOT NULL DEFAULT ''::character varying,
            "left" int4 NOT NULL,
            "right" int4 NOT NULL,
            "description" text NOT NULL DEFAULT ''::text,
            "create_by" uuid DEFAULT NULL,
            "create_time" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
            "edit_by" uuid DEFAULT NULL,
            "edit_time" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY ("id")
        )`);
        orgQueryer = new NestedSetModelQueryer(pool, "org_units", [
            "id",
            "name",
            "description",
            "left",
            "right",
            "create_by",
            "create_time",
            "edit_by",
            "edit_time"
        ]);

        const database = ({
            getPool: () => pool,
            getOrgQueryer: () => orgQueryer,
            // like Database.getCurrentUserInfo: the user's org unit is read from the
            // database for every decision, so it reflects moves made by earlier requests
            getCurrentUserInfo: async () => ({
                id: USER_ID,
                displayName: "test user",
                roles: [] as any[],
                permissions: userPermissions,
                orgUnitId: userOrgUnitId,
                orgUnit: userOrgUnitId
                    ? (await orgQueryer.getNodeById(userOrgUnitId)).valueOr(
                          null
                      )
                    : null
            })
        } as unknown) as Database;

        // the auth API's decision endpoint in front of the real OPA
        const opaApp = express();
        opaApp.use(express.json());
        opaApp.use(
            "/opa",
            createOpaRouter({ jwtSecret: "secret", database, opaUrl })
        );
        opaServer = await new Promise<http.Server>((resolve) => {
            const server = opaApp.listen(0, "127.0.0.1", () => resolve(server));
        });
        const { port } = opaServer.address() as AddressInfo;

        app = express();
        app.use(express.json());
        app.use(
            createOrgUnitApiRouter({
                database,
                authDecisionClient: new AuthDecisionQueryClient(
                    `http://127.0.0.1:${port}/`
                )
            })
        );
    });

    after(async () => {
        if (opaServer) {
            await new Promise((resolve) => opaServer.close(resolve));
        }
        if (!pool) return;
        await pool.end();
        const adminPool = new pg.Pool({ ...dbConfig });
        try {
            await adminPool.query(`DROP DATABASE IF EXISTS "${testDbName}"`);
        } finally {
            await adminPool.end();
        }
    });

    /**
     * Before each test:
     *
     * root
     * ├── divisionA           <- the constrained user's org unit
     * │   ├── teamA
     * │   │   └── teamA1
     * │   └── teamB
     * └── other
     *     └── other1
     */
    beforeEach(async () => {
        await pool.query(`DELETE FROM "org_units"`);
        ids = {};
        ids.root = await orgQueryer.createRootNode({ name: "root" });
        ids.divisionA = await orgQueryer.insertNode(ids.root, {
            name: "divisionA"
        });
        ids.teamA = await orgQueryer.insertNode(ids.divisionA, {
            name: "teamA"
        });
        ids.teamA1 = await orgQueryer.insertNode(ids.teamA, {
            name: "teamA1"
        });
        ids.teamB = await orgQueryer.insertNode(ids.divisionA, {
            name: "teamB"
        });
        ids.other = await orgQueryer.insertNode(ids.root, { name: "other" });
        ids.other1 = await orgQueryer.insertNode(ids.other, {
            name: "other1"
        });
        userPermissions = [orgUnitPermission(true)];
        userOrgUnitId = ids.divisionA;
    });

    async function nameOf(id: string) {
        return (await orgQueryer.getNodeById(id)).valueOr(null)?.name;
    }

    async function parentNameOf(id: string) {
        return (await orgQueryer.getImmediateParent(id)).valueOr(null)?.name;
    }

    async function exists(id: string) {
        return !!(await orgQueryer.getNodeById(id)).valueOr(null);
    }

    describe("a user with the org unit constrained permission", () => {
        it("can update an org unit below the user's org unit", async () => {
            const res = await request(app)
                .put(`/${ids.teamA1}`)
                .send({ name: "teamA1 renamed" });
            expect(res.status).to.equal(200);
            expect(res.body.name).to.equal("teamA1 renamed");
            expect(await nameOf(ids.teamA1)).to.equal("teamA1 renamed");
        });

        it("can update the user's own org unit", async () => {
            const res = await request(app)
                .put(`/${ids.divisionA}`)
                .send({ name: "divisionA renamed" });
            expect(res.status).to.equal(200);
            expect(await nameOf(ids.divisionA)).to.equal("divisionA renamed");
        });

        it("can't update an org unit outside the user's org unit", async () => {
            for (const id of [ids.other, ids.other1, ids.root]) {
                const res = await request(app)
                    .put(`/${id}`)
                    .send({ name: "renamed" });
                expect(res.status).to.equal(403);
            }
            expect(await nameOf(ids.other)).to.equal("other");
            expect(await nameOf(ids.root)).to.equal("root");
        });

        it("gets 404 when updating an org unit that doesn't exist", async () => {
            const res = await request(app)
                .put(`/00000000-0000-4000-8000-00000000dead`)
                .send({ name: "renamed" });
            expect(res.status).to.equal(404);
        });

        it("can create an org unit below the user's org unit only", async () => {
            let res = await request(app)
                .post(`/${ids.teamB}/insert`)
                .send({ name: "teamB1" });
            expect(res.status).to.equal(200);
            res = await request(app)
                .post(`/${ids.other}/insert`)
                .send({ name: "other2" });
            expect(res.status).to.equal(403);
        });

        it("can move an org unit within the user's org unit", async () => {
            const res = await request(app).put(
                `/${ids.teamA}/move/${ids.teamB}`
            );
            expect(res.status).to.equal(200);
            expect(await parentNameOf(ids.teamA)).to.equal("teamB");
            // the moved org unit's children move with it
            expect(await parentNameOf(ids.teamA1)).to.equal("teamA");
            expect(await parentNameOf(ids.teamB)).to.equal("divisionA");

            // and back to the user's own org unit
            const res2 = await request(app).put(
                `/${ids.teamA}/move/${ids.divisionA}`
            );
            expect(res2.status).to.equal(200);
            expect(await parentNameOf(ids.teamA)).to.equal("divisionA");
        });

        it("can't move an org unit out of the user's org unit", async () => {
            for (const newParent of [ids.other, ids.root]) {
                const res = await request(app).put(
                    `/${ids.teamA}/move/${newParent}`
                );
                expect(res.status).to.equal(403);
            }
            expect(await parentNameOf(ids.teamA)).to.equal("divisionA");
        });

        it("can't move an org unit from outside into the user's org unit", async () => {
            const res = await request(app).put(
                `/${ids.other1}/move/${ids.teamB}`
            );
            expect(res.status).to.equal(403);
            expect(await parentNameOf(ids.other1)).to.equal("other");
        });

        it("can't move the user's own org unit", async () => {
            // the new parent would be outside the user's org unit ...
            let res = await request(app).put(
                `/${ids.divisionA}/move/${ids.other}`
            );
            expect(res.status).to.equal(403);
            // ... or one of its own descendants
            res = await request(app).put(`/${ids.divisionA}/move/${ids.teamB}`);
            expect(res.status).to.equal(400);
            res = await request(app).put(
                `/${ids.divisionA}/move/${ids.divisionA}`
            );
            expect(res.status).to.equal(400);
            expect(await parentNameOf(ids.divisionA)).to.equal("root");
        });

        it("gets 404 when moving to an org unit that doesn't exist", async () => {
            const res = await request(app).put(
                `/${ids.teamA}/move/00000000-0000-4000-8000-00000000dead`
            );
            expect(res.status).to.equal(404);
            expect(await parentNameOf(ids.teamA)).to.equal("divisionA");
        });

        it("can't delete an org unit, even below the user's org unit", async () => {
            for (const id of [
                ids.teamA1,
                ids.teamB,
                ids.divisionA,
                ids.other
            ]) {
                const res = await request(app).delete(`/${id}`);
                expect(res.status).to.equal(403);
                expect(res.text).to.contain("permission with no constraint");
                expect(await exists(id)).to.equal(true);
            }
        });

        it("can't delete a sub tree, even below the user's org unit", async () => {
            for (const id of [ids.teamA, ids.divisionA, ids.other]) {
                const res = await request(app).delete(`/${id}/subtree`);
                expect(res.status).to.equal(403);
                expect(await exists(id)).to.equal(true);
            }
            expect(await exists(ids.teamA1)).to.equal(true);
        });
    });

    describe("a user with the constrained permission but no org unit", () => {
        it("can't update, move or delete any org unit", async () => {
            userOrgUnitId = undefined;
            let res = await request(app)
                .put(`/${ids.teamA}`)
                .send({ name: "renamed" });
            expect(res.status).to.equal(403);
            res = await request(app).put(`/${ids.teamA}/move/${ids.teamB}`);
            expect(res.status).to.equal(403);
            res = await request(app).delete(`/${ids.teamA}`);
            expect(res.status).to.equal(403);
            expect(await nameOf(ids.teamA)).to.equal("teamA");
            expect(await parentNameOf(ids.teamA)).to.equal("divisionA");
        });
    });

    describe("a user with the unconstrained permission", () => {
        beforeEach(() => {
            userPermissions = [orgUnitPermission(false)];
        });

        it("can update any org unit", async () => {
            for (const id of [ids.other, ids.root, ids.divisionA]) {
                const res = await request(app)
                    .put(`/${id}`)
                    .send({ name: "renamed" });
                expect(res.status).to.equal(200);
                expect(await nameOf(id)).to.equal("renamed");
            }
        });

        it("can move an org unit anywhere, including the user's own org unit", async () => {
            let res = await request(app).put(`/${ids.teamA}/move/${ids.other}`);
            expect(res.status).to.equal(200);
            expect(await parentNameOf(ids.teamA)).to.equal("other");
            res = await request(app).put(
                `/${ids.divisionA}/move/${ids.other1}`
            );
            expect(res.status).to.equal(200);
            expect(await parentNameOf(ids.divisionA)).to.equal("other1");
        });

        it("can delete an org unit and a sub tree", async () => {
            let res = await request(app).delete(`/${ids.teamA}`);
            expect(res.status).to.equal(200);
            expect(await exists(ids.teamA)).to.equal(false);
            // its children move up to its parent
            expect(await parentNameOf(ids.teamA1)).to.equal("divisionA");

            res = await request(app).delete(`/${ids.other}/subtree`);
            expect(res.status).to.equal(200);
            expect(await exists(ids.other)).to.equal(false);
            expect(await exists(ids.other1)).to.equal(false);
        });
    });

    describe("GET /:higherNodeId/topDownPathTo/:lowerNodeId (#4013)", () => {
        async function pathNames(higherId: string, lowerId: string) {
            const res = await request(app).get(
                `/${higherId}/topDownPathTo/${lowerId}`
            );
            expect(res.status).to.equal(200);
            return (res.body as any[]).map((node) => node.name);
        }

        describe("as a user with the unconstrained permission", () => {
            beforeEach(() => {
                userPermissions = [orgUnitPermission(false)];
            });

            it("returns the path from the higher node to the lower node, top down", async () => {
                expect(await pathNames(ids.root, ids.teamA1)).to.deep.equal([
                    "root",
                    "divisionA",
                    "teamA",
                    "teamA1"
                ]);
                expect(
                    await pathNames(ids.divisionA, ids.teamA1)
                ).to.deep.equal(["divisionA", "teamA", "teamA1"]);
            });

            it("returns the single node when both ids are the same", async () => {
                expect(await pathNames(ids.teamA, ids.teamA)).to.deep.equal([
                    "teamA"
                ]);
            });

            it("returns [] when the lower node isn't below the higher node", async () => {
                expect(await pathNames(ids.teamA1, ids.root)).to.deep.equal([]);
                expect(await pathNames(ids.teamA, ids.other1)).to.deep.equal(
                    []
                );
            });

            it("answers 400 for an id that isn't a UUID", async () => {
                let res = await request(app).get(
                    `/not-a-uuid/topDownPathTo/${ids.teamA1}`
                );
                expect(res.status).to.equal(400);
                res = await request(app).get(
                    `/${ids.root}/topDownPathTo/not-a-uuid`
                );
                expect(res.status).to.equal(400);
            });
        });

        describe("as a user with the org unit constrained permission", () => {
            it("leaves out the nodes above the user's org unit", async () => {
                expect(await pathNames(ids.root, ids.teamA1)).to.deep.equal([
                    "divisionA",
                    "teamA",
                    "teamA1"
                ]);
            });

            it("returns [] for a path outside the user's org unit", async () => {
                expect(await pathNames(ids.root, ids.other1)).to.deep.equal([]);
            });
        });
    });
});
