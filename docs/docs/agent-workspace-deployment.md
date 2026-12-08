# Agent Workspace deployment and operations

This operator guide covers the opt-in Agent Workspace on the `next` development branch (MVP [#3850](https://github.com/magda-io/magda/pull/3850) merged, sharing [#3864](https://github.com/magda-io/magda/pull/3864) merged), including Helm setup, migration, local deployment and a **partially qualified** GKE alpha reference configuration. This is not a declaration that a v8 feature release or production GKE security qualification has occurred. Read the
[architecture](./architecture/agent-workspace.md) and
[Agent Skills design](./architecture/agent-skills.md) for component contracts.
The [E2E guide](./e2e-test-cases/agent-workspace.md) contains executable
functional qualification checks, and the [GKE security case](./e2e-test-cases/agent-workspace-gke-security.md) records mandatory provider network/IAM negative tests. The [security architecture](./architecture/agent-workspace-security.md) and [user guide](./agent-workspace-user-guide.md) serve security reviewers and Workspace users respectively. The profiles in `deploy/helm/` are **deployment overlays**,
not chart defaults; the published `magda-core` chart remains independently
composable into `magda` or another parent chart.

Platform and provider guides, from deployments beyond the reference profile:

- [Agent Workspace on GKE](./agent-workspace-deployment/gke.md): the gVisor node pool, NetworkPolicy enforcement (including Calico on an existing cluster), Kubernetes Agent Sandbox, the cluster-dependent chart values, and the checks to run.
- [The F5 NGINX Ingress Controller](./agent-workspace-deployment/f5-nginx-ingress.md): the reference ingress controller. Its settings, the ingress chart's values and what it renders for the Workspace's routes, the network policy's ingress-controller selector, and moving an install off community ingress-nginx.
- [Claude on AWS Bedrock](./agent-workspace-deployment/aws-bedrock-claude.md): the Bedrock API key, inference profiles and region, and the model entry for Claude's adaptive thinking.

## Helm configuration and chart hierarchy

LLM Services is independently deployable. Agent Workspace requires it:

```yaml
global:
  agentWorkspace:
    enabled: true
    # Empty derives <release-namespace>-agents with collision-safe truncation.
    sandboxNamespace: ""
  llmServices:
    enabled: true
    # The models LLM Services serves; see "Models" below.
    defaultModel:
      # Stable MAGDA/DSH-facing alias; provider upgrades do not change it.
      alias: magda-agent-default
      providerModel: openai/gpt-6.1-sol
      displayName: Magda Agent Default
      contextWindow: 1050000
      maxTokens: 128000
      # true only for a vision-capable model; text-only models fail on images.
      imageInput: false
      # Unset: low to max, each sent as its own name. false: doesn't reason.
      reasoningEfforts: null
      # Main turns; "" sends no effort.
      reasoningEffort: medium
      # Titles and compaction; unset is the same as the main-turn effort.
      auxiliaryReasoningEffort: null
    # More models, each an entry like defaultModel.
    additionalModels: []

agent-services:
  warmPool:
    type: gvisor # runc, gvisor, or kata
    size: 2
  runtimeClasses:
    gvisor: gvisor
    kata: kata
  hardDeleteSeconds: 28800
  idleSuspendSeconds: 1800
  # The Workspace's model, by alias; empty: the default model.
  model:
    alias: ""
  runtime:
    storage:
      size: 10Gi

llm-services:
  litellm:
    enabled: true
```

The merged `agent-services` chart owns the Manager Deployment, Service, RBAC,
control Secret, Sandbox namespace, and exactly one selected SandboxTemplate and
SandboxWarmPool. `runc` omits `runtimeClassName` and is intended only for trusted
local development. gVisor and Kata default to RuntimeClasses named `gvisor` and
`kata`, which may be overridden.

Changing `warmPool.type` while claims exist is a migration, not an in-place
runtime switch. Drain or reset active workspaces, confirm their claims and warm
Sandboxes are gone, then upgrade the release and admit new workspaces.

### On-demand Python environments and storage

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
Otherwise publish durable outputs and reset/terminate the Workspace so its
replacement receives the new size. Reset, termination and logout delete the PVC,
including every environment and cache; suspend/resume and Pod replacement retain
it.

#### Python interpreters on demand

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

##### Download hosts, egress, mirrors and TLS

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

### On-demand R versions, packages and the build toolchain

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

#### Package repository, runtime downloads, egress and mirrors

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

### Office documents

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
[architecture reference](./architecture/agent-workspace.md#office-documents)
for formats and limits.

### Attachment size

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

### Mandatory migration from the split charts

Upgrading from the earlier `agent-manager` + `agent-runtime` charts to
`agent-services` is also a **drain/reset migration**. Legacy claim names and
managed-key names were user-scoped but not installation-scoped. The new Manager
intentionally does not adopt those resources, and Helm replaces the old
unhashed Template/WarmPool. Before upgrading:

1. Ask every user to publish durable results, then reset or log out through the
   old Manager. Do not manually delete a claim first: reset/logout revokes the
   legacy `magda-agent-workspace` managed key before deleting its claim and PVC.
2. Confirm no claimed legacy workspaces remain. Unclaimed old warm Sandboxes may
   remain until Helm removes the old pool during the upgrade:

   ```sh
   kubectl -n <sandbox-namespace> get sandboxclaims,sandboxes,pvc
   kubectl get sandboxclaims -A \
     -l '!agent.magda.io/installation-id'
   ```

3. If the old Manager cannot perform cleanup, use an administrator-issued system
   JWT with the trusted Authorization API private route to revoke each user's
   key named `magda-agent-workspace`, and only then remove that user's legacy
   claim/PVC. Never carry a raw legacy credential into the new runtime.
4. Upgrade Helm. Verify that exactly one installation-hashed Template/Pool is
   present, every new claim has `agent.magda.io/installation-id`, and no legacy
   managed keys, unscoped claims, claimed Sandboxes, or user PVCs remain. Users
   can then start clean installation-scoped workspaces.

With bundled LiteLLM enabled, its service URL and retained master-key Secret are
derived automatically. To use an external backend, set
`llm-services.litellm.enabled=false` and provide all of
`llm-services.backend.url`, `masterKeySecret.name`, and `masterKeySecret.key`.
Provider credentials remain confined to LiteLLM. The bundled chart reads an
optional provider credential from `providerSecret.name`/`providerSecret.key`
through the fixed internal environment name `LITELLM_PROVIDER_API_KEY`; leave
both Secret fields empty for a workload-identity or credential-free provider.
Bundled LiteLLM renders one route per served model, each with its own
`providerModel`; every route uses the one provider Secret, so all models must
be reachable with that credential (per-model credentials aren't supported yet).
With an external LiteLLM-compatible backend, list its aliases as models; an
entry then needs no `providerModel`:

```yaml
global:
  llmServices:
    defaultModel:
      alias: magda-agent-default
      providerModel: ""
    additionalModels:
      - alias: another-model
        contextWindow: 200000
        maxTokens: 32000
llm-services:
  litellm:
    enabled: false
  backend:
    url: https://llm.example
    masterKeySecret:
      name: external-litellm-key
      key: master-key
```

`backend.url` is the backend root (or deployment prefix), **without `/v1`**:
LLM Services appends `/v1/models`, `/v1/responses` or `/v1/chat/completions`.
Including `/v1` in the configured URL would duplicate that path segment.

MAGDA reads the backend's advertised model list when available for wildcard
coverage and the profile model picker; it cannot guarantee that an external
backend actually routes every configured alias. The operator is responsible for
that configuration. If the model list is unavailable, wildcard profiles fall
back to the configured allowlist. This deployment-wide allowlist remains an
independent restriction alongside per-user OPA model authorization.

### LLM access profiles and usage

**v8 behaviour change:** `agentWorkspace/access`
allows opening the Workspace; it no longer implies LLM invocation. Administrators
can call deployment-allowed models without a profile, but ordinary users need an
enabled, covering profile and an invoke grant. Deploying an LLM backend alone
does not grant model access. See the [release notes](./llm-services-release-notes.md)
and [current architecture](./architecture/llm-services.md).

#### Deploy the matching services and migrations

Keep LLM Services, Authorization API, OPA, web client, Gateway, Authorization DB
migrator and LLM Services DB migrator on the same feature revision. Enabling
`global.llmServices.enabled` includes both `llm-services` and `llm-services-db`.
The latter creates the component-owned `llm` database with profiles and the daily
usage ledger, using the existing combined-db or the configured external
PostgreSQL mapping. **No new PostgreSQL server, Redis or LiteLLM database is
required.** A dedicated instance is an explicit database-topology choice, not a
prerequisite. Include `llm` in database backup/restore and capacity planning.

Check the post-install/upgrade `llm-services-db-migrator` Job and the
Authorization DB migration `V2_6__llm_access_profiles.sql`. The former creates
`access_profiles` / `daily_model_usage`; the latter creates `llm/*` operations,
stock permissions and the unassigned **LLM Profile Managers** role. It extends
**Agent Workspace Users** only if that role still exists; it does not recreate a
deleted role, assign users, create a default access profile, or silently grant
LLM access to Authenticated Users. The chart supplies DB credentials through
Secrets and the standard PostgreSQL TLS configuration. Do not put credentials in
profile records or Helm examples.

`global.defaultAdminUserId` must identify the existing administrator used for
LLM Services' internal Auth API session. Callers' management decisions are made
first with their own sessions; this service credential must never be exposed to
the browser or Workspace. A local process without `DB_HOST` has only logging
settlement, unavailable profile/usage APIs, and is **not** a deployed quota setup.

The bundled backend is pinned to `ghcr.io/magda-io/litellm:v1.111.1` (LiteLLM
1.111.1). The provider-qualified route is the tested OpenAI Responses streaming
route through that backend. Claude on AWS Bedrock through the same Responses
route has passed LiteLLM-level checks (streaming with terminal usage, tool
calls, image input and every reasoning effort from `low` to `max`) and Workspace
turns with measured usage on GKE: see [Claude on AWS Bedrock](./agent-workspace-deployment/aws-bedrock-claude.md). Do not infer support for Chat or another provider/backend from
synthetic fixture tests or LiteLLM routing capability. Each additional route
needs separate compatibility checks, including terminal usage,
incomplete/cancelled streams and tools.

#### Set up access deliberately

1. As an administrator, assign **LLM Profile Managers** only to trusted central
   budget managers. They can manage and invoke every profile, read all usage and
   read org units; they cannot generally edit roles or user membership. Their
   invoke permission is still subject to profile limits.
2. Open **Settings → LLM Services → Access Profiles**, create a profile, choose
   explicit served aliases or **All available models (*)**, and set per-user,
   per-model daily/weekly/monthly limits. Blank means unlimited; `0` blocks new
   non-administrator requests. Wildcard includes aliases added by operators
   later, so choose it deliberately.
3. Grant access using one or more of:
   - **Agent Workspace Users** plus a Public profile: the stock role includes
     the exemption-capable invoke grant; Public is not anonymous access.
   - **Agent Workspace Users** plus a profile on the user's org unit or an
     ancestor: a Finance profile covers Finance and its descendant units, not
     Corporate above it or a sibling unit. A user without an org unit needs
     Public, role-based or unconstrained invoke access.
   - The profile's **Roles with access → Add role**: attach its managed invoke
     permission to an existing role. Individual users join that role through
     the normal Users administration UI. No managed role per profile or direct
     user grant is created.
4. **Authenticated Users is selectable: attaching it makes this profile
   available to everyone who can sign in**, including accounts created later. It
   does not grant profile-management rights. Anonymous Users is excluded because
   there is no individual authenticated identity to meter. Admin Users is
   excluded because attachment is pointless: administrators already have every
   deployment-allowed model without a profile or quota. Consider cost and
   audience before confirming this broad grant; the migration never makes it
   automatically.
5. Verify with an ordinary user, not only an administrator: eligible model list,
   one normal request, own usage, an unrelated/no-grant user, and exhausted-limit
   refusal. Administrators bypass profiles/quotas and cannot prove ordinary
   access was configured correctly. Users may open Workspace while model access
   is absent; the UI shows a no-access message rather than granting access.

Managers edit profiles centrally: owner/org-unit constraints and Public do not
grant management rights. Saving requires a revision; after `409`, reload rather
than overwriting someone else's change. Profile deletion removes its permission
from roles, never those roles or users, and retains usage history. An error can
follow an applied Auth API change, so inspect/retry rather than assuming nothing
changed. A missing managed permission is recreated on the next role attachment;
a conflicting permission with the recorded ID requires operator investigation,
not adoption by name.

#### Accounting configuration and monitoring

At the `magda-core` level (nest these under `magda.magda-core` for the local
umbrella):

```yaml
llm-services:
  decisionCacheSeconds: 30
  usage:
    timeZone: Australia/Sydney
    estimate:
      bytesPerToken: 5
      incompleteFactor: 0.25
      outputTokens: 4096
      outputTokensByModel: {}
  noAccessHelp:
    text: Contact your organisation's access administrator.
    url: https://example.org/request-access
```

`decisionCacheSeconds` accepts integers from 0 to 30; `0` disables the per-user
caller-access cache. Role/grant and org-unit changes can otherwise take the
configured TTL to apply. Profile
edits apply to later requests without that delay; running requests finish and
settle normally. Timezone controls request-start day, Monday-start week and
calendar-month accounting, including DST. Do not change it on live data without
a migration/reporting plan: old dates are not reinterpreted.

`noAccessHelp.text` is optional plain text up to 1,000 characters; its optional
URL must be absolute HTTP(S). Both are checked at service startup and served by
LLM Services, not read by the web-server chart. The browser supplies the default
contact-administrator message when no additional help is configured.

Metering has measured and estimated counters. The fallback settings live in the
[LLM Services chart values](../../deploy/helm/internal-charts/llm-services/values.yaml)
and [settlement implementation](../../magda-llm-services/src/metering/settlement.ts).
These example settings are the current **provisional budget-policy defaults**,
not measured token ratios or calibrated billing values. Estimated input uses
forwarded request bytes / 5; observed nonempty text/tool output bytes use the
same ratio, with no extra output amount added. Only when no nonempty visible
output is observed does the 4096-token output fallback (or per-alias override)
apply. Incomplete attempts multiply estimated input plus any fallback output by
0.25; observed visible output is never discounted. Valid final usage is always
measured unchanged, including incomplete/failed terminals. See the
[exact formula](./architecture/llm-services.md#metering-boundary).

Treat these as approximate soft-budget controls, not provider billing or a hard
cut-off. Validate their suitability for the deployment's request mix before
tuning them. A missing final usage snapshot is not zero usage. Visible text/tool
output does not account for all reasoning or background generation. Observer
caps bound memory; oversize events are still forwarded unchanged but can require
estimated settlement.

Monitor `llm-usage-settled` and critical `llm-usage-ledger-write-failed` events,
measured/estimated proportions, unknown/oversize observer outcomes and
`llm-usage-ledger-healthy-again`. Retain only safe metadata; do not collect
prompts, model output, tool arguments, request bodies, provider credentials or
session tokens as release evidence. A successful HTTP response alone does not
prove its ledger increment was committed.

Soft limits reserve nothing: concurrent requests, long streams and background
requests may overshoot. A settlement failure gates bounded calls in the affected
process until a rolled-back write probe succeeds; the gate is not a shared
multi-replica control, and writes are not retried after uncertain commits.
Unbounded profiles can bypass that write gate after a successful eligibility
read. Profiles and usage share the same `llm` database, so admission fails closed
on an unavailable eligibility/usage read even for an unbounded profile; an
unlimited budget does not bypass the database authority needed to prove access.
Administrators bypass quota admission and are still metered. Process crashes
before settlement can lose counts; there is no durable settlement queue or
repair/replay API. Do not zero daily rows as a workaround: usage is shared across
profiles and its history is retained.

The readiness endpoint checks database connectivity (`SELECT 1`), not write
health or accounting completeness. On `503 llm_usage_unavailable`, check database
connectivity/schema, migrator Jobs, client permissions and critical accounting
logs. A restored health probe lifts the gate but does not reconstruct missed
settlements. `403 llm_no_eligible_profile` means profile/grant/model coverage;
`429 llm_quota_exceeded` means every eligible profile is exhausted and sends
`x-should-retry: false`. Do not conflate these with provider `502` or retry quota
errors in a tight loop.

Use **My Usage** to inspect one's own totals, remaining and daily rows; **User
Usage** requires unconstrained `llm/usage/read`. The latter can show IDs even
when the viewer cannot read names/emails. Another user's remaining quota uses
that user's grants, not the viewer's administrator access. Daily API filters
`from` and `to` are inclusive local dates. Unlimited, exhausted and no eligible
profile are distinct; period figures belong to one selected profile and do not
stack limits from different profiles.

### Models

The models Magda serves are `global.llmServices.defaultModel` followed by
`global.llmServices.additionalModels`, each one entry of the same shape. The
default model is the Agent Workspace's model unless `agent-services.model`
selects another, and the deployment's default for other applications. API
clients name the model they call by its alias: LLM Services' OpenAI-compatible
endpoints require `model`. The list lives in
`global` because a Helm subchart sees only its own values and `global`: each
model is described once, and LLM Services, bundled LiteLLM and Agent Services
all render from it through shared helpers, so they can't disagree.
`defaultModel` is a map rather than the first item of one list, because Helm
merges maps but replaces lists whole: a single field of the default can be
overridden (`--set global.llmServices.defaultModel.reasoningEffort=high`), and
adding a model doesn't mean restating the default.

| Field | LLM Services | Bundled LiteLLM | Workspace (DSH), when selected |
| --- | --- | --- | --- |
| `alias` (unique) | allowlist entry | `model_name` | model id and default selection |
| `providerModel` | — | `litellm_params.model` | — |
| `providerParams` | — | other `litellm_params`, e.g. `aws_region_name` | — |
| `displayName` (empty: the alias) | — | — | model name in the Workspace |
| `contextWindow`, `maxTokens` | — | — | model limits; `maxTokens` must not exceed `contextWindow` |
| `imageInput` | — | — | model input (`text`, or `text` and `image`) |
| `reasoningEfforts` | — | maps `reasoningEffort` to its API value | the levels the model accepts, or `false` |
| `reasoningEffort` | — | `reasoning_effort`: the **mapped** value, omitted for `""` or a model that doesn't reason | effort for main turns |
| `auxiliaryReasoningEffort` | — | — | effort for session titles and context compaction |
| `qwenLocal` (unset: off) | — | — | the Qwen local-model support, below |

The stable public alias is `magda-agent-default`; changing only
`providerModel` changes the bundled backend route without changing DSH or LLM
Services clients. The default is GPT-6.1 Sol with a 1,050,000-token context
window, 128,000-token maximum output and `medium` reasoning. When selecting
another model, update `providerModel`, `contextWindow`, `maxTokens`,
`imageInput` and the reasoning fields to its capabilities. See the
[GPT-6.1 Sol model specification](https://developers.openai.com/api/docs/models/gpt-6.1-sol).

**Reasoning: what the model can do, and what the deployment wants.**

- `reasoningEfforts` is the model's capability: a map from a level (`off`,
  `minimal`, `low`, `medium`, `high`, `xhigh`, `max`) to the value sent to the
  API as `reasoning.effort`, or `false` for a model that doesn't reason. Unset,
  it's the default model's levels, `low` to `max`, each sent as its own name.
  A map you set replaces the default whole, so list every level the model
  accepts. The Workspace offers only the declared levels, labelled by level
  name, and refuses any other before sending a request.
- `off` needs an explicit value, such as `none`, and only works if the provider
  accepts a value that means off: some OpenAI models take `none`, some only
  `minimal`, and the default model takes neither.
- `reasoningEffort` is the model's default reasoning effort, also used for the
  Workspace agent's turns: a declared level, or `""` for the provider's
  default.
- `auxiliaryReasoningEffort` is the model's reasoning effort for the
  Workspace's session titles and context compaction: a declared level. `""`:
  the model's `reasoningEffort`. Unset (`null`): the Workspace's main-turn
  effort. When the Workspace's main-turn effort is the provider's default
  (`reasoningEffort: ""`), this must be empty or unset too: titles and
  compaction then also use the provider's default.
- There's no separate on/off switch: a model that doesn't reason is
  `reasoningEfforts: false`, and turning reasoning off for cost is
  `reasoningEffort: off` on a model that declares `off`.

| Situation | Config | Main turns | Titles and compaction |
| --- | --- | --- | --- |
| Reasoning model that can't turn reasoning off (default) | defaults | `medium` | `medium` |
| …with cheaper, faster titles | `auxiliaryReasoningEffort: low` | `medium` | `low` |
| Reasoning model that can turn reasoning off | add `off: none` to `reasoningEfforts`; set `reasoningEffort: off`, or `auxiliaryReasoningEffort: off` | as set (`none` for off) | as set |
| Leave it to the provider | `reasoningEffort: ""` | the provider's default | the provider's default |
| Model that doesn't reason | `reasoningEfforts: false`, `reasoningEffort: ""` | no reasoning, no levels offered | no reasoning |

Examples, as `global.llmServices.defaultModel` overrides (an entry in
`additionalModels` takes the same fields):

```yaml
# Cheaper, faster session titles and compaction.
auxiliaryReasoningEffort: low
```

```yaml
# A model that accepts `none`, with reasoning off for titles and compaction.
providerModel: openai/<model>
reasoningEfforts:
  off: none
  low: low
  medium: medium
  high: high
reasoningEffort: medium
auxiliaryReasoningEffort: off
```

```yaml
# Let the provider choose the effort.
reasoningEffort: ""
```

```yaml
# A model that doesn't reason.
providerModel: openai/<model>
reasoningEfforts: false
reasoningEffort: ""
```

```yaml
# A provider that spells a level differently: the Workspace shows "Low", the
# API receives "minimal".
reasoningEfforts:
  low: minimal
  high: high
reasoningEffort: low
```

Invalid combinations fail the render with a message naming the field: an
unknown field or level, a level without a value (including `off`), a map with
no level other than `off`, an effort the model doesn't declare, and an effort
on a model that doesn't reason.

`imageInput` declares whether the model accepts images. It is `false` by
default, so the agent sends text only and a text-only `providerModel` needs no
other change. With `true`, the agent can attach images, including its own
renders of the Office files it creates, and check their layout. Set it only for
a vision-capable model such as the default GPT-6.1 Sol: a text-only model
rejects a request with an image and the turn fails.

**Provider route parameters.** `providerParams` adds LiteLLM route parameters
(`litellm_params`) to the model's bundled LiteLLM route, for settings the other
fields don't cover. They go to LiteLLM only, not to LLM Services or the
Workspace. For example, an AWS Bedrock route names its region with
`aws_region_name`. Without it, LiteLLM takes the region from an ARN model id,
then `AWS_REGION_NAME` or `AWS_REGION`, then `us-west-2`. A Claude model on an
Australia-only inference profile then fails with "The provided model
identifier is invalid":

```yaml
# Claude on AWS Bedrock, Australia-only inference (ap-southeast-2). The
# provider Secret holds a Bedrock API key, which LiteLLM sends as a bearer
# token.
providerModel: bedrock/au.anthropic.claude-opus-5-5
providerParams:
  aws_region_name: ap-southeast-2
contextWindow: 1000000
maxTokens: 128000
imageInput: true
# Adaptive thinking, with Opus 5.5's effort levels (LiteLLM 1.111.1 or later;
# 1.83.14 sent a thinking setting the model rejects, #3979).
reasoningEfforts: {low: low, medium: medium, high: high, xhigh: xhigh, max: max}
reasoningEffort: medium
```

The chart sets `model`, `api_key` and `reasoning_effort` itself, so
`providerParams` can't. It also refuses anything that looks like a credential
(a key with a `key`, `secret`, `token`, `password` or `credential(s)` part):
provider credentials come only from `llm-services.litellm.providerSecret`.
`providerParams` needs a `providerModel`: with an external backend, configure
the route there. Like `providerModel`, it is the operator's responsibility
that LiteLLM accepts the parameters: they aren't checked against the
provider. For any model that can take minutes to send its first token (a
self-hosted model, or a very long prompt), add `keepalive_seconds: 15`: the
Workspace's requests otherwise fail after 120 to 300 seconds without data
(see "Keep the stream alive while the model reads", below).

**A Qwen model served locally (`qwenLocal`).** For a Qwen model that you
serve yourself, with [oMLX](https://github.com/jundot/omlx), llama.cpp's
`llama-server`, NInfer or TabbyAPI, set `qwenLocal` on its entry. The Workspace
then uses MAGDA's fork of the
[dsh-qwen38-local-qol](https://github.com/magda-io/dsh-qwen38-local-qol-fork)
plugin instead of its standard adapter, with the plugin's settings for these
models:

- thinking on for the agent's turns, with a hard **thinking budget** per level
  that the server enforces, so thinking leaves room in `maxTokens` for the
  answer or tool call;
- thinking **off** for session titles and context compaction, whatever
  `auxiliaryReasoningEffort` says;
- the plugin's **context compaction**: it compacts at `compactThresholdPct`
  of the context window, below a guard that keeps room for the next answer,
  shortens what the summary request sends (older reasoning, images, long tool
  results), and gives the summary an output cap that fits the window, refusing
  a summary that can't fit before the request is sent.

```yaml
# Qwen3.8 27B on oMLX, reached through bundled LiteLLM.
providerModel: openai/Qwen3.8-27B-oQ8e-mtp   # LiteLLM's OpenAI-compatible route
providerParams:
  api_base: http://<omlx-host>:8000/v1
  keepalive_seconds: 15            # LiteLLM keepalive while the model reads: see below
displayName: Qwen3.8 27B
contextWindow: 131072
maxTokens: 20480                   # at most 20971 at 80% of 131072: see below
imageInput: false
reasoningEfforts: {"off": none, low: low, medium: medium, xhigh: xhigh}   # quoted: YAML reads a bare off as false
reasoningEffort: medium
qwenLocal:
  dialect: omlx                    # omlx (default), llamacpp, ninfer or tabbyapi
  thinkingBudgets: {low: 2048, medium: 4096, xhigh: 8192}   # the defaults
  compactThresholdPct: 80          # default; 50 to 99
  summaryMaxTokens: 24576          # default: the summary's minimum output cap
  summarize:                       # what a summary request leaves out; the defaults:
    images: strip                  # strip (images as text) or keep
    keepTurns: 5                   # the last turns whose reasoning is kept; 0 keeps none
    toolChars: 2000                # longer tool results are cut; 0 cuts none
    capRatio: 0.75                 # the summary's output cap, relative to its input (0.1 to 2)
```

`qwenLocal: {}` takes every default, which are the plugin's own. The plugin's
levels are `off`, `low`, `medium` and `xhigh`, so `reasoningEfforts` may
declare only those, and the value of each is sent as the effort. The plugin
offers exactly the declared levels (`off` too, only if declared), and
`reasoningEffort` must be set to one of them. The chart renders a thinking
budget only for each declared level, and refuses a `thinkingBudgets` entry
for an undeclared one. Session titles and summaries run with thinking off
either way. Each thinking
budget must leave 8,192 tokens of `maxTokens` for the answer, and the larger of
`summaryMaxTokens` and `maxTokens`, plus 2,048, must be less than
`contextWindow`. Set `contextWindow` and `maxTokens` to what the server is
started with (oMLX's model settings), not the model's maximum: the plugin
works out when to compact and how long a summary may be from them. A summary
may ask for more output than `maxTokens`: at least `summaryMaxTokens`, and up
to `summarize.capRatio` times its own input (three quarters by default),
within the window. Keep the server's output limit (oMLX's
`max_tokens` setting) at or above `summaryMaxTokens`. oMLX 0.7.0rc1 accepted
a larger request than its setting, and summaries in our tests were about
4,000 tokens.

The plugin compacts at whichever comes first: `compactThresholdPct` of the
window, or the point that still leaves room for `maxTokens` plus a guard of a
quarter of it. Its settings page keeps `maxTokens` small enough for the
percentage to apply; without that page, the chart refuses a `maxTokens` whose
guarded room doesn't fit above the percentage, and names the largest that
does. With a 131,072-token window at 80%, that's 20,971; `maxTokens: 32768`
would move compaction to 90,112 tokens (69%), so use a lower percentage or a
larger window to keep it.

**Keep the stream alive while the model reads.** A local model sends nothing
until it has read the prompt, and a long session's prompt sometimes has to be
read again from the start: after compaction, after DSH trims old tool results,
and for the summary request itself, whose shortened copy of the conversation
isn't in the server's prompt cache. oMLX 0.7.0rc1 on Apple silicon read about
120 to 150 tokens a second for Qwen3.8 27B (8-bit), so reading 80,000 tokens
again took about 11 minutes. With no data for that long, the request fails:
DSH's HTTP client ends a response after 300 seconds without data, and LLM
Services after 120 seconds. oMLX sends keepalive chunks while it reads, but
LiteLLM doesn't pass them on, so turn on LiteLLM's own keepalive for the route
with `keepalive_seconds` in `providerParams`, as in the example above: LiteLLM
then sends an SSE comment every 15 seconds until the model answers. LLM
Services marks model responses `Cache-Control: no-transform` and streams
`X-Accel-Buffering: no`, so the Gateway's compression and nginx pass each
keepalive on at once instead of holding it in a buffer.

**When the model server is off.** For a route with `providerParams.api_base`,
LLM Services first checks that the server accepts a TCP connection (within 3
seconds; a result is trusted for 5 seconds; see `llm-services.providerCheck`).
If it doesn't, LLM Services
answers at once with "The model service is not available now. Please try
again later." (code `llm_model_unavailable`): as one error event in a stream,
which the Workspace shows as the turn's error, and as 503 otherwise. Nothing is
sent to LiteLLM or counted as usage. Without the check, LiteLLM retries for two
to four minutes and ends the stream with "Error processing stream start"
(#4027). The check shows the server is reachable, not that the model is ready,
and a request in the first few seconds after the server stops can still take
LiteLLM's slow path. Routes without an `api_base` (hosted providers) and an
external backend aren't checked.

**Summaries and the prompt cache.** By default the plugin shortens the copy
of the conversation that a summary request sends (`summarize` above, upstream's
defaults). The server hasn't seen that copy, so it reads all of it. With
`summarize: {keepTurns: 1000, toolChars: 0}` the request repeats the
conversation as it was sent, and a server with a prompt cache, such as oMLX,
reads most of it from the cache. With oMLX 0.7.0rc1 and Qwen3.8 27B (8-bit),
a shortened summary request of 46,789 tokens took 6 minutes 42 seconds. A
full one of 56,702 tokens took 4 minutes 17 seconds, most of it spent
writing the 4,000-token summary, and its summary kept more of the detail
(every model result, not only the headline figures). The cost is a larger
request: the plugin refuses a summary whose request leaves less of the window
than the summary's output cap, so leave `summarize` at its defaults for a
small window or a high `compactThresholdPct`. The Workspace's Compact command
(`/compact`) is a single request that answers only once the summary is
written. Agent Manager waits up to `agent-services.runtimeIdleTimeoutSeconds`
(default 1800, 30 minutes) for it. If the Workspace hasn't answered within
15 seconds (`agent-services.runtimeCommandKeepaliveSeconds`), Agent Manager
starts the answer and sends a space at that interval until it has (#4034), so a proxy in front of MAGDA that ends requests
sending nothing for a minute or two doesn't cut the command off. A proxy that
limits a request's total time must still allow as long as the summary takes.
Automatic compaction runs inside a turn and isn't affected.

The requests still go through LLM Services and its access checks and
metering, as Chat Completions (`/api/v0/llm/v1/chat/completions`), with the
user's Workspace credential. Through bundled LiteLLM's OpenAI-compatible route
(`openai/<model>`), the plugin's `chat_template_kwargs`, `thinking_budget` and
`reasoning_effort`, and the model's `reasoning_content` in both directions,
reach the server and come back unchanged. LiteLLM also sends the model's
mapped `reasoningEffort` when a request has none; a server that honours
`enable_thinking: false` (oMLX 0.7.0rc1 does) still answers titles and
summaries without thinking. Images reach the model only with `imageInput:
true`.

**Checked on a deployed site** (#3997): Qwen3.8 27B (`Qwen3.8-27B-oQ8e-mtp`,
8-bit) on oMLX 0.7.0rc1 on Apple silicon, reached over a private network by
bundled LiteLLM 1.111.1 through the `openai/` route, with the values above and
`summarize: {keepTurns: 1000, toolChars: 0}`. Workspaces ran under gVisor and
called the site through its in-cluster ingress (see
[Workspace network access](#workspace-network-access)).

- **Authentication:** oMLX's API key, in `llm-services.litellm.providerSecret`.
  oMLX answers 401 without it, LiteLLM sends it as a bearer token, and the
  Workspace network policy keeps Workspaces off the model server's address.
- **An ordinary user's task:** a non-administrator with a covering profile
  asked for a catalogue dataset to be found, downloaded and analysed. The agent
  used `mgd` to search the catalogue and download a CSV, analysed it with
  pandas, and answered in 19 steps over about 11 minutes. My Usage showed
  662,464 measured tokens (654,490 input; the Workspace reported a 95% prompt
  cache hit) and none estimated.
- **Streaming and usage** through the site's LLM route: each stream ended with
  `finish_reason: stop` and usage, including reasoning tokens.
- **Two requests at once:** two 11,260-token prompts streamed in parallel
  through the site's public URL; each had its first token after about 108
  seconds and completed. LiteLLM's keepalives held the connection open through
  the proxy in front of the site meanwhile.
- **`/compact` behind a proxy:** a proxy in front of the site that ends
  requests sending nothing after about two minutes cut the Compact command off
  ("This operation was aborted"); Agent Manager now keeps the command's answer
  alive (#4034), and the command answered after 189 seconds through the same
  proxy. Automatic compaction isn't affected.
- **Automatic compaction:** at the threshold, DSH first clears old tool
  results, and writes a summary only if that isn't enough. A turn that printed
  500 CSV lines took a session to 92%; clearing the earlier tool results alone
  brought it to 34%, and the agent read again what it needed. After a pasted
  69,000-token message took the session to 91%, the next turn compacted before
  its first step: the summary request (47,718 tokens in, 1,910 out) took about
  6 minutes, then the turn read the compacted 76,004-token prompt in about 8.5
  minutes and answered. The summary kept the earlier turns' facts (the dataset,
  the file, its shape and the statistic reported), both requests were measured,
  and the Workspace's Trajectory view showed the checkpoint. The threshold is
  checked before each step against the previous request, so one large tool
  result or message can take a request past it (here to 91% of the window)
  before compaction runs.
- **Cancelled streams:** Stop during a Workspace turn ended it at once, the
  next turn answered within 30 seconds, and My Usage counted the stopped
  request once, as estimated (3,300 tokens). A stream through the site's LLM
  route that the client closed after 40 chunks was also counted once as
  estimated (reason `interrupted`), within 15 seconds. LLM Services, LiteLLM
  and Agent Manager logged no errors.
- **Thinking budgets:** the plugin's `thinking_budget` reaches oMLX through
  LLM Services and LiteLLM: with a budget of 300, a request reasoned for 250
  tokens (734 without one), and usage reported the reasoning tokens. In the
  Workspace at `medium` (4,096), a long hand calculation stopped thinking after
  about two minutes, in line with the budget at the 28 tokens a second
  measured, and the model carried on working in its answer.
- **Model server down:** a turn failed only after LiteLLM's retries, about two
  to four minutes, with "Error processing stream start". LLM Services now
  checks the server first and answers within seconds (#4027, see above).

Other models are unaffected: without `qwenLocal`, the Workspace's adapter,
agent preset and compaction are DSH's. With it, only the `standard` agent
preset (the default) uses the plugin's compaction; the plugin has no Settings
page in the Workspace, and the user can't change its settings. See
[Qwen models served locally](./architecture/agent-workspace.md#qwen-models-served-locally-3998)
for what the plugin does and how MAGDA integrates it.

**The Workspace's model.** `agent-services.model` selects one of the served
models by `alias` (empty: the default model). It can also choose the
Workspace's efforts, but not what the model can do, which comes only from the
model's entry:

```yaml
global:
  llmServices:
    additionalModels:
      - alias: magda-coder
        providerModel: openai/<model>
        displayName: Magda Coder
        contextWindow: 400000
        maxTokens: 64000
        imageInput: true
        reasoningEfforts: {low: low, medium: medium, high: high}
        reasoningEffort: medium      # the model's default effort
agent-services:
  model:
    alias: magda-coder
    reasoningEffort: high            # empty or unset (null): the entry's reasoningEffort
    auxiliaryReasoningEffort: low    # unset (null): the entry's, else the line above
```

Other applications keep using the default model. The Workspace's title and
compaction effort is `agent-services.model.auxiliaryReasoningEffort` if set
(empty: the entry's `reasoningEffort`), else the entry's
`auxiliaryReasoningEffort` if set (not `null`; empty: the entry's
`reasoningEffort`), else the Workspace's main-turn effort. An alias that isn't served, an effort the model doesn't
declare, or any other field fails the render.

**When a change applies.** The model config reaches each Workspace as one
non-secret Pod env value, `MAGDA_LLM_MODEL_CONFIG`; the per-user bootstrap on
the PVC holds only credentials and base URLs.

- LLM Services and bundled LiteLLM pick up a change on the next rollout.
- Unclaimed warm Sandboxes are replaced as soon as the SandboxTemplate changes
  (the warm pool's `Recreate` update strategy), so new Workspaces start with
  the current config.
- A claimed Sandbox keeps its own copy of the Pod template. The Agent Manager
  writes the current config into it each time the Workspace resumes, so a
  running Workspace picks up a change after it next suspends and resumes
  (`idleSuspendSeconds` after the user leaves). No reset is needed.
- A claimed Sandbox also keeps its runtime image: a Workspace moves to a new
  runtime image when it's reset.

## Scoped DSH Content Security Policy

The managed DSH Web app currently requires
`script-src 'self' 'unsafe-inline' 'unsafe-eval'`. **Do not relax Magda's
global CSP to accommodate DSH.** The Gateway Helm ConfigMap adds a
`helmetPerPath` policy for exactly the managed
`/api/v0/agent/runtime` mount, including descendant DSH requests, leaving
unrelated Magda routes under their existing stricter `script-src 'self'`
policy. The exception is an MVP compatibility constraint, **not** a desirable
general security setting.

When changing the Gateway mount or CSP configuration, verify the generated
policy and request-level behaviour: the DSH route works with its required
scripts, an ordinary Magda page retains the strict policy, and a near-match
or sibling prefix does not inherit the relaxed directives. See
[the E2E procedure](./e2e-test-cases/agent-workspace.md) and #3846.
Long-term removal of `unsafe-inline`/`unsafe-eval` depends on upstream DSH
compatibility improvements.

## Deployment

### Prerequisites

1. A Kubernetes cluster with an ingress controller and a working Magda release.
   Magda's ingress chart targets the F5 NGINX Ingress Controller by default
   (`ingress.controller: f5-nginx`); see the
   [F5 NGINX guide](./agent-workspace-deployment/f5-nginx-ingress.md) for the
   controller settings the Workspace needs, and for moving an install off the
   retired community ingress-nginx controller.
2. Kubernetes Agent Sandbox v1.0.4 installed cluster-wide:

   ```sh
   kubectl apply --server-side -f \
     https://github.com/kubernetes-sigs/agent-sandbox/releases/download/v1.0.4/sandbox-with-extensions.yaml
   kubectl -n agent-sandbox-system rollout status deploy --timeout=300s
   ```

   KAS remains a cluster prerequisite, not a Magda Helm dependency. An
   `agent-services` pre-install/pre-upgrade hook checks the expected v1beta1 APIs
   and the selected gVisor/Kata RuntimeClass. The hook runs only during a real
   installation, so offline `helm lint` and `helm template` continue to work.

3. A Magda authentication plugin or another way to establish a user session,
   and a role assignment granting `agentWorkspace/access` to Workspace users
   (administrators already have it). Ordinary users also need an enabled,
   covering LLM profile and invoke grant; follow [Set up access deliberately](#set-up-access-deliberately).
   `magda-auth-internal` is not a dependency of `magda-core`.
4. Matching images for Agent Manager, Agent Runtime, LLM Services, Authorization
   API and OPA, Gateway, Web Server, and both the Authorization DB and LLM Services
   DB migrators published to a registry accessible by the cluster.
5. A provider API key stored outside Helm values:

   ```sh
   kubectl -n <magda-namespace> create secret generic litellm-provider \
     --from-literal=api-key="$OPENAI_API_KEY" \
     --dry-run=client -o yaml | kubectl apply -f -
   ```

### Build local images

From the repository root, the following commands build the new services. Use
organisation-specific image names/tags for a shared registry:

```sh
(
  cd magda-agent-manager
  yarn build
  ../node_modules/.bin/create-docker-context-for-node-component \
    --build --tag localhost:5000/magda-agent-manager:latest --local
)
(
  cd magda-llm-services
  yarn build
  ../node_modules/.bin/create-docker-context-for-node-component \
    --build --tag localhost:5000/magda-llm-services:latest --local
)
(
  # prepare-docker builds the bundled mgd CLI and runs the runtime tests.
  cd magda-agent-runtime
  yarn prepare-docker
  ../node_modules/.bin/create-docker-context-for-node-component \
    --build --tag localhost:5000/magda-agent-runtime:latest --local
)
```

These commands build into the local Docker daemon without pushing. The
packages' `docker-build-local` scripts also `--push`, which fails unless a
registry is listening on `localhost:5000`.

Build the changed existing components using the repository's standard component
builder, including `magda-authorization-api`, `magda-opa`, `magda-gateway`,
`magda-storage-api`, `magda-web-server`, `magda-migrator-authorization-db`,
`magda-migrator-llm-services-db` (the LLM Services database, #3838) and
`magda-migrator-registry-aspects` (its post-install/upgrade Job registers
the Agent Skill aspect definitions). The Minikube profile expects each as
`localhost:5000/<component>:latest`.

### Minikube-specific setup

The reproducible local E2E profile lives in
[`deploy/helm/agent-workspace-minikube.yml`](../../deploy/helm/agent-workspace-minikube.yml)
and targets the **`deploy/helm/local-deployment`** umbrella. The dependency
hierarchy is `local-deployment → magda → magda-core`; therefore
component overrides, including `agent-services`, `llm-services`, Gateway,
Ingress, and image overrides, belong under `magda.magda-core`. Helm `global`
settings remain at the overlay's top level. This differs from applying a values
file directly to `magda-core`. Do not interchange those profiles.

The `local-deployment` chart also includes the local authentication-plugin
dependency, so the standard E2E path does **not** install
`magda-auth-internal` a second time. Ensure the internal plugin is enabled and
Gateway discovers it as part of the rendered umbrella deployment.

The profile sets `tags.all: false` and allowlists the components it needs.
Helm enables a chart when **any** of its tags is true, so `all: true` cannot be
narrowed by setting individual component tags to `false`. The allowlist keeps
the core services, dataset search (used by the `mgd` read checks) and the
internal auth plugin, and leaves connectors, minions, URL processors,
semantic indexers and the other auth plugins disabled.

When converting an existing pre-release development cluster to this profile:

- `helm uninstall` any separately installed `magda-auth-internal` release
  first; the umbrella now owns that workload.
- Reset an Authorization DB that applied the earlier unreleased
  `V2_4__agent_skills.sql`/`V2_5__agent_workspace_access.sql` migrations.
  They are replaced by `V2_4__agent_workspace_and_skills.sql`, and Flyway
  rejects the changed `2.4` checksum. Pre-release state is not migrated.
- An Authorization DB that applied an earlier revision of
  `V2_4__agent_workspace_and_skills.sql` (with hardcoded resource and
  operation IDs) also fails Flyway validation with a `2.4` checksum mismatch.
  That revision creates the same authorization rows, so a disposable
  development database can either be reset or repaired. Before repairing,
  verify that the applied `2.4` entry is the consolidated migration, that its
  authorization rows match a fresh install, and that `flyway info` shows no
  other discrepancy (failed, missing or pending migrations). Run
  `flyway repair` from the migrator image with the same `-locations`,
  placeholders and `-ignoreMigrationPatterns` as `migrate`, inspect the
  actions it reports, then run `flyway validate`. `repair` can also align
  descriptions and types, remove failed entries and mark missing migrations
  as deleted; in this scenario the only expected action is realigning the
  `2.4` checksum. Anything else means the database is not in the expected
  state, so reset it instead.

The supplied values expect local `localhost:5000/*:latest` images loaded into
Minikube. For each required local image:

```sh
minikube -p <profile> image load localhost:5000/<image>:latest
```

The profile expects the F5 NGINX Ingress Controller on the Minikube node's
ports 80 and 443, with IngressClass `nginx`, snippets enabled (the upload route
streams) and a self-signed `magda.test` certificate as its wildcard certificate
(the profile's Ingress uses `useDefaultCertificate`). Don't enable Minikube's
`ingress` addon: it installs the retired community ingress-nginx on the same
ports (`minikube addons disable ingress` if it's on).

```sh
kubectl create namespace nginx-ingress --dry-run=client -o yaml | kubectl apply -f -
openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj /CN=magda.test \
  -addext subjectAltName=DNS:magda.test \
  -keyout /tmp/magda-test.key -out /tmp/magda-test.crt
kubectl -n nginx-ingress create secret tls magda-test-tls \
  --cert=/tmp/magda-test.crt --key=/tmp/magda-test.key \
  --dry-run=client -o yaml | kubectl apply -f -
helm repo add nginx-stable https://helm.nginx.com/stable
helm upgrade --install nginx-ingress nginx-stable/nginx-ingress \
  --namespace nginx-ingress --version 2.9.1 \
  --set controller.enableSnippets=true \
  --set controller.hostPort.enable=true \
  --set controller.service.type=NodePort \
  --set controller.wildcardTLS.secret=nginx-ingress/magda-test-tls \
  --wait
```

Create the Sandbox namespace and trust the local ingress certificate:

```sh
kubectl create namespace magda-agent --dry-run=client -o yaml | kubectl apply -f -
INGRESS_IP=$(kubectl -n nginx-ingress get svc nginx-ingress-controller \
  -o jsonpath='{.spec.clusterIP}')
kubectl -n nginx-ingress get secret magda-test-tls \
  -o jsonpath='{.data.tls\.crt}' | base64 --decode >/tmp/magda-agent-ca.crt
kubectl -n magda-agent create secret generic magda-agent-trusted-ca \
  --from-file=ca.crt=/tmp/magda-agent-ca.crt \
  --dry-run=client -o yaml | kubectl apply -f -
```

The copied certificate must be the one the controller serves for `magda.test`:
F5 refuses TLS for a host whose Ingress has no Secret unless it has a wildcard
certificate. Alternatively, configure the Ingress TLS Secret in the Magda
release namespace.

Generate the cluster-specific override using the **umbrella nesting**. Do not
commit the ephemeral Service IP:

```sh
cat >/tmp/agent-workspace-ingress-values.yaml <<EOF
magda:
  magda-core:
    agent-services:
      runtime:
        hostAliases:
          - ip: ${INGRESS_IP}
            hostnames: [magda.test]
        externalPrivateCidrs: [${INGRESS_IP}/32]
        externalPrivatePorts: [443]
EOF
```

Refresh all vendored local chart dependencies, including the internal charts'
own dependencies, from the repository root, then deploy the local umbrella.
Running only `helm dependency update` on `magda-core`, `magda` and
`local-deployment` is not sufficient on a fresh checkout:

```sh
helm repo add magda-io https://charts.magda.io
yarn update-all-charts
helm upgrade --install magda deploy/helm/local-deployment \
  --namespace magda --create-namespace \
  -f deploy/helm/agent-workspace-minikube.yml \
  -f /tmp/agent-workspace-ingress-values.yaml \
  --timeout 15m

# After the post-install/post-upgrade migration hooks have completed:
kubectl -n magda rollout status deployment/llm-services --timeout=5m
kubectl -n magda rollout status deployment/litellm --timeout=5m
kubectl -n magda rollout status deployment/authorization-api --timeout=5m
kubectl -n magda rollout status deployment/gateway --timeout=5m
kubectl -n magda rollout status deployment/web --timeout=5m
kubectl -n magda rollout status deployment/agent-manager --timeout=5m
```

Do not add `--wait` or `--wait-for-jobs` to this install command. The database
migrators run as post-install/post-upgrade hooks, while service readiness depends
on their schema and client login. Waiting for application readiness before those
hooks run can deadlock a fresh installation. Helm waits for hook Jobs to finish
without `--wait`; check application readiness afterward as shown above.

Use the browser at `https://magda.test:18443` after configuring your local
ingress port mapping and hosts entry. Verify `/auth/plugins` lists the internal
plugin as part of the same release. Do not install it separately over the
umbrella-owned workload. See the [E2E test procedure](./e2e-test-cases/agent-workspace.md)
for browser, runc/gVisor, lifecycle, skills, TLS and access-control checks.

For a standalone `magda-core` deployment or a custom parent chart, use values
with the corresponding chart hierarchy instead; this Minikube overlay is not
automatically portable to those charts.

### Production deployment

Use the same values through the normal Magda umbrella or deployment repository,
with these differences:

- publish versioned images and configure the standard global image registry and
  pull secrets;
- use a real external hostname and trusted TLS certificate;
- decide how Workspaces reach the site and what they must not reach (see
  [Workspace network access](#workspace-network-access));
- provision `litellm-provider` through the platform secret manager;
- select a qualified gVisor or Kata RuntimeClass and size the one selected warm
  pool and its PVCs (`runc` is trusted local-development only);
- set permanent-delete and idle-suspension inactivity values for the
  organisation's policy;
- include the Authorization DB migration before starting the updated
  Authorization API; and
- retain `global.agentWorkspace.enabled=false` until all dependencies, secrets,
  and security qualification checks are ready.

### Workspace network access

Each Workspace's NetworkPolicy (one per SandboxTemplate, rendered from
`agent-services/templates/runtime.yaml`) allows only this traffic:

| Direction | Allowed                                                                                                                                                 | Set by                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| In        | Agent Manager Pods of the release, TCP 3080                                                                                                             | fixed                                                      |
| Out       | kube-dns, UDP and TCP 53                                                                                                                                | fixed                                                      |
| Out       | the ingress controller's Pods, TCP 80 and 443                                                                                                           | `agent-services.ingressController`                         |
| Out       | each `runtime.externalPrivateCidrs` entry, on every `runtime.externalPrivatePorts` port (default 80 and 443)                                            | `runtime.externalPrivateCidrs`, `runtime.externalPrivatePorts` |
| Out       | any other address, except 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16 and `runtime.deniedCidrs` | `runtime.deniedCidrs`                                      |

**How Workspaces reach the site.** A Workspace calls the site's external URL
(`global.externalUrl`) for the MAGDA API (`mgd`) and for the model (LLM
Services). Either:

- leave it to cluster DNS, when the external name leads to a load balancer whose
  traffic kube-proxy sends to the ingress controller's Pods; or
- keep it inside the cluster: map the site's hostname to the ingress controller
  Service's ClusterIP with `runtime.hostAliases`, and allow that address in
  `runtime.externalPrivateCidrs` (`<ClusterIP>/32`) with
  `runtime.externalPrivatePorts: [443]`. Do this when a proxy or CDN sits in
  front of the site: these requests then don't meet its idle timeouts or its
  bot and access rules, and prompts don't leave the cluster. If the controller's
  certificate isn't publicly trusted, put its CA in `runtime.trustedCaSecret`.
  A running Workspace keeps the `hostAliases` it started with until it is
  suspended and resumed.

The ports in `runtime.externalPrivatePorts` apply to every
`runtime.externalPrivateCidrs` entry, including a private package mirror.

**What to deny.** The last rule treats every address outside the private ranges
as the internet. Add to `runtime.deniedCidrs`:

- a public control-plane endpoint, as an exact `/32`;
- the nodes' own addresses when they are public-range: anything published on a
  node address (SSH, a Kubernetes API published on a host port) is otherwise
  reachable;
- an internal network that uses public-range addresses (for example, one
  reached over a VPN): deny all of it. A model server there is still reached by
  the bundled LiteLLM, which isn't under this policy; Workspaces reach models
  only through LLM Services.

Don't add the Service ClusterIP range (see the GKE notes below).

Values that describe a private network, such as internal addresses and the model
server's `providerParams.api_base`, don't belong in a public repository: keep
them in a separate values file that the deployment pipeline passes from its
secret store (e.g. a CI file variable) after the site's values file.

Then run the NetworkPolicy matrix in
[NetworkPolicy is a hard functional prerequisite](#networkpolicy-is-a-hard-functional-prerequisite),
including the denied addresses above.

### GKE alpha reference profile

The GKE work in [PR #3852](https://github.com/magda-io/magda/pull/3852)
provides real interoperability evidence for GKE Standard, a dedicated GKE
Sandbox/gVisor node pool, KAS v1.0.4, a regional L4 passthrough NLB terminating
TLS at community ingress-nginx, HTTPS/WSS, and PD CSI provision/remount/reclaim.
It also found the CSI ownership issue addressed by
`fsGroupChangePolicy: OnRootMismatch`.

It did **not** qualify the integrated Magda Gateway/auth/logout path, real
LiteLLM/provider access, effective GKE NetworkPolicy enforcement, Workload
Identity isolation, warm pools greater than zero, multiple users, HA,
multi-zone operation, node upgrades, cert-manager, or native GCE L7/Gateway API.
The supplied [`deploy/helm/agent-workspace-gke-magda-core.yml`](../../deploy/helm/agent-workspace-gke-magda-core.yml) is therefore an **alpha reference
profile**, not a qualified production profile. Do not claim GKE production or
security qualification until the functional gates below pass.

#### Cluster and gVisor prerequisites

For a step-by-step version, including enabling Calico on an existing cluster
and the chart values that depend on the cluster, see
[Agent Workspace on GKE](./agent-workspace-deployment/gke.md).

Use GKE Standard with NetworkPolicy enforcement provided by **GKE Dataplane V2**
(preferably selected at cluster creation with `--enable-dataplane-v2`) or a
separately qualified Calico configuration. Create a dedicated, non-default
COS_CONTAINERD node pool with `--sandbox type=gvisor`; production Sandbox nodes
must not be Spot/preemptible. Keep ordinary system workloads on a non-Sandbox
pool. Verify the GKE-managed `gvisor` RuntimeClass and its
`sandbox.gke.io/runtime=gvisor` scheduling requirements:

```sh
gcloud container clusters describe "$CLUSTER" --location "$LOCATION" \
  --format='yaml(datapathProvider,networkPolicy,workloadIdentityConfig)'
gcloud container node-pools list --cluster "$CLUSTER" --location "$LOCATION"
kubectl get runtimeclass gvisor -o yaml
kubectl get apiservice | grep agents.x-k8s.io
```

KAS v1.0.4 remains an external prerequisite. `pods/exec` must work because Agent
Manager uses it for the one-time launch-token/bootstrap hand-off. GKE gVisor does
not support `kubectl port-forward`, but this architecture does not depend on it.
Published runtime images must include amd64 and be pullable from Artifact
Registry by the nodes or configured image pull secrets.

#### NetworkPolicy is a hard functional prerequisite

Creating or listing NetworkPolicy objects does **not** demonstrate enforcement.
The #3852 cluster accepted KAS-managed policies while an unauthorized Pod could
reach DSH and the Sandbox could reach private services and the control-plane
endpoint. The Helm KAS preflight intentionally checks APIs and RuntimeClass only;
it cannot prove dataplane behavior.

Before enabling Agent Workspace for untrusted workloads, run a disposable traffic
matrix and retain the evidence:

1. confirm Agent Manager can reach the claimed Sandbox Service on TCP 3080;
2. confirm ordinary probe Pods in both the Magda and Sandbox namespaces, without
   the allowed labels, time out when connecting to Sandbox TCP 3080;
3. from the Sandbox, confirm kube-dns, the configured external Magda HTTPS
   endpoint, and an approved public HTTPS endpoint work;
4. from the Sandbox, confirm direct Agent Manager, Registry, Authorization,
   PostgreSQL and other Sandbox ClusterIPs, every private or public
   Kubernetes/control-plane endpoint, and `169.254.169.254` time out; public
   control-plane addresses must be added as exact `/32` entries in
   `agent-services.runtime.deniedCidrs`;
5. repeat after suspend/resume and Sandbox Pod replacement.

Any forbidden successful connection fails qualification. If enforcement cannot be
verified, leave Agent Workspace disabled.

Two settings that the first GKE run with Calico and a non-default ingress
controller got wrong ([GKE qualification investigation](../investigations/v8-agent-workspace-gke-qualification.md)):

- **Don't add the Service ClusterIP range to `agent-services.runtime.deniedCidrs`**,
  even when GKE allocated it from public-looking space. Calico can match egress
  on a Service's ClusterIP as well as on the Pod IP behind it, so denying the
  range blocks DNS through kube-dns' ClusterIP. Other Services stay closed,
  because their Pod IPs are private.
- **Point `agent-services.ingressController` at your controller.** A Sandbox
  reaches Magda through the external URL, which kube-proxy sends straight to the
  controller's Pods; the policy allows them only by this namespace and these
  Pod labels, which default to the F5 NGINX chart's (namespace `nginx-ingress`,
  `app.kubernetes.io/name: nginx-ingress`). For another namespace or
  controller, set its namespace and labels, which replace the default labels. The authoritative intended matrix is in
`agent-services/templates/runtime.yaml`; the executable procedure is in the
Agent Workspace end-to-end test document.

#### Sandbox Kubernetes and Google Cloud identity

Every Sandbox Pod uses a dedicated installation-scoped Kubernetes ServiceAccount
in the Sandbox namespace. It has no RoleBinding or ClusterRoleBinding, no Google
IAM binding, and `automountServiceAccountToken: false`. Agent Manager has a
separate KSA and Kubernetes RBAC; never reuse that identity for a Sandbox.

On GKE, `automountServiceAccountToken: false` prevents a projected Kubernetes
credential but does **not** make the GKE metadata server inaccessible. PR #3852
received HTTP 200 from the Workload Identity token endpoint; obtaining a token
alone does not prove that the identity has useful IAM permissions. Operators must:

- inspect the Pod `serviceAccountName` and KSA annotations and confirm Kubernetes
  API authorization is denied;
- audit direct IAM bindings for the Sandbox KSA and broader Workload Identity
  Federation grants to namespace or pool-wide `principalSet` principals;
- grant neither `roles/iam.workloadIdentityUser` nor Google resource roles to the
  Sandbox identity by default; and
- identify the metadata identity, audit its effective permissions, and verify
  access to unrelated Google Cloud resources is denied.

Metadata-server blocking through NetworkPolicy remains unverified until tested on
an enforcing GKE dataplane. If the identity has unintended permissions or the
required isolation cannot be established, do not enable Agent Workspace.

#### Ingress controller, IngressClass and external load balancer

Use the F5 NGINX Ingress Controller with Magda's ingress chart, as the
[F5 NGINX guide](./agent-workspace-deployment/f5-nginx-ingress.md) describes:
two replicas with a PDB and a `preStop` sleep, snippets for the streaming upload
route, and `agent-services.ingressController` matching its Pods. Check which
controller owns the class you name in `ingress.ingressClass`:

```sh
kubectl get ingressclass <class> -o jsonpath='{.spec.controller}{"\n"}'
```

The result must be `nginx.org/ingress-controller`. Don't assume a class named
`nginx` is F5's: community ingress-nginx also uses that name, and with
`k8s.io/ingress-nginx` the chart's F5 Ingresses get none of their settings.

The GKE runs used one `LoadBalancer` Service with TLS at the controller. An L4
passthrough NLB (`cloud.google.com/l4-rbs: "enabled"`, set when the Service is
created; adding it later doesn't migrate a legacy target-pool load balancer)
has no HTTP timeout of its own; the chart's 3600 s timeouts on the Workspace
routes keep quiet DSH sockets open past nginx's 60 s default. Test a quiet
socket beyond 60 seconds and the selected operational window, streaming, and
browser reconnect after Gateway/Manager restart and a controller reload; DSH
must reconnect after a controller restart. Native GCE L7 Ingress/BackendConfig
and Gateway API remain outside this alpha profile.

> **Community ingress-nginx is retired.** Its final release, v1.15.1/chart
> 4.15.1 (March 2026), receives no future fixes. The PoC evidence above for it
> stays useful only as a frozen alpha path; `ingress.controller: ingress-nginx`
> keeps the chart's ingress-nginx rendering for installs that haven't moved yet.
> Move with the guide's
> [migration steps](./agent-workspace-deployment/f5-nginx-ingress.md#move-an-existing-install-from-ingress-nginx).

#### Persistent storage

The tested GKE profile explicitly selects `standard-rwo`: PD CSI
(`pd.csi.storage.gke.io`), ReadWriteOnce, `WaitForFirstConsumer`, and reclaim
policy `Delete`. Zonal PD pins the Sandbox to one zone; regional/multi-zone
storage, capacity, performance, and backup policy remain operator decisions and
are not qualified. Workspaces remain temporary.

Verify a marker file, DSH session, and credential mode before and after
suspend/resume and Pod deletion. The same PVC must survive and the credential
must remain mode 0600. Deleting the claim must remove Sandbox, Pod, Service, PVC,
PV, and GCE disk. A StorageClass with reclaim policy `Retain` requires explicit
operator cleanup and does not satisfy the automatic deletion claim.

### Basic smoke verification

After deployment, set `MAGDA_NAMESPACE` to the Helm release namespace and
`SANDBOX_NAMESPACE` to the rendered Sandbox namespace. The named Minikube overlay
uses `magda` / `magda-agent`; without an explicit
`global.agentWorkspace.sandboxNamespace`, the default is
`<release-namespace>-agents` (with collision-safe truncation for long names).

```sh
kubectl -n "${MAGDA_NAMESPACE:?}" rollout status deploy/agent-manager
kubectl -n "${MAGDA_NAMESPACE:?}" rollout status deploy/llm-services
kubectl -n "${MAGDA_NAMESPACE:?}" rollout status deploy/litellm
kubectl -n "${SANDBOX_NAMESPACE:?}" get sandboxclaims,sandboxes,pods
```

For the ordinary-user check, complete [Set up access deliberately](#set-up-access-deliberately):
assign **Agent Workspace Users** plus an enabled Public/audience profile covering
the model, or another eligible invoke grant. The Workspace role alone is not
sufficient. Log in as that user, open **Settings → Agent Workspace**, start the
workspace, and wait for `READY`. Verify the managed DSH UI, a real model/tool
response through `/api/v0/llm/v1/responses`, `mgd auth status`, a Registry read,
and destructive cleanup of the claim and managed key. An administrator can run a
separate connectivity smoke, but its profile/quota bypass does not prove the
ordinary user's model access works.

This smoke test is not a GKE security qualification. The full lifecycle test and
mandatory GKE qualification gate—including gVisor, positive/negative networking,
KSA/IAM/metadata, NLB shape, WSS reload/reconnect, CSI lifecycle/reclaim and
cleanup evidence—is in `docs/docs/e2e-test-cases/agent-workspace.md`.

## Operational notes

- Agent Runtime is a versioned workspace package. The normal Docker CI publishes
  both amd64 and arm64 manifests and the release retag/push path copies
  `magda-agent-runtime` alongside other Magda images. DSH comes from the
  dsh-fork release pinned in the Dockerfile, as that release's prebuilt runtime
  archives; see
  [Pinned DSH release](./architecture/agent-workspace.md#pinned-dsh-release).
- A same-tag local runtime image does not replace existing warm Sandboxes. Delete
  only the unclaimed warm Sandbox and wait for its replacement before resetting a
  test workspace onto a rebuilt image.
- LiteLLM configuration changes require a Pod restart unless the deployment
  template checksum changes.
- A `runAsNonRoot` image must declare a numeric UID. Agent Manager and LLM
  Services use UID 1000; Agent Runtime uses UID/GID 10001. Its Pod security
  context sets `fsGroupChangePolicy: OnRootMismatch`; this is required on GKE PD
  CSI and similar volumes so remounts do not broaden DSH's mode-0600 credential
  file and break resume or Pod replacement.
- The bundled LiteLLM uses about 0.9-1 GB of memory at idle. Its chart defaults are a 1Gi request and a 1536Mi limit (`llm-services.litellm.resources`); at the earlier 1Gi limit it was OOM-killed on a large request, such as one carrying an image, and Workspace turns failed with "The configured model provider is unavailable" (#4004).
- Reset and logout are destructive by design. Publish important outputs to Magda
  or another durable store first.
- **Agent Skill sharing (#3861)** needs no Authorization DB migration: it uses
  the `object/agentSkill/install/*` operations and the stock roles registered
  by `V2_4__agent_workspace_and_skills.sql`, and creates per-skill share grants
  as runtime Access Groups. It does require the upgraded Registry aspect
  definitions (the new `agent-skill-installation` aspect and the widened
  `access-group-details.resourceUri` enum). The normal post-upgrade
  `registry-aspect-definition-migrator` Job creates the former and, because
  `access-group-details` is release-owned, replaces an older copy of the
  latter. Check its log for `Updated aspect definition for 'access-group-details'`. Deploy these together with the matching OPA policy,
  Authorization API, Agent Manager and web images. Upgrade them together; an
  older Registry schema rejects installation records and skill share groups.
- To let ordinary users share and install skills, grant them the
  **Agent Workspace Users** stock role (own user skills, installations and the
  pre-authorised typed reads that sharing uses). System skill managers need
  **Agent Skills Admins**. Recipients are added by MAGDA user UUID, shown on
  each user's Account page.
- Skill share groups appear in **Settings > Access Groups** to administrators
  as "Agent Skill share" groups with resource `object/agentSkill/user` or
  `object/agentSkill/system`. Manage their members from the skill's **Share**
  or **Manage access** dialog. Do not add datasets to them (the API refuses)
  or edit their keywords, which bind each group to one publication.
