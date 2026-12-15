import React, { useEffect, useRef, useState } from "react";
import Button from "rsuite/Button";
import Message from "rsuite/Message";
import { AGENT_WORKSPACE_RUNTIME_URL } from "../../api-clients/AgentWorkspaceApis";
import { config } from "../../config";
import {
    cataloguePath,
    CataloguePageContext
} from "../Chatbot/agentCatalogueContext";

/** How long to wait for the runtime's bridge before treating it as unsupported. */
const BRIDGE_TIMEOUT_MS = 30000;

const CHANNEL = "magda-agent-workspace";
const EVENT_FIELDS: Record<string, string[]> = {
    ready: ["mode"],
    session: ["requestId", "sessionId", "busy"],
    ack: ["requestId", "revision"],
    error: ["requestId", "code", "message"],
    "navigate-catalogue": ["path", "sessionId"],
    "request-context": ["requestId", "sessionId"]
};
function eventSchema(data: any): boolean {
    const fields =
        typeof data.type === "string" &&
        Object.prototype.hasOwnProperty.call(EVENT_FIELDS, data.type)
            ? EVENT_FIELDS[data.type]
            : undefined;
    return (
        Array.isArray(fields) &&
        Object.keys(data).every((key) =>
            ["channel", "version", "nonce", "type", ...fields].includes(key)
        ) &&
        (data.requestId === undefined || safeId(data.requestId))
    );
}
const safeId = (value: unknown): value is string =>
    typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
export const validSessionId = safeId;
function nonce() {
    const bytes = new Uint8Array(24);
    window.crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
        ""
    );
}
export interface AgentRuntimeHandle {
    newChat: () => void;
}
interface Props {
    mode?: "chat" | "workspace";
    sessionId?: string;
    /** Read the committed catalogue page when a prompt is submitted. */
    getContext?: () => CataloguePageContext | null;
    onSession?: (sessionId: string, busy: boolean) => void;
    onNavigate?: (path: string) => void;
    onReady?: (handle: AgentRuntimeHandle) => void;
    onPending?: (pending: boolean) => void;
    onUnavailable?: () => void;
    /** Extra guidance under "taking longer than usual to connect", beside Retry. */
    notReadyHelp?: React.ReactNode;
    /** The runtime never answered the bridge: it predates Chat to Magda. */
    onUnsupported?: () => void;
}

/** Stable iframe + narrow host bridge. Dimensions and router context never
 * participate in its URL or identity. No credentials cross this bridge.
 * A claimed Workspace keeps its runtime image until it is reset, so an older
 * runtime without the bridge is a normal state after an upgrade: the full
 * Workspace then works without it, and Chat to Magda explains the limitation.
 */
