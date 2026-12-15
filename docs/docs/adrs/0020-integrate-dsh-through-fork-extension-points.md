# ADR 0020: Integrate DSH through fork extension points and install its releases unmodified

- **Status:** Accepted; implemented in [#4068](https://github.com/magda-io/magda/pull/4068) with [magda-io/dsh-fork#42](https://github.com/magda-io/dsh-fork/pull/42), release [`magda/0.2.1-alpha.1/1.0.6`](https://github.com/magda-io/dsh-fork/releases/tag/magda/0.2.1-alpha.1/1.0.6).
- **Date:** 2026-12-15 (documented after implementation)
- **Related:** [#4052](https://github.com/magda-io/magda/issues/4052), [pinned DSH release](../architecture/agent-workspace.md#pinned-dsh-release), [Chat to Magda architecture](../architecture/chat-to-magda.md#dsh-integration)

## Context

Chat to Magda needs behaviour DSH did not offer: a layout without the left navigation, a frame that owns its session selection, a Magda welcome, a hook to add page context to each submission, catalogue links resolved before DSH's file-link handling, and a Workspace set users cannot change. The first implementation text-patched five built DSH release files in the runtime image, including the minified web bundle, guarded by SHA-256 fingerprints. Every DSH update would have meant re-deriving those patches against new build output.

## Decision

1. Needed behaviour is added to the MAGDA DSH fork as generic, optional extension points (for example `ctx.layout.hideNavigation()`, `uiWorkspace.claimSelection()`, `conversation.addSubmissionPreparer()`, `MarkdownDelegate.resolveLink`, `managedWorkspaces`, `applicationDirectory`) and published in a fork release.
2. The runtime installs that release unmodified; the image build verifies the installed files against the release.
3. Magda policy stays in Magda's own plugins and configuration: when lite mode applies, which links are catalogue links, page-context validation, copy and the system prompt.
4. Existing configuration is used where DSH already has it, without fork changes: `system-prompt` `includeHarnessIdentity: false` and `web-runtime` `surfaceContext: false`.
5. The few remaining label-keyed styles hide only cosmetic controls; the image test fails when DSH no longer defines one of their labels.

## Consequences

- A DSH update needs no re-patching; the pinned release and its image checks are the contract.
- A new integration need means a fork change and release first, and the fork carries extension points to maintain or upstream.
- The extension points are generic, so other DSH consumers can use them and they are candidates for upstream.

## Alternatives considered

- **Keep patching built release files.** Rejected: fragile against minified output and costly on every update.
- **CSS overrides and DOM observers.** Rejected: depend on markup and labels, and cannot change layout calculations or link classification.
- **A Magda-owned chat UI.** Rejected: duplicates DSH's conversation, tools, approvals and previews.
- **Wait for upstream DSH extension points.** Rejected for this release: no timeline; the fork's points are written so they can be offered upstream.
