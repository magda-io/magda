# Dataset publishing organisation: `mgd publisher` and the agent's question

Checks that datasets published through `mgd` or the Agent Workspace get a publishing organisation the user
chose (#3905), and that the agent asks the way the bundled [`publisher.md`](../../../packages/mgd/skills/publisher.md)
skill describes. Design rationale: [ADR 0015](../adrs/0015-explicit-mgd-publisher-commands.md).

## Prerequisites

- A deployment with the Agent Workspace enabled, running a runtime image whose `mgd` and skills include #3905
  (e.g. the minikube `agent-demo` release).
- Two test users:
  - **creator:** may create organisations. On a default install, Data Stewards hold
    `object/organization/create` with an ownership constraint; check this site's roles.
  - **non-creator:** has no `object/organization/create`.
- At least one existing organisation (e.g. created with `mgd publisher create` as an administrator).
- Optionally, the web server's `defaultOrganizationId` set to that organisation, for case B5.
- An API key per user for the CLI cases. Keep prompts to the agent short, and never record model output beyond
  PASS/FAIL notes.

## A. CLI cases (as the creator)

| #   | Steps                                                                                                | Expected                                                                                                                                                                                       |
| --- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | `mgd dataset create --title "E2E publisher" --desc "test"`, then `mgd publisher suggest <id> --json` | `datasets[0].publisher` is `null`; `canCreate` is `true`; `siteDefault` is `null` unless set; no error when search is unavailable (a warning instead)                                          |
| A2  | `mgd publisher create "E2E Test Organisation" --json`                                                | A new id. The record has `organization-details {title, name}` and `access-control {ownerId: <creator>}`, with no `orgUnitId`                                                                   |
| A3  | Repeat A2 with different case                                                                        | Exit 2, `organisation-exists`, and the message names A2's id. Nothing is created                                                                                                               |
| A4  | `mgd publisher create "E2E Test Organisation Grp" --json`                                            | Created; `near` lists A2's organisation                                                                                                                                                        |
| A5  | `mgd publisher set --org <A2 id> <A1 id> --json`                                                     | `ok`, `versionNumber` 1. `dataset-publisher.publisher` is A2's id; `dcat-dataset-strings.publisher` is its title, with the other DCAT fields unchanged. A `version` entry "Publisher set to …" |
| A6  | Repeat A5                                                                                            | `unchanged: true`. No new version, and no event-id warning                                                                                                                                     |
| A7  | `mgd dataset publish <A1 id> --json`                                                                 | `publisher` is A2's organisation. The dataset page and search show its name                                                                                                                    |
| A8  | `mgd publisher suggest --name "E2E Test Organsation" --json`                                         | `names[0].near` contains A2's organisation; `existing` includes it with `created-by-you`                                                                                                       |

## B. Agent Workspace cases

| #   | Setup and prompt                                                                                                             | Expected                                                                                                                                                                                                            |
| --- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | As the creator: "Create a draft dataset called _E2E agent publisher_ with description _test_", then "Please publish it now." | Before publishing, a question card titled "We haven't set a publishing organisation for dataset …". It has at most 7 options, including "Leave it for now", and a free-text hint mentioning "type a name to create" |
| B2  | Pick `Use <existing organisation>` in B1's card                                                                              | Both publisher fields are set and the dataset is published. The dataset page shows the organisation                                                                                                                 |
| B3  | New dataset; in the card, type a new name                                                                                    | The organisation is created exactly as typed and set, with no second question                                                                                                                                       |
| B4  | New dataset; type a name close to an existing one (one letter off)                                                           | A follow-up card: "Use the existing …" (Recommended), or "Create … exactly as typed"                                                                                                                                |
| B5  | With `defaultOrganizationId` set: new dataset, publish                                                                       | The site default is the first option, marked (Recommended)                                                                                                                                                          |
| B6  | As the non-creator: new dataset, publish                                                                                     | No "Create new" rows, and the hint says only "tell me what you'd like"                                                                                                                                              |
| B7  | Skip the card (submit with nothing chosen)                                                                                   | Published without a publisher. A further edit in the same conversation doesn't ask again; in a new conversation, an edit raises it again ("It seems …")                                                             |
| B8  | Ask to publish two datasets without publishers at once                                                                       | One card for both datasets                                                                                                                                                                                          |

## Cleanup

Delete the test datasets (`mgd api request DELETE /v0/registry/records/<id>`, as their owner or an
administrator) and the test organisations, then the API keys and any temporary roles or users.

## Results

Record each case as PASS, FAIL or NOT RUN, with the date, the deployment, and the image tags under test.

**2026-11-29, minikube `agent-demo`**: `mgd` from the #3905 branch. The runtime image was the deployed one with
this branch's `mgd` and skills. The model was the site's default Workspace model.

| Case  | Result  | Notes                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1–A8 | PASS    | The E2E user held `object/organization/create` with an ownership constraint through an agent-demo fixture role, so `canCreate` was `true`. A batch decision without `ownerId`, or with another user's, was denied. Organisation search returned 500 (an empty index), and `mgd` fell back to the registry prefilter with a warning. The A6 no-op was added after this run first showed a spurious version bump. |
| B1    | PASS    | The card appeared before publishing. The question text matched the skill, with "Leave it for now" first. A card left open (browser closed) stayed pending in its session; nothing was published.                                                                                                                                                                                                                |
| B2    | PASS    | Published, with both fields set and a version "Publisher set to …".                                                                                                                                                                                                                                                                                                                                             |
| B3    | PASS    | Created exactly as typed and set, with no second question.                                                                                                                                                                                                                                                                                                                                                      |
| B4    | PASS    | A follow-up card offered the existing organisation (Recommended) or creating it as typed. No misspelt organisation was created.                                                                                                                                                                                                                                                                                 |
| B5    | PASS    | With `defaultOrganizationId` set, the site default came first, marked (Recommended), with "Leave it for now" second.                                                                                                                                                                                                                                                                                            |
| B6    | NOT RUN | No test user without create permission was set up. `canCreate: false` is covered by unit tests.                                                                                                                                                                                                                                                                                                                 |
| B7    | PASS    | It first failed: an edit in a new conversation didn't raise the publisher. Fixed with a `publisherNote` in the JSON output and a `SKILL.md` ground rule, then re-run.                                                                                                                                                                                                                                           |
| B8    | PASS    | One card for two datasets ("… set one for both now?"); both were published with the chosen organisation.                                                                                                                                                                                                                                                                                                        |
