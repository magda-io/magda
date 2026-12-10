# syntax=docker/dockerfile:1.7
# Build through MAGDA's generated Node component context:
#   cd magda-agent-runtime && yarn prepare-docker
#   create-docker-context-for-node-component --build --tag magda-agent-runtime:local
ARG NODE_VERSION=22.22.0
ARG DSH_VERSION=0.2.1-alpha.1
# DSH: a MAGDA DSH release from magda-io/dsh-fork's Releases page, an
# annotated tag on the fork's `magda` branch (see the fork's MAGDA.md). The
# image doesn't build DSH: it installs the release's runtime archive for its
# architecture, which the fork's CI builds from the tag. These four arguments
# are the one place a release is pinned; adopt a new release by updating all
# four from the release and its SHA256SUMS. The archive must record this tag,
# commit SHA and upstream baseline (verify-dsh-runtime.mjs).
ARG DSH_SOURCE_REPO=https://github.com/magda-io/dsh-fork.git
ARG DSH_RELEASE_TAG=magda/0.2.1-alpha.1/1.0.5
ARG DSH_RELEASE_SHA=a32caf75031439f3a4804abbc321686ab602449f
ARG DSH_RUNTIME_SHA256_AMD64=f727f1beb5c63b1ab691be25b5df61361188642a3610338f021880d935a9a9c2
ARG DSH_RUNTIME_SHA256_ARM64=ae5021ab5e78c81e0388ddb35649a0a16ec7a8d2ce7fb2690fd3bbc565328c85
ARG DSH_UPSTREAM_REF=upstream/0.2.1-alpha.1
ARG DSH_UPSTREAM_SHA=5badb15009ae1756c3afe0ae0cef1faafc290ccc
# dsh-qwen38-local-qol, the Workspace's support for a Qwen model served locally
# (the model entry's qwenLocal, #3998): a release of MAGDA's fork,
# magda-io/dsh-qwen38-local-qol-fork (see its MAGDA.md), installed from the
# package tarball its CI attaches to the release and pinned by SHA-256. Adopt a
# new release by updating these three from the release and its SHA256SUMS.
ARG QWEN_QOL_RELEASE_TAG=magda/0.3.9/1.0.1
ARG QWEN_QOL_VERSION=0.3.9-magda.1.0.1
ARG QWEN_QOL_SHA256=cb060a4663fdcc42df9de3b38266684da3bb8515034d9e91cbe55ee221dea4e9
ARG QWEN_QOL_URL=https://github.com/magda-io/dsh-qwen38-local-qol-fork/releases/download/${QWEN_QOL_RELEASE_TAG}/dsh-qwen38-local-qol-${QWEN_QOL_VERSION}.tgz
ARG UV_VERSION=0.13.6
ARG UV_IMAGE_DIGEST=sha256:af22a52f5eafef3d78e551599d405c02df61919d18028f0cea8eda93bc9986d0
# rig, the R installation manager (github.com/r-lib/rig), installs every R
# runtime: the image's default at build time, and other versions on demand into
# the user's PVC (non-root user mode). Pinned by release and the SHA-256 digests
# GitHub records for its release assets (the release publishes no checksum file
# or attestation).
ARG RIG_VERSION=0.11.1
ARG RIG_SHA256_AMD64=757b5b7886b09a8a97f35ab6e71546b68044d323ffbcaa68adcbe818409af156
ARG RIG_SHA256_ARM64=2b796885bc0398ae7700f8c95847a855e29c359769f31e1993569274316fb508
# The default R: Posit's portable (manylinux_2_34) build of an exact release from
# rstudio/r-builds, the build rig itself selects on Debian 12, pinned by
# SHA-256. Adopt a new release by updating all three from its downloads.
ARG R_VERSION=4.6.2
ARG R_BUILD_SHA256_AMD64=4c7aa9b0c2232565b0f580cb32a15b72a83a7cd1cdc388cae8997baa27346047
ARG R_BUILD_SHA256_ARM64=7a628f92d78023dc75dfd76e7f7055e471a6f9a4f24e4ccbd762a870d2e3aaf5
# Default R package repository: Posit Package Manager's dated snapshot of
# portable (manylinux_2_28) binaries, for amd64 and arm64. Operators override
# it with agent-services runtime.r.repositoryUrl.
ARG R_REPOSITORY_URL=https://packagemanager.posit.co/cran/__linux__/manylinux_2_28/2026-11-27
# Test fixtures only, never shipped: two CPython builds from uv's catalogue
# (python-build-standalone release PYTHON_TEST_BUILD), which the image tests
# install offline through a local mirror. They must be the builds that uv
# UV_VERSION offers for these versions, so update them together with uv.
ARG PYTHON_TEST_BUILD=20261026
ARG PYTHON_TEST_VERSION_A=3.12.16
ARG PYTHON_TEST_VERSION_B=3.13.18
ARG PYTHON_TEST_SHA256_A_AMD64=ce4f6d0a6cfdb3bed6e44c2f9affd85943c76a42e25ad3a259002f31d6fb8a20
ARG PYTHON_TEST_SHA256_B_AMD64=df15fe60d3ff55bf9dcf25824b5572756bb8816ff93865a273d3301d7066a8b7
ARG PYTHON_TEST_SHA256_A_ARM64=bb4b6392670c5d3f93876996fcaa19858a4a413a0c7720144c18b0d6f1f0db2d
ARG PYTHON_TEST_SHA256_B_ARM64=578d9da1983463ffb0c8c98ab0da2f18177f44069328eb0af847860c1eb05c3e

