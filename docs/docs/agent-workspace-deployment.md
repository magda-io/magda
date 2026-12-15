# Agent Workspace deployment and operations

This operator guide covers deploying and configuring the Agent Workspace and LLM Services, new in MAGDA v8 (on the `next` development branch until v8 is released): the Helm values, the runtime's packages and storage, model access and metering, the models, network access, and a local Minikube profile. GKE has a partially qualified [alpha reference profile](./agent-workspace-deployment/gke.md#gke-alpha-reference-profile); this guide doesn't declare a production or security qualification.

Related documents:

- the [architecture](./architecture/agent-workspace.md) and the [Agent Skills design](./architecture/agent-skills.md), for how the components work and why;
- the [security architecture](./architecture/agent-workspace-security.md), for security reviewers;
- the [E2E guide](./e2e-test-cases/agent-workspace.md), with the functional checks, and the [GKE security case](./e2e-test-cases/agent-workspace-gke-security.md), with the provider network and IAM tests;
- the [user guide](./agent-workspace-user-guide.md), for Workspace users.

The profiles in `deploy/helm/` are **deployment overlays**, not chart defaults; the published `magda-core` chart remains independently composable into `magda` or another parent chart.

## The guide

The pages in the order of a deployment. The configuration pages come before installing, because the install and smoke test need their values, Secrets and grants.

