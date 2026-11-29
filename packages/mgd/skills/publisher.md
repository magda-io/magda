# Dataset publishing organisation

Read this whenever a dataset **without a publishing organisation** is about to
be published, is being worked on again, or the user asks about its publisher.
Follow the ground rules in `SKILL.md` (especially rule 5: confirm before
mutating).

A dataset's publisher is `dataset-publisher.publisher`, an organisation
**record id** (never a free-text name), mirrored as a name in
`dcat-dataset-strings.publisher`. The web UI shows that organisation on the
dataset page and in search. `mgd` never sets a publisher, or creates an
organisation, on its own: the user decides, through the question below.

## 1. When to ask

Raise it whenever a dataset with no publisher is:

- **about to be published**: `dataset publish`, or `dataset create --publish`.
  This includes a plain "publish it". The publish commands' JSON output also
  shows `"publisher": null` (with a note in human mode), so check it;
- **proposed in a create plan**: include the publisher question with the plan.
  Don't interrupt a quick draft;
- **changed or republished later**: `dataset update`, `add-file` and publish
  report `"publisher": null` with a `publisherNote`. Ask even when the task was
  only an edit, after doing it. Say "It seems this dataset doesn't have a
  publishing organisation yet. Do you want to set it now?";
- **the subject of a request** ("this dataset has no publisher, please fix it").

Don't ask when:

- the dataset already has a publisher. Never change it on an unrelated edit;
- the user already named one that resolves exactly (an exact match in
  `suggest`, e.g. "publish it under Bureau of Meteorology"). State what you'll
  set in your usual pre-mutation summary, and set it;
- the user chose "Leave it for now", or skipped the question, for this dataset
  **earlier in this conversation**. Raise it again only in a later
  conversation, or if the user brings it up.

**Several datasets** being published or fixed together get **one** question.
It covers, and you then pass to `publisher set`, only the datasets **without**
a publisher (`datasets[].publisher` is `null`). Never change a publisher a
dataset already has unless the user asked to change it.

## 2. Gather suggestions

```sh
mgd publisher suggest <datasetId>... [--source <datasetId>]... \
  [--name "<text>"]... [--hint "<text>"]... --json
```

- `--name`: a name the **user** stated (or typed into the card). An exact match
  is a strong suggestion.
- `--hint`: names **you** found in the data or metadata: column headers,
  attribution or citation text, a source's free-text publisher. Pass a few of
  the best ones. They're never strong on their own.
- `--source`: the dataset this one was derived from or replaces, if you know
  it. Its publisher is a strong suggestion.

The output gives:

- `datasets[].publisher`: the current publisher (`null` = none);
- `existing`: up to 3 ranked organisations, each with `reasons`
  (`site-default`, `source-publisher`, `created-by-you`, `recent:<n>`,
  `name-match`, `name-near`, `hint-match`, `hint-near`, `org-unit-match`) and
  `strong`;
- `canCreate`: whether this user may create an organisation;
- `organisationsExist`: whether they can see any organisation at all;
- `names[]`: for each `--name`, `--hint` and the user's org unit name, its
  `exact` match (or `null`) and `near` matches;
- `warnings`: show them only if they matter to the user.

## 3. Ask with one question card

Use `ask_user_question` (in another agent, its own structured question tool;
otherwise a numbered list in chat). Ask one question with these parts.

**Question text:**

> We haven't set a publishing organisation for dataset "<title>". Do you want
> to set one now?

- For several datasets: `… for 8 datasets ("<title>" and 7 others) …`.
- On a later visit, start with "It seems…".
- Then add the free-text hint: with `canCreate`, "Or type a name to create, or
  tell me what you'd like."; without it, "Or tell me what you'd like."
- If `existing` is empty, add "No existing organisation looks like a match."

**Options, at most 7:**

- **Leave it for now**: always there. Its description is "Publish without
  one; you can set it later", or "Keep it unset for now" when nothing is being
  published.
- **Up to 3 `Use <title>`** rows, from `existing`. The description is the
  reason in words: "site default", "publisher of the source dataset", "on 4 of
  your datasets", "created by you", "matches 'BoM' in your data".
- **Up to 3 `Create new: <name>`** rows, **only if `canCreate`**. Use the
  `names[]` entries with `exact: null` (your hints, and the org unit name).
  The description says where the name came from, and "creates a site-wide
  organisation". Never offer to create a name that already exists (offer
  `Use …` instead). If you have no good names, offer none: the free-text box
  covers it.

**Order:**

- When there's a `strong` suggestion, put it first with `(Recommended)` and
  "Leave it for now" second.
- Otherwise put "Leave it for now" first and mark nothing as recommended.
- Then the other existing organisations, then the "Create new" rows.

If your question tool takes fewer options, keep the recommended row and
"Leave it for now", then fill the rest alternately from existing and new rows.
Mention any that don't fit in the question text.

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

