# Agent Workspace deployment and operations

This operator guide covers deploying and configuring the Agent Workspace and LLM Services, new in MAGDA v8 (on the `next` development branch until v8 is released): the Helm values, the runtime's packages and storage, model access and metering, the models, network access, and a local Minikube profile. GKE has a partially qualified [alpha reference profile](./agent-workspace-deployment/gke.md#gke-alpha-reference-profile); this guide doesn't declare a production or security qualification.

Related documents:

- the [architecture](./architecture/agent-workspace.md) and the [Agent Skills design](./architecture/agent-skills.md), for how the components work and why;
- the [security architecture](./architecture/agent-workspace-security.md), for security reviewers;
- the [E2E guide](./e2e-test-cases/agent-workspace.md), with the functional checks, and the [GKE security case](./e2e-test-cases/agent-workspace-gke-security.md), with the provider network and IAM tests;
- the [user guide](./agent-workspace-user-guide.md), for Workspace users.

The profiles in `deploy/helm/` are **deployment overlays**, not chart defaults; the published `magda-core` chart remains independently composable into `magda` or another parent chart.

## Deploy, in order

1. [**Install**](./agent-workspace-deployment/install.md): the prerequisites (an ingress controller, Kubernetes Agent Sandbox, an authentication plugin, images, the provider Secret), building local images, what changes for a production deployment, and a smoke test. For a local cluster, use [**Minikube**](./agent-workspace-deployment/minikube.md).
2. [**Helm configuration**](./agent-workspace-deployment/helm-configuration.md): the chart hierarchy and the values that turn the Agent Workspace and LLM Services on, moving from the earlier split charts, and the Gateway's Content Security Policy for the Workspace.
3. [**LLM Services: backend, access and usage**](./agent-workspace-deployment/llm-services.md): bundled LiteLLM or an external backend, the matching migrations, access profiles and grants, and usage metering and monitoring.
4. [**Models**](./agent-workspace-deployment/models.md): the served models' entries, reasoning efforts, image input, provider route parameters, Qwen models served locally (`qwenLocal`), the Workspace's model, and when a change applies.
5. [**Workspace network access**](./agent-workspace-deployment/network-access.md): the Workspace NetworkPolicy, how Workspaces reach the site, and what to deny.
6. [**Packages, files and storage**](./agent-workspace-deployment/packages-and-storage.md): Python environments and interpreters, R versions and packages, npm, Office documents, attachment size, and the user's PVC.
7. [**Operational notes**](./agent-workspace-deployment/operations.md): runtime images, LiteLLM, security contexts, destructive actions and Agent Skill sharing.

## Platform and provider guides

- [Agent Workspace on GKE](./agent-workspace-deployment/gke.md): the gVisor node pool, NetworkPolicy enforcement (including Calico on an existing cluster), Kubernetes Agent Sandbox, the cluster-dependent chart values, the checks to run, and the alpha reference profile's production requirements.
- [The F5 NGINX Ingress Controller](./agent-workspace-deployment/f5-nginx-ingress.md): the reference ingress controller. Its settings, the ingress chart's values and what it renders for the Workspace's routes, the network policy's ingress-controller selector, cert-manager, and moving an install off community ingress-nginx.
- [Claude on AWS Bedrock](./agent-workspace-deployment/aws-bedrock-claude.md): the Bedrock API key, inference profiles and region, and the model entry for Claude's adaptive thinking.

Test records: [GKE](../investigations/v8-agent-workspace-gke-qualification.md), [F5 NGINX ingress chart](../investigations/v8-f5-nginx-ingress-chart-qualification.md), [Qwen on oMLX](../investigations/v8-qwen-omlx-qualification.md) and [Agent Sandbox on Minikube](../investigations/v8-agent-sandbox-minikube.md).
