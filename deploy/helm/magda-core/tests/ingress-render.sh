#!/usr/bin/env bash
# #4023: the ingress chart's F5 NGINX Ingress Controller rendering
# (`ingress.controller: f5-nginx`, the default). The community ingress-nginx
# rendering is asserted in agent-services-render.sh.
set -euo pipefail

chart="$(cd "$(dirname "$0")/.." && pwd)"
helm_root="$(dirname "$chart")"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# `! cmd` does not trigger `set -e`, so negative assertions use this helper.
refuted() {
    echo "Assertion failed: unexpected match at $0 line $1" >&2
    exit 1
}

render() {
    local output="$1"
    shift
    helm template magda "$chart" --namespace test --set tags.ingress=true \
        --set global.externalUrl=https://magda.example.com "$@" >"$output"
}

count_kind() {
    grep -c "^kind: $1$" "$2" || true
}

resource_document() {
    local kind="$1" name="$2" file="$3"
    awk -v kind="$kind" -v name="$name" '
        BEGIN { RS = "---" }
        $0 ~ "(^|\\n)kind: " kind "(\\n|$)" &&
        $0 ~ "(^|\\n)  name: " name "(\\n|$)" { print; exit }
    ' "$file"
}

annotations() {
    resource_document Ingress "$1" "$2" | sed -n '/^  annotations:$/,/^[a-z]/p' | grep '^    '
}

# The annotations an Ingress has, exactly.
expect_annotations() {
    local name="$1" file="$2"
    if ! diff -u - <(annotations "$name" "$file"); then
        echo "Unexpected annotations on Ingress $name in $file" >&2
        exit 1
    fi
}

expect_failure() {
    local expected="$1"
    shift
    if "$@" >"$tmp/failure.out" 2>&1; then
        echo "Expected command to fail: $*" >&2
        exit 1
    fi
    grep -F "$expected" "$tmp/failure.out" >/dev/null
}

ingresses() {
    awk 'BEGIN { RS = "---" } /(^|\n)kind: Ingress(\n|$)/ { print "---"; print }' "$1"
}

ingress_names() {
    ingresses "$1" | sed -n 's/^  name: //p' | sort | tr '\n' ' '
}

# --- Default: F5, a master and the `/` minion; no Workspace or LLM routes.
render "$tmp/default.yaml"
[[ "$(ingress_names "$tmp/default.yaml")" == "ingress ingress-main " ]]
if grep -q 'nginx.ingress.kubernetes.io/\|kubernetes.io/ingress.class' "$tmp/default.yaml"; then refuted $LINENO; fi
expect_annotations ingress "$tmp/default.yaml" <<'EOF'
    nginx.org/mergeable-ingress-type: "master"
EOF
expect_annotations ingress-main "$tmp/default.yaml" <<'EOF'
    nginx.org/mergeable-ingress-type: "minion"
    nginx.org/client-max-body-size: "100M"
    nginx.org/client-body-buffer-size: "100M"
    nginx.org/proxy-buffering: "false"
EOF
master="$(resource_document Ingress ingress "$tmp/default.yaml")"
# The master holds the host, and no paths.
grep -qx '  - host: "magda.example.com"' <<<"$master"
if grep -q 'http:\|paths:\|tls:' <<<"$master"; then refuted $LINENO; fi
# F5 ignores Ingresses without a class, so every one names the class F5's chart
# creates by default, which the reference controller values keep.
[[ "$(grep -c '^  ingressClassName: "nginx"$' "$tmp/default.yaml")" == 2 ]]
f5_class="$(awk '/^  ingressClass:$/ { found = 1; next } found && /^    name:/ { print $2; exit }' \
    "$helm_root/nginx-ingress-controller/f5-nginx-values.yaml")"
[[ "$f5_class" == nginx ]]
main="$(resource_document Ingress ingress-main "$tmp/default.yaml")"
grep -qx '  - host: "magda.example.com"' <<<"$main"
grep -qx '      - pathType: Prefix' <<<"$main"
grep -qx '        path: /' <<<"$main"
grep -qx '            name: gateway' <<<"$main"
if grep -q 'tls:' <<<"$main"; then refuted $LINENO; fi
render "$tmp/explicit.yaml" --set ingress.controller=f5-nginx
diff <(ingresses "$tmp/default.yaml") <(ingresses "$tmp/explicit.yaml")

# --- LLM Services only: the unbuffered LLM route, long timeouts.
render "$tmp/llm.yaml" --set global.llmServices.enabled=true
[[ "$(ingress_names "$tmp/llm.yaml")" == "ingress ingress-llm ingress-main " ]]
expect_annotations ingress-llm "$tmp/llm.yaml" <<'EOF'
    nginx.org/mergeable-ingress-type: "minion"
    nginx.org/client-max-body-size: "100M"
    nginx.org/client-body-buffer-size: "100M"
    nginx.org/proxy-read-timeout: "3600"
    nginx.org/proxy-send-timeout: "3600"
    nginx.org/proxy-buffering: "false"
