// Host plugin: consume the Chat to Magda page-context block in `agent/pre-step`.
// See page-context.js for the message rules.
import { createUserMessage } from "@deepseek-ai/dsh-llm";
import { latestSnapshot, preparePageContext } from "./page-context.js";

export function apply(ctx) {
    ctx.on(
        "agent/pre-step",
        async (payload, next) => {
            const decision = await next();
            if (decision.kind === "reject") return decision;
            return {
                ...decision,
                messages: preparePageContext(
                    decision.messages,
                    latestSnapshot(payload.agent?.session),
                    createUserMessage
                )
            };
        },
        { prepend: true }
    );
}
