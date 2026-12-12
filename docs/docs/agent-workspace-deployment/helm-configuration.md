# Helm configuration

The chart hierarchy and the values that turn the Agent Workspace and LLM Services on, moving from the earlier split charts, and the Gateway's Content Security Policy for the Workspace. Part of the [Agent Workspace deployment guide](../agent-workspace-deployment.md).

## Helm configuration and chart hierarchy

LLM Services is independently deployable. Agent Workspace requires it:

```yaml
global:
  agentWorkspace:
    enabled: true
    # Empty derives <release-namespace>-agents with collision-safe truncation.
    sandboxNamespace: ""
  llmServices:
    enabled: true
    # The models LLM Services serves; see the Models page.
    defaultModel:
      # Stable MAGDA/DSH-facing alias; provider upgrades do not change it.
      alias: magda-agent-default
      providerModel: openai/gpt-6.1-sol
      displayName: Magda Agent Default
      contextWindow: 1050000
      maxTokens: 128000
      # true only for a vision-capable model; text-only models fail on images.
      imageInput: false
      # Unset: low to max, each sent as its own name. false: doesn't reason.
      reasoningEfforts: null
      # Main turns; "" sends no effort.
      reasoningEffort: medium
      # Titles and compaction; unset is the same as the main-turn effort.
      auxiliaryReasoningEffort: null
    # More models, each an entry like defaultModel.
    additionalModels: []

agent-services:
  warmPool:
    type: gvisor # runc, gvisor, or kata
    size: 2
  runtimeClasses:
    gvisor: gvisor
    kata: kata
  hardDeleteSeconds: 28800
  idleSuspendSeconds: 1800
  # The Workspace's model, by alias; empty: the default model.
  model:
    alias: ""
  runtime:
    storage:
      size: 10Gi

llm-services:
  litellm:
    enabled: true
```

The merged `agent-services` chart owns the Manager Deployment, Service, RBAC,
control Secret, Sandbox namespace, and exactly one selected SandboxTemplate and
SandboxWarmPool. `runc` omits `runtimeClassName` and is intended only for trusted
local development. gVisor and Kata default to RuntimeClasses named `gvisor` and
`kata`, which may be overridden.

Changing `warmPool.type` while claims exist is a migration, not an in-place
runtime switch. Drain or reset active workspaces, confirm their claims and warm
Sandboxes are gone, then upgrade the release and admit new workspaces.

## Optional Agent Workspace-backed Chat to Magda

The existing `web-server.enableChatbot` master switch defaults to false. When enabled, `web-server.useAgentWorkspaceForChatbot` defaults to false and retains browser-local WebGPU/WebLLM. Set both true to deliberately select the Agent Workspace-backed drawer; `global.agentWorkspace.enabled` must also be true or Helm fails explicitly. The selector is inert when the master switch is false. There is no silent per-user fallback to a different inference/privacy model.

These values are relative to `magda-core`; follow the parent-chart nesting described above. The web-server publishes the selector through the existing `/server-config.js` runtime config. Its `featureFlags.agentWorkspace` is derived from the global flag, not a local override. See [Chat to Magda operations](<./chat-to-magda.md>) for the complete matrix, model-provider/privacy and cost implications, shared-session lifecycle, page-context/link caveats and rollback.

## Mandatory migration from the split charts

Upgrading from the earlier `agent-manager` + `agent-runtime` charts to
`agent-services` is also a **drain/reset migration**. Legacy claim names and
managed-key names were user-scoped but not installation-scoped. The new Manager
intentionally does not adopt those resources, and Helm replaces the old
unhashed Template/WarmPool. Before upgrading:

1. Ask every user to have the agent save important results as datasets in Magda,
   using existing authorised catalogue creation/publication and file-upload operations
   with confirmation and appropriate access settings (not necessarily public sharing),
   then reset or log out through the old Manager. Do not manually delete a claim
   first: reset/logout revokes the legacy `magda-agent-workspace` managed key before
   deleting its claim and PVC.
2. Confirm no claimed legacy workspaces remain. Unclaimed old warm Sandboxes may
   remain until Helm removes the old pool during the upgrade:

   ```sh
   kubectl -n <sandbox-namespace> get sandboxclaims,sandboxes,pvc
   kubectl get sandboxclaims -A \
     -l '!agent.magda.io/installation-id'
   ```

3. If the old Manager cannot perform cleanup, use an administrator-issued system
   JWT with the trusted Authorization API private route to revoke each user's
   key named `magda-agent-workspace`, and only then remove that user's legacy
   claim/PVC. Never carry a raw legacy credential into the new runtime.
4. Upgrade Helm. Verify that exactly one installation-hashed Template/Pool is
   present, every new claim has `agent.magda.io/installation-id`, and no legacy
   managed keys, unscoped claims, claimed Sandboxes, or user PVCs remain. Users
   can then start clean installation-scoped workspaces.

## Scoped DSH Content Security Policy

The managed DSH Web app currently requires
`script-src 'self' 'unsafe-inline' 'unsafe-eval'`. **Do not relax Magda's
global CSP to accommodate DSH.** The Gateway Helm ConfigMap adds a
`helmetPerPath` policy for exactly the managed
`/api/v0/agent/runtime` mount, including descendant DSH requests, leaving
unrelated Magda routes under their existing stricter `script-src 'self'`
policy. The exception is an MVP compatibility constraint, **not** a desirable
general security setting.

When changing the Gateway mount or CSP configuration, verify the generated
policy and request-level behaviour: the DSH route works with its required
scripts, an ordinary Magda page retains the strict policy, and a near-match
or sibling prefix does not inherit the relaxed directives. See
[the E2E procedure](../e2e-test-cases/agent-workspace.md) and #3846.
Long-term removal of `unsafe-inline`/`unsafe-eval` depends on upstream DSH
compatibility improvements.
