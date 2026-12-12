# Agent-backed Chat to Magda browser qualification

Run [agent-chat.e2e.cjs](<./agent-chat.e2e.cjs>) against a real opt-in deployment with the matching web
client, web server and Agent Workspace runtime. This is an **explicit, opt-in**
integration test, not part of ordinary Jest. It uses an existing authorised test
account and the deployment's configured model; model turns can incur charges.
It makes no catalogue writes, creates no users/keys and does not reset or
terminate the workspace. It creates native conversations in the account's one
shared workspace, uploads a small synthetic CSV attachment, reads existing catalogue
metadata, creates a uniquely named synthetic PNG chart for native preview continuity,
and runs short shell sleeps for continuity qualification. It does not
reset or overwrite existing workspace analysis files.

Install Playwright in an isolated directory or provide an existing installation,
and install/select its Chromium executable. Do not commit credentials, browser
storage state, local deployment addresses or generated screenshots.

```sh
# From magda-web-client; absolute paths below are placeholders.
MAGDA_E2E_URL=https://catalogue.example.test \
MAGDA_E2E_USERNAME=existing-test-account@example.test \
MAGDA_E2E_PASSWORD_FILE=/private/password-file \
MAGDA_E2E_OUTPUT=/tmp/magda-chat-qualification \
MAGDA_PLAYWRIGHT_MODULE=/path/to/node_modules/playwright \
MAGDA_BROWSER_EXECUTABLE=/path/to/chromium \
node test/agent-chat.e2e.cjs
```

The account needs `agentWorkspace/access`, normal model access, a readable dataset
in the existing search results for `water`, and one other readable catalogue dataset
(for current-page versus explicit-other-dataset checks). The runner falls back to a
read-only unfiltered search for the second record; it never creates catalogue fixtures. The optional
`MAGDA_PLAYWRIGHT_MODULE` and `MAGDA_BROWSER_EXECUTABLE` overrides can be omitted
when Playwright and its default Chromium are installed normally. The script
trusts the supplied test site's TLS certificate, permitting a self-signed local
minikube deployment. Never use this setting for arbitrary production sites.

The launcher alone must make no lifecycle write. On deliberate drawer opening,
the runner expects automatic one-shot Start/Resume according to the first confirmed
status (READY and existing provisioning require no write); it never clicks an
initial Start/Resume button to make a failing implementation pass. Opening itself
must not submit a prompt or initiate inference.

For a disposable or non-destructively resumable test workspace, set
`MAGDA_E2E_IDLE_SUSPEND_TIMEOUT_MS` to an explicit bounded wait longer than the
**existing deployment's** inactivity/reconciliation interval, for example `300000`
on a test deployment already configured to suspend after two minutes. The optional
phase leaves the prepared drawer idle until real suspension, checks no automatic
wake-up after polling/visibility/resize/repeated launcher activation, then explicitly
clicks Resume and verifies one write and the same conversation. It does not alter
backend timeouts or simulate status. On deployments with long idle policies, omit
this phase or intentionally allow a correspondingly longer wait (maximum one hour).
Do not shorten production inactivity policy or reset an existing user's files just
to run it. Destructive lifecycle checks require a disposable test workspace.

