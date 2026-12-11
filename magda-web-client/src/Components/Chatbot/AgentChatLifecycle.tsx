import React from "react";
import Button from "rsuite/Button";
import Loader from "rsuite/Loader";
import Message from "rsuite/Message";
import {
    MdErrorOutline,
    MdPauseCircleOutline,
    MdPowerSettingsNew,
    MdWarningAmber
} from "react-icons/md";
import type { AgentWorkspaceStatus } from "../../api-clients/AgentWorkspaceApis";
import type { WorkspaceAction } from "../Settings/useAgentWorkspace";

interface Props {
    status?: AgentWorkspaceStatus;
    loading: boolean;
    action?: WorkspaceAction;
    requestError?: string;
    onStart: () => void;
    onResume: () => void;
    onRefresh: () => void;
}

function presentation({ status, loading, action, requestError }: Props) {
    const state = status?.state;
    if (loading)
        return {
            heading: "Checking your workspace…",
            description: "Checking whether your workspace is available.",
            busy: true
        };
    if (requestError)
        return {
            heading: status
                ? "Unable to check your workspace"
                : "Unable to prepare your assistant",
            description:
                "The latest workspace status could not be confirmed. Check its status before trying again.",
            icon: MdErrorOutline,
            problem: true
        };
    if (state === "SUSPENDING")
        return {
            heading: "Pausing your assistant…",
            description:
                "Your workspace is being suspended. Its saved conversations and files will remain available to resume.",
            busy: true
        };
    if (state === "DELETING")
        return {
            heading: "Removing the workspace…",
            description:
                "The existing operation is removing the workspace and its files. Wait for it to finish; a new workspace will not be started automatically.",
            busy: true
        };
    if (state === "FAILED")
        return {
            heading: "Unable to prepare your assistant",
            description: "Check the workspace status before trying again.",
            icon: MdErrorOutline,
            problem: true
        };
    if (state === "DEGRADED")
        return {
            heading: "Your assistant is unavailable",
            description:
                "The workspace cannot be opened safely. Check its status before trying again.",
            icon: MdWarningAmber,
            problem: true
        };
    if (action === "resume" || state === "RESUMING")
        return {
            heading: "Resuming your conversation…",
            description: "Restoring your saved conversations and files.",
            busy: true
        };
    if (
        action === "start" ||
        state === "ALLOCATING" ||
        state === "BOOTSTRAPPING"
    )
        return {
            heading: "Preparing your assistant…",
            description: "Your private Agent Workspace is being prepared.",
            busy: true
        };
    if (state === "SUSPENDED")
        return {
            heading: "Your assistant is paused",
            description:
                "Resume your workspace to restore your saved conversations and files.",
            icon: MdPauseCircleOutline
        };
    if (state === "ABSENT")
        return {
            heading: "Your assistant is not running",
            description:
                "Start your private Agent Workspace to continue. It will not be started automatically while this drawer stays open.",
            icon: MdPowerSettingsNew
        };
    return {
        heading: "Unable to prepare your assistant",
        description:
            "Check the workspace status to see the available recovery options.",
        icon: MdErrorOutline,
        problem: true
    };
}

/** Presentation only: the owner/controller supplies every explicit action.
 * No effect, timer, request or opening-intent policy belongs in this component.
 */
export default function AgentChatLifecycle(props: Props) {
    const {
        status,
        loading,
        action,
        requestError,
        onStart,
        onResume,
        onRefresh
    } = props;
    const view = presentation(props);
    const Icon = view.icon;
    const detail = requestError || status?.message;
    return (
        <div className="magda-agent-chat-lifecycle">
            <div className="magda-agent-chat-status-area">
                <div
                    className="magda-agent-chat-status"
                    role="status"
                    aria-live="polite"
                    aria-atomic="true"
                >
                    <div
                        className={`magda-agent-chat-status-symbol${
                            view.problem
                                ? " magda-agent-chat-status-symbol--problem"
                                : ""
                        }`}
                        aria-hidden="true"
                    >
                        {view.busy ? (
                            <Loader size="lg" vertical />
                        ) : Icon ? (
                            <Icon />
                        ) : null}
                    </div>
                    <h2>{view.heading}</h2>
                    <p>{view.description}</p>
                </div>
                {!loading && !action ? (
                    <div className="magda-agent-chat-recovery">
                        {!requestError && status?.state === "ABSENT" ? (
                            <Button appearance="primary" onClick={onStart}>
                                Start Agent Workspace
                            </Button>
                        ) : null}
                        {!requestError && status?.state === "SUSPENDED" ? (
                            <Button appearance="primary" onClick={onResume}>
                                Resume conversation
                            </Button>
                        ) : null}
                        {requestError ||
                        !status ||
                        ["FAILED", "DEGRADED"].includes(status.state) ? (
                            <Button appearance="ghost" onClick={onRefresh}>
                                Check status / Retry
                            </Button>
                        ) : null}
                    </div>
                ) : null}
            </div>
            {detail &&
            detail !== view.heading &&
            detail !== view.description ? (
                <Message
                    showIcon
                    type={
                        requestError || status?.state === "FAILED"
                            ? "error"
                            : status?.state === "DEGRADED"
                            ? "warning"
                            : "info"
                    }
                    role={view.problem || requestError ? "alert" : "note"}
                >
                    {detail}
                </Message>
            ) : null}
            <Message
                type="info"
                showIcon
                className="magda-agent-chat-workspace-information"
                role="note"
            >
                <strong>About Magda Agent Workspace</strong>
                <p>
                    Chat to Magda is aware of the catalogue page you're viewing,
                    allowing it to provide more relevant answers. Continue your
                    conversations and access your files in Magda Agent
                    Workspace.
                </p>
                <p>
                    <strong>Automatic pause and resume:</strong> Your workspace
                    pauses after inactivity. Resume to continue your saved
                    conversations and work.
                </p>
                <p>
                    <strong>Temporary workspace:</strong> Signing out removes
                    your workspace, including its conversations and local files.
                    Export, download or publish important results to durable
                    storage before signing out.
                </p>
            </Message>
        </div>
    );
}