1. **Prepare the environment:** the [prerequisites](./agent-workspace-deployment/install.md#prerequisites) (an ingress controller, Kubernetes Agent Sandbox, an authentication plugin, images, the provider Secret) and [building local images](./agent-workspace-deployment/install.md#build-local-images).
2. **Configure the deployment:**
   - [**Helm configuration**](./agent-workspace-deployment/helm-configuration.md): the chart hierarchy and the values that turn the Agent Workspace and LLM Services on, moving from the earlier split charts, and the Gateway's Content Security Policy for the Workspace;
   - [**LLM Services: backend, access and usage**](./agent-workspace-deployment/llm-services.md): bundled LiteLLM or an external backend, the matching migrations, access profiles and grants, and usage metering and monitoring;
   - [**Models**](./agent-workspace-deployment/models.md): the served models' entries, reasoning efforts, image input, provider route parameters, Qwen models served locally (`qwenLocal`), the Workspace's model, and when a change applies.
   - [**Chat to Magda**](<./agent-workspace-deployment/chat-to-magda.md>): optionally select Agent Workspace instead of the default browser-local chatbot; settings and validation, processing/privacy, cost, shared sessions, context/link caveats and rollback.
3. **Configure security and resources:**
   - [**Workspace network access**](./agent-workspace-deployment/network-access.md): the Workspace NetworkPolicy, how Workspaces reach the site, and what to deny;
   - [**Packages, files and storage**](./agent-workspace-deployment/packages-and-storage.md): Python environments and interpreters, R versions and packages, npm, Office documents, attachment size, and the user's PVC.
4. **Deploy and verify:** [install](./agent-workspace-deployment/install.md), with what changes for a [production deployment](./agent-workspace-deployment/install.md#production-deployment), and the [smoke test](./agent-workspace-deployment/install.md#basic-smoke-verification) with an ordinary user. For a local cluster, use [**Minikube**](./agent-workspace-deployment/minikube.md).
5. **Operate and maintain:** [**Operational notes**](./agent-workspace-deployment/operations.md): runtime images, LiteLLM, security contexts, destructive actions and Agent Skill sharing.

## Platform and provider guides

- [Agent Workspace on GKE](./agent-workspace-deployment/gke.md): the gVisor node pool, NetworkPolicy enforcement (including Calico on an existing cluster), Kubernetes Agent Sandbox, the cluster-dependent chart values, the checks to run, and the alpha reference profile's production requirements.
- [The F5 NGINX Ingress Controller](./agent-workspace-deployment/f5-nginx-ingress.md): the reference ingress controller. Its settings, the ingress chart's values and what it renders for the Workspace's routes, the network policy's ingress-controller selector, cert-manager, and moving an install off community ingress-nginx.
- [Claude on AWS Bedrock](./agent-workspace-deployment/aws-bedrock-claude.md): the Bedrock API key, inference profiles and region, and the model entry for Claude's adaptive thinking.

Test records: [GKE](../investigations/v8-agent-workspace-gke-qualification.md), [F5 NGINX ingress chart](../investigations/v8-f5-nginx-ingress-chart-qualification.md), [Qwen on oMLX](../investigations/v8-qwen-omlx-qualification.md) and [Agent Sandbox on Minikube](../investigations/v8-agent-sandbox-minikube.md).

## Moved sections

This guide used to be one page. Its sections are now on these pages, and links to them by their old anchors land here.

| Section | Now in |
| --- | --- |
| <a id="helm-configuration-and-chart-hierarchy"></a>Helm configuration and chart hierarchy | [Helm configuration](./agent-workspace-deployment/helm-configuration.md#helm-configuration-and-chart-hierarchy) |
| <a id="on-demand-python-environments-and-storage"></a>On-demand Python environments and storage | [Packages, files and storage](./agent-workspace-deployment/packages-and-storage.md#on-demand-python-environments-and-storage) |
| <a id="python-interpreters-on-demand"></a>Python interpreters on demand | [Packages, files and storage](./agent-workspace-deployment/packages-and-storage.md#python-interpreters-on-demand) |
| <a id="download-hosts-egress-mirrors-and-tls"></a>Download hosts, egress, mirrors and TLS | [Packages, files and storage](./agent-workspace-deployment/packages-and-storage.md#download-hosts-egress-mirrors-and-tls) |
| <a id="on-demand-r-versions-packages-and-the-build-toolchain"></a>On-demand R versions, packages and the build toolchain | [Packages, files and storage](./agent-workspace-deployment/packages-and-storage.md#on-demand-r-versions-packages-and-the-build-toolchain) |
| <a id="package-repository-runtime-downloads-egress-and-mirrors"></a>Package repository, runtime downloads, egress and mirrors | [Packages, files and storage](./agent-workspace-deployment/packages-and-storage.md#package-repository-runtime-downloads-egress-and-mirrors) |
| <a id="office-documents"></a>Office documents | [Packages, files and storage](./agent-workspace-deployment/packages-and-storage.md#office-documents) |
| <a id="attachment-size"></a>Attachment size | [Packages, files and storage](./agent-workspace-deployment/packages-and-storage.md#attachment-size) |
| <a id="mandatory-migration-from-the-split-charts"></a>Mandatory migration from the split charts | [Helm configuration](./agent-workspace-deployment/helm-configuration.md#mandatory-migration-from-the-split-charts) |
| <a id="llm-access-profiles-and-usage"></a>LLM access profiles and usage | [LLM Services](./agent-workspace-deployment/llm-services.md#llm-access-profiles-and-usage) |
| <a id="deploy-the-matching-services-and-migrations"></a>Deploy the matching services and migrations | [LLM Services](./agent-workspace-deployment/llm-services.md#deploy-the-matching-services-and-migrations) |
| <a id="set-up-access-deliberately"></a>Set up access deliberately | [LLM Services](./agent-workspace-deployment/llm-services.md#set-up-access-deliberately) |
| <a id="accounting-configuration-and-monitoring"></a>Accounting configuration and monitoring | [LLM Services](./agent-workspace-deployment/llm-services.md#accounting-configuration-and-monitoring) |
| <a id="models"></a>Models | [Models](./agent-workspace-deployment/models.md) |
| <a id="scoped-dsh-content-security-policy"></a>Scoped DSH Content Security Policy | [Helm configuration](./agent-workspace-deployment/helm-configuration.md#scoped-dsh-content-security-policy) |
| <a id="deployment"></a>Deployment | [Install](./agent-workspace-deployment/install.md) |
| <a id="prerequisites"></a>Prerequisites | [Install](./agent-workspace-deployment/install.md#prerequisites) |
| <a id="build-local-images"></a>Build local images | [Install](./agent-workspace-deployment/install.md#build-local-images) |
| <a id="minikube-specific-setup"></a>Minikube-specific setup | [Minikube](./agent-workspace-deployment/minikube.md) |
| <a id="production-deployment"></a>Production deployment | [Install](./agent-workspace-deployment/install.md#production-deployment) |
| <a id="workspace-network-access"></a>Workspace network access | [Workspace network access](./agent-workspace-deployment/network-access.md) |
| <a id="gke-alpha-reference-profile"></a>GKE alpha reference profile | [Agent Workspace on GKE](./agent-workspace-deployment/gke.md#gke-alpha-reference-profile) |
| <a id="cluster-and-gvisor-prerequisites"></a>Cluster and gVisor prerequisites | [Agent Workspace on GKE](./agent-workspace-deployment/gke.md#production-requirements) |
| <a id="networkpolicy-is-a-hard-functional-prerequisite"></a>NetworkPolicy is a hard functional prerequisite | [Agent Workspace on GKE](./agent-workspace-deployment/gke.md#networkpolicy-is-a-hard-functional-prerequisite) |
| <a id="sandbox-kubernetes-and-google-cloud-identity"></a>Sandbox Kubernetes and Google Cloud identity | [Agent Workspace on GKE](./agent-workspace-deployment/gke.md#sandbox-kubernetes-and-google-cloud-identity) |
| <a id="ingress-controller-ingressclass-and-external-load-balancer"></a>Ingress controller, IngressClass and external load balancer | [Agent Workspace on GKE](./agent-workspace-deployment/gke.md#ingress-controller-ingressclass-and-external-load-balancer) |
| <a id="persistent-storage"></a>Persistent storage | [Agent Workspace on GKE](./agent-workspace-deployment/gke.md#persistent-storage) |
| <a id="basic-smoke-verification"></a>Basic smoke verification | [Install](./agent-workspace-deployment/install.md#basic-smoke-verification) |
| <a id="operational-notes"></a>Operational notes | [Operational notes](./agent-workspace-deployment/operations.md) |
