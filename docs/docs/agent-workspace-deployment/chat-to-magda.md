# Chat to Magda: selecting and operating the agent-backed mode

Chat to Magda has two deployment-wide implementations. **Browser-local WebGPU/WebLLM remains the default implementation** when the chatbot is enabled. Agent Workspace mode is a separate, explicit opt-in on `next` for MAGDA v8; it is not an automatic upgrade to existing installations. The master switch still defaults to off.

This guide supplements the [Agent Workspace deployment guide](<../agent-workspace-deployment.md>), [Workspace user guide](<../agent-workspace-user-guide.md>) and [legacy chatbot introduction](<../magda-chatbot-intro.md>).

## Settings and authoritative feature flag

Values below are relative to the **magda-core chart**:

```yaml
global:
  agentWorkspace:
    enabled: true
  llmServices:
    enabled: true

web-server:
  enableChatbot: true
  useAgentWorkspaceForChatbot: true
```

When installing the `magda` umbrella chart, nest `web-server` beneath `magda-core`; when installing `local-deployment`, nest it beneath `magda.magda-core`. Set `global` at the installation's global values level, following the existing [chart hierarchy](<./helm-configuration.md>). Use YAML booleans, not quoted strings.

| `web-server.enableChatbot` | `web-server.useAgentWorkspaceForChatbot` | `global.agentWorkspace.enabled` | Result |
| --- | --- | --- | --- |
| `false` (default) | any boolean | any | No Chat to Magda launcher. The selector is inert. |
| `true` | `false` or omitted (default) | any | Legacy browser-local WebGPU/WebLLM chatbot, unchanged. |
| `true` | `true` | `true` | Agent Workspace-backed Chat to Magda, subject to normal account, workspace and model access. |
| `true` | `true` | `false` or omitted | **Helm rendering fails** with a message naming the required global flag and the legacy-mode alternative. Nothing silently falls back. |

`global.agentWorkspace.enabled` remains authoritative. The web-server chart derives `featureFlags.agentWorkspace` from it; overriding the local `web-server.featureFlags.agentWorkspace` cannot bypass a disabled global flag. Agent Workspace still requires its existing LLM Services configuration, provider credentials, access policies, network policy and storage. The chatbot selector does not provision a second backend, model-provider configuration, sandbox, PVC or managed key, and does not enable independent LLM Services settings for you.

The existing web-server configuration pipeline publishes the top-level boolean `useAgentWorkspaceForChatbot`, together with `enableChatbot` and `featureFlags.agentWorkspace`, in `window.magda_server_config` through `/server-config.js` under the UI mount. The ConfigMap checksum on the web Deployment changes when the selector changes, so Helm rolls the web-server to pick it up. Already loaded browser applications must reload to receive a changed runtime configuration; do not treat a values change as a way to immediately disconnect every existing client.

For non-Helm deployments, the web-server accepts `useAgentWorkspaceForChatbot` as a JSON config property or boolean CLI option, defaulting to `false`. Set `featureFlags.agentWorkspace: true` in that same runtime config only when the backend is actually enabled. Startup rejects `enableChatbot=true` plus `useAgentWorkspaceForChatbot=true` unless that existing feature flag is boolean `true`, before opening the listener. It cannot independently verify the health of a separately deployed Agent Manager.

## Access and legacy compatibility

