#!/usr/bin/env bash
# Installed as /usr/local/bin/R and /usr/local/bin/Rscript, ahead of Debian's
# /usr/bin entries on PATH. Keep R's temporary files, caches, per-user data and
# default library on the user's PVC, inside the agent-writable working tree,
# without changing TMPDIR/XDG_CACHE_HOME for the host DSH process: that must
# keep its private temporary state outside the agent-writable tree.
set -euo pipefail

export TMPDIR="${MAGDA_R_TMPDIR:?}"
export XDG_CACHE_HOME="${MAGDA_R_CACHE_ROOT:?}"
export R_USER_CACHE_DIR="${MAGDA_R_CACHE_ROOT}/R"
export R_USER_DATA_DIR="${MAGDA_R_HOME:?}/data"
export R_USER_CONFIG_DIR="${MAGDA_R_HOME}/config"
# R expands %v (major.minor) and %p (platform), so a library built for one R
# version or architecture is never loaded by another. An explicit R_LIBS_USER
# (e.g. a purpose library from `magda-r-packages path`) takes precedence.
export R_LIBS_USER="${R_LIBS_USER:-${MAGDA_R_LIBRARY_ROOT:?}/%v/%p/default}"

case "${0##*/}" in
R) exec /usr/bin/R "$@" ;;
Rscript) exec /usr/bin/Rscript "$@" ;;
*)
    echo "r-wrapper: install as R or Rscript" >&2
    exit 64
    ;;
esac
