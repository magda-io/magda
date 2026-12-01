#!/usr/bin/env bash
# magda-r-packages: install R packages on demand into PVC-backed libraries.
# Run `magda-r-packages help` for the commands. Installs and restores take an
# exclusive lock, so two agent commands never write libraries at once (this is
# a lock against concurrent installs, not a dependency lockfile).
set -euo pipefail

script=/usr/local/lib/magda-agent/r-packages.R
case "${1:-}" in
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
