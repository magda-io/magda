# Packages, files and storage

What the Workspace runtime installs on demand (Python environments and interpreters, R versions and packages, npm packages), Office documents, attachments, and where each is stored on the user's PVC. Part of the [Agent Workspace deployment guide](../agent-workspace-deployment.md).

## On-demand Python environments and storage

The runtime contains Debian's system Python and pandas plus `python3-pip`,
`python3-venv`, and `uv` 0.13.6. The uv binary is copied from Astral's official
amd64/arm64 multi-architecture image pinned to immutable OCI index digest
`sha256:af22a52f5eafef3d78e551599d405c02df61919d18028f0cea8eda93bc9986d0`;
no second Python interpreter is bundled. Other Python versions are downloaded
on demand into the user's PVC (see
[Python interpreters on demand](#python-interpreters-on-demand)). Debian's
externally managed system Python 3.11 is not modified.

The non-root runtime initialises all package-installation writes on the per-user
PVC:

| Purpose                                  | Persistent path                                                                                       |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Purpose-specific virtual environments    | `/data/workspace/agent-harness/default-workspace/.venvs/<purpose>` (`$MAGDA_PYTHON_VENV_ROOT`)        |
| uv cache                                 | `/data/workspace/agent-harness/default-workspace/.cache/uv` (`$UV_CACHE_DIR`)                         |
| pip/package cache root                   | `.cache/pip` (`$PIP_CACHE_DIR`) and `.cache` (`$MAGDA_PYTHON_CACHE_ROOT`) in the managed working tree |
| uv/pip build and install temporary files | `/data/workspace/agent-harness/default-workspace/.tmp` (`$MAGDA_PYTHON_TMPDIR`)                       |
| Downloaded Python interpreters           | `/data/workspace/agent-harness/default-workspace/.python` (`$UV_PYTHON_INSTALL_DIR`)                  |
| npm cache                                | `/data/workspace/agent-harness/default-workspace/.cache/npm` (`$npm_config_cache`)                    |
| npm global installs (`npm install -g`)   | `/data/workspace/agent-harness/default-workspace/.npm-global` (`$npm_config_prefix`)                  |
| npm temporary files                      | `/data/workspace/agent-harness/default-workspace/.tmp` (`$MAGDA_NODE_TMPDIR`)                         |

DSH's `workspace-write` sandbox makes only the managed working tree writable to
agent Bash commands. Keeping these paths inside that tree both persists the
writes on `/data` and leaves sibling credential/configuration paths such as
`/data/config` read-only. Do not widen the sandbox to the whole PVC merely to
support package installation. The `uv` wrapper scopes `TMPDIR` and
`XDG_CACHE_HOME` to uv and its build subprocesses, and the `npm` and `npx`
wrappers scope `TMPDIR` to npm and its scripts; DSH itself keeps private
host-process temporary state outside the agent-writable tree. Commands from
global npm installs (`.npm-global/bin`) are on the `PATH` after the image's
own, so they can't replace them. A project's npm packages go in its own
`node_modules`.

The bundled `python-dependencies` Agent Skill tells agents to inspect existing
requirements first, disclose the exact packages and external source, obtain the
user's explicit approval, and then prefer an isolated `uv venv` plus `uv pip`
or a locked `uv sync`. pip is a venv-only fallback. This is behavioural guidance,
not a technical package-installation approval boundary; the current Workspace
execution permission does not independently prevent a model from invoking a
package manager without consent.

The default **new** PVC request is **10 GiB per warm or claimed Sandbox** (merged #3896). This increases
provisioned capacity and potential storage cost relative to the former 5 GiB
default, particularly when `warmPool.size` is greater than zero. CPU, memory and
ephemeral-storage defaults remain unchanged; in particular, the 1 GiB ephemeral
limit assumes cache, environment and temporary writes stay under `/data`.
The Sandbox receives the configured CPU limit, memory limit and current-template
PVC request as `MAGDA_WORKSPACE_CPU_LIMIT`, `MAGDA_WORKSPACE_MEMORY_LIMIT` and
`MAGDA_WORKSPACE_STORAGE_SIZE`. `magda-workspace-resources` reports those values,
the effective cgroup v2 limits/current memory use and the observed `/data`
filesystem. CPU and memory cgroups are authoritative when stricter. The storage
environment value is a request for fresh claims, not a guaranteed quota or a
live lookup of an older claim. Development provisioners such as Minikube
hostpath may not enforce the request, so `df -h /data` can show the node disk;
do not present that larger filesystem capacity as the Workspace quota.

Operators should monitor capacity with `df -h /data` and usage with
`du -sh "$MAGDA_PYTHON_VENV_ROOT" "$UV_PYTHON_INSTALL_DIR" "$MAGDA_PYTHON_CACHE_ROOT" "$MAGDA_PYTHON_TMPDIR" "$npm_config_prefix"`
and `magda-python-runtime list`. Users can remove an unneeded environment, run
`uv cache prune` or `npm cache clean --force`, and remove an interpreter no environment uses with
`magda-python-runtime remove`, after confirming what can be deleted.

Changing the Helm value affects newly provisioned PVCs only. Kubernetes does not
resize existing claims merely because the SandboxTemplate changed, and existing
unclaimed warm Sandboxes may still carry PVCs created at the former size. After
an upgrade, drain/recycle those warm Sandboxes and verify replacement PVC
capacity before admitting users. To retain an existing Workspace while enlarging
it, the selected StorageClass must set
`allowVolumeExpansion: true`; follow that CSI driver's documented PVC expansion
and filesystem-resize procedure and verify the result inside the Sandbox.
Otherwise ask the agent to save important outputs as datasets in Magda through
existing authorised catalogue creation/publication and file-upload operations, with
user confirmation and appropriate access settings (not necessarily public sharing),
then reset/terminate the Workspace so its replacement receives the new size. Another
local workspace file does not survive that cleanup; general workspace-file downloads
are not implemented yet ([#4062](https://github.com/magda-io/magda/issues/4062)).
Reset, termination and logout delete the PVC, including every environment and cache;
suspend/resume and Pod replacement retain it.

### Python interpreters on demand

A project can require a Python the image doesn't have, for example
`requires-python = ">=3.12"`. uv downloads such interpreters on demand: CPython
builds from [python-build-standalone](https://github.com/astral-sh/python-build-standalone),
the prebuilt, relocatable builds uv itself installs, into
`$UV_PYTHON_INSTALL_DIR` on the PVC, as the runtime user. The image sets:

| Variable                  | Value     | Effect                                                                                                                                               |
| ------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UV_PYTHON_DOWNLOADS`     | `manual`  | uv downloads an interpreter only through an explicit install; a `uv venv`, `uv sync` or `uv run` that needs a missing version stops with an error.    |
| `UV_PYTHON_PREFERENCE`    | `system`  | Debian's Python is used whenever it satisfies the request, `.python-version` or `requires-python`; a downloaded one only when it doesn't.             |
| `UV_PYTHON_INSTALL_DIR`   | `.python` | Interpreters, and uv's download and extraction temporaries (`.python/.temp`), stay in the managed working tree.                                       |
| `UV_PYTHON_INSTALL_BIN`   | `0`       | uv links no executables into `~/.local/bin`, which is outside the writable tree.                                                                     |

`magda-python-runtime` (`list`, `plan`, `install`, `remove`) adds what uv
doesn't do: it installs only standard CPython releases (no pre-releases,
free-threaded or debug builds, PyPy or GraalPy); `plan` resolves a request or a
project's requirement to an exact build, or to an installed interpreter to
reuse, without the network, and for a project requires both its
`.python-version` and its `requires-python` to hold; `install` records the
build's source, release and uv version in `MAGDA-PYTHON-SOURCE.json` beside the
interpreter; and `remove` keeps an interpreter that a virtual environment
anywhere in the managed working tree still uses, and refuses if part of the
tree can't be read. The bundled `python-dependencies` Agent Skill tells agents to use the
system Python unless a project or task needs another version, to reuse an
installed interpreter, and to ask once for the interpreter and the packages.
As for packages, this is behavioural guidance, not a technical approval
boundary. The image-owned Office payload keeps using Debian's Python.

The catalogue of builds belongs to the uv release: uv 0.13.6 offers CPython
3.8 to 3.15 (python-build-standalone release 20261026) for amd64 and arm64
(glibc). A newer Python, or a newer patch release, needs a runtime image with a
newer uv. Tested versions are 3.12 and 3.13: the image build installs both from a
local mirror as the runtime user, on each architecture, and builds a C extension
against each one's headers. Python 3.10 and older are past their end of life.
Each download is about 30 MB, and an installed interpreter takes about 90 MB of
the PVC.

Interpreters persist with the PVC: they survive suspend/resume and Pod
replacement, and are deleted with it by reset, termination or logout. uv's
virtual environments refer to an interpreter through its minor-version link
(`.python/cpython-3.12-linux-<arch>-gnu`); a later patch install of the same minor
version moves that link and the environments with it.

#### Download hosts, egress, mirrors and TLS

Interpreter downloads are separate from package downloads (PyPI). uv downloads
interpreters from `releases.astral.sh` (Astral's copy of the python-build-standalone
releases) and, if that fails, from `github.com`, which redirects to
`release-assets.githubusercontent.com`. Every build is verified against the
SHA-256 recorded in uv's catalogue; a mismatch is reported and nothing is
installed. The default Workspace egress allows these HTTPS hosts. The image
build downloads its two test builds from `github.com`; they are used by the build
checks only and not included in the image.

- **Restricted egress:** mirror the python-build-standalone release assets for
  the image's uv version (the release named above), keeping the
  `<release>/<file>` layout, and set
  `agent-services.runtime.python.interpreterMirrorUrl`. uv then downloads only
  from the mirror, without falling back to GitHub, and still verifies each
  file's SHA-256. A mirror on a private address must be listed in
  `runtime.externalPrivateCidrs` (and its port in `runtime.externalPrivatePorts`).
  Without either the hosts or a mirror, only the system Python is available, and
  `magda-python-runtime install` reports the failed download.
- **Proxies:** uv honours `HTTPS_PROXY`, `ALL_PROXY` and `NO_PROXY`.
- **TLS:** uv verifies servers against its bundled Mozilla root certificates. It
  uses another bundle if `SSL_CERT_FILE` names one, or the system store if
  `UV_SYSTEM_CERTS=true`. A downloaded interpreter's own TLS (OpenSSL) uses the
  image's `/etc/ssl/certs` and honours `SSL_CERT_FILE` and `SSL_CERT_DIR`.
  `runtime.trustedCaSecret` is passed to Node only, so a mirror whose
  certificate is signed by a private CA is not yet trusted by uv.

```yaml
agent-services:
  runtime:
    python:
      interpreterMirrorUrl: https://mirror.example.internal/python-build-standalone
```

## On-demand R versions, packages and the build toolchain

The runtime contains one default R, 4.6.2: Posit's portable `manylinux_2_34`
build from [rstudio/r-builds](https://github.com/rstudio/r-builds), with R's base
and recommended packages. [rig](https://github.com/r-lib/rig) 0.11.1 installs it
at image build time, in user mode, into the read-only, root-owned
`/usr/local/lib/magda-agent/r/R/4.6.2`. rig and the R build are pinned by
SHA-256 for each architecture (`RIG_SHA256_*`, `R_BUILD_SHA256_*`); the build
fails unless exactly that build was installed. There is no Debian or CRAN APT R
in the image. Ordinary R tasks use the default and need no download.

Other R versions are downloaded on demand, after the user's approval, with the
`magda-r-runtime` helper. It runs the same pinned rig in user mode (no root, no
sudo, no shell-profile or PATH changes, no pak, no repository changes, no
system-requirements installs) and installs into the user's PVC. Each runtime
takes about 270 MB there (an about 100 MB download). Agents select a runtime per
command with `MAGDA_R_VERSION` (an exact version such as 4.4.3, a minor version
such as 4.4, or a runtime ID); unset means the default. The `R` and `Rscript`
wrappers never download: a version that isn't installed fails at once.
`magda-r-runtime remove` keeps the default and any runtime that still has
package libraries.

| Architecture | Tested R versions              | How                                                                                       |
| ------------ | ------------------------------ | ----------------------------------------------------------------------------------------- |
| arm64        | 4.6.2 (default), 4.5, 4.4, 4.3 | Natively; under gVisor (runsc) in Kubernetes; in an Agent Sandbox (runc) on minikube      |
| amd64        | 4.6.2 (default), 4.5, 4.4, 4.3 | Under QEMU 10 emulation; natively only the image build's checks of the default R (in CI) |

Each was tested as the runtime user (UID 10001): installing the runtime,
installing an analysis stack of 44 prebuilt packages, a CSV → model →
`saveRDS`/`readRDS` → PNG script, and restoring a library from its manifest. A
source package build and an `renv.lock` restore were tested under R 4.4.
Development versions and releases older than R 4.0 are refused; other releases
from 4.0 on may work, but aren't tested.

The image also has a shared build toolchain, chosen package by package rather
than through `r-base-dev` (which would bring Debian's R back): gcc, g++,
gfortran, make, pkg-config, headers for zlib, bzip2, xz, zstd, PCRE2, libpng and
libjpeg, and `python3-dev`. Each R runtime brings its own BLAS/LAPACK, ICU and
other libraries. The toolchain is a fallback for R source packages, Python native
extensions and Node native addons; `npm_config_nodedir=/usr/local` makes
node-gyp use the bundled Node's headers instead of downloading them. It does not
make every package buildable: packages that need other system libraries (for
example FreeType/HarfBuzz for `ragg`, libxml2 or OpenSSL headers, or
GDAL/GEOS/PROJ for `sf`), another toolchain, or more memory than the Workspace has
still fail.

R packages are installed on demand with the `magda-r-packages` helper, under the
runtime `MAGDA_R_VERSION` selects, so plans, installs, load checks and restores
use the interpreter the analysis will. By default they come from a dated snapshot
of Posit Package Manager's portable Linux binaries
(`https://packagemanager.posit.co/cran/__linux__/manylinux_2_28/<date>`; the date
is the image's `R_REPOSITORY_URL`), which serves prebuilt packages for both amd64
and arm64. The snapshot fixes package versions, so the same request installs the
same versions. The helper prefers what is already installed, then a prebuilt
binary, and compiles from source only when no binary exists. It can also plan for
a version that isn't installed yet, so that one approval covers the runtime and
its packages. An older R usually needs an older snapshot, because current package
versions start requiring a newer R; each library records the snapshot it uses.

| Purpose                                  | Persistent path                                                                                               |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Downloaded R runtimes                    | `/data/workspace/agent-harness/default-workspace/.R/runtimes/R/<version>` (`$MAGDA_R_RUNTIME_ROOT`)           |
| Runtime record                           | `MAGDA-R-RUNTIME` in each runtime: runtime ID, version, platform, architecture, build URL and SHA-256         |
| R libraries (one per purpose)            | `/data/workspace/agent-harness/default-workspace/.R/library/<runtime ID>/<library>` (`$MAGDA_R_LIBRARY_ROOT`) |
| Library manifest                         | `MAGDA-R-MANIFEST` in each library: repository, R version, runtime, platform, requested and resolved packages |
| R user data, configuration and rig data  | `.R` in the managed working tree (`$MAGDA_R_HOME`)                                                            |
| Caches (R, fontconfig, rig)              | `.cache` in the managed working tree (`$MAGDA_R_CACHE_ROOT`)                                                  |
| R temporary files, build logs, downloads | `/data/workspace/agent-harness/default-workspace/.tmp` (`$MAGDA_R_TMPDIR`)                                    |

A runtime ID names the exact build: version, platform, architecture and the
first 12 hex digits of the build's SHA-256, for example
`4.4.3-manylinux_2_34-aarch64-725504f03f91`. Libraries are keyed by it, so two
runtimes never share packages, even two builds of one version. The `R` and
`Rscript` commands are wrappers that set `TMPDIR`, `XDG_CACHE_HOME`, R's user
directories, the site profile and the default library for R's processes only,
the same way the `uv` wrapper does for uv. The runtimes' own directories stay
read-only to the agent: the default is root-owned, and downloaded runtimes are
written only by `magda-r-runtime`.

The bundled `r-dependencies` Agent Skill tells agents to keep to the default R
unless a task or project needs another version, to check what is installed, to
plan the runtime and packages, and to ask the user once for the whole set before
downloading, saying when anything must be compiled. Existing projects with an
`renv.lock` are restored with renv from their own repositories, under a runtime
of the R version they record. As with Python, this is behavioural guidance, not a
technical approval boundary.

### Package repository, runtime downloads, egress and mirrors

Workspaces download R packages from `packagemanager.posit.co` over HTTPS, which
the default Workspace egress allows. Downloading another R version contacts two
more hosts: `api.r-hub.io` (rig's version service, which resolves a version to a
build) and `cdn.posit.co` (the builds). The image build uses `github.com` (rig),
`cdn.posit.co` and `api.r-hub.io`; rig's CA-bundle download from `curl.se` is
turned off. The default R needs none of these at runtime. To use another package
repository, set `agent-services.runtime.r.repositoryUrl`; it replaces the image
default in new and resumed Workspaces. Each existing library keeps the repository
recorded when it was created (`MAGDA-R-REPOSITORY` in the library), so a change
applies to libraries created afterwards; a library whose repository is no longer
reachable stops with an error, and the agent creates a new one:

```yaml
agent-services:
  runtime:
    r:
      repositoryUrl: https://packages.example.internal/cran/__linux__/manylinux_2_28/2026-11-27
```

- **Restricted egress:** use an internal package mirror and allow the Sandbox
  namespace to reach it. A mirror on a private address must be listed in
  `runtime.externalPrivateCidrs` (and its port in `runtime.externalPrivatePorts`).
  Downloading other R versions needs `api.r-hub.io` and `cdn.posit.co`; rig 0.11.1
  has no setting for a mirror of either, so without them only the default R is
  available, and `magda-r-runtime` reports the unreachable host.
- **Proxies:** rig and the package downloads honour the standard `HTTPS_PROXY`
  and `NO_PROXY` variables.
- **Binary mirrors are preferable.** A Posit Package Manager instance, or a
  mirror of its Linux binary URLs, keeps installs to seconds. A source-only CRAN
  mirror works, but every package with compiled code is built in the Workspace:
  much slower at the default 1 CPU, and packages that need system libraries the
  image lacks fail.
- **Pin a dated snapshot** rather than `latest`, so a recorded library can be
  recreated with the same versions.
- **TLS:** R and rig use the image's system CA bundle; R also honours
  `SSL_CERT_FILE` and `CURL_CA_BUNDLE`. `runtime.trustedCaSecret` is passed to
  Node only, so a mirror whose certificate is signed by a private CA is not yet
  trusted by R or rig.

Operators can check usage with `magda-r-runtime list`,
`magda-r-packages libraries` and
`du -sh "$MAGDA_R_RUNTIME_ROOT" "$MAGDA_R_LIBRARY_ROOT" "$MAGDA_R_TMPDIR"/r-install-logs`.
Runtimes and libraries persist with the PVC and are deleted with it, as described
above.

## Office documents

DSH's `office-docx`, `office-pptx` and `office-xlsx` skills and its
`load_workspace_dependencies` tool are enabled in the managed profile with no
deployment configuration. The tool returns a read-only Python environment over
Debian's interpreter with python-docx, python-pptx, openpyxl, XlsxWriter, lxml,
Pillow and pandas, and the skills use the image's LibreOffice Kit CLI to render,
convert and recalculate. The image includes Liberation, Carlito, Caladea and
DejaVu fonts because the kit refuses to run without fonts, and WenQuanYi Micro
Hei for Chinese, Japanese and Korean text. Image builds run the
Office qualification suite (`office-fixtures/test_office_skills.py`) as the
runtime user: reading, generation from the skills' own examples, structural
checks, rendering, PDF conversion and recalculation.

Rendering is memory-intensive: each LibreOffice Kit call peaks at about
1.2 GiB, and a Workspace limited to 1536 MiB peaked at 1.41 GiB in testing.
The default `agent-services.runtime.resources.limits.memory` is therefore
2560Mi. It is a cap, not a reservation: scheduling uses the 384Mi request, so a
small Minikube node can still run Workspaces, but several Workspaces rendering
at once can exceed a node's real memory. Lowering the limit risks OOM-killed
renders and previews. The managed profile runs DSH Web's Office previews one at
a time without background conversions, and the agent's kit commands one at a
time through a lock (`MAGDA_LIBREOFFICE_KIT_LOCK`). A preview and an agent
command can still run together, which the 2560Mi default accommodates. See the
[architecture reference](../architecture/agent-workspace.md#office-documents)
for formats and limits.

## Attachment size

`global.agentWorkspace.maxUploadBytes` (default 1073741824, 1 GiB) is the
largest file a user can attach; a larger upload is answered with HTTP 413. The
Manager streams uploads to the Workspace, so the limit doesn't add to its
memory. Other Workspace requests are buffered, up to
`agent-services.runtimeMaxBodyBytes` (default 16 MiB).

The bundled ingress chart renders a separate Ingress, `ingress-agent-upload`,
for the upload route (`/api/v0/agent/runtime/api/session/uploadFileBinary`).
It sets that route's body-size limit to `maxUploadBytes` and turns off request
buffering, so nginx streams uploads instead of writing them to disk first.
Other paths keep `ingress.proxyBodySize`. With another ingress or load
balancer, apply the same limit and streaming to that path.

An upload has up to an hour to arrive, so a 1 GiB file needs about 2.4 Mbit/s.
The gateway gives every request `gateway.requestTimeout` (default 300 seconds)
to arrive, and `gateway.requestTimeoutPerPath` sets the upload route to 3600
when Agent Workspace is enabled; set that path there to change it. The upload
Ingress and DSH's web server in the Workspace also allow an hour. A rejected
upload (for example 413, or 401 after a session expires) gets its status
straight away: the gateway discards the rest of the upload, for at most
`gateway.earlyRejectionLingerSeconds` and
`gateway.earlyRejectionMaxDiscardBytes`, and closes the connection.

Uploaded files are stored on the user's Workspace PVC
(`agent-services.runtime.storage.size`, default 10Gi) and stay there until the
Workspace is reset. Size the PVC for the files users are expected to attach,
plus room for the agent's working copies.
