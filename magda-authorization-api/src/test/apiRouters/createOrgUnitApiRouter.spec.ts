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
import { isTrueEquivalent } from "magda-typescript-common/src/opa/AuthDecision.js";
import buildJwt from "magda-typescript-common/src/session/buildJwt.js";
import {
    evaluateFullDecision,
    resourceUriOfOperation,
    setDecisionUser
} from "../../policyDecision.js";
import getTestDBConfig from "../getTestDBConfig.js";

// #4010, #4017: org unit routes with an `authObject/orgUnit` permission that has an org unit
// ownership constraint. Runs the real router against the test Postgres and a real OPA
// loaded with `magda-opa/policies` at OPA_URL (CI starts one); skipped without OPA.
const opaUrl = process.env["OPA_URL"] || "http://localhost:8181/";

const JWT_SECRET = "secret";

// the user making the requests
const USER_ID = "00000000-0000-4000-8000-000000000123";
// another user, assigned to org units by some tests
const OTHER_USER_ID = "00000000-0000-4000-8000-000000000456";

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
    let app: express.Express;
    let authDecisionClient: AuthDecisionQueryClient;
    let database: Database;
    // servers to close after the tests
    const servers: http.Server[] = [];

    // the current user's permissions; their org unit is `users."orgUnitId"` (see `setUserOrgUnit`)
    let userPermissions: any[];
    // while set, a delete waits for it inside its transaction, holding its locks, just before it
    // deletes this org unit (see `createStack`)
    let deleteGate: { orgUnitId: string; promise: Promise<void> } = null;

    function createQueryer(queryerPool: pg.Pool) {
        const queryer = new NestedSetModelQueryer(queryerPool, "org_units", [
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
        // test only: hold a delete at `deleteGate`, after its checks and locks
        const deleteNodeWithinTx = queryer.deleteNodeWithinTx.bind(queryer);
        queryer.deleteNodeWithinTx = async (client, nodeId) => {
            if (deleteGate?.orgUnitId === nodeId) await deleteGate.promise;
            return deleteNodeWithinTx(client, nodeId);
        };
        const deleteSubTreeWithinTx = queryer.deleteSubTreeWithinTx.bind(
            queryer
        );
        queryer.deleteSubTreeWithinTx = async (client, nodeId, allowRoot) => {
            if (deleteGate?.orgUnitId === nodeId) await deleteGate.promise;
            return deleteSubTreeWithinTx(client, nodeId, allowRoot);
        };
        return queryer;
    }

    /**
     * The org unit router, and the auth API's decision endpoint in front of the real OPA, on `stackPool`.
     * Requests are made as USER_ID, like the gateway's session header.
     */
    async function createStack(
        stackPool: pg.Pool,
        routerOptions: { lockTimeoutMs?: number; opaUrl?: string } = {}
    ) {
        const queryer = createQueryer(stackPool);
        // the real `Database.getUserOrgUnitDetails`, on this stack's queryer
        const getUserOrgUnitDetails = (
            orgUnitId: string,
            client?: pg.PoolClient
        ) =>
            Database.prototype.getUserOrgUnitDetails.call(
                { orgQueryer: queryer },
                orgUnitId,
                client
            );
        const database = ({
            getPool: () => stackPool,
            getOrgQueryer: () => queryer,
            getUserOrgUnitDetails,
            getDefaultAnonymousUserInfo: async () => ({
                id: undefined as string,
                displayName: "Anonymous",
                roles: [] as any[],
                permissions: [] as any[],
                managingOrgUnitIds: [] as string[],
                orgUnitAncestorIds: [] as string[]
            }),
            // like Database.getCurrentUserInfo: the user's org unit is read from the
            // database for every decision, so it reflects moves made by earlier requests
            getCurrentUserInfo: async () => {
                const result = await stackPool.query(
                    `SELECT "orgUnitId" FROM "users" WHERE "id" = $1`,
                    [USER_ID]
                );
                const orgUnitId: string = result.rows[0]?.orgUnitId ?? null;
                return {
                    id: USER_ID,
                    displayName: "test user",
                    roles: [] as any[],
                    permissions: userPermissions,
                    orgUnitId,
                    ...(await getUserOrgUnitDetails(orgUnitId))
                };
            }
        } as unknown) as Database;

        const opaApp = express();
        opaApp.use(express.json());
        opaApp.use(
            "/opa",
            createOpaRouter({ jwtSecret: "secret", database, opaUrl })
        );
        const opaServer = await new Promise<http.Server>((resolve) => {
            const server = opaApp.listen(0, "127.0.0.1", () => resolve(server));
        });
        servers.push(opaServer);
        const { port } = opaServer.address() as AddressInfo;

        const decisionClient = new AuthDecisionQueryClient(
            `http://127.0.0.1:${port}/`
        );
        const stackApp = express();
        stackApp.use(express.json());
        const userJwt = buildJwt(JWT_SECRET, USER_ID);
        stackApp.use((req, res, next) => {
            req.headers["x-magda-session"] = userJwt;
            next();
        });
        stackApp.use(
            createOrgUnitApiRouter({
                database,
                authDecisionClient: decisionClient,
                jwtSecret: JWT_SECRET,
                opaUrl,
                ...routerOptions
            })
        );
        return {
            app: stackApp,
            queryer,
            database,
            authDecisionClient: decisionClient
        };
    }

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
        // as in the authorization database (V1_5): deleting an org unit clears its users' org unit
        await pool.query(`CREATE TABLE "users" (
            "id" uuid NOT NULL,
            "displayName" varchar(250) NOT NULL DEFAULT '',
            "orgUnitId" uuid DEFAULT NULL,
            PRIMARY KEY ("id")
        )`);
        await pool.query(
            `ALTER TABLE "users" ADD FOREIGN KEY ("orgUnitId") REFERENCES "org_units"("id") ON DELETE SET NULL ON UPDATE CASCADE`
        );
        const stack = await createStack(pool);
        app = stack.app;
        orgQueryer = stack.queryer;
        authDecisionClient = stack.authDecisionClient;
        database = stack.database;
    });

    after(async () => {
        for (const server of servers) {
            await new Promise((resolve) => server.close(resolve));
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
        deleteGate = null;
        await pool.query(`DELETE FROM "users"`);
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
        await pool.query(
            `INSERT INTO "users" ("id", "displayName", "orgUnitId") VALUES ($1, 'test user', $2), ($3, 'other user', NULL)`,
            [USER_ID, ids.divisionA, OTHER_USER_ID]
        );
    });

    async function setUserOrgUnit(userId: string, orgUnitId: string) {
        await pool.query(
            `UPDATE "users" SET "orgUnitId" = $2 WHERE "id" = $1`,
            [userId, orgUnitId]
        );
    }

    async function orgUnitOfUser(userId: string) {
        const result = await pool.query(
            `SELECT "orgUnitId" FROM "users" WHERE "id" = $1`,
            [userId]
        );
        return result.rows[0]?.orgUnitId ?? null;
    }

    async function nameOf(id: string) {
        return (await orgQueryer.getNodeById(id)).valueOr(null)?.name;
    }

    async function parentNameOf(id: string) {
        return (await orgQueryer.getImmediateParent(id)).valueOr(null)?.name;
    }

    async function exists(id: string) {
        return !!(await orgQueryer.getNodeById(id)).valueOr(null);
    }

    // a valid nested set: the lefts and rights are exactly 1..2n, and every node's
    // left is below its right
    async function expectValidTree() {
        const result = await pool.query(
            `SELECT "left", "right" FROM "org_units"`
        );
        const bounds = result.rows
            .flatMap((row) => [row.left, row.right])
            .sort((a, b) => a - b);
        expect(bounds).to.deep.equal(bounds.map((_, i) => i + 1));
        for (const row of result.rows) {
            expect(row.left).to.be.below(row.right);
        }
    }

    // A deferred gate: a delete of `orgUnitId` waits, after its checks and with its locks held,
    // until `release` is called (see `createQueryer`).
    function holdDeleteOf(orgUnitId: string) {
        let release: () => void;
        const promise = new Promise<void>((resolve) => {
            release = resolve;
        });
        deleteGate = { orgUnitId, promise };
        return () => release();
    }

    // whether `promise` settles within `ms`
    async function settlesWithin(promise: Promise<any>, ms: number) {
        let timer: NodeJS.Timeout;
        const settled = await Promise.race([
            promise.then(
                () => true,
                () => true
            ),
            new Promise<boolean>((resolve) => {
                timer = setTimeout(() => resolve(false), ms);
            })
        ]);
        clearTimeout(timer);
        return settled;
    }

    // wait until `count` backends are waiting for a lock; `pending`, if given, is a request
    // that should be one of them: report how it ended if it didn't wait
    async function waitForLockWaiters(
        count: number,
        pending?: Promise<request.Response>
    ) {
        let settled: request.Response | Error = null;
        pending?.then(
            (res) => (settled = res),
            (e) => (settled = e)
        );
        for (let i = 0; i < 500; i++) {
            const result = await pool.query(
                `SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
            );
            if (result.rows[0].n >= count) return;
            if (settled) break;
            await new Promise((resolve) => setTimeout(resolve, 20));
        }
        const outcome =
            settled instanceof Error
                ? `${settled}`
                : settled
                ? `${(settled as request.Response).status} ${JSON.stringify(
                      (settled as request.Response).body
                  )}`
                : "still pending";
        throw new Error(
            `no ${count} backend(s) waiting for a lock; the request: ${outcome}`
        );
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

        it("gets 400 when updating with no name or description, and for an id that isn't a UUID", async () => {
            let res = await request(app).put(`/${ids.teamA}`).send({});
            expect(res.status).to.equal(400);
            res = await request(app)
                .put(`/not-a-uuid`)
                .send({ name: "renamed" });
            expect(res.status).to.equal(400);
            expect(await nameOf(ids.teamA)).to.equal("teamA");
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

        it("gets 404 when creating under an org unit that doesn't exist", async () => {
            const res = await request(app)
                .post(`/00000000-0000-4000-8000-00000000dead/insert`)
                .send({ name: "new" });
            expect(res.status).to.equal(404);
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
            await expectValidTree();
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
            await expectValidTree();
        });

        it("gets 404 when moving to an org unit that doesn't exist", async () => {
            const res = await request(app).put(
                `/${ids.teamA}/move/00000000-0000-4000-8000-00000000dead`
            );
            expect(res.status).to.equal(404);
            expect(await parentNameOf(ids.teamA)).to.equal("divisionA");
        });

        it("can delete an empty leaf org unit below the user's org unit (#4017)", async () => {
            let res = await request(app).delete(`/${ids.teamB}`);
            expect(res.status).to.equal(200);
            expect(res.body).to.equal(true);
            expect(await exists(ids.teamB)).to.equal(false);

            // more than one level below
            res = await request(app).delete(`/${ids.teamA1}`);
            expect(res.status).to.equal(200);
            expect(await exists(ids.teamA1)).to.equal(false);

            expect(await parentNameOf(ids.teamA)).to.equal("divisionA");
            expect(await parentNameOf(ids.other1)).to.equal("other");
            await expectValidTree();
        });

        it("can't delete the user's own org unit, an ancestor or an org unit outside the user's org unit", async () => {
            // ids.other1 is an empty leaf too
            for (const id of [ids.divisionA, ids.root, ids.other, ids.other1]) {
                const res = await request(app).delete(`/${id}`);
                expect(res.status).to.equal(403);
                expect(res.body.errorMessage).to.contain(
                    "only org units below your own org unit"
                );
                expect(await exists(id)).to.equal(true);
            }
            // the own org unit of a user in a leaf org unit
            await setUserOrgUnit(USER_ID, ids.teamB);
            const res = await request(app).delete(`/${ids.teamB}`);
            expect(res.status).to.equal(403);
            expect(await exists(ids.teamB)).to.equal(true);
        });

        it("can't delete an org unit with org units below it", async () => {
            const res = await request(app).delete(`/${ids.teamA}`);
            expect(res.status).to.equal(409);
            expect(res.body.errorMessage).to.contain(
                "it has org units below it"
            );
            expect(await exists(ids.teamA)).to.equal(true);
            expect(await parentNameOf(ids.teamA1)).to.equal("teamA");
        });

        it("can't delete an org unit with users assigned", async () => {
            await setUserOrgUnit(OTHER_USER_ID, ids.teamB);
            const res = await request(app).delete(`/${ids.teamB}`);
            expect(res.status).to.equal(409);
            expect(res.body.errorMessage).to.contain(
                "user(s) are assigned to it"
            );
            expect(await exists(ids.teamB)).to.equal(true);
            expect(await orgUnitOfUser(OTHER_USER_ID)).to.equal(ids.teamB);
        });

        it("gets 404 when deleting an org unit that doesn't exist, and 400 for an id that isn't a UUID", async () => {
            let res = await request(app).delete(
                `/00000000-0000-4000-8000-00000000dead`
            );
            expect(res.status).to.equal(404);
            res = await request(app).delete(`/not-a-uuid`);
            expect(res.status).to.equal(400);
        });

        it("logs the deletion: who, the org unit, its parent and when", async () => {
            const logged: string[] = [];
            const log = console.log;
            console.log = (...args: any[]) => {
                logged.push(args.join(" "));
            };
            let res: request.Response;
            try {
                res = await request(app).delete(`/${ids.teamB}`);
            } finally {
                console.log = log;
            }
            expect(res.status).to.equal(200);
            const events = logged
                .filter((line) => line.includes('"orgUnitDeleted"'))
                .map((line) => JSON.parse(line));
            expect(events).to.have.length(1);
            expect(events[0]).to.include({
                event: "orgUnitDeleted",
                actorId: USER_ID,
                grant: "orgUnitConstrained",
                subTree: false,
                orgUnitId: ids.teamB,
                orgUnitName: "teamB",
                parentOrgUnitId: ids.divisionA,
                parentOrgUnitName: "divisionA"
            });
            expect(Date.parse(events[0].time)).to.be.a("number").and.not.NaN;
        });

        it("can delete a sub tree below the user's org unit, with no users in it (#4017)", async () => {
            const logged: string[] = [];
            const log = console.log;
            console.log = (...args: any[]) => {
                logged.push(args.join(" "));
            };
            let res: request.Response;
            try {
                res = await request(app).delete(`/${ids.teamA}/subtree`);
            } finally {
                console.log = log;
            }
            expect(res.status).to.equal(200);
            expect(await exists(ids.teamA)).to.equal(false);
            expect(await exists(ids.teamA1)).to.equal(false);
            expect(await parentNameOf(ids.teamB)).to.equal("divisionA");
            const event = logged
                .filter((line) => line.includes('"orgUnitDeleted"'))
                .map((line) => JSON.parse(line))[0];
            expect(event).to.include({
                grant: "orgUnitConstrained",
                subTree: true,
                actorId: USER_ID,
                orgUnitId: ids.teamA,
                parentOrgUnitId: ids.divisionA
            });
            expect(event.deletedOrgUnitIds).to.have.members([
                ids.teamA,
                ids.teamA1
            ]);
            // a sub tree that is a single empty leaf
            res = await request(app).delete(`/${ids.teamB}/subtree`);
            expect(res.status).to.equal(200);
            await expectValidTree();
        });

        it("can't delete the sub tree of the user's own org unit, an ancestor or an org unit outside the user's org unit", async () => {
            for (const id of [ids.divisionA, ids.root, ids.other, ids.other1]) {
                const res = await request(app).delete(`/${id}/subtree`);
                expect(res.status).to.equal(403);
                expect(res.body.errorMessage).to.contain(
                    "only org units below your own org unit"
                );
                expect(await exists(id)).to.equal(true);
            }
            expect(await exists(ids.teamA1)).to.equal(true);
            expect(await exists(ids.other1)).to.equal(true);
        });

        it("can't delete a sub tree with users assigned to any org unit in it", async () => {
            await setUserOrgUnit(OTHER_USER_ID, ids.teamA1);
            const res = await request(app).delete(`/${ids.teamA}/subtree`);
            expect(res.status).to.equal(409);
            expect(res.body.errorMessage).to.contain(
                "1 user(s) are assigned to it"
            );
            expect(await exists(ids.teamA)).to.equal(true);
            expect(await exists(ids.teamA1)).to.equal(true);
            expect(await orgUnitOfUser(OTHER_USER_ID)).to.equal(ids.teamA1);
        });

        it("gets 404 when deleting a sub tree that doesn't exist", async () => {
            const res = await request(app).delete(
                `/00000000-0000-4000-8000-00000000dead/subtree`
            );
            expect(res.status).to.equal(404);
        });
    });

    describe("a user without a delete permission", () => {
        it("can't delete any org unit", async () => {
            userPermissions = [
                {
                    ...orgUnitPermission(true),
                    operations: [
                        { uri: "authObject/orgUnit/read" },
                        { uri: "authObject/orgUnit/update" }
                    ]
                }
            ];
            for (const id of [
                ids.teamB,
                ids.other1,
                "00000000-0000-4000-8000-00000000dead"
            ]) {
                let res = await request(app).delete(`/${id}`);
                expect(res.status).to.equal(403);
                res = await request(app).delete(`/${id}/subtree`);
                expect(res.status).to.equal(403);
            }
            expect(await exists(ids.teamB)).to.equal(true);

            userPermissions = [];
            let res = await request(app).delete(`/${ids.teamB}`);
            expect(res.status).to.equal(403);
            res = await request(app).delete(`/${ids.teamA}/subtree`);
            expect(res.status).to.equal(403);
            expect(await exists(ids.teamB)).to.equal(true);
            expect(await exists(ids.teamA)).to.equal(true);
        });
    });

    describe("a user with the constrained permission and an unconstrained delete permission", () => {
        it("can delete outside the user's org unit, with the same leaf and no-users rules", async () => {
            userPermissions = [
                orgUnitPermission(true),
                {
                    ...orgUnitPermission(false),
                    id: "00000000-0000-4000-8000-0000000000bb",
                    operations: [{ uri: "authObject/orgUnit/delete" }]
                }
            ];
            // outside the user's org unit: the unconstrained grant applies
            let res = await request(app).delete(`/${ids.other1}`);
            expect(res.status).to.equal(200);
            // the user's own org unit has org units below it and a user
            res = await request(app).delete(`/${ids.divisionA}`);
            expect(res.status).to.equal(409);
            res = await request(app).delete(`/${ids.teamA}`);
            expect(res.status).to.equal(409);
            expect(await exists(ids.divisionA)).to.equal(true);
            expect(await exists(ids.teamA)).to.equal(true);
            expect(await orgUnitOfUser(USER_ID)).to.equal(ids.divisionA);
            await expectValidTree();
        });
    });

    describe("moves with org unit constrained and unconstrained grants (#4049)", () => {
        // a permission with only `operations`, constrained or not
        function grant(constrained: boolean, operations: string[], id: string) {
            return {
                ...orgUnitPermission(constrained),
                id,
                operations: operations.map((uri) => ({ uri }))
            };
        }

        it("each check is decided on its own: a constrained `update` and an unconstrained `create` move an org unit from the user's org unit to anywhere", async () => {
            userPermissions = [
                orgUnitPermission(true),
                grant(
                    false,
                    ["authObject/orgUnit/create"],
                    "00000000-0000-4000-8000-0000000000bb"
                )
            ];
            let res = await request(app).put(`/${ids.teamA}/move/${ids.other}`);
            expect(res.status).to.equal(200);
            expect(await parentNameOf(ids.teamA)).to.equal("other");
            // but not an org unit outside the user's org unit: `update` on it is refused
            res = await request(app).put(`/${ids.other1}/move/${ids.teamB}`);
            expect(res.status).to.equal(403);
            expect(res.body.errorMessage).to.contain("the org unit to move");
            expect(await parentNameOf(ids.other1)).to.equal("other");
            await expectValidTree();
        });

        it("an unconstrained `update` and a constrained `create` move any org unit into the user's org unit", async () => {
            userPermissions = [
                grant(
                    false,
                    ["authObject/orgUnit/update"],
                    "00000000-0000-4000-8000-0000000000bb"
                ),
                grant(
                    true,
                    ["authObject/orgUnit/read", "authObject/orgUnit/create"],
                    "00000000-0000-4000-8000-0000000000bc"
                )
            ];
            let res = await request(app).put(
                `/${ids.other1}/move/${ids.teamB}`
            );
            expect(res.status).to.equal(200);
            expect(await parentNameOf(ids.other1)).to.equal("teamB");
            // but not out of it: `create` on the new parent is refused
            res = await request(app).put(`/${ids.teamA}/move/${ids.other}`);
            expect(res.status).to.equal(403);
            expect(res.body.errorMessage).to.contain("the new parent org unit");
            expect(await parentNameOf(ids.teamA)).to.equal("divisionA");
            await expectValidTree();
        });

        it("refuses a user with neither grant before taking any lock", async () => {
            userPermissions = [
                grant(
                    true,
                    ["authObject/orgUnit/read", "authObject/orgUnit/update"],
                    "00000000-0000-4000-8000-0000000000bb"
                )
            ];
            const res = await request(app).put(
                `/${ids.teamA}/move/${ids.teamB}`
            );
            expect(res.status).to.equal(403);
            expect(res.body.errorMessage).to.equal(
                "you are not permitted to perform `authObject/orgUnit/create`."
            );
        });
    });

    describe("a user with the constrained permission but no org unit", () => {
        it("can't update, move or delete any org unit", async () => {
            await setUserOrgUnit(USER_ID, null);
            let res = await request(app)
                .put(`/${ids.teamA}`)
                .send({ name: "renamed" });
            expect(res.status).to.equal(403);
            res = await request(app).put(`/${ids.teamA}/move/${ids.teamB}`);
            expect(res.status).to.equal(403);
            res = await request(app).delete(`/${ids.teamA}`);
            expect(res.status).to.equal(403);
            res = await request(app).delete(`/${ids.teamA}/subtree`);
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
            await expectValidTree();
        });

        it("can delete an empty leaf org unit anywhere, and a sub tree with no users", async () => {
            let res = await request(app).delete(`/${ids.teamA1}`);
            expect(res.status).to.equal(200);
            expect(await exists(ids.teamA1)).to.equal(false);
            res = await request(app).delete(`/${ids.other1}`);
            expect(res.status).to.equal(200);

            res = await request(app).delete(`/${ids.teamA}/subtree`);
            expect(res.status).to.equal(200);
            expect(await exists(ids.teamA)).to.equal(false);
            expect(await parentNameOf(ids.teamB)).to.equal("divisionA");
            await expectValidTree();
        });

        it("can't delete an org unit with org units below it: its children don't move up any more (#4017)", async () => {
            for (const id of [ids.teamA, ids.other]) {
                const res = await request(app).delete(`/${id}`);
                expect(res.status).to.equal(409);
                expect(res.body.errorMessage).to.contain(
                    "it has org units below it"
                );
                expect(await exists(id)).to.equal(true);
            }
            expect(await parentNameOf(ids.teamA1)).to.equal("teamA");
            expect(await parentNameOf(ids.other1)).to.equal("other");
        });

        it("can't delete an org unit with users assigned: users aren't left with no org unit (#4017)", async () => {
            await setUserOrgUnit(OTHER_USER_ID, ids.teamB);
            const res = await request(app).delete(`/${ids.teamB}`);
            expect(res.status).to.equal(409);
            expect(res.body.errorMessage).to.contain(
                "1 user(s) are assigned to it"
            );
            expect(await exists(ids.teamB)).to.equal(true);
            expect(await orgUnitOfUser(OTHER_USER_ID)).to.equal(ids.teamB);
        });

        it("can't delete a sub tree with users assigned to any org unit in it (#4017)", async () => {
            await setUserOrgUnit(OTHER_USER_ID, ids.teamA1);
            for (const id of [ids.teamA, ids.divisionA, ids.root]) {
                const res = await request(app).delete(`/${id}/subtree`);
                expect(res.status).to.equal(409);
                expect(res.body.errorMessage).to.contain("are assigned to it");
            }
            // the user's own org unit, divisionA, too
            await setUserOrgUnit(OTHER_USER_ID, null);
            const res = await request(app).delete(`/${ids.divisionA}/subtree`);
            expect(res.status).to.equal(409);
            expect(res.body.errorMessage).to.contain(
                "1 user(s) are assigned to it"
            );
            for (const id of [ids.divisionA, ids.teamA, ids.teamA1]) {
                expect(await exists(id)).to.equal(true);
            }
            expect(await orgUnitOfUser(USER_ID)).to.equal(ids.divisionA);
            await expectValidTree();
        });

        it("gets 404 when deleting a sub tree that doesn't exist", async () => {
            const res = await request(app).delete(
                `/00000000-0000-4000-8000-00000000dead/subtree`
            );
            expect(res.status).to.equal(404);
        });

        it("can't delete the root with DELETE /:nodeId", async () => {
            const res = await request(app).delete(`/${ids.root}`);
            expect(res.status).to.equal(400);
            expect(await exists(ids.root)).to.equal(true);
        });

        it("logs the deletion with the unconstrained grant", async () => {
            const logged: string[] = [];
            const log = console.log;
            console.log = (...args: any[]) => {
                logged.push(args.join(" "));
            };
            try {
                let res = await request(app).delete(`/${ids.teamB}`);
                expect(res.status).to.equal(200);
                res = await request(app).delete(`/${ids.other}/subtree`);
                expect(res.status).to.equal(200);
            } finally {
                console.log = log;
            }
            const events = logged
                .filter((line) => line.includes('"orgUnitDeleted"'))
                .map((line) => JSON.parse(line));
            expect(events).to.have.length(2);
            expect(events[0]).to.include({
                grant: "unconstrained",
                subTree: false,
                actorId: USER_ID,
                orgUnitId: ids.teamB,
                parentOrgUnitId: ids.divisionA
            });
            expect(events[0].deletedOrgUnitIds).to.deep.equal([ids.teamB]);
            expect(events[1]).to.include({
                grant: "unconstrained",
                subTree: true,
                orgUnitId: ids.other,
                parentOrgUnitId: ids.root
            });
            expect(events[1].deletedOrgUnitIds).to.have.members([
                ids.other,
                ids.other1
            ]);
        });

        it("creates a root org unit with a generated id only: a caller-supplied id isn't used (#4017)", async () => {
            await pool.query(`DELETE FROM "org_units"`);
            const res = await request(app).post(`/root`).send({
                id: ids.teamB,
                name: "new root",
                left: 5,
                right: 100
            });
            expect(res.status).to.equal(200);
            expect(res.body.nodeId).to.not.equal(ids.teamB);
            const root = (
                await orgQueryer.getNodeById(res.body.nodeId)
            ).valueOr(null);
            expect(root).to.include({ name: "new root", left: 1, right: 2 });
            expect(await exists(ids.teamB)).to.equal(false);
        });
    });

    describe("concurrency of org unit deletion (#4017)", () => {
        it("a user assignment that started first: the delete waits for it, then refuses (409)", async () => {
            const client = await pool.connect();
            try {
                await client.query("BEGIN");
                await client.query(
                    `UPDATE "users" SET "orgUnitId" = $1 WHERE "id" = $2`,
                    [ids.teamB, OTHER_USER_ID]
                );
                const deletion = request(app).delete(`/${ids.teamB}`).then();
                await waitForLockWaiters(1, deletion);
                expect(await settlesWithin(deletion, 200)).to.equal(false);
                await client.query("COMMIT");
                const res = await deletion;
                expect(res.status).to.equal(409);
            } finally {
                // a no-op after COMMIT; ends the transaction when the test failed before it
                await client.query("ROLLBACK");
                client.release();
            }
            expect(await exists(ids.teamB)).to.equal(true);
            expect(await orgUnitOfUser(OTHER_USER_ID)).to.equal(ids.teamB);
        });

        it("a user assignment, a new child org unit and a move made during the delete: they wait, then fail; no user is left dangling", async () => {
            const release = holdDeleteOf(ids.teamB);
            const deletion = request(app).delete(`/${ids.teamB}`).then();
            // the delete now holds the tree lock and teamB's row lock
            await new Promise((resolve) => setTimeout(resolve, 200));

            const assignment = pool.query(
                `UPDATE "users" SET "orgUnitId" = $1 WHERE "id" = $2`,
                [ids.teamB, OTHER_USER_ID]
            );
            const insert = orgQueryer.insertNode(ids.teamB, {
                name: "teamB1"
            });
            const move = orgQueryer.moveSubTreeTo(ids.teamA, ids.teamB);
            // swallow rejections until they're checked below
            const outcomes = [assignment, insert, move].map((p) =>
                p.then(
                    (value) => ({ ok: true, value } as any),
                    (error) => ({ ok: false, error } as any)
                )
            );
            await waitForLockWaiters(3);
            expect(await settlesWithin(Promise.all(outcomes), 200)).to.equal(
                false
            );

            release();
            const res = await deletion;
            expect(res.status).to.equal(200);

            const [assigned, inserted, moved] = await Promise.all(outcomes);
            // the users table's foreign key refuses an org unit that's gone
            expect(assigned.ok).to.equal(false);
            expect(assigned.error.code).to.equal("23503");
            expect(inserted.ok).to.equal(false);
            expect(moved.ok).to.equal(false);

            expect(await exists(ids.teamB)).to.equal(false);
            expect(await orgUnitOfUser(OTHER_USER_ID)).to.equal(null);
            expect(await parentNameOf(ids.teamA)).to.equal("divisionA");
            expect(await parentNameOf(ids.teamA1)).to.equal("teamA");
            await expectValidTree();
        });

        it("a child org unit created while the delete waits for the tree lock: the delete refuses (409)", async () => {
            const client = await pool.connect();
            try {
                await client.query("BEGIN");
                await client.query(
                    `LOCK TABLE "org_units" IN SHARE ROW EXCLUSIVE MODE`
                );
                const deletion = request(app).delete(`/${ids.teamB}`).then();
                await waitForLockWaiters(1, deletion);
                // insert teamB1 under teamB, as NestedSetModelQueryer.insertNode does
                const parent = await client.query(
                    `SELECT "right" FROM "org_units" WHERE "id" = $1`,
                    [ids.teamB]
                );
                const parentRight = parent.rows[0].right;
                await client.query(
                    `UPDATE "org_units" SET
                        "left" = CASE WHEN "left" > $1 THEN "left" + 2 ELSE "left" END,
                        "right" = CASE WHEN "right" >= $1 THEN "right" + 2 ELSE "right" END
                    WHERE "right" >= $1`,
                    [parentRight]
                );
                await client.query(
                    `INSERT INTO "org_units" ("name", "left", "right") VALUES ('teamB1', $1, $2)`,
                    [parentRight, parentRight + 1]
                );
                await client.query("COMMIT");
                const res = await deletion;
                expect(res.status).to.equal(409);
                expect(res.body.errorMessage).to.contain(
                    "it has org units below it"
                );
            } finally {
                // a no-op after COMMIT; ends the transaction when the test failed before it
                await client.query("ROLLBACK");
                client.release();
            }
            expect(await exists(ids.teamB)).to.equal(true);
            await expectValidTree();
        });

        it("the user moved out of their org unit while the delete waits: the delete is decided on the new org unit (403)", async () => {
            const client = await pool.connect();
            try {
                await client.query("BEGIN");
                await client.query(
                    `UPDATE "users" SET "orgUnitId" = $1 WHERE "id" = $2`,
                    [ids.other, USER_ID]
                );
                const deletion = request(app).delete(`/${ids.teamB}`).then();
                await waitForLockWaiters(1, deletion);
                await client.query("COMMIT");
                const res = await deletion;
                expect(res.status).to.equal(403);
            } finally {
                // a no-op after COMMIT; ends the transaction when the test failed before it
                await client.query("ROLLBACK");
                client.release();
            }
            expect(await exists(ids.teamB)).to.equal(true);
        });

        it("the user moved out of their org unit while a sub tree delete waits: it's decided on the new org unit (403)", async () => {
            const client = await pool.connect();
            try {
                await client.query("BEGIN");
                await client.query(
                    `UPDATE "users" SET "orgUnitId" = $1 WHERE "id" = $2`,
                    [ids.other, USER_ID]
                );
                const deletion = request(app)
                    .delete(`/${ids.teamA}/subtree`)
                    .then();
                await waitForLockWaiters(1, deletion);
                await client.query("COMMIT");
                const res = await deletion;
                expect(res.status).to.equal(403);
            } finally {
                await client.query("ROLLBACK");
                client.release();
            }
            expect(await exists(ids.teamA)).to.equal(true);
            expect(await exists(ids.teamA1)).to.equal(true);
        });

        it("a constrained sub tree delete with a user assignment made into it during the delete: the assignment waits, then fails", async () => {
            const release = holdDeleteOf(ids.teamA);
            const deletion = request(app)
                .delete(`/${ids.teamA}/subtree`)
                .then();
            await new Promise((resolve) => setTimeout(resolve, 200));
            const assignment = pool
                .query(`UPDATE "users" SET "orgUnitId" = $1 WHERE "id" = $2`, [
                    ids.teamA1,
                    OTHER_USER_ID
                ])
                .then(
                    () => ({ ok: true } as any),
                    (error) => ({ ok: false, error } as any)
                );
            await waitForLockWaiters(1);
            expect(await settlesWithin(assignment, 200)).to.equal(false);
            release();
            expect((await deletion).status).to.equal(200);
            const assigned = await assignment;
            expect(assigned.ok).to.equal(false);
            expect(assigned.error.code).to.equal("23503");
            expect(await orgUnitOfUser(OTHER_USER_ID)).to.equal(null);
            await expectValidTree();
        });

        it("an out-of-scope delete is refused at once: it doesn't wait for, or take, org unit row locks", async () => {
            const client = await pool.connect();
            try {
                await client.query("BEGIN");
                // an uncommitted assignment: its foreign key check holds a lock on other1's row
                await client.query(
                    `UPDATE "users" SET "orgUnitId" = $1 WHERE "id" = $2`,
                    [ids.other1, OTHER_USER_ID]
                );
                for (const path of [
                    `/${ids.other1}`,
                    `/${ids.other1}/subtree`,
                    `/${ids.root}/subtree`
                ]) {
                    const deletion = request(app).delete(path).then();
                    expect(await settlesWithin(deletion, 2000)).to.equal(
                        true,
                        `${path} waited for a row lock`
                    );
                    expect((await deletion).status).to.equal(403);
                }
            } finally {
                await client.query("ROLLBACK");
                client.release();
            }
            expect(await exists(ids.other1)).to.equal(true);
            expect(await exists(ids.root)).to.equal(true);
        });

        it("the user's org unit can't change until the delete commits", async () => {
            const release = holdDeleteOf(ids.teamB);
            const deletion = request(app).delete(`/${ids.teamB}`).then();
            await new Promise((resolve) => setTimeout(resolve, 200));
            const reassignment = pool.query(
                `UPDATE "users" SET "orgUnitId" = $1 WHERE "id" = $2`,
                [ids.other, USER_ID]
            );
            await waitForLockWaiters(1);
            expect(await settlesWithin(reassignment, 200)).to.equal(false);
            release();
            expect((await deletion).status).to.equal(200);
            await reassignment;
            expect(await orgUnitOfUser(USER_ID)).to.equal(ids.other);
        });

        it("two deletes of the same org unit: one succeeds, the other gets 404", async () => {
            const statuses = (
                await Promise.all([
                    request(app).delete(`/${ids.teamB}`).then(),
                    request(app).delete(`/${ids.teamB}`).then()
                ])
            ).map((res) => res.status);
            expect(statuses.sort()).to.deep.equal([200, 404]);
            await expectValidTree();
        });

        it("a tree change made while the delete waits for the tree lock: the delete decides on the changed tree, and succeeds", async () => {
            const client = await pool.connect();
            let res: request.Response;
            try {
                await client.query("BEGIN");
                await client.query(
                    `LOCK TABLE "org_units" IN SHARE ROW EXCLUSIVE MODE`
                );
                // the delete loads the user (with divisionA's current bounds), then waits for the lock
                const deletion = request(app).delete(`/${ids.teamB}`).then();
                await waitForLockWaiters(1, deletion);
                // insert teamA2 under teamA, as NestedSetModelQueryer.insertNode does: teamB and the
                // right bound of divisionA move by 2, so the bounds loaded before the lock are out of date
                const parent = await client.query(
                    `SELECT "right" FROM "org_units" WHERE "id" = $1`,
                    [ids.teamA]
                );
                const parentRight = parent.rows[0].right;
                await client.query(
                    `UPDATE "org_units" SET
                        "left" = CASE WHEN "left" > $1 THEN "left" + 2 ELSE "left" END,
                        "right" = CASE WHEN "right" >= $1 THEN "right" + 2 ELSE "right" END
                    WHERE "right" >= $1`,
                    [parentRight]
                );
                await client.query(
                    `INSERT INTO "org_units" ("name", "left", "right") VALUES ('teamA2', $1, $2)`,
                    [parentRight, parentRight + 1]
                );
                await client.query("COMMIT");
                res = await deletion;
            } finally {
                // a no-op after COMMIT; ends the transaction when the test failed before it
                await client.query("ROLLBACK");
                client.release();
            }
            expect(res.status).to.equal(200);
            expect(await exists(ids.teamB)).to.equal(false);
            await expectValidTree();
        });

        it("a sub tree delete with a user assignment pending in it: the delete waits for it, then refuses (409)", async () => {
            userPermissions = [orgUnitPermission(false)];
            const client = await pool.connect();
            try {
                await client.query("BEGIN");
                await client.query(
                    `UPDATE "users" SET "orgUnitId" = $1 WHERE "id" = $2`,
                    [ids.teamA1, OTHER_USER_ID]
                );
                const deletion = request(app)
                    .delete(`/${ids.teamA}/subtree`)
                    .then();
                await waitForLockWaiters(1);
                expect(await settlesWithin(deletion, 200)).to.equal(false);
                await client.query("COMMIT");
                const res = await deletion;
                expect(res.status).to.equal(409);
            } finally {
                // a no-op after COMMIT; ends the transaction when the test failed before it
                await client.query("ROLLBACK");
                client.release();
            }
            expect(await exists(ids.teamA1)).to.equal(true);
            expect(await orgUnitOfUser(OTHER_USER_ID)).to.equal(ids.teamA1);
        });

        it("a user assigned into a sub tree while it's deleted: the assignment waits, then fails; no user is left dangling", async () => {
            userPermissions = [orgUnitPermission(false)];
            const release = holdDeleteOf(ids.teamA);
            const deletion = request(app)
                .delete(`/${ids.teamA}/subtree`)
                .then();
            await new Promise((resolve) => setTimeout(resolve, 200));
            const assignment = pool
                .query(`UPDATE "users" SET "orgUnitId" = $1 WHERE "id" = $2`, [
                    ids.teamA1,
                    OTHER_USER_ID
                ])
                .then(
                    () => ({ ok: true } as any),
                    (error) => ({ ok: false, error } as any)
                );
            await waitForLockWaiters(1);
            expect(await settlesWithin(assignment, 200)).to.equal(false);
            release();
            expect((await deletion).status).to.equal(200);
            const assigned = await assignment;
            expect(assigned.ok).to.equal(false);
            expect(assigned.error.code).to.equal("23503");
            expect(await exists(ids.teamA1)).to.equal(false);
            expect(await orgUnitOfUser(OTHER_USER_ID)).to.equal(null);
            await expectValidTree();
        });

        it("many concurrent deletes, inserts and moves with a small connection pool all complete: no change needs a second connection while it holds the tree lock", async function (this: Mocha.Context) {
            this.timeout(60000);
            const smallPool = new pg.Pool({
                ...dbConfig,
                database: testDbName,
                max: 3
            });
            let finished = false;
            try {
                const stack = await createStack(smallPool);
                const leaves: string[] = [];
                for (let i = 0; i < 6; i++) {
                    leaves.push(
                        await orgQueryer.insertNode(ids.divisionA, {
                            name: `leaf${i}`
                        })
                    );
                }
                const moved: string[] = [];
                for (let i = 0; i < 3; i++) {
                    moved.push(
                        await orgQueryer.insertNode(ids.teamA, {
                            name: `moved${i}`
                        })
                    );
                }
                const requests = [
                    ...leaves.map((id) =>
                        request(stack.app)
                            .delete(`/${id}`)
                            .then((res) => res.status)
                    ),
                    ...[0, 1, 2].map((i) =>
                        request(stack.app)
                            .post(`/${ids.teamB}/insert`)
                            .send({ name: `new${i}` })
                            .then((res) => res.status)
                    ),
                    ...moved.map((id) =>
                        request(stack.app)
                            .put(`/${id}/move/${ids.teamB}`)
                            .then((res) => res.status)
                    )
                ];
                const outcome = await Promise.race([
                    Promise.all(requests),
                    new Promise((resolve) =>
                        setTimeout(() => resolve("timed out"), 20000)
                    )
                ]);
                expect(outcome).to.deep.equal(requests.map(() => 200));
                for (const id of leaves) {
                    expect(await exists(id)).to.equal(false);
                }
                for (const id of moved) {
                    expect(await parentNameOf(id)).to.equal("teamB");
                }
                await expectValidTree();
                finished = true;
            } finally {
                // a stalled pool never ends: don't wait for it then
                if (finished) await smallPool.end();
                else smallPool.end().catch((): void => undefined);
            }
        });
    });

    describe("decisions inside the tree transaction: create, update and move (#4049)", () => {
        /**
         * In another transaction, make `change` (which takes the locks a request then waits for), start
         * the request, wait until `waiters` backends wait for a lock (the request among them), then commit
         * the change, and return the requests' responses.
         */
        async function requestsDuringChange(
            change: (client: pg.PoolClient) => Promise<void>,
            start: () => Promise<request.Response>[],
            waiters = 1
        ) {
            const client = await pool.connect();
            try {
                await client.query("BEGIN");
                await change(client);
                const pending = start();
                await waitForLockWaiters(
                    waiters,
                    pending.length === 1 ? pending[0] : undefined
                );
                await client.query("COMMIT");
                return await Promise.all(pending);
            } finally {
                // a no-op after COMMIT; ends the transaction when the test failed before it
                await client.query("ROLLBACK");
                client.release();
            }
        }

        // hold the tree lock and move `nodeId` under `newParentId`, as an administrator's move does
        const moveWithTreeLock = (
            nodeId: string,
            newParentId: string
        ) => async (client: pg.PoolClient) => {
            await client.query(
                `LOCK TABLE "org_units" IN SHARE ROW EXCLUSIVE MODE`
            );
            await orgQueryer.moveSubTreeWithinTx(client, nodeId, newParentId);
        };

        it("the org unit to move is moved out of the user's org unit while the move waits: refused (403)", async () => {
            const [res] = await requestsDuringChange(
                moveWithTreeLock(ids.teamA, ids.other),
                () => [
                    request(app).put(`/${ids.teamA}/move/${ids.teamB}`).then()
                ]
            );
            expect(res.status).to.equal(403);
            expect(res.body.errorMessage).to.contain("the org unit to move");
            expect(await parentNameOf(ids.teamA)).to.equal("other");
            await expectValidTree();
        });

        it("the new parent is moved out of the user's org unit while the move waits: refused (403)", async () => {
            const [res] = await requestsDuringChange(
                moveWithTreeLock(ids.teamB, ids.other),
                () => [
                    request(app).put(`/${ids.teamA}/move/${ids.teamB}`).then()
                ]
            );
            expect(res.status).to.equal(403);
            expect(res.body.errorMessage).to.contain("the new parent org unit");
            expect(await parentNameOf(ids.teamA)).to.equal("divisionA");
            expect(await parentNameOf(ids.teamB)).to.equal("other");
            await expectValidTree();
        });

        it("the parent is moved out of the user's org unit while a create waits: refused (403)", async () => {
            const [res] = await requestsDuringChange(
                moveWithTreeLock(ids.teamB, ids.other),
                () => [
                    request(app)
                        .post(`/${ids.teamB}/insert`)
                        .send({ name: "teamB1" })
                        .then()
                ]
            );
            expect(res.status).to.equal(403);
            expect(res.body.errorMessage).to.contain("the parent org unit");
            expect(
                await orgQueryer.getImmediateChildren(ids.teamB)
            ).to.have.length(0);
            await expectValidTree();
        });

        it("the org unit to update is moved out of the user's org unit while the update waits: refused (403)", async () => {
            const [res] = await requestsDuringChange(
                moveWithTreeLock(ids.teamA, ids.other),
                () => [
                    request(app)
                        .put(`/${ids.teamA}`)
                        .send({ name: "renamed" })
                        .then()
                ]
            );
            expect(res.status).to.equal(403);
            expect(await nameOf(ids.teamA)).to.equal("teamA");
        });

        it("the user is reassigned to another org unit while a move waits: the move is decided on the new org unit (403)", async () => {
            const [res] = await requestsDuringChange(
                async (client) => {
                    await client.query(
                        `UPDATE "users" SET "orgUnitId" = $1 WHERE "id" = $2`,
                        [ids.other, USER_ID]
                    );
                },
                () => [
                    request(app).put(`/${ids.teamA}/move/${ids.teamB}`).then()
                ]
            );
            expect(res.status).to.equal(403);
            expect(await parentNameOf(ids.teamA)).to.equal("divisionA");
        });

        it("the user's record is deleted while their changes wait: they're refused (403), whatever their grants", async () => {
            userPermissions = [orgUnitPermission(false)];
            const responses = await requestsDuringChange(
                async (client) => {
                    await client.query(`DELETE FROM "users" WHERE "id" = $1`, [
                        USER_ID
                    ]);
                },
                () => [
                    request(app).delete(`/${ids.teamB}`).then(),
                    request(app).put(`/${ids.teamA}/move/${ids.other}`).then(),
                    request(app)
                        .post(`/${ids.other}/insert`)
                        .send({ name: "other2" })
                        .then(),
                    request(app)
                        .put(`/${ids.other1}`)
                        .send({ name: "renamed" })
                        .then()
                ],
                4
            );
            for (const res of responses) {
                expect(res.status).to.equal(403);
                expect(res.body.errorMessage).to.contain(
                    "your user record no longer exists"
                );
            }
            expect(await exists(ids.teamB)).to.equal(true);
            expect(await parentNameOf(ids.teamA)).to.equal("divisionA");
            expect(
                await orgQueryer.getImmediateChildren(ids.other)
            ).to.have.length(1);
            expect(await nameOf(ids.other1)).to.equal("other1");
            await expectValidTree();
        });
    });

    describe("tree change lifecycle (#4048)", () => {
        it("while another transaction holds the tree lock, every tree change answers 503, changes nothing and releases its connection; a later change succeeds", async () => {
            userPermissions = [orgUnitPermission(false)];
            const smallPool = new pg.Pool({
                ...dbConfig,
                database: testDbName,
                max: 3
            });
            const snapshot = async () =>
                (
                    await pool.query(
                        `SELECT "id", "name", "left", "right" FROM "org_units" ORDER BY "left"`
                    )
                ).rows;
            const before = await snapshot();
            const client = await pool.connect();
            try {
                const stack = await createStack(smallPool, {
                    lockTimeoutMs: 300
                });
                await client.query("BEGIN");
                await client.query(
                    `LOCK TABLE "org_units" IN SHARE ROW EXCLUSIVE MODE`
                );
                const changes: [string, () => request.Test][] = [
                    [
                        "create root",
                        () =>
                            request(stack.app)
                                .post(`/root`)
                                .send({ name: "new root" })
                    ],
                    [
                        "create",
                        () =>
                            request(stack.app)
                                .post(`/${ids.teamB}/insert`)
                                .send({ name: "teamB1" })
                    ],
                    [
                        "update",
                        () =>
                            request(stack.app)
                                .put(`/${ids.teamA}`)
                                .send({ name: "renamed" })
                    ],
                    [
                        "move",
                        () =>
                            request(stack.app).put(
                                `/${ids.teamA}/move/${ids.other}`
                            )
                    ],
                    [
                        "delete",
                        () => request(stack.app).delete(`/${ids.teamB}`)
                    ],
                    [
                        "delete sub tree",
                        () => request(stack.app).delete(`/${ids.teamA}/subtree`)
                    ]
                ];
                for (const [name, send] of changes) {
                    const res = await send();
                    expect(res.status).to.equal(503, name);
                    expect(res.body.errorMessage).to.contain(
                        "Try again shortly",
                        name
                    );
                    // its connection is back in the pool
                    expect(smallPool.idleCount).to.equal(
                        smallPool.totalCount,
                        name
                    );
                    expect(smallPool.waitingCount).to.equal(0, name);
                }
                await client.query("ROLLBACK");
                expect(await snapshot()).to.deep.equal(before);

                const res = await request(stack.app).put(
                    `/${ids.teamA}/move/${ids.other}`
                );
                expect(res.status).to.equal(200);
                expect(await parentNameOf(ids.teamA)).to.equal("other");
                await expectValidTree();

                // the lock timeout is transaction-local: no pooled connection keeps it
                const clients = await Promise.all(
                    [0, 1, 2].map(() => smallPool.connect())
                );
                try {
                    for (const c of clients) {
                        const result = await c.query("SHOW lock_timeout");
                        expect(result.rows[0].lock_timeout).to.equal("0");
                    }
                } finally {
                    clients.forEach((c) => c.release());
                }
            } finally {
                // a no-op after the ROLLBACK above; ends the transaction when the test failed before it
                await client.query("ROLLBACK");
                client.release();
                await smallPool.end();
            }
        });
    });

    describe("in-process decisions through a controllable OPA (#4049)", () => {
        /**
         * An HTTP server in front of the real OPA, for the router's in-process decisions only (the decision
         * endpoint, which makes the preliminary checks, still uses the real OPA). It records each decision's
         * input, and answers 500 while `state.fail` is set.
         */
        async function createOpaProxy() {
            const state = { fail: false, inputs: [] as any[] };
            const server = http.createServer(async (req, res) => {
                const chunks: Buffer[] = [];
                for await (const chunk of req) chunks.push(chunk as Buffer);
                const body = Buffer.concat(chunks).toString();
                if (body) state.inputs.push(JSON.parse(body).input);
                if (state.fail) {
                    res.writeHead(500, { "Content-Type": "application/json" });
                    res.end(
                        JSON.stringify({
                            code: "internal_error",
                            message: "test: OPA failure"
                        })
                    );
                    return;
                }
                const upstream = await fetch(
                    new URL(req.url.replace(/^\//, ""), opaUrl),
                    {
                        method: req.method,
                        headers: { "Content-Type": "application/json" },
                        body: body || undefined
                    }
                );
                res.writeHead(upstream.status, {
                    "Content-Type":
                        upstream.headers.get("content-type") ||
                        "application/json"
                });
                res.end(await upstream.text());
            });
            await new Promise<void>((resolve) =>
                server.listen(0, "127.0.0.1", () => resolve())
            );
            servers.push(server);
            const { port } = server.address() as AddressInfo;
            return { url: `http://127.0.0.1:${port}/`, state };
        }

        const treeSnapshot = async () =>
            (
                await pool.query(
                    `SELECT "id", "name", "left", "right" FROM "org_units" ORDER BY "left"`
                )
            ).rows;

        /**
         * With OPA failing, `send` (a permitted tree change) answers 500, changes nothing, and leaves no
         * connection, transaction or lock behind; with OPA back, the same change succeeds.
         */
        async function expectOpaFailureRollsBack(
            send: (app: express.Express) => request.Test,
            expectChanged: () => Promise<void>
        ) {
            const proxy = await createOpaProxy();
            const smallPool = new pg.Pool({
                ...dbConfig,
                database: testDbName,
                max: 3
            });
            try {
                const stack = await createStack(smallPool, {
                    opaUrl: proxy.url
                });
                const before = await treeSnapshot();
                proxy.state.fail = true;
                const res = await send(stack.app);
                expect(res.status).to.equal(500);
                // the decision inside the transaction was attempted
                expect(proxy.state.inputs).to.have.length(1);
                expect(await treeSnapshot()).to.deep.equal(before);
                // the connection is back in the pool ...
                expect(smallPool.idleCount).to.equal(smallPool.totalCount);
                expect(smallPool.waitingCount).to.equal(0);
                // ... with no transaction left open, and no lock on the tree
                const open = await pool.query(
                    `SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND state LIKE 'idle in transaction%'`
                );
                expect(open.rows[0].n).to.equal(0);
                const locks = await pool.query(
                    `SELECT COUNT(*)::int AS n FROM pg_locks WHERE relation = '"org_units"'::regclass AND pid <> pg_backend_pid()`
                );
                expect(locks.rows[0].n).to.equal(0);

                proxy.state.fail = false;
                expect((await send(stack.app)).status).to.equal(200);
                await expectChanged();
                await expectValidTree();
            } finally {
                await smallPool.end();
            }
        }

        it("an OPA error during a move's decision: 500, nothing changes, nothing is left locked; the move then succeeds", async () => {
            await expectOpaFailureRollsBack(
                (stackApp) =>
                    request(stackApp).put(`/${ids.teamA}/move/${ids.teamB}`),
                async () => {
                    expect(await parentNameOf(ids.teamA)).to.equal("teamB");
                }
            );
        });

        it("an OPA error during a delete's decision: 500, nothing changes, nothing is left locked; the delete then succeeds", async () => {
            await expectOpaFailureRollsBack(
                (stackApp) => request(stackApp).delete(`/${ids.teamA1}`),
                async () => {
                    expect(await exists(ids.teamA1)).to.equal(false);
                }
            );
        });

        it("every authorising decision includes the org unit; only a delete's log label is decided without it", async () => {
            const proxy = await createOpaProxy();
            const stack = await createStack(pool, { opaUrl: proxy.url });
            // the decisions a request makes: [operation, id of the org unit in the input]
            const decisionsOf = async (send: () => request.Test) => {
                proxy.state.inputs = [];
                expect((await send()).status).to.equal(200);
                return proxy.state.inputs.map((input) => [
                    input.operationUri,
                    input.authObject?.orgUnit?.id ?? null
                ]);
            };
            expect(
                await decisionsOf(() =>
                    request(stack.app)
                        .put(`/${ids.teamA}`)
                        .send({ name: "renamed" })
                )
            ).to.deep.equal([["authObject/orgUnit/update", ids.teamA]]);
            expect(
                await decisionsOf(() =>
                    request(stack.app)
                        .post(`/${ids.teamB}/insert`)
                        .send({ name: "teamB1" })
                )
            ).to.deep.equal([["authObject/orgUnit/create", ids.teamB]]);
            expect(
                await decisionsOf(() =>
                    request(stack.app).put(`/${ids.teamA}/move/${ids.teamB}`)
                )
            ).to.deep.equal([
                ["authObject/orgUnit/update", ids.teamA],
                ["authObject/orgUnit/create", ids.teamB]
            ]);
            expect(
                await decisionsOf(() =>
                    request(stack.app).delete(`/${ids.teamA1}`)
                )
            ).to.deep.equal([
                ["authObject/orgUnit/delete", ids.teamA1],
                ["authObject/orgUnit/delete", null]
            ]);
        });
    });

    describe("in-process policy decisions (#4017, #4049)", () => {
        it("agree with the decision endpoint's decisions for the same user and input", async () => {
            const jwtToken = buildJwt(JWT_SECRET, USER_ID);
            const req = ({
                header: (name: string) =>
                    name.toLowerCase() === "x-magda-session"
                        ? jwtToken
                        : undefined
            } as unknown) as express.Request;
            let compared = 0;
            let allowed = 0;
            for (const permissions of [
                [orgUnitPermission(true)],
                [orgUnitPermission(false)],
                []
            ]) {
                userPermissions = permissions;
                for (const id of Object.values(ids)) {
                    const node = (await orgQueryer.getNodeById(id)).valueOr(
                        null
                    );
                    for (const operationUri of [
                        "authObject/orgUnit/delete",
                        "authObject/orgUnit/update",
                        "authObject/orgUnit/create"
                    ]) {
                        for (const input of [
                            {},
                            { authObject: { orgUnit: node } }
                        ]) {
                            const endpointDecision = await authDecisionClient.getAuthDecision(
                                { operationUri, unknowns: [], input },
                                jwtToken
                            );
                            const decisionInput: Record<string, any> = {
                                ...input,
                                operationUri,
                                resourceUri: resourceUriOfOperation(
                                    operationUri
                                )
                            };
                            setDecisionUser(
                                decisionInput,
                                await database.getCurrentUserInfo(
                                    req,
                                    JWT_SECRET
                                ),
                                req,
                                JWT_SECRET
                            );
                            const inProcess = await evaluateFullDecision(
                                opaUrl,
                                decisionInput
                            );
                            expect(inProcess).to.equal(
                                endpointDecision.hasResidualRules === false &&
                                    isTrueEquivalent(endpointDecision.result),
                                `${operationUri} on ${
                                    node.name
                                } with ${JSON.stringify(
                                    permissions.map(
                                        (p) => p.orgUnitOwnershipConstraint
                                    )
                                )} and record: ${!!(input as any).authObject}`
                            );
                            compared++;
                            if (inProcess) allowed++;
                        }
                    }
                }
            }
            // both allowed and refused decisions were compared
            expect(compared).to.equal(3 * 7 * 3 * 2);
            expect(allowed).to.be.above(0).and.below(compared);
        });
    });

    describe("resources that belong to a deleted org unit fail closed (#4017)", () => {
        // decisions for the current user, through the decision endpoint and the real OPA, with the
        // user's org units computed from the tree (as Database.getCurrentUserInfo does)
        async function allowed(operationUri: string, input: any) {
            const decision = await authDecisionClient.getAuthDecision(
                { operationUri, unknowns: [], input },
                buildJwt(JWT_SECRET, USER_ID)
            );
            return (
                decision.hasResidualRules === false &&
                isTrueEquivalent(decision.result)
            );
        }

        const recordWithOrgUnit = (orgUnitId?: string, extra: any = {}) => ({
            object: {
                record: {
                    id: "r1",
                    "access-control": {
                        ownerId: OTHER_USER_ID,
                        ...(orgUnitId === undefined ? {} : { orgUnitId }),
                        ...extra
                    }
                }
            }
        });

        const llmProfileOn = (orgUnitId: string, extra: any = {}) => ({
            object: {
                llmAccessProfile: {
                    id: "00000000-0000-4000-8000-0000000000ee",
                    org_unit_id: orgUnitId,
                    use_permission_id: "00000000-0000-4000-8000-0000000000dd",
                    constraint_exemption: false,
                    ...extra
                }
            }
        });

        function permission(resourceUri: string, ops: string[], flags = {}) {
            return {
                id: "00000000-0000-4000-8000-0000000000cc",
                name: "test permission",
                resourceId: "00000000-0000-4000-8000-0000000000cd",
                resourceUri,
                userOwnershipConstraint: false,
                orgUnitOwnershipConstraint: false,
                preAuthorisedConstraint: false,
                allowExemption: false,
                operations: ops.map((uri) => ({ uri })),
                ...flags
            };
        }

        it("a registry record keeps the deleted org unit's id, which grants nothing and isn't 'no org unit'", async () => {
            const recordOrgUnitPermission = permission(
                "object/record",
                ["object/record/read", "object/record/update"],
                { orgUnitOwnershipConstraint: true }
            );
            userPermissions = [
                orgUnitPermission(true),
                recordOrgUnitPermission
            ];
            const teamB = ids.teamB;
            expect(
                await allowed("object/record/update", recordWithOrgUnit(teamB))
            ).to.equal(true);

            expect((await request(app).delete(`/${teamB}`)).status).to.equal(
                200
            );

            expect(
                await allowed("object/record/update", recordWithOrgUnit(teamB))
            ).to.equal(false);
            expect(
                await allowed("object/record/read", recordWithOrgUnit(teamB))
            ).to.equal(false);
            // records with no org unit are readable through this permission; a dangling id isn't one
            expect(
                await allowed("object/record/read", recordWithOrgUnit())
            ).to.equal(true);
            expect(
                await allowed("object/record/read", recordWithOrgUnit(""))
            ).to.equal(true);
            // records of existing org units are unaffected
            expect(
                await allowed(
                    "object/record/update",
                    recordWithOrgUnit(ids.teamA)
                )
            ).to.equal(true);

            // independent grants still apply
            userPermissions = [
                permission("object/record", ["object/record/update"], {
                    userOwnershipConstraint: true
                })
            ];
            expect(
                await allowed(
                    "object/record/update",
                    recordWithOrgUnit(teamB, { ownerId: USER_ID })
                )
            ).to.equal(true);
            userPermissions = [
                permission("object/record", ["object/record/read"], {
                    id: "00000000-0000-4000-8000-0000000000dd",
                    preAuthorisedConstraint: true
                })
            ];
            expect(
                await allowed(
                    "object/record/read",
                    recordWithOrgUnit(teamB, {
                        preAuthorisedPermissionIds: [
                            "00000000-0000-4000-8000-0000000000dd"
                        ]
                    })
                )
            ).to.equal(true);
            userPermissions = [
                permission("object/record", ["object/record/update"])
            ];
            expect(
                await allowed("object/record/update", recordWithOrgUnit(teamB))
            ).to.equal(true);
        });

        it("an LLM access profile on a deleted org unit grants no audience", async () => {
            // a user in teamA1 is in the audience of profiles on teamA1, teamA, divisionA and root
            await setUserOrgUnit(USER_ID, ids.teamA1);
            userPermissions = [
                permission("llm/access", ["llm/access/invoke"], {
                    orgUnitOwnershipConstraint: true
                })
            ];
            expect(
                await allowed("llm/access/invoke", llmProfileOn(ids.teamA1))
            ).to.equal(true);

            // the user moves out, and a manager in divisionA deletes the empty teamA1
            await setUserOrgUnit(USER_ID, ids.divisionA);
            userPermissions = [orgUnitPermission(true)];
            expect(
                (await request(app).delete(`/${ids.teamA1}`)).status
            ).to.equal(200);

            userPermissions = [
                permission("llm/access", ["llm/access/invoke"], {
                    orgUnitOwnershipConstraint: true,
                    allowExemption: true
                })
            ];
            expect(
                await allowed("llm/access/invoke", llmProfileOn(ids.teamA1))
            ).to.equal(false);
            await setUserOrgUnit(USER_ID, ids.teamA);
            expect(
                await allowed("llm/access/invoke", llmProfileOn(ids.teamA1))
            ).to.equal(false);
            // independent grants still apply: a public profile, and the profile's own permission
            expect(
                await allowed(
                    "llm/access/invoke",
                    llmProfileOn(ids.teamA1, { constraint_exemption: true })
                )
            ).to.equal(true);
            userPermissions = [
                permission("llm/access", ["llm/access/invoke"], {
                    id: "00000000-0000-4000-8000-0000000000dd",
                    preAuthorisedConstraint: true
                })
            ];
            expect(
                await allowed("llm/access/invoke", llmProfileOn(ids.teamA1))
            ).to.equal(true);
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
