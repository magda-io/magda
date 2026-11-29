# Dataset publishing organisation: how the agent asks (#3905)

- **Status:** historical design, **implemented** in MAGDA v8 for
  [#3905](https://github.com/magda-io/magda/issues/3905) by
  [#3977](https://github.com/magda-io/magda/pull/3977). The design was agreed
  with the maintainer on 2026-11-29 and updated to match the implementation;
  section 10 lists what changed during implementation. It's kept as a record
  of the reasoning behind the interaction.
- **Current behaviour:** the bundled skill
  [`publisher.md`](../../../packages/mgd/skills/publisher.md) (what the agent
  does), the [`mgd` README](../../../packages/mgd/README.md#publishing-organisation)
  (the commands), and the [E2E case](../../docs/e2e-test-cases/dataset-publisher-elicitation.md)
  (how it's checked, with recorded results).
  [ADR 0015](../../docs/adrs/0015-explicit-mgd-publisher-commands.md) records
  the main decision. Where this document disagrees with them or with the code,
  they are authoritative.
- **Related:** [#3715](https://github.com/magda-io/magda/issues/3715),
  [#3783](https://github.com/magda-io/magda/issues/3783),
  [#3687](https://github.com/magda-io/magda/issues/3687); v8 release epic
  [#3975](https://github.com/magda-io/magda/issues/3975).

## 1. Why

Datasets created by the Agent Workspace and `mgd` almost never have a
publishing organisation, so the web UI shows no publisher. The 2026-11-07
tests on #3905 found:

- A plain "please publish it" never makes the agent raise the publisher. It
  only came up inside larger planned workflows, as "Publisher organisation:
  not set" on a plan card.
- When the user names an organisation, the agent can complete the raw
  workflow in `publisher.md`. But that file's organisation-creation example has
  no `id` (`400 Object is missing required member 'id'`) and no
  `access-control.ownerId`, so a Data Steward is refused (`403`).
- The workflow is several raw registry calls, which are easy to get wrong or
  skip.

The gap isn't technical: nothing stops the agent from creating or assigning an
organisation. What's missing is a good interaction: offer a sensible default,
find out what the user prefers, and confirm a decision. The decision is one of:

- use an existing organisation;
- create a new one under a name the user is happy with;
- leave it unset for now, for whatever reason (including having no permission
  to create the right one).

The web UI does this well. It defaults to the site's `defaultOrganizationId`,
takes input through an autocomplete, and makes the user pick, which confirms
the decision. **We learn from it but don't copy it.** The agent can see far
more than a form (the data, the source dataset, the user's history) and
should use that to do better than the form.

## 2. Goals, non-goals, anti-goals

**Goals**

- Before a dataset is published without a publisher, the agent always raises
  it, including on a direct "publish it".
- The agent offers a short list of good suggestions, built from everything it
  knows, with a reason for each.
- The user can always choose "Leave it for now", type the exact name to
  create, or type an instruction.
- The agent offers only what the user can actually do. There's no "create new"
  for someone without permission to create.
- Writes are correct and complete every time: the `dataset-publisher`
  reference and the `dcat-dataset-strings.publisher` name are updated together,
  and a new organisation record is valid and owned correctly.
- Likely duplicates ("Meterology" against "Meteorology") are caught before
  creating anything.

**Non-goals**

- Linking org units (authorisation) to publishing organisations (registry) as
  a data model. An org unit's _name_ is only used as a hint.
- Changing the web UI's publisher field.
- Unsetting or clearing a publisher through a new command.
- Editing or merging existing organisation records.

**Anti-goals**: it fails if any of these happen, even if it technically works.

- A publisher is set, or an organisation created, without the user deciding.
  "Never silently backfill" and "never create an organisation unprompted" both
  stay.
- `mgd` applies a default on its own. The site default is only ever a
  suggestion.
- The card is so long, or so padded with weak guesses, that the user can't
  see the sensible choice.
- The user keeps being asked something they already answered in the same
  request (e.g. "publish it under BoM").
- Hidden behaviour is added to `dataset create`/`update`. That was #3783's
  objection and it still stands (see section 4).

## 3. Constraints and facts the design rests on

- **The question card.** The Workspace agent (DSH) has the `ask_user_question`
  tool (`@deepseek-ai/dsh-tool-ask-user`). It's in the standard presets that
  Magda's runtime uses.
  - It shows options (a label plus a one-line description, with the
    recommended one marked `(Recommended)`) and a free-text answer.
  - It waits for the answer, and has no limit on the number of options.
  - Results: an answer is `{"answers":[{"id":…,"selected":[label…],"custom":"…"}]}`.
    A **skipped** question has an empty `selected` and no `custom`. A cancelled
    or interrupted call returns an error, not an answer.
- **Other agents.** `mgd` and its skills are also used by local coding agents,
  whose question tools may allow fewer options (Claude Code's
  `AskUserQuestion` takes 2–4 options plus an automatic "Other"). With no
  question tool at all, the agent falls back to a numbered list in chat.
- **The site default** is `defaultOrganizationId` in the web server's config.
  It's readable only from `GET <site>/server-config.js`, which serves
  `window.magda_server_config = {…};`. It's **unset by default**, so it's used
  only when it has a value and that value resolves to a real organisation.
- **Permissions.** Whether the user may create an organisation is decided by
  OPA for `object/record/create` on a record with `organization-details`
  (delegated to `object/organization/create`). Data Stewards hold it with an
  ownership constraint, so the record must carry
  `access-control.ownerId = <user id>`. The authorization API's
  `POST /v0/auth/opa/batchDecision` gives a full (non-partial) decision for a
  concrete object, so the check can use the exact record that would be
  written.
- **The registry.**
  - Organisations are records with the `organization-details` aspect (`title`,
    `name`).
  - A dataset's publisher is `dataset-publisher.publisher`, an organisation
    record **id**, mirrored as a name in `dcat-dataset-strings.publisher`.
  - `GET /v0/registry/records` supports `aspectQuery` (`:?` is exact
    case-insensitive, `:~` is case-insensitive regex), `orderBy` on aspect
    fields, and `optionalAspect`.
  - `PATCH /v0/registry/records/{id}` applies an RFC 6902 JSON Patch to the
    whole record inside one mutation transaction (`runInMutationTransaction`),
    so both publisher fields can change together or not at all.
- **Record visibility.** `verifyRecordPermission.rego` lets a user read a
  record carrying `access-control.orgUnitId` only if they manage that org
  unit, and the default Anonymous and Authenticated read permissions are
  org-unit-constrained. So an organisation record with an `orgUnitId` is
  hidden from the public and from other org units. An organisation that
  publishes datasets must not carry one.
- **Organisation search.** The search API has `GET /v0/search/organisations`
  (indexed and fuzzy, but it can lag behind a just-created record).
- **Who the user is.** `mgd auth status` (`GET /v0/auth/users/whoami`) gives
  the user's `id` and `orgUnitId`.
- **Versions** (#3687). High-level `mgd` dataset commands (e.g. `dataset update`)
  bump the application-managed `version` aspect. `publish`/`unpublish` and raw
  `aspect set/patch` don't.
- **Docs links.** `mgd`'s README and skills link repo docs by full GitHub URL.
  Agent Workspace skills are bundled into the runtime image.

## 4. Approaches

Three ways were considered. They differ in how much `mgd` does and how much
the skill tells the agent to do. In all of them, the conversation (when to
ask, the card's wording and order, follow-ups) is the skill's job, and
`dataset publish` reports a missing publisher in its output.

|                                                        | What it is                                                                                                                  | Trade-off                                                                                                                                                                                  |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A. Skill only                                          | The skill spells out every lookup and write as raw `mgd api request` calls. The broken example gets fixed.                  | No new commands. But it's 6–10 raw calls per decision, with ranking and duplicate removal done by the model each time: the kind of multi-step raw work the tests showed agents stumble on. |
| B. Read-only `suggest`                                 | `mgd publisher suggest` does the gathering, ranking and near-match checks in code. Writes stay as raw `aspect set`/`patch`. | One tested command, so every card follows the same rules. Writes stay error-prone and verbose, especially for batches.                                                                     |
| **C. `suggest` plus explicit write commands (chosen)** | B plus `mgd publisher set` (both fields, atomically) and `mgd publisher create` (a valid, correctly owned record).          | Most reliable. It reverses #3783's "no `dataset publisher set` command", which was re-evaluated below.                                                                                     |

**Re-evaluating #3783.** #3783 was judged on its merits, not followed because
it exists. #3783 rejected a `--publisher <name|orgId>`
flag on `dataset create`/`update` because of the hidden behaviour behind such
a flag. C avoids each of those concerns:

| #3783's concern                                                       | In C                                                                                                                           |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Hidden name resolution and organisation creation inside create/update | `publisher set` takes an organisation **id** only: no lookup, no creation. `publisher create` is a separate, explicit command. |
| Site-default policy in the CLI                                        | None. `suggest` only _reports_ the default; nothing applies it.                                                                |
| Keeping two aspects in sync; rollback                                 | One JSON Patch per record, in one registry transaction.                                                                        |
| Clashes with `dataset update` merging and generic `--aspect`          | `create`/`update` don't change.                                                                                                |
| Versioning                                                            | Settled: `publisher set` bumps `version`, like `dataset update` (section 6.3).                                                 |

Since #3783, new facts favour C:

- the raw workflow broke in testing on site-specific details (`id`, `ownerId`);
- this design makes the agent write publishers far more often (every publish,
  later visits, batches; eight datasets would be 16 raw writes);
- permission and ownership rules are better encoded once, in tested code.

#3783's _principle_ stands: no high-level publisher behaviour hidden inside
`create`/`update`. C is chosen with these guardrails:

- `set` takes ids only;
- `create` refuses an existing title and only _reports_ near matches;
- nothing in `mgd` applies a default;
- `create`/`update` stay unchanged;
- the raw `aspect` workflow stays documented as the fallback.

## 5. The interaction (skill behaviour)

### 5.1 When the agent asks

The agent raises the publisher whenever a dataset without one is about to be
published, or is being worked on again later:

1. **Before any publish**: `mgd dataset publish`, or `dataset create --publish`,
   of a dataset without `dataset-publisher`. This includes a direct "publish
   it". The publish output also reports the missing publisher (section 6.4), so
   the reminder doesn't depend on the agent remembering a rule.
2. **In a create plan**: when the agent proposes a dataset to be created, the
   publisher question comes with the plan. Quick drafts aren't interrupted.
3. **Later visits**: whenever the agent changes or republishes a dataset that
   still has no publisher, including one previously left with "Leave it for
   now", even when the task was only an edit (ask after doing it). To avoid
   nagging, a dataset the user left with "Leave it for now" (or skipped) isn't
   raised again **in the same conversation**, unless the user brings it up.
   It's raised again in a later conversation. The mutating dataset commands
   report a missing publisher in their output (section 6.4), and an
   always-loaded ground rule in `SKILL.md` tells the agent to act on it, so the
   agent notices it on every visit. It says something like "It seems this
   dataset doesn't have a publishing organisation yet. Do you want to set it
   now?" and shows the same card.
4. **On request**: "this dataset has no publisher, please fix it" gets the same
   card, without a "publish" step.

It **doesn't** ask when:

- the request already answers the question and the name resolves exactly
  (e.g. "publish it under Bureau of Meteorology", where that organisation
  exists). The agent states what it will set in its usual pre-mutation
  summary, without a card;
- the dataset already has a publisher. An unrelated edit never changes it.

**Batches.** When several datasets are being published or fixed together, the
agent asks **once**, with one card. The card covers, and the answer is applied
to, only the datasets **without** a publisher; a publisher a dataset already
has is never changed unless the user asks (`publisher set` refuses to replace
one without `--replace`). The title names the datasets or their count ("8
datasets"). If the user wants different publishers per dataset, they say so in
the free-text box, and the agent follows up.

### 5.2 The card

One `ask_user_question` call, with one question (id `publisher`) and these
parts.

**Title (question text)**, in this form:

> We haven't set a publishing organisation for dataset "Grower yields 2026".
> Do you want to set one now?

For a batch: `We haven't set a publishing organisation for 8 datasets ("Grower yields 2026" and 7 others). Do you want to set one now?`. On a later
visit, the same text starts with "It seems…".

**Options**, at most **7 rows**:

- **"Leave it for now"**: always present. Label "Leave it for now",
  description "Publish without one; you can set it later". When the trigger
  isn't a publish (later visit, a "fix it" request), the description is "Keep
  it unset for now".
- **Existing organisations**: up to **3**, ranked (section 5.3). The label is
  `Use <title>`, and the description gives the reason ("site default",
  "publisher of the source dataset", "on 4 of your datasets", "created by
  you", "matches 'Corella' in your data").
- **New names to create**: up to **3**, **only if the user may create an
  organisation**. The label is `Create new: <name>`, and the description says
  where the name came from and that it "creates a site-wide organisation".

**The free-text box** is always available. The question text ends with a hint
that names it. With create permission: "Or type a name to create, or tell me
what you'd like." Without: "Or tell me what you'd like." Typed text covers
both an exact name and an instruction ("use the same one as last week's
dataset"). There's no separate "Other" row.

**Order.** "Leave it for now" was first proposed as always the first row. It
goes first only when there's nothing to recommend:

- When there's a **strong suggestion** (section 5.3), it goes first, marked
  `(Recommended)`, and "Leave it for now" is second.
- Otherwise "Leave it for now" is first and nothing is marked recommended.
- Then the remaining existing organisations, then the "Create new" rows.

People tend to pick the first option, so a first-place skip would work against
the fix. DSH's guidance is also to put the recommended option first.

**Example: strong suggestion, user can create:**

```
We haven't set a publishing organisation for dataset "Grower yields 2026".
Do you want to set one now? Or type a name to create, or tell me what you'd like.
 ○ Use Corella Plains Research (Recommended) — publisher of the source dataset
 ○ Leave it for now — publish without one; you can set it later
 ○ Use AgriData Unit — on 4 of your datasets
 ○ Create new: Corella Grower Network — named in the data; creates a site-wide organisation
 [ Type a name to create, or tell me what you'd like ]
```

**Example: no strong suggestion, user can't create:**

```
We haven't set a publishing organisation for dataset "Rainfall 2025 summary".
Do you want to set one now? Or tell me what you'd like.
 ○ Leave it for now — publish without one; you can set it later
 ○ Use Bureau of Meteorology — matches "BoM" in your data
 ○ Use Water Data Unit — created by you
 [ Tell me what you'd like ]
```

**Example: no existing match, user can create:**

```
We haven't set a publishing organisation for dataset "Grower yields 2026".
No existing organisation looks like a match. Do you want to set one now?
Or type a name to create, or tell me what you'd like.
 ○ Leave it for now — publish without one; you can set it later
 ○ Create new: Corella Grower Network — named in the data; creates a site-wide organisation
 ○ Create new: Corella Plains Research — your org unit's name; creates a site-wide organisation
 [ Type a name to create, or tell me what you'd like ]
```

**Dead end: the user can't read any organisation (`organisationsExist` is
false) and can't create one.** There's nothing to pick, so the question
becomes whether to publish anyway. If organisations exist but none matched,
the normal card is shown instead (with "Leave it for now" and the free-text
box), so the user can still type one:

```
There's no publishing organisation you can use for "Grower yields 2026",
and your account can't create one. Publish it without a publisher?
 ○ Publish without a publisher — you or an administrator can set one later
 ○ Don't publish yet — keep it as a draft
 [ Tell me what you'd like ]
```

(When the trigger isn't a publish, the agent just says so in chat. There's
nothing to decide.)

### 5.3 Where suggestions come from, and how they're ranked

**Existing organisations**, in rank order, with duplicates removed (one row
per organisation; the reasons merge, and the strongest reason wins its rank):

1. **Exact match for a name the user stated** in this conversation.
   _Strong._
2. **Site default**: `defaultOrganizationId`, only if set and it resolves to an
   organisation the user can read. _Strong._
3. **The source dataset's publisher**: the dataset this one was derived from
   or replaces, when the agent knows it from the conversation or task.
   _Strong._
4. **Organisations the user created**: `organization-details` records whose
   `access-control.ownerId` is the user.
5. **Publishers of the user's recent datasets**: the user's own datasets with
   a `dataset-publisher`, most frequent first.
6. **Title matches** for names the agent found in the data or metadata, or the
   user's org unit name (exact first, then near matches).

Only the top 3 are shown. Sources 4 and 5 are _strong_ only when one
organisation is the publisher of every one of the user's recent datasets that
have one, and there are at least 3 such datasets.

**New names to create** (only with create permission), up to 3:

- names the agent found in the data or metadata (headers, attribution,
  citations, the source dataset's free-text publisher);
- the user's org unit name.

Any name that exactly matches an existing organisation is shown as `Use …`,
never as `Create new`. Rows aren't padded: if there are no good names, this
section is empty and the free-text box covers it.

**Who does what.** `mgd publisher suggest` (section 6.1) gathers and ranks the
existing organisations, checks permission, and checks each candidate name for
exact and near matches. The **agent** contributes what only it knows:

- names the user stated, passed as `--name` (an exact match is strong);
- names it found in the data or metadata, passed as `--hint` (never strong
  on their own);
- the source dataset, passed as `--source`;
- the card's wording.

### 5.4 Handling the answer

| Answer                                                             | What the agent does                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Use <org>`                                                        | `mgd publisher set --org <id> <datasetId…>`, then continue (publish, etc.).                                                                                                                                                                                                                                                                                                                         |
| `Create new: <name>`                                               | `mgd publisher create "<name>"`, then `publisher set` with the new id. Choosing the row is the confirmation, so there's no second card. If `create` reports the title already exists (`organisation-exists`), ask a follow-up offering "Use <existing>"; don't set it without asking.                                                                                                               |
| "Leave it for now", **or skipped** (submitted with nothing chosen) | Set nothing, and continue with what the user asked (publish only if they asked to publish). Mention in one line that it can be set later.                                                                                                                                                                                                                                                           |
| **Cancelled / interrupted** (tool error)                           | Stop. Nothing is published or set: the user didn't decide.                                                                                                                                                                                                                                                                                                                                          |
| Free text naming an organisation                                   | Look it up first (`suggest --name "<text>"`; typed text counts as stated by the user): an exact match is used as `Use <org>`; a near match leads to a follow-up card (below); no match, with create permission, is created **exactly as typed**, with no second card; no match without permission gets a short follow-up saying they can't create it, with "Leave it for now" and any near matches. |
| Free text instruction                                              | Follow it, e.g. "use the same as my rainfall dataset" means read that dataset's publisher. If following it means creating or setting something not on the card, confirm once in the normal pre-mutation summary.                                                                                                                                                                                    |

"Publish without a publisher" in the dead-end card behaves like "Leave it for
now". "Don't publish yet" behaves like a cancel, but says so.

**Follow-up: near match for a typed name.** The aim is one card, but a
follow-up is fine when the answer needs one. A typed name close to an existing
organisation gets one more card:

```
"Corella Plains Research Grp" is close to an existing organisation.
 ○ Use the existing Corella Plains Research (Recommended)
 ○ Create "Corella Plains Research Grp" exactly as typed
 [ or tell me what you'd like ]
```

There's no "Create" row if the user can't create. With several near matches,
up to 3 `Use …` rows.

**Later visits** use the section 5.2 card with "It seems…" wording. **The
dead end** is covered above.

### 5.5 Other agents' question tools

The skill says: use your harness's structured question tool if it has one,
otherwise a numbered list in chat with the same rows. If the tool allows fewer
options than the card needs (e.g. 4):

- keep the recommended row and "Leave it for now";
- then fill the rest alternately from existing and new;
- the free-text box (or the tool's "Other") always remains.

Rows that don't fit may be listed in the question text ("also possible: …").

## 6. `mgd` changes

New command group `mgd publisher`. All commands support `--json`; human output
is a short table. All honour the active profile and the user's own
permissions.

### 6.1 `mgd publisher suggest`

```
mgd publisher suggest [datasetId…] [--source <datasetId>]… [--name "<text>"]… [--hint "<text>"]… [--limit 3] --json
```

Read-only. It gathers, ranks and checks candidates. Without `datasetId` it
still works (for a dataset about to be created).

- `--name`: a name the **user** stated, or typed into the card. An exact match
  is source 1 (strong).
- `--hint`: a name the **agent** found in the data or metadata. An exact or
  near match is source 6 (never strong on its own), and an unmatched hint can
  become a "Create new" suggestion.

Output (abridged):

```json
{
  "datasets": [
    { "id": "ds-1", "title": "Grower yields 2026", "publisher": null }
  ],
  "siteDefault": { "id": "org-9", "title": "Example Agency" },
  "canCreate": true,
  "organisationsExist": true,
  "existing": [
    {
      "id": "org-1",
      "title": "Corella Plains Research",
      "reasons": ["source-publisher", "name-match"],
      "strong": true
    },
    {
      "id": "org-2",
      "title": "AgriData Unit",
      "reasons": ["recent:4"],
      "strong": false
    }
  ],
  "names": [
    {
      "name": "Corella Grower Network",
      "from": "hint",
      "exact": null,
      "near": []
    },
    {
      "name": "Corella Plains Research Grp",
      "from": "name",
      "exact": null,
      "near": [{ "id": "org-1", "title": "Corella Plains Research" }]
    }
  ],
  "orgUnitName": "Corella Plains Research",
  "warnings": []
}
```

- `datasets[].publisher` is the current `dataset-publisher` (id and title), or
  `null`.
- `organisationsExist`: whether the user can read at least one organisation
  (a one-record query). It decides the dead-end card.
- `siteDefault` is `null` when unset, unreachable or not a readable
  organisation. A failure there is a warning, never an error.
- `canCreate` comes from a full decision on the exact record
  `publisher create` would write (`organization-details` plus
  `access-control.ownerId`). If the decision can't be made (e.g.
  the auth API is down), it's `false`, with a warning. Never offer create on a
  guess.
- `existing`: up to `--limit` (default 3), ranked as in section 5.3 sources
  1–6, with `reasons` (`name-match`, `site-default`, `source-publisher`,
  `created-by-you`, `recent:<n>`, `name-near`, `hint-match`, `hint-near`,
  `org-unit-match`) and `strong`.
- `names`: one entry per `--name` and `--hint`, plus the org unit name, each
  with `"from": "name" | "hint" | "orgUnit"`. Each has `exact`
  (an organisation with that title or `name`, case-insensitive) and `near`
  (similar titles).
- `warnings`: anything that degraded the result (search unavailable, the
  site default unreadable, the permission check failing). They never make the
  command fail.
- **Near-match rule:** normalise case, `&`, punctuation, whitespace and a
  leading "The". Two different names are near if their edit-distance
  similarity is at least 0.85, or one name's words are all in the other's with
  at least two meaningful words in common. Pairs that must match: "Bureau of
  Meterology" / "Bureau of Meteorology"; "Corella Plains Research Grp" /
  "Corella Plains Research". Pair that must not: "Bureau of Statistics" /
  "Bureau of Meteorology".
- **Finding candidates for the near-match check:** exact matches
  come from the registry (`aspectQuery` `:?` on `title` and `name`). Near-match
  candidates come from `GET /v0/search/organisations?query=<text>` (fuzzy,
  indexed), plus a registry `:~` prefilter on each significant token, which
  catches a just-created organisation the index hasn't picked up yet. The
  results are then compared locally with the rule above. No full scan of
  organisations: deployments can hold thousands. Candidates found only in the
  search index, which can be stale, are re-read from the registry before
  they're offered. If the search API or the prefilter fails, the result says
  so in a warning and uses what it has.
- **Query encoding:** the registry splits an `aspectQuery` at its last
  operator and URL-decodes the value a second time, so values are
  form-encoded first (as the web client does), and `:?` values are
  LIKE-escaped. Otherwise a name containing `:`, `+` or `%` misses its exact
  match.
- Bounded cost: for "recent datasets", read the user's 50 most recently
  modified datasets that have a publisher.

### 6.2 `mgd publisher create`

```
mgd publisher create "<title>" [--name <slug>] --json
```

- Writes a new organisation record:
  - a generated `id` (UUID);
  - `name` = `--name`, or a slug of the title. A derived slug that's empty
    (e.g. a title with no Latin letters) or already used gets a suffix from
    the id (`org-1a2b3c4d`, `water-data-1a2b3c4d`); a `--name` that's already
    used is refused (`organisation-name-exists`);
  - `organization-details` = `{ title, name }`;
  - `access-control` = `{ ownerId: <user id> }`, with **no `orgUnitId`**
    An `orgUnitId` would hide the organisation from the public and
    from other org units (section 3), so it wouldn't be the "site-wide"
    organisation the card promises. `ownerId` alone satisfies a Data
    Steward's ownership-constrained create permission (tested on #3905).
    `mgd`'s dataset records also set `orgUnitId`; organisations deliberately
    don't.
- **Refuses an existing title** (an organisation whose `title` or `name`
  equals it, case-insensitive; exit 2, `organisation-exists`). The error
  names the existing id and tells the agent to ask the user whether to use it,
  not to set it.
- **Doesn't block on near matches**: it reports them in its output
  (`"near": […]`). Deciding is the card's job, which has already happened
  when `create` runs.
- Doesn't assign the organisation to any dataset.
- Errors: a permission denial says so plainly ("your account can't create
  organisations"), not as a raw 403.

### 6.3 `mgd publisher set`

```
mgd publisher set --org <orgId> <datasetId…> --json
```

- Takes an organisation **id** only. It verifies that the record exists and
  has `organization-details`, and reads its canonical `title`.
- For each dataset, one `PATCH /v0/registry/records/{id}` JSON Patch that:

  - sets `/aspects/dataset-publisher` to `{ "publisher": "<orgId>" }`;
  - sets `/aspects/dcat-dataset-strings/publisher` to the organisation's
    title, adding the aspect if it's missing, without touching the aspect's
    other fields.

  Both change together or not at all.

- **Does nothing** for a dataset that already has that publisher (both
  fields): the registry records no event for an unchanged record, so writing
  it again would only add an empty version. The result says `unchanged`.
- **Refuses to replace a different publisher** a dataset already has, unless
  `--replace` is passed.
- **Bumps `version`** like `dataset update`, because a publisher change is a
  metadata edit: one version entry per dataset, "Publisher set to <title>".
- Batches: datasets are processed in order. The output reports each dataset's
  result (`ok`, or an error). An error on one doesn't undo the others. The
  command exits non-zero if any failed.
- Never called implicitly by any other command.

`patchRecordById` splits a record patch into per-aspect put, patch and delete
operations inside one mutation transaction, and authorises the record once
(`authorizeRecordMutation`). The two-field patch was verified on a live
registry; adding a missing `dcat-dataset-strings` aspect is covered by unit
tests only, because the test user couldn't remove that aspect to set up the
case.

### 6.4 The publish nudge

- `mgd dataset publish <id>`, `mgd dataset create --publish`, and the other
  mutating dataset commands (`dataset update`, `dataset add-file`, so later
  visits are noticed) add `"publisher": null | { "id", "title", "name" }` to
  their JSON output. A draft `dataset create` without `--publish` doesn't,
  because quick drafts aren't interrupted.
- With `null`, the JSON output also has a `publisherNote`, and human output
  prints it: "Note: no publishing organisation is set. See `mgd publisher suggest <id>`." A sentence is harder for an agent to skip than a bare
  `null`.
- The publish still proceeds: the nudge is information, not a gate, because
  the user may have chosen "Leave it for now". `unpublish` is unchanged.

### 6.5 Unchanged

`dataset create`/`update` flags; the generic `dataset aspect` commands; the
raw workflow (it stays documented in `publisher.md` as the fallback, with the
corrected organisation example).

## 7. Skill and doc changes

- **`packages/mgd/skills/publisher.md`**, rewritten around this design:

  - when to ask (5.1);
  - building the card from `suggest` (5.2, 5.3), with the examples above;
  - handling answers (5.4) and other agents' tools (5.5);
  - the new commands;
  - the raw fallback, with the organisation example corrected (`id`,
    `access-control.ownerId`).

  "Never silently backfill" and "never create an organisation unprompted"
  stay. The card _is_ the prompt.

- **`packages/mgd/skills/dataset-elicitation.md`**: the publisher is part of the
  pre-publish check and the create plan, and points to `publisher.md`. Remove
  "don't imply a `--publisher` flag" wording that no longer fits.
- **`packages/mgd/skills/SKILL.md`**: add the `mgd publisher` commands to the
  command table; ground rule 5 (confirm before mutating) notes that choosing a
  card row is the confirmation for `publisher create`/`set`; a new ground rule
  8 says a `"publisher": null` in command output means reading `publisher.md`
  and asking, even after an edit.
- **`packages/mgd/skills/authoring.md`**: the publish steps mention the
  publisher check.
- **`packages/mgd/README.md`**: document `mgd publisher`, with full GitHub URLs
  for repo docs.
- **`docs/docs/adrs/0015-explicit-mgd-publisher-commands.md`**: the decision
  to add the commands (section 4).
- **`docs/docs/e2e-test-cases/dataset-publisher-elicitation.md`**: the E2E
  case (section 8).
- **`CHANGES.md`**: one entry under v8.0.0.

## 8. Testing

- **`mgd` unit tests**:
  - `suggest`'s ranking, duplicate removal, `strong`, limits, a missing or
    broken site default, `canCreate` true, false and unknown, and the
    near-match pairs above;
  - lookups: `aspectQuery` encoding of names with `:`, `+`, `%` and brackets,
    stale search candidates, and a failed prefilter;
  - `create`'s record shape (id, owner, no org unit), the existing-title
    refusal, slug suffixes and an explicit `--name` clash;
  - `set`'s patch shape, the version bump, a missing `dcat-dataset-strings`,
    the no-op, `--replace`, and a partially failed batch;
  - the `publisher` and `publisherNote` fields in dataset command output.
- **Live checks** on the minikube `agent-demo` release, with a runtime image
  carrying the branch's `mgd` and skills: the CLI cases, and agent cases
  driven through DSH Web (card before publishing; pick an existing
  organisation; type a new name; type a near-duplicate; site default
  recommended; a user who can't create; skip, then raise again later; one
  card for a batch). Cases, fixtures and results are in the
  [E2E case](../../docs/e2e-test-cases/dataset-publisher-elicitation.md). Only
  PASS/FAIL notes were recorded, never model output.

## 9. Decisions left to implementation, as settled

- **Output fields and wording:** as in section 6.
- **Near-match rule:** edit-distance similarity of at least 0.85, or word
  containment with at least two meaningful words in common (section 6.1).
- **Recent datasets:** the user's 50 most recently modified datasets with a
  publisher.
- **Strong threshold for sources 4–5:** as proposed: one organisation on every
  one of at least 3 recent datasets that have a publisher.
- **A fallback for `set`:** not needed; the record JSON Patch works on aspects
  (section 6.3).

## 10. What changed during implementation

Found by live tests and review after the design was agreed, and reflected in
the sections above:

- **The question wasn't raised on later edits** (live test B7). In a new
  conversation, the agent edited a dataset without a publisher and didn't ask:
  the rule lived only in `publisher.md`, which an edit task doesn't read, and
  the output only carried `"publisher": null`. Added `publisherNote` to the
  JSON output, and ground rule 8 to `SKILL.md`, which is always loaded
  (sections 5.1, 6.4, 7).
- **A repeat `publisher set` added an empty version** (live test): the
  registry records no event for an unchanged record. It's now a no-op
  (section 6.3).
- **Review fixes before merge:**
  - `aspectQuery` values weren't form-encoded, so names with `:`, `+` or `%`
    missed their exact match, risking duplicates (section 6.1);
  - search-index candidates weren't re-read from the registry, and a failed
    prefilter failed the command (section 6.1);
  - `create` refused a slug clash that `suggest` never reported, and its error
    pointed the agent at setting another organisation; a title with no Latin
    letters failed (section 6.2);
  - a batch could overwrite publishers that datasets already had (sections
    5.1, 6.3);
  - "Leave it for now" could be read as permission to publish after an edit
    (section 5.4).
