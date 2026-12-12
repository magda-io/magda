import { useCallback, useEffect, useRef, useState } from "react";
import {
    AgentWorkspaceStatus,
    getAgentWorkspaceStatus,
    isAgentWorkspacePollingState,
    resumeAgentWorkspace,
    startAgentWorkspace,
    startAgentWorkspaceStatusPolling
} from "../../api-clients/AgentWorkspaceApis";
import type { WorkspaceOpeningPreparation } from "./agentWorkspaceOpeningPreparation";

export type WorkspaceAction = "start" | "resume" | "terminate" | "reset";
export function workspaceErrorMessage(error: unknown): string {
    return error instanceof Error
        ? error.message
        : "The Agent Workspace request failed. Please try again.";
}

/** Shared lifecycle controller. Mount only for an intentionally opened surface.
 * Settings supplies no opening capability, so all of its mutations stay explicit.
 * Only a fresh, accepted status response can consume the chatbot's one-shot
 * opening capability; polling/visibility and renders cannot create another one.
 * The manager remains authoritative for per-user resources and cross-tab races.
 */
export default function useAgentWorkspace(
    openingPreparation?: WorkspaceOpeningPreparation
) {
    const [status, setStatus] = useState<AgentWorkspaceStatus>();
    const [loading, setLoading] = useState(true);
    const [action, setAction] = useState<WorkspaceAction>();
    const [requestError, setRequestError] = useState<string>();
    const [pageVisible, setPageVisible] = useState(
        typeof document === "undefined" || document.visibilityState !== "hidden"
    );
    const requestSequence = useRef(0);
    const mounted = useRef(true);
    const mutationPending = useRef(false);
    const invalidate = useCallback(() => {
        openingPreparation?.invalidate();
        return ++requestSequence.current;
    }, [openingPreparation]);
    const runAction = useCallback(
        async (
            nextAction: WorkspaceAction,
            operation: () => Promise<AgentWorkspaceStatus>
        ) => {
            openingPreparation?.invalidate();
            if (mutationPending.current || !mounted.current) return false;
            mutationPending.current = true;
            const sequence = ++requestSequence.current;
            setAction(nextAction);
            setRequestError(undefined);
            try {
                const nextStatus = await operation();
                if (sequence !== requestSequence.current || !mounted.current)
                    return false;
                setStatus(nextStatus);
                return true;
            } catch (error) {
                if (sequence === requestSequence.current && mounted.current) {
                    setRequestError(workspaceErrorMessage(error));
                    // A chatbot POST may have succeeded despite a lost response.
                    // Require a fresh GET before offering another explicit action;
                    // do not blindly repeat that POST or renew its opening intent.
                    if (openingPreparation) setStatus(undefined);
                }
                return false;
            } finally {
                mutationPending.current = false;
                if (mounted.current) setAction(undefined);
            }
        },
        [openingPreparation]
    );
    const refresh = useCallback(
        async (showLoading = false) => {
            if (mutationPending.current || !mounted.current) return;
            const sequence = ++requestSequence.current;
            if (showLoading) setLoading(true);
            try {
                const nextStatus = await getAgentWorkspaceStatus();
                if (sequence === requestSequence.current && mounted.current) {
                    setStatus(nextStatus);
                    setRequestError(undefined);
                    setLoading(false);
                    const prepare = openingPreparation?.acceptStatus(
                        nextStatus.state
                    );
                    if (prepare) {
                        // acceptStatus consumes synchronously, before this async call.
                        // Its result cannot trigger another preparation, even if the
                        // POST returns ABSENT/SUSPENDED or a concurrent client won.
                        void runAction(
                            prepare,
                            prepare === "start"
                                ? startAgentWorkspace
                                : resumeAgentWorkspace
                        );
                    }
                }
            } catch (error) {
                if (sequence === requestSequence.current && mounted.current) {
                    openingPreparation?.invalidate();
                    setRequestError(workspaceErrorMessage(error));
                    if (
                        [401, 403].includes(
                            (error as { status?: number })?.status || 0
                        )
                    )
                        setStatus(undefined);
                }
            } finally {
                if (sequence === requestSequence.current && mounted.current)
                    setLoading(false);
            }
        },
        [openingPreparation, runAction]
    );
    useEffect(() => {
        mounted.current = true;
        refresh(true);
        return () => {
            mounted.current = false;
            ++requestSequence.current;
            // Strict Mode replays effect cleanup/setup in the same turn. Block
            // late writes immediately, but only invalidate the owner capability
            // if it is a genuine unmount, not that development-only replay.
            Promise.resolve().then(() => {
                if (!mounted.current) openingPreparation?.invalidate();
            });
        };
    }, [refresh, openingPreparation]);
    useEffect(() => {
        const handleVisibilityChange = () => {
            const visible = document.visibilityState !== "hidden";
            setPageVisible(visible);
            if (visible) refresh();
        };
        document.addEventListener("visibilitychange", handleVisibilityChange);
        return () =>
            document.removeEventListener(
                "visibilitychange",
                handleVisibilityChange
            );
    }, [refresh]);
    useEffect(() => {
        if (
            !pageVisible ||
            !isAgentWorkspacePollingState(status?.state) ||
            action
        )
            return;
        return startAgentWorkspaceStatusPolling(
            refresh,
            status?.state === "READY" && !status?.skillSync?.inProgress
                ? 10000
                : 2000
        );
    }, [
        action,
        pageVisible,
        refresh,
        status?.state,
        status?.skillSync?.inProgress
    ]);
    return {
        status,
        setStatus,
        loading,
        action,
        requestError,
        setRequestError,
        refresh,
        runAction,
        invalidate
    };
}
