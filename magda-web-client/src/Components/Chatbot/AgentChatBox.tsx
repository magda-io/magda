import React, { useEffect, useMemo, useRef, useState } from "react";
import { Prompt, useHistory, useLocation } from "react-router-dom";
import Button from "rsuite/Button";
import Drawer from "rsuite/Drawer";
import Loader from "rsuite/Loader";
import Message from "rsuite/Message";
import Modal from "rsuite/Modal";
import { MdFullscreen, MdFullscreenExit } from "react-icons/md";
import { config } from "../../config";
import {
    resumeAgentWorkspace,
    startAgentWorkspace
} from "../../api-clients/AgentWorkspaceApis";
import useAgentWorkspace from "../Settings/useAgentWorkspace";
import type { WorkspaceOpeningPreparation } from "../Settings/agentWorkspaceOpeningPreparation";
import {
    STATE_DETAILS,
    SkillSyncStatusBanner
} from "../Settings/AgentWorkspacePage";
import NoModelAccessNotice from "../Settings/NoModelAccessNotice";
import AgentWorkspaceRuntime, {
    AgentRuntimeHandle,
    validSessionId
} from "../Settings/AgentWorkspaceRuntime";
import { catalogueContext, isChatbotRoute } from "./agentCatalogueContext";
import "./AgentChatBox.scss";

