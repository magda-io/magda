# agent-services

![Version: 8.0.0-alpha.4](https://img.shields.io/badge/Version-8.0.0--alpha.4-informational?style=flat-square)

Magda Agent Workspace manager and isolated runtime resources

## Requirements

Kubernetes: `>= 1.24.0-0`

## Values

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| controlPlaneSecret.create | bool | `true` |  |
| controlPlaneSecret.key | string | `"token"` |  |
| controlPlaneSecret.name | string | `"magda-agent-control"` |  |
| global | object | `{}` | Global values are owned and defaulted by the parent `magda-core` chart. This chart requires `global.externalUrl`, `global.defaultAdminUserId`, `global.defaultDatasetBucket`, `global.llmServices` (the models) and `global.image` from its parent and fails rendering when a required value is absent. |
| hardDeleteSeconds | int | `28800` |  |
| idleSuspendSeconds | int | `1800` |  |
| ingressController.namespace | string | `"nginx-ingress"` | Namespace of the ingress controller's Pods. |
| ingressController.podLabels | object | `{app.kubernetes.io/name: nginx-ingress}`, the F5 chart's Pod label | Labels that select the ingress controller's Pods. Set, they replace the default rather than adding to it. |
| kasValidation.enabled | bool | `true` |  |
| kasValidation.image.pullPolicy | string | `"IfNotPresent"` |  |
| kasValidation.image.repository | string | `"alpine/k8s"` |  |
| kasValidation.image.tag | string | `"1.31.5"` |  |
| llmApiUrl | string | `""` |  |
| magdaApiUrl | string | `""` |  |
| managedApiKeyNamePrefix | string | `"magda-agent-workspace"` |  |
| manager.image.name | string | `"magda-agent-manager"` |  |
| manager.image.pullPolicy | string | `""` | Empty uses `global.image.pullPolicy`, then `IfNotPresent`. |
| manager.image.tag | string | `""` |  |
| manager.replicas | int | `1` | Must remain one because lifecycle reconciliation is single-writer. |
| manager.resources.limits.cpu | string | `"500m"` |  |
| manager.resources.limits.memory | string | `"384Mi"` |  |
| manager.resources.requests.cpu | string | `"50m"` |  |
| manager.resources.requests.memory | string | `"96Mi"` |  |
| model.alias | string | `""` | Alias of the Workspace's model. Empty: the default model (`global.llmServices.defaultModel`). |
| model.auxiliaryReasoningEffort | string | `null` (the model entry's, else the main-turn effort) | The model's reasoning effort for the Workspace's session titles and context compaction: a level the model declares. Empty: the model entry's `reasoningEffort`. Unset (`null`): the model entry's `auxiliaryReasoningEffort` if set, else the Workspace's main-turn effort. Must be empty or unset when the Workspace's main-turn effort is the provider's default. |
| model.reasoningEffort | string | `null` (the model entry's) | The model's reasoning effort for the Workspace's main turns: a level the model declares. Empty or unset (`null`): the model entry's `reasoningEffort`. |
| reconcileIntervalSeconds | int | `30` |  |
| registryApiUrl | string | `"http://registry-api/v0"` |  |
| runtime.deniedCidrs | list | `[]` | Destinations excluded from the broad public egress rule, which otherwise allows any address outside the private ranges: e.g. a public control-plane endpoint (/32), the nodes' own addresses or an internal network that uses public-range addresses. Don't add the Service ClusterIP range. |
| runtime.dshVersion | string | `"0.2.1-alpha.1"` |  |
| runtime.externalPrivateCidrs | list | `[]` | Private-range destinations (CIDRs) Workspaces may reach, on `externalPrivatePorts`: e.g. the ingress controller Service's ClusterIP (/32) used in `hostAliases`, or an internal package mirror. The broad public egress rule excludes private ranges. |
| runtime.externalPrivatePorts | list | `[80,443]` | TCP ports allowed to every `externalPrivateCidrs` entry. |
| runtime.hostAliases | list | `[]` | `/etc/hosts` entries for Workspace Pods (`hostAliases`), e.g. the site's hostname mapped to the ingress controller Service's ClusterIP, so Workspaces reach the site inside the cluster. A running Workspace keeps the entries it started with until it is suspended and resumed. |
| runtime.image.name | string | `"magda-agent-runtime"` |  |
| runtime.image.pullPolicy | string | `""` | Empty uses `global.image.pullPolicy`, then `IfNotPresent`. Warm Sandboxes keep the image they started with; see the deployment guide's operational notes. |
| runtime.image.tag | string | `""` |  |
| runtime.python.interpreterMirrorUrl | string | `""` | Mirror of python-build-standalone releases for on-demand Python interpreters in Workspaces (uv's UV_PYTHON_INSTALL_MIRROR): a base URL under which `<build>/<file>` are the release assets, as on https://github.com/astral-sh/python-build-standalone/releases/download. Empty downloads from releases.astral.sh, falling back to github.com. For restricted egress, mirror the builds of the runtime image's uv version; uv still verifies each download's SHA-256. |
| runtime.r.repositoryUrl | string | `""` | CRAN-like repository for on-demand R packages in Workspaces. Empty uses the runtime image's default: a dated snapshot of Posit Package Manager's portable Linux binaries (packagemanager.posit.co). For restricted egress, use an internal mirror; one that serves Linux binaries keeps installs fast, while a source-only mirror compiles each package and is much slower. Existing R libraries keep the repository they were created with. |
| runtime.resources.limits.cpu | string | `"1"` |  |
| runtime.resources.limits.ephemeral-storage | string | `"1Gi"` |  |
| runtime.resources.limits.memory | string | `"2560Mi"` |  |
| runtime.resources.requests.cpu | string | `"100m"` |  |
| runtime.resources.requests.ephemeral-storage | string | `"256Mi"` |  |
| runtime.resources.requests.memory | string | `"384Mi"` |  |
| runtime.storage.size | string | `"10Gi"` | Default per-user PVC capacity. Existing PVCs are not resized automatically. |
| runtime.storage.storageClassName | string | `""` |  |
| runtime.trustedCaSecret.key | string | `"ca.crt"` | Key of the PEM CA certificate in that Secret. |
| runtime.trustedCaSecret.name | string | `""` | Secret in the Sandbox namespace holding a CA certificate that the Workspace's Node processes (DSH, `mgd`) trust besides the public CAs, for a site whose certificate isn't publicly trusted. Empty: none. |
| runtimeClasses.gvisor | string | `"gvisor"` |  |
| runtimeClasses.kata | string | `"kata"` |  |
| runtimeCommandKeepaliveSeconds | int | `15` | How long, in seconds, a slash command (e.g. `/compact`) may wait for the Workspace's runtime before the Manager starts its answer and sends a space at this interval until the runtime answers (#4034). A proxy in front of the site that ends requests sending nothing (often after 30 to 100 seconds) then doesn't cut the command off. Keep it well below the shortest such timeout on the path. |
| runtimeIdleTimeoutSeconds | int | `1800` | How long, in seconds, the Manager waits for a Workspace's runtime to send anything (a response, or more of one) before it ends the request and answers 504. Some runtime commands answer only when their work is done: the Compact command (`/compact`) waits for the model to write the summary, which takes minutes on a slow local model. An SSE stream is exempt once it has started. |
| runtimeMaxBodyBytes | int | `16777216` | Largest buffered request body, in bytes, the Manager accepts for a Workspace's runtime; a larger one is answered with 413. The Manager buffers these requests in memory. Attachment uploads are streamed instead, up to `global.agentWorkspace.maxUploadBytes`. |
| runtimePrefix | string | `"/v0/runtime"` |  |
| sandboxNamespace.annotations."helm.sh/resource-policy" | string | `"keep"` |  |
| sandboxNamespace.create | bool | `true` |  |
| sandboxNamespace.labels | object | `{}` |  |
| serviceAccount.name | string | `"magda-agent-manager"` |  |
| skillArchive.maxCompressedBytes | int | `8388608` |  |
| skillArchive.maxEntries | int | `256` |  |
| skillArchive.maxMarkdownBytes | int | `1048576` |  |
| skillArchive.maxNestingDepth | int | `8` |  |
| skillArchive.maxPathLength | int | `240` |  |
| skillArchive.maxUncompressedBytes | int | `33554432` |  |
| storageApiUrl | string | `"http://storage-api/v0"` |  |
| tenantId | int | `0` |  |
| warmPool.size | int | `2` |  |
| warmPool.type | string | `"gvisor"` |  |

----------------------------------------------
Autogenerated from chart metadata using [helm-docs v1.13.1](https://github.com/norwoodj/helm-docs/releases/v1.13.1)
