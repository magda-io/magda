# Chat to Magda architecture

## Status and scope

Agent Workspace-backed Chat to Magda is an opt-in alternative to the browser-local WebGPU/WebLLM chatbot, on `next` for MAGDA v8 ([#4052](https://github.com/magda-io/magda/issues/4052), implemented by [#4060](https://github.com/magda-io/magda/pull/4060) and [#4068](https://github.com/magda-io/magda/pull/4068)). The legacy chatbot stays the default and is unchanged.

This page describes the implemented contracts. Settings, privacy, cost and rollback are in the [deployment guide](../agent-workspace-deployment/chat-to-magda.md); what users see is in the [user guide](../agent-workspace-user-guide.md#chat-to-magda-and-your-shared-workspace); the page-context threat model is in [security](./agent-workspace-security.md#agent-backed-chatbot-context-and-processing-privacy). The [design record](../../design/agent-workspace/chat-to-magda.md) keeps the proposal, mock-ups and UI copy. The reasons for the main choices are in ADRs [0017](../adrs/0017-chat-to-magda-deployment-wide-opt-in.md) (deployment-wide opt-in, no fallback), [0018](../adrs/0018-chat-to-magda-prepare-on-open-not-keepalive.md) (prepare on open, no keepalive), [0019](../adrs/0019-chat-to-magda-page-context-snapshot.md) (page context as a snapshot message) and [0020](../adrs/0020-integrate-dsh-through-fork-extension-points.md) (DSH extension points). The Workspace itself (Sandbox, PVC, Manager proxy, lifecycle states) is described in the [Agent Workspace architecture](./agent-workspace.md).

## Selection

`web-server.useAgentWorkspaceForChatbot` selects the agent-backed chatbot only when `enableChatbot` and `global.agentWorkspace.enabled` are also true. Helm rendering and web-server startup reject the active inconsistent combination; nothing falls back to browser-local inference, for the deployment or for one user whose access or runtime fails. The web server publishes the selector in `/server-config.js`; a browser picks up a change on reload.

The launcher appears only for signed-in accounts with `agentWorkspace/access`. Signed-out visitors see **Sign in to Chat to Magda** instead (`web-server.showChatbotSignInButton`, default `true`), which returns through `/sign-in-redirect/chat-to-magda`. That route checks Workspace and LLM model access, returns only to a launcher page on the same site and never opens the drawer. UI visibility is a convenience; the Agent Manager, dataset APIs and LLM Services enforce access.

## Components

| Component                                                                                                    | Role                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`agentChatbotRoutes.ts`](../../../magda-web-client/src/Components/Chatbot/agentChatbotRoutes.ts)            | Pages where the agent launcher appears (home, search, organisations, dataset and distribution views, drafts, all datasets, content and error pages), independent of the legacy `ChatBoxRoutes` |
| [`AgentChatLauncher.tsx`](../../../magda-web-client/src/Components/Chatbot/AgentChatLauncher.tsx)            | One stable application-level host, outside the route branches, so navigation never remounts the drawer                                                                                         |
| [`AgentChatBox.tsx`](../../../magda-web-client/src/Components/Chatbot/AgentChatBox.tsx)                      | Drawer, toolbar, remembered chat, handoff, close and navigation confirmations                                                                                                                  |
| [`useAgentWorkspace.ts`](../../../magda-web-client/src/Components/Settings/useAgentWorkspace.ts)             | Lifecycle controller shared with the Settings Workspace                                                                                                                                        |
| [`AgentWorkspaceRuntime.tsx`](../../../magda-web-client/src/Components/Settings/AgentWorkspaceRuntime.tsx)   | Runtime iframe and the host side of the bridge, used by both surfaces                                                                                                                          |
| [`agentCatalogueContext.ts`](../../../magda-web-client/src/Components/Chatbot/agentCatalogueContext.ts)      | Page context from the committed route, and catalogue path validation                                                                                                                           |
| [`@magda/dsh-client-embed`](../../../magda-agent-runtime/dsh-client-embed/README.md)                         | Runtime side of the bridge: lite layout, session selection, submission preparer, catalogue links                                                                                               |
| [`@magda/dsh-client-managed-profile`](../../../magda-agent-runtime/dsh-client-managed-profile/lib/client.js) | Chat to Magda welcome branding in lite mode, managed Workspace controls                                                                                                                        |
| [`@magda/dsh-page-context`](../../../magda-agent-runtime/dsh-page-context/lib/page-context.js)               | Host plugin that turns the page block into a context message                                                                                                                                   |
| [`@magda/dsh-catalogue-guidance`](../../../magda-agent-runtime/dsh-catalogue-guidance/lib/index.js)          | Magda identity and catalogue guidance in the system prompt                                                                                                                                     |

Both surfaces use the existing same-origin runtime endpoint `/api/v0/agent/runtime/`, the Manager's HTTP/WebSocket proxy and the user's one Sandbox and PVC. The chatbot adds no backend, datastore, model configuration, Sandbox, volume or key.

## Opening preparation, not keepalive

Rendering a launcher makes no lifecycle request. A deliberate closed-to-open launcher click creates one opening intent, consumed before any mutation is dispatched:

| Confirmed state on open                                       | With the opening intent                                                                        | Seen later while the drawer stays open        |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `READY`                                                       | Reuse; no lifecycle write                                                                      | Continue                                      |
| `ABSENT`                                                      | Start once                                                                                     | Explicit Start; never recreated automatically |
| `SUSPENDED`                                                   | Resume once, then reopen the remembered chat                                                   | Explicit **Resume conversation**              |
| `ALLOCATING`, `BOOTSTRAPPING`, `RESUMING`                     | Observe; no duplicate write                                                                    | Observe                                       |
| `SUSPENDING`                                                  | Only as the initial state: wait for `SUSPENDED`, then resume once if the intent is still valid | Let it suspend; explicit Resume               |
| `DELETING`                                                    | Invalidate; never recreate when it reaches `ABSENT`                                            | Explicit Start once allowed                   |
| `FAILED`, `DEGRADED`, request error, denied or revoked access | Invalidate; show the error and recovery                                                        | User-activated recovery only                  |

Close, unmount, handoff, navigation to a page without the launcher, a user change and logout also invalidate the intent. Request generations and single-flight guards drop late responses; a late response never dispatches a write or reconnects a closed drawer. Closing during a dispatched mutation does not cancel it. Renders, effect replay, polling, tab visibility, supported navigation, resizing, full screen and iframe reconnects never create an intent. User-activated recovery after an uncertain outcome checks status before one new attempt. The Settings Workspace keeps its manual Start and Resume. No backend inactivity, foreground activity, disconnect-grace, model or Helm setting is involved.

## Sessions, handoff and connection

- **New chats.** Every New Chat, and the first open without a remembered chat, is a fresh native `sessions.create` in the managed Workspace. Native blank-session reuse is never used. The embed waits for the new session's Workspace membership before reporting it.
- **Selection isolation.** The chat frame claims its selection (`uiWorkspace.claimSelection()`), so it never restores from, or writes to, the persisted `dsh.sessions.current` that same-origin frames share. The full view releases its claim after the host's `init`, or after 10 seconds if the host never initializes.
- **Remembered chat.** The drawer remembers its chat per user in the browser tab (`sessionStorage`, `magda.agent-chat.session.<userId>`). Sign Out forgets every remembered chat in the tab, because sign-out removes the Workspace. A remembered chat that no longer exists when the drawer opens is replaced by a new chat without an error, never by another existing conversation. A chat archived while the drawer is open is reported.
- **Handoff.** **Open in Agent Workspace** disconnects the drawer and opens `/settings/agent-workspace?sessionId=<id>`; the full view opens that session once and then leaves selection to the user. It reports no further session changes to the host.
- **Slow connection.** The embed waits up to 60 seconds for the Workspace's sessions and workspaces to arrive over the WebSocket, then reports `workspace-not-ready`. The drawer keeps the remembered chat and offers **Retry**, which mounts a new iframe (a new connection) and reopens the same chat, and a link to Agent Workspace settings. The drawer never offers a Workspace reset. `session-unavailable` is reserved for a missing, archived or foreign session.
- **Older runtimes.** A claimed Workspace keeps its runtime image until it is reset. If the bridge does not answer within 30 seconds, Chat to Magda says it needs a newer Workspace version; the Settings Workspace works without the bridge, and only a handed-off conversation then has to be selected by hand. An older runtime reports a slow connection as `session-unavailable`, so the drawer starts a new chat.
- **Closing.** Closing or handing off disconnects the frame without stopping the Workspace. An active turn needs confirmation, and disconnecting is not cancellation. Navigating to a page without the launcher during an active turn asks first.

## Host bridge

The host and the runtime frame talk over a versioned `postMessage` channel. Both sides check the exact origin, source window and per-frame nonce, and reject unknown fields. The bridge carries only session commands (`init`, `new-session`, `open-session`), per-submission page context, and navigation intents for validated catalogue paths; no credentials or arbitrary commands. The [embed contract](../../../magda-agent-runtime/dsh-client-embed/README.md) defines the messages, error codes and validation, and its tests are [`test-embed.mjs`](../../../magda-agent-runtime/test-embed.mjs).

## Page context

On each lite-mode submission the embed asks the host for the committed page (waiting up to 5 seconds; a failure keeps the draft). On a supported page the host returns validated record identifiers or the search `q` (at most 256 characters, with `searchQueryFrom` `search-box` or `link`), and the canonical page URL; never page or record bodies, other query parameters or credentials. The embed adds one block, `<magda-page-context v="1">{json}</magda-page-context>`, after the user's content through DSH's submission preparer; the echo and queue editor never show it.

The Host plugin removes the block in `agent/pre-step`. It accepts only a well-formed block at the very end of the last text block, validates it again, and, when the page differs from the latest snapshot the model can see, inserts a separate user-role message with source `magda-page-context` after the user's message. The user's message stays exactly what the user typed. The snapshot frames the page as untrusted background data, with every value a JSON string and `<` escaped. Leaving a page for one without context, or sending from the ordinary Workspace, adds one "no page" snapshot. The Chat view shows only the user's message; Trajectory shows the snapshot as context.

The catalogue guidance tells the model to use the page only to resolve references such as "this dataset", to prefer explicit instructions, names, files and URLs, and not to act on `link` search text beyond searching. That guidance shapes answers; it does not limit what is sent. Carrying the context as a structured submission annotation instead of a text block is [#4069](https://github.com/magda-io/magda/issues/4069).

## Catalogue links

Markdown links to `/dataset/<id>`, `/dataset/<id>/distribution/<id>`, `/organisations/<id>` and `/search?q=…` are recognised by the `chatLinkResolver` service before DSH's file-link classification. In Chat to Magda, user activation sends a navigation intent and the parent SPA navigates with its router, keeping the drawer, iframe and session. In the ordinary Workspace the same link opens the resolved catalogue URL in a new tab. Both sides accept only read-only routes and a `q`-only search; model output never navigates by itself, and native file and external links are unchanged.

## DSH integration

The runtime installs the [pinned DSH release](./agent-workspace.md#pinned-dsh-release) unmodified and uses extension points added to the MAGDA fork for this feature ([magda-io/dsh-fork#42](https://github.com/magda-io/dsh-fork/pull/42)):

| Need                                    | Extension point                                                           |
| --------------------------------------- | ------------------------------------------------------------------------- |
| Lite layout without the left navigation | `ctx.layout.hideNavigation()`                                             |
| Frame-owned session selection           | `ctx.uiWorkspace.claimSelection()`                                        |
| Chat to Magda welcome                   | `conversation.hero.brand.title` and `conversation.hero.description` slots |
| Page context per submission             | `ctx.conversation.addSubmissionPreparer()`                                |
| Catalogue links                         | `MarkdownDelegate.resolveLink` and the `chatLinkResolver` service         |
| No adding or deleting Workspaces        | `ui-workspace` `managedWorkspaces`                                        |
| Workspace application directory         | `workspace-controller` `applicationDirectory`                             |

The [runtime configuration](../../../magda-agent-runtime/magda.cordis.patch.yml) also sets `system-prompt` `includeHarnessIdentity: false` (the catalogue guidance adds a Magda Agent Workspace identity section at order -1000, because agent presets' personas shadow `personaPrefix`) and `web-runtime` `surfaceContext: false` (DSH's text about its own web GUI is wrong for Magda users). A few cosmetic controls are still hidden by label; DSH ships English and Chinese labels, and the image test fails when the installed DSH no longer defines one.

## Presentation boundary

Magda owns the launcher, drawer, compact toolbar (Open in Agent Workspace, + New Chat, Full screen and close), lifecycle screens and full-screen dimensions. DSH owns the conversation, composer, mode selection, tools, approvals and right-hand previews. Lite mode removes only the left navigation; the branding applies to the lite view, not to session state or viewport width. Full screen, resizing, toolbar changes and supported catalogue navigation never remount or reparent the iframe. The UI copy and mock-ups are in the [design record](../../design/agent-workspace/chat-to-magda.md).

## Tests

- Web client unit tests: `magda-web-client/src/Components/Chatbot/` and `Settings/AgentWorkspaceRuntime.test.tsx`.
- Runtime: `yarn test` in `magda-agent-runtime` (embed, page-context and catalogue-guidance tests); `test-image.mjs` checks the installed DSH.
- Browser: the opt-in [runner](../../../magda-web-client/test/README.md) and the [E2E cases](../e2e-test-cases/agent-workspace.md#chat-to-magda-opening-intent-checks).