# Official multi-architecture distroless image, pinned by version and immutable
# index digest. Only its binary is copied. The runtime keeps Debian's Python as
# the default; uv downloads other interpreters on demand into the user's PVC.
FROM ghcr.io/astral-sh/uv:${UV_VERSION}@${UV_IMAGE_DIGEST} AS uv

# Each stage downloads one architecture's archive by exact URL and pinned
# checksum; only the target architecture's stage runs.
FROM node:${NODE_VERSION}-bookworm-slim AS dsh-runtime-amd64
ARG DSH_RELEASE_TAG
ARG DSH_RUNTIME_SHA256_AMD64
ADD --checksum=sha256:${DSH_RUNTIME_SHA256_AMD64} https://github.com/magda-io/dsh-fork/releases/download/${DSH_RELEASE_TAG}/dsh-runtime-linux-amd64.tar.gz /tmp/dsh-runtime.tar.gz

FROM node:${NODE_VERSION}-bookworm-slim AS dsh-runtime-arm64
ARG DSH_RELEASE_TAG
ARG DSH_RUNTIME_SHA256_ARM64
ADD --checksum=sha256:${DSH_RUNTIME_SHA256_ARM64} https://github.com/magda-io/dsh-fork/releases/download/${DSH_RELEASE_TAG}/dsh-runtime-linux-arm64.tar.gz /tmp/dsh-runtime.tar.gz

# rig and the default R build, by exact URL and pinned checksum, per architecture.
FROM node:${NODE_VERSION}-bookworm-slim AS r-download-amd64
ARG RIG_VERSION
ARG RIG_SHA256_AMD64
ARG R_VERSION
ARG R_BUILD_SHA256_AMD64
ADD --checksum=sha256:${RIG_SHA256_AMD64} https://github.com/r-lib/rig/releases/download/v${RIG_VERSION}/rig-linux-x86_64-${RIG_VERSION}.tar.gz /opt/rig.tar.gz
ADD --checksum=sha256:${R_BUILD_SHA256_AMD64} https://cdn.posit.co/r/manylinux_2_34/R-${R_VERSION}-manylinux_2_34.tar.gz /opt/r-build/R-${R_VERSION}-manylinux_2_34.tar.gz
RUN echo "${R_BUILD_SHA256_AMD64}" > /opt/r-build.sha256

FROM node:${NODE_VERSION}-bookworm-slim AS r-download-arm64
ARG RIG_VERSION
ARG RIG_SHA256_ARM64
ARG R_VERSION
ARG R_BUILD_SHA256_ARM64
ADD --checksum=sha256:${RIG_SHA256_ARM64} https://github.com/r-lib/rig/releases/download/v${RIG_VERSION}/rig-linux-aarch64-${RIG_VERSION}.tar.gz /opt/rig.tar.gz
ADD --checksum=sha256:${R_BUILD_SHA256_ARM64} https://cdn.posit.co/r/manylinux_2_34/R-${R_VERSION}-manylinux_2_34-arm64.tar.gz /opt/r-build/R-${R_VERSION}-manylinux_2_34-arm64.tar.gz
RUN echo "${R_BUILD_SHA256_ARM64}" > /opt/r-build.sha256

