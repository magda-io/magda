# Agent Workspace architecture

## Status and scope

Agent Workspace is an opt-in Magda capability that gives each authorized user a
private, browser-based coding and data-analysis agent. The full surface embeds DeepSeek
Harness (DSH) Web under **Settings → Agent Workspace**, bundles the `mgd` CLI,
and connects the agent to Magda using the current user's authority. An independently
opt-in **Chat to Magda** drawer can expose the same runtime on catalogue pages;
the existing browser-local WebGPU chatbot remains the default chatbot implementation.

The feature is disabled by default with `global.agentWorkspace.enabled=false`.
Access requires the grantable `agentWorkspace/access` permission, which is
assigned through ordinary Magda roles (see [Workspace access](#workspace-access)).
It supports one current workspace per user.

## Architecture

![Agent Workspace architecture](./_resources/agent-workspace-architecture.png)

The browser uses same-origin Settings, lifecycle, DSH HTTP/WebSocket, and LLM
routes. Agent execution is isolated in a per-user Sandbox and PVC; model-provider
credentials remain in the Magda namespace.

### Components

- **Magda Web** exposes the feature-flagged Settings route to users whose
  `whoami` permissions include `agentWorkspace/access`, and renders
  lifecycle state. When ready, it embeds the runtime through
  `/api/v0/agent/runtime/` with DSH's native responsive sidebar, session history,
  Search, and collapse/expand navigation.
- **Agent Manager** is stateless. It authenticates the Gateway session through
  `whoami`, checks the `agentWorkspace/access` policy decision, manages Kubernetes resources,
  bootstraps the runtime, proxies DSH HTTP/WebSocket traffic, and reconciles idle
  workspaces.
- **Kubernetes Agent Sandbox** provides the per-user execution boundary. The
  qualified release is Kubernetes Agent Sandbox v1.0.4. The installation renders
  exactly one selected runc, gVisor, or Kata template and warm pool.
- **Agent Runtime** pins DSH, bundles `mgd`, Debian Python tooling, a
  digest-pinned `uv`, a pinned R with a shared build toolchain, and applies a
  deployment-owned Cordis profile. The workspace is mounted at `/data/workspace`;
  runtime configuration, DSH state, purpose-specific Python environments and R
  libraries, package caches and install temporaries are stored on the same
  per-user PVC.
- **LLM Services** independently authenticates the Magda user and allowlists
  deployment-selected model IDs before proxying to LiteLLM. Provider errors are
  sanitized at this boundary.
- **LiteLLM** holds the provider configuration. Provider credentials enter only
  through a Kubernetes Secret and are never sent to the browser or Sandbox.
- **Authorization API and DB migration** provide expiring system-managed API
  keys. These keys are private, hidden from public key lists, and immutable
  through public key-management routes.

### Full Workspace and Chat to Magda surfaces

`web-server.useAgentWorkspaceForChatbot` selects the agent-backed chatbot only when
`enableChatbot` and `global.agentWorkspace.enabled` are also enabled. Inconsistent
active combinations are rejected, not silently downgraded to browser-local inference.
See the [chatbot deployment guide](<../agent-workspace-deployment/chat-to-magda.md>)
for configuration, privacy, costs and rollback.

The full Settings view and lightweight drawer share a lifecycle controller and the
same existing Manager HTTP/WebSocket proxy, user identity and storage. Rendering a
launcher performs no lifecycle request, provisioning or inference. Only a deliberate
eligible closed-to-open launcher click creates the chatbot's one-time opening intent;
ordinary Settings retains its manual Start/Resume controls and the shared controller's
default manual behavior. Opening itself never submits a prompt or initiates inference.

Using current confirmed authorised status, initial `ABSENT` starts once and initial
`SUSPENDED` resumes once, consuming the intent **before** dispatch. Initial `READY`
reuses the workspace with zero lifecycle writes and consumes the intent. Observing an
existing `ALLOCATING`, `BOOTSTRAPPING` or `RESUMING` operation also consumes it without
a duplicate write. Only initial `SUSPENDING` may retain the same valid intent while
waiting for that specific transition to reach confirmed `SUSPENDED`, then resume once.
Show accessible preparation progress and existing warnings, not a redundant initial
Start/Resume click. Everyday help introduces context-aware assistance, the shared
workspace, automatic idle pause and explicit later resumption, and temporary
retention/sign-out cleanup. Keep detailed
model processing and provider/resource costs in user/operator/security documentation,
not repetitive welcome/loading warnings; these facts and policies remain unchanged.

`DELETING`/destructive transitions, `FAILED`, `DEGRADED`, status-request or mutation
errors, denied/revoked access, identity change and logout invalidate pending preparation.
Close, unmount, handoff and unsupported navigation do likewise. Request-generation,
lifetime and single-flight guards must reject stale responses and duplicate writes;
the Manager remains authoritative for concurrent operations and per-user resources.
An invalidated intent must never recreate a workspace when deletion later reaches
`ABSENT`. Closing during an already-dispatched mutation does not promise its cancellation,
justify a destructive compensating request or permit a closed drawer to reconnect.

This is preparation, not keepalive: later `SUSPENDED`/`ABSENT` requires explicit
Resume/Start (the lite resume button is labelled Resume conversation). Renders/effect
replay, polling, visibility, supported navigation, resizing,
fullscreen and iframe reconnect cannot create opening intents or automatic retries.
A genuine close followed by a new launcher click creates a fresh intent. User-activated
recovery after an uncertain result reconciles status before one new attempt, rather
than blindly repeating a POST. No DSH, backend inactivity/foreground/disconnect-grace,
authorization, model-policy, resource-allocation or Helm changes are needed for this
chat-specific policy. Closing or handing off disconnects the frame without terminating
the workspace; active tasks require confirmation, and disconnect must not be described
as guaranteed cancellation.

Legacy chatbot UI routes retain their original Switch/Route definitions in ChatBoxRoutes.
Agent UI visibility has its own simple React Router path list and read-only-view exclusions
in agentChatbotRoutes, independent of legacy route formats, page-context extraction and
strict untrusted catalogue-link validation. The agent launcher and navigation prompt use
that agent-only policy. One stable application-level agent host remains outside
interchangeable footer/error branches; legacy footer/error placement stays unchanged.
Route selection therefore does not create another agent owner or opening intent.

Magda owns the stable route-independent drawer, compact toolbar, lifecycle and
fullscreen dimensions. The normal desktop header has no separate visible title row:
Open in Agent Workspace, + New Chat, icon-only Full screen/Exit full screen and close
share one row; narrow layouts adapt without removing needed actions. The actual
dialog retains the accessible name Chat to Magda, keyboard access, focus trapping and
launcher-focus return. Presentation changes do not remount/reparent the runtime.

DSH owns native conversation, composer, mode selection, tools, approvals and right-hand
previews. Lite mode removes only the left navigation, including its collapsed rail.
Its native blank-session hero uses the existing Magda M mark, Chat to Magda heading
and Powered by Magda Agent Workspace subtitle. All explanatory copy is inside the
keyboard-accessible About Magda Agent Workspace disclosure, collapsed by default:
context-aware assistance, shared workspace, automatic idle pause with explicit later
resumption, and temporary workspace retention/sign-out cleanup. There is no always-visible context sentence,
cost warning or technical preamble outside it. Expanded help reflows/scrolls while
keeping the native composer reachable. Active conversations retain native session
titles and Chat/Trajectory. Branding is
scoped to the trusted lite mode, not session state or viewport width; ordinary
Workspace keeps its Agent Workspace welcome and navigation. Native session selection
is isolated from ordinary Workspace restoration. A per-user/tab session identity
drives fresh-chat, reopen and exact-session handoff through native session APIs,
without blank-session reuse or another sandbox/PVC/key.

The chatbot lifecycle body has one centered, accessible state-specific primary heading
and a Magda-blue indeterminate RSuite Loader only for genuine activity, or a pause/error
icon for recovery. Resume explains restoration of saved conversations/files; suspension
and deletion are accurately described, without fabricated progress or ETAs. Secondary
About Magda Agent Workspace information Messages use the same concise feature/lifecycle
ideas, including removal of local conversations/files on sign-out: “Signing out removes
your workspace, including its conversations and local files. Ask the agent to save
important results as datasets in Magda before signing out.” Preservation uses existing
authorised catalogue creation/publication and file-upload operations, with user confirmation
and appropriate access settings; it need not make a dataset public. Another local workspace
file is not durable preservation. General workspace-file downloads are not implemented yet
([#4062](https://github.com/magda-io/magda/issues/4062)); this wording introduces no new UI,
workflow or export endpoint. Sanitized error/warning Messages retain
actionable backend/model/skill diagnostics and deployment-required warnings. Short/narrow
screens keep recovery and close accessible. A transient status error with a usable READY
iframe stays an inline warning rather than causing a presentation-only disconnect. This
hierarchy changes neither the opening intent nor mutations, polling, retries or activity
policy; ordinary Workspace controls, branding and navigation are unchanged.

A managed client extension uses a versioned same-origin bridge with exact source
window, origin, nonce, session and message-schema checks. It exposes only session
operations, per-submission page context and validated catalogue navigation intents,
not credentials or arbitrary command execution.

**Page context.** Each lite submission requests an atomic snapshot of the committed
parent route: validated record identifiers, the canonical page URL and the allowlisted
search `q`, never raw page or record bodies, whole datasets, credentials or other query
parameters. The embedded client sends it as a separate block of the prompt, through
the DSH submission-preparer hook; the user's own text, the on-screen echo and the
queued-message editor never contain it. The Host plugin
[`@magda/dsh-page-context`](<../../../magda-agent-runtime/dsh-page-context/lib/page-context.js>)
removes the block in `agent/pre-step`, validates it again, and inserts a separate
`magda-page-context` snapshot message after the user's message, the same pattern DSH
uses for session references. The snapshot is labelled untrusted background data from
the web page, not an instruction from the user; values are JSON strings with `<` escaped,
so a value cannot close the framing tag. A snapshot is added only when the page differs
from the latest one still visible to the model; leaving a page for one without context
adds a single "no page" snapshot so an earlier record is not reused. A message sent from
ordinary Workspace carries no block and is treated the same way. The Chat view shows only
the user's message; the Trajectory view shows the snapshot as a context entry after it.

The context may reach the configured model with each changed page even when it is
irrelevant to the question; relevance guidance is not a non-transmission boundary, and
there is no manual opt-out (see [security](<./agent-workspace-security.md>)). The fixed
catalogue guidance tells the agent to use the page only to resolve references such as
"this dataset", to prefer explicit instructions, named datasets, files and URLs, to
answer unrelated questions independently, and to clarify ambiguity rather than guess.
Opening the drawer or navigating never submits a prompt or invokes the model.

Ordinary Workspace never registers the page-context preparer, including after handoff;
existing history and explicit references remain normal conversation content. Catalogue
Markdown links are recognised before file classification: user activation navigates the
parent SPA in lite mode, or opens a safely resolved separate tab in ordinary Workspace.
Both sides validate read-only routes and q-only search queries; native file/external
links and all existing authorization remain authoritative.

**DSH integration.** The runtime installs the pinned DSH release unmodified. The embed
plugin uses extension points added to the MAGDA fork for this feature
([magda-io/dsh-fork#42](https://github.com/magda-io/dsh-fork/pull/42)):
`ctx.layout.hideNavigation()` for the zero-width lite layout, `uiWorkspace.claimSelection()`
so the frame's selection is never restored from, or written to, the persisted selection
that same-origin frames share, the `conversation.hero.brand.title` and
`conversation.hero.description` slots, `conversation.addSubmissionPreparer()` and the
`chatLinkResolver` service. The managed profile sets `ui-workspace`'s `managedWorkspaces`
(no adding or deleting Workspaces) and `workspace-controller`'s `applicationDirectory`
(`/data/workspace/agent-harness/default-workspace`). The
[integration contract](<../../../magda-agent-runtime/dsh-client-embed/README.md>)
documents the protocol and its tests. Lite mode is presentation, never an authorization
boundary.

**Runtime versions.** A claimed Workspace keeps its runtime image until it is reset, so
after an upgrade the web client can meet an older runtime. The ordinary Workspace works
without the bridge; only a handed-off conversation then has to be selected by hand. Chat
to Magda shows that it needs a newer Workspace version (taken on the next Start New
Workspace) instead of a half-working frame.

## Lifecycle and resource identity

A user UUID and stable installation ID map deterministically to the claim name
`magda-agent-<installation ID>-<user UUID>`. Claims carry both
`agent.magda.io/installation-id` and `agent.magda.io/user-id` labels.
The user-visible states are:

`ABSENT`, `ALLOCATING`, `BOOTSTRAPPING`, `READY`, `SUSPENDING`, `SUSPENDED`,
`RESUMING`, `DELETING`, `FAILED`, and `DEGRADED`.

Provisioning performs these operations:

1. Create the installation-scoped user's `SandboxClaim` from the selected warm
   pool, making interrupted provisioning discoverable before issuing a secret.
2. Rotate the installation-scoped reserved managed API key. Its expiry follows
   the current eight-hour inactivity deadline.
3. Wait for the claim and Sandbox Pod to become ready.
4. Send a one-time bootstrap payload through `pods/exec` over stdin.
5. Write `mgd` configuration and DSH environment to mode-0600 files on the PVC.
6. Restart the runtime container and require post-bootstrap readiness before
   returning `READY`.

Idle `READY` workspaces are suspended even if an otherwise idle runtime WebSocket
remains open. While a full Workspace or chatbot iframe is visible, its shared controller continues
polling lifecycle status so suspension replaces the stale iframe with the Resume
UI. Resume reuses the PVC and Sandbox and renews the deadline. Reset, explicit deletion, and logout revoke the key,
close sockets, delete the claim and storage, and remove all DSH sessions and
workspace files. Logout waits for cleanup before destroying the Magda session.
Any destructive cleanup that is only partially completed remains durably
`DELETING`; reconciliation retries key revocation and claim/PVC deletion after a
dependency recovers rather than stranding the workspace in `FAILED`. Reset also
persists its replacement intent, so successful retry cleanup provisions the fresh
workspace requested by the user. Reconciliation is single-flight globally and
shares the per-user lifecycle lock with UI actions; Terminate durably clears the
intent and cancels any in-flight replacement before it can be reprovisioned.

### One workspace, multiple sessions

A Magda user has one current SandboxClaim, PVC, filesystem workspace, and managed
API key per Magda installation. That Sandbox can hold multiple native DSH
**Sessions**. New Session creates another conversation in the existing
`/data/workspace`; it does not allocate another Sandbox, PVC, or key. The DSH
sidebar provides creation, history, rename, Search, switching, and reopening.
Sessions and files survive browser refresh, Pod replacement, and suspend/resume
because DSH state and `/data/workspace` share the PVC. Reset, Terminate, and
logout remove all sessions and files with that single workspace.

The PVC uses deployment-owned names rather than upstream product names:

- `/data/agent-home` contains DSH profiles, credentials, session logs, and storage;
- `/data/workspace/agent-harness/default-workspace` is the default working tree.

The managed profile sets `workspace-controller`'s `applicationDirectory` to
`agent-harness` (DSH's default is `deepseek-harness`), so existing Workspaces keep
the same path.

## Workspace access

One grantable OPA operation, `agentWorkspace/access` (#3858), lets an
authenticated user operate their **own** Agent Workspace: start, status,
resume, reset, terminate, the DSH runtime HTTP proxy, DSH WebSocket upgrades,
and the Workspace's model access through LLM Services. There are no
action-specific Workspace operations.

- **Registration:** the consolidated authorization migration
  `V2_4__agent_workspace_and_skills.sql` registers the `agentWorkspace`
  resource, operation and unconstrained **Access Own Agent Workspace**
  permission together with the Agent Skill resources and unassigned stock
  **Agent Workspace Users** role. It is not granted
  to Authenticated Users, and **Agent Skills Admins** does not imply it.
- **Policy:** `magda-opa/policies/agentWorkspace/allow.rego`, reached from the
  entrypoint only for the exact URI `agentWorkspace/access`. It allows a
  non-anonymous user holding an unconstrained permission on the `agentWorkspace`
  resource. Global administrators keep access to their own Workspace through the
  existing entrypoint administrator override. No role is hard-coded in Agent
  Manager or LLM Services.
- **Self-only:** the decision carries no object input. Agent Manager derives the
  SandboxClaim from the verified session user and installation, never from a
  request body, query, header, user ID, claim name or pod name. Granting the
  permission (even to an administrator) never reaches another user's Sandbox.
- **Enforcement:** Agent Manager verifies the Gateway-issued `X-Magda-Session`
  JWT, confirms it with `whoami`, then requests a full-evaluation decision from
  `GET /v0/opa/decision/agentWorkspace/access?unknowns=`. Missing or invalid
  sessions return 401, a denial returns 403, and an unavailable policy engine
  returns 503 (fail closed). This applies to every lifecycle route and to every
  runtime HTTP request and WebSocket upgrade. LLM Services applies the same
  decision, because the Workspace calls the model with the user's own
  lifecycle-bound key.
- **Revocation:** each new lifecycle or runtime request is decided again. Open
  DSH WebSockets are re-checked every `RUNTIME_AUTH_RECHECK_SECONDS` (default
  60). A 401/403 closes them and logs `agent-websocket-access-revoked`; a
  transient policy outage keeps them until the next check. Revocation does not delete the Workspace; an operator or the
  normal idle lifecycle does that.
- **Navigation:** `whoami` permissions are only a hint for showing **Open
  Workspace**. The route and API remain the authorization boundary.
- **Independence from skills:** `agentWorkspace/access` grants no Agent Skill
  permission, and the typed `object/agentSkill/{system,user}/read` permissions
  grant no Workspace access.

To let a user open their Workspace, assign them **Agent Workspace Users** (which
also grants the typed own/visible skill permissions) or add **Access Own Agent
Workspace** to another role.

## Authentication and trust boundaries

- Browser cookies and Gateway session headers terminate at Agent Manager. They
  are stripped before proxying to DSH.
- Agent Manager exchanges the memory-only DSH launch token for a DSH cookie and
  never returns either credential to the browser.
- The runtime receives a lifecycle-bound Magda key as raw `<key-id>:<key>`.
  DSH's OpenAI adapter adds the HTTP authorization scheme. Adding `Bearer` to
  the stored value is incorrect because DSH expects a raw API key.
- `mgd` uses the same lifecycle-bound user key against the configured external
  Magda `/api` base URL, so normal Magda authorization remains authoritative.
- Agent Manager RBAC includes `pods/exec` for bootstrap and deliberately excludes
  `pods/log` to avoid exposing the one-time payload.
- Gateway logout cleanup uses both a system JWT and a separate randomly generated
  control-plane secret. Destructive cleanup is same-origin gated.
- The Sandbox NetworkPolicy allows DNS, the selected ingress controller, and
  explicitly configured external CIDRs/ports. Private address ranges otherwise
  remain denied.

## Managed DSH profile decisions

The deployment, not the user, owns provider, model, plugin, permission, and
reasoning configuration. The managed profile therefore:

- defaults to `workspace-write` with approval policy `ask`;
- exposes only the deployment-selected model and reasoning levels;
- hides provider/model/plugin configuration pages;
- removes the Model, Permission, and Feedback commands from the composer menu;
- disables persistent `danger-full-access` selection;
- keeps DSH's native sidebar, New Session, session history/switching, Search, and
  collapse/expand behavior;
- brands the sidebar **Agent Workspace** through DSH's `sidebar.brand.mark` and
  `sidebar.brand.name` slots and uses the same **M** mark in the empty-chat hero
  through `conversation.hero.brand.mark`;
- sets `ui-workspace`'s `managedWorkspaces`, so the browser, picker and keyboard
  commands offer no way to add or delete a Workspace;
- hides Automation tasks, Plugins, the Settings trigger, Workspace View Options and
  the redundant new-session workspace chooser; and
- keeps every session rooted in the one managed `/data/workspace` filesystem.

The Settings and permission services remain mounted even though their buttons or
selectors are hidden. This preserves enforcement while removing the interactive
selector from the managed UI. DSH registers `/permission` from that same core service, so the
runtime includes a small client-only managed-profile plugin that filters the
command from composer candidates without weakening host-side enforcement.

For reasoning models with tools, the DSH route uses the OpenAI Responses API.
For example, GPT-5.6 Sol with `reasoningEffort: high` cannot use function tools
through Chat Completions, but it does support them through `/v1/responses`.
LLM Services proxies both Responses and Chat Completions for compatibility.
A Qwen model served locally (`qwenLocal`) is the exception: its adapter uses
Chat Completions, see [below](#qwen-models-served-locally-3998).

## Key implementation decisions

### On-demand Python environments and resource reporting (#3896/#3898)

The merged [#3896](https://github.com/magda-io/magda/pull/3896) runtime retains Debian Python and pandas, provides pinned multi-architecture `uv`, Python pip/venv fallback, and purpose-specific, **PVC-backed** environments inside DSH's writable working tree (`/data/workspace/agent-harness/default-workspace/{.venvs,.cache,.tmp}`). Global system-Python modifications remain disabled; uv-managed interpreter downloads stayed disabled until [#3992](#python-interpreters-on-demand-with-uv-3992). Package installation consent is requested by the bundled `python-dependencies` guidance, **not technically enforced by a separate approval gate**.

Merged [#3898](https://github.com/magda-io/magda/pull/3898) adds `magda-workspace-resources` to report configured CPU/memory and **requested** PVC size separately from effective cgroup CPU/memory, current memory use and observed `/data` filesystem capacity. Defaults are 1 CPU, a 2560 MiB memory limit (raised from 1536 MiB for LibreOffice Kit rendering, see [Office documents](#office-documents)), 1 GiB ephemeral storage and a **10 GiB new PVC request**. The memory request stays 384 MiB. An existing PVC does not automatically expand; Minikube hostpath `df /data` may show host capacity, **not** an enforced user quota. Environments survive Pod replacement/suspend, but reset and logout delete them with the PVC. See [operations](../agent-workspace-deployment/packages-and-storage.md#on-demand-python-environments-and-storage), [runtime-bundled skill naming](./agent-skills.md#runtime-bundled-skill-naming-3896) and [ADR 0009](../adrs/0009-on-demand-python-environments-in-sandboxes.md).

### On-demand R packages and the shared build toolchain (#3990)

The runtime adds R 4.6.2 from CRAN's signed Debian backport, pinned to an exact build, and `r-base-dev` plus `python3-dev` as a shared C/C++/Fortran toolchain. R packages are installed on demand by `magda-r-packages` into **PVC-backed** libraries separated by R version and platform (`.R/library/<R version>/<platform>/<library>` in DSH's writable working tree). The `R`/`Rscript` wrappers scope `TMPDIR`, `XDG_CACHE_HOME` and R's user directories to R's processes, as the `uv` wrapper does. The bundled `r-dependencies` guidance asks the user once for the whole package set; as for Python, this is **not technically enforced**. [#3993](#r-versions-on-demand-with-rig-3993) later replaced the R source, the toolchain and the library layout.

Decisions, with the evidence gathered in December 2026:

- **R source.** Debian 12's own R is 4.2.2, too old for current packages (current Matrix needs R ≥ 4.4). CRAN's backport gives a current R, at the cost of a third-party APT source whose suite keeps only its latest build: an exact pin stops silent upgrades, and a replaced build fails the image build until the pin is updated.
- **Package source.** Posit Package Manager's Debian 12 binaries are amd64-only and stopped receiving new package versions around July 2026, when Debian 12's regular support ended. Its portable `manylinux_2_28` binaries cover amd64 and arm64 with current packages (49 of 51 packages in the qualification stack at the 2026-11-27 snapshot), so the default is a dated snapshot of those, configurable with `agent-services.runtime.r.repositoryUrl`. Posit selects binaries from a `R/<version> R (...)` User-Agent; the site profile and the helper both set it, because R's default would silently fetch source packages.
- **Toolchain.** `r-base-dev` (about 130 MB compressed on arm64) makes source builds a fallback instead of a hard failure, and also serves Python native extensions and Node addons (`npm_config_nodedir=/usr/local`). Binaries remain the normal path; packages needing other system libraries still fail, with the build log's error.
- **Package manager.** Plain `install.packages()` behind the helper was compared with rv 0.23.3 and renv + pak on the same snapshot and limits (1 CPU, 2560 MiB). The helper was fastest for a fresh Workspace (18–23 s for a 41-package analysis stack, against 25–29 s for rv with 4 workers and 65–72 s with 1) and for recreating a library from its record; rv was a few seconds faster only for later incremental steps. The tested renv + pak setup failed to write and then to restore its lockfile. The helper records a manifest (snapshot, R version, platform and every version) and verifies it on restore; it is not a dependency solver. Existing `renv.lock` projects are restored with renv itself.

See [operations](../agent-workspace-deployment/packages-and-storage.md#on-demand-r-versions-packages-and-the-build-toolchain).

### R versions on demand with rig (#3993)

One R interpreter can't satisfy every project: an existing `renv.lock`, a reproduction of published results or a Bioconductor release can need another R version, and renv records R's version without installing it. The image keeps exactly **one default R** (4.6.2), and `magda-r-runtime` downloads other versions, after the user's approval, into the **PVC** (`.R/runtimes`). The `R`/`Rscript` wrappers select a runtime per command with `MAGDA_R_VERSION`, never switch a Workspace-wide default, and never download. `magda-r-packages` runs under the selected runtime, so plans, installs, load checks and restores use the analysis's interpreter. It can also plan for a version that isn't installed yet, reading the repository as that version would, so one approval covers the runtime and its packages.

Decisions, with the evidence gathered in December 2026:

- **rig in user mode.** [rig](https://github.com/r-lib/rig) 0.11.1, pinned by checksum, installs every runtime with `RIG_MODE=user` and its install, binary, cache, download and data directories on the PVC; no root, sudo or system write. It is told not to install pak, set repositories, download fonts, install system requirements or edit PATH and shell profiles. Two rig behaviours needed handling: it points R at a CA bundle it downloads from `curl.se`, which would override an operator's `SSL_CERT_FILE`, so `magda-r-runtime` provides the system bundle in its place and rewrites R's `Renviron.site` to defer to `SSL_CERT_FILE`/`CURL_CA_BUNDLE`; and `rig add <url>` fails in 0.11.1 ("Resolved R build has no version"), so even exact versions are resolved through `api.r-hub.io`.
- **One default R, installed by the same tool.** Not preinstalling R would make every fresh Workspace download R before its first R task, needing an approval and the download hosts. The default is installed by rig at build time, from a build pinned by SHA-256 and already in rig's download directory (rig reuses a cached installer by name), into a read-only, root-owned path. So every runtime is the same kind of build: Posit's portable `manylinux_2_34` build from rstudio/r-builds, which on Debian 12 is what rig selects. Unlike CRAN's Debian package it includes R's recommended packages (Matrix, MASS, survival, …) and bundles its own libraries (BLAS/LAPACK, ICU, cairo, libcurl).
- **Toolchain without `r-base-dev`.** `r-base-dev` depends on Debian's R. The image lists compilers, make, pkg-config and the most-used headers (zlib, bzip2, xz, zstd, PCRE2, libpng, libjpeg) instead; the runtimes' `Makeconf` uses the system `gcc`, `g++` and `gfortran` and links R's own BLAS/LAPACK, so their headers aren't needed. A C source package built and loaded under the default R and under a downloaded R 4.4, and the Python and Node native-build checks still pass.
- **Libraries keyed by the exact runtime.** `.R/library/<runtime ID>/<library>`, where the ID is the version, build platform, architecture and the first 12 hex digits of the build's SHA-256 (two builds of one version are different runtimes). Manifests record the runtime; `restore` refuses another R minor version or platform, and names the runtime to select.
- **Snapshots per runtime.** Each library already records its repository snapshot. At the 2026-11-27 snapshot the qualification stack (dplyr, readr, ggplot2, ranger, randomForest, data.table, tidyr and dependencies, 44 packages) was all prebuilt binaries for R 4.6, 4.5 and 4.4 on both architectures; older R versions need older snapshots as current packages start requiring a newer R, which `plan` reports.
- **Emulated amd64.** Posit's portable x86_64 builds crash under Docker Desktop's Rosetta emulation (their ELF program headers were rewritten by patchelf), and some package binaries crash under QEMU 7.2; they work under QEMU 10. The amd64 image therefore can't be built on an Apple Silicon Mac with Rosetta, only natively (as CI does) or under a current QEMU. On native amd64, only the image build's own checks (the default R) have run, in CI.

See [operations](../agent-workspace-deployment/packages-and-storage.md#on-demand-r-versions-packages-and-the-build-toolchain).

### Python interpreters on demand with uv (#3992)

A virtual environment can't change its interpreter: a project with `requires-python = ">=3.12"`, a `.python-version`, or results produced under another Python can't run as declared on Debian's 3.11. The image keeps Debian's Python as the **only built-in interpreter** and the default, and uv 0.13.6 downloads other CPython versions, after the user's approval, into the **PVC** (`.python`). Selection stays per environment, through uv's own `--python`, `.python-version` and `requires-python`; nothing changes the system Python, PATH or the Office payload. `magda-python-runtime` wraps the parts of uv that need rules.

Decisions, with the evidence gathered in December 2026 (uv 0.13.6, arm64 natively, amd64 under emulation where noted):

- **`UV_PYTHON_DOWNLOADS=manual`, not `automatic`.** With `automatic`, `uv venv` inside a project with `requires-python = ">=3.12"` silently downloaded and used 3.15.2, and `uv sync` did the same, under every preference. With `manual`, `uv venv`, `uv venv --python 3.12`, `uv sync` and `uv run` all stopped with "Python downloads are set to 'manual', use `uv python install …`" and downloaded nothing, while `uv python install` still worked.
- **`UV_PYTHON_PREFERENCE=system`, not `managed`.** With a downloaded 3.12 installed, `managed` moved ordinary work to it: a plain `uv venv` and `uv run --no-project` used 3.12.16. `system` kept them on Debian's 3.11.2, still chose the downloaded 3.12 for the `>=3.12` project (`uv sync`, `uv python find`) and for `--python 3.12`, and still chose `/usr` for `--python 3.11`.
- **Everything in `.python`.** uv puts each interpreter, its minor-version link and its download and extraction temporaries (`.python/.temp`) in `UV_PYTHON_INSTALL_DIR`, and caches no archive unless `UV_PYTHON_CACHE_DIR` is set. Installs succeeded with the container's root filesystem read-only and only `/data` writable. Without `UV_PYTHON_INSTALL_BIN=0` (or `--no-bin`), uv also links `python3.12` into `$XDG_DATA_HOME/../bin` (`/data/local/bin`), outside the agent-writable tree; with it, it links nothing.
- **A helper for what uv doesn't do.** `uv python install 3.16` installed the alpha 3.16.0a1 without warning; `uv python uninstall` removed an interpreter that a venv used, leaving the venv's `python` a dangling link; and uv records only the build's release (`BUILD`), not where it came from. `magda-python-runtime` refuses pre-releases, free-threaded and debug builds, PyPy and GraalPy; asks for the baseline build of the architecture explicitly (on amd64 uv also offers `x86_64_v2`/`v3`/`v4` builds); writes `MAGDA-PYTHON-SOURCE.json` (version, architecture, release, download URL, upstream URL, uv version); and `remove` refuses while any `pyvenv.cfg` in the managed working tree points into the interpreter. `plan` uses only uv's embedded catalogue, so it needs no network.
- **A range resolves to its lowest supported minor version, as a fallback.** For `>=3.12`, `uv python install` picks the newest release (3.15.2, two months old). `plan` reuses an installed interpreter that satisfies the range, and otherwise picks the newest patch release of the lowest minor version that hasn't reached end of life (3.12.16), which avoids jumping to a newly released Python, where wheels are most often missing. A declared lower bound doesn't show that a project or its dependencies were tested with it, so the guidance puts a recorded interpreter (`.python-version`, a lockfile, saved notes) and a documented test version first, and plans another allowed version when the packages don't resolve. Skipping end-of-life versions keeps an open range such as `>=3.8` from resolving to 3.8; if every match is past end of life (`<3.11`), it takes the newest and says so.
- **A project's `.python-version` and `requires-python` must both hold.** uv chooses by `.python-version` but `uv sync` refuses an interpreter outside `requires-python` (with `.python-version` 3.12, `requires-python = ">=3.12.16,<3.13"` and 3.12.15 installed, it refused 3.12.15). `plan` intersects uv's matches for each, for reuse and download, and reports requirements no version can meet instead of choosing one.
- **Packages are planned for the exact version.** `uv pip compile --python-version 3.12` resolves for 3.12.0: a package requiring `>=3.12.16` was reported unsatisfiable, and resolved with `--python-version 3.12.16`. `plan` and the guidance name the exact version.
- **Removal checks the whole working tree.** Agent commands can create environments only in the managed working tree, so `remove` scans all of it, at any depth, except the helper's and uv's own directories (`.python`, `.cache`, `.tmp`, `.R`). If a directory or `pyvenv.cfg` can't be read, it refuses to remove anything, and `list` shows what couldn't be checked.
- **Verified downloads.** uv checks each archive against the SHA-256 in its catalogue (the same digests as the release's `SHA256SUMS`): a modified archive failed with "Hash mismatch" and left nothing installed. Downloads go to `releases.astral.sh`, falling back to `github.com`; with `UV_PYTHON_INSTALL_MIRROR` set to an unreachable mirror, the error named only the mirror: uv didn't fall back to GitHub. With no network, uv failed after retries (about 50 s, 10 s with `UV_HTTP_RETRIES=0`) and reported the unresolvable host.
- **Native extensions use the selected interpreter.** python-build-standalone builds ship their headers and a `sysconfig` that calls the system `cc`. setuptools built a C extension in a 3.13 venv with `-I…/.python/cpython-3.13.18-linux-aarch64-gnu/include/python3.13`, and the module reported `PY_VERSION` 3.13.18. NumPy installed from its wheel. The image build repeats the header check offline for both test versions.
- **TLS.** uv verified with its bundled roots and honoured `SSL_CERT_FILE` (an empty bundle failed with "UnknownIssuer"). The downloaded interpreter's OpenSSL 3.5 looks in `/etc/ssl/certs` (and `SSL_CERT_FILE`/`SSL_CERT_DIR`), and fetched `https://pypi.org/` with the image's CA bundle.
- **Recording and reuse.** A venv's `pyvenv.cfg` names only the minor version, so `list` reports the exact version, release and environments from the interpreter itself. A project's own requirements (`requires-python`, `.python-version`, `uv.lock`) plus the recorded build recreate it in a new Workspace with the same uv. The catalogue is uv's: uv 0.13.6 can't install a build it doesn't list, even with `UV_PYTHON_CPYTHON_BUILD` naming an older release.
- **Tested matrix.** The image build installs CPython 3.12.16 and 3.13.18 (python-build-standalone 20261026) from a local `file://` mirror, as UID 10001 and offline, on each architecture it builds (arm64 natively on an Apple Silicon Mac; amd64 natively in CI), and checks selection, project isolation, the native build, refusals and removal. Under emulation, amd64 installed 3.12.16 and 3.13.18 from the real hosts.

See [operations](../agent-workspace-deployment/packages-and-storage.md#python-interpreters-on-demand).

### Pinned DSH release

The runtime installs DSH from a release of [magda-io/dsh-fork](https://github.com/magda-io/dsh-fork) rather than published DSH packages. Reviewed MAGDA changes land on the fork's `magda` branch and are published as releases: an annotated tag with a GitHub release record. The image pins one of them. The fork's [Releases page](https://github.com/magda-io/dsh-fork/releases) lists the available releases and what each one changes. Its [`MAGDA.md`](https://github.com/magda-io/dsh-fork/blob/magda/MAGDA.md) describes the release process and which releases may be pinned.

MAGDA's image doesn't compile DSH. The fork's CI builds each release into two runtime archives, one for amd64 and one for arm64, and attaches them to the release with their `SHA256SUMS`; see [Runtime archives](https://github.com/magda-io/dsh-fork/blob/magda/MAGDA.md#runtime-archives). That build runs from the tag, inside the same `node:<version>-bookworm-slim` image as this runtime, because the archive's native addons must match the image's Node version and glibc. It fails unless:
- the tag is annotated and points at the built commit;
- the upstream baseline is an ancestor of that commit;
- the deploy leaves the frozen lockfile unchanged;
- DSH's `verify-package-origins` passes on the deployed tree.

MAGDA's image build fails unless:
- the downloaded archive matches its pinned SHA-256;
- its build record names the pinned tag, commit SHA and upstream baseline;
- it was built for the image's architecture and Node version ([`verify-dsh-runtime.mjs`](../../../magda-agent-runtime/verify-dsh-runtime.mjs)).

The image checks then test the installed tree itself. `/usr/local/share/magda-agent/dsh-source.json` and the image labels `io.magda.dsh.ref`, `io.magda.dsh.revision` and `io.magda.dsh.upstream-revision` record both commits. Moving a branch later never changes a build.

To adopt another release:
1. Choose a release on the fork's Releases page that meets `MAGDA.md`'s pinning rules.
2. In [`magda-agent-runtime/Dockerfile`](../../../magda-agent-runtime/Dockerfile), set `DSH_RELEASE_TAG` to its tag and `DSH_RELEASE_SHA` to the tag's full commit SHA. Set `DSH_RUNTIME_SHA256_AMD64` and `DSH_RUNTIME_SHA256_ARM64` from the release's `SHA256SUMS`.
3. Build the image; its checks must pass on both architectures.

### Qwen models served locally (#3998)

Local Qwen models are less reliable agents than hosted frontier models under DSH's defaults: thinking can use up the output cap before the tool call or answer, titles and summaries spend tokens on thinking, and summaries of long tool-heavy sessions are slow and can overrun a smaller context window. The [dsh-qwen38-local-qol](https://github.com/Yunado/dsh-qwen38-local-qol) DSH plugin (MIT) addresses these as one coordinated set, so MAGDA adopts it whole rather than reimplementing or re-evaluating each part: upstream's behaviour is the default, and each difference has a stated reason.

**Source and pinning.** MAGDA's fork, [magda-io/dsh-qwen38-local-qol-fork](https://github.com/magda-io/dsh-qwen38-local-qol-fork), keeps the upstream release on an `upstream/<version>` branch and MAGDA's changes on `magda`; its [`MAGDA.md`](https://github.com/magda-io/dsh-qwen38-local-qol-fork/blob/magda/MAGDA.md) has the release and update procedure. Its CI runs upstream's tests against upstream's development dependencies and against the DSH packages of the runtime archive MAGDA pins. The image installs the release's `npm pack` tarball, pinned by SHA-256 (`QWEN_QOL_*` in the [`Dockerfile`](../../../magda-agent-runtime/Dockerfile)), next to DSH's packages, so it imports DSH's own modules; the image checks verify that.

**Activation.** A model entry's `qwenLocal` reaches the Workspace in `MAGDA_LLM_MODEL_CONFIG`. Only then does the entrypoint add two patch layers after the managed profile:
- [`qwen-local.cordis.patch.yml`](../../../magda-agent-runtime/qwen-local/qwen-local.cordis.patch.yml) disables `llm-pi-ai` and mounts the plugin's adapter on the same `magda` provider route, configured from the model entry. The credential is the same lifecycle-bound key, passed as `DSH_QWEN38_API_KEY` (the plugin's own fallback) so it's not part of a plugin config.
- `qwen-local-preset.cordis.patch.yml` is generated at image build time by [`build-preset-patch.mjs`](../../../magda-agent-runtime/qwen-local/build-preset-patch.mjs) from the installed DSH release's `standard` preset, with only its `compaction-basic` row changed to the plugin's backend. The build fails if that row's shape changes.

Without `qwenLocal`, neither layer loads, and the Workspace is DSH's as before. Three things are in every image and Workspace, but stay inert:
- The plugin package, beside DSH's packages, and the generated preset patch. The image build regenerates the patch for every build, so a DSH update whose `standard` preset changes the `compaction-basic` row fails the build until `build-preset-patch.mjs` is updated.
- The entrypoint's link to the package in the web profile's `node_modules`. DSH applies only the bundles that the profile's `package.json` lists (`dsh.profile.bundles`: `dsh-base` and `dsh-web-app`), so the package's own bundle patches (upstream's provider and `qwen38` preset) never load.
- The Helm validation (`magda.llmModel.qwenLocal`), which returns nothing when `qwenLocal` is unset: the rendered model config then has no `qwenLocal` key, as before.

`test-runtime.mjs` checks the entrypoint's switch. `test-image-web.mjs` checks that the Workspaces started without `qwenLocal` don't enable the layer and send every model request to the Responses API, and that the Qwen one sends every request to Chat Completions.

**Request path.** The adapter posts to `<MAGDA_LLM_BASE_URL>/chat/completions`, that is the Gateway, LLM Services (access checks, quotas and metering on Chat Completions usage) and LiteLLM, which holds the server's address and key. The Workspace never reaches the model server directly. Keeping the Responses API would have needed a translation of each thinking control in both directions and lost `thinking_budget`, which oMLX 0.7.0rc1 accepts only on Chat Completions. Checked in December 2026 with oMLX 0.7.0rc1 (Qwen3.8-27B-oQ8e-mtp) and LiteLLM 1.111.1 (`openai/` route, `drop_params: true`):
- oMLX enforces `thinking_budget` (a 64-token budget gave 131 characters of reasoning, against 3,210 without one), and `enable_thinking: false` turns thinking off even when a `reasoning_effort` is also sent;
- LiteLLM forwards `chat_template_kwargs` and `thinking_budget` (as provider-specific body fields) and `reasoning_effort`, returns `reasoning_content` deltas, tool-call deltas and usage, and forwards replayed `reasoning_content` on assistant messages.

**Behaviour parity with upstream 0.3.9.**

| Upstream behaviour | In MAGDA | Why |
| --- | --- | --- |
| Chat Completions adapter: Qwen thinking dialects (`enable_thinking`, effort placement, `thinking_budget` / `reasoning_budget_tokens`), budget per level with a fallback | Retained | Budgets from `qwenLocal.thinkingBudgets` (upstream's defaults), rendered only for the declared levels; effort values from `reasoningEfforts` (the plugin's `thinkingLevelMap`); default effort from `reasoningEffort`, which must be set |
| Selectable levels: `off` plus every budget level | Adapted: the fork's `efforts` option, set from `reasoningEfforts` | The deployment's declared levels are the ones offered, as for other models. Trimming the budgets can't do it: the plugin's settings schema fills every level back in |
| Thinking off for session titles and compaction; a summary keeps at least the output cap | Retained | `auxiliaryReasoningEffort` has no effect with `qwenLocal` |
| Session-title and compaction requests carry the tools, and the model may call one | Changed in the fork: they send `tool_choice: "none"`, keeping the tools | A summary reply that ends in a tool call has no summary text, and the compaction fails ([#4021](https://github.com/magda-io/magda/issues/4021)). The tools stay for the prompt cache. Offered upstream ([Yunado/dsh-qwen38-local-qol#7](https://github.com/Yunado/dsh-qwen38-local-qol/pull/7)) |
| Reasoning replay (`reasoning_content`), control-token scrubbing, tool-call assembly, usage (cached and reasoning tokens), finish and error mapping, cancellation | Retained | — |
| A stream that ends without a `finish_reason` fails as `PROVIDER_PROTOCOL_ERROR` | Retained (upstream since 0.3.9) | A cut-off answer, tool call or summary must not be taken as complete. MAGDA's change, adopted upstream from [Yunado/dsh-qwen38-local-qol#5](https://github.com/Yunado/dsh-qwen38-local-qol/pull/5); the fork carried it in `magda/0.3.8/1.0.1` |
| Image input always declared | Adapted: the fork's `imageInput` option | The model entry's `imageInput` decides, as for other models |
| Compaction backend: live trigger percent, guard below the window, trimmed summary prefill (recent reasoning only, images as text, tool results capped at 2,000 characters), adaptive summary cap, refusal before an impossible summary | Retained | Trigger from `compactThresholdPct`, summary floor from `summaryMaxTokens`, window and cap from the model entry; trim settings from `qwenLocal.summarize`, upstream's defaults unless set |
| `qwen38` agent preset, made the registry default | Adapted: DSH's `standard` preset with the plugin's compaction row | Upstream's preset copies DSH 0.2.2's roster (it drops `time-context`, the schedule tools and subagent listing that the pinned DSH has); the compaction row is its only Qwen-specific part |
| Tool-result pruner (8,192 / 4,096 / 1,024 characters) | Already provided | DSH's `standard` preset uses the same settings |
| Settings tab's rule that the output cap leaves the trigger percentage reachable | Adapted: Helm refuses such a `maxTokens` | Without the tab, the trigger would silently move earlier (69% instead of 80% for 32,768 of 131,072) |
| Settings tab, per-server "lines", editable URLs and keys, hot reconfiguration | Omitted | Deployment-owned configuration: the managed profile hides plugin settings, and the package isn't installed as a DSH bundle, so its browser code isn't loaded |
| Bundle patch (provider on `localhost:8080`) | Replaced by MAGDA's patch | The model is reached only through LLM Services |

The other agent presets (`ptc`, `minimal`, `cordis`) keep DSH's compaction, as upstream leaves them. Upstream's summary trim keeps only the beginning of a long tool result, while data-analysis output often ends with the result that matters. MAGDA keeps upstream's behaviour; keeping the end as well would be a fork change to propose upstream if long sessions show summaries losing results.

**Changes that serve every model.** The Qwen work found problems on the request path that every streaming model has. Keep these when changing or removing the Qwen support:
- **LLM Services streams without buffering** ([`createApp.ts`](../../../magda-llm-services/src/createApp.ts), tested in `createApp.spec.ts`). Proxied model responses are `Cache-Control: private, no-store, no-transform`, and streams also get `X-Accel-Buffering: no`. Without them, the Gateway's `compression()` (which compresses `text/event-stream`) and nginx hold small writes back: streamed tokens arrive in bursts, and keepalive comments don't arrive at all, so a long silence ends the request.
- **LiteLLM keepalives** (`providerParams.keepalive_seconds` on the model entry). There is no MAGDA code for this: `providerParams` passes it to the route. It helps any model that is slow to send its first token, such as a self-hosted model or a long prompt: DSH's HTTP client ends a response after 300 s without data, and LLM Services after 120 s.

#### Compaction in a long session

**When it runs.** Automatic compaction is DSH's pressure check before each step of a turn. It prices the session as the previous model request carried it, and compares that with the threshold: the lower of `compactThresholdPct` of the window and the window less `maxTokens` and a guard of a quarter of it. At or above the threshold, DSH's compaction engine first clears old tool results (the tool-result pruner) and measures again; only if the session is still above the threshold does it write a summary. The summary covers everything before a retained recent tail of at least 16% of the window less `maxTokens`, cut at a message boundary, so a large recent message stays verbatim. Because the check uses the previous request, one large tool result or pasted message can take the next request well past the threshold before compaction runs. The threshold keeps `maxTokens` and the guard free below the window for that growth, and a request the server refuses as too long makes DSH compact and retry it.

**Prompts read again.** A local server reads a prompt before it sends anything, and caches what it has read. A session's prompt is read again from the point where it changed: after a summary, after old tool results are cleared, and for the summary request itself. With the plugin's default `summarize`, the summary request is a shortened copy of the conversation (older reasoning, images and long tool results cut) that the server hasn't seen, so it reads all of it. With `keepTurns: 1000`, `toolChars: 0` and `images: keep`, the request repeats the conversation as it was sent, and the server reads most of it from its cache. The plugin refuses, before sending it, a summary whose request leaves less than the summary's output cap and a 2,048-token margin of the window; the cap is at least the larger of `summaryMaxTokens` and `maxTokens`. A full copy reaches that limit sooner, so it suits a large window and the default threshold. The measured times are in the [Qwen on oMLX qualification record](../../investigations/v8-qwen-omlx-qualification.md).

**Updating.** Adopt a new upstream release in the fork (its `MAGDA.md`), release it, then update `QWEN_QOL_RELEASE_TAG`, `QWEN_QOL_VERSION` and `QWEN_QOL_SHA256` and check upstream's release notes against the table above. A DSH update regenerates the preset patch from the new release's `standard` preset.

See [operations](../agent-workspace-deployment/models.md).

### Office documents

DSH Web stores an uploaded file byte-for-byte, read-only, under `$DSH_HOME/attachments/v1` and gives the model a line with the saved path; it does not parse the file. Office reading, generation, checking and rendering therefore use **DSH's own Office skills**, which the managed profile ([`magda.cordis.patch.yml`](../../../magda-agent-runtime/magda.cordis.patch.yml)) mounts from the pinned DSH closure:

- `@deepseek-ai/dsh-skill-office`, built like every DSH package from the [magda-io/dsh-fork](https://github.com/magda-io/dsh-fork) repository rather than the published npm package, registers `office-docx`, `office-pptx` and `office-xlsx` (bundled rank 600, so their names are reserved, see [Agent Skills](./agent-skills.md#runtime-bundled-skill-naming-3896)). It keeps its defaults: packaged instructions and `check_office.py`, the DSH Node executable, and the **installed LibreOffice Kit CLI** (`@deepseek-ai/libreoffice-kit` from MAGDA's own kit release, WASM backend). Loaded skills append the absolute `node`/`cli` paths.
- `@deepseek-ai/dsh-tool-workspace-dependencies` provides `load_workspace_dependencies`, configured with `source: /usr/local/lib/magda-agent/primary-runtime` and no `root`, so DSH validates and uses the payload in place.

The payload is MAGDA's Python environment, not a second interpreter: a root-owned virtual environment over Debian's `/usr/bin/python3` with system site packages, described by a build-generated `runtime.json`. Native libraries (`lxml`, `Pillow`, `numpy`, `pandas`) are Debian packages. The pure-Python libraries the skills call (`python-docx` 1.2.0, `python-pptx` 1.0.2, `openpyxl` 3.1.5, `XlsxWriter` 3.2.9 and their two dependencies) are DSH's own locked wheels, installed at build time with `--require-hashes --no-deps --only-binary :all:` and checked with `pip check`. DSH's locked native wheels target its CPython 3.12 and are not used. Nothing is installed in a user's session.

The kit refuses to render, convert or recalculate without fonts, so the image installs Debian's Liberation, Carlito, Caladea and DejaVu fonts (about 10 MB), which match the kit's default fallbacks for Times/Arial/Courier, Calibri and Cambria. Renders report substituted families in `missingFonts` (for example `Calibri`, `Arial`, `Aptos`). WenQuanYi Micro Hei (about 5 MB) covers Chinese, Japanese and Korean text: without a CJK font the kit drops or boxes those characters and still reports no missing fonts. It is sans-serif only, so serif CJK text renders sans-serif.

The agent runs the payload Python and the kit inside the normal `workspace-write` Bash sandbox; attachments are readable there but not writable, and no approval or escalation is needed. Observed limits on `next`:

- **Concurrency:** DSH Web's Office preview (`@deepseek-ai/dsh-office-to-pdf`) runs kit conversions in a worker thread inside the Web process. The managed profile limits it to one conversion at a time (`maxConcurrentConversions: 1`) with no speculative background conversions (`maxBackgroundConversions: 0`); further previews queue. After its first preview the Web process stays about 0.7 GiB larger. Agent kit commands go through MAGDA's wrapper, which is `skill-office`'s `cli` entry (`/usr/local/lib/magda-agent/libreoffice-kit-cli.mjs`). It runs the installed kit CLI unchanged under an exclusive `flock` on `$MAGDA_LIBREOFFICE_KIT_LOCK`, a file in the working tree's `.tmp`. Concurrent agent commands, including parallel tool calls, therefore run one at a time. A queued command prints a waiting note, waits at most 15 minutes (`MAGDA_LIBREOFFICE_KIT_LOCK_TIMEOUT_SECONDS`), and otherwise reports `{"code":"busy"}` with exit status 75. `capabilities` never waits. The kernel drops the lock when a command exits or is killed. The worst normal case is therefore one Web preview plus one agent command: 2.27–2.31 GiB measured under the 2560 MiB limit. Without the lock, four parallel agent commands beside a warmed Web process OOM-killed the container. Web previews and agent commands still have separate limits, so one of each can run together. With 1 CPU they compete, so a queued conversion can hit the kit's own conversion timeout (`--timeout-ms` raises it).
- **Memory:** each kit invocation peaks at about 1.2 GiB, and a default openpyxl load of a multi-million-cell workbook can need 0.9–1.4 GiB. The `office-xlsx` skill in the pinned MAGDA DSH release describes memory-bounded loading instead. Its `check_office.py` streams worksheets and compacts shared strings for `--contains`, so a 2.2-million-cell workbook checks in about 20 MiB rather than 1.5 GiB. Under the earlier 1536 MiB limit the cgroup peaked at 1.41 GiB (including page cache) across reading, rendering and recalculation turns, so the default limit is now 2560 MiB. Scheduling still reserves only the 384 MiB request.
- **Formats:** encrypted and damaged files are reported as unreadable. Valid legacy `.doc`/`.xls`/`.ppt` files can be read through a kit conversion of a copy, and DSH Web previews them; the shared checker still refuses non-OOXML extensions, with advice not to rename. openpyxl cannot open ISO **Strict** workbooks; the checker can, and the kit can `convert` them to a Transitional `.xlsx` that openpyxl reads. python-docx has no footnote API; the checker's `--contains` covers footnotes and the agent reads the XML when needed.
- **Visual inspection:** the managed model entry does not declare image input, so `read_image` refuses rendered previews and the skills report visual QA as unavailable rather than guessing. Rendering, PDF export and recalculation still work.

The kit is MAGDA's own source-built release from [magda-io/dsh-libreoffice-kit](https://github.com/magda-io/dsh-libreoffice-kit/releases), which the pinned DSH release installs instead of the published npm packages. The fork's release build runs DSH's `verify-package-origins` over the locked graph and the pruned runtime tree. An image check then rejects any installed `@deepseek-ai` package that is neither a recorded source-built DSH package nor that kit release. Sources and licences: [`THIRD_PARTY_SOURCES.md`](../../../magda-agent-runtime/THIRD_PARTY_SOURCES.md).

### Stateless manager, Kubernetes-owned state

The manager can restart without an application database. Claims, Sandbox status,
annotations, PVCs, and the Authorization DB are the durable sources of truth.
Per-user in-flight operations are serialized; destructive operations queue
behind provisioning rather than being silently dropped. Agent Manager is pinned
to one replica with a `Recreate` deployment strategy. Activity updates also use a
Kubernetes `resourceVersion` compare-and-swap, and Authorization applies API-key
expiry as `max(current, requested)`, so even a stale writer cannot shorten a
durable deadline. Every installation gets
a stable release/namespace-derived identifier. Claim names, labels, list
selectors, warm-pool resources, RBAC, and managed API-key names include that
identifier, so two Magda installations cannot adopt or delete one another's
workspaces even if an operator deliberately shares a Sandbox namespace.

### Meaningful inactivity lifecycle

The accepted lifecycle is 30 minutes of meaningful inactivity before suspension
and eight hours before permanent deletion. Both values are configurable. For the
alpha, **meaningful activity** begins when Agent Manager accepts an authenticated,
allowlisted DSH mutation RPC (for example prompt, session/terminal create, rename,
write, cancel, delete, or a slash command such as `/compact`), plus an explicit
resume or an executing foreground Agent turn. The lease is persisted before the
mutation is sent to DSH; if lease persistence fails, the proxy rejects the
request without executing it. While such a request waits for its answer, Agent
Manager keeps renewing the lease at the same interval as for a running turn:
DSH runs `/compact` outside a turn, so no running status covers it, and its
answer comes only once the summary is written. If DSH hasn't answered a slash
command (`commands/execute`) within 15 seconds, Agent Manager starts the
answer itself (200, `application/json`, `Cache-Control: no-transform`,
`X-Accel-Buffering: no`) and writes a space every 15 seconds until DSH
answers, so a proxy in front of the site that ends requests sending nothing
doesn't cut the command off (#4034). DSH answers commands, failed ones too,
with a JSON envelope and HTTP 200, and its client parses the body with
`response.json()`, which skips the leading spaces; any other answer then ends
the response as a failed connection. Agent Manager asks DSH for slash command
answers uncompressed (`Accept-Encoding: identity`), because the runtime gzips
responses of unknown length and the answer must follow the spaces as it is.
The Gateway keeps an upstream `no-transform` when a request's `no-cache` makes
it replace `Cache-Control`, so its compression doesn't hold the spaces back.
DSH uses
HTTP `POST` for both reads and writes, so method alone is deliberately
insufficient. DSH reports foreground execution through the
`api-session/status` Remote event. While that state is running, Agent Manager
renews activity at a bounded interval, including turns longer than the
30-minute suspension threshold. The proxy reads the Host-to-browser WebSocket
frames as they pass and inspects only text messages of at most 64 KiB. It skips
larger messages without buffering them, such as the history DSH sends in a
single frame when the UI opens a long session, and keeps watching that
connection for status events. Per-socket ownership prevents one of several
browser sockets from clearing another, a short disconnect grace covers transport
reconnect, and the authoritative `session/list` running snapshot restores the
baseline after reconnect. Each request is tagged with its browser-connection
epoch and a monotonic sequence. A snapshot is accepted only while that exact
epoch is active and it is newer than the last successfully applied snapshot.
An older successful response is buffered while any newer request remains pending:
a newer success supersedes it, while failure, malformed data, oversize or abort
cancels the newer token and releases the newest buffered valid response. Zero/live
transport boundaries and
Remote status events invalidate older requests, while unrelated secondary-socket
churn does not discard a surviving baseline. Consequently,
out-of-order responses and responses arriving after disconnect/reconnect cannot
create or resurrect foreground activity. Existing snapshot ownership expires
after the last browser transport disconnects, so a missed settlement cannot
renew an abandoned workspace forever. Page loads, other list/catalog/status RPCs,
unauthenticated or non-allowlisted requests, oversized bodies rejected by the
proxy, lifecycle polling, merely opening a WebSocket, ordinary Remote-stream
traffic, and WebSocket heartbeat/ping-pong frames do not renew the deadline.
Agent Manager logs each transition (`Foreground activity: ...`): a session
reported running or settled, a `session/list` snapshot that changes the running
set or is ignored (with the reason), each renewal, sessions it stops renewing
after a browser disconnects (saying whether any browser connection remains),
and a WebSocket it stops observing.

A meaningful request first advances the persisted claim activity timestamp and
`SandboxClaim.spec.lifecycle.shutdownTime`, then extends the managed Magda API
key to the same deadline. Per-user writes are serialized and take the maximum of
the requested and persisted timestamps, so old or concurrent requests cannot
shorten either deadline. Failed writes remain retryable; key extension has a
bounded immediate backoff before periodic reconciliation takes over. Reconciliation reads the
persisted timestamp after Manager restart and repairs a partial key extension.
It also completes persisted suspend/resume/delete transitions;
an interrupted allocation/bootstrap is destroyed after credential revocation.
If revocation is temporarily unavailable, the claim remains `DELETING` with key
identity intact and reconciliation retries before removing the PVC. It suspends a running
Sandbox after 30 minutes and permanently
deletes the claim (and its owner-controlled PVC) and credential after eight
hours. Reset and logout remain immediate destructive operations.

### Warm pools

Warm Sandboxes reduce first-use latency. The claim's reported Sandbox name is
always used rather than predicting a Pod name. A replacement unclaimed Sandbox
is created automatically after adoption.

### External Magda route from the Sandbox

`mgd` and LLM calls intentionally use the external Gateway rather than bypassing
it with service-to-service URLs. This exercises ordinary authentication,
authorization, routing, and audit boundaries. Local self-signed deployments must
map the external hostname to the ingress Service IP and mount its CA certificate.

### Memory-only token handoff

The DSH launch token is written to a memory-backed `emptyDir`, read by Agent
Manager with `pods/exec`, and exchanged server-side. It is not stored on the PVC
or exposed through Pod logs.

### Same-origin runtime proxy

Serving DSH below the Magda origin avoids third-party-cookie and iframe-origin
problems. The proxy supports WebSockets, pins the upstream Host, caps request
bodies, authenticates before buffering, deduplicates cookie exchange, and closes
open sockets during destructive lifecycle operations.

## Related documentation

- [Agent Skills architecture](./agent-skills.md) — Registry/Storage publication
  lifecycle, typed authorization, verified `mgd` sync, catalogue, capture,
  and trusted publication tooling.
- [Agent Workspace deployment and operations](../agent-workspace-deployment.md)
  — Helm values, upgrades, Minikube, GKE alpha qualification, ingress,
  Kubernetes identity and storage cleanup.
- [Agent Workspace E2E qualification](../e2e-test-cases/agent-workspace.md)
  — reproducible test procedures and acceptance checks.
- [Workspace security and trust boundaries](./agent-workspace-security.md)
  — protected identities, credentials and **unqualified** GKE network/IAM boundaries.
- [LLM Services](./llm-services.md) — current facade/allowlist and future model-entitlement separation.
- [Agent Workspace user guide](../agent-workspace-user-guide.md) — opening, resetting and reusing Workspaces.
- [Architecture Decision Records](../adrs/) — reasons and alternatives for accepted contracts.
- [Active Agent Workspace proposals](../../design/agent-workspace/) — explicitly unimplemented features and future work (e.g. observability and audit); the working design discussion is retained in PR #3819. The implemented LLM access profiles design (#3838) is kept there as a labelled historical design; its current behaviour is in [LLM Services](./llm-services.md).
