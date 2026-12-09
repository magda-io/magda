#!/usr/bin/env bash
# magda-r-runtime: list, plan and install R runtimes. Other R versions than the
# image's default are downloaded on demand with rig, in user mode, into the
# user's PVC. Run `magda-r-runtime help` for the commands.
set -euo pipefail

# shellcheck source=r-runtime-lib.sh
source /usr/local/lib/magda-agent/r-runtime/r-runtime-lib.sh

# MAGDA_R_RIG replaces rig only in the image tests.
rig="${MAGDA_R_RIG:-/usr/local/lib/magda-agent/rig/bin/rig}"
system_ca=/etc/ssl/certs/ca-certificates.crt
oldest=4.0.0

usage() {
    cat <<'EOF'
Usage: magda-r-runtime <command> [arguments]

Commands:
  list               Show the installed R runtimes. Offline.
  plan VERSION       Show what installing VERSION would download, or that an
                     installed runtime already provides it. Changes nothing.
  install VERSION    Download and install VERSION into this Workspace's storage.
                     Ask the user first: this downloads about 100 MB.
  remove VERSION     Remove a downloaded runtime that no library uses.
  path [VERSION]     Print the runtime's directory.
  id [VERSION]       Print the runtime ID that keys its package libraries.

VERSION is an exact version (4.4.3), a minor version (4.4: its newest release,
or the newest installed 4.4.x), "release", or a path to an renv.lock file (the
R version it records). Without VERSION, path and id mean the image's default.

Select a runtime for one command with MAGDA_R_VERSION, e.g.
  MAGDA_R_VERSION=4.4 Rscript analysis.R
EOF
}

fail() { # status message...
    local status="$1"
    shift
    echo "magda-r-runtime: $*" >&2
    exit "$status"
}

# A version request, or the R version an renv.lock records.
request_of() { # spec
    local spec="$1" version
    if [[ -f $spec ]]; then
        version="$(jq -r '.R.Version // empty' "$spec" 2>/dev/null)" ||
            fail 4 "$spec is not an renv.lock file (JSON)"
        [[ -n $version ]] || fail 4 "$spec records no R version (R.Version)"
        echo "magda-r-runtime: $spec records R $version" >&2
        spec="$version"
    fi
    if [[ $spec != release && ! $spec =~ ^[0-9]+\.[0-9]+(\.[0-9]+)?$ ]]; then
        fail 64 "unsupported version '$spec': use an exact version (4.4.3), a minor version (4.4), release, or an renv.lock path. Development versions are not supported."
    fi
    if [[ $spec != release && "$(printf '%s\n%s\n' "$oldest" "$spec" | sort -V | head -n 1)" != "$oldest" ]]; then
        fail 3 "R $spec is older than $oldest, which this Workspace does not support"
    fi
    printf '%s\n' "$spec"
}

rig_environment() {
    local root="${MAGDA_R_RUNTIME_ROOT:?}"
    export RIG_MODE=user
    export RIG_R_INSTALL_DIR="$root/R"
    export RIG_BINARY_DIR="$root/bin"
    export RIG_CACHE_DIR="${MAGDA_R_CACHE_ROOT:?}/rig"
    export RIG_DOWNLOAD_DIR="${MAGDA_R_RUNTIME_DOWNLOADS:-${MAGDA_R_TMPDIR:?}/rig-downloads}"
    export RIG_SYSREQS=false
    export XDG_DATA_HOME="$root/rig"
    export XDG_CONFIG_HOME="$root/rig"
    export TMPDIR="${MAGDA_R_TMPDIR:?}"
    mkdir -p "$TMPDIR"
}

# Resolve a request to an exact release and the URL of its build for this
# architecture. Asks api.r-hub.io (rig's version service); downloads nothing.
resolve() { # request -> sets resolved_version, resolved_url
    local out err status=0
    rig_environment
    err="$TMPDIR/rig-resolve-$$.err"
    out="$("$rig" resolve --json "$1" 2>"$err")" || status=$?
    if [[ $status -ne 0 ]]; then
        if grep -q '404 Not Found' "$err"; then
            rm -f -- "$err"
            fail 3 "no R build of '$1' is available for $(uname -m) Linux"
        fi
        grep -v '^\[' "$err" | sed 's/^/  /' >&2
        rm -f -- "$err"
        fail 5 "cannot resolve R '$1': rig's version service (api.r-hub.io) is unreachable"
    fi
    rm -f -- "$err"
    resolved_version="$(jq -r '.[0].version // empty' <<<"$out")"
    resolved_url="$(jq -r '.[0].url // empty' <<<"$out")"
    if [[ -z $resolved_version || -z $resolved_url || $resolved_url == NA ]]; then
        fail 3 "no R build of '$1' is available for $(uname -m) Linux"
    fi
    if [[ $resolved_url == *R-devel-* || $resolved_url == *R-next-* ]]; then
        fail 64 "'$1' resolves to a development build of R, which is not supported"
    fi
}

