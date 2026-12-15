# ADR 0017: Agent-backed Chat to Magda is a deployment-wide opt-in, with no silent fallback

- **Status:** Accepted; implemented in [#4060](https://github.com/magda-io/magda/pull/4060) and [#4068](https://github.com/magda-io/magda/pull/4068) for MAGDA v8.
- **Date:** 2026-12-15 (documented after implementation)
- **Related:** [#4052](https://github.com/magda-io/magda/issues/4052), [Chat to Magda architecture](../architecture/chat-to-magda.md#selection), [deployment guide](../agent-workspace-deployment/chat-to-magda.md), [historical design](../../design/agent-workspace/chat-to-magda.md)

## Context

Chat to Magda has run an LLM in the user's browser (WebGPU/WebLLM) since v5. It works for anonymous visitors, needs a Chrome extension, and inference stays on the device. Agent Workspace offers a much more capable agent, but it changes the processing model: prompts, page context and files go to the deployment's configured model provider, which may be remote; the user must be signed in with Workspace and model access; and each user's Workspace uses cluster resources and can incur provider charges.

Some deployments rely on the browser-local chatbot, and an operator must be able to tell users where their prompts are processed.

## Decision

1. A new web-server boolean, `useAgentWorkspaceForChatbot` (default `false`), selects the implementation for the whole deployment. `enableChatbot` stays the master switch and `global.agentWorkspace.enabled` stays authoritative for Agent Workspace.
2. The active inconsistent combination (`enableChatbot` and the selector true, Agent Workspace disabled) fails Helm rendering and web-server startup. Nothing falls back to browser-local inference.
3. In agent mode a user who lacks access, has no model, or whose Workspace fails is never switched to the browser-local chatbot. The launcher is hidden for accounts without `agentWorkspace/access`; signed-out visitors see **Sign in to Chat to Magda** (`showChatbotSignInButton`, default `true`).

## Consequences

- Existing installations keep the browser-local chatbot until an operator opts in.
- Each deployment has one processing model, which its users and privacy documentation can rely on.
- Agent mode has no anonymous use; users without access see no chatbot rather than a different one.
- Rolling back is an explicit `useAgentWorkspaceForChatbot: false`, which matters with Helm `--reuse-values`.

## Alternatives considered

- **Replace the browser-local chatbot.** Rejected: deployments that rely on anonymous, on-device inference would lose it.
- **Select agent mode automatically when Agent Workspace is enabled.** Rejected: enabling Workspaces in Settings would silently change where chatbot prompts are processed.
- **Fall back per user to the browser-local chatbot.** Rejected: two privacy and cost models in one deployment, decided by account state the user cannot see.
- **Warn instead of failing on an inconsistent configuration.** Rejected: the result would be a deployment that silently does something other than what its values say.