**Dead end:** when `organisationsExist` is false and `canCreate` is false,
there's nothing to pick, so ask whether to publish anyway:

```
There's no publishing organisation you can use for "Grower yields 2026",
and your account can't create one. Publish it without a publisher?
 ○ Publish without a publisher — you or an administrator can set one later
 ○ Don't publish yet — keep it as a draft
 [ Tell me what you'd like ]
```

When nothing is being published, just say so in chat; there's nothing to
decide.

## 4. Act on the answer

| Answer                                                             | Do                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Use <title>`                                                      | `mgd publisher set --org <id> <datasetId>... --json`, then continue (e.g. publish).                                                                                                                                                                                                                                             |
| `Create new: <name>`                                               | `mgd publisher create "<name>" --json`, then `publisher set` with its `id`. Choosing the row is the confirmation: don't ask again.                                                                                                                                                                                              |
| "Leave it for now", or **skipped** (submitted with nothing chosen) | Set nothing, and continue with what the user asked (publish only if they asked to publish). Say in one line that it can be set later.                                                                                                                                                                                           |
| **Cancelled or interrupted** (the tool returned an error)          | Stop. Don't publish or set anything: the user hasn't decided.                                                                                                                                                                                                                                                                   |
| Typed text that names an organisation                              | Run `mgd publisher suggest --name "<text>"` first. An exact match is used like `Use …`. A near match gets the follow-up below. No match, with `canCreate`, is created **exactly as typed**, with no second question. No match without `canCreate`: say they can't create it, and offer "Leave it for now" and any near matches. |
| Typed instruction                                                  | Follow it (e.g. "use the same as my rainfall dataset": read that dataset's publisher). If it means setting or creating something not on the card, confirm it in your pre-mutation summary.                                                                                                                                      |

"Publish without a publisher" on the dead-end card means "Leave it for now".
"Don't publish yet" means stop, and say so.

**Follow-up: a typed name close to an existing organisation.** One more
question:

```
"Corella Plains Research Grp" is close to an existing organisation.
 ○ Use the existing Corella Plains Research (Recommended)
 ○ Create "Corella Plains Research Grp" exactly as typed
 [ or tell me what you'd like ]
```

Leave out the "Create" row if `canCreate` is false. With several near matches,
show up to 3 `Use …` rows.

After writing, report the dataset ids and the organisation set (and the id of
any organisation you created).

## Commands

- `mgd publisher suggest …`: read-only; see section 2.
- `mgd publisher create "<title>" [--name <slug>] --json`: creates a new
  site-wide organisation owned by the user, and returns `{ id, title, name, near }`. It refuses an existing title (exit 2, `organisation-exists`, naming the
  existing id): then ask a follow-up question offering "Use <existing>" (don't
  set it without asking). It reports near matches without blocking. Use it
  only after the user chose or typed that name.
- `mgd publisher set --org <orgId> <datasetId>... --json`: sets
  `dataset-publisher` and the `dcat-dataset-strings.publisher` name together
  (one registry transaction per dataset), and bumps the dataset's `version` like
  `dataset update`. It takes an organisation **id** only, and does nothing if
  that publisher is already set. It refuses to replace a **different**
  publisher unless you pass `--replace`, which you use only when the user asked
  to change the publisher. A batch reports `results[]` per dataset and exits
  non-zero if any failed.

## Raw fallback

Only if `mgd publisher` isn't available (an older `mgd`):

```sh
# Look up an organisation (":?" is an exact case-insensitive match; ":~" a regex)
mgd api request GET /v0/registry/records --query aspect=organization-details \
  --query 'aspectQuery=organization-details.title:?Bureau of Meteorology' --json

# Create one (after the user confirmed): it needs an id, and an ownerId so that
# an ownership-constrained permission (e.g. Data Stewards) allows it.
cat > /tmp/org.json <<'JSON'
{ "id": "<new uuid>", "name": "bom",
  "aspects": { "organization-details": { "title": "Bureau of Meteorology", "name": "bom" },
               "access-control": { "ownerId": "<your user id from mgd auth status>" } } }
JSON
mgd api request POST /v0/registry/records --body-file /tmp/org.json --json

# Assign it: the reference, then patch (never set) the DCAT mirror name
mgd dataset aspect set <datasetId> dataset-publisher '{"publisher":"<orgId>"}' --json
mgd dataset aspect patch <datasetId> dcat-dataset-strings '{"publisher":"<organisation title>"}' --json
```

Don't add an `orgUnitId` to an organisation: it would hide the organisation
outside that org unit. The raw `aspect` commands don't bump `version`.

Why `mgd` has explicit publisher commands, and what they deliberately don't
do: [ADR 0015](https://github.com/magda-io/magda/blob/main/docs/docs/adrs/0015-explicit-mgd-publisher-commands.md).
