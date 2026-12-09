import express, { Request, Response } from "express";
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
import { requireObjectPermission } from "../recordAuthMiddlewares.js";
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
     * Identifies the user making a request: org unit deletion loads the user, makes its own policy
     * decisions, and logs the user's id.
     */
    jwtSecret: string;
    /**
     * OPA's base URL (ending with `/`): org unit deletion makes its policy decisions in process, with
     * OPA, while it holds the org unit tree lock (see `deleteOrgUnit`).
     */
    opaUrl: string;
    /**
     * How long (ms) a delete transaction waits for a lock, e.g. while another org unit change holds
     * the tree lock, before the request fails with 503. Default: 10000.
     */
    deleteLockTimeoutMs?: number;
}

const DELETE_OPERATION = "authObject/orgUnit/delete";

type DeleteGrant = "unconstrained" | "orgUnitConstrained";

export default function createOrgUnitApiRouter(options: ApiRouterOptions) {
    const database = options.database;
    const orgQueryer = database.getOrgQueryer();
    const authDecisionClient = options.authDecisionClient;
    const jwtSecret = options.jwtSecret;
    const opaUrl = options.opaUrl;
    const deleteLockTimeoutMs =
        Number.isInteger(options.deleteLockTimeoutMs) &&
        options.deleteLockTimeoutMs > 0
            ? options.deleteLockTimeoutMs
            : 10000;

    const router: express.Router = express.Router();

    /**
     * Respond 404 when the org unit that a permission check needs can't be found.
     */
    const orgUnitNotFound = (nodeIdParam: string) => (
        req: Request,
        res: Response
    ) =>
        respondWithError(
            `orgunits: permission check on \`${nodeIdParam}\``,
            res,
            new ServerError(
                `Cannot locate org unit record: ${req.params[nodeIdParam]}`,
                404
            )
        );

    /**
     * Check `operationUri` against the org unit named by the route param `nodeIdParam`.
     * The org unit record is passed to the policy, so permissions with an org unit
     * ownership constraint are checked against the user's org unit.
     */
    const requireOrgUnitPermission = (
        operationUri: string,
        nodeIdParam: string
    ) =>
        requireObjectPermission(
            authDecisionClient,
            database,
            operationUri,
            (req: Request) => req.params[nodeIdParam],
            "orgUnit",
            orgUnitNotFound(nodeIdParam)
        );

    const constrainedDeleteForbiddenMessage =
        "you are not permitted to perform `authObject/orgUnit/delete` on this org unit: with an org unit ownership constraint, you can delete only org units below your own org unit.";

    type DeletedOrgUnit = {
        node: Record<string, any>;
        parent: Record<string, any> | null;
        /** ids of all deleted org units (a sub tree deletion deletes more than one) */
        deletedIds: string[];
        /** the grant that allowed the deletion */
        grant: DeleteGrant;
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
     * Run a delete in a transaction that holds the tree lock (see `NestedSetModelQueryer.runInTreeTransaction`).
     * Everything in `fn` must use `client` only: while the tree lock is held, other tree changes wait for it
     * holding pool connections, so taking another pool connection (directly, or through a policy decision,
     * which loads the user from the database) could wait for them forever.
     * A lock wait longer than `deleteLockTimeoutMs` fails the request with 503.
     */
    async function runDeleteTransaction<T>(
        fn: (client: pg.PoolClient) => Promise<T>
    ): Promise<T> {
        try {
            return await orgQueryer.runInTreeTransaction(fn, {
                lockTimeoutMs: deleteLockTimeoutMs
            });
        } catch (e) {
            if ((e as any)?.code === "55P03") {
                throw new ServerError(
                    "Cannot delete the org unit now: another change to the org unit tree is in progress. Try again later.",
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
     * In a delete transaction, before any org unit row is locked: lock the user's own record
     * (`FOR SHARE`) and read their org unit, so it can't change until the deletion commits, then read
     * their org unit details (bounds, managed and ancestor org units) from the locked tree into
     * `userInfo`. The record is locked before any org unit row: a concurrent update of the user's org
     * unit locks the user's record and then the org unit's row, so the same order can't deadlock.
     */
    async function lockUserOrgUnit(client: pg.PoolClient, userInfo: User) {
        if (isUuid(userInfo?.id)) {
            const result = await client.query(
                `SELECT "orgUnitId" FROM "users" WHERE "id" = $1 FOR SHARE`,
                [userInfo.id]
            );
            userInfo.orgUnitId = result?.rows?.[0]?.orgUnitId ?? null;
        }
        Object.assign(
            userInfo,
            await database.getUserOrgUnitDetails(userInfo.orgUnitId, client)
        );
    }

    /**
     * Which grant allows `userInfo` to delete the locked org unit `node` (for a sub tree, its top org
     * unit), or refuse (403). Full policy decisions, made in process with OPA (`evaluateFullDecision`),
     * which needs no database connection: a decision through the decision endpoint would need a second
     * pool connection to load the user, and requests waiting for the delete transaction's locks can hold
     * all of them.
     * - Without the org unit, only an unconstrained grant can allow it.
     * - With the org unit, the stock policy allows an org unit constrained grant on an org unit strictly
     *   below the user's own org unit. For a sub tree, every org unit in it then is too.
     */
    async function decideDeleteGrant(
        req: Request,
        userInfo: User,
        node: Record<string, any>
    ): Promise<DeleteGrant> {
        const decisionInput: Record<string, any> = {
            operationUri: DELETE_OPERATION,
            resourceUri: resourceUriOfOperation(DELETE_OPERATION)
        };
        setDecisionUser(decisionInput, userInfo, req, jwtSecret);
        if (await evaluateFullDecision(opaUrl, decisionInput)) {
            return "unconstrained";
        }
        if (
            await evaluateFullDecision(opaUrl, {
                ...decisionInput,
                authObject: { orgUnit: node }
            })
        ) {
            return "orgUnitConstrained";
        }
        throw new ServerError(constrainedDeleteForbiddenMessage, 403);
    }

    /**
     * Read the org unit to delete, without locking its row, in a delete transaction that holds the tree
     * lock: the org unit can't move or be deleted meanwhile, so the policy can decide on it before any
     * org unit row is locked.
     */
    async function readNodeToDelete(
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
     * Delete one org unit, as the user `userInfo` (from `Database.getCurrentUserInfo`, loaded before the
     * transaction). The policy must allow it, and whatever the grant, it must be a leaf (no org units
     * below it) with no users assigned, and not the root.
     *
     * Everything is decided in the delete transaction, with `client` only, after the locks:
     * - the tree lock stops concurrent hierarchy changes (moves, new child org units, other deletions);
     * - the user's own record and org unit (see `lockUserOrgUnit`);
     * - then the policy decides (see `decideDeleteGrant`), on the org unit read under the tree lock;
     * - then the org unit's row lock stops users being assigned to it: an assignment waits, then fails, as
     *   the org unit is gone.
     */
    function deleteOrgUnit(
        req: Request,
        nodeId: string,
        userInfo: User
    ): Promise<DeletedOrgUnit> {
        return runDeleteTransaction(async (client) => {
            await lockUserOrgUnit(client, userInfo);
            // Order matters: decide before locking the org unit's row, so a refused request locks no org
            // unit row; then lock it before the users check, so no user can be assigned to it meanwhile.
            const grant = await decideDeleteGrant(
                req,
                userInfo,
                await readNodeToDelete(client, nodeId)
            );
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
     * Delete an org unit sub tree, as the user `userInfo`, in a delete transaction, like `deleteOrgUnit`:
     * the policy decides on the sub tree's top org unit (see `decideDeleteGrant`), then every row of the
     * sub tree is locked before the users check. Refused (409) when users are assigned to any org unit in
     * it. With an unconstrained grant, the sub tree may be the whole tree.
     */
    function deleteOrgUnitSubTree(
        req: Request,
        nodeId: string,
        userInfo: User
    ): Promise<DeletedOrgUnit> {
        return runDeleteTransaction(async (client) => {
            await lockUserOrgUnit(client, userInfo);
            // Order matters: decide before locking the sub tree's rows, so a refused request (e.g. for the
            // root's sub tree) doesn't lock them; then lock them all before the users check.
            const node = await readNodeToDelete(client, nodeId);
            const grant = await decideDeleteGrant(req, userInfo, node);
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
     * Before a delete transaction, for both delete routes:
     * - refuse (403) a user with no delete permission that could apply to any org unit, without taking
     *   any lock: decide with the org unit unknown;
     * - load the user's profile, roles and permissions, as the decision endpoint loads them. They don't
     *   depend on the tree; the user's org unit details are read again in the transaction.
     */
    async function loadDeletingUser(req: Request): Promise<User> {
        const decision = await authDecisionClient.getAuthDecision(
            {
                operationUri: DELETE_OPERATION,
                unknowns: ["input.authObject.orgUnit"]
            },
            req.get("X-Magda-Session")
        );
        if (
            decision?.hasResidualRules === false &&
            !isTrueEquivalent(decision?.result)
        ) {
            throw new ServerError(
                "you are not permitted to perform `authObject/orgUnit/delete`.",
                403
            );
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
     * @apiErrorExample {json} 401/500
     *    {
     *      "isError": true,
     *      "errorCode": 401, //--- or 500 depends on error type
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
                const nodeId = await orgQueryer.createRootNode(newNodeData);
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
     * @apiErrorExample {json} 401/404/500
     *    {
     *      "isError": true,
     *      "errorCode": 401, //--- or 404, 500 depends on error type
     *      "errorMessage": "Not authorized"
     *    }
     */
    router.put(
        "/:nodeId",
        requireOrgUnitPermission("authObject/orgUnit/update", "nodeId"),
        async (req, res) => {
            try {
                const nodeId = req?.params?.nodeId;
                const newNodeData = {} as any;
                if (req?.body?.name) {
                    newNodeData.name = req.body.name;
                }
                if (req?.body?.description) {
                    newNodeData.description = req.body.description;
                }

                const existingNode = (
                    await orgQueryer.getNodeById(nodeId)
                ).valueOr(null);

                if (!existingNode) {
                    throw new ServerError(
                        "Cannot locate org unit record: " + nodeId
                    );
                }

                await orgQueryer.updateNode(nodeId, newNodeData);

                res.json({ ...existingNode, ...newNodeData });
            } catch (e) {
                respondWithError("PUT /public/orgunits/:nodeId", res, e);
            }
        }
    );

    /**
     * @apiGroup Auth OrgUnits
     * @api {post} /v0/auth/orgunits/:parentNodeId/insert Create a new node under the parent node
     * @apiDescription Create a new node under the specified parent node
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
     * @apiErrorExample {json} 401/404/500
     *    {
     *      "isError": true,
     *      "errorCode": 401, //--- or 404, 500 depends on error type
     *      "errorMessage": "Not authorized"
     *    }
     */
    router.post(
        "/:parentNodeId/insert",
        requireObjectPermission(
            authDecisionClient,
            database,
            "authObject/orgUnit/create",
            (req: Request, res: Response) => req.params.parentNodeId,
            "orgUnit"
        ),
        async (req, res) => {
            try {
                const parentNodeId = req.params.parentNodeId;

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

                const parentNode = (
                    await orgQueryer.getNodeById(parentNodeId)
                ).valueOr(null);

                if (!parentNode) {
                    throw new ServerError(
                        "Cannot locate parent org unit record: " + parentNodeId
                    );
                }

                const newNodeId = await orgQueryer.insertNode(
                    parentNodeId,
                    newNodeData
                );

                const newNode = (
                    await orgQueryer.getNodeById(newNodeId)
                ).valueOrThrow(
                    new ServerError(
                        "Cannot locate the newly created node: " + newNodeId,
                        500
                    )
                );

                res.status(200).json(newNode);
            } catch (e) {
                respondWithError("POST orgunits/:parentNodeId/insert", res, e);
            }
        }
    );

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
            if (!isUuid(nodeId)) {
                throw new ServerError(
                    `Invalid org unit id: ${nodeId}. It must be a UUID.`,
                    400
                );
            }
            const userInfo = await loadDeletingUser(req);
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
            if (!isUuid(nodeId)) {
                throw new ServerError(
                    `Invalid org unit id: ${nodeId}. It must be a UUID.`,
                    400
                );
            }
            const userInfo = await loadDeletingUser(req);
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
     * Moving a node under itself or one of its descendants is refused with 400.
     *
     * @apiParam (Path) {string} nodeId The id of the root node of the sub tree to be moved.
     * @apiParam (Path) {string} newParentId The new parent node id that the sub tree wil be attached to.
     *
     * @apiSuccessExample {string} 200
     *     true
     *
     * @apiErrorExample {json} 401/404/500
     *    {
     *      "isError": true,
     *      "errorCode": 403, //--- or 404, 500 depends on error type
     *      "errorMessage": "Not authorized"
     *    }
     */
    router.put(
        "/:nodeId/move/:newParentId",
        // the moved node needs `update` and the new parent needs `create`.
        // Under the org unit ownership constraint, both must be inside the user's org unit.
        requireOrgUnitPermission("authObject/orgUnit/update", "nodeId"),
        requireOrgUnitPermission("authObject/orgUnit/create", "newParentId"),
        async (req, res) => {
            try {
                const nodeId = req.params.nodeId;
                const newParentId = req.params.newParentId;
                const relation = await orgQueryer.compareNodes(
                    nodeId,
                    newParentId
                );
                if (relation === "equal" || relation === "ancestor") {
                    throw new ServerError(
                        `Cannot move org unit ${nodeId} under itself or one of its descendants (${newParentId}).`,
                        400
                    );
                }
                await orgQueryer.moveSubTreeTo(nodeId, newParentId);
                res.status(200).json(true);
            } catch (e) {
                respondWithError(
                    "PUT /public/orgunits/:nodeId/move/:newParentId",
                    res,
                    e
                );
            }
        }
    );

    return router;
}
