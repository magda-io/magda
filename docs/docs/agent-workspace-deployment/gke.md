# Agent Workspace on GKE

How to prepare a Google Kubernetes Engine (GKE) Standard cluster for the [Agent Workspace](../agent-workspace-deployment.md), and how to check the result. It covers the GKE Sandbox (gVisor) node pool, NetworkPolicy enforcement (including on an existing cluster), Kubernetes Agent Sandbox, the chart values that depend on the cluster, and the checks to run before letting users in.

It's based on running magda 8.0.0-alpha.x on a GKE Standard dev cluster with Calico and the F5 NGINX Ingress Controller. Those runs, with their results and what wasn't tested, are in the [GKE qualification investigation](../../investigations/v8-agent-workspace-gke-qualification.md). This isn't a production qualification. Read the [GKE alpha reference profile](../agent-workspace-deployment.md#gke-alpha-reference-profile) and the [GKE security case](../e2e-test-cases/agent-workspace-gke-security.md) for what production needs.

Related guides: [F5 NGINX Ingress Controller](./f5-nginx-ingress.md) and [Claude on AWS Bedrock](./aws-bedrock-claude.md).

```bash
export PROJECT=<gcp-project>
export CLUSTER=<cluster>
export LOCATION=<zone-or-region>
export CTX=gke_${PROJECT}_${LOCATION}_${CLUSTER}
```

## 1. Check the cluster

```bash
gcloud container clusters describe "$CLUSTER" --project "$PROJECT" --location "$LOCATION" \
  --format='yaml(currentMasterVersion,networkConfig.datapathProvider,networkPolicy,addonsConfig.networkPolicyConfig,workloadIdentityConfig,servicesIpv4Cidr,clusterIpv4Cidr,endpoint,privateClusterConfig)'
gcloud container node-pools list --cluster "$CLUSTER" --project "$PROJECT" --location "$LOCATION"
kubectl --context "$CTX" get runtimeclass gvisor
kubectl --context "$CTX" get ingressclass -o custom-columns=NAME:.metadata.name,CONTROLLER:.spec.controller
```

Note:

- **NetworkPolicy enforcement**:
  - `networkConfig.datapathProvider: ADVANCED_DATAPATH` is Dataplane V2.
  - `networkPolicy.enabled: true` with `provider: CALICO` is Calico.
  - Anything else means NetworkPolicy objects are accepted but **not enforced**: see [step 2](#2-enforce-networkpolicy).
- **The public control-plane endpoint** (`endpoint`). Workspaces must be denied it: see [step 5](#5-chart-values-that-depend-on-the-cluster).
- **The Pod and Service ranges.** GKE may allocate the Service range from public-looking space (e.g. `34.118.224.0/20`). Don't deny it, as [step 5](#5-chart-values-that-depend-on-the-cluster) explains.
- **The ingress controller.** The controller column shows which one owns each IngressClass. A class named `nginx` may belong to F5 NGINX (`nginx.org/ingress-controller`) or to the retired community ingress-nginx (`k8s.io/ingress-nginx`). Magda's ingress chart and the Workspace network policy target F5 by default: see the [F5 guide](./f5-nginx-ingress.md) to install it, or to move off ingress-nginx.
- **Private nodes.** Workspaces, the agent runtime image pulls and LiteLLM need outbound internet, normally through Cloud NAT.

## 2. Enforce NetworkPolicy

The Workspace's isolation relies on NetworkPolicy, so **don't enable Agent Workspace on a cluster that doesn't enforce it.**

- **New cluster:** create it with Dataplane V2 (`--enable-dataplane-v2`). It can only be chosen at creation.
- **Existing cluster without Dataplane V2:** enable Calico. This takes three steps, and the last one recreates every node:

  ```bash
  # 1. The add-on (control plane only; ~10 minutes).
  gcloud container clusters update "$CLUSTER" --project "$PROJECT" --location "$LOCATION" \
    --update-addons=NetworkPolicy=ENABLED
  # 2. Enforcement.
  gcloud container clusters update "$CLUSTER" --project "$PROJECT" --location "$LOCATION" \
    --enable-network-policy
  # 3. Recreate the nodes. calico-node only runs on nodes labelled
  #    projectcalico.org/ds-ready=true, which new nodes get; GKE may not
  #    recreate existing ones by itself. A same-version upgrade does it
  #    (surge: a new node comes up before the old one drains). Repeat per pool.
  gcloud container clusters upgrade "$CLUSTER" --project "$PROJECT" --location "$LOCATION" \
    --node-pool default-pool \
    --cluster-version "$(gcloud container clusters describe "$CLUSTER" --project "$PROJECT" \
      --location "$LOCATION" --format='value(currentMasterVersion)')"

  kubectl --context "$CTX" -n kube-system get ds calico-node   # DESIRED = READY = node count
  ```

  - **Downtime:** step 3 moves every Pod. On a single-node pool, expect a few minutes of downtime.
  - **Existing policies:** NetworkPolicies already in the cluster start being enforced. List them first (`kubectl get networkpolicy -A`) and check that each one allows what its workload needs.

## 3. Add a GKE Sandbox (gVisor) node pool

Workspaces run under gVisor on their own node pool. GKE enables gVisor per pool and taints those nodes (`sandbox.gke.io/runtime=gvisor:NoSchedule`) so only gVisor Pods run there. Keep at least one ordinary pool for system and Magda workloads. The GKE-managed `gvisor` RuntimeClass carries the node selector and toleration, so the chart needs no node selection of its own.

```bash
gcloud container node-pools create agent-sandbox --project "$PROJECT" \
  --cluster "$CLUSTER" --location "$LOCATION" \
  --machine-type e2-standard-4 --image-type COS_CONTAINERD --sandbox type=gvisor \
  --shielded-secure-boot --shielded-integrity-monitoring \
  --disk-type pd-balanced --disk-size 80 \
  --num-nodes 1 --enable-autoscaling --min-nodes 0 --max-nodes 2
```

- **Org policies apply to this pool.** For example, `constraints/compute.requireShieldedVm` rejects the nodes unless you pass `--shielded-secure-boot`. A rejected pool still gets created, so delete it and create it again with the right flags.
- **Sizing:**
  - **Per Workspace:** it reserves `100m` CPU and `384Mi` memory, and may use up to 1 CPU and `2560Mi`. One Office render peaks at about 1.2 GiB.
  - **Per node:** an `e2-standard-4` (16 GB) holds a warm Workspace plus a few active ones.
  - **Storage:** each Workspace's 10 GiB PVC is a separate persistent disk, not node disk.
- **Spot (`--spot`):** acceptable for dev and test only. A preemption kills the running Workspaces: their PVCs survive and they resume on a replacement node, but open sessions drop. Don't use Spot for production Sandbox nodes.
- **Warm pool:** each warm Workspace holds a Pod and a PVC while it waits. A warm pool of 1 is enough for a small deployment.

### Pinning Workspaces to one gVisor pool

With one gVisor pool, the GKE-managed RuntimeClass is enough: Workspace Pods can only run there, and its taint keeps everything else off. With several gVisor pools (e.g. Spot for dev and non-Spot for everyone else), the `gvisor` RuntimeClass lets a Workspace land on any of them. The chart has no node selector for Workspace Pods, so pin them with your own RuntimeClass. It uses GKE's `gvisor` handler, and adds the pool to the node selector it merges into every Pod that uses it:

```yaml
apiVersion: node.k8s.io/v1
kind: RuntimeClass
metadata:
  name: gvisor-agent-sandbox
handler: gvisor
scheduling:
  nodeSelector:
    sandbox.gke.io/runtime: gvisor
    cloud.google.com/gke-nodepool: agent-sandbox # the pool to pin to
  tolerations:
    - key: sandbox.gke.io/runtime
      operator: Equal
      value: gvisor
      effect: NoSchedule
```

```yaml
agent-services:
  runtimeClasses:
    gvisor: gvisor-agent-sandbox
```

- **Create the RuntimeClass before you install or upgrade:** the chart's preflight Job checks that it exists.
- **Rollout:** changing the RuntimeClass changes the SandboxTemplate, so warm Workspaces are recreated straight away. Claimed Workspaces move when they're reset.
- **Checking it:**

  - a Workspace Pod should show both selectors in `spec.nodeSelector` and run on the pool;
  - `dmesg` in it should start with `Starting gVisor...`;
  - an ordinary Pod with only the pool's node selector should stay `Pending` (untolerated `sandbox.gke.io/runtime` taint).

  This was checked on a GKE dev cluster with a test Pod.

## 4. Install Kubernetes Agent Sandbox

```bash
kubectl --context "$CTX" apply --server-side \
  -f https://github.com/kubernetes-sigs/agent-sandbox/releases/download/v1.0.4/sandbox-with-extensions.yaml
kubectl --context "$CTX" -n agent-sandbox-system rollout status deploy/agent-sandbox-controller
kubectl --context "$CTX" api-resources --api-group=agents.x-k8s.io
kubectl --context "$CTX" api-resources --api-group=extensions.agents.x-k8s.io
```

The controller runs on an ordinary node. The chart's preflight Job checks for these APIs and the RuntimeClass before an install or upgrade.

## 5. Chart values that depend on the cluster

At the `magda-core` level (nest under `magda.magda-core` in the `magda` chart):

```yaml
agent-services:
  warmPool:
    type: gvisor
    size: 1
  runtime:
    # The cluster's public control-plane endpoint (from step 1), as a /32.
    deniedCidrs:
      - <control-plane-endpoint>/32
  # Only if the controller isn't F5 NGINX in namespace nginx-ingress (see below).
  ingressController:
    namespace: <controller-namespace>
    podLabels:
      app.kubernetes.io/name: null
      <label>: <value>
```

- **`runtime.deniedCidrs`.** The Workspace policy already denies private ranges (including the Pod range, the private control-plane endpoint and `169.254.0.0/16`). Add public addresses Workspaces must not reach, at least the public control-plane endpoint.
  - **Don't add the Service ClusterIP range,** even when it looks public. Calico matched egress on a Service's ClusterIP as well as on the Pod IP that kube-proxy translates it to. With the Service range denied, DNS failed, because Workspaces resolve names through kube-dns' ClusterIP.
  - **Other Services stay closed anyway:** their Pod IPs are private, and the qualification matrix checks this.
- **`ingressController`.** A Workspace reaches Magda through `global.externalUrl`, which resolves to the ingress controller's LoadBalancer IP.
  - **Why it needs a rule:** inside the cluster, kube-proxy sends that traffic straight to the controller's Pods. Their IPs are private, so the policy allows them only by this namespace and these Pod labels.
  - **Default:** the F5 NGINX chart's (`nginx-ingress`, `app.kubernetes.io/name: nginx-ingress`).
  - **Another controller:** set its namespace and its Pods' labels (`kubectl -n <ns> get pods --show-labels`), and set an unwanted default label to `null`, since Helm merges maps.
  - **If it's wrong:** every request a Workspace makes to Magda times out, and the Workspace page reports that skills couldn't be checked.
- **`runtime.storage.storageClassName`.** The default class `standard-rwo` (PD CSI, `WaitForFirstConsumer`, reclaim `Delete`) works. Zonal disks pin a Workspace to its zone.

The ingress chart's values are in the [F5 guide](./f5-nginx-ingress.md#magda-values). The rest is in the main guide: [Helm configuration](../agent-workspace-deployment.md#helm-configuration-and-chart-hierarchy), the LLM backend (see [Claude on AWS Bedrock](./aws-bedrock-claude.md) for that provider) and [LLM access](../agent-workspace-deployment.md#llm-access-profiles-and-usage).

## 6. Check it

After deploying, run the [functional NetworkPolicy matrix](../e2e-test-cases/agent-workspace-gke-security.md#functional-networkpolicy-matrix) against a claimed Workspace. Then repeat it after the Workspace suspends and resumes, and after deleting its Pod.

- **Allowed:** DNS, the external Magda URL and public HTTPS.
- **Required to time out:**
  - the Agent Manager, Registry, Authorization API and PostgreSQL;
  - the public and private control-plane endpoints;
  - `169.254.169.254`;
  - other Workspaces.

Some practical points from running it:

- **Probe Pods:** `nicolaka/netshoot`'s `timeout` exits `143`, not `124`, when it kills `nc`. Treat either as a timeout, and check with a reachable target, which exits `0`.
- **Sandbox Service:** it is headless, so probe a Workspace's Pod IP.
- **When egress is broken:** a Workspace started then shows "Choose a workspace to start" in DSH, and "Published skills couldn't be checked". After fixing egress, use **Retry / Re-check skill sync** on the Workspace page.

Then check the Workspace's identity ([KSA, Workload Identity and IAM](../e2e-test-cases/agent-workspace-gke-security.md#ksa-workload-identity-and-iam)):

- the Pod has `automountServiceAccountToken: false`;
- its KSA has no annotations or RBAC bindings;
- `kubectl auth can-i --as=system:serviceaccount:<sandbox-ns>:<ksa>` denies;
- no IAM policy grants `roles/iam.workloadIdentityUser` to the Sandbox namespace or a pool-wide principal.

Finally, follow [access setup](../agent-workspace-deployment.md#llm-access-profiles-and-usage) and check access with an ordinary (non-admin) user, in three stages:

1. with no grant, there's no Agent Workspace in Settings;
2. with **Agent Workspace Users** only, the Workspace opens and shows "No LLM model access";
3. with an enabled access profile that covers the user, a turn works and the user's usage shows measured tokens.