EOF
resource_document Ingress ingress-llm "$tmp/llm.yaml" | grep -qx '        path: /api/v0/llm/'

# --- Agent Workspace: WebSocket route, upload route (no snippet by default).
render "$tmp/workspace.yaml" \
    --set global.agentWorkspace.enabled=true \
    --set global.llmServices.enabled=true \
    --set ingress.ingressClass=nginx-f5 \
    --set ingress.enableTls=true
[[ "$(ingress_names "$tmp/workspace.yaml")" == "ingress ingress-agent ingress-agent-upload ingress-llm ingress-main " ]]
# `/` keeps nginx's default timeouts: the Workspace routes have their own.
# Every minion turns response buffering off, as ingress-nginx does by default.
expect_annotations ingress-main "$tmp/workspace.yaml" <<'EOF'
    nginx.org/mergeable-ingress-type: "minion"
    nginx.org/client-max-body-size: "100M"
    nginx.org/client-body-buffer-size: "100M"
    nginx.org/proxy-buffering: "false"
EOF
expect_annotations ingress-agent "$tmp/workspace.yaml" <<'EOF'
    nginx.org/mergeable-ingress-type: "minion"
    nginx.org/websocket-services: "gateway"
    nginx.org/client-max-body-size: "100M"
    nginx.org/client-body-buffer-size: "100M"
    nginx.org/proxy-read-timeout: "3600"
    nginx.org/proxy-send-timeout: "3600"
    nginx.org/proxy-buffering: "false"
EOF
expect_annotations ingress-agent-upload "$tmp/workspace.yaml" <<'EOF'
    nginx.org/mergeable-ingress-type: "minion"
    nginx.org/client-max-body-size: "1073741824"
    nginx.org/proxy-read-timeout: "3600"
    nginx.org/proxy-send-timeout: "3600"
    nginx.org/proxy-buffering: "false"
EOF
agent="$(resource_document Ingress ingress-agent "$tmp/workspace.yaml")"
grep -qx '      - pathType: Prefix' <<<"$agent"
grep -qx '        path: /api/v0/agent/' <<<"$agent"
upload="$(resource_document Ingress ingress-agent-upload "$tmp/workspace.yaml")"
grep -qx '      - pathType: Exact' <<<"$upload"
grep -qx '        path: /api/v0/agent/runtime/api/session/uploadFileBinary' <<<"$upload"
# Every Ingress names the class; only the master has TLS.
[[ "$(grep -c '^  ingressClassName: "nginx-f5"$' "$tmp/workspace.yaml")" == 5 ]]
[[ "$(grep -c '^  tls:$' "$tmp/workspace.yaml")" == 1 ]]
master="$(resource_document Ingress ingress "$tmp/workspace.yaml")"
grep -qx '    secretName: magda-cert-tls' <<<"$master"
grep -qx '    - "magda.example.com"' <<<"$master"
[[ "$(count_kind Certificate "$tmp/workspace.yaml")" == 1 ]]
# Every minion is for the master's host.
[[ "$(grep -c '^  - host: "magda.example.com"$' "$tmp/workspace.yaml")" == 5 ]]

# The Workspace NetworkPolicy lets Sandboxes reach F5's Pods by default
# (namespace and label of the nginx-stable/nginx-ingress chart).
controller_rule() {
    grep -A4 '^ *kubernetes.io/metadata.name: '"$1"'$' "$2"
}
controller_rule nginx-ingress "$tmp/workspace.yaml" | grep -qx '                app.kubernetes.io/name: nginx-ingress'
[[ "$(controller_rule nginx-ingress "$tmp/workspace.yaml" | grep -c '^                app')" == 1 ]]
# The documented community ingress-nginx override replaces the label (no
# `null` needed: Helm 3.17 keeps a subchart default whose key a parent nulls).
cat >"$tmp/ingress-nginx-pods-values.yaml" <<'EOF'
agent-services:
  ingressController:
    namespace: ingress-nginx
    podLabels:
      app.kubernetes.io/component: controller
EOF
render "$tmp/ingress-nginx-pods.yaml" \
    --set global.agentWorkspace.enabled=true \
    --set global.llmServices.enabled=true \
    -f "$tmp/ingress-nginx-pods-values.yaml"
