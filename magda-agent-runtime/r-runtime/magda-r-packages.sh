#!/usr/bin/env bash
# magda-r-packages: install R packages on demand into PVC-backed libraries.
# Run `magda-r-packages help` for the commands. It runs under the R runtime
# that MAGDA_R_VERSION selects (the image's default when unset), so plans,
# installs, load checks and restores all use the interpreter the analysis will.
# Installs and restores take an exclusive lock, so two agent commands never
# write libraries at once (this is a lock against concurrent installs, not a
# dependency lockfile).
set -euo pipefail

# shellcheck source=r-runtime-lib.sh
source /usr/local/lib/magda-agent/r-runtime/r-runtime-lib.sh

script=/usr/local/lib/magda-agent/r-runtime/r-packages.R
command="${1:-}"
if [[ -n ${MAGDA_R_VERSION:-} ]] && ! magda_r_select "$MAGDA_R_VERSION"; then
    if [[ $command != plan ]]; then
        magda_r_not_installed "$MAGDA_R_VERSION"
        exit 69
    fi
    # Plan for a runtime that isn't installed yet, so that one approval can
    # cover the runtime and its packages: run under the default R, but read
    # the repository as the requested version would. `install` plans again
    # under the installed runtime.
    MAGDA_R_PLAN_VERSION="$(magda-r-runtime resolve "$MAGDA_R_VERSION")"
    export MAGDA_R_PLAN_VERSION
    MAGDA_R_VERSION="" exec /usr/local/bin/Rscript --vanilla "$script" "$@"
fi
case "$command" in
install | restore)
    root="${MAGDA_R_LIBRARY_ROOT:?}"
    mkdir -p "$root"
    status=0
    flock -w 1800 -E 75 "$root/.install.lock" \
        /usr/local/bin/Rscript --vanilla "$script" "$@" || status=$?
    if [[ $status -eq 75 ]]; then
        echo "magda-r-packages: another install held the lock for 30 minutes; try again when it finishes" >&2
    fi
    exit "$status"
    ;;
*)
    exec /usr/local/bin/Rscript --vanilla "$script" "$@"
    ;;
esac