installed_for() { # request: an installed runtime for it, without the network
    [[ $1 != release ]] && magda_r_select "$1"
}

human_size() { numfmt --to=iec --suffix=B "$1" 2>/dev/null || echo "$1 bytes"; }

# The runtime's libraries that hold anything (R creates an empty default
# library on start).
libraries_of() { # runtime id
    local dir="$MAGDA_R_LIBRARY_ROOT/$1" lib
    [[ -d $dir ]] || return 0
    for lib in "$dir"/*/; do
        [[ -d $lib ]] || continue
        if [[ -n "$(ls -A "$lib")" ]]; then basename "$lib"; fi
    done
}

cmd_list() {
    local dir id version scope libs
    printf '%-9s %-10s %-48s %s\n' VERSION SCOPE RUNTIME LIBRARIES
    while IFS= read -r dir; do
        id="$(magda_r_field "$dir/MAGDA-R-RUNTIME" Runtime)"
        version="$(magda_r_field "$dir/MAGDA-R-RUNTIME" Version)"
        scope="$(magda_r_field "$dir/MAGDA-R-RUNTIME" Scope || echo workspace)"
        [[ $dir == "$MAGDA_R_DEFAULT_RUNTIME" ]] && scope="default"
        libs="$(libraries_of "$id" | paste -sd, - | sed 's/,/, /g')"
        printf '%-9s %-10s %-48s %s\n' "$version" "$scope" "$id" "${libs:-none}"
    done < <(magda_r_runtimes)
    echo
    echo "Select a runtime for one command with MAGDA_R_VERSION=<version>, e.g. MAGDA_R_VERSION=4.4 Rscript analysis.R"
}

cmd_plan() { # spec
    local request size
    request="$(request_of "$1")"
    if installed_for "$request"; then
        echo "R $MAGDA_R_SELECTED_VERSION is already installed ($MAGDA_R_SELECTED_ID): nothing to download."
        [[ $MAGDA_R_SELECTED_VERSION == "$request" ]] ||
            echo "It is the newest installed $request.x; a newer $request release may exist, but use the installed one unless the task needs that exact version."
        echo "Use it with MAGDA_R_VERSION=$MAGDA_R_SELECTED_VERSION."
        return 0
    fi
    if [[ -f $1 && $request =~ ^([0-9]+\.[0-9]+)\.[0-9]+$ ]] && magda_r_select "${BASH_REMATCH[1]}"; then
        echo "Installed: R $MAGDA_R_SELECTED_VERSION ($MAGDA_R_SELECTED_ID), the same minor version as $1's R $request."
        echo "A different patch release is usually compatible (renv warns about it). Use it with MAGDA_R_VERSION=${BASH_REMATCH[1]},"
        echo "unless the task must reproduce results with exactly R $request; downloading that is below."
        echo
    fi
    resolve "$request"
    if installed_for "$resolved_version"; then
        echo "R $request resolves to $resolved_version, which is already installed ($MAGDA_R_SELECTED_ID): nothing to download."
        return 0
    fi
    # Optional: a failed or slow lookup must not stop the plan.
    size="$({ curl -sSIL --max-time 30 "$resolved_url" 2>/dev/null || true; } |
        awk 'tolower($1) == "content-length:" { n = $2 } END { gsub(/\r/, "", n); print n }')" || size=""
    echo "R $request resolves to R $resolved_version (Posit's portable build, installed with rig)."
    if [[ -n $size ]]; then size="$(human_size "$size")"; else size="size unknown: the download host did not answer"; fi
    echo "Download:    $resolved_url ($size)"
    echo "Installs to: ${MAGDA_R_RUNTIME_ROOT}/R/$resolved_version (about 270 MB on this Workspace's storage)"
    echo "Hosts:       api.r-hub.io (version lookup) and $(sed -E 's#^https?://([^/]+).*#\1#' <<<"$resolved_url") (the build)"
    echo "Installed:   $(magda_r_installed_versions)"
    echo
    echo "Installing it needs the user's approval. Then: magda-r-runtime install $resolved_version"
    echo "Plan its packages first with: MAGDA_R_VERSION=$resolved_version magda-r-packages plan <package>..."
}

# rig points R at its own CA bundle and so ignores an operator's SSL_CERT_FILE
# or CURL_CA_BUNDLE. Use the system bundle unless those are set.
use_system_ca() { # runtime dir
    local file="$1/lib/R/etc/Renviron.site" tmp
    [[ -f $file ]] || touch "$file"
    tmp="$file.magda"
    awk -v ca="$system_ca" '
        /^## rig SSL_CERT_FILE start/ { skip = 1; next }
        /^## rig SSL_CERT_FILE end/ { skip = 0; next }
        !skip { print }
        END {
            print "## MAGDA: the system CA bundle, unless SSL_CERT_FILE or CURL_CA_BUNDLE is set"
            print "SSL_CERT_FILE=${SSL_CERT_FILE-" ca "}"
            print "CURL_CA_BUNDLE=${CURL_CA_BUNDLE-${SSL_CERT_FILE}}"
        }' "$file" >"$tmp"
    mv "$tmp" "$file"
}

cmd_install() { # spec [--sha256 HEX] [--keep-download]
    local spec="" expected="" keep=0 request root dir file sha platform arch id started out
    while [[ $# -gt 0 ]]; do
        case "$1" in
        --sha256)
            expected="${2:?--sha256 needs a value}"
            shift 2
            ;;
        --keep-download)
            keep=1
            shift
            ;;
        *)
            [[ -z $spec ]] || fail 64 "install takes one VERSION"
            spec="$1"
            shift
            ;;
        esac
    done
    [[ -n $spec ]] || fail 64 "install needs a VERSION"
    request="$(request_of "$spec")"
    if installed_for "$request" && [[ $MAGDA_R_SELECTED_VERSION == "$request" || -z $expected ]]; then
        echo "R $MAGDA_R_SELECTED_VERSION is already installed ($MAGDA_R_SELECTED_ID): nothing to download."
        return 0
    fi
    resolve "$request"
    root="$MAGDA_R_RUNTIME_ROOT"
    mkdir -p "$root" "$RIG_DOWNLOAD_DIR" "$RIG_CACHE_DIR" "$XDG_DATA_HOME" "$MAGDA_R_TMPDIR"
    exec 9>"$root/.install.lock"
    flock -w 1800 9 || fail 75 "another runtime install held the lock for 30 minutes; try again when it finishes"
    if installed_for "$resolved_version"; then
        echo "R $resolved_version is already installed ($MAGDA_R_SELECTED_ID): nothing to download."
        return 0
    fi
    dir="$root/R/$resolved_version"
    [[ ! -e $dir ]] || fail 2 "$dir exists but is not a verified runtime (an interrupted install?). Remove it with: rm -rf -- '$dir' (after the user agrees), then install again."
    file="$RIG_DOWNLOAD_DIR/${resolved_url##*/}"
    if [[ -n $expected && -f $file ]]; then
        sha="$(sha256sum "$file" | cut -d ' ' -f 1)"
        [[ $sha == "$expected" ]] || fail 2 "$file has SHA-256 $sha, not $expected"
    fi
    # rig downloads its own CA bundle unless one is already in place: use the
    # system's, which also keeps curl.se off the list of required hosts.
    mkdir -p "$root/etc"
    [[ -e $root/etc/cacert.pem ]] || ln -s "${SSL_CERT_FILE:-$system_ca}" "$root/etc/cacert.pem"
    echo "Installing R $resolved_version from $resolved_url"
    started=$(date +%s)
    out="$TMPDIR/rig-add-$$.log"
    if ! "$rig" add --json --no-default --without-pak --without-repos --without-fonts \
        --without-sysreqs --without-path "$resolved_version" >"$out.json" 2>"$out"; then
        tail -n 20 "$out" >&2
        fail 2 "rig could not install R $resolved_version (log: $out)"
    fi
    [[ -x $dir/bin/R ]] || fail 2 "rig reported success, but $dir/bin/R is missing (log: $out)"
    [[ -f $file ]] || fail 2 "the downloaded build $file is missing, so its checksum cannot be recorded"
    sha="$(sha256sum "$file" | cut -d ' ' -f 1)"
    if [[ -n $expected && $sha != "$expected" ]]; then
        fail 2 "R $resolved_version's build has SHA-256 $sha, not the expected $expected"
    fi
    use_system_ca "$dir"
    local actual
    actual="$(cd "$TMPDIR" && "$dir/bin/Rscript" --vanilla -e 'cat(as.character(getRversion()))')" ||
        fail 2 "R $resolved_version was installed but does not start"
    [[ $actual == "$resolved_version" ]] || fail 2 "installed R reports version $actual, not $resolved_version"
    platform="$(sed -E 's/^R-[^-]+-([^-.]+(_[0-9]+)*).*$/\1/' <<<"${resolved_url##*/}")"
    arch="$(uname -m)"
    id="$resolved_version-$platform-$arch-${sha:0:12}"
    cat >"$dir/MAGDA-R-RUNTIME.new" <<EOF
Format: 1
Runtime: $id
Version: $resolved_version
Platform: $platform
Arch: $arch
URL: $resolved_url
SHA256: $sha
Installer: $("$rig" --version 2>/dev/null | sed -n 's/^RIG -- The R Installation Manager /rig /p')
Scope: ${MAGDA_R_RUNTIME_SCOPE:-workspace}
Installed: $(date -u +%Y-%m-%dT%H:%M:%SZ)
EOF
    mv "$dir/MAGDA-R-RUNTIME.new" "$dir/MAGDA-R-RUNTIME"
    [[ $keep -eq 1 ]] || rm -f -- "$file"
    rm -f -- "$out" "$out.json"
    echo "Installed R $resolved_version ($id) in $(($(date +%s) - started)) s: $dir"
    [[ ${MAGDA_R_RUNTIME_SCOPE:-workspace} == image ]] || echo "Use it with MAGDA_R_VERSION=$resolved_version, e.g. MAGDA_R_VERSION=$resolved_version magda-r-packages plan <package>..."
}