# The architecture-independent plugin package, by pinned checksum.
FROM node:${NODE_VERSION}-bookworm-slim AS qwen-qol
ARG QWEN_QOL_URL
ARG QWEN_QOL_SHA256
ARG QWEN_QOL_VERSION
ADD --checksum=sha256:${QWEN_QOL_SHA256} ${QWEN_QOL_URL} /tmp/dsh-qwen38-local-qol.tgz
RUN mkdir /opt/dsh-qwen38-local-qol \
  && tar -xzf /tmp/dsh-qwen38-local-qol.tgz -C /opt/dsh-qwen38-local-qol --strip-components=1 \
  && test "$(node -p 'require("/opt/dsh-qwen38-local-qol/package.json").version')" = "${QWEN_QOL_VERSION}"

FROM r-download-${TARGETARCH} AS r-download
RUN mkdir /opt/rig && tar -xzf /opt/rig.tar.gz -C /opt/rig bin/rig && rm /opt/rig.tar.gz

# The test interpreters by exact URL and pinned checksum, laid out as a
# python-build-standalone mirror (<build>/<file>), per architecture.
FROM node:${NODE_VERSION}-bookworm-slim AS python-test-amd64
ARG PYTHON_TEST_BUILD
ARG PYTHON_TEST_VERSION_A
ARG PYTHON_TEST_VERSION_B
ARG PYTHON_TEST_SHA256_A_AMD64
ARG PYTHON_TEST_SHA256_B_AMD64
ADD --checksum=sha256:${PYTHON_TEST_SHA256_A_AMD64} https://github.com/astral-sh/python-build-standalone/releases/download/${PYTHON_TEST_BUILD}/cpython-${PYTHON_TEST_VERSION_A}%2B${PYTHON_TEST_BUILD}-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz /opt/python-mirror/${PYTHON_TEST_BUILD}/cpython-${PYTHON_TEST_VERSION_A}+${PYTHON_TEST_BUILD}-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz
ADD --checksum=sha256:${PYTHON_TEST_SHA256_B_AMD64} https://github.com/astral-sh/python-build-standalone/releases/download/${PYTHON_TEST_BUILD}/cpython-${PYTHON_TEST_VERSION_B}%2B${PYTHON_TEST_BUILD}-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz /opt/python-mirror/${PYTHON_TEST_BUILD}/cpython-${PYTHON_TEST_VERSION_B}+${PYTHON_TEST_BUILD}-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz

FROM node:${NODE_VERSION}-bookworm-slim AS python-test-arm64
ARG PYTHON_TEST_BUILD
ARG PYTHON_TEST_VERSION_A
ARG PYTHON_TEST_VERSION_B
ARG PYTHON_TEST_SHA256_A_ARM64
ARG PYTHON_TEST_SHA256_B_ARM64
ADD --checksum=sha256:${PYTHON_TEST_SHA256_A_ARM64} https://github.com/astral-sh/python-build-standalone/releases/download/${PYTHON_TEST_BUILD}/cpython-${PYTHON_TEST_VERSION_A}%2B${PYTHON_TEST_BUILD}-aarch64-unknown-linux-gnu-install_only_stripped.tar.gz /opt/python-mirror/${PYTHON_TEST_BUILD}/cpython-${PYTHON_TEST_VERSION_A}+${PYTHON_TEST_BUILD}-aarch64-unknown-linux-gnu-install_only_stripped.tar.gz
ADD --checksum=sha256:${PYTHON_TEST_SHA256_B_ARM64} https://github.com/astral-sh/python-build-standalone/releases/download/${PYTHON_TEST_BUILD}/cpython-${PYTHON_TEST_VERSION_B}%2B${PYTHON_TEST_BUILD}-aarch64-unknown-linux-gnu-install_only_stripped.tar.gz /opt/python-mirror/${PYTHON_TEST_BUILD}/cpython-${PYTHON_TEST_VERSION_B}+${PYTHON_TEST_BUILD}-aarch64-unknown-linux-gnu-install_only_stripped.tar.gz

FROM python-test-${TARGETARCH} AS python-test-download
RUN chmod -R a+rX /opt/python-mirror

