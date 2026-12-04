import {} from "mocha";
import { expect } from "chai";
import express from "express";
import request from "supertest";
import {
    requirePermission,
    requireUnconditionalAuthDecision
} from "../../authorization-api/authMiddleware.js";
import createMockAuthDecisionQueryClient from "../createMockAuthDecisionQueryClient.js";
import AuthDecision, {
    UnconditionalTrueDecision,
    UnconditionalFalseDecision
} from "../../opa/AuthDecision.js";

function buildApp(middleware: express.RequestHandler) {
    const app = express();
    app.get("/", middleware, (req, res) => {
        res.status(200).send("ok");
    });
    return app;
}

describe("authMiddleware", () => {
    describe("requirePermission", () => {
        it("calls the next handler on an unconditional true decision", async () => {
            const client = createMockAuthDecisionQueryClient(
                UnconditionalTrueDecision
            );
            const res = await request(
                buildApp(requirePermission(client, "object/test/read"))
            ).get("/");
            expect(res.status).to.equal(200);
            expect(res.text).to.equal("ok");
        });

        it("asks for an unconditional decision with the input given", async () => {
            let config: any;
            const client = createMockAuthDecisionQueryClient(async (c) => {
                config = c;
                return UnconditionalTrueDecision;
            });
            await request(
                buildApp(
                    requirePermission(client, "object/test/read", {
                        object: { test: { id: "1" } }
                    })
                )
            ).get("/");
            expect(config.operationUri).to.equal("object/test/read");
            expect(config.unknowns).to.deep.equal([]);
            expect(config.input).to.deep.equal({
                object: { test: { id: "1" } }
            });
        });

        it("answers 403 with the default message on a false decision", async () => {
            const client = createMockAuthDecisionQueryClient(
                UnconditionalFalseDecision
            );
            const res = await request(
                buildApp(requirePermission(client, "object/test/read"))
            ).get("/");
            expect(res.status).to.equal(403);
            expect(res.text).to.equal(
                "you are not permitted to perform `object/test/read` on required resources."
            );
        });

        it("answers 403 with `forbiddenMessage` when given", async () => {
            const client = createMockAuthDecisionQueryClient(
                UnconditionalFalseDecision
            );
            const res = await request(
                buildApp(
                    requirePermission(client, "object/test/read", undefined, {
                        forbiddenMessage: "custom message"
                    })
                )
            ).get("/");
            expect(res.status).to.equal(403);
            expect(res.text).to.equal("custom message");
        });
    });

    describe("requireUnconditionalAuthDecision", () => {
        it("refuses a decision with residual rules, with `forbiddenMessage` when given", async () => {
            const client = createMockAuthDecisionQueryClient(
                // a partial decision: the middleware only reads `hasResidualRules` and `result`
                ({ hasResidualRules: true } as unknown) as AuthDecision
            );
            const res = await request(
                buildApp(
                    requireUnconditionalAuthDecision(
                        client,
                        { operationUri: "object/test/read" },
                        true,
                        { forbiddenMessage: "custom message" }
                    )
                )
            ).get("/");
            expect(res.status).to.equal(403);
            expect(res.text).to.equal("custom message");
        });
    });
});