- The launcher is hidden for accounts without `agentWorkspace/access` (for example, grant the **Agent Workspace Users** role); unlike legacy mode, there is no anonymous use.
- Signed-out visitors see **Sign in to Chat to Magda** in the launcher's place, on the same pages. Set `web-server.showChatbotSignInButton: false` (default `true`; non-Helm: the same JSON config property or boolean CLI option) to show them nothing, for example where only a few staff have access. The button opens the sign-in page; the auth plugin returns the visitor to `/sign-in-redirect/chat-to-magda`, which checks Workspace access and LLM model access (`GET /api/v0/llm/v1/models`). With both, it returns to the page the visitor was on; otherwise it names what is missing, shows the LLM Services `noAccessHelp` text when model access is missing, and asks them to contact the system administrator. It never opens the drawer, so signing in starts no Workspace. That landing route returns only to a page where the launcher appears, on this site; unlike `/sign-in-redirect` it accepts no external URL, so `global.authPluginAllowedExternalRedirectDomains` does not apply to it. Password and redirect-based (IDP) auth plugins honour the return; QR-code sign-in returns to the plugin's default landing page.
- Agent mode requires a signed-in account with `agentWorkspace/access` and the existing LLM access profile/model policy. UI visibility is a convenience, not an authorization boundary; the existing Agent Manager, dataset APIs and LLM Services enforce access and revocation.
- A denied account, unavailable model or failed runtime is **not** a reason to silently switch that user to browser-local inference. Fix the relevant authorization or runtime problem, or deliberately change the deployment selector.
- Agent mode does not require the WebLLM Chrome extension or a browser-local model download. It uses the native coding agent, authorized `mgd` catalogue access, files, tools and previews. It does not depend on SQLConsole or port the legacy WebGPU analysis tools.
- With the selector false or omitted, retain the legacy Chrome/WebGPU and extension/version checks, local model execution, supported anonymous use, page-context behavior and existing size controls. Preserve any custom `llmExtensionId`, `llmExtensionRequiredVer` and `llmExtensionInstallationUrl` values. The legacy hybrid-search requirement remains a legacy-mode prerequisite.
- Merely visiting a catalogue page or rendering its launcher performs no workspace lifecycle request, provisioning or inference. Clicking an eligible **Chat to Magda** launcher to open a closed drawer is a one-time request to prepare the assistant: check current authorised state, automatically start an ABSENT workspace or resume a SUSPENDED workspace once, or reuse READY with zero lifecycle writes. Show progress rather than requiring a second Start/Resume click. Opening the drawer never submits a prompt or initiates inference by itself. Ordinary Settings Workspace retains its manual Start/Resume controls.

## One-time opening preparation, not automatic keepalive

The opening request belongs to the deliberate closed-to-open launcher interaction, not to a render, mount/effect replay or status update. Repeated clicks while already open do not create another request. After the request is satisfied, consumed before a mutation is dispatched, or invalidated, that same opening cannot start/resume again.

| Confirmed state on initial open | Opening behavior | If seen later while the same drawer remains open |
| --- | --- | --- |
| `READY` | Reuse immediately; consume the opening request with zero lifecycle writes. | Continue the existing runtime. |
| `ABSENT` | Consume the request and start once. | Show an explicit Start action; never recreate automatically. |
| `SUSPENDED` | Consume the request and resume once, restoring the remembered chat if still valid. | Show the suspended explanation and explicit **Resume conversation** action. |
| `ALLOCATING`, `BOOTSTRAPPING` or `RESUMING` | Observe the existing operation and consume the request; do not send a duplicate write. | Observe progress. |
| `SUSPENDING` | Only when this is the initial state, wait for confirmed `SUSPENDED` and resume once while the same opening request is still valid. | Let suspension complete and show explicit Resume; do not wake it automatically. |
| `DELETING` or another destructive transition | Invalidate the opening request and observe status; do not automatically recreate when it reaches `ABSENT`. | Show appropriate explicit recovery once allowed. |
| `FAILED`, `DEGRADED`, status-request/mutation error, denied or revoked access | Invalidate the opening request and show meaningful error/access/recovery guidance; no automatic retry. | Require user-activated recovery; never silently change inference mode. |

Closing, unmounting, handoff, unsupported navigation, user change or logout also invalidates pending opening preparation. Late responses must not cause a new write or reconnect a closed drawer. Closing while a start/resume request is already in flight does **not** promise cancellation of that backend operation and must not trigger destructive compensation; existing inactivity/cleanup policy applies.

