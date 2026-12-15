import type { AgentWorkspaceState } from "../../api-clients/AgentWorkspaceApis";

/** A capability created by an eligible closed-to-open launcher interaction,
 * never by the lifecycle controller's render/effect/status loop. Settings does
 * not supply one and retains its ordinary explicit lifecycle controls.
 */
export interface WorkspaceOpeningPreparation {
    readonly pending: boolean;
    acceptStatus(state: AgentWorkspaceState): "start" | "resume" | undefined;
    invalidate(): void;
}

export function createWorkspaceOpeningPreparation(): WorkspaceOpeningPreparation {
    let phase: "initial" | "suspending" | "consumed" = "initial";
    return {
        get pending() {
            return phase !== "consumed";
        },
        acceptStatus(state) {
            if (phase === "consumed") return undefined;
            if (state === "SUSPENDING") {
                phase = "suspending";
                return undefined;
            }
            const initial = phase === "initial";
            // Consume BEFORE dispatch, including existing provisioning or unsafe
            // states. In particular SUSPENDING -> ABSENT must never recreate.
            phase = "consumed";
            if (state === "SUSPENDED") return "resume";
            if (initial && state === "ABSENT") return "start";
            return undefined;
        },
        invalidate() {
            phase = "consumed";
        }
    };
}
