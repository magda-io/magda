#!/usr/bin/env bash
# Magda agent entrypoint for #3841: DSH Web listens on 0.0.0.0:3080 directly
# (no loopback relay / bridge sidecar). tini is PID 1 and reaps orphans.
# DSH runs under dsh-launch.mjs, which writes the launch token to
# DSH_LAUNCH_TOKEN_FILE (in-memory emptyDir, read by Agent Manager via
# pods/exec) and redacts it from stdout.
#
# Environment:
#   DSH_PUBLIC_URL     advertised browser root, e.g.
#                      https://magda.test:18443/api/v0/agent/runtime/
#   DSH_TRUSTED_HOSTS  extra Host authorities for the DSH fence (space separated)
#   DSH_BROWSER_AUTH   "false" adds --no-browser-auth (only the `nba` image has it)
#   DSH_LAUNCH_TOKEN_FILE  default /run/magda-agent/dsh-launch-token
#   DSH_WS_HEARTBEAT_MS  override the /api/remote.mux WebSocket ping interval
#                      (default 2000); used only by the ingress-timeout counterfactual
set -euo pipefail

mkdir -p "$DSH_HOME" /data/workspace "${XDG_CONFIG_HOME:-/data/config}" \
  "${XDG_DATA_HOME:-/data/local/share}" "${XDG_STATE_HOME:-/data/local/state}"
# DSH workspace-write exposes only the managed working tree as writable; other
# agent-owned PVC paths remain read-only inside Bash. Keep every package write
# inside that boundary. A fresh WarmPool workspace that was pre-created
# read-only is repaired and initialised by bootstrap.mjs when it is claimed.
if [[ -w /data/workspace ]]; then
  package_dirs=("${MAGDA_PYTHON_CACHE_ROOT}" "${UV_CACHE_DIR}" "${PIP_CACHE_DIR}" \
    "${MAGDA_PYTHON_TMPDIR}" "${MAGDA_PYTHON_VENV_ROOT}" "${UV_PYTHON_INSTALL_DIR}" \
    "${MAGDA_R_HOME}" "${MAGDA_R_LIBRARY_ROOT}" "${npm_config_cache}" "${npm_config_prefix}" \
    "${MAGDA_NODE_TMPDIR}")
  mkdir -p "${package_dirs[@]}"
  chmod 0700 "${package_dirs[@]}"
fi

# The profile loader resolves out-of-tree plugins from the profile directory.
# Keep the deployment-owned plugins immutable in the image and expose them to
# both fresh and PVC-restored Web profiles through stable symlinks.
managed_plugin_root=/usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/@magda
managed_plugin_parent="$DSH_HOME/profiles/web/node_modules/@magda"
mkdir -p "$managed_plugin_parent"
for managed_plugin in dsh-client-managed-profile dsh-client-embed dsh-page-context dsh-workflow-capture-guidance dsh-catalogue-guidance dsh-agent-skill-tools; do
  managed_plugin_target="$managed_plugin_parent/$managed_plugin"
  if [[ -e "$managed_plugin_target" && ! -L "$managed_plugin_target" ]]; then
    echo "magda-agent: managed DSH plugin path $managed_plugin is not a symlink" >&2
    exit 1
  fi
  ln -sfn "$managed_plugin_root/$managed_plugin" "$managed_plugin_target"
done
# MAGDA's fork of dsh-qwen38-local-qol keeps its upstream (unscoped) name. It
# loads only for a Qwen model (below), but the link is always kept in place.
qwen_plugin_target="$DSH_HOME/profiles/web/node_modules/dsh-qwen38-local-qol"
if [[ -e "$qwen_plugin_target" && ! -L "$qwen_plugin_target" ]]; then
  echo "magda-agent: managed DSH plugin path dsh-qwen38-local-qol is not a symlink" >&2
  exit 1
fi
ln -sfn /usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/dsh-qwen38-local-qol "$qwen_plugin_target"

# Bootstrap-owned values are PVC-backed and are never placed in the Pod spec.
# shellcheck disable=SC1091
if [[ -f /data/config/magda-agent.env ]]; then source /data/config/magda-agent.env; fi
# The model config is deployment-owned Pod env, refreshed by the Agent Manager
# on resume.
if ! node -e 'const c = JSON.parse(process.env.MAGDA_LLM_MODEL_CONFIG); if (!c || typeof c.alias !== "string" || !c.alias) process.exit(1)' 2>/dev/null; then
  echo "magda-agent: MAGDA_LLM_MODEL_CONFIG must be the deployment's model config JSON (agent-services.model)" >&2
  exit 1
fi
if [[ ! -f /data/.created-at ]]; then
  date -u +%Y-%m-%dT%H:%M:%SZ > /data/.created-at
fi
echo "magda-agent: volume created at $(cat /data/.created-at), boot $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "magda-agent: dsh $(dsh --version), mgd $(mgd --version), uid $(id -u)"

cd /data/workspace

# Launcher flags (--patch) must precede the web app's own flags.
launcher=(--patch /etc/magda-agent/magda.cordis.patch.yml)
# A Qwen model served locally (the model entry's qwenLocal, #3998): the
# dsh-qwen38-local-qol adapter replaces the standard one, and the standard
# preset uses its compaction backend. The plugin reads the credential from
# DSH_QWEN38_API_KEY rather than from its config.
if node -e 'process.exit(JSON.parse(process.env.MAGDA_LLM_MODEL_CONFIG).qwenLocal ? 0 : 1)'; then
  echo "magda-agent: Qwen local-model support enabled (dsh-qwen38-local-qol)"
  launcher+=(--patch /etc/magda-agent/qwen-local.cordis.patch.yml
    --patch /etc/magda-agent/qwen-local-preset.cordis.patch.yml)
  export DSH_QWEN38_API_KEY="${MAGDA_LLM_API_KEY:-}"
fi
if [[ -n "${DSH_WS_HEARTBEAT_MS:-}" ]]; then
  printf -- '- id: typert-gateway\n  config:\n    websocketHeartbeatIntervalMs: %d\n' \
    "$DSH_WS_HEARTBEAT_MS" > /tmp/magda-heartbeat.patch.yml
  launcher+=(--patch /tmp/magda-heartbeat.patch.yml)
fi
args=(--no-open)
if [[ -n "${DSH_PUBLIC_URL:-}" ]]; then args+=(--public-url "$DSH_PUBLIC_URL"); fi
for h in ${DSH_TRUSTED_HOSTS:-}; do args+=(--trusted-host "$h"); done
if [[ "${DSH_BROWSER_AUTH:-true}" == "false" ]]; then args+=(--no-browser-auth); fi

exec node /usr/local/lib/magda-agent/dsh-launch.mjs dsh web "${launcher[@]}" "${args[@]}" "$@"