cmd_remove() { # spec
    local libs request
    request="$(request_of "$1")"
    installed_for "$request" || fail 3 "R $1 is not installed"
    [[ $MAGDA_R_SELECTED_DIR != "$MAGDA_R_DEFAULT_RUNTIME" ]] ||
        fail 4 "R $MAGDA_R_SELECTED_VERSION is the image's default runtime and cannot be removed"
    libs="$(libraries_of "$MAGDA_R_SELECTED_ID" | paste -sd, - | sed 's/,/, /g')"
    if [[ -n $libs ]]; then
        fail 4 "R $MAGDA_R_SELECTED_VERSION still has package libraries: $libs. Remove them first (with the user's approval): rm -rf -- '$MAGDA_R_LIBRARY_ROOT/$MAGDA_R_SELECTED_ID'"
    fi
    rm -rf -- "${MAGDA_R_LIBRARY_ROOT:?}/$MAGDA_R_SELECTED_ID"
    rm -f -- "$MAGDA_R_SELECTED_DIR/MAGDA-R-RUNTIME"
    rm -rf -- "$MAGDA_R_SELECTED_DIR"
    rm -f -- "$MAGDA_R_RUNTIME_ROOT/bin/R-$MAGDA_R_SELECTED_VERSION"
    echo "Removed R $MAGDA_R_SELECTED_VERSION ($MAGDA_R_SELECTED_ID)."
}

