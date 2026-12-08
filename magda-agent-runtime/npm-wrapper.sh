#!/usr/bin/env bash
# npm and npx (#4040): keep npm's temporary files on the user's PVC, as
# uv-wrapper.sh does for uv, without changing TMPDIR for the host DSH process.
# npm's cache and global prefix come from npm_config_cache and
# npm_config_prefix in the image environment.
set -euo pipefail

export TMPDIR="${MAGDA_NODE_TMPDIR:?}"
exec /usr/local/bin/node "/usr/local/lib/node_modules/npm/bin/$(basename "$0")-cli.js" "$@"