FROM dsh-runtime-${TARGETARCH} AS dsh-runtime
ARG TARGETARCH
ARG DSH_SOURCE_REPO
ARG DSH_RELEASE_TAG
ARG DSH_RELEASE_SHA
ARG DSH_UPSTREAM_REF
ARG DSH_UPSTREAM_SHA
COPY component/verify-dsh-runtime.mjs /opt/verify-dsh-runtime.mjs
RUN mkdir /opt/dsh-release \
  && tar -xzf /tmp/dsh-runtime.tar.gz -C /opt/dsh-release \
  && rm /tmp/dsh-runtime.tar.gz \
  && DSH_SOURCE_REPO="${DSH_SOURCE_REPO}" DSH_RELEASE_TAG="${DSH_RELEASE_TAG}" \
    DSH_RELEASE_SHA="${DSH_RELEASE_SHA}" DSH_UPSTREAM_REF="${DSH_UPSTREAM_REF}" \
    DSH_UPSTREAM_SHA="${DSH_UPSTREAM_SHA}" TARGETARCH="${TARGETARCH}" \
    node /opt/verify-dsh-runtime.mjs /opt/dsh-release

FROM node:${NODE_VERSION}-bookworm-slim
ARG DSH_VERSION
ARG DSH_SOURCE_REPO
ARG DSH_RELEASE_TAG
ARG DSH_RELEASE_SHA
ARG DSH_UPSTREAM_REF
ARG DSH_UPSTREAM_SHA
ARG UV_VERSION
ARG RIG_VERSION
ARG R_VERSION
ARG R_REPOSITORY_URL
ARG QWEN_QOL_VERSION
LABEL io.magda.dsh.source="${DSH_SOURCE_REPO}" \
  io.magda.dsh.ref="${DSH_RELEASE_TAG}" \
  io.magda.dsh.revision="${DSH_RELEASE_SHA}" \
  io.magda.dsh.upstream-revision="${DSH_UPSTREAM_SHA}" \
  io.magda.dsh.version="${DSH_VERSION}"
