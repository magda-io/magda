import { useCallback, useEffect, useRef, useState } from "react";
import {
    AgentWorkspaceStatus,
    getAgentWorkspaceStatus,
    isAgentWorkspacePollingState,
    startAgentWorkspaceStatusPolling
} from "../../api-clients/AgentWorkspaceApis";

export type WorkspaceAction = "start" | "resume" | "terminate" | "reset";
export function workspaceErrorMessage(error: unknown): string {
    return error instanceof Error
        ? error.message
        : "The Agent Workspace request failed. Please try again.";
}

/** Shared lifecycle controller. Mount only for an intentionally opened surface.
 * The manager remains authoritative for deduplication and per-user resources.
 * Request generations prevent late polling/actions from resurrecting a closed
 * surface, or a response started before a newer lifecycle operation.
 */
export default function useAgentWorkspace() {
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
    const invalidate = useCallback(() => ++requestSequence.current, []);
    const refresh = useCallback(async (showLoading = false) => {
        if (mutationPending.current || !mounted.current) return;
        const sequence = ++requestSequence.current;
        if (showLoading) setLoading(true);
        try {
            const nextStatus = await getAgentWorkspaceStatus();
            if (sequence === requestSequence.current) {
                setStatus(nextStatus);
                setRequestError(undefined);
            }
        } catch (error) {
            if (sequence === requestSequence.current) {
                setRequestError(workspaceErrorMessage(error));
                if (
                    [401, 403].includes(
                        (error as { status?: number })?.status || 0
                    )
                )
                    setStatus(undefined);
            }
        } finally {
            if (sequence === requestSequence.current) setLoading(false);
        }
    }, []);
    useEffect(() => {
        mounted.current = true;
        refresh(true);
        return () => {
            mounted.current = false;
            ++requestSequence.current;
        };
    }, [refresh]);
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

    const runAction = useCallback(
        async (
            nextAction: WorkspaceAction,
            operation: () => Promise<AgentWorkspaceStatus>
        ) => {
            if (mutationPending.current || !mounted.current) return false;
            mutationPending.current = true;
            const sequence = ++requestSequence.current;
            setAction(nextAction);
            setRequestError(undefined);
            try {
                const nextStatus = await operation();
                if (sequence !== requestSequence.current) return false;
                setStatus(nextStatus);
                return true;
            } catch (error) {
                if (sequence === requestSequence.current)
                    setRequestError(workspaceErrorMessage(error));
                return false;
            } finally {
                mutationPending.current = false;
                if (mounted.current) setAction(undefined);
            }
        },
        []
    );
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
