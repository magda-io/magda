# @magda/mgd — MAGDA Command-Line Interface

`mgd` is the local command-line interface for the
[MAGDA](https://github.com/magda-io/magda) data catalog platform, developed as
part of [epic #3648](https://github.com/magda-io/magda/issues/3648). It lets you
work with a MAGDA catalog from your terminal — or from an AI coding assistant —
without cloning the repository or running anything inside the cluster. With it
you can:

- authenticate with an API key and manage multiple site profiles;
- search the catalog by keyword or semantic similarity;
- inspect and download datasets, distributions and files (including large ones);
- create and edit dataset records, upload files, and manage custom aspects;
- call any MAGDA REST endpoint directly.

`mgd` is designed to be **script- and agent-friendly**: results go to stdout,
progress/diagnostics go to stderr, machine output is available via `--json` /
`--jsonl`, and it uses stable exit codes. It ships with an assistant "skill" so
coding agents such as Claude Code can drive it — see
[Using `mgd` with a coding agent](#using-mgd-with-a-coding-agent).

> See also: [How to create an API key](https://github.com/magda-io/magda/blob/main/docs/docs/how-to-create-api-key.md).

## Installation

Choose the installation path that suits you.

### Install with a coding agent — easiest

Copy the prompt for your coding agent and paste it into a new task. The agent
will guide you through installing both the `mgd` CLI and its MAGDA skill.

<details>
<summary><strong>Claude Code</strong> — copy this prompt</summary>

```text
Help me install and configure the MAGDA mgd CLI for use with Claude Code.

1. Detect my operating system and resolve a Node.js 22.13+ runtime. First try
   `node --version` and `npm --version`. If they report missing or too old —
   common in a non-interactive agent shell that has not loaded my login/shell
   startup files — check for an already-installed version manager (fnm, nvm,
   volta, asdf, or mise) and any Node.js 22.13+ it manages before proposing any
   system change. If a suitable managed runtime exists, make it available to this
   session's commands only (resolve its `node`/`npm` bin path, or use the
   manager's own `exec`/`run` form); do not modify my shell configuration. Settle
   on one concrete runtime and reuse the same `node`/`npm` for every later step.
   Only if no compatible runtime is found, explain the recommended install or
   upgrade and ask for my confirmation before changing my system, preferring my
   existing version manager or an official Node.js distribution. Do not use sudo
   or execute a remote installation script without explicit approval.
2. Using that resolved runtime, install the CLI with `npm install -g @magda/mgd`,
   then verify it with `mgd --version` — invoke `mgd` through the same resolved
   runtime/PATH so a global install performed via a version manager is actually
   found. If npm reports a permissions problem, explain it and recommend a
   user-level Node.js/npm setup instead of escalating privileges.
3. Install only the Claude Code skill with `mgd skills install --agent claude`
   (using the same resolved runtime). Then start a new Claude Code session so the
   newly installed skill is discovered.
4. When I am ready to configure MAGDA access, offer to open a new visible,
   interactive terminal window and start `mgd profile create default`. Ask
   before opening it. Launch only that command: do not automate keystrokes,
   capture the terminal contents, or inspect credential entry. If you cannot
   open a suitable terminal, give me the exact command to run myself.
5. Never ask me to paste an API key into chat and never put credentials in
   command arguments, source files, or shell history. I will enter the site URL,
   API-key ID, and masked API key directly in the interactive terminal. Empty
   key fields should configure anonymous access.
6. After I confirm that profile setup finished, run `mgd auth status` and report
   whether installation and connection succeeded. If any step fails, stop and
   explain the failed command and the next action; do not claim completion.
```

</details>

<details>
<summary><strong>Codex</strong> — copy this prompt</summary>

```text
Help me install and configure the MAGDA mgd CLI for use with Codex.

1. Detect my operating system and resolve a Node.js 22.13+ runtime. First try
   `node --version` and `npm --version`. If they report missing or too old —
   common in a non-interactive agent shell that has not loaded my login/shell
   startup files — check for an already-installed version manager (fnm, nvm,
   volta, asdf, or mise) and any Node.js 22.13+ it manages before proposing any
   system change. If a suitable managed runtime exists, make it available to this
   session's commands only (resolve its `node`/`npm` bin path, or use the
   manager's own `exec`/`run` form); do not modify my shell configuration. Settle
   on one concrete runtime and reuse the same `node`/`npm` for every later step.
   Only if no compatible runtime is found, explain the recommended install or
   upgrade and ask for my confirmation before changing my system, preferring my
   existing version manager or an official Node.js distribution. Do not use sudo
   or execute a remote installation script without explicit approval.
2. Using that resolved runtime, install the CLI with `npm install -g @magda/mgd`,
   then verify it with `mgd --version` — invoke `mgd` through the same resolved
   runtime/PATH so a global install performed via a version manager is actually
   found. If npm reports a permissions problem, explain it and recommend a
   user-level Node.js/npm setup instead of escalating privileges.
3. Install only the Codex skill with `mgd skills install --agent codex` (using
   the same resolved runtime). The global Codex skill installs to
   `~/.agents/skills/magda-mgd/`. Then start a new Codex task/session so the newly
   installed skill metadata is discovered.
4. When I am ready to configure MAGDA access, offer to open a new visible,
   interactive terminal window and start `mgd profile create default`. Ask
   before opening it. Launch only that command: do not automate keystrokes,
   capture the terminal contents, or inspect credential entry. If you cannot
   open a suitable terminal, give me the exact command to run myself.
5. Never ask me to paste an API key into chat and never put credentials in
   command arguments, source files, or shell history. I will enter the site URL,
   API-key ID, and masked API key directly in the interactive terminal. Empty
   key fields should configure anonymous access.
6. After I confirm that profile setup finished, run `mgd auth status` and report
   whether installation and connection succeeded. If any step fails, stop and
   explain the failed command and the next action; do not claim completion.
```

</details>

<details>
<summary><strong>opencode</strong> — copy this prompt</summary>

```text
Help me install and configure the MAGDA mgd CLI for use with opencode.

1. Detect my operating system and resolve a Node.js 22.13+ runtime. First try
   `node --version` and `npm --version`. If they report missing or too old —
   common in a non-interactive agent shell that has not loaded my login/shell
   startup files — check for an already-installed version manager (fnm, nvm,
   volta, asdf, or mise) and any Node.js 22.13+ it manages before proposing any
   system change. If a suitable managed runtime exists, make it available to this
   session's commands only (resolve its `node`/`npm` bin path, or use the
   manager's own `exec`/`run` form); do not modify my shell configuration. Settle
   on one concrete runtime and reuse the same `node`/`npm` for every later step.
   Only if no compatible runtime is found, explain the recommended install or
   upgrade and ask for my confirmation before changing my system, preferring my
   existing version manager or an official Node.js distribution. Do not use sudo
   or execute a remote installation script without explicit approval.
2. Using that resolved runtime, install the CLI with `npm install -g @magda/mgd`,
   then verify it with `mgd --version` — invoke `mgd` through the same resolved
   runtime/PATH so a global install performed via a version manager is actually
   found. If npm reports a permissions problem, explain it and recommend a
   user-level Node.js/npm setup instead of escalating privileges.
3. Install only the opencode skill with `mgd skills install --agent opencode`
   (using the same resolved runtime). Then start a new opencode session so the
   newly installed skill is discovered.
4. When I am ready to configure MAGDA access, offer to open a new visible,
   interactive terminal window and start `mgd profile create default`. Ask
   before opening it. Launch only that command: do not automate keystrokes,
   capture the terminal contents, or inspect credential entry. If you cannot
   open a suitable terminal, give me the exact command to run myself.
5. Never ask me to paste an API key into chat and never put credentials in
   command arguments, source files, or shell history. I will enter the site URL,
   API-key ID, and masked API key directly in the interactive terminal. Empty
   key fields should configure anonymous access.
6. After I confirm that profile setup finished, run `mgd auth status` and report
   whether installation and connection succeeded. If any step fails, stop and
   explain the failed command and the next action; do not claim completion.
```

</details>

For skill installation locations, project-scoped installs, refreshes and
removal, see [Installing the skill](#installing-the-skill).

### Install manually

`mgd` requires **Node.js ≥ 22.13** and nothing else: Agent Skill synchronization
uses only portable Node.js filesystem APIs, plus the built-in `node:sqlite`
module for its lock (no Python, native addon or extra runtime). Install it
globally so the `mgd` command is on your `PATH`:

```sh
npm install -g @magda/mgd
mgd --version
```

Or run it without installing:

```sh
npx @magda/mgd <command>
```

Global installation is recommended when using `mgd` with a coding agent because
the installed skill expects the command to remain available on your `PATH`.

The package is self-contained and ships assistant guidance under
[`skills/`](./skills/).

## Two different skill command families

- `mgd skills install|uninstall` installs the package's bundled `magda-mgd`
  guidance for coding agents. Its existing behavior is unchanged.
- `mgd agent-skill` manages Registry-backed Agent Skill publications, explicit
  working directories, and synchronized installations. It uses the active `mgd`
  profile and `type=system|user` terminology.

```sh
mgd agent-skill init my-skill --type user
mgd agent-skill validate ./my-skill --type user
mgd agent-skill publish ./my-skill            # --type user is the default
mgd agent-skill list --type all
mgd agent-skill show user/agent-skill-<user-uuid>-my-skill
mgd agent-skill pull user/agent-skill-<user-uuid>-my-skill -o ./review-copy
mgd agent-skill sync [--force]
mgd agent-skill delete user/agent-skill-<user-uuid>-my-skill

# Sharing (#3861): owners share; recipients explicitly install.
mgd agent-skill share user/agent-skill-<user-uuid>-my-skill <recipient-uuid>
mgd agent-skill unshare user/agent-skill-<user-uuid>-my-skill <recipient-uuid>
mgd agent-skill recipients user/agent-skill-<user-uuid>-my-skill
mgd agent-skill list --shared
mgd agent-skill install user/agent-skill-<publisher-uuid>-their-skill [--as <name>]
mgd agent-skill installations
mgd agent-skill uninstall <installed-name>
mgd agent-skill access system/agent-skill-system-x [--public|--no-public] [--org-unit <id>|--clear-org-unit]
```

`init`, local edits, `pull`, and `validate` never publish. Only an explicit
`publish` creates or replaces a remote publication. A `pull`ed or previously
published working directory records the remote checksum: ordinary publish/delete
fails if the publication has changed since that checksum, while `--force`
deliberately uses the newest remote checksum. A failed create is never
converted into replacement.

With `--json`, a failed `publish` or `delete` says what is known about the
write in its error object:

- an HTTP 4xx `status` with no `outcome` is a confirmed rejection;
- `"outcome": "not-sent"` means the request could not be delivered;
- `"outcome": "unknown"` (a timeout, dropped connection, 5xx or unreadable
  response after sending) means the server may already have applied it.
  `details.target` then names the intended `type`, `id`, `name` and archive
  `checksum`.

Never resend an unknown write blindly: once the service is reachable, compare
`mgd agent-skill show <type>/<id>` with the target. Neither command retries a
write itself. A delete confirmed by the server but followed by a local
bookkeeping failure reports `"deleted": true, "localCache": "failed"`.

### Synchronized installations

On a local computer, `sync` downloads only the authenticated user's own READY
user publications and the shared skills they explicitly installed (never system
skills, and never a shared skill that was not installed; use explicit
`pull system/<id>` to inspect one), verifies every ZIP checksum and its
metadata, and installs an
**independent real-directory copy** into every detected harness root:
`~/.claude/skills`, `~/.agents/skills` (Codex), `$XDG_CONFIG_HOME/opencode/skills`
and, when `DSH_HOME` is set, `$DSH_HOME/skills`. Overlapping roots are
deduplicated; `$MGD_AGENT_SKILL_DIR` is an explicit single-target override (used
by the Workspace Sandbox). There are no symlinks and no shared working copy:
edit any copy freely, then `publish` it.

Each installed skill is self-describing. Its root-level
`.magda-skill-install.json` (format version, source account key, publication
id/type, installed baseline checksum and content digest, random installation
id; never credentials) is the **only record of that installation**. `mgd`
finds installations by scanning each harness root, so there is no installation
index or journal. The only other state is your profile configuration and, under
`${XDG_DATA_HOME:-~/.local/share}/mgd/agent-skills/sources/<key>/`, each
verified account's publication snapshot, immutable archives and `pull`
working-directory provenance (key = hash of canonical MAGDA API URL, tenant and
user UUID).

An installed shared skill is the publisher's verified ZIP, copied under the
recipient's installed name. When installed under an alias, only the
frontmatter `name:` line of the local `SKILL.md` is rewritten; the publisher's
archive and checksum are unchanged. Its marker also records the recipient's
installation record and alias. If sharing is revoked or the source deleted,
the manifest says so authoritatively: the next successful sync removes clean
copies (edited ones conflict until `--force`) and reports
`INSTALLATION_SOURCE_UNAVAILABLE` until you `uninstall` it. Revocation stops
future downloads; it cannot erase copies already on a computer at that moment.

A sync considers the names in the current profile's verified manifest plus
every directory carrying a valid marker, whichever profile installed it.
Everything else is ignored, including a former MAGDA skill whose publication
and marker have both been removed; delete such a folder yourself if needed.

| Situation                                                                       | `sync`                             | `sync --force` |
| ------------------------------------------------------------------------------- | ---------------------------------- | -------------- |
| Desired skill missing (e.g. deleted manually)                                   | installed                          | installed      |
| Marked copy unchanged since installed, newer version published                  | updated                            | updated        |
| Metadata missing/invalid/stale, full content equals the publication             | metadata repaired, files untouched | same           |
| Marked copy edited, or same-name directory with different content               | **conflict, kept**                 | replaced       |
| Marked clean copy no longer desired (removed remotely, or from another profile) | removed                            | removed        |
| Marked edited copy no longer desired                                            | **conflict, kept**                 | removed        |
| Unmarked directory whose name is not desired                                    | ignored                            | ignored        |
| Symlink, special file, symlinked root, reserved bundled name                    | refused                            | refused        |

An online sync works in two phases. First it fetches the complete current
manifest and obtains every required publication ZIP, verified against the
manifest checksum. A cached ZIP is reused only when its checksum matches
exactly, e.g. one this machine just published. If the manifest is unavailable
or carries a warning, or any required download or validation fails, the sync
stops **before any installed skill changes, even with `--force`**. It never
falls back to an older cached version, keeps the previously verified snapshot,
and asks you to retry later.

Only then are local installations reconciled. Every conflict is reported (skill,
harness, path, installed source and remedy) and blocks only that installation;
all other clean updates, clean removals, installs and metadata repairs proceed.
`--force` is your explicit consent to discard conflicting local content; it never
bypasses remote verification, authorization or the unsafe-path rules. Each skill
is updated independently: a new tree is staged complete (marker included) beside
the root, the old one moves to a per-skill backup, and the new one is renamed into
place. If one harness hits a disk error, the skills already updated elsewhere stay
updated; the result is `partial` with exact paths, and the next sync converges. A
crash leaves a recognizable `.magda-skill-staging/` entry that the next sync
restores, or completes only after checking the new tree's full content digest;
anything ambiguous is kept and reported, never deleted. Any result other than
`success` exits nonzero.

`publish <installed-copy>` publishes to **the account recorded in the copy's
marker**, whatever profile is active: it finds a configured profile whose
credentials authenticate as exactly that instance, tenant and user, excludes
only the marker from the ZIP, and replaces the same publication with `If-Match`
on the installed baseline (`--force` overwrites a newer version of your own
publication). If no such credentials work, it refuses; it never falls back to
another account. Only that copy's baseline is updated; run `mgd agent-skill sync`
to update other harness copies. `pull` working directories likewise publish back
to the account they came from. Every publish caches the exact ZIP the server
acknowledged, so a later sync reuses it instead of downloading it again; this
does not mark the rest of the manifest as freshly verified. If that local
bookkeeping fails, the command says the remote publication still succeeded.

An installed copy of a skill **shared by another user** is never published to
that user's skill. Plain `publish` refuses and explains the alternative:
`publish --force` publishes your edited copy as **your own** user skill under
its installed name, replacing your installation (the original is unchanged).
It authenticates as the recipient account recorded in the copy, checks your
publish and uninstall permissions before changing anything, and rebinds only
that copy. If the installation was removed but the publication was not yet
created, your files are kept and rerunning the command finishes the fork.

### Profiles

`mgd profile use <name>` first **saves the new active profile**, then reconciles
its previously verified snapshot with the same engine, **without network
access**. Synchronization problems never undo the switch: the command reports
them (with the installed source of each conflicting copy), exits nonzero, and
older-profile copies may stay visible to your coding agents until resolved:

```text
Active profile: prod
Agent Skill sync: PARTIAL
  - analyse-csv [claude] ~/.claude/skills/analyse-csv
    Installed source: dev
    LOCAL_MODIFICATION: Publish it with `mgd agent-skill publish ~/.claude/skills/analyse-csv`,
    or discard and reconcile with `mgd agent-skill sync --force`.
```

`--force` forces that reconciliation; `--sync-skills` adds an explicit online
sync (combinable with `--force`). A profile with no verified cache is selected,
but nothing is reconciled or removed until you run `mgd agent-skill sync`.
`profile use` (both its selection write and reconciliation) and
`profile create/update/remove` run under the same operation lock as sync and
publish, so they never interleave; a concurrent operation fails fast with a
retryable "already running" error, and the lock is released automatically if
a process exits or crashes. The lock is an OS file lock on files in
`~/.local/state/mgd/locks/`, one for the data folder and one per skill root.
That `~` is the home folder in your account record: the lock ignores `HOME` and
the XDG variables, so every `mgd` you run shares it even when tools set those
differently. To move the lock folder, set `MGD_AGENT_SKILL_LOCK_DIR` to an
absolute path, and use the same value in every process that shares a data folder
or skill root; processes with different values do not lock each other out.
`profile create/update/remove` change configuration
only and never delete installed skills. One-off `MGD_PROFILE` or credential/base-URL overrides may
refresh an isolated cache but never change the machine-wide installations.

DSH `0.2.1-alpha.1`, Claude Code, Codex and OpenCode discover these copied
directories (including the metadata file). Local CLI sync never writes a remote
Workspace status. The Manager-triggered Sandbox mode uses the same engine with
visible system plus own user skills and one DSH root; Workspace READY remains
independent of sync success.

State written by pre-release builds of this feature (symlink projections,
`projection.json`, `installation-index.json`, `operation-journal.json`) is
ignored and never deleted. Remove those files and any leftover symlinked skill
paths (which `sync` reports as unsafe) to start clean.

> **System bundle cost:** system skills may contain scripts, images, and other
> regular resources. They are synchronized only into MAGDA Workspaces, not local
> harnesses. Every selected Workspace bundle must still be downloaded, validated,
> and stored on the user's persistent volume; prefer small instructional skills
> that fetch large datasets or models on demand.

## Quick start

```sh
# 1. Create a profile (prompts for site URL, API key ID and key; or pass them as flags)
mgd profile create default

# 2. Confirm who you are and where
mgd auth status

# 3. Search
mgd search datasets "climate temperature"
mgd search semantic "rainfall impact on crop yield"    # if semantic search is available

# 4. Inspect and download
mgd dataset get magda-ds-<uuid>
mgd dataset distributions magda-ds-<uuid> --jsonl
mgd dist download magda-dist-<uuid> -o data.csv
```

## Authentication and profiles

### Setting up a profile

Create an API key in the MAGDA web UI first
([**Settings → API Keys**](https://github.com/magda-io/magda/blob/main/docs/docs/how-to-create-api-key.md)),
then create a profile:

```sh
mgd profile create default
# or non-interactively:
mgd profile create default --url https://dev.magda.io --key-id <id> --key <key>
```

- The profile `<name>` is **required** — there is no implicit target, so you
  can't accidentally set up the wrong profile.
- `--url` accepts either a **site URL** (`https://dev.magda.io`) or a full **API
  base URL** — `mgd` normalises it by probing `<url>` first, then `<url>/api`, so
  non-standard gateway mounts work.
- Any of `--url` / `--key-id` / `--key` you don't pass is **prompted for** (the
  key is entered hidden). Credentials are verified against the API before saving.
- Leave the API key ID empty to configure **anonymous** access (MAGDA supports
  anonymous read access to public data).
- `create` **refuses to overwrite** an existing profile — use `profile update`
  to change one, or `profile remove` to delete it first.

### Managing profiles

Credentials are stored per named profile in `~/.config/mgd/config.json`
(respecting `$XDG_CONFIG_HOME`), with restrictive permissions (`0600` file,
`0700` directory). The default profile is named `default`. Every `profile`
subcommand **except `list`** takes a required positional `<name>`.

```sh
mgd profile create prod --url https://prod.example.com   # create a new profile
mgd profile update prod --key-id <id> --key <key>        # patch only the given fields
mgd profile update prod --bucket my-bucket               # store a storage bucket ("" clears it)
mgd profile list                                         # list profiles
mgd profile use prod                                     # switch the active profile
mgd profile remove prod                                  # delete a profile
mgd auth status                                          # who am I, where
```

- **`profile update <name>`** changes **only** the fields you pass
  (`--url` / `--key-id` / `--key` / `--bucket`); it does **not** prompt, errors if
  you pass no field, and errors if the profile doesn't exist. Handy for rotating a
  key. Moving a profile to another site with `--url` drops its stored bucket
  unless you pass `--bucket` too.
- **`profile remove <name>`** deletes the profile; if it was the active one, the
  active profile resets to `default`.
- **`mgd auth login`** is a **deprecated** alias of `profile create` (it keeps
  its `--profile <name>` flag, defaulting to `default`) and prints a notice.
  **`mgd auth logout` has been removed** — use `mgd profile remove <name>`.

`mgd auth status` reports the active profile, base URL and the identity returned
by the server; it shows `anonymous` when no credentials are configured.

The **active profile** is whichever `mgd profile use <name>` last selected (saved
as `activeProfile` in the config). For any command, the profile is resolved in
this order of precedence:

1. **`MGD_PROFILE`** (environment) — use this named profile for a single
   invocation, overriding the active profile;
2. the **active profile** set by `mgd profile use`;
3. the profile literally named **`default`**.

Independently of which profile is selected, `MGD_BASE_URL` / `MGD_API_KEY_ID` /
`MGD_API_KEY` override the corresponding fields of the resolved profile — and when
all three are set, no config file is read or written (see below).

### Environment variables (CI / agents)

Environment variables override the stored profile and are ideal for CI or
ephemeral containers. When all three of `MGD_BASE_URL`, `MGD_API_KEY_ID` and
`MGD_API_KEY` are set, **no config file is read or written**:

| Variable                   | Purpose                                                                                                                                                              |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MGD_BASE_URL`             | Site or API base URL                                                                                                                                                 |
| `MGD_API_KEY_ID`           | API key ID                                                                                                                                                           |
| `MGD_API_KEY`              | API key value                                                                                                                                                        |
| `MGD_PROFILE`              | Select a stored profile by name                                                                                                                                      |
| `MGD_BUCKET`               | Storage bucket for dataset files                                                                                                                                     |
| `MGD_AGENT_SKILL_LOCK_DIR` | Agent Skill lock folder, an absolute path (default `~/.local/state/mgd/locks` in the account's home); use the same value in every process that shares a skill folder |
| `NO_COLOR`                 | Disable ANSI colour (also via `--no-color`)                                                                                                                          |

```sh
export MGD_BASE_URL="https://dev.magda.io/api"
export MGD_API_KEY_ID="…"
export MGD_API_KEY="…"
mgd auth status
```

### Storage bucket

Dataset files live in the site's storage bucket, which varies between sites
(`magda-datasets` is only magda's default). Records refer to a file as
`magda://storage-api/<datasetId>/<distId>/<file>`, without the bucket, so
`dataset add-file`, `dist download`, `dist replace-file` and `dist remove` need
to know it. They pick it in this order:

1. **`--bucket <bucket>`**;
2. **`MGD_BUCKET`** (environment);
3. the profile's **`bucket`** (`mgd profile create|update --bucket`);
4. the site's own `defaultDatasetBucket`, which mgd asks the storage API for
   (`GET /v0/storage/config`, once per command, never saved). Only a storage
   API too old to have that endpoint (it answers 404) makes mgd ask
   `<site>/server-config.js` instead;
5. `magda-datasets`, when an older site doesn't say either: it has no
   `server-config.js` (404), or one that doesn't name the bucket.

If the storage API can't be reached within 10 seconds (retries included),
answers with an error, or answers with a configuration that doesn't name the
bucket, mgd reports that rather than guessing. So does an older site whose
`server-config.js` can't be read or isn't a magda site configuration. Pass
`--bucket` or set `MGD_BUCKET` to skip the lookup.
`dist remove` finds the bucket before it changes anything, so such an error
leaves the distribution in place (`--keep-files` removes it without touching
its stored files). A profile's stored bucket is used only for the profile's own
site: not when `MGD_BASE_URL` points mgd at another site.

**Bucket overrides are for supplying or correcting the site's dataset bucket,
not for storing individual distributions elsewhere.** The web client, and mgd
without the same override, look for a distribution's file in the site's
bucket, so a file stored in another bucket can't be downloaded from the web
UI. `dataset add-file` and `dist replace-file` warn when the bucket they're
about to use isn't the one the site reports. To store a file in another bucket
on purpose, use `mgd file upload`; `file upload` and `file download` always
take the bucket explicitly.

When the storage API refuses a request to a bucket the site doesn't use (for
example `400 … Valid and authorized credentials required` for a bucket that
doesn't exist), the error's hint names the bucket the site keeps dataset files
in.

## Output modes, scripting and exit codes

- **stdout** carries the result; **stderr** carries progress, warnings and error
  details. Suppress diagnostics with `2>/dev/null`.
- `--json` prints one pretty JSON document. `--jsonl` prints one JSON object per
  line for list results — ideal for streaming into `jq`, `grep`, `xargs`, etc.
- Read and list commands emit their data as JSON. The aspect/record mutations
  (`aspect create`, `dataset aspect set`/`delete`, `dataset`/`dist update`) print a
  compact `{…, "ok": true}` result in `--json` mode, while `aspect get` /
  `dataset aspect get` emit JSON already (the flag is optional there). Downloads
  write the file itself and take no `--json`.
- In `--json`/`--jsonl` mode, errors are emitted to stderr as a structured object
  `{"error":{"code","message","status","hint"}}` so agents can parse failures.

```sh
# titles of the first 20 datasets matching a query
mgd search datasets "water quality" --limit 20 --jsonl | jq -r '.title'
```

### Exit codes

| Code | Meaning                                            |
| ---- | -------------------------------------------------- |
| `0`  | Success                                            |
| `1`  | General runtime / API error                        |
| `2`  | Usage error (bad argument, flag or env var)        |
| `3`  | Authentication error (missing/invalid credentials) |
| `4`  | Not found (record or object does not exist)        |

## Searching the catalog

MAGDA offers two complementary search modes:

```sh
# Keyword / faceted search — best for known terms, filters, pagination
mgd search datasets "rainfall" --limit 10 --offset 0

# Semantic (embedding) search — best for conceptual, natural-language queries
mgd search semantic "impact of drought on crop yield"
```

Use keyword search when you know the vocabulary; use semantic search when the
wording differs from the dataset's metadata. Semantic search requires a
deployment with the semantic-search components installed — on sites without it,
`mgd search semantic` returns a clear `semantic-search-unavailable` error (a
non-zero exit) rather than failing silently, so you can fall back to keyword
search. A useful recipe is to run both with `--jsonl` and merge/de-duplicate by
dataset ID.

## Inspecting datasets and distributions

```sh
mgd dataset get magda-ds-<uuid>                       # dataset record
mgd dataset get magda-ds-<uuid> --json                # full record as JSON
mgd dataset get magda-ds-<uuid> --aspect <aspectId>   # just one aspect
mgd dataset distributions magda-ds-<uuid> --jsonl     # its distributions
mgd dist get magda-dist-<uuid> --json                 # a single distribution
```

`--json` returns the **complete** record with every aspect attached to it,
including any custom aspects you have set (`mgd aspect create` + `--aspect` /
`mgd dataset aspect set`). Human-mode output shows the curated highlights only;
pass `--json` (and pipe through `jq`) to see everything.

Distribution records carry metadata under aspects such as
`dcat-distribution-strings` (title, format, `downloadURL`/`accessURL`). Use
`--jsonl` + `jq` to pull out just the fields you need.

## Downloading data

```sh
mgd dist download magda-dist-<uuid> -o data.csv         # to a file
mgd dist download magda-dist-<uuid> -o - | head         # stream to stdout
mgd file download <bucket>/<datasetId>/<distId>/<fileName> -o data.csv   # by bucket/key
```

`mgd dist download` resolves the distribution's `downloadURL`: MAGDA-hosted
`magda://storage-api/…` URLs are fetched through the gateway (with your
credentials); plain `http(s)://` URLs are fetched directly (no MAGDA auth headers
sent to third-party hosts). For large files, downloads use HTTP **Range**
requests and support `--resume` to continue an interrupted transfer:

```sh
mgd dist download magda-dist-<uuid> -o big.tif --resume
```

## Creating and editing datasets

`mgd` reproduces the same end-state record operations as the web "Add Dataset"
wizard, so datasets you create or edit with the CLI remain fully editable in the
web UI. New datasets are created as **drafts** unless you pass `--publish`.

```sh
# 1. Create a draft dataset
mgd dataset create \
  --title "River gauge readings 2025" \
  --desc "Daily river height and flow measurements." \
  --json                                              # -> magda-ds-<uuid>

# 2. Upload a file and attach it as a distribution
mgd dataset add-file magda-ds-<uuid> ./readings.csv --title "2025 readings" --format csv

# 3. Register a link-only distribution (no upload)
mgd dataset add-file magda-ds-<uuid> --access-url https://example.org/data.csv --title "Source data"

# 4. Update metadata
mgd dataset update magda-ds-<uuid> --title "River gauge readings (2025, v2)"

# 5. Replace the file behind a distribution (adds a new version entry)
mgd dist replace-file magda-dist-<uuid> ./readings-corrected.csv

# 6. Publish — cascades to the dataset's distributions (--without-distributions to opt out)
mgd dataset publish magda-ds-<uuid>          # unpublish the same way
mgd dist publish magda-dist-<uuid>           # or flip a single distribution
```

`add-file` and `replace-file` record each distribution's format in
`dcat-distribution-strings.format`. It is detected from the file name, or for
`--access-url` from the URL path, and a compression suffix is skipped
(`data.csv.gz` is `CSV`). `--format` overrides the detected format. `mgd`
doesn't write the `dataset-format` aspect: that is `magda-minion-format`'s job,
and consumers such as the semantic indexers fall back to the DCAT format
without it.

Datasets created by the CLI are stamped with a `source` aspect
(`{"id":"magda","name":"Magda CLI (mgd)","type":"internal","url":<site>}`) — the
same `id` the web client uses, so they show up as editable records in the web
metadata tools, with a distinct `name` marking their CLI provenance.

> **Publishing is a deliberate step.** Create as a draft, review, then publish
> explicitly. `add-file` / `replace-file` are multi-step operations; if a step
> fails after the upload, `mgd` rolls back the uploaded object where it can and
> prints the exact commands to finish or undo — it never leaves silent partial
> state.

> **Versioning.** The CLI maintains the application-managed `version` aspect
> automatically: `dataset create` / `add-file` seed and tag the initial
> version, and `dataset update`, `dist update`, `dist replace-file`,
> `add-file` and `dist remove` bump the changed record's version (tagged with
> the registry event id, so past versions work with the registry's
> time-travel API). `publish` / `unpublish` don't bump versions (lifecycle
> state, not content). Don't hand-edit the `version` aspect; `dataset aspect set` / `aspect patch` / `aspect delete` are the manual escape hatch and
> never auto-bump.

### Publishing organisation

A dataset's publisher is an organisation record, referenced by
`dataset-publisher` and mirrored as a name in `dcat-dataset-strings.publisher`.
`mgd` never sets one, or creates an organisation, on its own. Its commands let
an agent (or you) find, create and assign one after the user decides:

```sh
# Ranked suggestions (read-only): site default, the source dataset's publisher,
# organisations you created, your recent datasets' publishers, names you pass
mgd publisher suggest magda-ds-<uuid> --hint "Bureau of Meteorology" --json

# Create a new site-wide organisation (refuses an exact duplicate)
mgd publisher create "Corella Grower Network" --json         # -> { id, ... }

# Assign it: sets both publisher fields together and bumps the version
# (--replace to change a publisher the dataset already has)
mgd publisher set --org <organisationId> magda-ds-<uuid> --json
```

`dataset publish`, `create --publish`, `update` and `add-file` report the
dataset's `publisher` in their `--json` output (`null` when there's none, with a
note in human mode). The bundled skill's
[`publisher.md`](./skills/publisher.md) describes how an agent asks the user. See
[ADR 0015](https://github.com/magda-io/magda/blob/main/docs/docs/adrs/0015-explicit-mgd-publisher-commands.md)
for why these commands exist.

### Common aspects

Records carry data in named **aspects**. The ones the CLI reads or writes most:

| Aspect                      | Record                 | Holds / notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dcat-dataset-strings`      | dataset                | `title`, `description`, `keywords`, `themes`, `languages`, `issued`/`modified`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `dcat-distribution-strings` | distribution           | per-file `title`, `format`, `downloadURL`, `accessURL`, `byteSize`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `publishing`                | dataset & distribution | `{ "state": "draft" \| "published" }` — use `publish`/`unpublish`, don't hand-edit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `dataset-distributions`     | dataset                | `{ "distributions": [<distId>, …] }` — CLI-managed by `add-file`/`dist remove`; don't hand-edit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `version`                   | dataset & distribution | CLI-managed history — don't hand-edit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `access-control`            | dataset                | `ownerId`, `orgUnitId`, `constraintExemption`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `source`                    | dataset                | provenance (`id: "magda"`, `name: "Magda CLI (mgd)"`, `type`, `url`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `dataset-publisher`         | dataset                | `{ "publisher": "<organisation record id>" }` — publishing org shown in the web UI. The value is an organisation **record id**, not a name; assign it with `mgd publisher set` (see [Publishing organisation](#publishing-organisation)). There's no `--publisher` flag on `dataset create`/`update`                                                                                                                                                                                                                                                                                                                                                             |
| `temporal-coverage`         | dataset                | _optional_ — `{ "intervals": [{ "start", "end" }] }`; set manually when the data spans a time range                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `spatial-coverage`          | dataset                | _optional_ — bounding box / named region; set manually when the data has a spatial extent                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `data-dictionary`           | distribution           | _optional_ — normalized structure of the file/API: `{ "schemaVersion": "1.0", "entities": [{ "id", "name", "fields": [{ "path", "name", "type", … }] }], "provenance": { "method", "reviewStatus" } }`. Write with `dataset aspect set <distId> data-dictionary @dict.json`; don't `aspect patch` inside `entities` (arrays are combined, not merged by id). See the [Data Dictionary guide](https://github.com/magda-io/magda/blob/main/docs/docs/data-dictionary.md)                                                                                                                                                                                           |
| `distribution-contract`     | distribution           | _optional_ — how to access/query the file/API: `{ "schemaVersion": "1.0", "protocol", "endpointUrl", "authentication": { "type", … }, "operations": [{ "id", "method", "path", "parameters": [{ "name", "location", "type", … }], "response": { "dictionaryEntity", … } }], "provenance": { "method", "reviewStatus" } }`. Descriptive only: never put credentials in it. Write with `dataset aspect set <distId> distribution-contract @contract.json`; don't `aspect patch` inside `operations` (arrays are combined, not merged by id). See the [Distribution Contract guide](https://github.com/magda-io/magda/blob/main/docs/docs/distribution-contract.md) |

### Custom aspects

The registry supports user-defined aspects with JSON-schema validation. `mgd`
exposes them (the web UI does not):

```sh
# aspect definitions
mgd aspect list
mgd aspect get <aspectId>
mgd aspect create <aspectId> --name "My Aspect" --schema @schema.json
mgd aspect delete <aspectId>                     # only if no record data references it

# aspect data on any record (dataset or distribution)
mgd dataset aspect get    magda-ds-<uuid> <aspectId>
mgd dataset aspect set    magda-ds-<uuid> <aspectId> @data.json    # full replace: inline JSON, @file, or - for stdin
mgd dataset aspect patch  magda-ds-<uuid> <aspectId> '{"keywords":["a","b"]}'  # partial: merge these fields, keep the rest
mgd dataset aspect delete magda-ds-<uuid> <aspectId>
```

Use `set` to **replace** the whole aspect and `patch` to change **only the
supplied fields** (a server-side deep merge via the registry's `?merge=true`, so
untouched fields survive). For advanced RFC 6902 operations (remove/test/move),
call the raw endpoint: `mgd api request PATCH /v0/registry/records/<id>/aspects/<aspectId> --body @patch.json`.

Every mutation command also accepts repeatable `--aspect <id>=<json|@file|->` to
attach custom aspect data at create/update time.

## Uploading files directly to storage

```sh
mgd file upload ./big.tif --bucket <bucket> --key path/to/big.tif --record-id magda-ds-<uuid>
```

Large files automatically use **multipart** upload (one bounded part at a time,
constant memory); smaller files use a single request. mgd reads the site's
limits from the storage API (`GET /v0/storage/config`) before it starts:

- files from the site's recommended part size (16 MB by default), or too large
  for its single-request `uploadLimit`, go in parts;
- parts are the site's recommended size, kept between its minimum (5 MB) and
  maximum part size, or bigger when the file would otherwise need more parts
  than the site allows (`maxParts`, 10,000). A site whose storage API doesn't
  report `maxParts` is older and can't complete an upload of more than about
  1,600 parts, so mgd keeps to 1,500 there. The response that starts the
  upload decides: if it doesn't report `maxParts`, the upload keeps to 1,500
  parts. Full 10,000-part support needs every storage API replica upgraded;
  while replicas are part way through an upgrade, a large upload can still be
  refused when it completes. A file too large even at the site's maximum part
  size is refused before anything is uploaded, naming the setting to raise
  (`storage-api.maxPartSize`);
- `--part-size <size>` (bytes, or e.g. `32mb`) is checked against the same
  limits before the upload starts. When the site's limits can't be read, only
  the fixed ones (10,000 parts, 5 MB minimum) are checked then, and the
  response that starts the upload decides the rest;
- a part that fails with a network error or a server error, or whose answer is
  cut off or has no etag, is sent again (up to 3 attempts) before the upload is
  given up and its parts discarded. Starting and completing the upload aren't
  retried;
- `--single-shot`, and the single request mgd falls back to when the storage
  API doesn't take uploads in parts, are refused before uploading when the
  file is larger than the site's `uploadLimit`.

Multipart needs a deployment that exposes the multipart storage endpoints
(`/v0/storage/multipart/{initiate,part,complete,abort}`); older deployments fall
back to single-shot upload automatically (`--single-shot` forces it). Pass
`--record-id <datasetId>` so record-linked storage authorization applies.

## Raw API access

For endpoints without a curated command, call the REST API directly — with your
credentials and structured error handling:

```sh
mgd api request GET /v0/registry/records/<id> --query aspect=dcat-dataset-strings --json
mgd api request POST /v0/registry/records --body-file record.json
echo '{"active":true}' | mgd api request PUT /v0/some/endpoint --body -
```

## Command reference

| Command                                                     | Description                                                                                         |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `profile create <name>` / `update <name>` / `remove <name>` | Create / patch / delete a site profile                                                              |
| `profile list` / `profile use <name>`                       | List / switch profiles                                                                              |
| `auth status`                                               | Show the active profile and authenticated user                                                      |
| `auth login`                                                | Deprecated alias of `profile create` (`--profile`)                                                  |
| `search datasets <query>`                                   | Keyword dataset search                                                                              |
| `search semantic <query>`                                   | Semantic (embedding) search                                                                         |
| `dataset get <id>`                                          | Fetch a dataset record                                                                              |
| `dataset distributions <id>`                                | List a dataset's distributions                                                                      |
| `dataset create`                                            | Create a dataset (draft by default)                                                                 |
| `dataset update <id>`                                       | Update dataset metadata                                                                             |
| `dataset add-file <id> [file]`                              | Upload/attach a distribution (or `--access-url`)                                                    |
| `dataset aspect get/set/patch/delete <recordId> <aspectId>` | Read/write custom aspect data on any record (`set`=replace, `patch`=merge)                          |
| `publisher suggest [datasetId...]`                          | Suggest publishing organisations (read-only)                                                        |
| `publisher create <title>`                                  | Create a site-wide publishing organisation                                                          |
| `publisher set --org <id> <datasetId...>`                   | Set datasets' publishing organisation (both fields; bumps version)                                  |
| `dist get <id>` / `dist update <id>`                        | Inspect / edit a distribution                                                                       |
| `dist download <id>`                                        | Download a distribution's file (`--resume`)                                                         |
| `dist replace-file <id> <file>`                             | Replace a distribution's file, bump version                                                         |
| `dist remove <id>`                                          | Remove a distribution from its dataset (deletes record + stored files; `--keep-files` to keep them) |
| `file upload <file>` / `file download <bucket/key>`         | Direct storage transfer                                                                             |
| `aspect list` / `get <id>` / `create <id>` / `delete <id>`  | Manage aspect definitions                                                                           |
| `api request <method> <path>`                               | Call any MAGDA API endpoint                                                                         |
| `skills install [--agent <name>]`                           | Install the agent skill (all agents, global by default)                                             |
| `skills uninstall [--agent <name>]`                         | Remove the agent skill                                                                              |

Run `mgd --help` or `mgd <command> --help` for full option documentation.

## Using `mgd` with a coding agent

`mgd` ships with a tool-agnostic assistant **skill** so an LLM coding agent can
drive the catalog safely. The skill uses **progressive loading**: `SKILL.md`
holds the always-needed core plus a router, and the agent reads only the
reference file its current task needs — so adding procedures keeps the
per-task context footprint small. The [`skills/`](./skills/) folder contains:

- **`SKILL.md`** — the Agent-Skill wrapper (`name` + `description` frontmatter)
  **and** the always-loaded core: ground rules, the `set` vs `patch` safety
  rule, a command index, error triage, and a router mapping each task to the
  reference file to read. Auto-discovered by Claude Code, Codex and opencode;
- **`search.md`** — keyword vs semantic search, inspect, and download recipes;
- **`authoring.md`** — create → enrich → add-file → publish, the common-aspects
  reference, and custom/domain aspects;
- **`publisher.md`** — when to raise a missing publishing organisation, the
  question card built from `mgd publisher suggest` (ranked suggestions, "Leave
  it for now", free text), and acting on the answer with `publisher create` /
  `set`;
- **`preview.md`** — making remote/link distributions preview (the
  `dataset-format`-beats-`dcat-distribution-strings.format` precedence rule, a
  format → preview matrix, the ArcGIS FeatureServer/GeoJSON workaround, the
  proxy allow-list 403 symptom, and `visualization-info` chart axes);
- **`dataset-elicitation.md`** — "metadata consultant" behaviour for guided
  dataset creation (infer before asking, quick vs guided path, confirm-then-write).

### Installing the skill

Install it with the built-in installer. By default it installs for **all three
agents, globally**, so the skill is available from any working directory:

```sh
mgd skills install
```

This drops the skill into each agent's native skills directory:

| Agent       | Global (default)                       | With `--project [dir]`              |
| ----------- | -------------------------------------- | ----------------------------------- |
| Claude Code | `~/.claude/skills/magda-mgd/`          | `<dir>/.claude/skills/magda-mgd/`   |
| Codex       | `~/.agents/skills/magda-mgd/`          | `<dir>/.agents/skills/magda-mgd/`   |
| opencode    | `~/.config/opencode/skills/magda-mgd/` | `<dir>/.opencode/skills/magda-mgd/` |

All three natively auto-discover `SKILL.md` skills and load the instructions on
demand when a task matches the skill's description.

```sh
mgd skills install --agent codex        # just one agent
mgd skills install --project            # into ./ (current repo) instead of globally
mgd skills install --project ../app     # into a specific project directory
mgd skills uninstall                    # remove (all agents, global) — --agent/--project mirror install
```

Installs are idempotent — re-running refreshes the managed `magda-mgd/` folder.
Make sure `mgd` is on the agent's `PATH` and that credentials are configured (a
saved profile, or the `MGD_*` environment variables; check with `mgd auth status`) before starting the agent.

## Troubleshooting

- **`Authentication error` (exit 3)** — no or invalid credentials. Recreate the
  profile with `mgd profile create <name>` (or update it with
  `mgd profile update <name> --key-id … --key …`), or check
  `MGD_API_KEY_ID` / `MGD_API_KEY`.
- **`semantic-search-unavailable` (exit 1)** — the target site doesn't have the
  semantic-search components installed; use `mgd search datasets` instead.
- **`Not found` (exit 4)** — the record or storage object doesn't exist (or your
  key can't see it).
- **A large upload is rejected** — the deployment may lack the multipart storage
  endpoints and hit an ingress body-size limit on single-shot upload; upload
  against a deployment with multipart support.
- **Parsing output in scripts** — always pass `--json` / `--jsonl` and rely on
  the documented exit codes rather than scraping human-readable text.

## Development

This package lives in the `packages/mgd/` subdirectory of the Magda monorepo.

```sh
yarn build       # TypeScript → ESM via esbuild, output to bin/
yarn test        # unit tests (Mocha + tsx)
yarn typecheck   # type-check without emitting
```

Node.js ≥ 22.13 is required (set in `engines` in `package.json`).

## License

Apache 2.0
</content>