interface Props {
    userId: string;
    onClose: () => void;
    openingPreparation: WorkspaceOpeningPreparation;
}
export default function AgentChatBox({
    userId,
    onClose,
    openingPreparation
}: Props) {
    const workspace = useAgentWorkspace(openingPreparation);
    const {
        status,
        loading,
        action,
        requestError,
        refresh,
        runAction,
        invalidate
    } = workspace;
    const history = useHistory();
    const location = useLocation();
    const [expanded, setExpanded] = useState(false);
    const [confirmation, setConfirmation] = useState<
        "close" | "handoff" | "new"
    >();
    const [sessionId, setSessionId] = useState<string>();
    const [busy, setBusy] = useState(true);
    const handingOff = useRef(false);
    const [handle, setHandle] = useState<AgentRuntimeHandle>();
    const [pending, setPending] = useState(false);
    const storageKey = `magda.agent-chat.session.${userId}`;
    // Keep durable selection across READY exits too; toolbar readiness is transient.
    const [rememberedSession, setRememberedSession] = useState(() => {
        try {
            const value = sessionStorage.getItem(storageKey);
            return validSessionId(value) ? value : undefined;
        } catch (_) {
            return undefined;
        }
    });
    const running = status?.state === "READY";
    const baseUrl = new URL(
        config.uiBaseUrl || "/",
        window.location.origin
    ).toString();
    const [contextClearedAt, setContextClearedAt] = useState<string>();
    const routeKey = `${location.pathname}${location.search}`;
    const context = useMemo(
        () =>
            contextClearedAt === routeKey
                ? null
                : catalogueContext(location, baseUrl),
        [location, baseUrl, contextClearedAt, routeKey]
    );
    useEffect(() => setContextClearedAt(undefined), [routeKey]);
    // Submission uses history.location, not a possibly delayed render/effect.
    const contextState = useRef({ contextClearedAt, baseUrl });
    contextState.current = { contextClearedAt, baseUrl };
    const getContext = () => {
        const current = history.location;
        return contextState.current.contextClearedAt ===
            `${current.pathname}${current.search}`
            ? null
            : catalogueContext(current, contextState.current.baseUrl);
    };
    useEffect(() => {
        if (!running) {
            setExpanded(false);
            setSessionId(undefined);
            setHandle(undefined);
            setBusy(true);
        }
    }, [running]);
    const perform = (operation: "close" | "handoff" | "new") => {
        setConfirmation(undefined);
        if (operation === "close") {
            invalidate();
            onClose();
        }
        if (operation === "handoff" && sessionId) {
            // The drawer disconnects before the destination iframe mounts.
            handingOff.current = true;
            invalidate();
            onClose();
            history.push(
                `/settings/agent-workspace?sessionId=${encodeURIComponent(
                    sessionId
                )}`
            );
        }
        if (operation === "new") handle?.newChat();
    };
    const request = (operation: "close" | "handoff" | "new") => {
        if (running && busy) setConfirmation(operation);
        else perform(operation);
    };
    const fullScreen = running && expanded;
    const fullScreenLabel = fullScreen ? "Exit full screen" : "Full screen";
    return (
        <>
            <Prompt
                when={running && busy}
                message={(next) =>
                    handingOff.current || isChatbotRoute(next.pathname)
                        ? true
                        : "The agent may still be working. Leaving this page disconnects Chat to Magda but does not explicitly stop the task. Leave this conversation?"
                }
            />
            <Drawer
                open
                backdrop="static"
                size={fullScreen ? "full" : "sm"}
                className={`magda-agent-chat-drawer${
                    fullScreen ? " magda-agent-chat-drawer--expanded" : ""
                }`}
                onClose={() => request("close")}
            >
                <Drawer.Header>
                    <Drawer.Title>Chat to Magda</Drawer.Title>
                    <div className="magda-agent-chat-toolbar">
                        <Button
                            appearance="ghost"
                            disabled={!sessionId || pending}
                            onClick={() => request("handoff")}
                        >
                            Open in Agent Workspace
                        </Button>
                        <Button
                            appearance="ghost"
                            disabled={!handle || pending}
                            onClick={() => request("new")}
                        >
                            + New Chat
                        </Button>
                        <Button
                            appearance="ghost"
                            disabled={!running}
                            aria-label={fullScreenLabel}
                            title={fullScreenLabel}
                            aria-pressed={fullScreen}
                            onClick={() => setExpanded(!fullScreen)}
                        >
                            {fullScreen ? (
                                <MdFullscreenExit />
                            ) : (
                                <MdFullscreen />
                            )}
                        </Button>
                    </div>
                </Drawer.Header>
                <Drawer.Body>
                    <NoModelAccessNotice />
                    {requestError ? (
                        <Message type="error" role="alert">
                            {requestError}
                        </Message>
                    ) : null}
                    {running ? (
                        <>
                            {(status?.skillSync &&
                                ["partial", "failed"].includes(
                                    status.skillSync.status
                                )) ||
                            status?.skillSync?.inProgress ? (
                                <SkillSyncStatusBanner
                                    skillSync={status.skillSync}
                                />
                            ) : null}
                            <div
                                className="magda-agent-chat-context"
                                role="status"
                            >
                                {context ? (
                                    <>
                                        <span>
                                            Page context shared with your
                                            configured model:{" "}
                                            {context.datasetId
                                                ? `dataset ${context.datasetId}`
                                                : context.organisationId
                                                ? `organisation ${context.organisationId}`
                                                : `search: ${
                                                      context.searchQuery ||
                                                      "all datasets"
                                                  }`}
                                            {context.distributionId
                                                ? ` / file ${context.distributionId}`
                                                : ""}
                                        </span>
                                        <Button
                                            appearance="link"
                                            size="xs"
                                            onClick={() =>
                                                setContextClearedAt(routeKey)
                                            }
                                        >
                                            Clear page context
                                        </Button>
                                    </>
                                ) : (
                                    <span>No live page context shared.</span>
                                )}
                            </div>
                            <AgentWorkspaceRuntime
                                mode="chat"
                                sessionId={rememberedSession}
                                context={context}
                                getContext={getContext}
                                onPending={setPending}
                                onUnavailable={() => {
                                    setSessionId(undefined);
                                    setBusy(false);
                                }}
                                onReady={(next) => setHandle(next)}
                                onSession={(id, active) => {
                                    setSessionId(id);
                                    setRememberedSession(id);
                                    setBusy(active);
                                    try {
                                        sessionStorage.setItem(storageKey, id);
                                    } catch (_) {
                                        /* private browsing */
                                    }
                                }}
                                onNavigate={(path) => history.push(path)}
                            />
                        </>
                    ) : (
                        <div
                            className="magda-agent-chat-lifecycle"
                            aria-live="polite"
                        >
                            {loading ||
                            action ||
                            [
                                "ALLOCATING",
                                "BOOTSTRAPPING",
                                "RESUMING",
                                "SUSPENDING",
                                "DELETING"
                            ].includes(status?.state || "") ? (
                                <Loader
                                    content={
                                        action === "resume" ||
                                        status?.state === "RESUMING"
                                            ? "Resuming your conversation…"
                                            : "Preparing your assistant…"
                                    }
                                />
                            ) : null}
                            <h3>
                                {!status
                                    ? "Agent Workspace"
                                    : status.state === "ABSENT"
                                    ? "Start your shared Agent Workspace"
                                    : STATE_DETAILS[
                                          status.state as keyof typeof STATE_DETAILS
                                      ]?.title}
                            </h3>
                            <p>
                                {status?.message ||
                                    (status?.state !== "ABSENT" &&
                                    status?.state !== "READY"
                                        ? STATE_DETAILS[
                                              status?.state as keyof typeof STATE_DETAILS
                                          ]?.description
                                        : "Prepare the shared workspace to continue this conversation.")}
                            </p>
                            <p>
                                Chat uses your one private Agent Workspace, its
                                sessions, files and configured server-side
                                model. Workspace resources and provider
                                inference charges may apply. Opening does not
                                send a prompt. Workspace files are temporary;
                                logout destroys the workspace.
                            </p>
                            {!action && status?.state === "ABSENT" ? (
                                <Button
                                    appearance="primary"
                                    loading={action === "start"}
                                    disabled={!!action}
                                    onClick={() =>
                                        runAction("start", startAgentWorkspace)
                                    }
                                >
                                    Start Agent Workspace
                                </Button>
                            ) : null}
                            {!action && status?.state === "SUSPENDED" ? (
                                <Button
                                    appearance="primary"
                                    loading={action === "resume"}
                                    disabled={!!action}
                                    onClick={() =>
                                        runAction(
                                            "resume",
                                            resumeAgentWorkspace
                                        )
                                    }
                                >
                                    Resume Agent Workspace
                                </Button>
                            ) : null}
                            {!loading &&
                            !action &&
                            (requestError ||
                                !status ||
                                ["FAILED", "DEGRADED"].includes(
                                    status.state
                                )) ? (
                                <Button onClick={() => refresh(true)}>
                                    Check status / Retry
                                </Button>
                            ) : null}
                        </div>
                    )}
                </Drawer.Body>
            </Drawer>
            <Modal
                open={!!confirmation}
                role="alertdialog"
                backdrop="static"
                onClose={() => setConfirmation(undefined)}
                size="sm"
            >
                <Modal.Header>
                    <Modal.Title>Leave an active conversation?</Modal.Title>
                </Modal.Header>
                <Modal.Body>
                    The agent may still be working. Disconnecting does not
                    explicitly stop the task; the workspace inactivity and
                    disconnect-grace policy still applies. Save important
                    results. Continuing in Agent Workspace reconnects to the
                    same session. Do not submit the same prompt twice.
                </Modal.Body>
                <Modal.Footer>
                    <Button
                        appearance="primary"
                        onClick={() => confirmation && perform(confirmation)}
                    >
                        {confirmation === "handoff"
                            ? "Continue in Agent Workspace"
                            : confirmation === "new"
                            ? "Start new chat"
                            : "Close chat"}
                    </Button>
                    <Button onClick={() => setConfirmation(undefined)}>
                        Continue viewing
                    </Button>
                </Modal.Footer>
            </Modal>
        </>
    );
}
