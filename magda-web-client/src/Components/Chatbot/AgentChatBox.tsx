import React, { useEffect, useId, useRef, useState } from "react";
import { Link, Prompt, useHistory } from "react-router-dom";
import Button from "rsuite/Button";
import Drawer from "rsuite/Drawer";
import IconButton from "rsuite/IconButton";
import Tooltip from "rsuite/Tooltip";
import Whisper from "rsuite/Whisper";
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
import { SkillSyncStatusBanner } from "../Settings/AgentWorkspacePage";
import AgentChatLifecycle from "./AgentChatLifecycle";
import NoModelAccessNotice from "../Settings/NoModelAccessNotice";
import AgentWorkspaceRuntime, {
    AgentRuntimeHandle,
    validSessionId
} from "../Settings/AgentWorkspaceRuntime";
import { catalogueContext } from "./agentCatalogueContext";
import { isAgentChatbotRoute } from "./agentChatbotRoutes";
import { agentChatSessionKey } from "./agentChatSession";
import "./AgentChatBox.scss";

/** RSuite enforces document focus but does not wrap Tab at browser-chrome
 * boundaries. These guards wrap only the host dialog; the native iframe retains
 * ownership of focus navigation inside its own document.
 */
function FocusBoundary({
    edge,
    disabled
}: {
    edge: "start" | "end";
    disabled: boolean;
}) {
    return (
        <span
            className="magda-agent-chat-focus-boundary"
            data-chat-focus-boundary={edge}
            tabIndex={disabled ? -1 : 0}
            onFocus={(event) => {
                const candidates = Array.from(
                    event.currentTarget.parentElement?.querySelectorAll<
                        HTMLElement
                    >(
                        'button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled), iframe, [tabindex]:not([tabindex="-1"])'
                    ) || []
                ).filter(
                    (element) =>
                        !element.hasAttribute("data-chat-focus-boundary") &&
                        element.tabIndex >= 0 &&
                        element.getClientRects().length > 0
                );
                const target =
                    edge === "start"
                        ? candidates[candidates.length - 1]
                        : candidates[0];
                target?.focus();
            }}
        />
    );
}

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
    const [expanded, setExpanded] = useState(false);
    const [confirmation, setConfirmation] = useState<
        "close" | "handoff" | "new"
    >();
    const [sessionId, setSessionId] = useState<string>();
    // undefined until the runtime reports the selected session's activity.
    const [busy, setBusy] = useState<boolean>();
    const handingOff = useRef(false);
    const [handle, setHandle] = useState<AgentRuntimeHandle>();
    const [pending, setPending] = useState(false);
    const storageKey = agentChatSessionKey(userId);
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
    const dialogLabelId = useId();
    // Ambient context is automatic. Submission reads committed history directly,
    // so even a follow-up before the next render cannot receive the prior page.
    // An inapplicable page returns null, never a retained record/distribution.
    const getContext = () => catalogueContext(history.location, baseUrl);
    useEffect(() => {
        if (!running) {
            setExpanded(false);
            setSessionId(undefined);
            setHandle(undefined);
            setBusy(undefined);
        }
    }, [running]);
    const forgetSession = () => {
        setSessionId(undefined);
        setRememberedSession(undefined);
        setBusy(false);
        try {
            sessionStorage.removeItem(storageKey);
        } catch (_) {
            /* optional storage */
        }
    };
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
        if (running && busy === true) setConfirmation(operation);
        else perform(operation);
    };
    const fullScreen = running && expanded;
    const fullScreenLabel = fullScreen ? "Exit full screen" : "Full screen";
    return (
        <>
            <Prompt
                when={running && busy === true}
                message={(next) =>
                    handingOff.current || isAgentChatbotRoute(next.pathname)
                        ? true
                        : "The agent may still be working. Leaving this page disconnects Chat to Magda but does not explicitly stop the task. Leave this conversation?"
                }
            />
            <Drawer
                open
                backdrop="static"
                aria-labelledby={dialogLabelId}
                size={fullScreen ? "full" : "sm"}
                className={`magda-agent-chat-drawer${
                    fullScreen ? " magda-agent-chat-drawer--expanded" : ""
                }`}
                onClose={() => request("close")}
            >
                <FocusBoundary edge="start" disabled={!!confirmation} />
                <Drawer.Header>
                    <span
                        id={dialogLabelId}
                        className="magda-agent-chat-dialog-label"
                    >
                        Chat to Magda
                    </span>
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
                        <Whisper
                            trigger={["hover", "focus"]}
                            placement="bottomEnd"
                            speaker={<Tooltip>{fullScreenLabel}</Tooltip>}
                        >
                            <IconButton
                                appearance="ghost"
                                disabled={!running}
                                aria-label={fullScreenLabel}
                                title={fullScreenLabel}
                                aria-pressed={fullScreen}
                                icon={
                                    fullScreen ? (
                                        <MdFullscreenExit aria-hidden="true" />
                                    ) : (
                                        <MdFullscreen aria-hidden="true" />
                                    )
                                }
                                onClick={() => setExpanded(!fullScreen)}
                            />
                        </Whisper>
                    </div>
                </Drawer.Header>
                <Drawer.Body>
                    <NoModelAccessNotice />
                    {running && requestError ? (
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
                            <AgentWorkspaceRuntime
                                mode="chat"
                                sessionId={rememberedSession}
                                getContext={getContext}
                                onPending={setPending}
                                // A missing or archived chat is not reopened
                                // again from this tab; New Chat starts afresh.
                                onUnavailable={forgetSession}
                                // Starting a new Workspace deletes its files and
                                // conversations, so it stays in Settings, behind
                                // its confirmation, never in this drawer.
                                notReadyHelp={
                                    <p>
                                        Retry, or if it keeps failing, open{" "}
                                        <Link
                                            to="/settings/agent-workspace"
                                            onClick={() => {
                                                invalidate();
                                                onClose();
                                            }}
                                        >
                                            Agent Workspace settings
                                        </Link>
                                        , where you can start a new Workspace
                                        (this deletes its files and
                                        conversations).
                                    </p>
                                }
                                onUnsupported={() => setBusy(false)}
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
                        <AgentChatLifecycle
                            status={status}
                            loading={loading}
                            action={action}
                            requestError={requestError}
                            onStart={() =>
                                runAction("start", startAgentWorkspace)
                            }
                            onResume={() =>
                                runAction("resume", resumeAgentWorkspace)
                            }
                            onRefresh={() => refresh(true)}
                        />
                    )}
                </Drawer.Body>
                <FocusBoundary edge="end" disabled={!!confirmation} />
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