COPY --from=uv /uv /usr/local/lib/magda-agent/uv
COPY --chmod=0755 component/uv-wrapper.sh /usr/local/bin/uv
# npm and npx keep their temporary files on the user's PVC too (#4040): the
# wrappers replace the base image's links to npm's own CLI scripts.
RUN rm /usr/local/bin/npm /usr/local/bin/npx
COPY --chmod=0755 component/npm-wrapper.sh /usr/local/bin/npm
COPY --chmod=0755 component/npm-wrapper.sh /usr/local/bin/npx
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    bubblewrap ca-certificates curl file git jq less patch procps python3 \
    python3-dev python3-lxml python3-pandas python3-pil python3-pip python3-venv \
    fonts-crosextra-caladea fonts-crosextra-carlito fonts-dejavu-core \
    fonts-liberation2 fonts-wqy-microhei tini unzip util-linux \
  && rm -rf /var/lib/apt/lists/* \
  && /usr/local/lib/magda-agent/uv --version | grep -Eq "^uv ${UV_VERSION}( |$)" \
  && python3 -m pip --version \
  && python3 -c 'import venv' \
  && python3-config --includes
# The shared C/C++/Fortran build toolchain that R source packages, Python native
# extensions and Node native addons fall back to, chosen package by package
# (not r-base-dev, which would bring Debian's R back): compilers, make,
# pkg-config and the compression, PCRE2, PNG and JPEG headers R packages most
# often build against. R runtimes bring their own BLAS/LAPACK, ICU and other
# libraries.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    build-essential gfortran pkg-config \
    libbz2-dev libjpeg-dev liblzma-dev libpcre2-dev libpng-dev libzstd-dev zlib1g-dev \
  && rm -rf /var/lib/apt/lists/* \
  && gcc --version >/dev/null && g++ --version >/dev/null && gfortran --version >/dev/null \
  && make --version >/dev/null
# R runtimes: rig, the wrappers and helpers, and the default R, installed by rig
# (user mode, as for on-demand runtimes) into a root-owned, read-only directory.
# rig asks api.r-hub.io to resolve the version, then installs the pinned build
# already in its download directory; magda-r-runtime fails the build unless that
# exact build was installed. Other versions go to the user's PVC.
COPY --from=r-download /opt/rig/bin/rig /usr/local/lib/magda-agent/rig/bin/rig
COPY --chmod=0755 component/r-runtime/r-wrapper.sh /usr/local/bin/R
COPY --chmod=0755 component/r-runtime/r-wrapper.sh /usr/local/bin/Rscript
COPY --chmod=0755 component/r-runtime/magda-r-packages.sh /usr/local/bin/magda-r-packages
COPY --chmod=0755 component/r-runtime/magda-r-runtime.sh /usr/local/bin/magda-r-runtime
COPY --chmod=0644 component/r-runtime/r-runtime-lib.sh component/r-runtime/Rprofile.site \
  component/r-runtime/r-packages.R /usr/local/lib/magda-agent/r-runtime/
RUN --mount=type=bind,from=r-download,source=/opt,target=/mnt/r-download set -eu; \
  /usr/local/lib/magda-agent/rig/bin/rig --version | grep -Fqx "RIG -- The R Installation Manager ${RIG_VERSION}"; \
  tmp="$(mktemp -d)"; mkdir "$tmp/downloads"; cp /mnt/r-download/r-build/* "$tmp/downloads/"; \
  MAGDA_R_DEFAULT_RUNTIME="/usr/local/lib/magda-agent/r/R/${R_VERSION}" \
    MAGDA_R_RUNTIME_ROOT=/usr/local/lib/magda-agent/r MAGDA_R_RUNTIME_SCOPE=image \
    MAGDA_R_RUNTIME_DOWNLOADS="$tmp/downloads" MAGDA_R_HOME="$tmp" MAGDA_R_LIBRARY_ROOT="$tmp/library" \
    MAGDA_R_CACHE_ROOT="$tmp/cache" MAGDA_R_TMPDIR="$tmp/tmp" \
    magda-r-runtime install "${R_VERSION}" --sha256 "$(cat /mnt/r-download/r-build.sha256)"; \
  rm -rf "$tmp" /usr/local/lib/magda-agent/r/rig /usr/local/lib/magda-agent/r/bin \
    /usr/local/lib/magda-agent/r/.install.lock; \
  chown -R root:root /usr/local/lib/magda-agent/rig /usr/local/lib/magda-agent/r /usr/local/lib/magda-agent/r-runtime; \
  chmod -R a+rX,go-w /usr/local/lib/magda-agent/rig /usr/local/lib/magda-agent/r /usr/local/lib/magda-agent/r-runtime
# Python payload for DSH's load_workspace_dependencies tool and Office skills:
# a read-only venv over Debian's interpreter (no second Python). Native libs
# come from Debian; the pure-Python Office libraries are DSH's locked wheels,
# verified by hash. The fonts above let the installed LibreOffice Kit render;
# WenQuanYi Micro Hei covers Chinese, Japanese and Korean text.
COPY component/office-runtime/ /tmp/office-runtime/
RUN set -eu; \
  payload=/usr/local/lib/magda-agent/primary-runtime; \
  python="$payload/dependencies/python/bin/python3"; \
  /usr/bin/python3 -m venv --system-site-packages --without-pip "$payload/dependencies/python"; \
  UV_PYTHON_DOWNLOADS=never UV_NO_CACHE=1 /usr/local/lib/magda-agent/uv pip install \
    --python "$python" --require-hashes --no-deps --only-binary :all: \
    -r /tmp/office-runtime/requirements.txt; \
  PIP_NO_CACHE_DIR=1 /usr/bin/python3 -m pip --python "$python" check; \
  "$python" /tmp/office-runtime/write-runtime-manifest.py \
    --arch "$(node -p process.arch)" --out "$payload/runtime.json"; \
  "$python" -c 'import docx, pptx, openpyxl, xlsxwriter, PIL, lxml, pandas'; \
  rm -rf /tmp/office-runtime; \
  chown -R root:root "$payload"; chmod -R a+rX,go-w "$payload"
# Keep the existing runtime layout expected by MAGDA's managed profile
# plugins; every DSH workspace package comes from the pinned release's archive.
COPY --from=dsh-runtime /opt/dsh-release/node_modules/ /usr/local/lib/magda-agent/dsh/node_modules/
COPY --from=dsh-runtime /opt/dsh-release/build-info/ /usr/local/share/magda-agent/
# Focused, fingerprint-checked optional browser integration over the pinned fork.
# No external checkout or runtime server API is changed; preserve the patch source.
COPY --chmod=0644 component/patch-dsh-embed.mjs /usr/local/share/magda-agent/patch-dsh-embed.mjs
RUN node /usr/local/share/magda-agent/patch-dsh-embed.mjs /usr/local/lib/magda-agent/dsh/node_modules
COPY --chmod=0644 component/THIRD_PARTY_SOURCES.md /usr/local/share/magda-agent/THIRD_PARTY_SOURCES.md
# Isolate DSH's locked external dependencies from MAGDA's separately built mgd
# dependency tree. Preserve the existing global CLI path for managed plugins.
RUN mkdir -p /usr/local/lib/node_modules/@deepseek-ai \
  && ln -s /usr/local/lib/magda-agent/dsh/node_modules/@deepseek-ai/dsh /usr/local/lib/node_modules/@deepseek-ai/dsh \
  && printf '#!/bin/sh\nexec node /usr/local/lib/node_modules/@deepseek-ai/dsh/lib/bin.js "$@"\n' > /usr/local/bin/dsh \
  && chmod 0755 /usr/local/bin/dsh \
  && test "$(dsh --version)" = "${DSH_VERSION}"
# The pinned DSH release hard-codes its first-use directory name. Fail closed if
# that exact implementation changes, then brand both published entry points.
RUN set -eu; \
  package=/usr/local/lib/magda-agent/dsh/node_modules/@deepseek-ai/dsh-api-workspace-controller; \
  test -d "$package"; \
  bundled="$package/lib/index.js"; typed="$package/lib/types/default-directory.js"; \
  test "$(grep -F -c 'paths.join(directory, "deepseek-harness", DEFAULT_WORKSPACE_DIRECTORY)' "$bundled")" = 1; \
  test "$(grep -F -c "paths.join(directory, 'deepseek-harness', DEFAULT_WORKSPACE_DIRECTORY)" "$typed")" = 1; \
  sed -i 's/paths.join(directory, "deepseek-harness", DEFAULT_WORKSPACE_DIRECTORY)/paths.join(directory, "agent-harness", DEFAULT_WORKSPACE_DIRECTORY)/' "$bundled"; \
  sed -i "s/paths.join(directory, 'deepseek-harness', DEFAULT_WORKSPACE_DIRECTORY)/paths.join(directory, 'agent-harness', DEFAULT_WORKSPACE_DIRECTORY)/" "$typed"
COPY component/dsh-client-managed-profile/ \
  /usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/@magda/dsh-client-managed-profile/
COPY component/dsh-client-embed/ \
  /usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/@magda/dsh-client-embed/
COPY component/dsh-workflow-capture-guidance/ \
  /usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/@magda/dsh-workflow-capture-guidance/
COPY component/dsh-catalogue-guidance/ \
  /usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/@magda/dsh-catalogue-guidance/
COPY component/dsh-agent-skill-tools/ \
  /usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/@magda/dsh-agent-skill-tools/
# Beside DSH's packages, so it imports the same @deepseek-ai modules as DSH.
COPY --from=qwen-qol /opt/dsh-qwen38-local-qol/ \
  /usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/dsh-qwen38-local-qol/
RUN chown -R root:root /usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/@magda \
    /usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/dsh-qwen38-local-qol \
  && chmod -R a+rX,go-w /usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/@magda \
    /usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/dsh-qwen38-local-qol
COPY node_modules/ /usr/local/lib/node_modules/
# Generated workspace contexts can include local/CI coverage output. It is not a
# runtime dependency or source-distribution evidence and must not ship.
RUN test ! -L /usr/local/lib/node_modules/@magda/mgd \
  && rm -rf /usr/local/lib/node_modules/@magda/mgd/coverage
RUN test -x /usr/local/lib/node_modules/@magda/mgd/bin/mgd.js \
  && ln -s /usr/local/lib/node_modules/@magda/mgd/bin/mgd.js /usr/local/bin/mgd \
  && mgd --version
RUN groupadd --gid 10001 agent \
  && useradd --uid 10001 --gid 10001 --create-home --shell /bin/bash agent \
  && mkdir -p /data /run/magda-agent \
  && chown -R agent:agent /data /run/magda-agent \
  && install -d -m 0755 /etc/magda-agent /usr/local/lib/magda-agent /usr/local/lib/magda-agent/qualification \
  && install -o root -g root -m 0444 /dev/null /etc/magda-agent/workspace-runtime
COPY --chmod=0644 component/magda.cordis.patch.yml /etc/magda-agent/magda.cordis.patch.yml
# The Qwen local-model layers, loaded by the entrypoint only for a model with
# qwenLocal. The preset patch is DSH's standard preset with the plugin's
# compaction backend, generated from the installed DSH release.
COPY --chmod=0644 component/qwen-local/qwen-local.cordis.patch.yml /etc/magda-agent/qwen-local.cordis.patch.yml
RUN --mount=type=bind,source=component/qwen-local/build-preset-patch.mjs,target=/tmp/build-preset-patch.mjs \
  node /tmp/build-preset-patch.mjs /usr/local/lib/magda-agent/dsh/node_modules \
    /etc/magda-agent/qwen-local-preset.cordis.patch.yml \
  && chmod 0644 /etc/magda-agent/qwen-local-preset.cordis.patch.yml
COPY --chmod=0755 component/entrypoint.sh /usr/local/bin/magda-agent-entrypoint
COPY --chmod=0755 component/bootstrap.mjs /usr/local/bin/magda-agent-bootstrap
COPY --chmod=0755 component/workspace-resources.sh /usr/local/bin/magda-workspace-resources
# Downloads, lists and removes Python interpreters with uv (on the user's PVC).
COPY --chmod=0755 component/python-runtime/magda-python-runtime.py /usr/local/bin/magda-python-runtime
COPY --chmod=0644 component/dsh-launch.mjs /usr/local/lib/magda-agent/dsh-launch.mjs
# skill-office's CLI entry: the installed LibreOffice Kit CLI, one command at a
# time per Workspace (flock on a file in the agent-writable working tree).
COPY --chmod=0644 component/libreoffice-kit-cli.mjs /usr/local/lib/magda-agent/libreoffice-kit-cli.mjs
# Runtime-bundled Agent Skills: immutable, root-owned and independent of
# Registry/Storage publications. DSH discovers them through DSH_BUNDLED_SKILL_DIR.
COPY component/skills/ /usr/local/lib/magda-agent/skills/
COPY --chmod=0755 component/session-history.mjs /usr/local/lib/magda-agent/session-history.mjs
RUN chown -R root:root /usr/local/lib/magda-agent/skills /usr/local/lib/magda-agent/session-history.mjs \
  && chmod -R a+rX,go-w /usr/local/lib/magda-agent/skills \
  && ln -s /usr/local/lib/magda-agent/session-history.mjs /usr/local/bin/magda-session-history
ENV DSH_HOME=/data/agent-home \
  XDG_CONFIG_HOME=/data/config \
  XDG_DATA_HOME=/data/local/share \
  MAGDA_PYTHON_CACHE_ROOT=/data/workspace/agent-harness/default-workspace/.cache \
  UV_CACHE_DIR=/data/workspace/agent-harness/default-workspace/.cache/uv \
  PIP_CACHE_DIR=/data/workspace/agent-harness/default-workspace/.cache/pip \
  MAGDA_PYTHON_TMPDIR=/data/workspace/agent-harness/default-workspace/.tmp \
  MAGDA_PYTHON_VENV_ROOT=/data/workspace/agent-harness/default-workspace/.venvs \
  UV_PYTHON_INSTALL_DIR=/data/workspace/agent-harness/default-workspace/.python \
  UV_PYTHON_INSTALL_BIN=0 \
  MAGDA_LIBREOFFICE_KIT_LOCK=/data/workspace/agent-harness/default-workspace/.tmp/libreoffice-kit.lock \
  MAGDA_R_HOME=/data/workspace/agent-harness/default-workspace/.R \
  MAGDA_R_DEFAULT_RUNTIME=/usr/local/lib/magda-agent/r/R/${R_VERSION} \
  MAGDA_R_RUNTIME_ROOT=/data/workspace/agent-harness/default-workspace/.R/runtimes \
  MAGDA_R_LIBRARY_ROOT=/data/workspace/agent-harness/default-workspace/.R/library \
  MAGDA_R_CACHE_ROOT=/data/workspace/agent-harness/default-workspace/.cache \
  MAGDA_R_TMPDIR=/data/workspace/agent-harness/default-workspace/.tmp \
  MAGDA_R_REPOSITORY_URL=${R_REPOSITORY_URL} \
  npm_config_nodedir=/usr/local \
  npm_config_cache=/data/workspace/agent-harness/default-workspace/.cache/npm \
  npm_config_prefix=/data/workspace/agent-harness/default-workspace/.npm-global \
  MAGDA_NODE_TMPDIR=/data/workspace/agent-harness/default-workspace/.tmp \
  UV_PYTHON_DOWNLOADS=manual \
  UV_PYTHON_PREFERENCE=system \
  PIP_REQUIRE_VIRTUALENV=true \
  DSH_TELEMETRY_MODE=DISABLED \
  DSH_TELEMETRY_DISABLED=1 \
  DSH_PERMISSION_MODE=workspace-write \
  DSH_BUNDLED_SKILL_DIR=/usr/local/lib/magda-agent/skills
# Commands from global npm installs, after the image's own.
ENV PATH="${PATH}:/data/workspace/agent-harness/default-workspace/.npm-global/bin"
USER 10001:10001
RUN mgd skills install --agent codex
WORKDIR /data/workspace
# Execute detached packaging/native checks as the actual runtime user on every
# target architecture, before an image can be published by CI.
COPY --chmod=0644 component/test-image.mjs /usr/local/lib/magda-agent/qualification/test-image.mjs
COPY --chmod=0644 component/patch-dsh-embed.mjs /usr/local/lib/magda-agent/qualification/patch-dsh-embed.mjs
COPY --chmod=0644 component/test-image-web.mjs /usr/local/lib/magda-agent/qualification/test-image-web.mjs
# DSH's Office skills must read, generate, check and render with the shipped
# payload and LibreOffice Kit as the runtime user, without network access.
COPY component/office-fixtures/ /usr/local/lib/magda-agent/qualification/office-fixtures/
# R runtimes, the helpers and the shared toolchain, offline: runtime selection,
# a local package repository, an R source build, a Python native extension and
# a Node native addon.
COPY --chmod=0644 component/test-image-r.mjs /usr/local/lib/magda-agent/qualification/test-image-r.mjs
RUN --mount=type=bind,from=r-download,source=/opt/r-build.sha256,target=/tmp/r-build.sha256 \
  R_VERSION="${R_VERSION}" R_REPOSITORY_URL="${R_REPOSITORY_URL}" RIG_VERSION="${RIG_VERSION}" \
    R_BUILD_SHA256="$(cat /tmp/r-build.sha256)" \
    node /usr/local/lib/magda-agent/qualification/test-image-r.mjs
# Python interpreters on demand, offline: magda-python-runtime and uv install the
# two test builds from a local mirror, select them per project, build a native
# extension against each, and leave the system and Office Python unchanged.
ARG PYTHON_TEST_BUILD
ARG PYTHON_TEST_VERSION_A
ARG PYTHON_TEST_VERSION_B
COPY --chmod=0644 component/test-image-python.mjs /usr/local/lib/magda-agent/qualification/test-image-python.mjs
RUN --mount=type=bind,from=python-test-download,source=/opt/python-mirror,target=/tmp/python-mirror \
  PYTHON_TEST_MIRROR=/tmp/python-mirror PYTHON_TEST_BUILD="${PYTHON_TEST_BUILD}" \
    PYTHON_TEST_VERSIONS="${PYTHON_TEST_VERSION_A} ${PYTHON_TEST_VERSION_B}" UV_VERSION="${UV_VERSION}" \
    node /usr/local/lib/magda-agent/qualification/test-image-python.mjs
# npm, offline: a project install, npm ci, npx and a global install keep the
# cache, temporary files and global packages in the managed working tree.
COPY --chmod=0644 component/test-image-node.mjs /usr/local/lib/magda-agent/qualification/test-image-node.mjs
RUN node /usr/local/lib/magda-agent/qualification/test-image-node.mjs
RUN DSH_RELEASE_TAG="${DSH_RELEASE_TAG}" DSH_RELEASE_SHA="${DSH_RELEASE_SHA}" \
    DSH_UPSTREAM_REF="${DSH_UPSTREAM_REF}" DSH_UPSTREAM_SHA="${DSH_UPSTREAM_SHA}" \
    DSH_VERSION="${DSH_VERSION}" QWEN_QOL_VERSION="${QWEN_QOL_VERSION}" node /usr/local/lib/magda-agent/qualification/test-image.mjs \
  && MAGDA_IMAGE_TEST=1 node /usr/local/lib/magda-agent/qualification/test-image-web.mjs \
  && /usr/local/lib/magda-agent/primary-runtime/dependencies/python/bin/python3 -m unittest discover \
    -s /usr/local/lib/magda-agent/qualification/office-fixtures -p 'test_*.py'
EXPOSE 3080
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/magda-agent-entrypoint"]
