import "mocha";
import pg from "pg";
import { expect } from "chai";
import getTestDBConfig from "./getTestDBConfig.js";
import runMigrationSql from "./runMigrationSql.js";
import Database from "../Database.js";
import ServerError from "magda-typescript-common/src/ServerError.js";

// #4017: a user's org unit must exist. Assigning a user to an org unit that doesn't
// exist (e.g. one that has been deleted) is refused with 400, and nothing changes.
describe("Database: assigning users to org units (integration)", function (this: Mocha.Suite) {
    this.timeout(30000);
    let pool: pg.Pool = null;
    let database: Database;
    const dbConfig = getTestDBConfig();
    const testDbName = `test_user_org_unit_${Date.now()}_${Math.floor(
        Math.random() * 1e6
    )}`;
    let teamId: string;
    let deletedTeamId: string;

    before(async function () {
        const adminPool = new pg.Pool({ ...dbConfig });
        await adminPool.query(`CREATE DATABASE "${testDbName}"`);
        await adminPool.end();

        pool = new pg.Pool({ ...dbConfig, database: testDbName });
        await runMigrationSql(pool);

        database = new Database({ dbHost: dbConfig.host, dbPort: 5432 });
        const throwawayPool = database.getPool();
        (database as any).pool = pool;
        (database as any).orgQueryer = Object.assign(database.getOrgQueryer(), {
            pool
        });
        await throwawayPool.end();

        const orgQueryer = database.getOrgQueryer();
        const root = (await orgQueryer.getRootNode()).valueOrThrow();
        teamId = await orgQueryer.insertNode(root.id, { name: "team" });
        deletedTeamId = await orgQueryer.insertNode(root.id, {
            name: "deleted team"
        });
        await orgQueryer.deleteNode(deletedTeamId);
    });

    after(async function () {
        if (pool) {
            await pool.end();
            pool = null;
        }
        const adminPool = new pg.Pool({ ...dbConfig });
        try {
            await adminPool.query(`DROP DATABASE IF EXISTS "${testDbName}"`);
        } catch (e) {
            // the db is disposable
        } finally {
            await adminPool.end();
        }
    });

    async function expectMissingOrgUnitError(promise: Promise<any>) {
        let error: any;
        try {
            await promise;
        } catch (e) {
            error = e;
        }
        expect(error).to.be.instanceOf(ServerError);
        expect(error.statusCode).to.equal(400);
        expect(error.message).to.contain("the org unit doesn't exist");
    }

    it("updates a user's org unit to an existing org unit", async () => {
        const user = await database.createUser({
            displayName: "user 1",
            email: "user1@example.com",
            source: "test",
            sourceId: "user-1"
        });
        const updated = await database.updateUser(user.id, {
            orgUnitId: teamId
        });
        expect(updated.orgUnitId).to.equal(teamId);
    });

    it("refuses to update a user's org unit to a deleted org unit with 400", async () => {
        const user = await database.createUser({
            displayName: "user 2",
            email: "user2@example.com",
            source: "test",
            sourceId: "user-2",
            orgUnitId: teamId
        });
        await expectMissingOrgUnitError(
            database.updateUser(user.id, { orgUnitId: deletedTeamId })
        );
        const result = await pool.query(
            `SELECT "orgUnitId" FROM users WHERE id = $1`,
            [user.id]
        );
        expect(result.rows[0].orgUnitId).to.equal(teamId);
    });

    it("refuses to create a user in a deleted org unit with 400", async () => {
        await expectMissingOrgUnitError(
            database.createUser({
                displayName: "user 3",
                email: "user3@example.com",
                source: "test",
                sourceId: "user-3",
                orgUnitId: deletedTeamId
            })
        );
        const result = await pool.query(
            `SELECT 1 FROM users WHERE "sourceId" = 'user-3'`
        );
        expect(result.rows).to.have.lengthOf(0);
    });
});
