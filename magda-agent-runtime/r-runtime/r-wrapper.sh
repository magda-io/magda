#!/usr/bin/env bash
# Installed as /usr/local/bin/R and /usr/local/bin/Rscript. Runs the selected R
# runtime: the image's default, or the version in MAGDA_R_VERSION (exact, minor
# or runtime ID) for this command only. It never downloads a runtime.
# Keep R's temporary files, caches, per-user data and default library on the
# user's PVC, inside the agent-writable working tree, without changing
# TMPDIR/XDG_CACHE_HOME for the host agent process: that must keep its private
# temporary state outside the agent-writable tree.
set -euo pipefail

# shellcheck source=r-runtime-lib.sh
source /usr/local/lib/magda-agent/r-runtime/r-runtime-lib.sh

name="${0##*/}"
case "$name" in
R | Rscript) ;;
*)
    echo "r-wrapper: install as R or Rscript" >&2
    exit 64
    ;;
esac
if ! magda_r_select "${MAGDA_R_VERSION:-}"; then
    if [[ -z ${MAGDA_R_VERSION:-} ]]; then
        echo "magda-r: the default R runtime is missing from this image" >&2
    else
        magda_r_not_installed "$MAGDA_R_VERSION"
    fi
    exit 69
fi
magda_r_environment || exit 64
exec "$MAGDA_R_SELECTED_DIR/bin/$name" "$@"
