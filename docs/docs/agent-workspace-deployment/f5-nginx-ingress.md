# The F5 NGINX Ingress Controller

How to expose Magda through the **F5 NGINX Ingress Controller** (`nginx/kubernetes-ingress`, Helm chart `nginx-stable/nginx-ingress`), the ingress controller Magda v8 targets by default. It covers the Agent Workspace's routes, and how to move an existing install off the community ingress-nginx controller.

**Why F5 NGINX:** the community ingress-nginx controller (`kubernetes/ingress-nginx`) was [retired in March 2026](https://kubernetes.io/blog/2025/11/11/ingress-nginx-retirement/). Its final release, v1.15.1 (chart 4.15.1), gets no more fixes or security patches. F5 NGINX is actively maintained (Apache 2.0).

**How it differs from ingress-nginx:**

- F5 NGINX ignores `nginx.ingress.kubernetes.io/*` annotations; it reads `nginx.org/*` ones.
- It accepts one Ingress per host unless they're mergeable.
- It buffers proxied responses by default, spilling large ones to the controller's disk; ingress-nginx doesn't.

Magda's ingress chart (`tags.ingress`) handles all three when `ingress.controller` is `f5-nginx`, the default since v8. Gateway API (`Gateway`/`HTTPRoute`) isn't supported yet.

**Verified** with controller 5.8.1 (chart 2.9.1):

- on GKE, with hand-written Ingresses equivalent to the chart's ([GKE qualification investigation](../../investigations/v8-agent-workspace-gke-qualification.md));
- on Minikube, with the chart's Ingresses, after moving a running install from ingress-nginx, and on a fresh install, including cert-manager HTTP-01 issuance and renewal through F5 ([F5 ingress chart qualification](../../investigations/v8-f5-nginx-ingress-chart-qualification.md)).

Rerun the [WebSocket and reload checks](../e2e-test-cases/agent-workspace-gke-security.md#websocket-and-reload-behavior) for your controller version.

Related guides: [Agent Workspace on GKE](./gke.md) and [Claude on AWS Bedrock](./aws-bedrock-claude.md).

## Install the controller

Values for `nginx-stable/nginx-ingress`:

```yaml
controller:
  ingressClass:
    name: nginx # the IngressClass Magda's `ingress.ingressClass` names
  # Lets the Agent Workspace upload route stream (see below).
  enableSnippets: true
  # Run at least two replicas, and let a terminating one drain.
  replicaCount: 2
  podDisruptionBudget:
    enabled: true
    minAvailable: 1
  lifecycle:
    preStop:
      exec:
        command: ["sleep", "15"] # under terminationGracePeriodSeconds (30 s)
  minReadySeconds: 10
  service:
    type: LoadBalancer
```

```bash
helm repo add nginx-stable https://helm.nginx.com/stable
helm upgrade --install nginx-ingress nginx-stable/nginx-ingress \
  --namespace nginx-ingress --create-namespace --version <chart-version> \
  -f <your-values.yaml> --wait
```

Install it as release `nginx-ingress` in namespace `nginx-ingress` unless you have a reason not to: the Workspace network policy expects that namespace (see [Let Workspaces reach the controller](#let-workspaces-reach-the-controller)).

**Snippets.** F5 has no annotation for request buffering, so the chart turns it off on the upload route with a snippet, which the controller accepts only with `controller.enableSnippets: true`. Snippets let anyone who can create or edit Ingresses add raw nginx configuration. That's acceptable where only your deployers can write Ingresses. If it isn't, leave snippets off on the controller and `ingress.f5Nginx.enableSnippets` off in Magda: uploads then still work, but nginx buffers each one to the controller's disk before forwarding it. Don't turn on Magda's value without the controller's: F5 rejects an Ingress with a snippet when snippets are off, and the upload route then falls back to `/api/v0/agent/`'s 100M limit.

**Replicas.** With one replica, a controller restart, upgrade or node drain refuses connections to the site for several seconds, and closes every open Workspace WebSocket at once. DSH reconnects, but the site is down meanwhile. Two replicas alone still dropped connections for about 11 s during a rollout: nginx stopped while kube-proxy was still sending the terminating Pod new connections. The `preStop` sleep above removed the gap (0 failed requests in two rollouts, polled every 0.3 s). Spread the replicas across nodes where you have more than one; on a single node, the PDB only delays a drain.

**TLS.** With `ingress.useDefaultCertificate: true`, Magda's Ingress has TLS for the host but no Secret. F5 then serves its **wildcard** certificate (`controller.wildcardTLS.secret: <namespace>/<name>`); without one, it refuses TLS for the host. `controller.defaultTLS` is only for requests that match no host. With cert-manager (`ingress.enableTls: true` and `useDefaultCertificate: false`), the certificate is in Magda's namespace and needs no controller setting. An HTTP-01 solver's Ingress for the same host must be a minion, or F5 rejects it (`All hosts are taken by other resources`) and the challenge never completes. Set the solver's class and annotation on the issuer:

```yaml
solvers:
  - http01:
      ingress:
        ingressClassName: nginx # your F5 class
        ingressTemplate:
          metadata:
            annotations:
              nginx.org/mergeable-ingress-type: "minion"
```

While the solver's minion exists, F5 serves `/.well-known/acme-challenge/` over plain HTTP, exempt from the master's redirect to HTTPS, so the ACME server validates over HTTP. On a first issuance, the master reports the missing Secret as a warning until the certificate is issued; that's expected.

**Upgrading the controller.** Apply its CRDs first: Helm installs the chart's CRDs but never upgrades them.

```bash
kubectl apply --server-side --force-conflicts \
  -f https://raw.githubusercontent.com/nginx/kubernetes-ingress/v<controller-version>/deploy/crds.yaml
helm upgrade nginx-ingress nginx-stable/nginx-ingress -n nginx-ingress --version <chart-version> \
  -f <your-values.yaml> --wait --atomic
```

## Magda values

```yaml
ingress:
  controller: f5-nginx # the default
  ingressClass: nginx # the F5 IngressClass; `nginx` is the default
  f5Nginx:
    enableSnippets: true # only with the controller's controller.enableSnippets
  enableTls: true
  # Either cert-manager (certIssuerName, certIssuerKind, domains) or:
  # useDefaultCertificate: true
```

Nest these under `magda-core` for the `magda` umbrella chart, or under `magda.magda-core` for `local-deployment`. The chart's other values work as before: `hostname`, `targetService`, `proxyBodySize`, `clientBodyBufferSize`, `proxyReadTimeout`, `proxySendTimeout`, `ipName`. `ingressClass` becomes each Ingress's `spec.ingressClassName` (F5 treats the `kubernetes.io/ingress.class` annotation as deprecated). It must match the controller's `controller.ingressClass.name`: F5 ignores Ingresses of other classes, and ones without a class, so it defaults to `nginx`, the class F5's chart creates. With `ingressClass: gce`, the chart renders its single GCE Ingress whatever `controller` is.

## What the chart renders

A mergeable **master** Ingress, `ingress`, holds the host and TLS but no paths. Each **minion** adds paths with its own `nginx.org/*` annotations:

| Ingress                | Path                                                         | Rendered when                     | Settings                                                                                                                           | Why                                                                                                                                                                                                                      |
| ---------------------- | ------------------------------------------------------------ | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ingress-main`         | `/` (everything else)                                        | always                            | the body sizes, **no response buffering**; `proxyReadTimeout`/`proxySendTimeout` only when set                                     | as with ingress-nginx, whose default is no response buffering: downloads stream instead of filling the controller's disk                                                                                                 |
| `ingress-agent`        | `/api/v0/agent/`                                             | the Agent Workspace is enabled    | WebSocket upgrades (`nginx.org/websocket-services`), 3600 s read/send timeouts, **no response buffering**, the body sizes          | DSH Web's WebSocket (`/api/v0/agent/runtime/api/remote.mux`) and event streams stay open for long periods, often idle                                                                                                    |
| `ingress-llm`          | `/api/v0/llm/`                                               | LLM Services or the Workspace are | 3600 s read/send timeouts, **no response buffering**, the body sizes                                                               | Workspaces call LLM Services through the external URL (`MAGDA_LLM_BASE_URL`), so model streams pass through the controller. A buffered stream arrives late, and a quiet reasoning phase can outlast a short read timeout |
| `ingress-agent-upload` | `/api/v0/agent/runtime/api/session/uploadFileBinary` (exact) | the Agent Workspace is enabled    | body up to `global.agentWorkspace.maxUploadBytes` (default 1 GiB), 3600 s timeouts, **no request buffering** with snippets enabled | attachments stream through the Gateway to the Workspace; buffered, nginx writes each upload to its own disk first                                                                                                        |

The body sizes are `proxyBodySize` and `clientBodyBufferSize` (request bodies up to it stay in memory). The 3600 s timeouts are `proxyReadTimeout` and `proxySendTimeout` when you set them. F5 adds the `Upgrade`/`Connection` headers only for the Services named in `nginx.org/websocket-services`. The exact upload location takes precedence over the `/api/v0/agent/` prefix in nginx. The Gateway gives the upload route an hour itself, when the Agent Workspace is enabled (`gateway.requestTimeoutPerPath`).

**Your own routes for the same host:** add them as minions (`nginx.org/mergeable-ingress-type: "minion"`, no TLS). F5 rejects a second, non-mergeable Ingress for the host. A master can have only one host, so put other hosts (e.g. a storage host) in their own Ingresses.

## Let Workspaces reach the controller

Workspaces call the external URL, which kube-proxy sends straight to the controller's Pods inside the cluster. The Workspace network policy allows those Pods only by namespace and labels. `agent-services.ingressController` defaults to the F5 chart's: namespace `nginx-ingress`, label `app.kubernetes.io/name: nginx-ingress` (whatever the release is called). For another namespace:

```yaml
agent-services:
  ingressController:
    namespace: <controller-namespace>
```

Check your Pods' labels with `kubectl -n <ns> get pods --show-labels`. If they don't match, every Workspace request to Magda times out.

## Check it

Each Ingress should have an `AddedOrUpdated` event; a rejected annotation or snippet shows up there:

```bash
kubectl -n <magda-namespace> get events --field-selector involvedObject.kind=Ingress
```

On a fresh install, a minion created before the master can also show `NoIngressMasterFound` once; it's followed by `AddedOrUpdated` when the master arrives.

Dump the generated configuration and look for the Workspace locations:

```bash
POD=$(kubectl -n nginx-ingress get pods -o name | head -1)
kubectl -n nginx-ingress exec "$POD" -- nginx -T 2>/dev/null | \
  grep -E 'location |proxy_buffering|proxy_request_buffering|proxy_read_timeout|client_max_body_size|Upgrade'
```

- **`/api/v0/agent/`:** should show `proxy_set_header Upgrade`, `proxy_read_timeout 3600s` and `proxy_buffering off`.
- **`/api/v0/llm/`:** `proxy_buffering off`.
- **The exact upload location:** `client_max_body_size 1073741824` and, with snippets, `proxy_request_buffering off`.

Then, in a Workspace:

- run a turn and watch it stream;
- leave the page idle for several minutes and send another;
- reload the controller's configuration (any Ingress change does this) while the page is open, and confirm the socket stays open, or DSH reconnects.

## Move an existing install from ingress-nginx

An install upgraded to v8 renders F5 Ingresses unless you set `ingress.controller: ingress-nginx`. To keep serving through ingress-nginx until you move, set that before upgrading: its rendering is unchanged from v7, and with `ingress-nginx` also set `agent-services.ingressController` back to it:

```yaml
ingress:
  controller: ingress-nginx
agent-services:
  ingressController:
    namespace: ingress-nginx
    podLabels:
      app.kubernetes.io/component: controller
```

Then move:

1. **Install F5 alongside**, [as above](#install-the-controller), with its own IngressClass (e.g. `nginx-f5`: ingress-nginx usually owns `nginx`) and its own load balancer. Check the class's controller is `nginx.org/ingress-controller`:

   ```bash
   kubectl get ingressclass -o custom-columns=NAME:.metadata.name,CONTROLLER:.spec.controller
   ```

   With `useDefaultCertificate`, give F5 the same certificate as its wildcard certificate.

2. **Save copies of the ingress-nginx Ingresses.** The next step replaces the chart's ingress-nginx Ingresses, so ingress-nginx would answer 404 until DNS moves. To keep it serving, save copies under other names, without Helm's ownership (needs `jq`). Don't apply them yet: ingress-nginx's admission webhook rejects a second Ingress for the same host and path.

   ```bash
   kubectl -n <magda-namespace> get ingress ingress ingress-agent-upload --ignore-not-found -o json | \
     jq '.items |= map({apiVersion, kind, spec,
       metadata: {name: ("legacy-" + .metadata.name), namespace: .metadata.namespace,
         annotations: (.metadata.annotations | with_entries(select(.key | startswith("meta.helm.sh/") | not)))}})' \
     >legacy-ingresses.json
   ```

3. **Switch the chart:** upgrade Magda with `ingress.controller: f5-nginx`, `ingress.ingressClass: <the F5 class>` and the [values above](#magda-values), and remove the ingress-nginx `agent-services.ingressController` override. `ingress` becomes the F5 master. If Workspaces reach the site through `agent-services.runtime.hostAliases` (or `externalPrivateCidrs`), point them at the F5 Service's IP. Apply the copies as soon as the upgrade has updated the Ingresses, e.g. from a second terminal started just before it:

   ```bash
   until kubectl apply -f legacy-ingresses.json; do sleep 0.5; done
   ```

   In the qualification run, ingress-nginx answered 404 for about 3.5 s before it served the copies. [Check the configuration](#check-it) through F5's address.

4. **Move DNS or the load balancer** to F5's address, and check [a Workspace](#check-it).
5. **Remove the copies and ingress-nginx** once nothing reaches them: `kubectl -n <magda-namespace> delete ingress legacy-ingress legacy-ingress-agent-upload`, then uninstall ingress-nginx with Helm (or `minikube addons disable ingress`). That also removes its validating admission webhook. Don't just scale the controller to 0: its webhook fails closed, so every Ingress change in the cluster is then rejected (`failed calling webhook "validate.nginx.ingress.kubernetes.io"`).

**Workspaces during the cut-over.** The Workspace network policy follows `agent-services.ingressController` as soon as step 3 is deployed, including for running Workspaces: from then on they reach Magda only through F5, so their requests time out until DNS points at F5. Move DNS soon after step 3, while few Workspaces are busy. A running Workspace keeps the `hostAliases` it started with: suspend and resume it (or let it idle-suspend) to pick up the new address.

Rolling back is the reverse: upgrade Magda with `controller: ingress-nginx`, its class and its `ingressController` values, and move DNS back.
