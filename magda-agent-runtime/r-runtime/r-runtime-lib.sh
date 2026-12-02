# shellcheck shell=bash
# Shared by the R/Rscript wrappers, magda-r-runtime and magda-r-packages:
# finds installed R runtimes and selects one. Sourced, never executed.
#
# A runtime is a directory installed by rig (an R build from Posit's
# rstudio/r-builds) that holds a MAGDA-R-RUNTIME record. The record is written
# only after an install has been verified, so an interrupted install is never
# selected. The image's default runtime is $MAGDA_R_DEFAULT_RUNTIME (read-only);
# others are downloaded on demand into $MAGDA_R_RUNTIME_ROOT/R on the PVC.

# Print one field of a runtime record.
magda_r_field() { # record field
    local line
    while IFS= read -r line; do
        if [[ $line == "$2: "* ]]; then
            printf '%s\n' "${line#"$2: "}"
            return 0
        fi
    done <"$1"
    return 1
}

# Print the directories of every installed runtime, the default first.
magda_r_runtimes() {
    local dir
    if [[ -f ${MAGDA_R_DEFAULT_RUNTIME:?}/MAGDA-R-RUNTIME ]]; then
        printf '%s\n' "$MAGDA_R_DEFAULT_RUNTIME"
    fi
    if [[ -n ${MAGDA_R_RUNTIME_ROOT:-} && -d $MAGDA_R_RUNTIME_ROOT/R ]]; then
        for dir in "$MAGDA_R_RUNTIME_ROOT"/R/*; do
            if [[ -f $dir/MAGDA-R-RUNTIME && $dir != "$MAGDA_R_DEFAULT_RUNTIME" ]]; then
                printf '%s\n' "$dir"
            fi
        done
    fi
}

# Select the runtime for a version request: empty (the image default), an exact
# version (4.4.3), a minor version (4.4: the newest installed 4.4.x) or a
# runtime ID. Sets MAGDA_R_SELECTED_DIR, _ID and _VERSION; returns 1 when no
# installed runtime matches. Never downloads anything.
magda_r_select() { # [request]
    local request="${1:-}" dir id version best="" best_version=""
    if [[ -z $request || $request == default ]]; then
        request=""
    fi
    while IFS= read -r dir; do
        id="$(magda_r_field "$dir/MAGDA-R-RUNTIME" Runtime)" || continue
        version="$(magda_r_field "$dir/MAGDA-R-RUNTIME" Version)" || continue
        if [[ -z $request && $dir == "$MAGDA_R_DEFAULT_RUNTIME" ]] ||
            [[ $request == "$id" || $request == "$version" ]]; then
            best="$dir" best_version="$version"
            break
        fi
        if [[ -n $request && $version == "$request".* ]]; then
            if [[ -z $best ]] || [[ "$(printf '%s\n%s\n' "$best_version" "$version" | sort -V | tail -n 1)" == "$version" ]]; then
                best="$dir" best_version="$version"
            fi
        fi
    done < <(magda_r_runtimes)
    [[ -n $best ]] || return 1
    # shellcheck disable=SC2034 # read by the scripts that source this file
    MAGDA_R_SELECTED_DIR="$best"
    MAGDA_R_SELECTED_VERSION="$best_version"
    MAGDA_R_SELECTED_ID="$(magda_r_field "$best/MAGDA-R-RUNTIME" Runtime)"
}

magda_r_not_installed() { # request
    {
        echo "magda-r: R $1 is not installed in this Workspace (installed: $(magda_r_installed_versions))."
        echo "magda-r: Check whether the task really needs it, then run \`magda-r-runtime plan $1\`; downloading it needs the user's approval."
    } >&2
}

magda_r_installed_versions() {
    local dir out=""
    while IFS= read -r dir; do
        out+="${out:+, }$(magda_r_field "$dir/MAGDA-R-RUNTIME" Version)"
        [[ $dir == "$MAGDA_R_DEFAULT_RUNTIME" ]] && out+=" (default)"
    done < <(magda_r_runtimes)
    printf '%s\n' "${out:-none}"
}

# The environment every selected R process gets: the PVC paths for R's
# temporary files, caches and libraries, the site profile, and the system CA
# bundle (or the operator's SSL_CERT_FILE / CURL_CA_BUNDLE).
magda_r_environment() {
    export MAGDA_R_RUNTIME_ID="$MAGDA_R_SELECTED_ID"
    export TMPDIR="${MAGDA_R_TMPDIR:?}"
    export XDG_CACHE_HOME="${MAGDA_R_CACHE_ROOT:?}"
    export R_USER_CACHE_DIR="${MAGDA_R_CACHE_ROOT}/R"
    export R_USER_DATA_DIR="${MAGDA_R_HOME:?}/data"
    export R_USER_CONFIG_DIR="${MAGDA_R_HOME}/config"
    export R_PROFILE=/usr/local/lib/magda-agent/r-runtime/Rprofile.site
    # Libraries are keyed by the exact runtime, so a library built for one R
    # version or build is never loaded by another. An explicit R_LIBS_USER (a
    # purpose library from `magda-r-packages path`) takes precedence; one that
    # a parent R process inherited from this function is recomputed, so a
    # nested R of another version gets its own library.
    if [[ -z ${R_LIBS_USER:-} || ${R_LIBS_USER} == "${MAGDA_R_AUTO_LIBS:-}" ]]; then
        R_LIBS_USER="${MAGDA_R_LIBRARY_ROOT:?}/$MAGDA_R_SELECTED_ID/default"
        export MAGDA_R_AUTO_LIBS="$R_LIBS_USER"
    fi
    export R_LIBS_USER
    local entry rest
    local -a entries
    IFS=: read -r -a entries <<<"$R_LIBS_USER"
    for entry in "${entries[@]}"; do
        if [[ $entry == "$MAGDA_R_LIBRARY_ROOT"/* ]]; then
            rest="${entry#"$MAGDA_R_LIBRARY_ROOT"/}"
            if [[ ${rest%%/*} != "$MAGDA_R_SELECTED_ID" ]]; then
                echo "magda-r: $entry is a library for runtime ${rest%%/*}, not for the selected R $MAGDA_R_SELECTED_VERSION ($MAGDA_R_SELECTED_ID)." >&2
                echo "magda-r: Select that library's runtime with MAGDA_R_VERSION, or use \`magda-r-packages path\` under this one." >&2
                return 1
            fi
        fi
    done
}
