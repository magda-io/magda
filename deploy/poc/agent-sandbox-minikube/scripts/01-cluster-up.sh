#!/usr/bin/env bash
# Phase 1: create a dedicated Minikube profile with containerd + gVisor.
#
# This sets gVisor up itself and leaves the minikube `gvisor` addon off.
# The addon (minikube v1.38.1, addon image registry.k8s.io/minikube/gvisor:v0.0.4)
# is broken in two ways:
#
# - It downloads
#     https://storage.googleapis.com/gvisor/releases/release/latest/<arch>/runsc
#   which no longer exists (gVisor moved to a tarball layout in 2026-07, see
#   https://github.com/google/gvisor/issues/13718). It writes a GCS "NoSuchKey"
#   XML document to /usr/bin/runsc and every gVisor Pod fails with
#   `exec format error`.
# - Every time its Pod starts (so after every cluster restart) it appends
#   another `runtimes.runsc` table to /etc/containerd/config.toml and restarts
#   containerd. With two tables containerd stops with
#   "toml: table runsc already exists" and the node goes NotReady.
#
# Instead this script installs a pinned gVisor release, keeps exactly one
# `runsc` table in containerd's config, and creates the `gvisor` RuntimeClass.
# All three survive a restart. Re-running it on an existing profile is safe: it
# also turns the addon off on a profile that still has it.
set -euo pipefail

PROFILE="${PROFILE:-magda-agent-poc}"
CPUS="${CPUS:-6}"
MEMORY="${MEMORY:-16g}"
DISK="${DISK:-60g}"
GVISOR_RELEASE="${GVISOR_RELEASE:-20260928.0}"
CONTAINERD_CONFIG=/etc/containerd/config.toml

case "$(uname -m)" in
  arm64 | aarch64) ARCH=aarch64 ;;
  x86_64 | amd64) ARCH=x86_64 ;;
  *) echo "unsupported arch $(uname -m)" >&2; exit 1 ;;
esac

# Print containerd's config (read from stdin) with exactly one runsc table.
with_one_runsc_table() {
  awk '
    $0 == "[plugins.\"io.containerd.grpc.v1.cri\".containerd.runtimes.runsc]" { skip = 1; next }
    skip && /^[[:space:]]*(\[|$)/ { skip = 0 }
    !skip { print }
  ' | awk '
    # Drop trailing blank lines, then add the one table.
    /^[[:space:]]*$/ { blank = blank $0 "\n"; next }
    { printf "%s%s\n", blank, $0; blank = "" }
  '
  printf '\n%s\n%s\n%s\n' \
    '[plugins."io.containerd.grpc.v1.cri".containerd.runtimes.runsc]' \
    '  runtime_type = "io.containerd.runsc.v1"' \
    '  pod_annotations = [ "dev.gvisor.*" ]'
}

# `./01-cluster-up.sh --print-containerd-config < config.toml` shows what the
# script would write, without touching a cluster.
if [[ "${1:-}" == "--print-containerd-config" ]]; then
  with_one_runsc_table
  exit 0
fi

minikube start -p "$PROFILE" \
  --driver=docker \
  --container-runtime=containerd \
  --cpus="$CPUS" --memory="$MEMORY" --disk-size="$DISK"

# A profile made by an earlier version of this script has the addon on: turn
# it off so it stops rewriting containerd's config on every start, and wait for
# its Pod to go before touching that config.
if minikube -p "$PROFILE" addons list --output=json | tr -d ' \n' |
  grep -q '"gvisor":{[^}]*"Status":"enabled"'; then
  minikube -p "$PROFILE" addons disable gvisor
fi
kubectl --context "$PROFILE" -n kube-system delete pod gvisor \
  --ignore-not-found --wait=true --timeout=300s

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# Install the pinned release, checked against its published SHA-512.
BASE="https://github.com/google/gvisor/releases/download/release-${GVISOR_RELEASE}"
TARBALL="gvisor-${ARCH}.tar.bz2"
curl -fsSL -o "$WORK/$TARBALL" "$BASE/$TARBALL"
curl -fsSL -o "$WORK/SHA512SUMS" "$BASE/SHA512SUMS"
(cd "$WORK" && grep " ${TARBALL}\$" SHA512SUMS | shasum -a 512 -c -)

# The kicbase node image has neither bzip2 nor zstd: decompress on the host.
bunzip2 "$WORK/$TARBALL"
minikube -p "$PROFILE" cp "$WORK/gvisor-${ARCH}.tar" /tmp/gvisor.tar
# runsc looks for gvisor-bin/ next to its own binary, so extract the whole
# tarball into /usr/bin, where containerd finds containerd-shim-runsc-v1.
minikube -p "$PROFILE" ssh -- "sudo tar -xf /tmp/gvisor.tar -C /usr/bin && \
  sudo chmod 0755 /usr/bin/runsc /usr/bin/containerd-shim-runsc-v1 && \
  sudo rm -f /tmp/gvisor.tar && /usr/bin/runsc --version" < /dev/null

# Give containerd exactly one runsc runtime. Restart it only on a change.
minikube -p "$PROFILE" cp "$PROFILE:$CONTAINERD_CONFIG" "$WORK/config.toml"
with_one_runsc_table < "$WORK/config.toml" > "$WORK/config.toml.new"
if ! cmp -s "$WORK/config.toml" "$WORK/config.toml.new"; then
  minikube -p "$PROFILE" cp "$WORK/config.toml.new" /tmp/containerd-config.toml
  minikube -p "$PROFILE" ssh -- "sudo install -m 0644 /tmp/containerd-config.toml $CONTAINERD_CONFIG && \
    sudo rm -f /tmp/containerd-config.toml && sudo systemctl restart containerd" < /dev/null
fi
kubectl --context "$PROFILE" wait --for=condition=Ready node --all --timeout=300s

# Create the RuntimeClass the addon used to make, and drop the addon's labels
# from one it left behind so nothing treats it as the addon's.
kubectl --context "$PROFILE" apply -f - <<'EOF'
apiVersion: node.k8s.io/v1
kind: RuntimeClass
metadata:
  name: gvisor
handler: runsc
EOF
kubectl --context "$PROFILE" label runtimeclass gvisor \
  addonmanager.kubernetes.io/mode- kubernetes.io/minikube-addons- >/dev/null
kubectl --context "$PROFILE" get runtimeclass gvisor
