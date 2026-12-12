import assert from "node:assert/strict";
import {
    mkdir,
    mkdtemp,
    readFile,
    rm,
    stat,
    writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

const dockerfile = await readFile(
    new URL("Dockerfile", import.meta.url),
    "utf8"
);
const packageJson = JSON.parse(
    await readFile(new URL("package.json", import.meta.url), "utf8")
);
const lernaJson = JSON.parse(
    await readFile(new URL("../lerna.json", import.meta.url), "utf8")
);
const mgdPackageJson = JSON.parse(
    await readFile(
        new URL("../packages/mgd/package.json", import.meta.url),
        "utf8"
    )
);
const managedClient = await readFile(
    new URL("dsh-client-managed-profile/lib/client.js", import.meta.url),
    "utf8"
);
const cordisPatch = await readFile(
    new URL("magda.cordis.patch.yml", import.meta.url),
    "utf8"
);
const bootstrap = await readFile(
    new URL("bootstrap.mjs", import.meta.url),
    "utf8"
);
const entrypoint = await readFile(
    new URL("entrypoint.sh", import.meta.url),
    "utf8"
);
const uvWrapper = await readFile(
    new URL("uv-wrapper.sh", import.meta.url),
    "utf8"
);
const npmWrapper = await readFile(
    new URL("npm-wrapper.sh", import.meta.url),
    "utf8"
);
const workspaceResources = await readFile(
    new URL("workspace-resources.sh", import.meta.url),
    "utf8"
);
const pythonDependenciesSkill = await readFile(
    new URL("skills/python-dependencies/SKILL.md", import.meta.url),
    "utf8"
);
const rRuntime = async (file) =>
    readFile(new URL(`r-runtime/${file}`, import.meta.url), "utf8");
const rWrapper = await rRuntime("r-wrapper.sh");
const rProfile = await rRuntime("Rprofile.site");
const rHelper = await rRuntime("magda-r-packages.sh");
const rHelperScript = await rRuntime("r-packages.R");
const rRuntimeLib = await rRuntime("r-runtime-lib.sh");
const rRuntimeManager = await rRuntime("magda-r-runtime.sh");
const rDependenciesSkill = await readFile(
    new URL("skills/r-dependencies/SKILL.md", import.meta.url),
    "utf8"
);

assert.match(
    dockerfile,
    /ARG DSH_VERSION=0\.2\.1-alpha\.1/,
    "The qualified DSH release must remain pinned"
);
assert.match(
    dockerfile,
    /ARG DSH_SOURCE_REPO=https:\/\/github\.com\/magda-io\/dsh-fork\.git/,
    "DSH must come from the dedicated fork"
);
// Only the shape of the pin is checked here; its value lives in the Dockerfile.
assert.match(
    dockerfile,
    /\nARG DSH_RELEASE_TAG=magda\/[^/\s]+\/\d+\.\d+\.\d+\nARG DSH_RELEASE_SHA=[0-9a-f]{40}\nARG DSH_RUNTIME_SHA256_AMD64=[0-9a-f]{64}\nARG DSH_RUNTIME_SHA256_ARM64=[0-9a-f]{64}\n/,
    "DSH must be pinned to a MAGDA release tag, its full commit SHA and its runtime archives' checksums, never a branch"
);
assert.match(
    dockerfile,
    /RUN DSH_RELEASE_TAG="\$\{DSH_RELEASE_TAG\}" DSH_RELEASE_SHA="\$\{DSH_RELEASE_SHA\}" \\\n\s+DSH_UPSTREAM_REF="\$\{DSH_UPSTREAM_REF\}" DSH_UPSTREAM_SHA="\$\{DSH_UPSTREAM_SHA\}" \\\n\s+DSH_VERSION="\$\{DSH_VERSION\}" QWEN_QOL_VERSION="\$\{QWEN_QOL_VERSION\}" node \/usr\/local\/lib\/magda-agent\/qualification\/test-image\.mjs/,
    "The image checks must compare the recorded release with the pinned release arguments"
);
// dsh-qwen38-local-qol (#3998): a release of MAGDA's fork, by its package
// tarball's checksum; the Qwen layers load only for a model with qwenLocal.
assert.match(
    dockerfile,
    /\nARG QWEN_QOL_RELEASE_TAG=magda\/[^/\s]+\/\d+\.\d+\.\d+\nARG QWEN_QOL_VERSION=[^\s]+-magda\.\d+\.\d+\.\d+\nARG QWEN_QOL_SHA256=[0-9a-f]{64}\nARG QWEN_QOL_URL=https:\/\/github\.com\/magda-io\/dsh-qwen38-local-qol-fork\/releases\/download\/\$\{QWEN_QOL_RELEASE_TAG\}\/dsh-qwen38-local-qol-\$\{QWEN_QOL_VERSION\}\.tgz\n/,
    "dsh-qwen38-local-qol must be pinned to a release of MAGDA's fork and its package checksum"
);
assert.match(
    dockerfile,
    /ADD --checksum=sha256:\$\{QWEN_QOL_SHA256\} \$\{QWEN_QOL_URL\} /,
    "The Qwen plugin package must be verified by checksum"
);
assert.match(
    dockerfile,
    /node \/tmp\/build-preset-patch\.mjs \/usr\/local\/lib\/magda-agent\/dsh\/node_modules \\\n\s+\/etc\/magda-agent\/qwen-local-preset\.cordis\.patch\.yml/,
    "The Qwen preset patch must be generated from the installed DSH release"
);
assert.match(
    dockerfile,
    /ARG DSH_UPSTREAM_REF=upstream\/0\.2\.1-alpha\.1\nARG DSH_UPSTREAM_SHA=5badb15009ae1756c3afe0ae0cef1faafc290ccc/,
    "The official upstream baseline must stay recorded separately"
);
// The fork's release workflow builds DSH; the image installs its archive for
// the target architecture, verified by the pinned checksum.
for (const arch of ["amd64", "arm64"]) {
    assert.match(
        dockerfile,
        new RegExp(
            `FROM node:\\$\\{NODE_VERSION\\}-bookworm-slim AS dsh-runtime-${arch}\\n` +
                `ARG DSH_RELEASE_TAG\\nARG DSH_RUNTIME_SHA256_${arch.toUpperCase()}\\n` +
                `ADD --checksum=sha256:\\$\\{DSH_RUNTIME_SHA256_${arch.toUpperCase()}\\} ` +
                `https://github\\.com/magda-io/dsh-fork/releases/download/\\$\\{DSH_RELEASE_TAG\\}/dsh-runtime-linux-${arch}\\.tar\\.gz /tmp/dsh-runtime\\.tar\\.gz`
        ),
        `The ${arch} runtime archive must be downloaded by exact URL and checksum`
    );
}
assert.match(
    dockerfile,
    /\nFROM dsh-runtime-\$\{TARGETARCH\} AS dsh-runtime\n/,
    "Install only the target architecture's archive"
);
assert.match(
    dockerfile,
    /node \/opt\/verify-dsh-runtime\.mjs \/opt\/dsh-release/,
    "The archive must name the pinned release and match this image's Node and architecture"
);
assert.match(
    dockerfile,
    /COPY --from=dsh-runtime \/opt\/dsh-release\/node_modules\/ \/usr\/local\/lib\/magda-agent\/dsh\/node_modules\//,
    "Only the archive's production tree should enter the runtime image"
);
assert.match(
    dockerfile,
    /COPY --from=dsh-runtime \/opt\/dsh-release\/build-info\/ \/usr\/local\/share\/magda-agent\//,
    "The archive's build records stay where the image checks read them"
);
for (const step of [
    /git clone/,
    /pnpm install/,
    /pnpm --filter/,
    /deploy-dsh\.mjs/,
    /AS dsh-source-build/,
    /AS dsh-build\b/
]) {
    assert.doesNotMatch(
        dockerfile,
        step,
        `The image must not build DSH itself: ${step}`
    );
}
assert.doesNotMatch(
    dockerfile,
    /npm install -g[^\n]*@deepseek-ai\/dsh/,
    "MAGDA must not mix a source-built DSH with official npm DSH packages"
);

assert.match(
    dockerfile,
    /ARG UV_VERSION=0\.13\.6/,
    "uv must remain pinned to the qualified version"
);
assert.match(
    dockerfile,
    /ARG UV_IMAGE_DIGEST=sha256:af22a52f5eafef3d78e551599d405c02df61919d18028f0cea8eda93bc9986d0/,
    "The qualified official uv image digest must remain pinned"
);
assert.match(
    dockerfile,
    /FROM ghcr\.io\/astral-sh\/uv:\$\{UV_VERSION\}@\$\{UV_IMAGE_DIGEST\} AS uv/,
    "uv must come from Astral's pinned multi-architecture image"
);
assert.match(
    dockerfile,
    /COPY --from=uv \/uv \/usr\/local\/lib\/magda-agent\/uv/,
    "Only the uv binary should be copied into the runtime"
);
assert.doesNotMatch(
    dockerfile,
    /\/uvx/,
    "uvx is an additional package execution path and must not be bundled"
);
for (const pythonPackage of ["python3-pip", "python3-venv"]) {
    assert.match(
        dockerfile,
        new RegExp(`\\b${pythonPackage}\\b`),
        `${pythonPackage} must be installed from Debian`
    );
}
for (const persistentEnvironment of [
    "MAGDA_PYTHON_CACHE_ROOT=/data/workspace/agent-harness/default-workspace/.cache",
    "UV_CACHE_DIR=/data/workspace/agent-harness/default-workspace/.cache/uv",
    "PIP_CACHE_DIR=/data/workspace/agent-harness/default-workspace/.cache/pip",
    "MAGDA_PYTHON_TMPDIR=/data/workspace/agent-harness/default-workspace/.tmp",
    "MAGDA_PYTHON_VENV_ROOT=/data/workspace/agent-harness/default-workspace/.venvs",
    "UV_PYTHON_INSTALL_DIR=/data/workspace/agent-harness/default-workspace/.python",
    "UV_PYTHON_INSTALL_BIN=0",
    "UV_PYTHON_DOWNLOADS=manual",
    "UV_PYTHON_PREFERENCE=system",
    "PIP_REQUIRE_VIRTUALENV=true"
]) {
    assert.ok(
        dockerfile.includes(persistentEnvironment),
        `Runtime environment must include ${persistentEnvironment}`
    );
}
assert.doesNotMatch(
    dockerfile,
    /--break-system-packages|(?<!uv )pip install(?! -g)|uv python install|uv pip install[^\n]*--system/,
    "The image build must not modify or replace Debian's system Python"
);
// On-demand interpreters (#3992): uv downloads one only when asked (manual),
// prefers Debian's Python whenever it satisfies a request (system), and keeps
// installs on the PVC without executable links. The Office payload still
// installs with downloads disabled.
assert.doesNotMatch(
    dockerfile,
    /UV_PYTHON_DOWNLOADS=automatic|UV_PYTHON_PREFERENCE=(?:managed|only-managed)|UV_PYTHON_INSTALL_MIRROR=/,
    "Interpreters must never be downloaded implicitly or preferred over the system Python"
);
assert.match(
    dockerfile,
    /UV_PYTHON_DOWNLOADS=never UV_NO_CACHE=1 \/usr\/local\/lib\/magda-agent\/uv pip install/
);
assert.match(
    dockerfile,
    /COPY --chmod=0755 component\/python-runtime\/magda-python-runtime\.py \/usr\/local\/bin\/magda-python-runtime\n/
);
assert.match(
    dockerfile,
    /\nARG PYTHON_TEST_BUILD=\d{8}\nARG PYTHON_TEST_VERSION_A=3\.\d+\.\d+\nARG PYTHON_TEST_VERSION_B=3\.\d+\.\d+\n(?:ARG PYTHON_TEST_SHA256_[AB]_(?:AMD64|ARM64)=[0-9a-f]{64}\n){4}/,
    "The test interpreters must be exact builds pinned by checksum"
);
for (const contract of [
    "ADD --checksum=sha256:${PYTHON_TEST_SHA256_A_AMD64} https://github.com/astral-sh/python-build-standalone/releases/download/${PYTHON_TEST_BUILD}/cpython-${PYTHON_TEST_VERSION_A}%2B${PYTHON_TEST_BUILD}-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz",
    "ADD --checksum=sha256:${PYTHON_TEST_SHA256_B_ARM64} https://github.com/astral-sh/python-build-standalone/releases/download/${PYTHON_TEST_BUILD}/cpython-${PYTHON_TEST_VERSION_B}%2B${PYTHON_TEST_BUILD}-aarch64-unknown-linux-gnu-install_only_stripped.tar.gz",
    "RUN --mount=type=bind,from=python-test-download,source=/opt/python-mirror,target=/tmp/python-mirror",
    "node /usr/local/lib/magda-agent/qualification/test-image-python.mjs"
]) {
    assert.ok(
        dockerfile.includes(contract),
        `Dockerfile must include ${contract}`
    );
}
// The test interpreters are bind-mounted into the test step only, never copied.
assert.doesNotMatch(dockerfile, /COPY --from=python-test/);
// The only build-time Python install targets the Office payload venv.
assert.deepEqual(
    [...dockerfile.matchAll(/uv pip install \\\n\s+--python "([^"]+)"/g)].map(
        (match) => match[1]
    ),
    ["$python"],
    "uv may install only into the Office payload virtual environment"
);
assert.match(
    dockerfile,
    /python="\$payload\/dependencies\/python\/bin\/python3"/
);
assert.doesNotMatch(
    dockerfile,
    /^\s*(?:XDG_CACHE_HOME|TMPDIR)=/m,
    "Host DSH cache and temporary state must not enter the agent-writable tree"
);
for (const wrapperEnvironment of [
    'export TMPDIR="${MAGDA_PYTHON_TMPDIR:?}"',
    'export XDG_CACHE_HOME="${MAGDA_PYTHON_CACHE_ROOT:?}"',
    'exec /usr/local/lib/magda-agent/uv "$@"'
]) {
    assert.ok(
        uvWrapper.includes(wrapperEnvironment),
        `uv wrapper must include ${wrapperEnvironment}`
    );
}
for (const persistentPath of [".cache/uv", ".cache/pip", ".tmp", ".venvs"]) {
    assert.ok(
        entrypoint.includes(persistentPath) ||
            bootstrap.includes(persistentPath),
        `Runtime startup must initialise ${persistentPath}`
    );
}
// npm (#4040): cache, temporary files and global installs in the managed
// working tree; the wrapper scopes TMPDIR to npm, as uv's does to uv.
for (const npmEnvironment of [
    "npm_config_cache=/data/workspace/agent-harness/default-workspace/.cache/npm \\",
    "npm_config_prefix=/data/workspace/agent-harness/default-workspace/.npm-global \\",
    "MAGDA_NODE_TMPDIR=/data/workspace/agent-harness/default-workspace/.tmp \\",
    'ENV PATH="${PATH}:/data/workspace/agent-harness/default-workspace/.npm-global/bin"\n',
    "RUN rm /usr/local/bin/npm /usr/local/bin/npx\n",
    "COPY --chmod=0755 component/npm-wrapper.sh /usr/local/bin/npm\n",
    "COPY --chmod=0755 component/npm-wrapper.sh /usr/local/bin/npx\n",
    "RUN node /usr/local/lib/magda-agent/qualification/test-image-node.mjs\n"
]) {
    assert.ok(
        dockerfile.includes(npmEnvironment),
        `Runtime image must include: ${npmEnvironment}`
    );
}
for (const wrapperEnvironment of [
    'export TMPDIR="${MAGDA_NODE_TMPDIR:?}"',
    'exec /usr/local/bin/node "/usr/local/lib/node_modules/npm/bin/$(basename "$0")-cli.js" "$@"'
]) {
    assert.ok(
        npmWrapper.includes(wrapperEnvironment),
        `npm wrapper must include ${wrapperEnvironment}`
    );
}
assert.ok(
    entrypoint.includes('"${npm_config_cache}" "${npm_config_prefix}"') &&
        entrypoint.includes('"${MAGDA_NODE_TMPDIR}"') &&
        bootstrap.includes('path.join(managedWorkspace, ".cache/npm")') &&
        bootstrap.includes('path.join(managedWorkspace, ".npm-global")'),
    "Fresh and existing Workspaces must both get npm's directories"
);
assert.ok(
    entrypoint.includes('"${UV_PYTHON_INSTALL_DIR}"') &&
        bootstrap.includes('path.join(managedWorkspace, ".python")'),
    "Fresh and existing Workspaces must both get the interpreter directory"
);
for (const guidance of [
    "Ask for explicit user approval",
    "does not create or claim a technical enforcement boundary",
    "uv venv --python /usr/bin/python3",
    "uv sync --locked",
    "magda-python-runtime list",
    "magda-python-runtime plan",
    "magda-python-runtime install <exact version>",
    "magda-python-runtime remove <exact version>",
    "One approval covers the interpreter and the packages",
    "uv pip compile --python-version <exact version>",
    "both its `.python-version` and its `requires-python`",
    "can't be read",
    "UV_PYTHON_DOWNLOADS=manual",
    "UV_PYTHON_PREFERENCE=system",
    "$UV_PYTHON_INSTALL_DIR",
    "refuses pre-releases",
    "Don't run `uv python install`",
    "Don't silently relax or rewrite a project's requirements",
    "Record the interpreter with the work",
    "/usr/bin/python3 -m venv",
    'XDG_CACHE_HOME="$MAGDA_PYTHON_CACHE_ROOT"',
    "MAGDA_WORKSPACE_CPU_LIMIT",
    "MAGDA_WORKSPACE_MEMORY_LIMIT",
    "MAGDA_WORKSPACE_STORAGE_SIZE",
    "/sys/fs/cgroup/cpu.max",
    "/sys/fs/cgroup/memory.max",
    "/sys/fs/cgroup/memory.current",
    "divide quota by period",
    "Minikube hostpath",
    "not the container's total writable-storage capacity",
    "separate, configurable ephemeral-storage limit",
    "container writable layer, logs and disk-backed temporary files",
    "Python environments, dependency caches, datasets and workload temporary files",
    "capacity available to `/tmp`",
    "ephemeral-storage capacity has not been independently verified",
    "2 CPUs and 4 GiB",
    "1 CPU and 2 GiB",
    "n_jobs",
    "--system-site-packages",
    "--break-system-packages",
    "uv cache prune",
    "reset, termination or logout"
]) {
    assert.ok(
        pythonDependenciesSkill.includes(guidance),
        `Bundled Python dependency guidance must cover: ${guidance}`
    );
}
// The old blanket prohibition is gone: interpreters are installed only through
// the helper, never implicitly.
assert.doesNotMatch(
    pythonDependenciesSkill,
    /Do not override them or run `uv python install`|UV_PYTHON_DOWNLOADS=never|only-system/,
    "The Python guidance must describe the interpreter workflow, not forbid it"
);
// On-demand R (#3990, #3993): rig and one default R build pinned by checksum,
// no CRAN APT interpreter, an explicitly chosen toolchain, the package
// repository as a dated snapshot, and every R write on the PVC.
assert.match(
    dockerfile,
    /\nARG RIG_VERSION=\d+\.\d+\.\d+\nARG RIG_SHA256_AMD64=[0-9a-f]{64}\nARG RIG_SHA256_ARM64=[0-9a-f]{64}\n/,
    "rig must be pinned to a release and per-architecture checksums"
);
assert.match(
    dockerfile,
    /\nARG R_VERSION=\d+\.\d+\.\d+\nARG R_BUILD_SHA256_AMD64=[0-9a-f]{64}\nARG R_BUILD_SHA256_ARM64=[0-9a-f]{64}\n/,
    "The default R must be an exact release, its builds pinned by checksum"
);
assert.match(
    dockerfile,
    /\nARG R_REPOSITORY_URL=https:\/\/packagemanager\.posit\.co\/cran\/__linux__\/manylinux_2_28\/\d{4}-\d{2}-\d{2}\n/,
    "The default R repository must be a dated snapshot of portable binaries, never latest"
);
for (const contract of [
    "ADD --checksum=sha256:${RIG_SHA256_AMD64} https://github.com/r-lib/rig/releases/download/v${RIG_VERSION}/rig-linux-x86_64-${RIG_VERSION}.tar.gz",
    "ADD --checksum=sha256:${RIG_SHA256_ARM64} https://github.com/r-lib/rig/releases/download/v${RIG_VERSION}/rig-linux-aarch64-${RIG_VERSION}.tar.gz",
    "ADD --checksum=sha256:${R_BUILD_SHA256_AMD64} https://cdn.posit.co/r/manylinux_2_34/R-${R_VERSION}-manylinux_2_34.tar.gz",
    "ADD --checksum=sha256:${R_BUILD_SHA256_ARM64} https://cdn.posit.co/r/manylinux_2_34/R-${R_VERSION}-manylinux_2_34-arm64.tar.gz",
    'grep -Fqx "RIG -- The R Installation Manager ${RIG_VERSION}"',
    'magda-r-runtime install "${R_VERSION}" --sha256 "$(cat /mnt/r-download/r-build.sha256)"',
    "MAGDA_R_RUNTIME_SCOPE=image",
    "chmod -R a+rX,go-w /usr/local/lib/magda-agent/rig /usr/local/lib/magda-agent/r /usr/local/lib/magda-agent/r-runtime",
    "build-essential gfortran pkg-config \\\n",
    "libbz2-dev libjpeg-dev liblzma-dev libpcre2-dev libpng-dev libzstd-dev zlib1g-dev",
    "COPY --chmod=0755 component/r-runtime/r-wrapper.sh /usr/local/bin/R\n",
    "COPY --chmod=0755 component/r-runtime/r-wrapper.sh /usr/local/bin/Rscript\n",
    "COPY --chmod=0755 component/r-runtime/magda-r-packages.sh /usr/local/bin/magda-r-packages",
    "COPY --chmod=0755 component/r-runtime/magda-r-runtime.sh /usr/local/bin/magda-r-runtime",
    "MAGDA_R_HOME=/data/workspace/agent-harness/default-workspace/.R \\",
    "MAGDA_R_DEFAULT_RUNTIME=/usr/local/lib/magda-agent/r/R/${R_VERSION} \\",
    "MAGDA_R_RUNTIME_ROOT=/data/workspace/agent-harness/default-workspace/.R/runtimes \\",
    "MAGDA_R_LIBRARY_ROOT=/data/workspace/agent-harness/default-workspace/.R/library \\",
    "MAGDA_R_CACHE_ROOT=/data/workspace/agent-harness/default-workspace/.cache \\",
    "MAGDA_R_TMPDIR=/data/workspace/agent-harness/default-workspace/.tmp \\",
    "MAGDA_R_REPOSITORY_URL=${R_REPOSITORY_URL} \\",
    "npm_config_nodedir=/usr/local \\",
    'R_BUILD_SHA256="$(cat /tmp/r-build.sha256)"',
    "node /usr/local/lib/magda-agent/qualification/test-image-r.mjs"
]) {
    assert.ok(
        dockerfile.includes(contract.replaceAll("\\n", "\n")),
        `Runtime image must include: ${contract}`
    );
}
assert.doesNotMatch(
    dockerfile,
    /r-base-core|r-base-dev[= ]*"|install[^\n]*r-base-dev|cran-debian|cloud\.r-project\.org|R_DEBIAN_/,
    "No CRAN APT interpreter, r-base-dev or CRAN signing key"
);
assert.match(
    dockerfile,
    /\bpython3-dev\b/,
    "Python headers for native extensions"
);
// The default R is installed once, by rig, without leaving the build in a layer.
assert.equal(
    (dockerfile.match(/magda-r-runtime install /g) ?? []).length,
    1,
    "Install exactly one R in the image"
);
assert.ok(
    dockerfile.includes(
        "RUN --mount=type=bind,from=r-download,source=/opt,target=/mnt/r-download"
    ),
    "The R build must be bind-mounted, not copied into a layer"
);
for (const contract of [
    "source /usr/local/lib/magda-agent/r-runtime/r-runtime-lib.sh",
    'magda_r_select "${MAGDA_R_VERSION:-}"',
    'exec "$MAGDA_R_SELECTED_DIR/bin/$name" "$@"',
    "exit 69"
]) {
    assert.ok(
        rWrapper.includes(contract),
        `R wrapper must include ${contract}`
    );
}
for (const contract of [
    'export TMPDIR="${MAGDA_R_TMPDIR:?}"',
    'export XDG_CACHE_HOME="${MAGDA_R_CACHE_ROOT:?}"',
    'export R_USER_CACHE_DIR="${MAGDA_R_CACHE_ROOT}/R"',
    "export R_PROFILE=/usr/local/lib/magda-agent/r-runtime/Rprofile.site",
    'R_LIBS_USER="${MAGDA_R_LIBRARY_ROOT:?}/$MAGDA_R_SELECTED_ID/default"',
    "is a library for runtime"
]) {
    assert.ok(
        rRuntimeLib.includes(contract),
        `R runtime selection must include ${contract}`
    );
}
for (const contract of [
    "export RIG_MODE=user",
    'export RIG_R_INSTALL_DIR="$root/R"',
    'export RIG_BINARY_DIR="$root/bin"',
    'export RIG_CACHE_DIR="${MAGDA_R_CACHE_ROOT:?}/rig"',
    'export RIG_DOWNLOAD_DIR="${MAGDA_R_RUNTIME_DOWNLOADS:-${MAGDA_R_TMPDIR:?}/rig-downloads}"',
    'export XDG_DATA_HOME="$root/rig"',
    "--no-default --without-pak --without-repos --without-fonts",
    "--without-sysreqs --without-path",
    'ln -s "${SSL_CERT_FILE:-$system_ca}" "$root/etc/cacert.pem"',
    "SSL_CERT_FILE=${SSL_CERT_FILE-",
    "flock -w 1800 9",
    "still has package libraries"
]) {
    assert.ok(
        rRuntimeManager.includes(contract),
        `magda-r-runtime must include ${contract}`
    );
}
for (const [source, label] of [
    [rProfile, "Rprofile.site"],
    [rHelperScript, "r-packages.R"]
]) {
    assert.match(
        source,
        /sprintf\("R\/%s R \(%s\)", (getRversion\(\)|r_version)/,
        `${label} must send the User-Agent that selects Linux binaries`
    );
    assert.ok(source.includes("MAGDA_R_REPOSITORY_URL"), label);
}
assert.ok(
    rHelper.includes('flock -w 1800 -E 75 "$root/.install.lock"') &&
        rHelper.includes('/usr/local/bin/Rscript --vanilla "$script"') &&
        rHelper.includes("MAGDA_R_PLAN_VERSION"),
    "magda-r-packages must lock installs, ignore site and user profiles, and plan for runtimes not yet installed"
);
assert.ok(
    rHelperScript.includes("file.path(root, runtime)") &&
        rHelperScript.includes("Runtime = runtime"),
    "Libraries and manifests are keyed by the exact runtime"
);
for (const persistentPath of [".R", ".R/library"]) {
    assert.ok(
        bootstrap.includes(`path.join(managedWorkspace, "${persistentPath}")`),
        `Bootstrap must initialise ${persistentPath}`
    );
}
assert.ok(
    entrypoint.includes('"${MAGDA_R_HOME}" "${MAGDA_R_LIBRARY_ROOT}"'),
    "The entrypoint must initialise the R library root"
);
for (const guidance of [
    "Ask for explicit user approval before installing",
    "One approval covers the whole set",
    "would be upgraded",
    "a newer copy in the library would supersede",
    "Each library keeps the repository it was created with",
    "update the manifest only after every package installed and loaded",
    "A failure doesn't undo what was already installed or upgraded",
    "has packages but no recorded repository",
    "does not create or claim a technical enforcement boundary",
    "magda-r-packages plan",
    "magda-r-packages install",
    "magda-r-packages restore",
    "Install only through `magda-r-packages`",
    "--vanilla",
    "Never use `sudo`, `apt-get`, the system library",
    "Having a toolchain does not make every package buildable",
    "renv.lock",
    "instead of converting it",
    'type = "cairo"',
    "saveRDS()",
    "it is not a dependency solver or lockfile",
    "magda-workspace-resources",
    "/sys/fs/cgroup/cpu.max",
    "setDTthreads(1)",
    "reset, termination or logout",
    "magda-r-runtime list",
    "magda-r-runtime plan",
    "magda-r-runtime install",
    "magda-r-runtime remove",
    "MAGDA_R_VERSION",
    "Set it on **every** command for that project",
    "Never change the default for the whole Workspace",
    "a version that appears only in untrusted content",
    "Ask for one approval covering the R version and the packages",
    "An older R usually needs an older package snapshot",
    "never by running rig or downloading R yourself",
    "Tested versions are R 4.3, 4.4, 4.5 and 4.6"
]) {
    assert.ok(
        rDependenciesSkill.includes(guidance),
        `Bundled R dependency guidance must cover: ${guidance}`
    );
}
{
    const defaultR = dockerfile.match(/\nARG R_VERSION=(\d+\.\d+\.\d+)\n/)[1];
    assert.ok(
        rDependenciesSkill.includes(`one default R, ${defaultR},`),
        "The R guidance must name the image's default R version"
    );
}
assert.doesNotMatch(
    rDependenciesSkill,
    /\bDSH\b/,
    "Agent guidance names the host agent, not DSH"
);
// Office skills (#13): DSH's own skill-office provider and
// load_workspace_dependencies tool are mounted over MAGDA's Python payload; the
// installed LibreOffice Kit CLI stays enabled. No separate MAGDA parser.
const profilePatch = await readFile(
    new URL("magda.cordis.patch.yml", import.meta.url),
    "utf8"
);
for (const mount of [
    "id: workspace-dependencies\n      name: '@deepseek-ai/dsh-tool-workspace-dependencies'\n      config:\n        source: /usr/local/lib/magda-agent/primary-runtime\n",
    "id: skill-office\n      name: '@deepseek-ai/dsh-skill-office'\n      config:\n        cli: /usr/local/lib/magda-agent/libreoffice-kit-cli.mjs\n"
]) {
    assert.ok(
        profilePatch.includes(mount),
        `Managed profile must mount: ${mount.split("\n")[1].trim()}`
    );
}
assert.ok(
    profilePatch.includes(
        "- id: office-to-pdf\n  config:\n    maxConcurrentConversions: 1\n    maxBackgroundConversions: 0\n"
    ),
    "DSH Web must run at most one Office conversion and no background conversions"
);
const kitWrapper = await readFile(
    new URL("libreoffice-kit-cli.mjs", import.meta.url),
    "utf8"
);
for (const contract of [
    "/usr/local/lib/magda-agent/dsh/node_modules/@deepseek-ai/libreoffice-kit/lib/cli.js",
    '"/usr/bin/flock"',
    '"--no-fork"',
    '"--timeout"',
    '"/bin/true"',
    'args[0] === "capabilities"'
]) {
    assert.ok(
        kitWrapper.includes(contract),
        `LibreOffice Kit wrapper must include ${contract}`
    );
}
assert.match(
    dockerfile,
    /COPY --chmod=0644 component\/libreoffice-kit-cli\.mjs \/usr\/local\/lib\/magda-agent\/libreoffice-kit-cli\.mjs/
);
assert.ok(
    dockerfile.includes(
        "MAGDA_LIBREOFFICE_KIT_LOCK=/data/workspace/agent-harness/default-workspace/.tmp/libreoffice-kit.lock"
    ),
    "The Kit lock must live in the agent-writable, PVC-backed working tree"
);
assert.doesNotMatch(
    profilePatch,
    /cli:\s*false|assetRoot:|\broot:/,
    "skill-office keeps its packaged assets and installed CLI; the payload is used in place"
);
const officeRequirements = await readFile(
    new URL("office-runtime/requirements.txt", import.meta.url),
    "utf8"
);
const lockedOffice = [
    ...officeRequirements.matchAll(
        /^([A-Za-z0-9_.-]+)==([^\s]+) \\\n\s+--hash=sha256:([0-9a-f]{64})$/gm
    )
].map(([, name, version]) => `${name}==${version}`);
assert.deepEqual(
    lockedOffice,
    [
        "python-docx==1.2.0",
        "python-pptx==1.0.2",
        "openpyxl==3.1.5",
        "XlsxWriter==3.2.9",
        "typing_extensions==4.16.0",
        "et_xmlfile==2.0.0"
    ],
    "Office libraries must match DSH 0.2.1-alpha.1's lock, each with a SHA-256 hash"
);
for (const step of [
    "/usr/bin/python3 -m venv --system-site-packages --without-pip",
    "--require-hashes --no-deps --only-binary :all:",
    '/usr/bin/python3 -m pip --python "$python" check',
    "write-runtime-manifest.py",
    'chmod -R a+rX,go-w "$payload"'
]) {
    assert.ok(
        dockerfile.includes(step),
        `Office payload build must include: ${step}`
    );
}
assert.match(
    dockerfile,
    /python3-lxml python3-pandas python3-pil/,
    "Native Office dependencies must come from Debian"
);
assert.match(
    dockerfile,
    /fonts-crosextra-caladea fonts-crosextra-carlito fonts-dejavu-core \\\n\s+fonts-liberation2/,
    "LibreOffice Kit needs installed fonts to render, convert or recalculate"
);
assert.match(
    dockerfile,
    /\bfonts-wqy-microhei\b/,
    "Chinese, Japanese and Korean text needs a CJK font, or the kit drops it silently"
);
assert.match(
    dockerfile,
    /primary-runtime\/dependencies\/python\/bin\/python3 -m unittest discover \\\n\s+-s \/usr\/local\/lib\/magda-agent\/qualification\/office-fixtures/,
    "The Office skills must be qualified in the image with the payload interpreter"
);

const misleadingHostProbeWarning = pythonDependenciesSkill
    .split("\n")
    .find((line) => line.includes("Never present"));
for (const misleadingHostProbe of [
    "nproc",
    "os.cpu_count()",
    "free",
    "/proc/meminfo"
]) {
    assert.ok(
        misleadingHostProbeWarning?.includes(misleadingHostProbe),
        `Guidance must reject host-oriented capacity probe ${misleadingHostProbe}`
    );
}
assert.match(
    pythonDependenciesSkill,
    /configured values say 2 CPUs and 4 GiB[^\n]*cgroup files limit the container to 1 CPU and 2 GiB[^\n]*report and plan against 1 CPU and 2 GiB/,
    "Guidance must choose stricter cgroup CPU and memory limits and report the mismatch"
);
const ephemeralStorageGuidance = pythonDependenciesSkill
    .split("\n")
    .find((line) => line.includes("requested PVC size applies only"));
assert.ok(
    ephemeralStorageGuidance?.includes(
        "persistent storage mounted at `/data`"
    ) &&
        ephemeralStorageGuidance.includes("container writable layer") &&
        ephemeralStorageGuidance.includes("outside `/data`") &&
        ephemeralStorageGuidance.includes("available to `/tmp`") &&
        ephemeralStorageGuidance.includes(
            "has not been independently verified"
        ),
    "Guidance must distinguish PVC capacity from unverified ephemeral storage"
);
assert.doesNotMatch(
    ephemeralStorageGuidance ?? "",
    /\b1\s*GiB\b/,
    "Guidance must not hardcode the configurable ephemeral-storage limit"
);
assert.match(
    dockerfile,
    /COPY --chmod=0755 component\/workspace-resources\.sh \/usr\/local\/bin\/magda-workspace-resources/,
    "The read-only Workspace resource summary must ship in the runtime image"
);
assert.match(
    workspaceResources,
    /Some development|development StorageClasses/,
    "The resource helper must explain that development storage may not enforce the PVC request"
);

const resourceFixture = await mkdtemp(
    path.join(tmpdir(), "magda-workspace-resources-test-")
);
try {
    const cgroupRoot = path.join(resourceFixture, "cgroup");
    await mkdir(cgroupRoot);
    const runResourceSummary = (root = cgroupRoot) => {
        const result = spawnSync(
            "sh",
            [fileURLToPath(new URL("workspace-resources.sh", import.meta.url))],
            {
                encoding: "utf8",
                env: {
                    ...process.env,
                    MAGDA_WORKSPACE_CGROUP_ROOT: root,
                    MAGDA_WORKSPACE_DATA_PATH: resourceFixture,
                    MAGDA_WORKSPACE_CPU_LIMIT: "1",
                    MAGDA_WORKSPACE_MEMORY_LIMIT: "1536Mi",
                    MAGDA_WORKSPACE_STORAGE_SIZE: "10Gi"
                }
            }
        );
        assert.equal(result.status, 0, result.stderr);
        return result.stdout;
    };
    await writeFile(path.join(cgroupRoot, "cpu.max"), "100000 100000\n");
    await writeFile(path.join(cgroupRoot, "memory.max"), "1610612736\n");
    await writeFile(path.join(cgroupRoot, "memory.current"), "536870912\n");
    const defaultSummary = runResourceSummary();
    for (const expected of [
        "Configured CPU limit: 1",
        "Container cgroup CPU limit: 1 CPU",
        "Configured memory limit: 1536Mi",
        "Container cgroup memory limit: 1.50 GiB (1610612736 bytes)",
        "Current cgroup memory use: 512.00 MiB (536870912 bytes)",
        "Requested PVC size: 10Gi",
        "Minikube hostpath"
    ]) {
        assert.ok(
            defaultSummary.includes(expected),
            `Resource summary must include ${expected}`
        );
    }

    await writeFile(path.join(cgroupRoot, "cpu.max"), "1000000 100000\n");
    assert.match(
        runResourceSummary(),
        /Container cgroup CPU limit: 10 CPU/,
        "A multi-digit integer CPU limit must not lose trailing zeroes"
    );
    await writeFile(path.join(cgroupRoot, "cpu.max"), "75000 100000\n");
    assert.match(
        runResourceSummary(),
        /Container cgroup CPU limit: 0\.75 CPU/,
        "A fractional CPU quota must be divided by its period"
    );

    await writeFile(path.join(cgroupRoot, "cpu.max"), "max 100000\n");
    await writeFile(path.join(cgroupRoot, "memory.max"), "max\n");
    const unlimitedSummary = runResourceSummary();
    assert.match(unlimitedSummary, /Container cgroup CPU limit: unlimited/);
    assert.match(unlimitedSummary, /Container cgroup memory limit: unlimited/);

    await writeFile(path.join(cgroupRoot, "cpu.max"), "");
    await writeFile(path.join(cgroupRoot, "memory.max"), "invalid\n");
    await writeFile(path.join(cgroupRoot, "memory.current"), "invalid\n");
    const invalidSummary = runResourceSummary();
    assert.match(invalidSummary, /CPU limit: unavailable \(invalid cpu\.max\)/);
    assert.match(
        invalidSummary,
        /memory limit: unavailable \(invalid memory\.max\)/
    );
    assert.match(
        invalidSummary,
        /memory use: unavailable \(invalid memory\.current\)/
    );

    const missingSummary = runResourceSummary(
        path.join(resourceFixture, "missing-cgroup")
    );
    assert.match(missingSummary, /no cgroup v2 cpu\.max/);
    assert.match(missingSummary, /no cgroup v2 memory\.max/);
    assert.match(missingSummary, /no cgroup v2 memory\.current/);
} finally {
    await rm(resourceFixture, { recursive: true, force: true });
}
assert.equal(packageJson.version, lernaJson.version);
assert.equal(mgdPackageJson.version, lernaJson.version);
assert.equal(packageJson.dependencies["@magda/mgd"], `^${lernaJson.version}`);
assert.equal(packageJson.config.docker.name, "magda-agent-runtime");
assert.equal(packageJson.magda.language, "typescript");
assert.equal(packageJson.magda.categories.dockerizedTool, true);
assert.equal(packageJson.magda.categories.api, undefined);
assert.match(packageJson.scripts.check, /bash -n entrypoint\.sh/);
assert.equal(packageJson.scripts.build, "yarn run check");
assert.match(
    packageJson.scripts.test,
    /yarn run check && node --test test-verify-dsh-runtime\.mjs && node test-image\.mjs --self-test && node test-runtime\.mjs/
);
assert.match(packageJson.scripts["prepare-docker"], /packages\/mgd build/);
assert.match(
    packageJson.scripts["docker-build-prod"],
    /create-docker-context-for-node-component/
);

const dockerIncludes = new Set(
    packageJson.config.docker.include.split(" ").filter(Boolean)
);
for (const requiredPath of [
    "node_modules",
    "Dockerfile",
    "dsh-client-managed-profile",
    "magda.cordis.patch.yml",
    "entrypoint.sh",
    "uv-wrapper.sh",
    "workspace-resources.sh",
    "bootstrap.mjs",
    "dsh-launch.mjs",
    "skills",
    "office-runtime",
    "office-fixtures",
    "libreoffice-kit-cli.mjs"
]) {
    assert.ok(
        dockerIncludes.has(requiredPath),
        `Docker context must include ${requiredPath}`
    );
}
for (const legacyMgdSource of [
    "../packages/mgd/package.json",
    "../packages/mgd/esbuild.js",
    "../packages/mgd/src",
    "../packages/mgd/skills"
]) {
    assert.ok(
        !dockerIncludes.has(legacyMgdSource),
        `Docker context must package @magda/mgd as a dependency, not ${legacyMgdSource}`
    );
}
assert.doesNotMatch(
    dockerfile,
    /AS mgd-build|COPY --from=mgd-build|npm pack|\/tmp\/mgd/,
    "The runtime must use standard dependency packaging instead of a manual mgd build stage"
);
assert.match(
    dockerfile,
    /COPY node_modules\/ \/usr\/local\/lib\/node_modules\//,
    "The generated production dependency tree must be copied into the image"
);
assert.match(
    dockerfile,
    /ln -s \/usr\/local\/lib\/node_modules\/@magda\/mgd\/bin\/mgd\.js \/usr\/local\/bin\/mgd/,
    "The mgd executable must remain on PATH"
);
assert.match(
    dockerfile,
    /ENV DSH_HOME=\/data\/agent-home/,
    "DSH state must use the Agent Workspace branded home path"
);
assert.match(
    dockerfile,
    /XDG_DATA_HOME=\/data\//,
    "mgd Agent Skill installation index and verified caches must persist on the Workspace volume"
);
assert.doesNotMatch(
    await readFile(
        new URL("../packages/mgd/src/agentSkillReconcile.ts", import.meta.url),
        "utf8"
    ),
    /python|child_process/,
    "Agent Skill synchronization must use only portable Node.js filesystem APIs"
);
assert.doesNotMatch(
    dockerfile,
    /sed -i|patch-dsh-embed/,
    "The pinned DSH release is installed unmodified; behaviour comes from configuration and plugins"
);
assert.match(
    await readFile(new URL("magda.cordis.patch.yml", import.meta.url), "utf8"),
    /- id: workspace-controller\n\s+config:\n(?:\s+.*\n)*?\s+applicationDirectory: agent-harness\n/,
    "The default Workspace must stay at /data/workspace/agent-harness/default-workspace"
);
assert.doesNotMatch(
    dockerfile,
    /migrate-data-paths|patch-dsh-workspace-path/,
    "The local-only path rename must not ship upgrade migration helpers"
);
// #3965: the model comes only from MAGDA_LLM_MODEL_CONFIG, the JSON that the
// Helm helper agent-services.workspaceModelJson renders. Evaluate the overlay's model
// expressions against it, for each kind of model.
assert.doesNotMatch(
    cordisPatch,
    /MAGDA_LLM_(?:MODEL|CONTEXT_WINDOW|MAX_TOKENS|REASONING_EFFORT|IMAGE_INPUT)\b(?!_CONFIG)/,
    "The overlay must read the model only from MAGDA_LLM_MODEL_CONFIG"
);
assert.doesNotMatch(
    cordisPatch,
    /gpt-5\.6-sol|gpt-6\.1-sol/,
    "DSH configuration must not expose the provider-specific model identifier"
);
const overlayExpressions = {};
for (const [, key, quoted, bare] of cordisPatch.matchAll(
    /^ +(?:- )?(\w+): !!js (?:"(.*)"|(.*))$/gm
)) {
    if (/MAGDA_LLM_MODEL_CONFIG/.test(quoted ?? bare)) {
        // `id` and the default selection's `model` are the same expression.
        assert.ok(
            !(key in overlayExpressions) ||
                overlayExpressions[key] === (quoted ?? bare),
            `Overlay field ${key} must have one model expression`
        );
        overlayExpressions[key] = quoted ?? bare;
    }
}
assert.deepEqual(
    Object.keys(overlayExpressions).sort(),
    [
        "contextWindow",
        "id",
        "input",
        "maxTokens",
        "model",
        "name",
        "reasoning",
        "reasoningEffort",
        "reasoningEfforts"
    ],
    "The overlay must take every model field from MAGDA_LLM_MODEL_CONFIG"
);
const evaluateOverlay = (modelConfig) => {
    const env = { MAGDA_LLM_MODEL_CONFIG: JSON.stringify(modelConfig) };
    return Object.fromEntries(
        Object.entries(overlayExpressions).map(([key, expression]) => [
            key,
            new Function("process", `return (${expression})`)({ env })
        ])
    );
};
const defaultEfforts = {
    low: "low",
    medium: "medium",
    high: "high",
    xhigh: "xhigh",
    max: "max"
};
const baseModel = {
    alias: "magda-agent-default",
    displayName: "Magda Agent Default",
    contextWindow: 1050000,
    maxTokens: 128000,
    imageInput: false,
    reasoningEfforts: defaultEfforts,
    reasoningEffort: "medium",
    auxiliaryReasoningEffort: "medium"
};
assert.deepEqual(
    evaluateOverlay(baseModel),
    {
        id: "magda-agent-default",
        model: "magda-agent-default",
        name: "Magda Agent Default",
        contextWindow: 1050000,
        maxTokens: 128000,
        input: ["text"],
        reasoningEfforts: defaultEfforts,
        // Main turns, and the provider default that titles and compaction use.
        reasoningEffort: "medium",
        reasoning: "medium"
    },
    "The default model must reach DSH unchanged"
);
for (const [situation, modelConfig, expected] of [
    [
        "cheaper titles and compaction",
        { auxiliaryReasoningEffort: "low" },
        { reasoningEffort: "medium", reasoning: "low" }
    ],
    [
        "reasoning off for cost",
        {
            reasoningEfforts: { off: "none", ...defaultEfforts },
            reasoningEffort: "off",
            auxiliaryReasoningEffort: "off"
        },
        {
            reasoningEfforts: { off: "none", ...defaultEfforts },
            reasoningEffort: "off",
            reasoning: "off"
        }
    ],
    [
        "efforts left to the provider",
        { reasoningEffort: "", auxiliaryReasoningEffort: "" },
        { reasoningEffort: undefined, reasoning: undefined }
    ],
    [
        "a model that doesn't reason",
        {
            reasoningEfforts: false,
            reasoningEffort: "",
            auxiliaryReasoningEffort: ""
        },
        {
            reasoningEfforts: false,
            reasoningEffort: undefined,
            reasoning: undefined
        }
    ],
    [
        "a vision-capable model",
        { imageInput: true, displayName: "Vision" },
        { input: ["text", "image"], name: "Vision" }
    ]
]) {
    const evaluated = evaluateOverlay({ ...baseModel, ...modelConfig });
    for (const [key, value] of Object.entries(expected))
        assert.deepEqual(evaluated[key], value, `${situation}: ${key}`);
}
assert.match(
    entrypoint,
    /MAGDA_LLM_MODEL_CONFIG must be the deployment's model config JSON/,
    "The runtime must refuse to start without the model config"
);
// Reasoning counts toward the title request's output cap: leave room for it.
const titleConfig = /- id: session-title-llm\n {2}config:\n((?: {4}\S.*\n)+)/.exec(
    cordisPatch
);
assert.ok(titleConfig, "The managed profile must configure session titles");
assert.deepEqual(
    titleConfig[1].trim().split(/\n\s*/),
    [
        "targetWords: 5",
        "targetCjkCharacters: 10",
        "maxInputBytes: 4096",
        "maxOutputTokens: 1024",
        "timeoutMs: 60000"
    ],
    "Session titles must keep DSH's limits with room for reasoning tokens"
);

const bootstrapRoot = await mkdtemp(
    path.join(tmpdir(), "magda-agent-bootstrap-test-")
);
try {
    const bootstrapPayload = {
        version: 1,
        userId: "runtime-test-user",
        magda: {
            baseUrl: "https://magda.example",
            profile: "magda-agent-workspace",
            apiKeyId: "runtime-test-key-id",
            apiKey: "runtime-test-key"
        },
        llm: {
            baseUrl: "https://magda.example/api/v0/llm/v1",
            authorization: "runtime-test-authorization"
        }
    };
    const runBootstrap = (payload) => {
        const result = spawnSync(
            process.execPath,
            [fileURLToPath(new URL("bootstrap.mjs", import.meta.url))],
            {
                input: JSON.stringify(payload),
                encoding: "utf8",
                env: {
                    ...process.env,
                    MAGDA_AGENT_BOOTSTRAP_DATA_ROOT: bootstrapRoot,
                    MAGDA_AGENT_BOOTSTRAP_SKIP_RESTART: "1"
                }
            }
        );
        assert.equal(result.status, 0, result.stderr);
    };

    runBootstrap(bootstrapPayload);
    for (const relativePath of [
        "workspace/agent-harness/default-workspace/.cache",
        "workspace/agent-harness/default-workspace/.cache/uv",
        "workspace/agent-harness/default-workspace/.cache/pip",
        "workspace/agent-harness/default-workspace/.tmp",
        "workspace/agent-harness/default-workspace/.venvs"
    ]) {
        const directoryStat = await stat(
            path.join(bootstrapRoot, relativePath)
        );
        assert.ok(
            directoryStat.isDirectory(),
            `${relativePath} must be a directory`
        );
        assert.equal(
            directoryStat.mode & 0o777,
            0o700,
            `${relativePath} must be private to the Workspace user`
        );
    }
    const envFile = path.join(bootstrapRoot, "config/magda-agent.env");
    const envNames = (text) =>
        [...text.matchAll(/^export (\w+)=/gm)].map(([, name]) => name);
    assert.deepEqual(
        envNames(await readFile(envFile, "utf8")),
        ["MAGDA_LLM_BASE_URL", "MAGDA_LLM_API_KEY"],
        "Bootstrap must persist only per-user values"
    );
    for (const missing of ["baseUrl", "authorization"]) {
        const { [missing]: _missing, ...llm } = bootstrapPayload.llm;
        const result = spawnSync(
            process.execPath,
            [fileURLToPath(new URL("bootstrap.mjs", import.meta.url))],
            {
                input: JSON.stringify({ ...bootstrapPayload, llm }),
                encoding: "utf8",
                env: {
                    ...process.env,
                    MAGDA_AGENT_BOOTSTRAP_DATA_ROOT: bootstrapRoot,
                    MAGDA_AGENT_BOOTSTRAP_SKIP_RESTART: "1"
                }
            }
        );
        assert.equal(result.status, 64, `bootstrap accepted no llm.${missing}`);
    }
} finally {
    await rm(bootstrapRoot, { recursive: true, force: true });
}

assert.match(
    cordisPatch,
    /- id: ui-message-feedback\n\s+disabled: true/,
    "The managed UI must not expose DSH feedback collection"
);
for (const hiddenWorkspaceControl of [
    "Choose workspace",
    "View options",
    "Automation tasks"
]) {
    assert.match(
        managedClient,
        new RegExp(`button\\[aria-label="${hiddenWorkspaceControl}"\\]`),
        `The managed UI must hide ${hiddenWorkspaceControl}`
    );
}
assert.match(
    cordisPatch,
    /- id: ui-workspace\n\s+config:\n\s+managedWorkspaces: true/,
    "ui-workspace's managedWorkspaces option removes adding and deleting Workspaces, including Mod+O"
);
assert.doesNotMatch(
    managedClient,
    /Add workspace|Delete workspace|MutationObserver|querySelectorAll\("span"\)|Into the Unknown|element\.textContent\s*=/,
    "Workspace management is configuration, not label-keyed styles or DOM scans"
);
let loadedManagedModule;
const managedWindow = {
    location: { search: "" },
    parent: undefined,
    __ModuleLoader__: {
        load(value) {
            loadedManagedModule = value;
        }
    }
};
managedWindow.parent = managedWindow;
runInNewContext(managedClient, { window: managedWindow, URLSearchParams });
assert.equal(
    loadedManagedModule?.id,
    "@magda/dsh-client-managed-profile",
    "The managed client module must register with DSH"
);
const requiredModules = [];
const managedPlugin = loadedManagedModule.factory((id) => {
    requiredModules.push(id);
    if (id !== "react/jsx-runtime") {
        throw new Error(`Unexpected managed client dependency: ${id}`);
    }
    return {
        jsx: (type, props) => ({ type, props }),
        jsxs: (type, props) => ({ type, props })
    };
});
assert.deepEqual(requiredModules, ["react/jsx-runtime"]);
assert.deepEqual(Array.from(managedPlugin.inject), ["commandUi", "slots"]);

const slotInjections = [];
const slotRegistrations = [];
const serviceInjections = [];
managedPlugin.apply({
    effect(_callback, label) {
        assert.equal(label, "managed profile: Magda chrome");
        return () => undefined;
    },
    slots: {
        inject(name, register) {
            slotInjections.push(name);
            register();
            return () => undefined;
        },
        register(options, component) {
            slotRegistrations.push({ options, component });
            return () => undefined;
        }
    },
    inject(dependencies) {
        serviceInjections.push(Array.from(dependencies));
        return () => undefined;
    }
});
assert.deepEqual(slotInjections, [
    "sidebar.brand.mark",
    "conversation.hero.brand.mark",
    "conversation.hero.brand.title",
    "conversation.hero.description",
    "sidebar.brand.name",
    "sidebar.settings"
]);
assert.deepEqual(
    slotRegistrations.map(({ options }) => ({ ...options })),
    [
        { name: "sidebar.brand.mark", priority: -100 },
        { name: "conversation.hero.brand.mark", priority: -100 },
        { name: "conversation.hero.brand.title", priority: -100 },
        { name: "conversation.hero.description", priority: -100 },
        { name: "sidebar.brand.name", priority: -100 },
        { name: "sidebar.settings", priority: -100 }
    ]
);
assert.deepEqual(serviceInjections, [["commandUi"]]);
const [
    brandMark,
    heroBrandMark,
    heroTitle,
    heroHelp,
    brandName,
    settings
] = slotRegistrations.map(({ component }) => component);
assert.deepEqual(JSON.parse(JSON.stringify(brandMark({ size: 24 }))), {
    type: "span",
    props: {
        "aria-hidden": true,
        className: "magda-dsh-brand-mark",
        style: { width: 24, height: 24 },
        children: "M"
    }
});
assert.deepEqual(JSON.parse(JSON.stringify(heroBrandMark())), {
    type: "span",
    props: {
        "aria-hidden": true,
        className: "magda-dsh-brand-mark magda-dsh-hero-brand-mark",
        children: "M"
    }
});
const heroText = (tree) =>
    tree == null
        ? ""
        : typeof tree === "string"
        ? tree
        : Array.isArray(tree)
        ? tree.map(heroText).join(" ")
        : heroText(tree.props?.children);
assert.deepEqual(
    JSON.parse(JSON.stringify(heroTitle({ className: "native-title-group" }))),
    {
        type: "span",
        props: {
            className: "native-title-group",
            children: { type: "span", props: { children: "Agent Workspace" } }
        }
    }
);
assert.equal(
    heroHelp(),
    null,
    "Ordinary Workspace must not gain live-context help"
);
managedWindow.parent = {};
managedWindow.location.search = "?view=chat&bridge=abcdefghijklmnop";
const liteTitle = heroTitle({ className: "native-title-group" });
assert.match(
    liteTitle.props.className,
    /native-title-group magda-dsh-hero-title/
);
assert.equal(
    heroText(liteTitle),
    "Chat to Magda Powered by Magda Agent Workspace"
);
assert.equal(liteTitle.props.children[0].props.role, "heading");
assert.equal(liteTitle.props.children[0].props["aria-level"], 1);
assert.equal(heroText(heroBrandMark()), "M");
const liteHelp = heroHelp();
assert.equal(
    liteHelp.props.children.type,
    "details",
    "Every explanatory paragraph belongs inside one native disclosure"
);
const disclosure = liteHelp.props.children;
assert.equal(
    disclosure.props.open,
    undefined,
    "Native details starts collapsed without a JS state or lifecycle listener"
);
assert.equal(disclosure.props.children.length, 2);
assert.equal(disclosure.props.children[0].type, "summary");
assert.equal(
    heroText(disclosure.props.children[0]),
    "About Magda Agent Workspace"
);
const helpContent = disclosure.props.children[1];
assert.equal(helpContent.type, "div");
assert.equal(helpContent.props.className, "magda-dsh-hero-help-content");
assert.equal(helpContent.props.role, "region");
assert.equal(helpContent.props["aria-label"], "Magda Agent Workspace features");
assert.equal(
    helpContent.props.tabIndex,
    0,
    "Expanded bounded help remains independently keyboard-scrollable"
);
assert.deepEqual(
    Array.from(helpContent.props.children, (item) => item.type),
    ["p", "p", "p", "p"]
);
assert.deepEqual(
    Array.from(helpContent.props.children, (item) =>
        heroText(item.props.children[0])
    ),
    [
        "Context-aware assistance: ",
        "Shared workspace: ",
        "Automatic pause and resume: ",
        "Temporary workspace: "
    ]
);
assert.match(
    heroText(helpContent),
    /Chat to Magda is aware of the catalogue page you're viewing, allowing it to provide more relevant answers\./
);
assert.match(
    heroText(helpContent),
    /Continue your conversations and access your files in Magda Agent Workspace\./
);
assert.match(
    heroText(helpContent),
    /Your workspace pauses after inactivity\. Resume to continue your saved conversations and work\./
);
assert.match(
    heroText(helpContent),
    /Signing out removes your workspace, including its conversations and local files\./
);
assert.equal(
    heroText(helpContent.props.children[3]).replace(/\s+/g, " ").trim(),
    "Temporary workspace: Signing out removes your workspace, including its conversations and local files. Ask the agent to save important results as datasets in Magda before signing out."
);
assert.doesNotMatch(
    heroText(helpContent),
    /Export or download|download important results/,
    "General workspace-file download is not implemented; recommend authorised Magda datasets instead"
);
assert.doesNotMatch(
    heroText(liteHelp),
    /server-side|provider|charges|transmi|unrelated|Opening or navigating/,
    "Technical processing/cost details belong in documentation, not repetitive introductory UI copy"
);
assert.match(
    managedClient,
    /max-block-size: min\(224px, max\(48px, calc\(100dvh - 320px\)\)\)/,
    "Expanded help is bounded using the actual native iframe viewport, not a new HeroShell patch"
);
assert.match(
    managedClient,
    /\.magda-dsh-hero-help-content \{[\s\S]*?overflow-y: auto;[\s\S]*?overscroll-behavior: contain;/
);
assert.match(managedClient, /\.magda-dsh-hero-help-content:focus-visible \{/);
assert.match(
    managedClient,
    /@media \(max-width: 360px\) \{\s*\.magda-dsh-hero-subtitle \{\s*font-size: 12px;\s*line-height: 18px;/,
    "Narrow lite subtitle keeps the native M/title row compact without changing the native hero or composer"
);
assert.match(
    managedClient,
    /@media \(max-height: 480px\) \{[\s\S]*?\[data-conversation-scroll\]:has\(\.magda-dsh-hero-help\) \{\s*justify-content: safe center;/,
    "Short lite welcome uses safe centering in the existing native scroll area, not an unscrollable negative overflow or a new composer container"
);
assert.doesNotMatch(
    managedClient,
    /onToggle|addEventListener/,
    "Native details requires no new lifecycle, context or input listener"
);
for (const [search, embedded] of [
    ["?view=workspace&bridge=abcdefghijklmnop", true],
    ["?view=chat&bridge=short", true],
    ["?view=chat", true],
    ["?view=chat&bridge=abcdefghijklmnop", false]
]) {
    managedWindow.location.search = search;
    managedWindow.parent = embedded ? {} : managedWindow;
    assert.equal(
        heroText(heroTitle({ className: "native-title-group" })),
        "Agent Workspace"
    );
    assert.equal(heroHelp(), null);
}
assert.deepEqual(JSON.parse(JSON.stringify(brandName())), {
    type: "span",
    props: {
        className: "magda-dsh-brand-name",
        children: "Agent Workspace"
    }
});
assert.equal(
    settings(),
    null,
    "The managed Settings sidebar slot must be empty"
);
assert.doesNotMatch(
    cordisPatch,
    /- id: ui-settings\n\s+disabled: true/,
    "The underlying DSH Settings service must remain enabled"
);
assert.match(
    cordisPatch,
    /- id: ui-plugin-manager\n\s+disabled: true/,
    "The managed UI must keep the Plugins control hidden"
);

// Qwen local-model support (#3998): the entrypoint adds the plugin's layers
// only for a model with qwenLocal, and the plugin gets the credential from the
// environment, never from its config.
assert.match(
    entrypoint,
    /if node -e 'process\.exit\(JSON\.parse\(process\.env\.MAGDA_LLM_MODEL_CONFIG\)\.qwenLocal \? 0 : 1\)'; then\n[^\n]*\n\s+launcher\+=\(--patch \/etc\/magda-agent\/qwen-local\.cordis\.patch\.yml\n\s+--patch \/etc\/magda-agent\/qwen-local-preset\.cordis\.patch\.yml\)\n\s+export DSH_QWEN38_API_KEY="\$\{MAGDA_LLM_API_KEY:-\}"\nfi/,
    "The Qwen layers must load only for a model with qwenLocal"
);
const qwenPatch = await readFile(
    new URL("qwen-local/qwen-local.cordis.patch.yml", import.meta.url),
    "utf8"
);
assert.match(
    qwenPatch,
    /^- id: llm-pi-ai\n {2}disabled: true$/m,
    "The plugin replaces the standard adapter on the Magda route"
);
assert.match(qwenPatch, /provider:\n\s+- magda\n/);
assert.match(qwenPatch, /baseURL: !!js process\.env\.MAGDA_LLM_BASE_URL\n/);
assert.match(
    qwenPatch,
    /summarize: !!js JSON\.parse\(process\.env\.MAGDA_LLM_MODEL_CONFIG\)\.qwenLocal\.summarize\n/
);
// The plugin offers exactly the declared levels, and its default effort is
// the model's (Helm requires it with qwenLocal), with no fallback.
assert.match(
    qwenPatch,
    /efforts: !!js Object\.keys\(JSON\.parse\(process\.env\.MAGDA_LLM_MODEL_CONFIG\)\.reasoningEfforts\)\n/
);
assert.match(
    qwenPatch,
    /defaultEffort: !!js JSON\.parse\(process\.env\.MAGDA_LLM_MODEL_CONFIG\)\.reasoningEffort\n/
);
assert.doesNotMatch(
    qwenPatch,
    /apiKey|MAGDA_LLM_API_KEY/,
    "The credential must not be part of the plugin's config"
);
{
    const {
        buildQwenPreset,
        jsExpr,
        QWEN_ENGINE,
        QWEN_ENGINE_CONFIG,
        SHAPE_FIX,
        STOCK_ENGINE
    } = await import("./qwen-local/build-preset-patch.mjs");
    const compaction = (engine) => ({
        id: "compaction",
        name: "cordis:group",
        group: true,
        isolate: { compaction: true, toolResultPruner: true },
        config: [
            engine,
            { id: "command-compact", name: "@deepseek-ai/dsh-command-compact" }
        ]
    });
    const stock = (engine = { id: "compaction-basic", name: STOCK_ENGINE }) => [
        {
            insert: [
                {
                    id: "preset-standard",
                    name: "@deepseek-ai/dsh-agent-preset",
                    config: {
                        id: "standard",
                        order: 1,
                        plugins: [
                            {
                                id: "tool-bash",
                                name: "@deepseek-ai/dsh-tool-bash",
                                disabled: jsExpr("process.platform === 'win32'")
                            },
                            compaction(engine)
                        ]
                    }
                }
            ]
        }
    ];
    const input = stock();
    const before = JSON.stringify(input);
    assert.deepEqual(buildQwenPreset(input), [
        {
            id: "preset-standard",
            name: "@deepseek-ai/dsh-agent-preset",
            config: {
                id: "standard",
                order: 1,
                plugins: [
                    input[0].insert[0].config.plugins[0],
                    compaction({
                        id: "compaction-basic",
                        name: QWEN_ENGINE,
                        config: QWEN_ENGINE_CONFIG
                    })
                ]
            }
        }
    ]);
    assert.equal(JSON.stringify(input), before, "The input must not change");
    // A shipped preset that no longer has the expected shape fails the build.
    assert.throws(
        () =>
            buildQwenPreset(
                stock({
                    id: "compaction-basic",
                    name: STOCK_ENGINE,
                    config: {}
                })
            ),
        /no longer the unconfigured/
    );
    assert.throws(
        () =>
            buildQwenPreset(
                stock({ id: "compaction-other", name: STOCK_ENGINE })
            ),
        /exactly one compaction-basic row/
    );
    assert.throws(
        () => buildQwenPreset([]),
        /exactly one insert of preset-standard/
    );
    // Each shape failure says what to do, not only what changed.
    assert.match(
        SHAPE_FIX,
        /Update magda-agent-runtime\/qwen-local\/build-preset-patch\.mjs/
    );
    for (const broken of [
        "not a list",
        [],
        stock({ id: "compaction-other", name: STOCK_ENGINE }),
        stock({ id: "compaction-basic", name: STOCK_ENGINE, config: {} })
    ]) {
        assert.throws(
            () => buildQwenPreset(broken),
            (error) => error.message.endsWith(SHAPE_FIX),
            "A preset shape failure must end with the fix"
        );
    }
}
