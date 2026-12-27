# Architecture Decision Records (ADRs)

This folder records significant architectural / design decisions made in Magda —
the context, the decision, its consequences, and the alternatives considered — so
the reasoning behind non-obvious choices isn't lost.

Use an ADR when a change involves a decision that is expensive to reverse, affects
a public interface or the security model, or would otherwise leave future readers
wondering "why was it done this way?".

## Format & conventions

- One decision per file, named `NNNN-short-title.md` (zero-padded, incrementing).
- Suggested sections: **Status** (Proposed / Accepted / Superseded), **Context**,
  **Decision**, **Consequences**, **Alternatives considered**, and any
  implementation notes worth preserving near the decision.
- Prefer linking to GitHub issues/PRs for tracking, and to the relevant code.
- ADRs explain consequential choices, **not** every implemented feature. See [documentation conventions](../documentation-conventions.md).

## Index

- [0001 — Large file upload/download support for magda-storage-api](./0001-large-file-storage-support.md)
- [0002 — Classify outcomes by a stable signal, not by a tool's output text](./0002-classify-outcomes-by-stable-signal.md)

- [0003 — Kubernetes SandboxClaim as the Agent Workspace lifecycle authority](./0003-kubernetes-sandboxclaim-as-workspace-authority.md)
- [0004 — Delegate only user-scoped MAGDA authority to Sandboxes](./0004-delegated-workspace-credentials-and-llm-isolation.md)
- [0005 — Service-owned Agent Skill validation with typed authorization](./0005-agent-skills-service-owned-authorization.md)
- [0006 — Scan-based, independently recoverable Agent Skill synchronization](./0006-scan-based-agent-skill-synchronization.md)
- [0007 — Shared skill source and recipient-owned installation are distinct](./0007-agent-skill-sharing-and-recipient-installations.md)
- [0008 — Model-mediated Agent Skill publication consent in the MVP](./0008-model-mediated-agent-skill-publication-approval.md)
- [0009 — Isolated, on-demand Python dependencies in Agent Sandboxes](./0009-on-demand-python-environments-in-sandboxes.md)
- [0010 — Separate distribution structure from access mechanics](./0010-separate-distribution-structure-and-access-contracts.md)
- [0011 — Keep Data Understanding metadata provenance-aware and advisory](./0011-provenance-aware-advisory-data-understanding.md)
- [0012 — Typed access group authorisation, with group records written only by the access group API](./0012-typed-access-group-authorisation.md)
- [0013 — Central LLM profile management with audience and role-based invoke grants](./0013-central-llm-profile-management-and-invoke-grants.md)
- [0014 — Translate one caller invoke decision into profile SQL](./0014-translate-llm-invoke-decisions-to-profile-sql.md)
- [0015 — Explicit `mgd publisher` commands, with the agent skill owning the publisher question](./0015-explicit-mgd-publisher-commands.md)
- [0016 — Delegated org unit management: scope from the org unit record, local integrity checks, fail-closed resource references](./0016-delegated-org-unit-management.md)
- [0017 — Agent-backed Chat to Magda is a deployment-wide opt-in, with no silent fallback](./0017-chat-to-magda-deployment-wide-opt-in.md)
- [0018 — Chat to Magda prepares the Workspace on a deliberate open and never keeps it alive](./0018-chat-to-magda-prepare-on-open-not-keepalive.md)
- [0019 — Chat to Magda page context is an untrusted snapshot message, sent when the page changes](./0019-chat-to-magda-page-context-snapshot.md)
- [0020 — Integrate DSH through fork extension points and install its releases unmodified](./0020-integrate-dsh-through-fork-extension-points.md)
- [0021 — Serve region tiles from each deployment using Martin and bundled PMTiles](./0021-deployment-local-region-tiles.md)
- [0022 — Use ABS Commonwealth electoral divisions for the ELB region type](./0022-abs-electoral-divisions.md)
