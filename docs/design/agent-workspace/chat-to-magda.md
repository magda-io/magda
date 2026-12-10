# Chat to Magda powered by Agent Workspace

**Status:** Proposal, not implemented or browser-qualified.  
**Target:** Magda v8, `next` branch.  
**Tracking:** [Epic #4052](https://github.com/magda-io/magda/issues/4052), [Stage 1 #4053](https://github.com/magda-io/magda/issues/4053), [Stage 2 #4054](https://github.com/magda-io/magda/issues/4054). Related: [#4050](https://github.com/magda-io/magda/issues/4050), full-screen Agent Workspace, implemented by [#4057](https://github.com/magda-io/magda/pull/4057).

## Motivation and scope

Magda's existing Chat to Magda feature runs an LLM locally in the browser through WebGPU/WebLLM and a Chrome extension. Agent Workspace provides a more capable managed agent, with native DSH conversations, tools, skills, code execution, files and model access. This proposal adds an **alternative** implementation of Chat to Magda using that existing runtime, while retaining the current WebGPU chatbot as a supported deployment option. It does not replace or remove browser-local inference for existing deployments.

The new drawer is a lightweight entry point to the user's existing Agent Workspace, not another agent system. The Settings page remains the comprehensive research and analysis environment. Both surfaces share the same authorised per-user sandbox, PVC, sessions, files, packages, caches, tools and skills. The feature should not allocate another sandbox, volume or managed key when a user already has a workspace.

The design below follows the existing source inspection. The proposed API shapes, layout extensions and exact configuration names are illustrative; the implementer should qualify them against the pinned DSH runtime and choose the simplest reliable implementation.

## 1. Proposed user experience

![Illustrative Chat to Magda drawer with generic dataset search, native conversation, file result and composer](./_resources/chat-to-magda-drawer.svg)

*Design mock-up, not a screenshot of implemented behaviour. All three toolbar actions are delivered in Stage 1.*

- Keep the existing floating **Chat to Magda** button on catalogue pages that currently support it (home, search, organisations, dataset/distribution details, drafts, all datasets, content pages and the existing error route as appropriate).
- Clicking the launcher and opening the drawer is an explicit, one-time request to prepare the assistant: automatically start an ABSENT workspace or resume a SUSPENDED workspace, or immediately reuse a READY workspace. Show progress without a redundant Start/Resume click. Once the opening preparation is consumed, a subsequently suspended/absent workspace must not automatically resume/start merely because the drawer remains open; show an explicit recovery button. See section 7.
- Keep the existing right-hand drawer and close control. Use one responsive default width (approximately 600–700px on desktop as an initial suggestion, adapting to available space; full viewport width on mobile). Do not reproduce the legacy Small / Large / Full Screen size selector in agent mode.
- Embed the native DSH current-session UI in a lite presentation, hiding only the **left navigation sidebar and its collapsed icon rail** (including left-navigation entry points as necessary). Retain the native right-hand preview sidebar, its open/collapse and preview fullscreen controls, Chat/Trajectory, session action menu where appropriate, composer, tool execution and approvals, attachments, charts, file results, document previews, to-do panel and session statistics. DSH owns its responsive layout, including the narrow preview-only presentation when the right panel occupies the available space.
- Apart from the title and existing close control, expose exactly three Magda toolbar actions: **Open in Agent Workspace**, **+ New Chat**, and a compact icon-only **Full screen / Exit full screen** toggle with an accessible name and tooltip. Move the Open in Agent Workspace action into this toolbar, not a separate row. Wrap/adapt controls on narrow screens so actions remain accessible; when the drawer already fills the viewport, an expand action may be omitted or disabled.
- Open in Agent Workspace continues the exact current session in the full Settings workspace UI (Stage 1). New Chat creates a fresh session rather than resetting the workspace; reopening the drawer restores the previous dedicated conversation.
- Full screen temporarily expands the **same lite drawer** to fill the browser viewport, without navigation or a new session; the icon and tooltip change to Exit full screen, which restores the responsive drawer. Browser tabs/address bar remain available. The left sidebar remains hidden in both modes, and native DSH right-panel preview functionality remains available.
- Stage 2 adds context-aware assistance and optional contextual shortcuts, not the basic same-session handoff.
- Every conversation remains available in normal Agent Workspace session history, subject to existing retention and workspace lifecycle rules. The full workspace retains native DSH sidebar navigation and its existing collapse/expand behaviour.

### Why one toggle instead of a size selector?

The legacy WebGPU chatbot presents multimedia such as charts and images in its message area and benefits from multiple sizes. The native DSH slim view already supports responsive conversations and a dedicated file/preview sidebar; no separate Large mode or Magda-owned multimedia renderer is needed. The two ways to expand serve different purposes:

| | Full screen toggle | Open in Agent Workspace |
| --- | --- | --- |
| Working area | Entire browser viewport, same lite view | Comprehensive workspace UI (with its own full-screen control, #4050) |
| Left DSH navigation | Hidden | Available |
| Right DSH preview | Retained | Retained |
| Catalogue page | Remains underneath; exit/close returns directly | May navigate away |
| Runtime iframe | Same DOM node, source and live connection | Handoff may require disconnect/reconnect; qualify running turns |

Magda owns the launcher, drawer, lifecycle and toolbar actions. DSH owns everything inside the conversation; lite mode is a layout configuration, not a new conversation implementation.

## 2. Reuse the existing chatbot infrastructure

The following Magda source files on `next` already provide much of the required UI and API infrastructure:

| File | Existing role / proposed reuse |
| --- | --- |
| [ChatBoxRoutes.tsx](../../../magda-web-client/src/Components/Chatbot/ChatBoxRoutes.tsx) | Route-based visibility of the floating launcher; retain the existing page coverage. |
| [ChatBoxLaunchButton.tsx](../../../magda-web-client/src/Components/Chatbot/ChatBoxLaunchButton.tsx) | Floating button, lazy loading and legacy Chrome/extension checking; choose the implementation before running its specific checks. |
| [ChatBox.tsx](../../../magda-web-client/src/Components/Chatbot/ChatBox.tsx) | RSuite Drawer, size selection and WebLLM conversation UI; reuse its shell pattern in agent mode. |
| [AgentWorkspacePage.tsx](../../../magda-web-client/src/Components/Settings/AgentWorkspacePage.tsx) | Lifecycle state, polling, skill-sync status, error and access notices, runtime iframe. |
| [AgentWorkspaceApis.ts](../../../magda-web-client/src/api-clients/AgentWorkspaceApis.ts) | Existing workspace status, start, resume and other lifecycle calls. |
| [agentWorkspaceAccess.tsx](../../../magda-web-client/src/Components/Settings/agentWorkspaceAccess.tsx) | Existing workspace permission hint and access guard. |

The legacy RSuite drawer already supports a size prop, including `size="full"`. In agent mode use a single stable drawer, with a boolean full-screen state and a responsive default width. A sketch (the actual default size and CSS should be qualified):

```tsx
<Drawer
    className="magda-chat-box-drawer"
    open={isOpen}
    backdrop="static"
    size={isFullScreen ? "full" : responsiveDrawerSize}
    onClose={handleClose}
>
    {makeDrawerHeader({ isFullScreen, onToggleFullScreen, onOpenWorkspace, onNewChat })}
    <Drawer.Body>
        <iframe
            src={agentWorkspaceEmbedUrl}
            title="Chat to Magda"
            allow="clipboard-read; clipboard-write"
        />
    </Drawer.Body>
</Drawer>
```

This is illustrative, not a complete implementation. `agentWorkspaceEmbedUrl` denotes a proposed embedded-mode URL based on the existing `AGENT_WORKSPACE_RUNTIME_URL`. Mount the iframe only when the lifecycle is ready; do not change its source or remount it when entering/exiting full screen or resizing the browser. The example assumes the existing toolbar handlers are supplied. Use responsive CSS or the supported Drawer size API without switching component trees. Intentional closing should disconnect it under the policy in section 8.

The new path does not need the existing Google Chrome or extension checks; retain those checks, the existing Small / Large / Full Screen controls and the existing WebLLM loading/agent/tool implementation for the legacy path. Avoid introducing agent-specific provisioning or downloads when rendering the legacy launcher.

## 3. Suggested architecture

```mermaid
flowchart TD
    L["Chat to Magda launcher"] --> F{"Deployment selects agent mode?"}
    F -->|No| W["Existing WebGPU / WebLLM chatbot"]
    F -->|Yes| D["Agent-backed drawer: single-session DSH lite view"]
    S["Settings: full Agent Workspace UI"] --> H["Shared workspace lifecycle logic"]
    D --> H
    H --> M["Existing Agent Manager HTTP / WebSocket proxy"]
    M --> K["One private sandbox per authorised user"]
    K --> A["Chat session A"]
    K --> B["Chat session B"]
    K --> C["Analysis session"]
    K --> P["Shared PVC: sessions, files, packages, caches and skills"]
```

Both agent-backed interfaces use the existing same-origin runtime endpoint `/api/v0/agent/runtime/`, existing HTTP/WebSocket forwarding, Agent Manager authorisation and LLM Services. A new chat is a native DSH session within the user's existing managed filesystem workspace, not a new Kubernetes sandbox. Consult the [Agent Workspace architecture](../../docs/architecture/agent-workspace.md) and [security design](../../docs/architecture/agent-workspace-security.md) for the implemented boundaries. No new agent backend, independent datastore, broad permissions or independent model-provider configuration is anticipated.

## 4. Hide the DSH left navigation sidebar in lite view

![Existing narrow DSH view with a 56px rail versus a proposed zero-width sidebar view](./_resources/chat-to-magda-lite-view.svg)

*Illustrative layout comparison: existing narrow navigation rail, proposed lite chat, and native DSH preview occupying the narrow view. The lite view keeps the native session UI, not a new chat renderer.*

The Magda runtime [Dockerfile](../../../magda-agent-runtime/Dockerfile) pinned DSH fork commit `a32caf75031439f3a4804abbc321686ab602449f` at the time of the original source inspection. Recheck the active pin during implementation. The relevant code is:

- [AppFrame.tsx](https://github.com/magda-io/dsh-fork/blob/a32caf75031439f3a4804abbc321686ab602449f/packages/client/ui-layout/src/client/AppFrame.tsx) — three-column layout and slot rendering.
- [columns.ts](https://github.com/magda-io/dsh-fork/blob/a32caf75031439f3a4804abbc321686ab602449f/packages/client/ui-layout/src/client/columns.ts) — responsive column sizes.
- [Sidebar registration](https://github.com/magda-io/dsh-fork/blob/a32caf75031439f3a4804abbc321686ab602449f/packages/client/ui-sidebar/src/client/index.ts) — navigation actions and UI slots.

The pinned source defines:

```ts
export const SIDEBAR_DEFAULT = 280
export const SIDEBAR_COLLAPSED = 56
export const SIDEBAR_AUTO_COLLAPSE = 1024
```

The observed narrow browser view automatically collapses below 1024px to a 56px icon rail. This is already close to the intended layout, but the proposed lite view should have **zero** left sidebar width at every drawer size, including Full Screen. The DSH layout engine already supports a zero-width collapsed column for desktop modes, so it is not necessary to build another conversation UI.

Magda already has a [managed-profile DSH client plugin](../../../magda-agent-runtime/dsh-client-managed-profile/lib/client.js) that customises branding, hides managed controls, registers slots and filters composer commands. Investigate a per-frame embed mode, for example:

```text
/api/v0/agent/runtime/?view=chat
```

This URL is proposed, not an existing API. Prefer supported plugin/slot/layout mechanisms. Because the layout computes actual grid widths inside AppFrame, a small focused fork change may be more robust than a CSS override. Do not spoof desktop platform attributes or simulate DOM clicks. Ensure left navigation controls/keyboard interactions do not unexpectedly reopen the sidebar. Lite mode is a presentation choice, not an authorisation boundary. Preserve normal DSH desktop/browser and full Settings workspace behaviour. In lite mode, preserve the existing right-panel open/collapse, tab switching and native preview fullscreen behaviour, including when a preview takes over a narrow frame. Test image/chart, spreadsheet and document previews, switching back to chat and the DSH responsive layout at normal and expanded drawer widths. Do not confuse the right preview sidebar with the left navigation sidebar or disable the right-side keyboard controls. The outer full-screen toggle is independent of DSH's preview fullscreen state.

## 5. Starting and reopening native sessions

The pinned DSH [uiWorkspace navigation service](https://github.com/magda-io/dsh-fork/blob/a32caf75031439f3a4804abbc321686ab602449f/packages/client/ui-workspace/src/client/navigation.ts) already exposes:

```ts
startSession(workspaceId?: WorkspaceId, options?: StartSessionOptions): void
openSession(target: SessionTarget): void
```

The lower-level [sessions service](https://github.com/magda-io/dsh-fork/blob/a32caf75031439f3a4804abbc321686ab602449f/packages/api/session-controller/src/client/sessions/service.ts) exposes session creation:

```ts
sessions.create({ workspaceId })
```

Use the existing managed filesystem workspace and native session APIs rather than simulating clicking New Session or building a parallel session system. `startSession` supports initialising the prompt draft, which may be useful for contextual entry points in Stage 2. The native new-session flow can reuse a blank session; an explicit New chat must start a fresh conversation without taking another view's blank session or unsent draft. A first open may create or resolve a dedicated blank session where safe.

Keep the chatbot's selected session ID explicit and independent of the full workspace's selection (section 8B). Reopening should select the same session, not create another one on each launch. Sessions created by the drawer should appear in full workspace history. Handle startup readiness, duplicate clicks, concurrent views, archived or missing sessions, and stale identity after reset/termination/logout. Do not open an unrelated session as a silent fallback.

### Open in Agent Workspace (Stage 1)

Stage 1 must provide an explicit toolbar action (available once the current session is resolved) that opens the full Settings workspace UI with **the same session ID** selected (e.g. via a validated route/query/bridge and `uiWorkspace.openSession`). Do not create a second session, workspace or sandbox. Preserve history and files and qualify handoff during active tasks; avoid overlapping writers, duplicate submissions and unnecessary activity renewal. Coordinate disconnect/reconnect with existing foreground activity rules. If the session no longer exists or access is revoked, show a clear recovery state. Same-tab navigation is a reasonable starting point, but choose the final UX after testing. No raw credentials or arbitrary target URLs in navigation.

## 6. Make the chatbot aware of the current Magda page (Stage 2)

The existing [ChatBox.tsx](../../../magda-web-client/src/Components/Chatbot/ChatBox.tsx) and [AgentChain.ts](../../../magda-web-client/src/Components/Chatbot/AgentChain.ts) pass navigation location, history, dataset and distribution to the WebGPU agent. Simply embedding a generic Agent Workspace conversation would lose this convenient context awareness.

| Current page | Example question | Context to supply |
| --- | --- | --- |
| Search results | Find similar datasets | Search query and relevant filters |
| Dataset details | Summarise this dataset | Dataset ID, canonical URL and optional title |
| Dataset details | What are its limitations? | Dataset ID |
| Distribution details | Plot the data in this file | Dataset and distribution IDs |
| Organisation page | What datasets are available? | Organisation ID |
| Other pages | General data question | Minimal relevant context, or none |

Preserve the open drawer, same iframe DOM node and source, live connection, selected session, history, unsent draft and native preview state across supported catalogue SPA navigation (a requirement, not merely best effort). Update the context for the next turn, without modifying the meaning of a turn already running. Take a context snapshot on submission; avoid stale Redux dataset/distribution data or navigation races. Make the referenced context visible and clearable where practical. Opening a drawer or navigating must not submit a prompt or start model work automatically. Optional shortcuts such as **Ask about this dataset** or **Analyse this file** can prefill drafts rather than submit them.

A small validated same-origin bridge between the parent and managed DSH plugin is one possible implementation. Stage 1 may use the ready/session operations; Stage 2 adds page context. An illustrative command shape:

```ts
type AgentEmbedCommand =
    | { type: "new-session" }
    | { type: "open-session"; sessionId: string }
    | {
          type: "set-page-context";
          datasetId?: string;
          distributionId?: string;
          organisationId?: string;
          searchQuery?: string;
          pageUrl?: string;
      };
```

If using `postMessage`, define a versioned protocol, readiness handshake, acknowledgements and explicit allowed operations; validate exact origin, expected source window, schema, IDs, same-site URLs and bounded context size. Do not transfer credentials, arbitrary commands, raw HTML, whole dataset contents or sensitive query parameters. Treat context as untrusted data, not system instructions; let users understand what will be sent to the configured model. Resolve actual dataset/distribution content through authorised APIs and tools. The existing [catalogue guidance plugin](../../../magda-agent-runtime/dsh-catalogue-guidance/lib/index.js) already tells the agent to use `mgd` for catalogue searches and to confirm catalogue modifications; preserve normal permissions and approvals.

Inspect DSH's supported prompt-context/draft extension points before choosing between structured context, attachments and draft initialisation.

### 6A. Agent-generated catalogue links and parent-page navigation

The assistant should be able to present clickable links to real catalogue records returned by authorised `mgd` searches, and to the catalogue search page for broader exploration, for example:

```markdown
I found three potentially relevant datasets:
- [Coastal water quality monitoring](/dataset/<encoded-dataset-id>)
- [Marine environmental observations](/dataset/<encoded-dataset-id>)
- [Regional water temperature records](/dataset/<encoded-dataset-id>)

[Browse all catalogue results for water](/search?q=water)
```

The IDs above are placeholders; use actual returned record IDs, URL-encode path segments, and never invent records. Magda's [Routes.tsx](../../../magda-web-client/src/Routes.tsx) defines `/dataset/:datasetId`, `/dataset/:datasetId/distribution/:distributionId` and `/search`. [DatasetsSearchPage.tsx](../../../magda-web-client/src/Components/Dataset/DatasetsSearchPage.tsx) reads the `q` parameter from `location.search` and uses it as search text. `/search?q=water` is therefore a supported existing route, not a new API. Encode search terms with the standard URL query serializer (e.g. `q=water%20quality`); include only supported, validated search parameters. Treat these as app-relative catalogue routes (account for the deployment's router basename/public base). Teach the embedded agent to use this link convention in the existing catalogue guidance or a scoped embed-specific guidance/skill extension, with a stable prompt prefix where practical. The guidance should explain the common catalogue-link convention and the mode-dependent behaviour: Chat to Magda navigates the parent catalogue and updates context; ordinary Agent Workspace opens the catalogue in a separate browser tab/window and has no live catalogue-page context. Guidance alone does not implement navigation.

**User flow:** The user asks for relevant datasets, the agent lists several links, the user clicks one, and the Magda catalogue behind/beside the drawer navigates to the record while the chat remains open. After navigation, a follow-up such as “Tell me more about this dataset” refers to the newly selected page, not the original search or a previous candidate. The agent retrieves data through `mgd` under the existing user's permissions. The user can repeat this flow, including using browser Back/Forward; navigating alone must not send a prompt.

**Search results flow:** When the assistant finds many candidates or wants to let the user explore the full catalogue, it can link to `/search?q=water` (or another encoded query), alongside a short curated list of records. Clicking it opens the normal Magda search results in the parent application without changing the active chat, and the next turn receives search-page context (`searchQuery` and supported filters, with old dataset/distribution IDs cleared). The user can browse, refine the search or select a dataset using the normal catalogue UI and ask a follow-up such as “Which of these results are suitable for my analysis?”. A search link describes a query, not a guarantee that the UI will show exactly the same results/order as the agent's `mgd` search or a complete snapshot of all records; normal catalogue search and permissions apply. Do not inject the full result list into context by default.

**Important finding in the pinned DSH implementation:** [Markdown rendering](https://github.com/magda-io/dsh-fork/blob/a32caf75031439f3a4804abbc321686ab602449f/packages/client/ui-primitives/src/markdown/render.tsx) rejects relative URLs in the external-link sanitizer and first calls [parseFileLink](https://github.com/magda-io/dsh-fork/blob/a32caf75031439f3a4804abbc321686ab602449f/packages/client/ui-primitives/src/markdown/file-link.ts) for settled Markdown; a path such as `/dataset/abc` can therefore become a local file-preview link. [MarkdownDelegate](https://github.com/magda-io/dsh-fork/blob/a32caf75031439f3a4804abbc321686ab602449f/packages/client/ui-primitives/src/markdown/MarkdownDelegate.tsx) already supports consumer-owned absolute HTTP(S) link opening, but that callback alone cannot handle this relative-link case. Recheck the active DSH pin during implementation.

Prefer a focused, optional owner-provided catalogue-link resolver/activation delegate, scoped to Magda-managed DSH views, before local-file classification and external URL sanitisation. Separate recognition of valid catalogue links from their activation policy. Resolve only recognised app-relative catalogue routes; do not globally enable arbitrary relative links or change normal DSH file or external-link behaviour. An explicit alternative catalogue-link representation could be chosen if needed to avoid ambiguity with legitimate local file paths, but prefer ordinary Markdown links as proposed above. Preserve existing file-preview and external-link behaviour. Use native accessible links, not fragile DOM interception. Qualify settled/streaming Markdown and cached render behaviour.

#### Mode-dependent catalogue-link activation

The same session and saved Markdown messages can be viewed through Chat to Magda or the ordinary full Settings Agent Workspace. The catalogue link must work in both surfaces, without rewriting persisted messages or embedding a mode-specific destination in the conversation. Select activation behaviour from the trusted host/embedding mode, not from model output, session history, viewport size or persisted session preference.

| Link or context behaviour | Chat to Magda (lite drawer, normal or expanded) | Ordinary Agent Workspace (Settings page, normal or fullscreen) |
| --- | --- | --- |
| Recognised Magda catalogue link, ordinary user activation | Navigate the parent Magda SPA in the current tab, keep drawer/iframe/session open | Open the resolved catalogue URL in a separate browser tab/window, preserving the workspace page, iframe and session |
| External website links | Existing DSH external-link behaviour | Existing DSH external-link behaviour |
| Local files and document previews | Existing native DSH file/preview behaviour | Existing native DSH file/preview behaviour |
| Live catalogue-page context | Receive validated context from parent and use for next turn | No automatic catalogue-page context or context updates; do not register/accept the live page-context bridge |

In ordinary Agent Workspace the runtime is part of the Settings page rather than an overlay on the catalogue; routing that page to a dataset would leave/unmount the workspace. A separate tab/window lets the user inspect the catalogue while their agent session remains available. Resolve recognised app-relative routes against the trusted Magda application origin and configured public base/router basename, not the DSH runtime iframe document URL or an agent-supplied base. Use the existing safe external-link/new-tab mechanism where appropriate (e.g. an absolute HTTP(S) anchor with `target="_blank"` and `rel="noopener noreferrer"`); never route the workspace's parent page away or send a chatbot navigation event from the ordinary workspace. Actual browser tab/window choice follows browser settings. For ordinary activation in lite mode, do not open a new tab; use the parent router event described below. Explicit user modifier-click behaviour may follow browser conventions where safe and should be documented/tested separately. Reuse a common validated catalogue-link resolver where practical, with a view-specific activation policy. The current DSH default only provides ordinary new-tab behaviour for supported absolute HTTP(S) links; app-relative catalogue links require the proposed recognition/resolution step in both Magda surfaces.

Scope context to the active embedded client/turn, not a globally mutable session or workspace setting. When handing a chatbot session off to ordinary Agent Workspace, preserve conversation history (including any already submitted turn context) and files, but stop automatic page-context injection and do not reuse a stale last-page context as live context for subsequent turns. Ordinary Workspace can still use explicit user references, URLs, attachments and prior conversation normally; clarify an ambiguous reference if needed. If the same session is later reopened in Chat to Magda, apply that drawer's current committed page context. Other tabs must not silently alter the context of the ordinary workspace or of an in-flight turn. A full-screen toggle in either surface must not change its mode or navigation policy.

On deliberate catalogue-link activation in Chat to Magda only, the embedded client sends a narrow navigation intent to the parent (illustrative protocol, not an existing API):

```ts
type AgentEmbedEvent =
    | { type: "navigate-catalogue"; path: string; sessionId: string };
```

The parent validates that the sender is the active chatbot embed (not ordinary Agent Workspace), the current iframe window, exact origin, message schema, session identity and canonical destination. Accept only explicitly allowlisted read-oriented catalogue routes (dataset details and `/search` with a validated `q` parameter as Stage 2 requirements; distribution details and organisation routes as appropriate); reject absolute and protocol-relative URLs, malformed or ambiguous encodings, traversal, control characters, reserved mutation/admin/API routes (including dataset add/list/edit), and unexpected parameters. For search links, parse the query separately from the path, allow the known `q` parameter (and other explicitly qualified read-only filters only), validate cardinality/type/length and reserialize via standard URL encoding. Reject malformed or ambiguous query values and do not allow redirect/control parameters. Do not let a model or tool output automatically navigate the parent. Only user activation triggers a navigation request; no arbitrary URL forwarding, HTML injection or authorization bypass. The parent's router remains responsible for navigation and record access. Handle invalid, missing and denied records without retaining a stale dataset context or silently opening a different session.

Use the parent React Router history (e.g. `history.push`) for same-tab SPA navigation, never `window.top.location` or iframe navigation/reload. [ChatBoxRoutes.tsx](../../../magda-web-client/src/Components/Chatbot/ChatBoxRoutes.tsx) currently renders the launcher through a route Switch; the legacy [ChatBox.tsx](../../../magda-web-client/src/Components/Chatbot/ChatBox.tsx) observes location/history and Redux record data. For the agent drawer, use a stable host above changing page branches (or equivalent stable ownership) and route eligibility separately from component identity. Stage 1 should establish this stable host and qualify catalogue route changes even before the Stage 2 link bridge. Do not key the drawer/iframe on location, dataset ID, or query. Route navigation must not close the drawer, reinitialise the session, reconnect the iframe, or interrupt a running turn. If the drawer is fullscreen it stays expanded; the catalogue underneath navigates and the updated context is available immediately for the next turn. Exiting fullscreen reveals the selected page. Do not keep the runtime silently connected when navigating to a route where the launcher is not supported; follow the existing close/handoff policy.

Derive context from the committed parent location (IDs available immediately from route parameters), not the clicked link or stale Redux record. Clear previous record/distribution context on route change; add asynchronously loaded metadata only if it matches the current route and context revision. Send explicit context updates including clear/no-context, version them and acknowledge the current revision before submission or attach an atomic context snapshot to the next turn. Ensure a fast follow-up after clicking a link, successive clicks, Back/Forward and failed navigation cannot use the old record. The latest page context governs deictic references such as “this dataset”, while an explicit user reference to a different dataset or existing file takes precedence. Do not erase conversation history or retroactively alter running-turn context.

### 6B. Native coding-agent analysis rather than legacy tool parity

The existing WebGPU chatbot's search and tabular-analysis tools are constrained by the capability of locally running browser models. Agent Workspace is intended to provide a more capable coding agent with authenticated `mgd` catalogue access, data downloads, Python/R or other available runtimes, SQL-capable libraries where useful, chart generation, file outputs and native DSH previews. It should use these capabilities directly, not port the legacy WebGPU tools for parity. No SQLConsole integration, changes, redirects or links are required for this proposal. Leave both the existing WebGPU chatbot and SQLConsole untouched; the new agent's analysis should be independent of them.


## 7. Workspace lifecycle management

Unlike browser-local WebLLM, the new implementation needs a managed sandbox and a configured model provider. Reuse the existing lifecycle and status model, not a separate provisioning path.

```mermaid
flowchart TD
    O["User clicks Chat to Magda and opens drawer"] --> S["Check current status and access; one opening preparation intent"]
    S --> R["READY: reuse workspace; consume opening intent"]
    S --> A["ABSENT: consume intent; start once"]
    S --> U["SUSPENDED: consume intent; resume once"]
    S --> T["SUSPENDING at initial open: wait; if SUSPENDED and still eligible, resume once"]
    S --> B["Already starting/resuming: observe transition; no duplicate write"]
    S --> E["Deleting / failure / denied: no automatic write; recovery UI"]
    T --> U
    A --> P["Observe lifecycle progress"]
    U --> P
    B --> P
    P --> R
    R --> C["Create or reopen selected native chat session"]
    C --> D["Render DSH lite view"]
    D --> L["Later suspension / absence"]
    L --> M["Explicit Resume / Start button; no automatic restart"]
    M --> P
```

Much of the existing lifecycle logic is in [AgentWorkspacePage.tsx](../../../magda-web-client/src/Components/Settings/AgentWorkspacePage.tsx). Consider extracting reusable logic into a hook/controller (e.g. `useAgentWorkspace()`) and reusable lifecycle components. Both the Settings page and drawer can use [AgentWorkspaceApis.ts](../../../magda-web-client/src/api-clients/AgentWorkspaceApis.ts). Keep backend lifecycle authoritative, deduplicate where practical and avoid changing behaviour of the Settings page. Reuse existing polling/visibility handling (at original inspection, 10 seconds for stable READY and two seconds during transitions or active skill sync).

### 7A. Automatic preparation on deliberate drawer opening

**Decision:** Automatically prepare the workspace in response to a user action; never automatically keep it alive. The transition from a closed drawer to an open drawer, caused by clicking the eligible Chat to Magda launcher, is the sole implicit start/resume trigger. This supersedes the earlier optional explicit-start/resume UX and the initial implementation in [PR #4060](https://github.com/magda-io/magda/pull/4060). Ordinary Settings Agent Workspace retains its explicit lifecycle controls, and the legacy WebGPU chatbot is unchanged.

| Lifecycle state | Initial opening preparation | Later while the same drawer remains open |
| --- | --- | --- |
| ABSENT | Automatically start once | Explicit Start button; never recreate automatically |
| SUSPENDED | Automatically resume once | Explicit Resume button; never resume automatically |
| READY | Reuse immediately; consume opening intent without a lifecycle write | Continue existing runtime |
| Allocating / bootstrapping / resuming (existing operation) | Observe progress; consume opening intent without starting another operation | Observe progress |
| SUSPENDING | Observe progress; if this was the initial status, resume once after confirmed SUSPENDED while the same opening intent is valid | Let suspension complete; show Resume |
| DELETING / destructive transition | Observe status; invalidate opening intent; do not recreate when ABSENT | Observe status; explicit Start if allowed once ABSENT |
| FAILED / DEGRADED / status request or mutation error | Clear opening intent; meaningful error/recovery UI | No automatic retry; explicit recovery |
| Access denied / revoked / logout | Invalidate opening intent and use existing access/logout behaviour | Same; do not recreate or resume |

An opening intent is per deliberate closed-to-open interaction, not per status update, React mount/effect execution, render, route, tab visibility, polling tick, resize or iframe reconnect. A genuine close followed by a new launcher click creates a new intent. Opening an already-open drawer (including repeated clicks) does not. Once the initial preparation is satisfied (READY or existing provisioning), a start/resume is dispatched, or the intent is invalidated, it cannot be reused by subsequent lifecycle transitions. The initial SUSPENDING exception permits waiting for that specific transition, not a recurring state-driven resume loop. If the transition becomes deleting, failed, denied or otherwise unsafe, invalidate the intent. In particular, observing ABSENT after deletion must never trigger automatic provisioning using an old opening intent.

For normal initial start/resume, replace the extra Start/Resume button with a loading/progress view (e.g. **Preparing your assistant…** or **Resuming your conversation…**). Keep the existing title/close control, disabled session-dependent toolbar actions, accessible progress/status, existing model-access/skill-sync warnings and useful lifecycle details. Reuse READY workspace and restore the remembered session after resume; no new chat merely because the workspace was suspended. Inform users that this uses their private shared workspace and configured server-side model, that workspace resources/charges may apply, and that logout destroys local workspace state. Retain this information in appropriate first-use/progress guidance and user/deployment documentation; opening must not submit a prompt or initiate inference by itself.

If the workspace suspends later while the drawer is still open (including because the browser was hidden/inactive), display the existing suspended-state explanation and **Resume Agent Workspace** action, as in #4060. Resume is now an explicit user decision. If the workspace is later absent, show an explicit Start action if authorised. A failed start/resume displays a meaningful error and a user-activated Retry/appropriate recovery action; Retry may refresh status and request one new preparation attempt, not blindly repeat a POST with an unknown outcome. No automatic error retry or restart loop. Preserve the selected session where it still exists; respect existing stale-session/recovery rules after destructive operations.

### 7B. Suggested implementation against #4060

The current implementation already separates the intentionally opened [AgentChatLauncher.tsx](https://github.com/magda-io/magda/blob/4442a9a39f607a61fece17333a05a90d985cbe68/magda-web-client/src/Components/Chatbot/AgentChatLauncher.tsx), [AgentChatBox.tsx](https://github.com/magda-io/magda/blob/4442a9a39f607a61fece17333a05a90d985cbe68/magda-web-client/src/Components/Chatbot/AgentChatBox.tsx) and [useAgentWorkspace.ts](https://github.com/magda-io/magda/blob/4442a9a39f607a61fece17333a05a90d985cbe68/magda-web-client/src/Components/Settings/useAgentWorkspace.ts). The launcher mounts the drawer only when opened; the drawer currently offers explicit Start and Resume buttons; the shared controller already has request generations, a mutation-pending guard, status polling and unmount invalidation. Reuse these seams.

- Keep the automatic preparation policy specific to the chatbot surface; do not change default behaviour of the shared lifecycle hook for the Settings page. Prefer an opening-scoped intent/token or equivalent guarded state machine; exact implementation is up to the implementer. Consume the intent before dispatching the mutation, not after the promise resolves. Use current confirmed authorised status, not cached or stale status after a user or workspace change.
- Prevent duplicates from repeated clicks, rerenders, React Strict Mode/effect replay, status refresh races, simultaneous surfaces/tabs, and polling/visibility events. Keep existing single-flight and request-generation guards; the manager remains authoritative for per-user resources and concurrent lifecycle operations. Reconcile status if a concurrent client starts/resumes first. No second start/resume for the same opening when an existing operation is already progressing.
- Invalidate pending preparation on drawer close, unmount, handoff, unsupported navigation, user change, logout, revocation or destructive lifecycle transition. Ignore late status responses and never dispatch a new write after invalidation. Closing while an already-dispatched start/resume request is in flight is not a promise to cancel the backend operation; do not send a destructive compensating action or reconnect a closed drawer. Existing backend inactivity/cleanup policy governs the resulting workspace.
- No changes to backend inactivity, foreground activity, disconnect grace, auth, model policy or resource allocation. A visible open drawer does not imply permission to indefinitely recover a workspace; polling and visibility changes may observe state but cannot manufacture opening intents. Preserve existing explicit resume/start behaviour after later suspension/absence and after failures.
- Update the user/deployment guidance and regression tests in #4060 to reflect this UX rather than describing explicit initial start/resume. No DSH, Agent Manager or Helm change is expected for this refinement; verify against actual implementation and backend contracts.

No workspace should be provisioned simply by visiting a catalogue page with a launcher. Continue surfacing meaningful lifecycle/recovery states, keep existing resource and permission rules, and do not introduce destructive controls into the lite drawer.

## 8. Important architectural considerations

### 8A. Drawer closing, navigation and resource management

[webSocketActivity.ts](../../../magda-agent-manager/src/webSocketActivity.ts) tracks foreground agent activity, multiple connection owners and disconnect grace; [runtimeProxy.ts](../../../magda-agent-manager/src/runtimeProxy.ts) handles forwarding and activity. Reuse the current lifecycle/resource-management rules. Closing a drawer must never terminate the entire workspace.

| User action | Expected behaviour |
| --- | --- |
| Enter/exit drawer full screen or resize browser | Keep iframe, session, draft, right preview and connection intact; return to the normal responsive width on exit |
| Open in Agent Workspace | Handoff the same session to the full view; no new session or sandbox; qualify reconnect and active-turn behaviour |
| Close drawer while idle | Disconnect embedded runtime and invalidate any unused opening preparation intent |
| Workspace suspends after opening preparation | Show explicit Resume; no automatic wake-up or extension of inactivity lifetime |
| Close drawer while agent is running | Warn and offer to continue viewing or close; explicit stop may be offered if supported |
| Reopen drawer | New deliberate opening intent; automatically start/resume if necessary and restore the previous chat session when available |
| New chat | Start a fresh session |
| Navigate to another supported catalogue page (including clicking an agent link in Stage 2) | Keep drawer, iframe, live session and preview intact; update current page context in Stage 2 |
| Close browser tab | Existing disconnection and inactivity rules apply |
| Sign out | Existing destructive workspace cleanup applies |

Do not keep a hidden iframe connected indefinitely; an intentionally closed drawer is not an active foreground client. A genuine active connection in another tab may legitimately renew activity. Closing/disconnecting is **not necessarily cancellation** of the underlying agent turn: test actual behaviour, explain consequences to the user and avoid implying an immediate stop. Never silently reconnect a deliberately closed drawer. Preserve drafts across close/reopen where supported, and verify actual reconnect and active-turn behaviour in a real browser.

### 8B. Concurrent use of Chat to Magda and Agent Workspace

Backend architecture supports multiple sessions and browser connections, but the pinned DSH navigation service persists selected session identity under:

```ts
persist: { name: 'dsh.sessions.current' }
```

Both views are same-origin, so shared persisted selection could cause interference, especially on reload/restoration. Keep embedded selection independent of ordinary UI restoration, scoped to the correct user and workspace instance. Coordinate session selection and startup readiness, and validate stale IDs. Test multiple tabs and simultaneous drawer/full workspace use; do not assume simultaneous writers to the same session are supported. The existing DSH session state, files and security semantics remain authoritative.

### 8C. Avoid iframe remounting during full-screen toggle or resize

The current ChatBox uses separate `Small` and `Medium` responsive drawer component trees. For an agent iframe, crossing a responsive breakpoint must not remount or reparent the runtime. Use one stable drawer/iframe and change only its dimensions. Preserve iframe identity, source, ongoing WebSocket connection, current session, composer draft and previews when entering/exiting full screen and while resizing. Keep the same lite mode even when expanded. Use a keyboard-accessible toggle with a clear Full screen/Exit full screen accessible name and tooltip; restore focus and background scroll behaviour. Keep the close control available and avoid conflicting with native DSH preview shortcuts. No separate route or browser Fullscreen API is required. Use stable route-level ownership so supported catalogue SPA navigation preserves the mounted drawer and iframe; Stage 2 adds the catalogue-link activation bridge and context updates described in section 6. The continuity principle is now implemented for the full Settings workspace in [PR #4057](https://github.com/magda-io/magda/pull/4057) (merged into `next`, resolving #4050). Reuse its proven patterns rather than introducing an unrelated fullscreen mechanism.

#### Leverage the implemented full-screen workspace (#4057)

- **Toolbar and state:** [AgentWorkspacePage.tsx](../../../magda-web-client/src/Components/Settings/AgentWorkspacePage.tsx) uses `MdFullscreen` / `MdFullscreenExit` from `react-icons/md`, a neutral RSuite ghost button, `aria-pressed`, and local React state derived from workspace readiness. Reuse these icons and the state pattern for the icon-only drawer toggle, with accessible name and tooltip. Normal drawer mode is the initial/default state; reset expansion when the drawer closes/unmounts or the workspace leaves READY (the mobile responsive width may still fill the viewport). No saved fullscreen preference or additional Escape shortcut is required. Toggling must not trigger lifecycle requests or change normal polling.
- **Layout:** [AgentWorkspacePage.scss](../../../magda-web-client/src/Components/Settings/AgentWorkspacePage.scss) expands its existing main element with CSS (`position: fixed; inset: 0`) rather than reparenting the iframe. It keeps notices accessible, stays below RSuite modals (1000 vs 1050) and removes restrictive minimum heights; a 320px runtime minimum with outer scrolling is its short-screen fallback. For the chatbot, prefer the existing RSuite Drawer sizing mechanism (one mounted drawer, normal responsive width vs full width) or a CSS modifier on that same drawer. Do not copy the Settings-specific selectors, z-index or minimum heights verbatim; qualify the drawer's own stacking context, available height, toolbar wrapping, warnings, composer and native DSH right preview. Keep the underlying catalogue backdrop/modal semantics intact.
- **Accessibility and modal isolation:** [useDocumentIsolation.ts](../../../magda-web-client/src/Components/Settings/useDocumentIsolation.ts) is a potentially reusable hook: it walks ancestor siblings, saves and applies `inert` / `aria-hidden`, locks document scrolling, then restores prior attributes and focus on exit/unmount. It deliberately leaves subsequently added portal nodes alone so RSuite confirmation modals stay usable. The chatbot already uses an RSuite Drawer (a modal/portal), unlike the inline Settings workspace. First inspect the actual Drawer's existing focus enforcement, backdrop, accessibility and scroll management. If sufficient, use those instead of adding a second isolation layer; otherwise consider extracting/adapting the hook into shared frontend code. Do not invoke the current hook blindly on top of Drawer management: it can hide an existing backdrop/portal, snapshot and restore state owned by another overlay, and its single scroll-lock class is not reference-counted. If sharing is needed, make ownership and nested overlays safe and preserve correct Settings behaviour. Closing a confirmation dialog should return focus to the drawer, not the catalogue; exiting fullscreen restores normal drawer focus/scroll behaviour, whereas closing the drawer restores focus to its launcher.
- **Regression patterns:** [AgentWorkspacePage.test.tsx](../../../magda-web-client/src/Components/Settings/AgentWorkspacePage.test.tsx) tests label/icon/state, identical iframe DOM node and source across repeated toggles, no toggle-triggered lifecycle calls and reset when leaving READY. [useDocumentIsolation.test.tsx](../../../magda-web-client/src/Components/Settings/useDocumentIsolation.test.tsx) tests original attribute preservation, scroll/focus restoration, unmount and later-created portals. Adapt relevant tests to the actual agent drawer, rather than asserting the Settings page's CSS classes.
- **Browser qualification:** #4057 reports Playwright against local minikube: a 40-second agent shell command with an unsent composer draft survived five fullscreen toggles, with the same iframe and no internal navigation, no lifecycle writes, working confirmation modal, correct isolation/focus restoration and visible composer at 1024×640. Repeat comparable checks for the chatbot, including native preview open and preview-only layouts, a viewport breakpoint, nested dialogs/approvals, drawer close/reopen and lifecycle exit. The Settings test results establish the pattern, not proof that RSuite drawer expansion or same-session handoff already works.

The merged feature does not implement DSH lite layout, explicit session selection, handoff to the full workspace or shared lifecycle extraction. These remain Stage 1 work. A common fullscreen component is optional; avoid refactoring the working Settings page solely for abstract reuse if the two surfaces need different overlay/layout handling.

### 8D. Access control, deployment configuration and compatibility

| Aspect | Existing WebGPU chatbot | Agent Workspace chatbot |
| --- | --- | --- |
| Inference | Browser-local WebGPU/WebLLM | Deployment-configured LLM provider |
| Browser requirement | Chrome and compatible extension | No WebLLM extension requirement |
| Login | Not inherently required by legacy launcher | Authenticated user |
| Workspace permission | Not required | `agentWorkspace/access` |
| Model access | Local model | Existing LLM access profile and policy |
| Runtime resources | No Agent Workspace sandbox for inference | One shared per-user sandbox/PVC |
| External LLM provider inference charges | None | Applicable according to configured provider/model |

Keep existing `enableChatbot` as master switch and add an opt-in Helm boolean. Suggested configuration (relative to the magda-core chart; adjust path/name to existing umbrella chart conventions):

```yaml
magda-core:
  web-server:
    enableChatbot: true
    useAgentWorkspaceForChatbot: false
```

Expose the flag through web-server runtime configuration. `global.agentWorkspace.enabled` remains authoritative for Agent Workspace.

| enableChatbot | New flag | Agent Workspace enabled | Behaviour |
| --- | --- | --- | --- |
| false | any | any | No launcher |
| true | false or omitted | any | Existing WebGPU chatbot, unchanged |
| true | true | true | Agent Workspace-backed chatbot for authorised users |
| true | true | false | Documented legacy fallback with operator warning, or clear Helm validation error; choose and test during implementation |

The new flag defaults to false and selects the implementation deployment-wide, not per user. Preserve old Chrome checks, local inference, context awareness and anonymous access where currently supported. In agent mode, reuse existing user/feature permission gating and model-access guidance; suggest hiding the launcher for users without workspace access or presenting an explicit access-required state. Backend authorisation and revocation are unchanged; UI gating is not a security boundary. Do not silently fall back to a different inference/privacy model after individual access or runtime failure. Document model-provider processing and cost/resource implications, defaults and upgrade/rollback. See [legacy chatbot documentation](../../docs/magda-chatbot-intro.md) and [LLM Services architecture](../../docs/architecture/llm-services.md).

## 9. Delivery and verification

### Stage 1 — Agent Workspace-powered chatbot ([#4053](https://github.com/magda-io/magda/issues/4053))

Deliver the deployment selector and backwards-compatible legacy mode; reuse the launcher/drawer; share workspace lifecycle; implement the stable lite iframe, native session creation/reopening, responsive default width, full-screen toggle and same-session handoff to the full workspace. All three toolbar actions are included in Stage 1. Qualify embedding, native right preview, left-sidebar removal, lifecycle, access, session identity and activity before Stage 2. Automatic page context is not required in this stage.

Acceptance criteria:

- [ ] Helm/config tests cover master off, legacy default, agent opt-in, inconsistent combinations and upgrade/rollback; WebGPU mode remains unchanged.
- [ ] Agent-mode launcher uses existing access and model restrictions, no Chrome extension requirement; no implicit legacy fallback for user-level failures.
- [ ] No sandbox starts before intentional open; READY reused with zero lifecycle writes; initial ABSENT/SUSPENDED automatically starts/resumes once without a second click; no extra sandbox/PVC/key. Initial SUSPENDING waits and resumes once only if the opening intent remains valid; existing provisioning is observed without duplicate writes.
- [ ] After initial preparation, later SUSPENDED/ABSENT shows explicit Resume/Start; no automatic mutation from polling, visibility, navigation, resize, reconnection or repeated renders/effect replay. Explicit Resume and deliberate close/reopen recover the same session where available.
- [ ] Closing/handoff/logout/user change/revocation or destructive lifecycle transition invalidates pending preparation; late status responses, deletion followed by ABSENT and close during a pending start/resume cannot trigger unwanted writes/reconnection. Failed operations show explicit recovery without an automatic retry loop. Test normal Settings page's unchanged manual controls and legacy WebGPU behaviour.
- [ ] Add focused frontend regressions for opening-intent consumption, concurrent/status races and recovery; extend #4060's real browser qualification for automatic initial preparation and subsequent suspension while the drawer remains open. Use disposable test workspaces for destructive checks rather than risking existing user files.
- [ ] Agent drawer has close/title and exactly three toolbar actions (Open in Agent Workspace, + New Chat, icon-only Full screen/Exit full screen); no Small/Large selector. Normal width is responsive, full screen fills the browser viewport and exit restores normal width. Legacy size controls unchanged.
- [ ] Zero-width left navigation at every width, including full screen; native DSH conversation, right preview open/collapse/fullscreen, tab switching, tools/approvals, attachments and previews functional, including narrow preview-only mode.
- [ ] Same iframe and source across full-screen toggles, browser resize and breakpoints; active turn, connection, draft, session and preview state preserved. Keyboard/focus, scrolling and responsive controls work.
- [ ] Adapt #4057's real-browser regression: repeated expansion during an active agent turn with an unsent draft, no iframe navigation or toggle-triggered lifecycle requests, correct icon/state and recovery on leaving READY, usable native preview and composer at 1024×640 and narrow widths, usable nested dialogs and correct focus/scroll restoration. Verify no conflict with RSuite Drawer modal management; preserve legacy WebGPU and full Settings workspace behaviour.
- [ ] Supported catalogue SPA navigation (search to dataset, dataset to dataset, distribution and Back/Forward) keeps the same open drawer/iframe, session, draft, preview and connection, including during active work. No link bridge or page context required until Stage 2.
- [ ] New chat/reopen work with full history, concurrent views and stale IDs; no selection interference or accidental blank reuse.
- [ ] Open in Agent Workspace selects the existing session and files/history; no extra sandbox/session, duplicate prompt or indefinite hidden activity. Verify running-turn handoff, overlapping writers, stale IDs and revoked access.
- [ ] Close and unmount disconnect as intended; active-turn warning, foreground renewal, disconnect grace, suspend/reset/terminate/revocation/logout behaviour verified.
- [ ] Add unit/integration/browser tests and update deployment/user documentation.

### Stage 2 — Context-aware catalogue assistant ([#4054](https://github.com/magda-io/magda/issues/4054))

Depends on Stage 1. Add accurate current-page context and optional draft-prefill shortcuts. Preserve existing mode selection, lifecycle, native preview, full-screen toggle and same-session handoff delivered in Stage 1.

Acceptance criteria:

- [ ] Context is correct for dataset, distribution, organisation and search pages; absent/minimal elsewhere, with stale/racing context handled.
- [ ] Agent guidance produces clickable app-relative links using actual authorised catalogue IDs; a user click navigates the parent SPA without closing, reloading or reconnecting the existing drawer/iframe. Test multiple candidates, dataset/distribution links, `/search?q=water` and encoded multi-word queries, full-screen lite mode and normal native file/external links. Verify the same stored catalogue link in ordinary Agent Workspace opens a separate tab/window via the resolved Magda URL without navigating or reconnecting the Settings workspace; native file/external links remain unchanged in both modes.
- [ ] Clicking a dataset link followed immediately by “Tell me more about this dataset” uses the new route context; test rapid navigation, Back/Forward, failed/denied records, delayed metadata and unchanged in-flight turn context. Test transitions from dataset to search (clear prior dataset/distribution context and use the new query), search refinements and search to dataset, all with the same open drawer.
- [ ] Navigation intent is restricted to validated user-activated catalogue destinations; malformed, cross-origin, traversal, reserved API/admin/mutation routes and unsolicited navigation requests are rejected; existing permission checks remain authoritative.
- [ ] Use the native coding-agent analysis and file preview capabilities; no dependency on or changes to SQLConsole or parity port of legacy WebGPU tools.
- [ ] Follow-up turns use the correct context snapshot; no automatic execution or unsafe disclosure; users can understand the referenced context.
- [ ] Agent resolves data through authorised APIs/tools; normal approvals remain and unauthorised data access is denied.
- [ ] Stage 1 same-session handoff remains correct when page context is present, without duplicate prompts or stale context; ordinary Workspace receives/accepts no live catalogue context and does not inject the previous drawer's page as current context. The same historical links remain usable with the destination surface's activation policy. Reopening lite mode uses the current parent route, and concurrent views/in-flight turns remain isolated.
- [ ] Legacy WebGPU mode and Stage 1 responsive/lifecycle behaviour remain unchanged; context protocol rejects invalid messages/origins/sources.
- [ ] Add appropriate regression coverage and update user/operator docs.

## 10. Complexity and open decisions

Reusing the launcher, drawer and iframe should be straightforward. Removing multiple selectable widths reduces Magda-owned layout state; the single full-screen toggle can use the existing drawer size capability. Moving same-session handoff to Stage 1 adds qualification work there. The greater engineering work lies in shared lifecycle, explicit session selection, reliable sidebar-free embedding, contextual integration and concurrent-client/resource behaviour. The original source-based rough estimates were 1–2 engineering days for a basic prototype and 4–7 for a production-ready implementation; these are not measured commitments. Significant Agent Manager, Kubernetes provisioning, OPA, database or LLM Services changes are not expected, but qualification may reveal required adjustments. A focused DSH fork update may be appropriate.

Open decisions include the exact Helm key and inconsistent-config policy, the supported embed/layout seam, the initial blank-session strategy, session identity storage and handoff transport, normal responsive drawer width and toolbar wrapping, and context representation. Keep implementation choices flexible, but treat backwards compatibility, per-user resource identity, authorisation, visible session continuity and bounded resource usage as requirements.

This proposal belongs under the open [Agent Workspace designs](./README.md). Once implemented, reconcile maintained architecture, deployment, user documentation and tests, and archive or remove superseded proposal material according to that directory's conventions.
