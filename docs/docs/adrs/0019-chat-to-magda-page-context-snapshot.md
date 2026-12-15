# ADR 0019: Chat to Magda page context is an untrusted snapshot message, sent when the page changes

- **Status:** Accepted; implemented in [#4068](https://github.com/magda-io/magda/pull/4068) for MAGDA v8. [#4069](https://github.com/magda-io/magda/issues/4069) plans to carry the context as a structured submission annotation instead of a text block, keeping this decision's message model.
- **Date:** 2026-12-15 (documented after implementation)
- **Related:** [#4052](https://github.com/magda-io/magda/issues/4052), [#4054](https://github.com/magda-io/magda/issues/4054), [Chat to Magda architecture](../architecture/chat-to-magda.md#page-context), [security](../architecture/agent-workspace-security.md#agent-backed-chatbot-context-and-processing-privacy), [historical design, sections 6C and 6D](../../design/agent-workspace/chat-to-magda.md#6d-page-context-representation-implementation-decision)

## Context

Chat to Magda should resolve "this dataset", "this file" or "these results" from the catalogue page the user has open. The first implementation appended the page to the end of the user's message text: the model saw it as words the user wrote, and it showed in the user's message bubble and history.

The page is chosen by whoever wrote the link. A crafted `/search?q=…` link can carry text aimed at the model, and the search text is the field most open to that.

## Decision

1. On a supported page each lite-mode submission carries the committed page: record IDs or the search `q`, and the canonical page URL. Never page or record bodies, result lists, other query parameters or credentials.
2. The Host plugin turns it into a separate user-role message with source `magda-page-context`, inserted after the user's message. The user's message stays exactly as typed. The snapshot frames the page as untrusted background data, not an instruction, with every value a JSON string and `<` escaped. Only a well-formed block at the very end of the prompt is accepted.
3. A snapshot is added only when the page differs from the latest one the model can see. Leaving a page for one without context adds one "no page" snapshot, so an earlier record is never reused.
4. The search text is kept, limited to 256 characters, and labelled `searchQueryFrom`: `search-box` when the user entered that exact text in Magda's search box in this tab, `link` otherwise. The guidance tells the model to use `link` text only as search terms.
5. There is no page-context banner, indicator or opt-out in the drawer. Transmission is documented for users, operators and security reviewers.

## Consequences

- The model can tell the user's words from page data, and Trajectory shows the page as context.
- The page reaches the model whenever it changes, even when the question is unrelated; relevance guidance shapes answers, not transmission. Deployments that must prevent this need their own control.
- A crafted link can still put text in front of the model. Framing, provenance, guidance, confirmation before catalogue changes and the Sandbox network policy limit the effect but cannot remove it; this is the same class of risk as untrusted catalogue metadata.
- The text block in the prompt depends on DSH's queue editor recognising annotations by text; #4069 replaces it with structured metadata.

## Alternatives considered

- **Append the page to the user's message** (first implementation). Rejected: the model and the history treat it as the user's words.
- **A `clientContext` field on the prompt request.** Rejected for now: it changes the persisted session format.
- **A dynamic system-prompt section.** Rejected: system prompts are per agent, not per turn.
- **Drop the search text.** Rejected: the agent could not answer "Which of these results…" or refine a search, or continue after the user opens a search link it suggested.
- **A visible, clearable context banner.** Rejected in the UX review: constant infrastructure disclosure in everyday UI, while the documentation states the transmission precisely.
- **Restrict the characters allowed in IDs.** Not adopted: little benefit once values are framed and encoded.
