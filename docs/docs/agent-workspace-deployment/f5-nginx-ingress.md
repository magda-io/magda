# Agent Workspace with the F5 NGINX Ingress Controller

How to expose Magda with the Agent Workspace through the **F5 NGINX Ingress Controller** (`nginx/kubernetes-ingress`, Helm chart `nginx-stable/nginx-ingress`), instead of the community ingress-nginx controller that magda's own ingress chart targets.

**Why it's different:**

- F5 NGINX ignores `nginx.ingress.kubernetes.io/*` annotations.
- It accepts only one Ingress per host unless they're mergeable.
- It buffers proxied responses by default.

So magda's ingress chart (`tags.ingress`) doesn't configure it correctly. Disable that chart and define the Ingresses yourself, as below.

**Verified:** a downstream portal's dev cluster ran this with controller 5.8.1 (chart 2.9.1) on GKE ([GKE qualification investigation](../../investigations/v8-agent-workspace-gke-qualification.md)):

- Workspace turns streamed, and the generated nginx config was checked.
- DSH's WebSocket stayed open idle for about 13 minutes.
- A controller configuration reload didn't close the socket: F5 kept it on the old worker.
- After a Gateway and Agent Manager restart, DSH reconnected by itself.

Rerun the [WebSocket and reload checks](../e2e-test-cases/agent-workspace-gke-security.md#websocket-and-reload-behavior) for your controller version.

Related guides: [Agent Workspace on GKE](./gke.md) and [Claude on AWS Bedrock](./aws-bedrock-claude.md).

## What the Workspace needs from the ingress

| Path                                                         | Needs                                                                                                      | Why                                                                                                                                                                                                                      |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/` (everything else)                                        | your usual limits                                                                                          | unchanged                                                                                                                                                                                                                |
| `/api/v0/agent/`                                             | WebSocket upgrades, long read/send timeouts (3600 s), **no response buffering**                            | DSH Web's WebSocket (`/api/v0/agent/runtime/api/remote.mux`) and event streams stay open for long periods, often idle                                                                                                    |
| `/api/v0/llm/`                                               | long timeouts, **no response buffering**                                                                   | Workspaces call LLM Services through the external URL (`MAGDA_LLM_BASE_URL`), so model streams pass through the controller. A buffered stream arrives late, and a quiet reasoning phase can outlast a short read timeout |
| `/api/v0/agent/runtime/api/session/uploadFileBinary` (exact) | body up to `global.agentWorkspace.maxUploadBytes` (default 1 GiB), **no request buffering**, long timeouts | attachments stream through the Gateway to the Workspace; buffered, nginx writes each upload to its own disk first                                                                                                        |

The Gateway gives the upload route an hour itself, when the Agent Workspace is enabled (`gateway.requestTimeoutPerPath`).

## Controller settings

Request buffering can only be turned off with a snippet in F5, so enable snippets on the controller:

```yaml
# values for nginx-stable/nginx-ingress
controller:
  enableSnippets: true
```

Snippets let anyone who can create or edit Ingresses add raw nginx configuration. That's acceptable where only your deployers can write Ingresses. If it isn't, leave snippets off and drop the snippet from the upload route below: uploads then still work, but nginx buffers each one to the controller's disk before forwarding it.

**Run at least two controller replicas, and let a terminating one drain.** With one replica, a controller restart, upgrade or node drain refuses connections to the site for several seconds, and closes every open Workspace WebSocket at once. DSH reconnects, but the site is down meanwhile. Two replicas alone still dropped connections for about 11 s during a rollout: nginx stopped while kube-proxy was still sending the terminating Pod new connections. This removed the gap (0 failed requests in two rollouts, polled every 0.3 s):

```yaml
controller:
  replicaCount: 2
  podDisruptionBudget:
    enabled: true
    minAvailable: 1
  lifecycle:
    preStop:
      exec:
        command: ["sleep", "15"] # under terminationGracePeriodSeconds (30 s)
  minReadySeconds: 10
```

Spread the replicas across nodes where you have more than one; on a single node, the PDB only delays a drain.

**When upgrading the controller, apply its CRDs first.** Helm installs the chart's CRDs but never upgrades them:

```bash
kubectl apply --server-side --force-conflicts \
  -f https://raw.githubusercontent.com/nginx/kubernetes-ingress/v<controller-version>/deploy/crds.yaml
helm upgrade nginx-ingress nginx-stable/nginx-ingress -n nginx-ingress --version <chart-version> \
  -f <your-values.yaml> --wait --atomic
```

## Ingresses

A mergeable **master** holds the host and TLS but no paths, and each **minion** adds paths with its own annotations. A master can have only one host, so put other hosts (e.g. a storage host) in their own Ingresses.

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: magda
  annotations:
    kubernetes.io/ingress.class: nginx # your F5 IngressClass
    nginx.org/mergeable-ingress-type: "master"
spec:
  tls:
    - hosts: [magda.example.com]
      secretName: magda-tls
  rules:
    - host: magda.example.com
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: magda-main
  annotations:
    kubernetes.io/ingress.class: nginx
    nginx.org/mergeable-ingress-type: "minion"
    nginx.org/client-max-body-size: "100M"
    nginx.org/proxy-read-timeout: "120s"
spec:
  rules:
    - host: magda.example.com
      http:
        paths:
          - path: /
            pathType: Prefix
            backend: { service: { name: gateway, port: { number: 80 } } }
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: magda-agent
  annotations:
    kubernetes.io/ingress.class: nginx
    nginx.org/mergeable-ingress-type: "minion"
    nginx.org/websocket-services: "gateway"
    nginx.org/proxy-read-timeout: "3600s"
    nginx.org/proxy-send-timeout: "3600s"
    nginx.org/proxy-buffering: "false"
spec:
  rules:
    - host: magda.example.com
      http:
        paths:
          - path: /api/v0/agent/
            pathType: Prefix
            backend: { service: { name: gateway, port: { number: 80 } } }
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: magda-llm
  annotations:
    kubernetes.io/ingress.class: nginx
    nginx.org/mergeable-ingress-type: "minion"
    nginx.org/proxy-read-timeout: "3600s"
    nginx.org/proxy-send-timeout: "3600s"
    nginx.org/proxy-buffering: "false"
spec:
  rules:
    - host: magda.example.com
      http:
        paths:
          - path: /api/v0/llm/
            pathType: Prefix
            backend: { service: { name: gateway, port: { number: 80 } } }
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: magda-agent-upload
  annotations:
    kubernetes.io/ingress.class: nginx
    nginx.org/mergeable-ingress-type: "minion"
    nginx.org/client-max-body-size: "1024m" # global.agentWorkspace.maxUploadBytes, rounded up
    nginx.org/proxy-read-timeout: "3600s"
    nginx.org/proxy-send-timeout: "3600s"
    nginx.org/proxy-buffering: "false"
    nginx.org/location-snippets: |
      proxy_request_buffering off;
spec:
  rules:
    - host: magda.example.com
      http:
        paths:
          - path: /api/v0/agent/runtime/api/session/uploadFileBinary
            pathType: Exact
            backend: { service: { name: gateway, port: { number: 80 } } }
```

`nginx.org/websocket-services` names the backend Service whose locations get the `Upgrade`/`Connection` headers; F5 doesn't add them otherwise. The exact upload location takes precedence over the `/api/v0/agent/` prefix in nginx.

To render these only when the Workspace is enabled, wrap them in `{{- if dig "agentWorkspace" "enabled" false .Values.global }}` in your chart. Keep a single, non-mergeable Ingress otherwise.

## Let Workspaces reach the controller

Workspaces call the external URL, which kube-proxy sends straight to the controller's Pods inside the cluster. The Workspace network policy allows those Pods only by namespace and labels, which default to community ingress-nginx. For the F5 chart's defaults, release `nginx-ingress` in namespace `nginx-ingress`:

```yaml
agent-services:
  ingressController:
    namespace: nginx-ingress
    podLabels:
      app.kubernetes.io/component: null # the default label; F5's Pods don't have it
      app.kubernetes.io/name: nginx-ingress
      app.kubernetes.io/instance: nginx-ingress
```

Check your Pods' labels with `kubectl -n <ns> get pods --show-labels`. If they don't match, every Workspace request to Magda times out.

## Check it

Dump the generated configuration and look for the Workspace locations:

```bash
POD=$(kubectl -n nginx-ingress get pods -o name | head -1)
kubectl -n nginx-ingress exec "$POD" -- nginx -T 2>/dev/null | \
  grep -E 'location |proxy_buffering|proxy_request_buffering|proxy_read_timeout|client_max_body_size|Upgrade'
```

- **`/api/v0/agent/`:** should show `proxy_set_header Upgrade`, `proxy_read_timeout 3600s` and `proxy_buffering off`.
- **`/api/v0/llm/`:** `proxy_buffering off`.
- **The exact upload location:** `client_max_body_size 1024m` and `proxy_request_buffering off`.

Each Ingress should also have an `AddedOrUpdated` event (`kubectl get events --field-selector involvedObject.kind=Ingress`); a rejected annotation shows up there.

Then, in a Workspace:

- run a turn and watch it stream;
- leave the page idle for several minutes and send another;
- reload the controller's configuration (any Ingress change does this) while the page is open, and confirm DSH reconnects.
