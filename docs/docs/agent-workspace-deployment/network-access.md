# Workspace network access

What a Workspace's NetworkPolicy allows, how Workspaces reach the site, and what to deny. Part of the [Agent Workspace deployment guide](../agent-workspace-deployment.md).

Each Workspace's NetworkPolicy (one per SandboxTemplate, rendered from
`agent-services/templates/runtime.yaml`) allows only this traffic:

| Direction | Allowed                                                                                                                                                 | Set by                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| In        | Agent Manager Pods of the release, TCP 3080                                                                                                             | fixed                                                      |
| Out       | kube-dns, UDP and TCP 53                                                                                                                                | fixed                                                      |
| Out       | the ingress controller's Pods, TCP 80 and 443                                                                                                           | `agent-services.ingressController`                         |
| Out       | each `runtime.externalPrivateCidrs` entry, on every `runtime.externalPrivatePorts` port (default 80 and 443)                                            | `runtime.externalPrivateCidrs`, `runtime.externalPrivatePorts` |
| Out       | any other address, except 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16 and `runtime.deniedCidrs` | `runtime.deniedCidrs`                                      |

**How Workspaces reach the site.** A Workspace calls the site's external URL
(`global.externalUrl`) for the MAGDA API (`mgd`) and for the model (LLM
Services). Either:

- leave it to cluster DNS, when the external name leads to a load balancer whose
  traffic kube-proxy sends to the ingress controller's Pods; or
- keep it inside the cluster: map the site's hostname to the ingress controller
  Service's ClusterIP with `runtime.hostAliases`, and allow that address in
  `runtime.externalPrivateCidrs` (`<ClusterIP>/32`) with
  `runtime.externalPrivatePorts: [443]`. Do this when a proxy or CDN sits in
  front of the site: these requests then don't meet its idle timeouts or its
  bot and access rules, and prompts don't leave the cluster. If the controller's
  certificate isn't publicly trusted, put its CA in `runtime.trustedCaSecret`.
  A running Workspace keeps the `hostAliases` it started with until it is
  suspended and resumed.

The ports in `runtime.externalPrivatePorts` apply to every
`runtime.externalPrivateCidrs` entry, including a private package mirror.

**What to deny.** The last rule treats every address outside the private ranges
as the internet. Add to `runtime.deniedCidrs`:

- a public control-plane endpoint, as an exact `/32`;
- the nodes' own addresses when they are public-range: anything published on a
  node address (SSH, a Kubernetes API published on a host port) is otherwise
  reachable;
- an internal network that uses public-range addresses (for example, one
  reached over a VPN): deny all of it. A model server there is still reached by
  the bundled LiteLLM, which isn't under this policy; Workspaces reach models
  only through LLM Services.

Don't add the Service ClusterIP range (see
[GKE: chart values that depend on the cluster](./gke.md#5-chart-values-that-depend-on-the-cluster)).

Values that describe a private network, such as internal addresses and the model
server's `providerParams.api_base`, don't belong in a public repository: keep
them in a separate values file that the deployment pipeline passes from its
secret store (e.g. a CI file variable) after the site's values file.

Then run the NetworkPolicy matrix in
[NetworkPolicy is a hard functional prerequisite](./gke.md#networkpolicy-is-a-hard-functional-prerequisite),
including the denied addresses above.
