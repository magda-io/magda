# Install

Prerequisites, images, the differences for a production deployment, and a smoke test after installing. For a local cluster, see [Minikube](./minikube.md). Part of the [Agent Workspace deployment guide](../agent-workspace-deployment.md).

## Prerequisites

1. A Kubernetes cluster with an ingress controller and a working Magda release.
   Magda's ingress chart targets the F5 NGINX Ingress Controller by default
   (`ingress.controller: f5-nginx`); see the
   [F5 NGINX guide](./f5-nginx-ingress.md) for the
   controller settings the Workspace needs, and for moving an install off the
   retired community ingress-nginx controller.
2. Kubernetes Agent Sandbox v1.0.4 installed cluster-wide:

   ```sh
   kubectl apply --server-side -f \
     https://github.com/kubernetes-sigs/agent-sandbox/releases/download/v1.0.4/sandbox-with-extensions.yaml
   kubectl -n agent-sandbox-system rollout status deploy --timeout=300s
   ```

   KAS remains a cluster prerequisite, not a Magda Helm dependency. An
   `agent-services` pre-install/pre-upgrade hook checks the expected v1beta1 APIs
   and the selected gVisor/Kata RuntimeClass. The hook runs only during a real
   installation, so offline `helm lint` and `helm template` continue to work.

3. A Magda authentication plugin or another way to establish a user session,
   and a role assignment granting `agentWorkspace/access` to Workspace users
   (administrators already have it). Ordinary users also need an enabled,
   covering LLM profile and invoke grant; follow [Set up access deliberately](./llm-services.md#set-up-access-deliberately).
   `magda-auth-internal` is not a dependency of `magda-core`.
4. Matching images for Agent Manager, Agent Runtime, LLM Services, Authorization
   API and OPA, Gateway, Web Server, and both the Authorization DB and LLM Services
   DB migrators published to a registry accessible by the cluster.
5. A provider API key stored outside Helm values:

   ```sh
   kubectl -n <magda-namespace> create secret generic litellm-provider \
     --from-literal=api-key="$OPENAI_API_KEY" \
     --dry-run=client -o yaml | kubectl apply -f -
   ```

## Build local images

From the repository root, the following commands build the new services. Use
organisation-specific image names/tags for a shared registry:

```sh
(
  cd magda-agent-manager
  yarn build
  ../node_modules/.bin/create-docker-context-for-node-component \
    --build --tag localhost:5000/magda-agent-manager:latest --local
)
(
  cd magda-llm-services
  yarn build
  ../node_modules/.bin/create-docker-context-for-node-component \
    --build --tag localhost:5000/magda-llm-services:latest --local
)
(
  # prepare-docker builds the bundled mgd CLI and runs the runtime tests.
  cd magda-agent-runtime
  yarn prepare-docker
  ../node_modules/.bin/create-docker-context-for-node-component \
    --build --tag localhost:5000/magda-agent-runtime:latest --local
)
```

These commands build into the local Docker daemon without pushing. The
packages' `docker-build-local` scripts also `--push`, which fails unless a
registry is listening on `localhost:5000`.

Build the changed existing components using the repository's standard component
builder, including `magda-authorization-api`, `magda-opa`, `magda-gateway`,
`magda-storage-api`, `magda-web-server`, `magda-migrator-authorization-db`,
`magda-migrator-llm-services-db` (the LLM Services database, #3838) and
`magda-migrator-registry-aspects` (its post-install/upgrade Job registers
the Agent Skill aspect definitions). The Minikube profile expects each as
`localhost:5000/<component>:latest`.

## Production deployment

Use the same values through the normal Magda umbrella or deployment repository,
with these differences:

- publish versioned images and configure the standard global image registry and
  pull secrets;
- use a real external hostname and trusted TLS certificate;
- decide how Workspaces reach the site and what they must not reach (see
  [Workspace network access](./network-access.md));
- provision `litellm-provider` through the platform secret manager;
- select a qualified gVisor or Kata RuntimeClass and size the one selected warm
  pool and its PVCs (`runc` is trusted local-development only);
- set permanent-delete and idle-suspension inactivity values for the
  organisation's policy;
- include the Authorization DB migration before starting the updated
  Authorization API; and
- retain `global.agentWorkspace.enabled=false` until all dependencies, secrets,
  and security qualification checks are ready.

## Basic smoke verification

After deployment, set `MAGDA_NAMESPACE` to the Helm release namespace and
`SANDBOX_NAMESPACE` to the rendered Sandbox namespace. The named Minikube overlay
uses `magda` / `magda-agent`; without an explicit
`global.agentWorkspace.sandboxNamespace`, the default is
`<release-namespace>-agents` (with collision-safe truncation for long names).

```sh
kubectl -n "${MAGDA_NAMESPACE:?}" rollout status deploy/agent-manager
kubectl -n "${MAGDA_NAMESPACE:?}" rollout status deploy/llm-services
kubectl -n "${MAGDA_NAMESPACE:?}" rollout status deploy/litellm
kubectl -n "${SANDBOX_NAMESPACE:?}" get sandboxclaims,sandboxes,pods
```

For the ordinary-user check, complete [Set up access deliberately](./llm-services.md#set-up-access-deliberately):
assign **Agent Workspace Users** plus an enabled Public/audience profile covering
the model, or another eligible invoke grant. The Workspace role alone is not
sufficient. Log in as that user, open **Settings → Agent Workspace**, start the
workspace, and wait for `READY`. Verify the managed DSH UI, a real model/tool
response through `/api/v0/llm/v1/responses`, `mgd auth status`, a Registry read,
and destructive cleanup of the claim and managed key. An administrator can run a
separate connectivity smoke, but its profile/quota bypass does not prove the
ordinary user's model access works.

This smoke test is not a GKE security qualification. The full lifecycle test and
mandatory GKE qualification gate—including gVisor, positive/negative networking,
KSA/IAM/metadata, NLB shape, WSS reload/reconnect, CSI lifecycle/reclaim and
cleanup evidence—is in `docs/docs/e2e-test-cases/agent-workspace.md`.