The script exercises real native prompt submission, Markdown catalogue links,
active-turn iframe/draft continuity across repeated outer fullscreen toggles,
resize and committed SPA navigation/Back/Forward, no toggle-triggered lifecycle
writes, active-close warning, automatic per-turn context and search links without a
permanent banner or manual clear action, same-session handoff, safe separate-tab
activation of a saved link in ordinary Workspace, compact accessible desktop/mobile
controls (including 320px wrapping), and active close/reopen with explicit disconnect
and idle-close focus restoration. A native PNG preview stays open across outer
fullscreen changes without a new iframe or image source. It checks native blank lite branding and blank full
Workspace branding, and that active conversations keep native title/tabs. The lite
welcome subtitle is **Powered by Magda Agent Workspace**. All four feature/lifecycle
explanations are inside **About Magda Agent Workspace**, collapsed by default.
The temporary-workspace copy asks the agent to save important results as Magda
datasets before signing out, not to download generated workspace files (general
workspace-file download is not yet implemented; [#4062](https://github.com/magda-io/magda/issues/4062)).
These presentation assertions do not create datasets; real catalogue mutations
still require existing permissions, publication rules, access settings and user
confirmation. Saving a dataset does not imply public access. Existing catalogue
dataset/distribution downloads are unaffected.
Mouse and Enter/Space expansion/collapse, keyboard scrolling of expanded help,
390px/320px/short-view reflow, usable native composer and unchanged iframe/no-prompt
behavior are checked before any model turn. Detailed processing/cost/context-transmission
facts remain in the user/deployment/privacy documentation; removing repetitive UI
copy is not a change to actual processing or a transmission opt-out. Representative
model turns cover deictic dataset reference, an unrelated random-forest question with
no tools, an explicit different dataset, and an explicitly uploaded CSV. Ignored ambient
context is still admitted in the native turn; this is not a transmission opt-out.

The output includes loading (when an opening lifecycle panel is shown), default
collapsed welcome, expanded About help, expanded mobile help, active-conversation,
mobile and handoff screenshots, a bounded results report and
private representative-turn evidence. Keep them out of source control. A READY initial
workspace can skip the loading screen; use a naturally suspended test workspace or
controlled non-mutating presentation fixture to capture it, not destructive cleanup.
Model-behaviour checks are representative guidance qualification, not proof that an
LLM can never mishandle context; authorization and prompt/data separation remain the
technical boundaries. Failures are fatal; an unavailable model or missing dataset is
not turned into a pass.

## Catalogue detail-route redirects without model inference

Run [agent-chat-catalogue-routes.e2e.cjs](<./agent-chat-catalogue-routes.e2e.cjs>)
with the same environment variables for a focused real-deployment check. It needs
one existing readable dataset with a distribution and never creates catalogue
fixtures. Dataset and distribution base URLs must redirect to their actual
`/details` views while retaining the closed-drawer launcher. Deliberate opening
may start/resume the shared workspace through the normal one-shot mechanism.
The script checks the latest welcome copy, close/reopen, draft/iframe continuity
across detail redirects and the absence of navigation-triggered lifecycle writes.

Source/origin-validated probes from the real iframe exercise the existing context
and catalogue-navigation bridge without submitting a model turn. They verify
canonical base record URLs and clearing distribution context on return to the
dataset. Historical `version` views retain the launcher but supply null ambient
context because the bounded reference schema does not represent historical
versions. This is real UI/bridge evidence, not model or generated-Markdown
qualification; use the complete native runner separately for those behaviors.
Keep its screenshots/report private and separate from controlled fixtures.

## Controlled lifecycle presentation and accessibility

Run [agent-chat-presentation.e2e.cjs](<./agent-chat-presentation.e2e.cjs>) with the
same environment variables for separate **controlled API-fixture** qualification.
It uses the real deployed React/RSuite UI, but intercepts every lifecycle request,
never forwards a mutation, never returns READY, blocks runtime access and submits
no prompts. It covers checking/start/resume/bootstrap, suspension/deletion, paused
and absent explicit recovery (**Resume conversation** invokes the existing resume
operation), errors and uncertain outcomes, secondary diagnostics, feature-oriented
workspace guidance, the native RSuite spinner's blue theme accent, compact dialog
naming/controls, Tab boundaries, close/focus return and short/narrow
scrollable layouts. Its screenshots and counted requests are presentation evidence,
not proof of real provisioning, backend idle policy or inference behavior. Keep its
output directory separate from the real native runner's evidence.

Also manually qualify native right-sidebar image/chart, spreadsheet and document
previews, tab switching, narrow preview-only mode, native preview fullscreen,
keyboard focus and nested confirmations/approvals, mobile toolbar layout,
concurrent-session writer refusal/release, and deployment-specific inactivity,
revocation and destructive cleanup policy. The unit tests mock overlay shells
and the runtime peer, so they do not establish these browser properties.
