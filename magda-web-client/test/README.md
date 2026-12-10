# Agent-backed Chat to Magda browser qualification

Run [agent-chat.e2e.cjs](<./agent-chat.e2e.cjs>) against a real opt-in deployment with the matching web
client, web server and Agent Workspace runtime. This is an **explicit, opt-in**
integration test, not part of ordinary Jest. It uses an existing authorised test
account and the deployment's configured model; model turns can incur charges.
It makes no catalogue writes, creates no users/keys and does not reset or
terminate the workspace. It creates native conversations in the account's one
shared workspace, and runs a short shell sleep for continuity qualification.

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

The account needs `agentWorkspace/access`, normal model access, and at least one
readable dataset in the existing search results for `water`. The optional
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
writes, active-close warning, per-turn context, search links and context clear,
same-session handoff, safe separate-tab activation of the same saved link
in ordinary Workspace, mobile toolbar layout, and active close/reopen with
explicit disconnect and idle-close focus restoration. It writes a bounded results report and screenshots to
the output directory. Failures are fatal; it does not turn an unavailable model
or missing dataset into a pass.

Also manually qualify native right-sidebar image/chart, spreadsheet and document
previews, tab switching, narrow preview-only mode, native preview fullscreen,
keyboard focus and nested confirmations/approvals, mobile toolbar layout,
concurrent-session writer refusal/release, and deployment-specific inactivity,
revocation and destructive cleanup policy. The unit tests mock overlay shells
and the runtime peer, so they do not establish these browser properties.
