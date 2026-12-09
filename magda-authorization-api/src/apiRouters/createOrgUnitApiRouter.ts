import express, { Request } from "express";
import type pg from "pg";
import { NodeNotFoundError } from "../NestedSetModelQueryer.js";
import type { NodeRecord } from "../NestedSetModelQueryer.js";
import Database from "../Database.js";
import respondWithError from "../respondWithError.js";
import handleMaybePromise from "../handleMaybePromise.js";
import handleServerError from "magda-typescript-common/src/handleServerError.js";
import AuthDecisionQueryClient from "magda-typescript-common/src/opa/AuthDecisionQueryClient.js";
import {
    requirePermission,
    withAuthDecision
} from "magda-typescript-common/src/authorization-api/authMiddleware.js";
import ServerError from "magda-typescript-common/src/ServerError.js";
import isUuid from "magda-typescript-common/src/util/isUuid.js";
import { isTrueEquivalent } from "magda-typescript-common/src/opa/AuthDecision.js";
import { getUserId } from "magda-typescript-common/src/session/GetUserId.js";
import { User } from "magda-typescript-common/src/authorization-api/model.js";
import {
    evaluateFullDecision,
    resourceUriOfOperation,
    setDecisionUser
} from "../policyDecision.js";

export interface ApiRouterOptions {
    database: Database;
    authDecisionClient: AuthDecisionQueryClient;
    /**
     * Identifies the user making a request: org unit changes load the user, make their own policy
     * decisions, and deletions log the user's id.
     */
    jwtSecret: string;
    /**
     * OPA's base URL (ending with `/`): org unit changes make their policy decisions in process, with
     * OPA, while they hold the org unit tree lock (see `runTreeTransaction`).
     */
    opaUrl: string;
    /**
     * How long (ms) a change to the org unit tree (create, update, move or delete) waits for a lock,
     * e.g. while another change holds the tree lock, before the request fails with 503. Default: 10000.
     */
    lockTimeoutMs?: number;
}

const CREATE_OPERATION = "authObject/orgUnit/create";
const UPDATE_OPERATION = "authObject/orgUnit/update";
const DELETE_OPERATION = "authObject/orgUnit/delete";

type OrgUnitGrant = "unconstrained" | "orgUnitConstrained";

/**
 * PostgreSQL errors that mean "the tree is busy, try again": a lock wait longer than `lock_timeout`
 * (`55P03`, lock_not_available) and a deadlock (`40P01`, deadlock_detected).
 */
const RETRYABLE_PG_ERROR_CODES = ["55P03", "40P01"];

