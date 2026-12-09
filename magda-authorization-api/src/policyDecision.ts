import express from "express";
import fetch from "node-fetch";
import { User } from "magda-typescript-common/src/authorization-api/model.js";
import { getUserSession } from "magda-typescript-common/src/session/GetUserSession.js";
import { isTrueEquivalent } from "magda-typescript-common/src/opa/AuthDecision.js";

/**
 * How policy decisions are made, shared by the decision endpoint (`createOpaRouter`) and by Authorization API
 * routes that decide in process (e.g. org unit deletion, which decides while it holds the org unit tree lock:
 * see `createOrgUnitApiRouter`).
 */

/**
 * The resource URI of an operation URI, as the decision endpoint derives it by default: the operation URI
 * without its last segment (e.g. `authObject/orgUnit` for `authObject/orgUnit/delete`).
 */
export function resourceUriOfOperation(operationUri: string): string {
    const opUriParts = operationUri.split("/");
    return opUriParts.length > 1
        ? opUriParts.slice(0, opUriParts.length - 1).join("/")
        : opUriParts[0];
}

/**
 * Set the current user on a decision's `input`, as every decision needs: the user's profile (`userInfo`,
 * e.g. from `Database.getCurrentUserInfo`) with the session claim of the request's JWT, and the time.
 */
export function setDecisionUser(
    input: Record<string, any>,
    userInfo: User,
    req: express.Request,
    jwtSecret: string
) {
    const sessionClaim = getUserSession(req, jwtSecret).valueOr({} as any);
    input.user = userInfo;
    input.user.session = sessionClaim.session;
    input.timestamp = Date.now();
}

/**
 * The decision endpoint's response for a full (unconditional) decision, from OPA's response to
 * `v1/data/entrypoint/allow`.
 */
export function toFullDecisionResponse(data: any) {
    if (!data || typeof data !== "object" || !data.hasOwnProperty("result")) {
        throw new Error(
            "Invalid response from policy query endpoint: " +
                JSON.stringify(data)
        );
    }
    return {
        hasResidualRules: false,
        result: data?.result,
        hasWarns: false,
        unknowns: [] as string[]
    };
}

/**
 * Make a full policy decision in process: ask OPA (`opaUrl`) about the entrypoint policy with `input`.
 * `input` must have `operationUri`, `resourceUri` and the current user (see `setDecisionUser`), as the
 * decision endpoint would set them. Unlike the endpoint, this needs no database connection.
 *
 * @returns whether the operation is allowed
 */
export async function evaluateFullDecision(
    opaUrl: string,
    input: Record<string, any>,
    timeoutMs: number = 10000
): Promise<boolean> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(`${opaUrl}v1/data/entrypoint/allow`, {
            method: "POST",
            body: JSON.stringify({ input }),
            headers: { "Content-Type": "application/json" },
            signal: controller.signal as any
        });
        if (!res.ok) {
            throw new Error(
                `Failed to get a policy decision from OPA: ${
                    res.status
                } ${await res.text()}`
            );
        }
        return isTrueEquivalent(
            toFullDecisionResponse(await res.json()).result
        );
    } finally {
        clearTimeout(timer);
    }
}
