import express, { Request, Response } from "express";
import type pg from "pg";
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

export interface ApiRouterOptions {
    database: Database;
    authDecisionClient: AuthDecisionQueryClient;
    /**
     * Identifies the user deleting an org unit: their user record is locked while an org unit
     * constrained delete is decided, and their id is logged with the deletion.
     */
    jwtSecret?: string;
}

const DELETE_OPERATION = "authObject/orgUnit/delete";

export default function createOrgUnitApiRouter(options: ApiRouterOptions) {
    const database = options.database;
    const orgQueryer = database.getOrgQueryer();
    const authDecisionClient = options.authDecisionClient;
    const jwtSecret = options.jwtSecret;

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

    /**
     * Deleting a sub tree needs an `authObject/orgUnit/delete` permission with no constraint:
     * it deletes the sub tree's org units whatever users belong to them.
     * The decision is made without an org unit record, so the policy's org unit constrained delete rule
     * (which needs the record) never allows it.
     */
    const requireUnconstrainedDeletePermission = requirePermission(
        authDecisionClient,
        DELETE_OPERATION,
        undefined,
        {
            forbiddenMessage:
                "you are not permitted to perform `authObject/orgUnit/delete`: deleting an org unit sub tree requires an `authObject/orgUnit/delete` permission with no constraint (an org unit ownership constraint is not enough)."
        }
    );

    const constrainedDeleteForbiddenMessage =
        "you are not permitted to perform `authObject/orgUnit/delete` on this org unit: with an org unit ownership constraint, you can delete only org units below your own org unit.";

    type DeletedOrgUnit = {
        node: Record<string, any>;
        parent: Record<string, any> | null;
    };

    /**
     * Log a deleted org unit: who deleted it, its id and name, its parent, and when.
     */
    function logOrgUnitDeletion(
        req: Request,
        deleted: DeletedOrgUnit,
        grant: "unconstrained" | "orgUnitConstrained"
    ) {
        const actorId = jwtSecret
            ? getUserId(req, jwtSecret).valueOr(null)
            : null;
        console.log(
            JSON.stringify({
                event: "orgUnitDeleted",
                time: new Date().toISOString(),
                actorId,
                grant,
                orgUnitId: deleted.node.id,
                orgUnitName: deleted.node.name,
                parentOrgUnitId: deleted.parent?.id ?? null,
                parentOrgUnitName: deleted.parent?.name ?? null
            })
        );
    }

    type DeleteOrgUnitHooks = {
        /** runs first in the transaction, after the tree lock and before the org unit's row lock */
        lockFirst?: (client: pg.PoolClient) => Promise<void>;
        /** runs after the locks, before the deletion; throw to refuse it */
        check?: (
            client: pg.PoolClient,
            node: Record<string, any>
        ) => Promise<void>;
    };

    /**
     * Delete one org unit in a transaction that holds the tree lock and the org unit's row lock.
     * `hooks.check` runs in the same transaction, after the locks and before the deletion: the tree,
     * the org unit and the users assigned to it can't change until the transaction ends.
     * Children of the org unit (if any) move up to its parent; deleting the root is refused.
     */
    function deleteOrgUnit(
        nodeId: string,
        hooks: DeleteOrgUnitHooks = {}
    ): Promise<DeletedOrgUnit> {
        return orgQueryer.runInTreeTransaction(async (client) => {
            if (hooks.lockFirst) {
                await hooks.lockFirst(client);
            }
            const node = await orgQueryer.lockNodeWithinTx(client, nodeId);
            if (hooks.check) {
                await hooks.check(client, node);
            }
            if (node.left === 1) {
                throw new ServerError(
                    `Cannot delete org unit "${node.name}" (${nodeId}): it's the root of the org unit tree.`,
                    400
                );
            }
            const parent = (
                await orgQueryer.getImmediateParent(
                    nodeId,
                    ["id", "name"],
                    client
                )
            ).valueOr(null);
            await orgQueryer.deleteNodeWithinTx(client, nodeId);
            return { node, parent };
        });
    }

    /**
     * Delete an org unit with an org unit constrained `authObject/orgUnit/delete` permission (#4017).
     * The org unit must be strictly below the user's own org unit (the policy decides), be a leaf and
     * have no users assigned. All of these are checked in the delete transaction, after the locks:
     * - the tree lock stops concurrent hierarchy changes (moves, new child org units, other deletions);
     * - the org unit's row lock stops users being assigned to it, because the users table's foreign key
     *   check locks the org unit's row too; an assignment waits and then fails, as the org unit is gone;
     * - the user's own record is locked first, so their org unit can't change before the deletion
     *   commits. The decision reads their org unit and permissions when it's made, as for any request.
     */
    function deleteOrgUnitUnderConstraint(
        req: Request,
        nodeId: string,
        jwtToken: string
    ): Promise<DeletedOrgUnit> {
        const actorId = jwtSecret
            ? getUserId(req, jwtSecret).valueOr(null)
            : null;
        return deleteOrgUnit(nodeId, {
            // before the org unit's row lock: a concurrent update of the user's org unit locks the
            // user's record and then the org unit's row, so the same order can't deadlock with it
            lockFirst: async (client) => {
                if (actorId) {
                    await client.query(
                        `SELECT 1 FROM "users" WHERE "id" = $1 FOR SHARE`,
                        [actorId]
                    );
                }
            },
            check: async (client, node) => {
                const decision = await authDecisionClient.getAuthDecision(
                    {
                        operationUri: DELETE_OPERATION,
                        unknowns: [],
                        input: { authObject: { orgUnit: node } }
                    },
                    jwtToken
                );
                if (
                    decision?.hasResidualRules !== false ||
                    !isTrueEquivalent(decision?.result)
                ) {
                    throw new ServerError(
                        constrainedDeleteForbiddenMessage,
                        403
                    );
                }

                if (node.right - node.left !== 1) {
                    throw new ServerError(
                        `Cannot delete org unit "${node.name}" (${nodeId}): it has org units below it. With an org unit ownership constraint, you can delete only org units with no org units below them.`,
                        409
                    );
                }

                const result = await client.query(
                    `SELECT EXISTS (SELECT 1 FROM "users" WHERE "orgUnitId" = $1) AS "hasUsers"`,
                    [nodeId]
                );
                if (result?.rows?.[0]?.hasUsers) {
                    throw new ServerError(
                        `Cannot delete org unit "${node.name}" (${nodeId}): users are assigned to it. With an org unit ownership constraint, you can delete only org units with no users. Assign the users to other org units first.`,
                        409
                    );
                }
            }
        });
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
     * @apiDescription Deletes a node and all its children. Will delete the root node if that is the one specified in nodeId.
     * Requires an `authObject/orgUnit/delete` permission with no constraint: users assigned to the deleted nodes are left with no org unit,
     * and records that belong to them aren't reassigned. An org unit ownership constraint isn't enough, even below your own org unit.
     *
     * @apiParam {string} nodeId id of the node to delete
     *
     * @apiSuccessExample {json} 200
     *     {
     *       "result": "SUCCESS"
     *     }
     *
     * @apiErrorExample {json} 401/500
     *    {
     *      "isError": true,
     *      "errorCode": 401, //--- or 500 depends on error type
     *      "errorMessage": "Not authorized"
     *    }
     */
    router.delete(
        "/:nodeId/subtree",
        requireUnconstrainedDeletePermission,
        async (req, res) => {
            try {
                const nodeId = req.params.nodeId;
                await orgQueryer.deleteSubTree(nodeId, true);
                res.status(200).json({
                    result: "SUCCESS"
                });
            } catch (e) {
                respondWithError("/public/orgunits/:nodeId/subtree", res, e);
            }
        }
    );

    /**
     * @apiGroup Auth OrgUnits
     * @api {delete} /v0/auth/orgunits/:nodeId Delete an org unit node
     * @apiDescription Delete an org unit node. You can't delete a root node with this API.
     * Requires an `authObject/orgUnit/delete` permission:
     * - With no constraint: any org unit but the root. Its children move up to its parent, and users
     *   assigned to it are left with no org unit.
     * - With an org unit ownership constraint: only an org unit strictly below your own org unit
     *   (not your own org unit), with no org units below it and no users assigned to it.
     *   Otherwise the request is refused: 403 for an org unit outside that scope, 409 for one with
     *   org units below it or users assigned to it.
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
     * @apiErrorExample {json} 400/403/404/409/500
     *    {
     *      "isError": true,
     *      "errorCode": 409, //--- or 400, 403, 404, 500 depends on error type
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
            const jwtToken = req.get("X-Magda-Session");
            // Which grant applies: decide with the org unit unknown.
            // - unconditional true: a permission with no constraint;
            // - unconditional false: no delete permission that could apply to any org unit;
            // - conditional: an org unit constrained permission, decided on the org unit below.
            const decision = await authDecisionClient.getAuthDecision(
                {
                    operationUri: DELETE_OPERATION,
                    unknowns: ["input.authObject.orgUnit"]
                },
                jwtToken
            );
            if (decision?.hasResidualRules === false) {
                if (!isTrueEquivalent(decision?.result)) {
                    throw new ServerError(
                        "you are not permitted to perform `authObject/orgUnit/delete`.",
                        403
                    );
                }
                const deleted = await deleteOrgUnit(nodeId);
                logOrgUnitDeletion(req, deleted, "unconstrained");
            } else {
                const deleted = await deleteOrgUnitUnderConstraint(
                    req,
                    nodeId,
                    jwtToken
                );
                logOrgUnitDeletion(req, deleted, "orgUnitConstrained");
            }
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
