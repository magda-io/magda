# Agent Workspace on Minikube

The reproducible local profile: the umbrella chart's nesting, the F5 NGINX Ingress Controller on the node's ports, the Sandbox namespace and certificate, and the install command. Part of the [Agent Workspace deployment guide](../agent-workspace-deployment.md).

The reproducible local E2E profile lives in
[`deploy/helm/agent-workspace-minikube.yml`](../../../deploy/helm/agent-workspace-minikube.yml)
and targets the **`deploy/helm/local-deployment`** umbrella. The dependency
hierarchy is `local-deployment → magda → magda-core`; therefore
component overrides, including `agent-services`, `llm-services`, Gateway,
Ingress, and image overrides, belong under `magda.magda-core`. Helm `global`
settings remain at the overlay's top level. This differs from applying a values
file directly to `magda-core`. Do not interchange those profiles.

The `local-deployment` chart also includes the local authentication-plugin
dependency, so the standard E2E path does **not** install
`magda-auth-internal` a second time. Ensure the internal plugin is enabled and
Gateway discovers it as part of the rendered umbrella deployment.

The profile sets `tags.all: false` and allowlists the components it needs.
Helm enables a chart when **any** of its tags is true, so `all: true` cannot be
narrowed by setting individual component tags to `false`. The allowlist keeps
the core services, dataset search (used by the `mgd` read checks) and the
internal auth plugin, and leaves connectors, minions, URL processors,
semantic indexers and the other auth plugins disabled.

When converting an existing pre-release development cluster to this profile:

- `helm uninstall` any separately installed `magda-auth-internal` release
  first; the umbrella now owns that workload.
- Reset an Authorization DB that applied the earlier unreleased
  `V2_4__agent_skills.sql`/`V2_5__agent_workspace_access.sql` migrations.
  They are replaced by `V2_4__agent_workspace_and_skills.sql`, and Flyway
  rejects the changed `2.4` checksum. Pre-release state is not migrated.
- An Authorization DB that applied an earlier revision of
  `V2_4__agent_workspace_and_skills.sql` (with hardcoded resource and
  operation IDs) also fails Flyway validation with a `2.4` checksum mismatch.
  That revision creates the same authorization rows, so a disposable
  development database can either be reset or repaired. Before repairing,
  verify that the applied `2.4` entry is the consolidated migration, that its
  authorization rows match a fresh install, and that `flyway info` shows no
  other discrepancy (failed, missing or pending migrations). Run
  `flyway repair` from the migrator image with the same `-locations`,
  placeholders and `-ignoreMigrationPatterns` as `migrate`, inspect the
  actions it reports, then run `flyway validate`. `repair` can also align
  descriptions and types, remove failed entries and mark missing migrations
  as deleted; in this scenario the only expected action is realigning the
  `2.4` checksum. Anything else means the database is not in the expected
  state, so reset it instead.

The supplied values expect local `localhost:5000/*:latest` images loaded into
Minikube. For each required local image:

```sh
minikube -p <profile> image load localhost:5000/<image>:latest
```

The profile expects the F5 NGINX Ingress Controller on the Minikube node's
ports 80 and 443, with IngressClass `nginx`, snippets enabled (the upload route
streams) and a self-signed `magda.test` certificate as its wildcard certificate
(the profile's Ingress uses `useDefaultCertificate`). Don't enable Minikube's
`ingress` addon: it installs the retired community ingress-nginx on the same
ports (`minikube addons disable ingress` if it's on).

```sh
kubectl create namespace nginx-ingress --dry-run=client -o yaml | kubectl apply -f -
openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj /CN=magda.test \
  -addext subjectAltName=DNS:magda.test \
  -keyout /tmp/magda-test.key -out /tmp/magda-test.crt
kubectl -n nginx-ingress create secret tls magda-test-tls \
  --cert=/tmp/magda-test.crt --key=/tmp/magda-test.key \
  --dry-run=client -o yaml | kubectl apply -f -
helm repo add nginx-stable https://helm.nginx.com/stable
helm upgrade --install nginx-ingress nginx-stable/nginx-ingress \
  --namespace nginx-ingress --version 2.9.1 \
  --set controller.enableSnippets=true \
  --set controller.hostPort.enable=true \
  --set controller.service.type=NodePort \
  --set controller.wildcardTLS.secret=nginx-ingress/magda-test-tls \
  --wait
```

Create the Sandbox namespace and trust the local ingress certificate:

```sh
kubectl create namespace magda-agent --dry-run=client -o yaml | kubectl apply -f -
INGRESS_IP=$(kubectl -n nginx-ingress get svc nginx-ingress-controller \
  -o jsonpath='{.spec.clusterIP}')
kubectl -n nginx-ingress get secret magda-test-tls \
  -o jsonpath='{.data.tls\.crt}' | base64 --decode >/tmp/magda-agent-ca.crt
kubectl -n magda-agent create secret generic magda-agent-trusted-ca \
  --from-file=ca.crt=/tmp/magda-agent-ca.crt \
  --dry-run=client -o yaml | kubectl apply -f -
```

The copied certificate must be the one the controller serves for `magda.test`:
F5 refuses TLS for a host whose Ingress has no Secret unless it has a wildcard
certificate. Alternatively, configure the Ingress TLS Secret in the Magda
release namespace.

Generate the cluster-specific override using the **umbrella nesting**. Do not
commit the ephemeral Service IP:

```sh
cat >/tmp/agent-workspace-ingress-values.yaml <<EOF
magda:
  magda-core:
    agent-services:
      runtime:
        hostAliases:
          - ip: ${INGRESS_IP}
            hostnames: [magda.test]
        externalPrivateCidrs: [${INGRESS_IP}/32]
        externalPrivatePorts: [443]
EOF
```

Refresh all vendored local chart dependencies, including the internal charts'
own dependencies, from the repository root, then deploy the local umbrella.
Running only `helm dependency update` on `magda-core`, `magda` and
`local-deployment` is not sufficient on a fresh checkout:

```sh
helm repo add magda-io https://charts.magda.io
yarn update-all-charts
helm upgrade --install magda deploy/helm/local-deployment \
  --namespace magda --create-namespace \
  -f deploy/helm/agent-workspace-minikube.yml \
  -f /tmp/agent-workspace-ingress-values.yaml \
  --timeout 15m

# After the post-install/post-upgrade migration hooks have completed:
kubectl -n magda rollout status deployment/llm-services --timeout=5m
kubectl -n magda rollout status deployment/litellm --timeout=5m
kubectl -n magda rollout status deployment/authorization-api --timeout=5m
kubectl -n magda rollout status deployment/gateway --timeout=5m
kubectl -n magda rollout status deployment/web --timeout=5m
kubectl -n magda rollout status deployment/agent-manager --timeout=5m
```

Do not add `--wait` or `--wait-for-jobs` to this install command. The database
migrators run as post-install/post-upgrade hooks, while service readiness depends
on their schema and client login. Waiting for application readiness before those
hooks run can deadlock a fresh installation. Helm waits for hook Jobs to finish
without `--wait`; check application readiness afterward as shown above.

Use the browser at `https://magda.test:18443` after configuring your local
ingress port mapping and hosts entry. Verify `/auth/plugins` lists the internal
plugin as part of the same release. Do not install it separately over the
umbrella-owned workload. See the [E2E test procedure](../e2e-test-cases/agent-workspace.md)
for browser, runc/gVisor, lifecycle, skills, TLS and access-control checks.

For a standalone `magda-core` deployment or a custom parent chart, use values
with the corresponding chart hierarchy instead; this Minikube overlay is not
automatically portable to those charts.
