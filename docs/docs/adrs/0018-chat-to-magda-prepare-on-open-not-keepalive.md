# ADR 0018: Chat to Magda prepares the Workspace on a deliberate open and never keeps it alive

- **Status:** Accepted; implemented in [#4060](https://github.com/magda-io/magda/pull/4060) for MAGDA v8.
- **Date:** 2026-12-15 (documented after implementation)
- **Related:** [#4052](https://github.com/magda-io/magda/issues/4052), [#4053](https://github.com/magda-io/magda/issues/4053), [Chat to Magda architecture](../architecture/chat-to-magda.md#opening-preparation-not-keepalive), [historical design, section 7](../../design/agent-workspace/chat-to-magda.md#7-workspace-lifecycle-management)

## Context

A Workspace is a per-user Sandbox and PVC. It is suspended after inactivity, and starting or resuming it costs time and cluster resources. The Chat to Magda launcher appears on most catalogue pages, and a drawer can be left open in a background tab for hours.

The first implementation showed explicit Start and Resume buttons in the drawer, so opening the chat needed a second click. Resuming automatically whenever the drawer saw a suspended Workspace would remove that click, but an open drawer would then keep the Workspace alive and defeat idle suspension.

## Decision

1. Rendering a launcher makes no lifecycle request.
2. Each deliberate closed-to-open launcher click creates one opening intent. It is consumed before any mutation is dispatched: `ABSENT` starts once, `SUSPENDED` resumes once, `READY` and operations already in progress need no write. Only an initial `SUSPENDING` may wait for `SUSPENDED` and then resume once.
3. Errors, deletion, denied access, close, handoff, navigation away and logout invalidate the intent; late responses never dispatch a write.
4. Once the intent is used, a later suspension or absence needs the user's **Resume conversation** or Start. Polling, tab visibility, navigation, resizing, full screen and reconnects never create an intent, and failures are never retried automatically.
5. No backend inactivity, foreground-activity or disconnect-grace setting changes. The Settings Workspace keeps its manual controls.

## Consequences

- Browsing the catalogue never starts a Workspace; opening the chat starts or resumes it with no second click.
- An open but unused drawer does not prevent idle suspension, so cost control works as for the Settings Workspace.
- Users sometimes click **Resume conversation** after a pause.
- The lifecycle controller needs request generations and single-flight guards to keep the one-shot rule under re-renders, Strict Mode and concurrent tabs.

## Alternatives considered

- **Explicit Start and Resume in the drawer** (first implementation). Rejected: an extra click on every cold open for no added control, since opening the chat already expresses the intent.
- **Resume whenever the open drawer sees a suspended Workspace.** Rejected: keepalive by another name.
- **Prepare the Workspace when a catalogue page loads.** Rejected: allocates resources for visitors who never chat.