cmd_select() { # field [spec]
    local request=""
    [[ -z ${2:-} ]] || request="$(request_of "$2")"
    if ! magda_r_select "$request"; then
        magda_r_not_installed "${2:-default}"
        exit 69
    fi
    case "$1" in
    path) printf '%s\n' "$MAGDA_R_SELECTED_DIR" ;;
    id) printf '%s\n' "$MAGDA_R_SELECTED_ID" ;;
    esac
}

command="${1:-help}"
[[ $# -eq 0 ]] || shift
case "$command" in
help | --help | -h) usage ;;
list) cmd_list ;;
plan)
    [[ $# -eq 1 ]] || fail 64 "plan needs one VERSION"
    cmd_plan "$1"
    ;;
install) cmd_install "$@" ;;
remove)
    [[ $# -eq 1 ]] || fail 64 "remove needs one VERSION"
    cmd_remove "$1"
    ;;
path | id) cmd_select "$command" "${1:-}" ;;
resolve)
    # For magda-r-packages: the exact version a request means.
    [[ $# -eq 1 ]] || fail 64 "resolve needs one VERSION"
    request="$(request_of "$1")"
    if [[ $request =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
        printf '%s\n' "$request"
    else
        resolve "$request"
        printf '%s\n' "$resolved_version"
    fi
    ;;
*)
    usage >&2
    fail 64 "unknown command: $command"
    ;;
esac