export default function AgentWorkspaceRuntime({
    mode = "workspace",
    sessionId,
    getContext,
    onSession,
    onNavigate,
    onReady,
    onPending,
    onUnavailable,
    notReadyHelp,
    onUnsupported
}: Props) {
    const iframe = useRef<HTMLIFrameElement>(null);
    const [identity] = useState(nonce);
    const [error, setError] = useState<string>();
    const [unsupported, setUnsupported] = useState(false);
    // The Workspace's connection was too slow to open the chat; the chat is
    // kept and Retry rebuilds the frame with a fresh connection.
    const [notReady, setNotReady] = useState(false);
    const [generation, setGeneration] = useState(0);
    const callbacks = useRef({
        getContext,
        onSession,
        onNavigate,
        onReady,
        onPending,
        onUnavailable,
        onUnsupported
    });
    callbacks.current = {
        getContext,
        onSession,
        onNavigate,
        onReady,
        onPending,
        onUnavailable,
        onUnsupported
    };
    const revision = useRef(0);
    const selected = useRef<string>();
    const connected = useRef(false);
    const initialSession = useRef(sessionId);
    const sequence = useRef(0);
    const pending = useRef<string>();
    // The chat frame's init request when it asked for a remembered Session.
    const restoring = useRef<string>();
    const sendRef = useRef<
        (type: string, data?: Record<string, unknown>) => void
    >(() => undefined);
    const [src] = useState(() => {
        const url = new URL(AGENT_WORKSPACE_RUNTIME_URL, window.location.href);
        url.searchParams.set("view", mode);
        url.searchParams.set("bridge", identity);
        return url.toString();
    });
    useEffect(() => {
        const origin = new URL(src).origin;
        // Same-origin runtime proxy is a requirement, not a wildcard trust rule.
        if (origin !== window.location.origin) {
            setError("Agent Workspace requires a same-origin runtime proxy.");
            return;
        }
        let disposed = false;
        const send = (type: string, data: Record<string, unknown> = {}) => {
            iframe.current?.contentWindow?.postMessage(
                {
                    channel: CHANNEL,
                    version: 1,
                    nonce: identity,
                    type,
                    ...data
                },
                origin
            );
        };
        sendRef.current = send;
        const requestId = () => `host-${++sequence.current}`;
        const newChat = () => {
            if (pending.current) return;
            pending.current = requestId();
            callbacks.current.onPending?.(true);
            send("new-session", { requestId: pending.current });
        };
        const finishPending = (id: unknown) => {
            if (pending.current && id === pending.current) {
                pending.current = undefined;
                callbacks.current.onPending?.(false);
            }
        };
        const sendContext = (id: string) =>
            send("context", {
                requestId: id,
                revision: ++revision.current,
                context: callbacks.current.getContext?.() ?? null
            });
        const listener = (event: MessageEvent) => {
            if (
                disposed ||
                event.origin !== origin ||
                event.source !== iframe.current?.contentWindow
            )
                return;
            const data = event.data;
            if (
                !data ||
                typeof data !== "object" ||
                Array.isArray(data) ||
                data.channel !== CHANNEL ||
                data.version !== 1 ||
                data.nonce !== identity ||
                !eventSchema(data)
            )
                return;
            if (
                data.type === "ready" &&
                data.mode === mode &&
                !connected.current
            ) {
                connected.current = true;
                const basePath = new URL(
                    config.uiBaseUrl || "/",
                    window.location.origin
                ).pathname.replace(/\/+$/, "");
                callbacks.current.onReady?.({ newChat });
                pending.current = requestId();
                callbacks.current.onPending?.(true);
                if (mode === "chat" && validSessionId(initialSession.current))
                    restoring.current = pending.current;
                send("init", {
                    requestId: pending.current,
                    basePath,
                    ...(validSessionId(initialSession.current)
                        ? { sessionId: initialSession.current }
                        : {})
                });
            } else if (
                connected.current &&
                data.type === "session" &&
                validSessionId(data.sessionId) &&
                typeof data.busy === "boolean"
            ) {
                selected.current = data.sessionId;
                setError(undefined);
                setNotReady(false);
                callbacks.current.onSession?.(data.sessionId, data.busy);
                finishPending(data.requestId);
                callbacks.current.onReady?.({ newChat });
            } else if (
                connected.current &&
                data.type === "request-context" &&
                mode === "chat" &&
                safeId(data.requestId) &&
                validSessionId(selected.current) &&
                data.sessionId === selected.current
            ) {
                sendContext(data.requestId);
            } else if (
                connected.current &&
                data.type === "navigate-catalogue" &&
                mode === "chat" &&
                validSessionId(selected.current) &&
                data.sessionId === selected.current
            ) {
                const path = cataloguePath(data.path);
                if (path) callbacks.current.onNavigate?.(path);
            } else if (data.type === "ack" && safeId(data.requestId)) {
                finishPending(data.requestId);
            } else if (
                data.type === "error" &&
                typeof data.code === "string" &&
                typeof data.message === "string" &&
                data.message.length <= 2000
            ) {
                finishPending(data.requestId);
                if (data.code === "workspace-not-ready") {
                    // Slow, not gone: keep the remembered chat for Retry.
                    restoring.current = undefined;
                    setError(undefined);
                    setNotReady(true);
                    return;
                }
                if (data.code === "session-unavailable") {
                    selected.current = undefined;
                    callbacks.current.onUnavailable?.();
                    // A remembered chat can be gone, for example after
                    // sign-out removed the Workspace: start a new one.
                    if (
                        data.requestId &&
                        data.requestId === restoring.current
                    ) {
                        restoring.current = undefined;
                        newChat();
                        return;
                    }
                }
                setError(data.message);
            }
        };
        window.addEventListener("message", listener);
        // Hello covers cached loads where ready arrived before the listener.
        send("hello");
        // The ordinary Workspace works without the bridge unless it must open
        // a handed-off conversation.
        const timer =
            mode === "chat" || validSessionId(initialSession.current)
                ? setTimeout(() => {
                      if (connected.current) return;
                      if (mode === "chat") {
                          setUnsupported(true);
                          callbacks.current.onUnsupported?.();
                      } else
                          setError(
                              "The requested conversation could not be opened automatically. Select it from the conversation list."
                          );
                  }, BRIDGE_TIMEOUT_MS)
                : undefined;
        return () => {
            disposed = true;
            if (timer !== undefined) clearTimeout(timer);
            connected.current = false;
            window.removeEventListener("message", listener);
            sendRef.current = () => undefined;
        };
    }, [identity, mode, src, generation]);
    const retry = () => {
        // A stuck WebSocket does not recover by sending init again: a new
        // frame opens a new connection and reopens the same chat.
        if (validSessionId(selected.current))
            initialSession.current = selected.current;
        selected.current = undefined;
        pending.current = undefined;
        restoring.current = undefined;
        callbacks.current.onPending?.(false);
        setNotReady(false);
        setError(undefined);
        setGeneration((value) => value + 1);
    };
    if (unsupported)
        return (
            <Message type="warning" showIcon role="alert">
                Chat to Magda needs a newer version of your Agent Workspace.
                Your workspace moves to the current version when you start a new
                workspace from Settings → Agent Workspace. Until then you can
                keep using Agent Workspace there.
            </Message>
        );
    return (
        <>
            {error ? (
                <Message type="error" role="alert">
                    {error}
                </Message>
            ) : null}
            {notReady ? (
                <Message
                    type="warning"
                    showIcon
                    role="alert"
                    header="Agent Workspace is taking longer than usual to connect."
                >
                    {notReadyHelp ?? <p>Retry to connect again.</p>}
                    <Button appearance="primary" size="sm" onClick={retry}>
                        Retry
                    </Button>
                </Message>
            ) : null}
            <iframe
                key={generation}
                ref={iframe}
                className="agent-workspace-runtime"
                src={src}
                title={mode === "chat" ? "Chat to Magda" : "Agent Workspace"}
                allow="clipboard-read; clipboard-write"
                onLoad={() => {
                    // A genuine runtime document reload must re-handshake and reopen
                    // the explicit session, never release native unrelated restoration.
                    if (validSessionId(selected.current))
                        initialSession.current = selected.current;
                    connected.current = false;
                    pending.current = undefined;
                    sendRef.current("hello");
                }}
            />
        </>
    );
}
