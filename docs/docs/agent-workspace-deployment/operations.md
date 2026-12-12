# Operational notes

Runtime images, LiteLLM, security contexts, destructive actions and Agent Skill sharing in a running deployment. Part of the [Agent Workspace deployment guide](../agent-workspace-deployment.md).

- Agent Runtime is a versioned workspace package. The normal Docker CI publishes
  both amd64 and arm64 manifests and the release retag/push path copies
  `magda-agent-runtime` alongside other Magda images. DSH comes from the
  dsh-fork release pinned in the Dockerfile, as that release's prebuilt runtime
  archives; see
  [Pinned DSH release](../architecture/agent-workspace.md#pinned-dsh-release).
- A same-tag local runtime image does not replace existing warm Sandboxes. Delete
  only the unclaimed warm Sandbox and wait for its replacement before resetting a
  test workspace onto a rebuilt image.
- LiteLLM configuration changes require a Pod restart unless the deployment
  template checksum changes.
- A `runAsNonRoot` image must declare a numeric UID. Agent Manager and LLM
  Services use UID 1000; Agent Runtime uses UID/GID 10001. Its Pod security
  context sets `fsGroupChangePolicy: OnRootMismatch`; this is required on GKE PD
  CSI and similar volumes so remounts do not broaden DSH's mode-0600 credential
  file and break resume or Pod replacement.
- The bundled LiteLLM uses about 0.9-1 GB of memory at idle. Its chart defaults are a 1Gi request and a 1536Mi limit (`llm-services.litellm.resources`); at the earlier 1Gi limit it was OOM-killed on a large request, such as one carrying an image, and Workspace turns failed with "The configured model provider is unavailable" (#4004).
- Reset and logout are destructive by design. Ask the agent to save important
  outputs as datasets in Magda first, using existing authorised catalogue creation/publication
  and file-upload operations, with user confirmation and appropriate access settings
  (not necessarily public sharing). Another local workspace file is not durable
  preservation; general workspace-file downloads are not implemented yet
  ([#4062](https://github.com/magda-io/magda/issues/4062)).
- **Agent Skill sharing (#3861)** needs no Authorization DB migration: it uses
  the `object/agentSkill/install/*` operations and the stock roles registered
  by `V2_4__agent_workspace_and_skills.sql`, and creates per-skill share grants
  as runtime Access Groups. It does require the upgraded Registry aspect
  definitions (the new `agent-skill-installation` aspect and the widened
  `access-group-details.resourceUri` enum). The normal post-upgrade
  `registry-aspect-definition-migrator` Job creates the former and, because
  `access-group-details` is release-owned, replaces an older copy of the
  latter. Check its log for `Updated aspect definition for 'access-group-details'`. Deploy these together with the matching OPA policy,
  Authorization API, Agent Manager and web images. Upgrade them together; an
  older Registry schema rejects installation records and skill share groups.
- To let ordinary users share and install skills, grant them the
  **Agent Workspace Users** stock role (own user skills, installations and the
  pre-authorised typed reads that sharing uses). System skill managers need
  **Agent Skills Admins**. Recipients are added by MAGDA user UUID, shown on
  each user's Account page.
- Skill share groups appear in **Settings > Access Groups** to administrators
  as "Agent Skill share" groups with resource `object/agentSkill/user` or
  `object/agentSkill/system`. Manage their members from the skill's **Share**
  or **Manage access** dialog. Do not add datasets to them (the API refuses)
  or edit their keywords, which bind each group to one publication.