export default function createOrgUnitApiRouter(options: ApiRouterOptions) {
    const database = options.database;
    const orgQueryer = database.getOrgQueryer();
    const authDecisionClient = options.authDecisionClient;
    const jwtSecret = options.jwtSecret;
    const opaUrl = options.opaUrl;
    const lockTimeoutMs =
        Number.isInteger(options.lockTimeoutMs) && options.lockTimeoutMs > 0
            ? options.lockTimeoutMs
            : 10000;

    const router: express.Router = express.Router();

    /**
     * Refuse (400) an org unit id route param that isn't a UUID.
     */
    function assertOrgUnitId(nodeId: string) {
        if (!isUuid(nodeId)) {
            throw new ServerError(
                `Invalid org unit id: ${nodeId}. It must be a UUID.`,
                400
            );
        }
    }

    const constrainedDeleteForbiddenMessage =
        "you are not permitted to perform `authObject/orgUnit/delete` on this org unit: with an org unit ownership constraint, you can delete only org units below your own org unit.";

    /**
     * The 403 message for `operationUri` (create or update) refused on `target`.
     */
    const constrainedForbiddenMessage = (
        operationUri: string,
        target: string
    ) =>
        `you are not permitted to perform \`${operationUri}\` on ${target}: with an org unit ownership constraint, only on your own org unit or an org unit below it.`;

    type DeletedOrgUnit = {
        node: Record<string, any>;
        parent: Record<string, any> | null;
        /** ids of all deleted org units (a sub tree deletion deletes more than one) */
        deletedIds: string[];
        /** the grant that allowed the deletion */
        grant: OrgUnitGrant;
    };

    /**
     * Log a deletion: who deleted what, its parent, and when.
     */
    function logOrgUnitDeletion(
        req: Request,
        deleted: DeletedOrgUnit,
        subTree: boolean
    ) {
        const actorId = getUserId(req, jwtSecret).valueOr(null);
        console.log(
            JSON.stringify({
                event: "orgUnitDeleted",
                time: new Date().toISOString(),
                actorId,
                grant: deleted.grant,
                subTree,
                orgUnitId: deleted.node.id,
                orgUnitName: deleted.node.name,
                parentOrgUnitId: deleted.parent?.id ?? null,
                parentOrgUnitName: deleted.parent?.name ?? null,
                deletedOrgUnitIds: deleted.deletedIds
            })
        );
    }

    /**
     * Run a change to the org unit tree (create, update, move or delete) in a transaction that holds the
     * tree lock (see `NestedSetModelQueryer.runInTreeTransaction`).
     * Everything in `fn` must use `client` only: while the tree lock is held, other tree changes wait for it
     * holding pool connections, so taking another pool connection (directly, or through a policy decision,
     * which loads the user from the database) could wait for them forever.
     * A lock wait longer than `lockTimeoutMs`, or a deadlock, fails the request with 503: every org unit
     * route maps these errors here, and nowhere else.
     */
    async function runTreeTransaction<T>(
        fn: (client: pg.PoolClient) => Promise<T>
    ): Promise<T> {
        let committing = false;
        try {
            return await orgQueryer.runInTreeTransaction(
                async (client) => {
                    const result = await fn(client);
                    committing = true;
                    return result;
                },
                { lockTimeoutMs }
            );
        } catch (e) {
            // Only errors raised before `COMMIT` are mapped to 503: after a failed `COMMIT` the change may have been made.
            if (
                !committing &&
                RETRYABLE_PG_ERROR_CODES.includes((e as any)?.code)
            ) {
                throw new ServerError(
                    "Cannot change the org unit tree now: another change to it is in progress. Try again shortly.",
                    503
                );
            }
            throw e;
        }
    }

    /**
     * Refuse (409) when users are assigned to any of `orgUnitIds`.
     * The caller must already have locked the `org_units` rows of `orgUnitIds` (`FOR UPDATE`, e.g. with
     * `lockNodeWithinTx` or `lockSubTreeWithinTx`). Assigning a user to an org unit takes a
     * `FOR KEY SHARE` lock on its row (the users table's foreign key check), so an assignment already in
     * progress is committed before this count, and a later one waits and then fails. This query doesn't
     * lock `users` rows itself: that couldn't stop another user row from being changed to point at one of
     * these org units.
     */
    async function assertNoUsersAssigned(
        client: pg.PoolClient,
        orgUnitIds: string[],
        what: string
    ) {
        const result = await client.query(
            `SELECT COUNT(*)::int AS "count" FROM "users" WHERE "orgUnitId" = ANY($1::uuid[])`,
            [orgUnitIds]
        );
        const count = result?.rows?.[0]?.count ?? 0;
        if (count > 0) {
            throw new ServerError(
                `Cannot delete ${what}: ${count} user(s) are assigned to it. Assign them to other org units first.`,
                409
            );
        }
    }

    /**
     * In a tree transaction, before any org unit row is locked: lock the user's own record
     * (`FOR SHARE`) and read their org unit, so it can't change until the change commits, then read
     * their org unit details (bounds, managed and ancestor org units) from the locked tree into
     * `userInfo`. The record is locked before any org unit row: a concurrent update of the user's org
     * unit locks the user's record and then the org unit's row, so the same order can't deadlock.
     * Refuses (403) a user whose record no longer exists, e.g. deleted after their roles and permissions
     * were loaded, whatever their grants.
     */
    async function lockUserOrgUnit(client: pg.PoolClient, userInfo: User) {
        if (isUuid(userInfo?.id)) {
            const result = await client.query(
                `SELECT "orgUnitId" FROM "users" WHERE "id" = $1 FOR SHARE`,
                [userInfo.id]
            );
            if (!result?.rows?.length) {
                throw new ServerError(
                    "you are not permitted to change org units: your user record no longer exists.",
                    403
                );
            }
            userInfo.orgUnitId = result.rows[0].orgUnitId ?? null;
        }
        Object.assign(
            userInfo,
            await database.getUserOrgUnitDetails(userInfo.orgUnitId, client)
        );
    }

    /**
     * The policy input for `userInfo` performing `operationUri`, as the decision endpoint builds it, without
     * a record.
     */
    function decisionInputOf(
        req: Request,
        userInfo: User,
        operationUri: string
    ): Record<string, any> {
        const decisionInput: Record<string, any> = {
            operationUri,
            resourceUri: resourceUriOfOperation(operationUri)
        };
        setDecisionUser(decisionInput, userInfo, req, jwtSecret);
        return decisionInput;
    }

    /**
     * Decide whether `userInfo` may perform `operationUri` on the org unit `node`, read in the tree
     * transaction, or refuse (403) with `forbiddenMessage`. A full policy decision, made in process with OPA
     * (`evaluateFullDecision`), which needs no database connection: a decision through the decision
     * endpoint would need a second pool connection to load the user, and requests waiting for the
     * transaction's locks can hold all of them.
     * The decision always includes the org unit, so a policy that restricts an operation on the org unit
     * it's given is never skipped. With it, the stock policy allows an unconstrained grant on any org unit,
     * and an org unit constrained grant on the user's own org unit and below (create, update), or strictly
     * below it (delete). For a sub tree delete, every org unit in it then is too.
     * An OPA error or timeout throws, so the transaction rolls back: it never allows.
     */
    async function decideOrgUnitOperation(
        req: Request,
        userInfo: User,
        operationUri: string,
        node: Record<string, any>,
        forbiddenMessage: string
    ): Promise<void> {
        const allowed = await evaluateFullDecision(opaUrl, {
            ...decisionInputOf(req, userInfo, operationUri),
            authObject: { orgUnit: node }
        });
        if (!allowed) {
            throw new ServerError(forbiddenMessage, 403);
        }
    }

    /**
     * Which grant allowed a delete, for the `orgUnitDeleted` log line only: call it after
     * `decideOrgUnitOperation` has allowed the delete. "unconstrained" when the policy allows the delete
     * without the org unit (e.g. an unconstrained grant), "orgUnitConstrained" otherwise. It's a label, and
     * never authorises anything.
     */
    async function deleteGrantOf(
        req: Request,
        userInfo: User
    ): Promise<OrgUnitGrant> {
        return (await evaluateFullDecision(
            opaUrl,
            decisionInputOf(req, userInfo, DELETE_OPERATION)
        ))
            ? "unconstrained"
            : "orgUnitConstrained";
    }

    /**
     * Read an org unit, without locking its row, in a tree transaction: the org unit can't move or be
     * deleted meanwhile, so the policy can decide on it before any org unit row is locked.
     */
    async function readNode(
        client: pg.PoolClient,
        nodeId: string
    ): Promise<NodeRecord> {
        const node = (
            await orgQueryer.getNodeById(nodeId, null, client)
        ).valueOr(null);
        if (!node) {
            throw new NodeNotFoundError(
                `Cannot locate tree node record with id: ${nodeId}`
            );
        }
        return node;
    }

    /**
     * Update an org unit's `name` / `description`, as the user `userInfo` (from `loadRequester`), in a tree
     * transaction: the policy decides `update` on the org unit as it is under the tree lock, with the
     * user's current org unit (see `lockUserOrgUnit`). Returns the org unit as it was before the update.
     */
    function updateOrgUnit(
        req: Request,
        nodeId: string,
        nodeData: NodeRecord,
        userInfo: User
    ): Promise<NodeRecord> {
        return runTreeTransaction(async (client) => {
            await lockUserOrgUnit(client, userInfo);
            const node = await readNode(client, nodeId);
            await decideOrgUnitOperation(
                req,
                userInfo,
                UPDATE_OPERATION,
                node,
                constrainedForbiddenMessage(UPDATE_OPERATION, "this org unit")
            );
            await orgQueryer.updateNode(nodeId, nodeData, client);
            return node;
        });
    }

    /**
     * Create an org unit under `parentNodeId`, as the user `userInfo`, in a tree transaction: the policy
     * decides `create` on the parent as it is under the tree lock. Returns the new org unit.
     */
    function createOrgUnit(
        req: Request,
        parentNodeId: string,
        nodeData: NodeRecord,
        userInfo: User
    ): Promise<NodeRecord> {
        return runTreeTransaction(async (client) => {
            await lockUserOrgUnit(client, userInfo);
            await decideOrgUnitOperation(
                req,
                userInfo,
                CREATE_OPERATION,
                await readNode(client, parentNodeId),
                constrainedForbiddenMessage(
                    CREATE_OPERATION,
                    "the parent org unit"
                )
            );
            const newNodeId = await orgQueryer.insertNodeWithinTx(
                client,
                parentNodeId,
                nodeData
            );
            return (
                await orgQueryer.getNodeById(newNodeId, null, client)
            ).valueOrThrow(
                new ServerError(
                    "Cannot locate the newly created node: " + newNodeId,
                    500
                )
            );
        });
    }

    /**
     * Move the sub tree of `nodeId` under `newParentId`, as the user `userInfo`, in a tree transaction.
     * The policy decides `update` on the moved org unit and `create` on the new parent, both as they are
     * under the tree lock. Each is decided on its own, so with several grants (e.g. an org unit
     * constrained `update` and an unconstrained `create`), any grant can allow each one.
     */
    function moveOrgUnit(
        req: Request,
        nodeId: string,
        newParentId: string,
        userInfo: User
    ): Promise<void> {
        return runTreeTransaction(async (client) => {
            await lockUserOrgUnit(client, userInfo);
            // Order matters: the moved org unit is read and decided before the new parent, then the
            // self / descendant check, as when each check was a separate route middleware.
            await decideOrgUnitOperation(
                req,
                userInfo,
                UPDATE_OPERATION,
                await readNode(client, nodeId),
                constrainedForbiddenMessage(
                    UPDATE_OPERATION,
                    "the org unit to move"
                )
            );
            await decideOrgUnitOperation(
                req,
                userInfo,
                CREATE_OPERATION,
                await readNode(client, newParentId),
                constrainedForbiddenMessage(
                    CREATE_OPERATION,
                    "the new parent org unit"
                )
            );
            const relation = await orgQueryer.compareNodes(
                nodeId,
                newParentId,
                client
            );
            if (relation === "equal" || relation === "ancestor") {
                throw new ServerError(
                    `Cannot move org unit ${nodeId} under itself or one of its descendants (${newParentId}).`,
                    400
                );
            }
            await orgQueryer.moveSubTreeWithinTx(client, nodeId, newParentId);
        });
    }

    /**
     * Delete one org unit, as the user `userInfo` (from `loadRequester`, loaded before the
     * transaction). The policy must allow it, and whatever the grant, it must be a leaf (no org units
     * below it) with no users assigned, and not the root.
     *
     * Everything is decided in the tree transaction, with `client` only, after the locks:
     * - the tree lock stops concurrent hierarchy changes (moves, new child org units, other deletions);
     * - the user's own record and org unit (see `lockUserOrgUnit`);
     * - then the policy decides (see `decideOrgUnitOperation`), on the org unit read under the tree lock, and
     *   the grant is labelled for the log (see `deleteGrantOf`);
     * - then the org unit's row lock stops users being assigned to it: an assignment waits, then fails, as
     *   the org unit is gone.
     */
    function deleteOrgUnit(
        req: Request,
        nodeId: string,
        userInfo: User
    ): Promise<DeletedOrgUnit> {
        return runTreeTransaction(async (client) => {
            await lockUserOrgUnit(client, userInfo);
            // Order matters: decide before locking the org unit's row, so a refused request locks no org
            // unit row; then lock it before the users check, so no user can be assigned to it meanwhile.
            await decideOrgUnitOperation(
                req,
                userInfo,
                DELETE_OPERATION,
                await readNode(client, nodeId),
                constrainedDeleteForbiddenMessage
            );
            const grant = await deleteGrantOf(req, userInfo);
            const node = await orgQueryer.lockNodeWithinTx(client, nodeId);

            if (node.left === 1) {
                throw new ServerError(
                    `Cannot delete org unit "${node.name}" (${nodeId}): it's the root of the org unit tree.`,
                    400
                );
            }
            if (node.right - node.left !== 1) {
                throw new ServerError(
                    `Cannot delete org unit "${node.name}" (${nodeId}): it has org units below it. Move or delete them first.`,
                    409
                );
            }
            await assertNoUsersAssigned(
                client,
                [nodeId],
                `org unit "${node.name}" (${nodeId})`
            );
            const parent = (
                await orgQueryer.getImmediateParent(
                    nodeId,
                    ["id", "name"],
                    client
                )
            ).valueOr(null);
            await orgQueryer.deleteNodeWithinTx(client, nodeId);
            return { node, parent, deletedIds: [nodeId], grant };
        });
    }

    /**
     * Delete an org unit sub tree, as the user `userInfo`, in a tree transaction, like `deleteOrgUnit`:
     * the policy decides on the sub tree's top org unit (see `decideOrgUnitOperation`), then every row of the
     * sub tree is locked before the users check. Refused (409) when users are assigned to any org unit in
     * it. With an unconstrained grant, the sub tree may be the whole tree.
     */
    function deleteOrgUnitSubTree(
        req: Request,
        nodeId: string,
        userInfo: User
    ): Promise<DeletedOrgUnit> {
        return runTreeTransaction(async (client) => {
            await lockUserOrgUnit(client, userInfo);
            // Order matters: decide before locking the sub tree's rows, so a refused request (e.g. for the
            // root's sub tree) doesn't lock them; then lock them all before the users check.
            const node = await readNode(client, nodeId);
            await decideOrgUnitOperation(
                req,
                userInfo,
                DELETE_OPERATION,
                node,
                constrainedDeleteForbiddenMessage
            );
            const grant = await deleteGrantOf(req, userInfo);
            const ids = await orgQueryer.lockSubTreeWithinTx(client, nodeId);
            await assertNoUsersAssigned(
                client,
                ids,
                `the sub tree of org unit "${node.name}" (${nodeId})`
            );
            const parent = (
                await orgQueryer.getImmediateParent(
                    nodeId,
                    ["id", "name"],
                    client
                )
            ).valueOr(null);
            await orgQueryer.deleteSubTreeWithinTx(client, nodeId, true);
            return { node, parent, deletedIds: ids, grant };
        });
    }

    /**
     * Before a tree transaction, for the create, update, move and delete routes:
     * - refuse (403) a user with no permission for each of `operationUris` that could apply to any org
     *   unit, without taking any lock: decide with the org unit unknown. This is an optimisation only: the
     *   final decisions are made in the transaction (see `decideOrgUnitOperation`);
     * - load the user's profile, roles and permissions, as the decision endpoint loads them. They don't
     *   depend on the tree; the user's org unit details are read again in the transaction.
     */
    async function loadRequester(
        req: Request,
        operationUris: string[]
    ): Promise<User> {
        for (const operationUri of operationUris) {
            const decision = await authDecisionClient.getAuthDecision(
                {
                    operationUri,
                    unknowns: ["input.authObject.orgUnit"]
                },
                req.get("X-Magda-Session")
            );
            if (
                decision?.hasResidualRules === false &&
                !isTrueEquivalent(decision?.result)
            ) {
                throw new ServerError(
                    `you are not permitted to perform \`${operationUri}\`.`,
                    403
                );
            }
        }
        try {
            return await database.getCurrentUserInfo(req, jwtSecret);
        } catch (e) {
            return await database.getDefaultAnonymousUserInfo();
        }
    }

    /**
     * @apiGroup Auth OrgUnits
     * @api {get} /v0/auth/orgunits/:higherNodeId/topDownPathTo/:lowerNodeId Get get top down path between 2 nodes
     * @apiDescription Get all nodes on the top to down path between the `higherNode` to the `lowerNode`.
     * Sort from higher level nodes to lower level node.
     * Result will include `higherNode` and the `lowerNode`.
     * If `higherNode` and the `lowerNode` is the same node, an array contains the single node will be responded.
     * If a path doesn't exist, `[]` (empty array) will be responded.
     * If you pass a lower node to the `higherNodeId` and a higher node to `lowerNodeId`, `[]` (empty array) will be responded.
     * Nodes on the path that you can't read (`authObject/orgUnit/read`) are left out.
     * e.g. with an org unit ownership constraint, a path from the root includes only your org unit and the nodes below it.
     *
     * @apiParam (Path) {string} higherNodeId id of the higher node: the start of the path
     * @apiParam (Path) {string} lowerNodeId id of the lower node: the end of the path
     *
     * @apiSuccessExample {json} 200
     *    [{
     *      id: "e5f0ed5f-aa97-4e49-89a6-3f044aecc3f7"
     *      name: "other-team"
     *      description: "The other teams"
     *    }]
     *
     * @apiErrorExample {json} 401/500
     *    Not authorized
     */
    router.get(
        "/:higherNodeId/topDownPathTo/:lowerNodeId",
        withAuthDecision(authDecisionClient, {
            operationUri: "authObject/orgUnit/read"
        }),
        async (req, res) => {
            try {
                const higherNodeId = req?.params?.higherNodeId;
                const lowerNodeId = req?.params?.lowerNodeId;
                if (!higherNodeId) {
                    throw new ServerError("higherNodeId cannot be empty.", 400);
                }
                if (!lowerNodeId) {
                    throw new ServerError("lowerNodeId cannot be empty.", 400);
                }
                if (!isUuid(higherNodeId) || !isUuid(lowerNodeId)) {
                    throw new ServerError(
                        "higherNodeId and lowerNodeId must be valid UUIDs.",
                        400
                    );
                }
                const nodes = await orgQueryer.getTopDownPathBetween(
                    higherNodeId,
                    lowerNodeId,
                    res.locals.authDecision
                );
                res.status(200).json(nodes);
            } catch (e) {
                handleServerError(req, res, e);
            }
        }
    );

    /**
     * @apiGroup Auth OrgUnits
     * @api {get} /v0/auth/orgunits/bylevel/:orgLevel List OrgUnits at certain org tree level
     * @apiDescription
     * List all OrgUnits at certain org tree level
     * Optionally provide a test Org Unit Id that will be used to
     * test the relationship with each of returned orgUnit item.
     * Possible Value: 'ancestor', 'descendant', 'equal', 'unrelated'
     *
     * @apiParam (Path) {string} orgLevel The level number (starts from 1) where org Units of the tree are taken horizontally.
     * @apiParam (Query) {string} relationshipOrgUnitId Optional; The org unit id that is used to test the relationship with each of returned orgUnit item.
     *
     * @apiSuccessExample {string} 200
     *     [{
     *       "id": "e5f0ed5f-aa97-4e49-89a6-3f044aecc3f7",
     *       "name": "node 1",
     *       "description": "xxxxxxxx",
     *       "relationship": "unrelated"
     *     },{
     *       "id": "e5f0ed5f-bb00-4e49-89a6-3f044aecc3f7",
     *       "name": "node 2",
     *       "description": "xxxxxxxx",
     *       "relationship": "ancestor"
     *     }]
     *
     * @apiErrorExample {json} 401/404/500
     *    {
     *      "isError": true,
     *      "errorCode": 401, //--- or 404, 500 depends on error type
     *      "errorMessage": "Not authorized"
     *    }
     */
    router.get(
        "/bylevel/:orgLevel",
        withAuthDecision(authDecisionClient, {
            operationUri: "authObject/orgUnit/read"
        }),
        async (req, res) => {
            try {
                const orgLevel = req.params.orgLevel;
                const relationshipOrgUnitId = req.query
                    .relationshipOrgUnitId as string;

                const levelNumber = parseInt(orgLevel);

                if (levelNumber < 1 || isNaN(levelNumber))
                    throw new Error(`Invalid level number: ${orgLevel}.`);

                const nodes = await orgQueryer.getAllNodesAtLevel(
                    levelNumber,
                    res.locals.authDecision
                );

                if (relationshipOrgUnitId && nodes.length) {
                    for (let i = 0; i < nodes.length; i++) {
                        const r = await orgQueryer.compareNodes(
                            nodes[i]["id"],
                            relationshipOrgUnitId
                        );
                        nodes[i]["relationship"] = r;
                    }
                }

                res.status(200).json(nodes);
            } catch (e) {
                respondWithError(
                    "GET /public/orgunits/bylevel/:orgLevel",
                    res,
                    e
                );
            }
        }
    );

    /**
     * @apiGroup Auth OrgUnits
     * @api {get} /v0/auth/orgunits Get orgunits by name
     * @apiDescription
     * Gets org units matching a name
     * Optionally provide a test Org Unit Id that will be used to
     * test the relationship with each of returned orgUnit item.
     * Possible Value: 'ancestor', 'descendant', 'equal', 'unrelated'
     *
     * @apiParam (query) {string} nodeName the name of the org unit to look up
     * @apiParam (query) {boolean} leafNodesOnly Whether only leaf nodes should be returned
     * @apiParam (Query) {string} relationshipOrgUnitId Optional; The org unit id that is used to test the relationship with each of returned orgUnit item.
     *
     * @apiSuccessExample {json} 200
     *    [{
     *      "id": "e5f0ed5f-aa97-4e49-89a6-3f044aecc3f7",
     *      "name": "other-team",
     *      "description": "The other teams",
     *      "relationship": "unrelated"
     *    }]
     *
     * @apiErrorExample {json} 401/500
     *    {
     *      "isError": true,
     *      "errorCode": 401, //--- or 500 depends on error type
     *      "errorMessage": "Not authorized"
     *    }
     */
    router.get(
        "/",
        withAuthDecision(authDecisionClient, {
            operationUri: "authObject/orgUnit/read"
        }),
        async (req, res) => {
            try {
                const nodeName: string = req.query.nodeName as string;
                const leafNodesOnly: string = req.query.leafNodesOnly as string;
                const relationshipOrgUnitId = req.query
                    .relationshipOrgUnitId as string;

                const nodes = await orgQueryer.getNodes(
                    {
                        name: nodeName,
                        leafNodesOnly: leafNodesOnly === "true"
                    },
                    null,
                    null,
                    res.locals.authDecision
                );

                if (relationshipOrgUnitId && nodes.length) {
                    for (let i = 0; i < nodes.length; i++) {
                        const r = await orgQueryer.compareNodes(
                            nodes[i]["id"],
                            relationshipOrgUnitId
                        );
                        nodes[i]["relationship"] = r;
                    }
                }

                res.status(200).json(nodes);
            } catch (e) {
                respondWithError("/public/orgunits", res, e);
            }
        }
    );

    /**
     * @apiGroup Auth OrgUnits
     * @api {get} /v0/auth/orgunits/root Get root organisational unit
     * @apiDescription Gets the root organisation unit (top of the tree).
     *
     * @apiSuccessExample {json} 200
     *    {
     *      id: "e5f0ed5f-aa97-4e49-89a6-3f044aecc3f7"
     *      name: "other-team"
     *      description: "The other teams"
     *    }
     *
     * @apiErrorExample {json} 401/404/500
     *    {
     *      "isError": true,
     *      "errorCode": 401, //--- or 404, 500 depends on error type
     *      "errorMessage": "Not authorized"
     *    }
     */
    router.get(
        "/root",
        withAuthDecision(authDecisionClient, {
            operationUri: "authObject/orgUnit/read"
        }),
        async (req, res) => {
            handleMaybePromise(
                res,
                orgQueryer.getRootNode(null, null, res.locals.authDecision),
                "GET /public/orgunits/root",
                "Cannot locate the root tree node."
            );
        }
    );

    /**
     * @apiGroup Auth OrgUnits
     * @api {post} /v0/auth/orgunits/root Create root organisation
     * @apiDescription Creates the root organisation unit (top of the tree), when the tree is empty.
     * Only `name` (required) and `description` are taken from the body: the id is always generated,
     * so the id of a deleted org unit is never reused.
     * When another change to the org unit tree holds it for too long, the request fails with 503.
     *
     * @apiParamExample (Body) {json}:
     *     {
     *       name: "other-team"
     *       description: "The other teams"
     *     }
     *
     * @apiSuccessExample {string} 200
     *     {
     *       "nodeId": "e5f0ed5f-aa97-4e49-89a6-3f044aecc3f7"
     *     }
     *
     * @apiErrorExample {json} 400/403/500/503
     *    {
     *      "isError": true,
     *      "errorCode": 403, //--- or 400, 500, 503 depends on error type
     *      "errorMessage": "Not authorized"
     *    }
     */
    router.post(
        "/root",
        requirePermission(authDecisionClient, "authObject/orgUnit/create"),
        async (req, res) => {
            try {
                if (!req?.body?.name || typeof req.body.name !== "string") {
                    throw new ServerError(
                        "Failed to create the root node: name cannot be empty!",
                        400
                    );
                }
                const newNodeData: NodeRecord = {
                    name: req.body.name
                };
                if (typeof req?.body?.description === "string") {
                    newNodeData.description = req.body.description;
                }
                const nodeId = await runTreeTransaction((client) =>
                    orgQueryer.createRootNodeWithinTx(client, newNodeData)
                );
                res.status(200).json({ nodeId: nodeId });
            } catch (e) {
                respondWithError("POST /public/orgunits/root", res, e);
            }
        }
    );

    /**
     * @apiGroup Auth OrgUnits
     * @api {get} /v0/auth/orgunits/:nodeId Get details for a node
     * @apiDescription Gets the details of the node with this id.
     *
     * @apiParam {string} nodeId id of the node to query
     *
     * @apiSuccessExample {json} 200
     *    {
     *      id: "e5f0ed5f-aa97-4e49-89a6-3f044aecc3f7"
     *      name: "other-team"
     *      description: "The other teams"
     *    }
     *
     * @apiErrorExample {json} 401/404/500
     *    {
     *      "isError": true,
     *      "errorCode": 401, //--- or 404, 500 depends on error type
     *      "errorMessage": "Not authorized"
     *    }
     */
    router.get(
        "/:nodeId",
        withAuthDecision(authDecisionClient, {
            operationUri: "authObject/orgUnit/read"
        }),
        async (req, res) => {
            const nodeId = req.params.nodeId;
            handleMaybePromise(
                res,
                orgQueryer.getNodeById(
                    nodeId,
                    null,
                    null,
                    res.locals.authDecision
                ),
                "GET /public/orgunits/:nodeId",
                `Could not find org unit with id ${nodeId}`
            );
        }
    );

    /**
     * @apiGroup Auth OrgUnits
     * @api {put} /v0/auth/orgunits/:nodeId Update details for a node
     * @apiDescription Update the node with the specified id with supplied node data.
     * Requires `authObject/orgUnit/update` on the node. With an org unit ownership constraint,
     * the node must be the user's org unit or below it.
     * Only `name` and `description` are taken from the body (400 when neither is supplied).
     * When another change to the org unit tree holds it for too long, the request fails with 503.
     *
     * @apiParam (Path) {string} nodeId id of the node to query
     * @apiParamExample (Body) {json}:
     *     {
     *       name: "other-team"
     *       description: "The other teams"
     *     }
     *
     * @apiSuccessExample {string} 200
     *     {
     *       "id": "e5f0ed5f-aa97-4e49-89a6-3f044aecc3f7",
     *       "name": "other-team",
     *       description: "The other teams"
     *     }
     *
     * @apiErrorExample {json} 400/403/404/500/503
     *    {
     *      "isError": true,
     *      "errorCode": 403, //--- or 400, 404, 500, 503 depends on error type
     *      "errorMessage": "Not authorized"
     *    }
     */
    router.put("/:nodeId", async (req, res) => {
        try {
            const nodeId = req?.params?.nodeId;
            assertOrgUnitId(nodeId);
            // only `name` and `description` can be updated: never `id`, `left` or `right`
            const newNodeData = {} as any;
            if (req?.body?.name) {
                newNodeData.name = req.body.name;
            }
            if (req?.body?.description) {
                newNodeData.description = req.body.description;
            }
            if (!Object.keys(newNodeData).length) {
                throw new ServerError(
                    "Failed to update the org unit: supply a name or a description.",
                    400
                );
            }

            const userInfo = await loadRequester(req, [UPDATE_OPERATION]);
            const existingNode = await updateOrgUnit(
                req,
                nodeId,
                newNodeData,
                userInfo
            );

            res.json({ ...existingNode, ...newNodeData });
        } catch (e) {
            respondWithError("PUT /public/orgunits/:nodeId", res, e);
        }
    });

    /**
     * @apiGroup Auth OrgUnits
     * @api {post} /v0/auth/orgunits/:parentNodeId/insert Create a new node under the parent node
     * @apiDescription Create a new node under the specified parent node.
     * Requires `authObject/orgUnit/create` on the parent node. With an org unit ownership constraint,
     * the parent must be the user's org unit or below it.
     * When another change to the org unit tree holds it for too long, the request fails with 503.
     *
     * @apiParam (Path) {string} parentNodeId id of the parent node
     * @apiParamExample (Body) {json}:
     *     {
     *       name: "other-team"
     *       description: "The other teams"
     *     }
     *
     * @apiSuccessExample {string} 200
     *     {
     *       "id": "e5f0ed5f-aa97-4e49-89a6-3f044aecc3f7",
     *       "name": "other-team",
     *       description: "The other teams"
     *     }
     *
     * @apiErrorExample {json} 400/403/404/500/503
     *    {
     *      "isError": true,
     *      "errorCode": 403, //--- or 400, 404, 500, 503 depends on error type
     *      "errorMessage": "Not authorized"
     *    }
     */
    router.post("/:parentNodeId/insert", async (req, res) => {
        try {
            const parentNodeId = req.params.parentNodeId;
            assertOrgUnitId(parentNodeId);

            const newNodeData = {} as any;
            if (req?.body?.name) {
                newNodeData.name = req.body.name;
            } else {
                throw new ServerError(
                    "Failed to insert a new node: name cannot be empty!",
                    400
                );
            }

            if (req?.body?.description) {
                newNodeData.description = req.body.description;
            }

            const userInfo = await loadRequester(req, [CREATE_OPERATION]);
            const newNode = await createOrgUnit(
                req,
                parentNodeId,
                newNodeData,
                userInfo
            );

            res.status(200).json(newNode);
        } catch (e) {
            respondWithError("POST orgunits/:parentNodeId/insert", res, e);
        }
    });

    /**
     * @apiGroup Auth OrgUnits
     * @api {get} /v0/auth/orgunits/:nodeId/children/immediate Get immediate children for a node
     * @apiDescription Gets all the children immediately below the requested node. If the node doesn't exist, returns an empty list.
     *
     * @apiParam {string} nodeId id of the node to query
     *
     * @apiSuccessExample {json} 200
     *     [{
     *      id: "e5f0ed5f-aa97-4e49-89a6-3f044aecc3f7"
     *      name: "other-team"
     *      description: "The other teams"
     *    }]
     *
     * @apiErrorExample {json} 401/500
     *    {
     *      "isError": true,
     *      "errorCode": 401, //--- or 500 depends on error type
     *      "errorMessage": "Not authorized"
     *    }
     */
    router.get(
        "/:nodeId/children/immediate",
        withAuthDecision(authDecisionClient, {
            operationUri: "authObject/orgUnit/read"
        }),
        async (req, res) => {
            try {
                const nodeId = req.params.nodeId;
                const nodes = await orgQueryer.getImmediateChildren(
                    nodeId,
                    null,
                    null,
                    res.locals.authDecision
                );
                res.status(200).json(nodes);
            } catch (e) {
                respondWithError(
                    "/public/orgunits/:nodeId/children/immediate",
                    res,
                    e
                );
            }
        }
    );

    /**
     * @apiGroup Auth OrgUnits
     * @api {get} /v0/auth/orgunits/:nodeId/children/all Get all children for a node
     * @apiDescription Gets all the children below the requested node recursively. If node doesn't exist, returns an empty list.
     *
     * @apiParam {string} nodeId id of the node to query
     *
     * @apiSuccessExample {json} 200
     *     [{
     *      id: "e5f0ed5f-aa97-4e49-89a6-3f044aecc3f7"
     *      name: "other-team"
     *      description: "The other teams"
     *    }]
     *
     * @apiErrorExample {json} 401/500
     *    {
     *      "isError": true,
     *      "errorCode": 401, //--- or 500 depends on error type
     *      "errorMessage": "Not authorized"
     *    }
     */
    router.get(
        "/:nodeId/children/all",
        withAuthDecision(authDecisionClient, {
            operationUri: "authObject/orgUnit/read"
        }),
        async (req, res) => {
            try {
                const nodeId = req.params.nodeId;
                const nodes = await orgQueryer.getAllChildren(
                    nodeId,
                    false,
                    null,
                    null,
                    res.locals.authDecision
                );
                res.status(200).json(nodes);
            } catch (e) {
                respondWithError(
                    "/public/orgunits/:nodeId/children/all",
                    res,
                    e
                );
            }
        }
    );

    /**
     * @apiGroup Auth OrgUnits
     * @api {delete} /v0/auth/orgunits/:nodeId/subtree Delete subtree
     * @apiDescription Deletes a node and all its children.
     * Requires an `authObject/orgUnit/delete` permission:
     * - With no constraint: any sub tree. Will delete the whole tree if nodeId is the root node.
     * - With an org unit ownership constraint: only a sub tree whose top org unit is strictly below your own
     *   org unit (not your own org unit); otherwise the request is refused with 403.
     * Refused with 409 when users are assigned to any org unit in the sub tree: assign them to other org units first.
     * When another change to the org unit tree holds it for too long, the request fails with 503.
     * Records and other resources of the deleted org units keep their ids; see `DELETE /v0/auth/orgunits/:nodeId`.
     *
     * @apiParam {string} nodeId id of the node to delete
     *
     * @apiSuccessExample {json} 200
     *     {
     *       "result": "SUCCESS"
     *     }
     *
     * @apiErrorExample {json} 400/403/404/409/500/503
     *    {
     *      "isError": true,
     *      "errorCode": 409, //--- or 400, 403, 404, 500, 503 depends on error type
     *      "errorMessage": "Cannot delete the sub tree of org unit ...: 2 user(s) are assigned to it. ..."
     *    }
     */
    router.delete("/:nodeId/subtree", async (req, res) => {
        try {
            const nodeId = req.params.nodeId;
            assertOrgUnitId(nodeId);
            const userInfo = await loadRequester(req, [DELETE_OPERATION]);
            const deleted = await deleteOrgUnitSubTree(req, nodeId, userInfo);
            logOrgUnitDeletion(req, deleted, true);
            res.status(200).json({
                result: "SUCCESS"
            });
        } catch (e) {
            respondWithError("/public/orgunits/:nodeId/subtree", res, e);
        }
    });

    /**
     * @apiGroup Auth OrgUnits
     * @api {delete} /v0/auth/orgunits/:nodeId Delete an org unit node
     * @apiDescription Delete an org unit node. You can't delete a root node with this API (400).
     * Only an org unit with no org units below it and no users assigned to it can be deleted: otherwise
     * the request is refused with 409. Move or delete the org units below it, and assign its users to
     * other org units, first.
     * Requires an `authObject/orgUnit/delete` permission:
     * - With no constraint: any such org unit.
     * - With an org unit ownership constraint: only one strictly below your own org unit (not your own
     *   org unit); otherwise the request is refused with 403.
     * When another change to the org unit tree holds it for too long, the request fails with 503.
     *
     * Records and other resources that belong to the deleted org unit aren't changed or deleted: they keep
     * its id. A permission with an org unit ownership constraint no longer reaches them (no one's org unit
     * is the deleted one or above it), and they aren't treated as having no org unit. Users with other
     * permissions (e.g. no constraint, or as their owner) can still reach them and assign them to another
     * org unit. Deleted org unit ids aren't reused.
     *
     * @apiParam (Path) {string} nodeId The id of the node to be deleted.
     *
     * @apiSuccessExample {string} 200
     *     true
     *
     * @apiErrorExample {json} 400/403/404/409/500/503
     *    {
     *      "isError": true,
     *      "errorCode": 409, //--- or 400, 403, 404, 500, 503 depends on error type
     *      "errorMessage": "Cannot delete org unit ...: users are assigned to it. ..."
     *    }
     */
    router.delete("/:nodeId", async (req, res) => {
        try {
            const nodeId = req.params.nodeId;
            assertOrgUnitId(nodeId);
            const userInfo = await loadRequester(req, [DELETE_OPERATION]);
            const deleted = await deleteOrgUnit(req, nodeId, userInfo);
            logOrgUnitDeletion(req, deleted, false);
            res.status(200).json(true);
        } catch (e) {
            respondWithError("DELETE /public/orgunits/:nodeId", res, e);
        }
    });

    /**
     * @apiGroup Auth OrgUnits
     * @api {put} /v0/auth/orgunits/:nodeId/move/:newParentId Move a sub tree to a new parennt
     * @apiDescription Move a sub tree to a new parennt.
     * Requires `authObject/orgUnit/update` on the sub tree's root node and `authObject/orgUnit/create` on the new parent.
     * With an org unit ownership constraint, both must be the user's org unit or below it, so the user's own org unit can't be moved.
     * Each of the two is decided on its own: with several grants, any grant can allow each one.
     * Moving a node under itself or one of its descendants is refused with 400.
     * When another change to the org unit tree holds it for too long, the request fails with 503.
     *
     * @apiParam (Path) {string} nodeId The id of the root node of the sub tree to be moved.
     * @apiParam (Path) {string} newParentId The new parent node id that the sub tree wil be attached to.
     *
     * @apiSuccessExample {string} 200
     *     true
     *
     * @apiErrorExample {json} 400/403/404/500/503
     *    {
     *      "isError": true,
     *      "errorCode": 403, //--- or 400, 404, 500, 503 depends on error type
     *      "errorMessage": "Not authorized"
     *    }
     */
    router.put("/:nodeId/move/:newParentId", async (req, res) => {
        try {
            const nodeId = req.params.nodeId;
            const newParentId = req.params.newParentId;
            assertOrgUnitId(nodeId);
            assertOrgUnitId(newParentId);
            // the moved node needs `update` and the new parent needs `create`.
            // Under the org unit ownership constraint, both must be inside the user's org unit.
            const userInfo = await loadRequester(req, [
                UPDATE_OPERATION,
                CREATE_OPERATION
            ]);
            await moveOrgUnit(req, nodeId, newParentId, userInfo);
            res.status(200).json(true);
        } catch (e) {
            respondWithError(
                "PUT /public/orgunits/:nodeId/move/:newParentId",
                res,
                e
            );
        }
    });

    return router;
}