controller_rule ingress-nginx "$tmp/ingress-nginx-pods.yaml" | grep -qx '                app.kubernetes.io/component: controller'
[[ "$(controller_rule ingress-nginx "$tmp/ingress-nginx-pods.yaml" | grep -c '^                app')" == 1 ]]
if grep -q 'app.kubernetes.io/name: nginx-ingress$' "$tmp/ingress-nginx-pods.yaml"; then refuted $LINENO; fi

# Snippets on: the upload route streams.
render "$tmp/snippets.yaml" \
    --set global.agentWorkspace.enabled=true \
    --set global.llmServices.enabled=true \
    --set ingress.f5Nginx.enableSnippets=true
annotations ingress-agent-upload "$tmp/snippets.yaml" |
    grep -qx '    nginx.org/location-snippets: "proxy_request_buffering off;"'
[[ "$(grep -c 'nginx.org/location-snippets' "$tmp/snippets.yaml")" == 1 ]]

# --- Overrides: body sizes, timeouts, upload limit, host, Service, TLS mode.
render "$tmp/override.yaml" \
    --set global.agentWorkspace.enabled=true \
    --set global.llmServices.enabled=true \
    --set global.agentWorkspace.maxUploadBytes=524288000 \
    --set ingress.proxyBodySize=500M \
    --set ingress.clientBodyBufferSize=1M \
    --set ingress.proxyReadTimeout=7200 \
    --set ingress.proxySendTimeout=1800 \
    --set ingress.hostname=data.example.org \
    --set ingress.targetService=my-gateway \
    --set ingress.enableTls=true \
    --set ingress.useDefaultCertificate=true \
    --set ingress.ipName=magda-ip
expect_annotations ingress "$tmp/override.yaml" <<'EOF'
    nginx.org/mergeable-ingress-type: "master"
    kubernetes.io/ingress.global-static-ip-name: magda-ip
EOF
expect_annotations ingress-main "$tmp/override.yaml" <<'EOF'
    nginx.org/mergeable-ingress-type: "minion"
    nginx.org/client-max-body-size: "500M"
    nginx.org/client-body-buffer-size: "1M"
    nginx.org/proxy-buffering: "false"
    nginx.org/proxy-read-timeout: "7200"
    nginx.org/proxy-send-timeout: "1800"
EOF
expect_annotations ingress-agent "$tmp/override.yaml" <<'EOF'
    nginx.org/mergeable-ingress-type: "minion"
    nginx.org/websocket-services: "my-gateway"
    nginx.org/client-max-body-size: "500M"
    nginx.org/client-body-buffer-size: "1M"
    nginx.org/proxy-read-timeout: "7200"
    nginx.org/proxy-send-timeout: "1800"
    nginx.org/proxy-buffering: "false"
EOF
annotations ingress-agent-upload "$tmp/override.yaml" |
    grep -qx '    nginx.org/client-max-body-size: "524288000"'
annotations ingress-llm "$tmp/override.yaml" |
    grep -qx '    nginx.org/proxy-read-timeout: "7200"'
[[ "$(grep -c '^  - host: "data.example.org"$' "$tmp/override.yaml")" == 5 ]]
[[ "$(grep -c '^            name: my-gateway$' "$tmp/override.yaml")" == 4 ]]
# The controller's certificate: TLS for the host, no Secret, no Certificate.
master="$(resource_document Ingress ingress "$tmp/override.yaml")"
grep -qx '    - "data.example.org"' <<<"$master"
if grep -q 'secretName' <<<"$master"; then refuted $LINENO; fi
[[ "$(count_kind Certificate "$tmp/override.yaml")" == 0 ]]

# --- GCE ignores `controller`: one Ingress, as before.
render "$tmp/gce.yaml" \
    --set global.agentWorkspace.enabled=true \
    --set global.llmServices.enabled=true \
    --set ingress.ingressClass=gce
[[ "$(ingress_names "$tmp/gce.yaml")" == "ingress " ]]
if grep -q 'nginx.org/' "$tmp/gce.yaml"; then refuted $LINENO; fi
grep -q 'path: "/\*"' "$tmp/gce.yaml"

# --- ingress-nginx renders none of the F5 Ingresses.
render "$tmp/ingress-nginx.yaml" \
    --set global.agentWorkspace.enabled=true \
    --set global.llmServices.enabled=true \
    --set ingress.controller=ingress-nginx
[[ "$(ingress_names "$tmp/ingress-nginx.yaml")" == "ingress ingress-agent-upload " ]]
if grep -q 'nginx.org/' "$tmp/ingress-nginx.yaml"; then refuted $LINENO; fi

expect_failure 'ingress.controller must be `f5-nginx` or `ingress-nginx`; got "traefik"' \
    render "$tmp/invalid.yaml" --set ingress.controller=traefik

printf 'Ingress render matrix passed\n'
