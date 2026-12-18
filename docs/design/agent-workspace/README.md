# Agent Workspace proposals not yet implemented

The implemented Agent Workspace contracts live under [architecture](../../docs/architecture/agent-workspace.md), [Agent Skills](../../docs/architecture/agent-skills.md), [LLM Services](../../docs/architecture/llm-services.md), [deployment](../../docs/agent-workspace-deployment.md) and [E2E tests](../../docs/e2e-test-cases/README.md).

This directory is **only for open proposals**. User-facing rules for when an agent should ask permission belong in the bundled [`mgd` core skill](../../../packages/mgd/skills/SKILL.md). The already-implemented DSH Agent Skill publication/delete/force-sync approval behaviour belongs in [the Skill architecture](../../docs/architecture/agent-skills.md#one-approval-for-publishing) and [ADR 0008](../../docs/adrs/0008-model-mediated-agent-skill-publication-approval.md). No generic non-bypassable mutation approval design is committed here. A design written here does not claim the feature has been implemented, security-qualified or released. Accepted decisions should be captured in [ADRs](../../docs/adrs/); once implemented, reconcile the maintained architecture and tests, then remove or archive the superseded proposal.

- [Catalogue-native preservation of Agent Workspace outputs](./workspace-file-downloads.md) — epic #4062: proactive dataset saving, Save to Magda actions, direct file export, multi-output grouping and catalogue-native local workflows through mgd; retains the detailed download/streaming proposal.
- [Observability and audit](./observability.md) — deferred design, not an implemented service-level contract.
- [GKE security qualification](https://github.com/magda-io/magda/issues/3848) — tracked in public engineering work and the [focused provider E2E](../../docs/e2e-test-cases/agent-workspace-gke-security.md), not a separate duplicative proposal document.

Historical design, kept at a stable path:

- [Chat to Magda powered by Agent Workspace](./chat-to-magda.md) — **implemented** in v8 (#4052, #4053, #4054) by #4060 and #4068; the opt-in agent-backed chatbot drawer and its decisions. The current behaviour is in the [Chat to Magda architecture](../../docs/architecture/chat-to-magda.md) and the [Chat to Magda deployment guide](../../docs/agent-workspace-deployment/chat-to-magda.md).
- [LLM access profiles and soft usage limits](./llm-access-profiles.md) — **implemented** in v8 (#3838); its numbered requirements are cited by code and ADRs. The current behaviour is in the [LLM Services architecture](../../docs/architecture/llm-services.md).
- [Dataset publishing organisation: how the agent asks](./dataset-publisher-elicitation.md) — **implemented** in v8 (#3905); the reasoning behind the agent's publisher question. The current behaviour is in the bundled [`publisher.md`](../../../packages/mgd/skills/publisher.md) skill and [ADR 0015](../../docs/adrs/0015-explicit-mgd-publisher-commands.md).
