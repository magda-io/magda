# ADR 0015: Explicit `mgd publisher` commands, with the agent skill owning the publisher question

- **Status:** Accepted, implemented on `next` for MAGDA v8. Partly supersedes [#3783](https://github.com/magda-io/magda/issues/3783)'s "no `dataset publisher set` command".
- **Date:** 2026-11-29
- **Related:** [#3905](https://github.com/magda-io/magda/issues/3905), [#3783](https://github.com/magda-io/magda/issues/3783), [#3715](https://github.com/magda-io/magda/issues/3715), [#3687](https://github.com/magda-io/magda/issues/3687) (versioning), [`publisher.md`](../../../packages/mgd/skills/publisher.md), [`mgd` README](../../../packages/mgd/README.md#publishing-organisation), [historical design](../../design/agent-workspace/dataset-publisher-elicitation.md)

## Context

Datasets created through the Agent Workspace and `mgd` almost never had a publishing organisation, so the web UI
showed no publisher (#3905). Tests on 2026-11-07 found:

- a plain "publish it" never made the agent raise the publisher;
- the skill's raw workflow for creating an organisation was incomplete: no `id` (`400`) and no
  `access-control.ownerId`, which an ownership-constrained create permission such as Data Stewards' needs
  (`403`);
- assigning a publisher took several raw registry calls: a lookup, `aspect set` of `dataset-publisher`, and
  `aspect patch` of the `dcat-dataset-strings.publisher` name.

#3715 had proposed a `--publisher <name|orgId>` flag on `dataset create`/`update`. #3783 rejected it: the flag
would hide name resolution, organisation creation, site-default policy, two-aspect syncing and rollback inside
generic commands, and would clash with `update`'s merging and `--aspect`. #3783 kept the raw primitives and taught
the skill to compose them, and ruled out a `dataset publisher set` command "at this stage".

The web UI handles this well: it defaults to `defaultOrganizationId`, takes input through an autocomplete, and
the user's pick confirms the choice. The agent works differently, but it can see far more than a form: the data,
the source dataset, and the user's own organisations and recent datasets. It also has a structured question card
(DSH's `ask_user_question`, with options and free text).

## Decision

1. **The skill owns the conversation.** `publisher.md` tells the agent when to ask:

   - before any publish of a dataset without a publisher;
   - in a create plan;
   - on later visits to such a dataset;
   - when the user asks.

   It also sets how to ask. There's one question card with at most 3 existing organisations, at most 3 new
   names (only if the user may create one), "Leave it for now", and free text. A strong suggestion goes first;
   otherwise "Leave it for now" does. The skill also covers what each answer means: skipped means leave it,
   cancelled means stop, and a typed name is looked up first, with a follow-up for a near match.

2. **`mgd publisher suggest` (read-only)** gathers and ranks candidates in tested code, in this order:

   - a name the user stated;
   - the site's `defaultOrganizationId`, when set;
   - the source dataset's publisher;
   - organisations the user created;
   - publishers of the user's recent datasets;
   - names found in the data, or the org unit name.

   It also reports whether the user may create an organisation (a full decision on the exact record
   `publisher create` would write), and finds exact and near matches for names.

3. **Explicit write commands, with guardrails:**

   - `mgd publisher create <title>` writes a valid organisation with `access-control.ownerId` only, and refuses
     an exact duplicate;
   - `mgd publisher set --org <id> <datasetId...>` takes an organisation **id** only, writes both fields in one
     registry record JSON Patch (one transaction), and bumps `version` like `dataset update`.

   Neither runs implicitly, and nothing in `mgd` applies a default.

4. **Output, not hidden behaviour.** `dataset publish`, `create --publish`, `update` and `add-file` report the
   dataset's `publisher` (`null` when none) in their output. `dataset create`/`update` flags are unchanged.

## Consequences

- #3783's principle stands: no publisher behaviour hidden inside `create`/`update`. Its specific objections
  don't apply to separate commands that take ids only:
  - there's no name resolution in `set`, and creation is a separate command;
  - there's no site policy in the CLI;
  - one transaction replaces client-side syncing and rollback;
  - `create`/`update` don't change.
- New facts since #3783 favour code over a skill recipe:
  - the recipe broke in testing on site-specific details (`id`, `ownerId`);
  - the agent now writes publishers far more often: every publish, later visits, and batches of datasets;
  - ownership rules are better encoded once.
- **Organisations are created without `orgUnitId`.** With one, the default org-unit-constrained read
  permissions would hide the organisation outside that org unit, so it wouldn't work as a site-wide publisher.
- **A publisher change is a version.** `publisher set` bumps `version`; the raw `aspect` workflow, kept as a
  fallback, still doesn't (#3687).
- **The question itself isn't enforced in code.** It's model-mediated behaviour, as in
  [ADR 0008](./0008-model-mediated-agent-skill-publication-approval.md). Its reliability rests on the skill and
  on the `publisher` field in command output, and is checked by the
  [E2E case](../e2e-test-cases/dataset-publisher-elicitation.md).

## Alternatives considered

- **Skill only (raw API calls).** No new commands, but each decision takes 6–10 raw calls, with ranking and
  duplicate removal done by the model. This is the kind of multi-step raw work the tests showed agents get wrong.
- **Read-only `suggest`, with writes left raw.** It keeps #3783's command surface, but leaves the error-prone
  writes (the organisation record, the two-field update, batches) as recipes.
- **`--publisher` on `create`/`update`, or a site default applied by the CLI.** Rejected again, for #3783's
  reasons: hidden behaviour in generic commands, and a default that nobody chose.