A genuine close followed by a new launcher click creates a new opening request. Keeping the drawer open, polling, returning to a hidden tab, navigating supported catalogue pages, resizing, fullscreen toggling or reconnecting the iframe does not. Later suspension/absence therefore needs the visible Resume/Start button, not automatic keepalive. After an uncertain mutation outcome, a user-activated Retry should reconcile current status before requesting one new preparation attempt, rather than blindly repeating the POST. Settings' manual lifecycle controls and the legacy WebGPU chatbot are unchanged; this policy needs no separate backend, DSH or Helm setting.

During preparation/status, a secondary **About Magda Agent Workspace** information Message introduces four user-facing ideas: context-aware assistance, the shared workspace, automatic idle pause and explicit later resumption, and temporary workspace retention/sign-out cleanup. Keep this concise and feature-oriented rather than repeating technical model/provider/cost warnings. The user/deployment/security documentation retains those operational facts in full; simplifying everyday copy does not change processing, charging, retention or access policy. Keep accessible progress, lifecycle details, close control and existing model-access/skill-sync warnings visible; session-dependent toolbar controls remain unavailable until ready.

The chatbot lifecycle presentation uses one centered state-specific heading and either a Magda-blue indeterminate RSuite Loader for genuine work in progress or a pause/error icon for recovery. Resume uses concise restoration wording; suspension is described as pausing and deletion as removal without implying recreation. Later paused/absent states offer explicit **Resume conversation**/Start; only the lite action label changes, not the underlying resume operation or ordinary Settings controls. Supporting text and actions stay reachable on short/narrow screens; no invented percentages or ETAs. The secondary feature information retains the sign-out consequence: “Signing out removes your workspace, including its conversations and local files. Ask the agent to save important results as datasets in Magda before signing out.” This refers to existing authorised catalogue creation/publication and file-upload operations, with user confirmation and appropriate access settings; it does not mean necessarily making results public or merely writing another local workspace file. General workspace-file downloads are not implemented yet ([#4062](https://github.com/magda-io/magda/issues/4062)); this wording adds no new preservation UI or action. Useful sanitized backend diagnostics remain in error/warning Messages, with model-access and skill-sync notices preserved. A transient status error while a usable READY runtime remains mounted is an inline warning, not a reason to replace the iframe with a preparation screen. These are presentation/copy changes only: no additional lifecycle requests, automatic retries, keepalive or changes to the policy above.

## Privacy, processing and cost

The inference/privacy model changes deliberately when an operator opts in. In legacy mode, LLM inference runs on the user's device. That does not mean catalogue API requests, extension/model downloads or all network activity are offline. In agent mode, prompts, supplied page context, attachments and tool results can be processed by the deployment-configured model provider through existing LLM Services. Its provider may be remote or self-hosted. Apply your organization's data classification, provider retention, region, logging and consent policies; do not promise browser-only processing or that all processing stays inside Magda in agent mode.

On supported catalogue pages, a minimal validated page snapshot reaches that configured model whenever the page changes, even when the question is unrelated. There is no manual opt-out; a deployment that must prevent this transmission needs its own assessed control. Search terms (at most 256 characters, marked as entered in the search box or from a link) can be sensitive, and a crafted link can carry text intended for the model; see [security](<../architecture/agent-workspace-security.md#agent-backed-chatbot-context-and-processing-privacy>). Opening the drawer or navigating alone does not invoke the model.

Review model access profiles and usage metering before enabling the agent launcher for a broad audience. Provider inference can incur charges, and workspace compute, persistent storage, package/model downloads and network egress consume cluster resources. A deliberate launcher click can start/resume those workspace resources before the first message, but opening alone does not initiate inference. The drawer shares the user's existing workspace and quotas; it is not a free or isolated second allowance. A New Chat creates another conversation, not another sandbox, volume or billing account. See [LLM access and metering](<./llm-services.md>) and [packages and storage](<./packages-and-storage.md>).

## Sessions, closing and resource retention

The drawer is a lightweight view of the same per-user Agent Workspace used under Settings. Sessions, files, packages, caches, tools and skills are shared, under the same authorization and retention rules. It is not a separate privacy boundary or scratch workspace. Conversations are available from full Workspace history.

At the normal desktop width, a compact header has no visible drawer-title row: **Open in Agent Workspace**, **+ New Chat**, the icon-only Full screen/Exit full screen control and close share one row. The dialog retains the accessible name **Chat to Magda**, keyboard access, focus trapping and launcher-focus return. Controls adapt or wrap on narrow screens without hiding needed actions; a redundant expand action can be omitted when the drawer already fills the viewport. A blank lite conversation uses the existing Magda M mark with **Chat to Magda** and **Powered by Magda Agent Workspace**. Below it, **About Magda Agent Workspace** is collapsed by default and keyboard-accessible; all explanatory content sits inside it, including context awareness, the shared workspace, automatic idle pause and explicit later resumption and temporary retention/sign-out cleanup. No standalone context, infrastructure or cost warning appears outside that disclosure. Expanded help must reflow/scroll at short/narrow sizes without losing the composer. Once chatting begins, native session titles and Chat/Trajectory remain in control. The native composer, Standard mode selection, attachments and right preview are retained; ordinary Workspace keeps its existing Agent Workspace welcome and full navigation. Header/branding changes must not remount the runtime.

- **Open in Agent Workspace** hands off the selected conversation, rather than creating another session or workspace. **New Chat** starts a fresh conversation but shares workspace files and resources. Reopening the drawer restores its selected chat when it still exists. If it no longer does (for example after sign-out or a Workspace reset), the drawer starts a new chat, never another existing conversation; a chat archived while the drawer is open is reported.
- When the Workspace's connection is slow (for example the ingress or Agent Manager proxy under load) and the chat does not open within 60 seconds, the drawer keeps the remembered chat and says Agent Workspace is taking longer than usual to connect. **Retry** loads a fresh runtime frame, with a new connection, and reopens the same chat; the message links to Agent Workspace settings, where **Start New Workspace** stays behind its confirmation. The drawer never offers a reset. A Workspace on a runtime older than this behaviour reports the timeout as a missing chat and starts a new one.
- Entering/exiting full screen only changes presentation of the same lite view. It is not the handoff action or a new conversation. Native file/document preview controls are independent of that outer full-screen toggle.
- Closing the drawer disconnects its embedded runtime; it does not terminate the whole Workspace. An active turn requires a close warning. **Disconnecting is not a guarantee that the underlying task was cancelled** or that charges immediately stopped. Stop a turn explicitly if cancellation is intended, and verify the resulting state.
- Existing foreground-activity, disconnect grace, idle suspension and hard-deletion policies remain authoritative. Another genuinely active tab can keep the shared Workspace active. Neither a closed drawer nor changing the selector should be described as an immediate resource cleanup operation.
- Workspace reset, termination, logout and access revocation affect the shared resource, not just this drawer. Reset/termination/logout deliberately remove local sessions, files and unpublished local drafts according to existing cleanup semantics. Ask the agent to save important outputs as datasets in Magda first, through existing authorised catalogue operations and file uploads, with user confirmation and appropriate access settings.
- Multiple tabs can use different conversations in the same workspace; do not assume concurrent writers to **the same session** are safe. Coordinate active work before handoff or simultaneous use. Selected chat identity is distinct from the ordinary Workspace's last-selected session; saved/stale browser state is not authorization to reopen a session after identity changes or cleanup.

## Runtime versions

A claimed Workspace keeps its runtime image until it is reset (see [models](<./models.md>)), so after an upgrade a user's Workspace can be older than the web client. The Settings Workspace keeps working; a handed-off conversation may then need to be selected by hand. Chat to Magda shows that it needs a newer Workspace version instead of the drawer, and the user gets it with **Start New Workspace** (which deletes the Workspace's local files) or at the next sign-in. Plan upgrades accordingly before enabling the launcher.

## Page context and catalogue links

Agent mode includes current-page context and recognized catalogue-link handling as well as the native drawer and same-session handoff. Deploy the matching client/runtime images; setting a configuration flag does not add these capabilities to an older runtime. Release qualification must verify their integration, not just that the flag renders correctly. Merely browsing the catalogue does not send a prompt or start model work.

- On a supported page, the record identifiers, canonical page URL (built from the trusted catalogue origin and UI basename) and allowlisted search `q` go with the next message as a separate **Current Magda catalogue page** context message (shown in the Trajectory tab), never inside the user's message, and only when the page changed. Other query parameters, result lists, page HTML and credentials are never sent. The [architecture](<../architecture/agent-workspace.md#full-workspace-and-chat-to-magda-surfaces>) describes the message rules.
- The agent uses the page only for references such as “this dataset,” “this file” and “these results,” names the record it used, and clarifies ambiguity. Explicit instructions, named datasets, files and URLs take precedence; “Explain random forest” is answered independently.
- Supported catalogue SPA navigation, including Back/Forward, keeps the current chat, iframe, draft and previews intact. At submission, the bridge reads the committed route, so a fast follow-up after a link click uses the new page; a page with no context records that no page applies rather than keeping the previous record.
- In Chat to Magda, deliberately activating a recognized catalogue dataset/search link navigates the **parent catalogue SPA** without replacing the chat. Only validated read-oriented routes are accepted; a model response must not navigate the parent automatically. Search links describe a query, not a saved result snapshot or a promise of the same ordering/results as the agent's search.
- In the ordinary Settings Workspace, the **same stored catalogue link** opens the resolved catalogue destination in a **separate browser tab/window**, preserving the Workspace. External web links and native local-file previews retain their own behavior in both surfaces. Browser settings determine tab/window choice; modifier-click behavior should be qualified separately.
- Ordinary Settings Workspace never adds page context. After a handoff, its next message records that no page applies, so give explicit IDs or URLs.
- Expanding either surface to full screen does not change its mode, link policy or context policy. Context and link presentation do not bypass catalogue record permissions.

## Upgrade, rollback and incident response

1. **Upgrade safely:** leave `useAgentWorkspaceForChatbot` false or omit it to preserve existing inference and access behavior. Existing values files setting only `enableChatbot: true` continue to select legacy WebLLM even if Agent Workspace is enabled for Settings.
2. **Opt in deliberately:** configure and qualify the existing Workspace/LLM Services, provider processing and usage policy, grant an ordinary test account appropriate workspace and model access, then set both chatbot switches true. Validate the rendered chart and reload the browser to verify the runtime selector and intended launcher behavior. Keep the matching client/runtime images together.
3. **Return to legacy:** explicitly set `web-server.useAgentWorkspaceForChatbot: false` and retain `enableChatbot: true`, then upgrade/reload. Prefer an explicit false over deleting an override when using Helm `--reuse-values`, which can retain the old true value. Preserve the Chrome-extension settings needed by legacy users. This is a deliberate deployment-wide processing-model change, not a per-user error fallback.
4. **Hide both launchers:** set `web-server.enableChatbot: false`. This does not disable Settings Workspace, revoke credentials, cancel running turns or delete existing Workspace resources.
5. **Disable Agent Workspace separately:** first turn off the agent chatbot selector or its master switch, then follow existing Workspace drain/cleanup procedures before disabling the backend. Otherwise Helm intentionally fails the active invalid combination. Ask users to have the agent save important results as datasets in Magda before destructive cleanup, using their existing permissions, confirmation and chosen access settings.

Changing the selector does not migrate agent history into the WebLLM chatbot, erase agent history, or stop existing sessions. Rolling back application/runtime images is distinct from switching the selector; use the supported matching versions and independently review any storage/schema migration requirements. Reload existing browser tabs and verify they received the desired configuration rather than assuming a server rollout changed their mounted views.

## Verification and troubleshooting

Run from the repository root (requires installed workspace dependencies and Helm):

```sh
yarn workspace @magda/deploy test:chatbot-config
yarn workspace @magda/web-server test
```

The deployment suite renders the actual web-server chart and common helpers in an isolated temporary parent chart, with no cluster or unrelated chart downloads. It covers all eight boolean combinations, omitted/default values, authoritative global flags, invalid string selectors, custom legacy options, opt-in/rollback and Deployment checksum changes. Web-server tests cover CLI/config defaults, the matrix and startup rejection, and fetch the actual `/server-config.js` endpoint in off/legacy/agent/master-off configurations. These checks do not establish browser, provider or cluster qualification.

Use the [opt-in browser qualification runner](<../../../magda-web-client/test/README.md>) and maintained [opening-intent qualification cases](<../e2e-test-cases/agent-workspace.md#chat-to-magda-opening-intent-checks>) and [presentation/context cases](<../e2e-test-cases/agent-workspace.md#chat-to-magda-presentation-and-ambient-context-checks>) against the matching client/runtime deployment. Cover automatic initial preparation, later explicit recovery, native turns, continuity/context, handoff, mobile layout and confirmed close/reopen. The runner requires an existing authorised test account and can incur model charges; no credentials or deployment URLs are committed. Controlled lifecycle responses complement real-browser checks for error, destructive-transition and late-response races; do not risk an existing user's files to exercise cleanup.

Before rollout, verify ordinary-user access/denial; no launcher-only lifecycle request or inference; initial READY reuse with zero writes, ABSENT/SUSPENDED preparation once, initial SUSPENDING waiting and existing provisioning observation; opening-request invalidation and no automatic retry/recreation after errors or deletion; later explicit Resume/Start with no polling/visibility keepalive; and a fresh opening request only after a genuine close/reopen. Also check unchanged manual Settings controls, missing/denied model recovery without legacy fallback, no extra per-user PVC/key, same-session handoff, active-turn close behavior, shared cleanup and the context/link matrix above for the released client/runtime pair. Monitor provider usage and workspace activity during pilot use.

| Symptom | Operator check |
| --- | --- |
| Helm names `global.agentWorkspace.enabled=true` as required | Set that global flag and configure its dependencies, or explicitly select legacy/hide chatbot. A local feature-flag override is not the fix. |
| Non-Helm web-server exits with “Invalid chatbot configuration” | Supply boolean `featureFlags.agentWorkspace: true` only for an enabled backend, or set the selector/master false. |
| Runtime config still has the previous selector | Verify the effective chart nesting, ConfigMap and web Deployment rollout; reload the browser and inspect `/server-config.js` under the correct UI mount. |
| Workspace access/model access denied | Check sign-in, `agentWorkspace/access`, LLM access profile/model policy and backend state; do not enable a silent fallback. |
| Initial open shows preparation progress without a Start/Resume button | Expected: the launcher click authorises one automatic start/resume if needed. Check lifecycle/access errors if progress does not complete; opening itself must not initiate inference. |
| Drawer stays suspended after returning to an inactive tab | Expected after initial preparation: select **Resume conversation** deliberately. Visibility changes and polling do not renew opening preparation. |
| Workspace is recreated/resumed after deletion, an error or later idle suspension without a new user action | Investigate opening-request consumption/invalidation and stale responses. Do not increase inactivity timeouts to hide an automatic recovery loop. |
| Drawer says Agent Workspace is taking longer than usual to connect | The runtime WebSocket did not deliver the Workspace's sessions within 60 seconds. Check the ingress and Agent Manager runtime proxy (latency, WebSocket upgrade and timeouts) and the user's Sandbox pod. The user's chat is kept; **Retry** opens a new connection. A Workspace on an older runtime reports this as a missing chat and starts a new one. |
| Closing chat did not stop resource use | Check active tasks and other foreground connections, then existing disconnect-grace/idle policies. Closing is not cancellation or deletion. |
| A follow-up refers to the wrong dataset after handoff | Ordinary Workspace has no live page context; supply an explicit reference. In the drawer, investigate route/context revision handling instead of changing shared session state. |
