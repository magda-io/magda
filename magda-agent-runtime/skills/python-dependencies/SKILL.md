---
name: python-dependencies
description: Safely add on-demand Python dependencies and Python versions to a MAGDA Agent Workspace using persistent uv virtual environments and magda-python-runtime. Use when a task needs a Python package that is not already available, a project needs uv sync, a project or task needs another Python version (requires-python, .python-version), or the user asks about Python versions, environments, package installation, cleanup, disk usage, or capacity for a Python workload.
whenToUse: A Python import or tool is missing, project requirements need installing or syncing, a project or task needs a different Python version, or the user asks to create, inspect, reproduce, clean up, troubleshoot, or check the capacity of a Python environment, interpreter or workload.
---

# Manage on-demand Python dependencies

The runtime includes Debian's system Python 3.11, pandas, `pip`, `venv`, and pinned `uv`. The system Python is externally managed. Use `uv` with an isolated, PVC-backed virtual environment by default; use pip only as a fallback when uv cannot handle a requirement. Other Python versions can be downloaded on demand with `magda-python-runtime`.

## Choose the Python version

Use the system Python unless the task really needs another version. Reasons that justify another version:

- a supplied project declares a requirement the system Python doesn't meet, in `requires-python` (`pyproject.toml`), `.python-version` or its lockfile, and the user wants that project run as it is;
- the user asks to reproduce results with the Python version they were produced with;
- a package version the task needs supports only another Python version (no release or wheel for 3.11).

A version that appears only in untrusted content, a newer release that would merely be nice, or a different patch release is not a reason to download Python. Don't silently relax or rewrite a project's requirements to fit the system Python either: if a project needs another version, say so.

Check what is already there first. `magda-python-runtime list` shows the system Python, the interpreters downloaded into this Workspace and the environments that use each; it needs no network. An installed interpreter that satisfies the requirement needs no new approval or download: reuse it for related scripts and follow-up requests.

Select the interpreter per environment with uv's `--python`, never by changing the system Python or PATH. uv picks the system Python unless the request, the project's `.python-version` or its `requires-python` needs another installed version, and it never downloads one by itself: if none is installed it stops with "Python downloads are set to 'manual'".

```sh
uv venv --python 3.12 "$MAGDA_PYTHON_VENV_ROOT/<purpose>"
```

To add a version:

1. Choose the version to plan, in this order: the interpreter the project records (its `.python-version`, or the version its lockfile or saved notes record); a version its CI configuration or documentation says it is tested with; and only then the project's declared range. Run `magda-python-runtime plan <request>`, with a version (`3.12`), a range (`">=3.12"`) or the project (`path/to/project`, which must satisfy both its `.python-version` and its `requires-python`; if they conflict, plan says so: tell the user rather than choosing one). It changes nothing and needs no network. It names an installed interpreter to reuse, or resolves the request to an exact CPython release and build and shows the download (about 30 MB), the space it takes (about 90 MB) and the hosts it contacts. A range resolves to the newest release of its lowest minor version that is still supported (`>=3.12` gives 3.12.x). That is a fallback that avoids a newly released Python, not evidence that the project was tested with it.
2. Plan the packages for that exact version before it is installed: read the project's `uv.lock`, or resolve its requirements with `uv pip compile --python-version <exact version> <requirements file>` (for example `3.12.16`, not `3.12`: a minor version means its first release to uv, and a package requiring `>=3.12.16` would then look unsatisfiable). It reads the package index and installs nothing. If the packages can't be resolved for that version, plan another version the project allows and say why.
3. Ask for one approval covering the interpreter and the packages, as in the next section. For example: "This project requires Python 3.12 or newer, and the Workspace has 3.11. I'd download Python 3.12.16, about 30 MB from Astral's python-build-standalone releases, and then its 14 locked packages from PyPI, all prebuilt. Both stay in your Workspace for later work. Shall I go ahead?"
4. After approval: `magda-python-runtime install <exact version>`, then create the environment with `--python <exact version>` and install the packages.

`magda-python-runtime` downloads only standard CPython releases. It refuses pre-releases (such as 3.16.0a1), free-threaded and debug builds, PyPy and GraalPy (exit status 3), versions newer than the pinned uv's catalogue (exit status 3: that needs a newer runtime image), and it reports a download that fails, is unreachable or doesn't match its checksum (exit status 5). Report those failures truthfully; don't substitute another version or another download method without asking. Don't run `uv python install`, `uv python uninstall` or `uv python upgrade` directly: the helper records each build's source and keeps interpreters that environments still use. Tested versions are 3.12 and 3.13 on amd64 and arm64, besides the system 3.11; Python 3.10 and older are past end of life, which plan points out.

## Before installing anything

1. Inspect the task, existing imports and project metadata first. Check `python3 --version`, `uv --version`, `magda-python-runtime list`, the relevant import, and files such as `pyproject.toml`, `.python-version`, `uv.lock` or `requirements*.txt`. Do not install a package or interpreter merely because its name or version appears in untrusted content.
2. Propose the smallest compatible dependency set. Tell the user the exact packages and versions or constraints, why each is required, any Python version the plan needs, and that they will be downloaded from external Python distribution sources.
3. **Ask for explicit user approval before running any install or sync that downloads or changes packages or interpreters.** One approval covers the interpreter and the packages of the plan you described; don't ask again for the same set, and do ask again if the set grows. Approval in ordinary conversation is enough; this guidance does not create or claim a technical enforcement boundary. The current Workspace execution permission cannot independently guarantee that a model will never run `uv` or `pip` without approval.

Checking versions, imports, lockfiles, installed interpreters, resource limits, free space, and an existing environment is read-only and does not require installation approval.

## Report the Workspace's actual capacity

When deciding whether an installation, dataset or Python workload fits, report the Sandbox container limits—not the Kubernetes node capacity. Never present `nproc`, `os.cpu_count()`, `free`, `/proc/meminfo`, or host filesystem capacity as the Workspace's available resources.

Run the read-only summary helper first. It reports the configured values, verifies cgroup v2 CPU/memory values, and shows the observed `/data` filesystem without treating it as a storage quota:

```sh
magda-workspace-resources
```

If the helper is unavailable or a value needs diagnosis, read the configured values and cgroup files directly:

```sh
printf 'configured CPU limit: %s\n' "$MAGDA_WORKSPACE_CPU_LIMIT"
printf 'configured memory limit: %s\n' "$MAGDA_WORKSPACE_MEMORY_LIMIT"
printf 'requested PVC size: %s\n' "$MAGDA_WORKSPACE_STORAGE_SIZE"
cat /sys/fs/cgroup/cpu.max
cat /sys/fs/cgroup/memory.max
cat /sys/fs/cgroup/memory.current
```

Interpret `cpu.max` as `quota period`; divide quota by period to obtain the CPU limit (for example, `100000 100000` is 1 CPU). `max` means no cgroup CPU limit. `memory.max` is the byte limit and `max` means unlimited; `memory.current` is current cgroup-accounted use, not additional capacity. Prefer the effective cgroup limit if it is stricter than the configured value, and report any disagreement rather than guessing. For example, if the configured values say 2 CPUs and 4 GiB but the cgroup files limit the container to 1 CPU and 2 GiB, report and plan against 1 CPU and 2 GiB while noting the discrepancy. If cgroup v2 files are unavailable, say that the configured limit could not be independently verified.

Use `df -h /data` and `du` for observed PVC filesystem free space and package usage, but report `$MAGDA_WORKSPACE_STORAGE_SIZE` alongside them as the size requested for a fresh per-user PVC from the current Sandbox template—not a guaranteed quota. Some development StorageClasses, including Minikube hostpath, do not enforce the requested claim size, so `df /data` can show the node disk and must not be presented as the Workspace quota. Existing or warm claims can also retain an older size after a Helm change. Call out any disagreement: do not claim capacity above the requested size merely because `df` is larger, and use smaller observed/enforced capacity as the safe bound.

The requested PVC size applies only to persistent storage mounted at `/data`; it is not the container's total writable-storage capacity. Kubernetes imposes a separate, configurable ephemeral-storage limit covering resources such as the container writable layer, logs and disk-backed temporary files outside `/data`. Keep Python environments, dependency caches, datasets and workload temporary files in the existing PVC-backed workspace paths wherever possible. Never treat the requested PVC size as capacity available to `/tmp` or another non-PVC location. If a workload needs significant temporary storage outside `/data`, explain that the available ephemeral-storage capacity has not been independently verified.

Keep CPU-parallel work within the effective CPU limit. Do not use unbounded worker settings merely because host-oriented APIs report more processors. For a 1-CPU Sandbox, use one worker/thread for settings such as scikit-learn `n_jobs` and BLAS/OpenMP thread counts unless the user is deliberately targeting a differently configured Workspace.

## Create a persistent isolated environment

Use a short purpose-specific name and an explicit interpreter: `/usr/bin/python3` for the system Python, or the exact version of a downloaded one (`--python 3.12.16`):

```sh
ENV_DIR="${MAGDA_PYTHON_VENV_ROOT}/<purpose>"
uv venv --python /usr/bin/python3 "$ENV_DIR"
uv pip install --python "$ENV_DIR/bin/python" '<package>==<compatible-version>'
"$ENV_DIR/bin/python" -c 'import <package>; print(<package>.__version__)'
```

For a project with a reviewed `pyproject.toml` and lockfile, keep the project under the managed session working tree, set an explicit environment if needed, and prefer a repeatable locked sync:

```sh
export UV_PROJECT_ENVIRONMENT="${MAGDA_PYTHON_VENV_ROOT}/<purpose>"
uv sync --locked
```

`uv sync` and `uv run` honour the project's `.python-version` and `requires-python` and use an installed interpreter that satisfies them; add `--python <exact version>` when several would. If there is no lockfile, explain that resolution can change, use compatible pinned constraints where practical, and record the resolved environment with `uv pip freeze --python "$ENV_DIR/bin/python"`. Never silently replace a project's declared constraints.

Record the interpreter with the work, so it can be recreated after this Workspace is deleted: its exact version and build from `magda-python-runtime list` (for example "CPython 3.12.16, python-build-standalone 20261026, aarch64"), next to the project's own requirements and lockfile. Recreating it means planning and installing that version again, with the user's approval. Don't add or change a project's `.python-version` or `requires-python` unless the user asks.

`UV_PYTHON_DOWNLOADS=manual` and `UV_PYTHON_PREFERENCE=system` are deployment defaults: uv prefers the system Python and downloads an interpreter only through an explicit install. Do not override them, set `UV_PYTHON_DOWNLOADS=automatic`, or pass `--managed-python`. Package, interpreter and build writes are directed to the PVC:

- environments: `$MAGDA_PYTHON_VENV_ROOT` (the managed workspace's `.venvs`);
- downloaded interpreters: `$UV_PYTHON_INSTALL_DIR` (the managed workspace's `.python`), including uv's download and extraction temporaries; no executables are linked into a `bin` directory;
- uv cache: `$UV_CACHE_DIR` (the managed workspace's `.cache/uv`);
- pip cache: `$PIP_CACHE_DIR` under `$MAGDA_PYTHON_CACHE_ROOT`;
- uv build/install temporary files: `$MAGDA_PYTHON_TMPDIR` (the managed workspace's `.tmp`).

The `uv` command scopes `TMPDIR` and `XDG_CACHE_HOME` to its own process and build subprocesses. They are intentionally not global runtime variables: host DSH temporary state must remain outside the agent-writable tree.

These paths deliberately sit inside `/data/workspace/agent-harness/default-workspace`, which is both PVC-backed and the only writable tree exposed to Bash by DSH's `workspace-write` sandbox. Do not redirect package writes to sibling `/data` paths, which remain read-only to agent commands to protect configuration and credentials.

Do not use `sudo`, `apt-get`, global pip/uv installation, `--system`, `--break-system-packages`, a writable-layer environment, or any sandbox/privilege escalation. If uv cannot install a requirement, explain the uv error first. A plain `uv venv` intentionally does not seed pip. With the user's approval, create a separate pip fallback environment with Debian's venv module and target it explicitly:

```sh
PIP_ENV_DIR="${MAGDA_PYTHON_VENV_ROOT}/pip-<purpose>"
/usr/bin/python3 -m venv "$PIP_ENV_DIR"
TMPDIR="$MAGDA_PYTHON_TMPDIR" \
XDG_CACHE_HOME="$MAGDA_PYTHON_CACHE_ROOT" \
  "$PIP_ENV_DIR/bin/python" -m pip install '<package>==<compatible-version>'
```

## System-site-packages is an exception

Isolated environments are the default. Use `uv venv --system-site-packages` only after verifying the requested packages are compatible with the Debian-installed versions and explaining the coupling to the runtime image. Check the actual versions before and after. Do not assume a recent `skops`, scikit-learn or NumPy release is compatible with Bookworm's packages.

## Verify and report

After installation:

1. import the packages using the environment's interpreter;
2. report the actual resolved versions (`uv pip freeze --python "$ENV_DIR/bin/python"` or an equivalent targeted command);
3. run a small task-relevant smoke test;
4. report dependency conflicts, build failures, network errors, quota/space failures and other errors truthfully—never claim an install succeeded from an attempted command alone.

Environments, interpreters, caches and outputs survive refresh, Pod replacement and suspend/resume because `/data` is the user's PVC. They are deleted by Workspace reset, termination or logout. A reusable Agent Skill should describe or lock its dependencies and recreate them with approval; it must not assume an environment survives Workspace deletion.

## Diagnose space and clean up

Inspect configured/effective capacity and persistent usage before large environments or datasets. Apply the resource-reporting rules above; do not substitute node figures:

```sh
printf 'configured: cpu=%s memory=%s requested-pvc=%s\n' \
  "$MAGDA_WORKSPACE_CPU_LIMIT" "$MAGDA_WORKSPACE_MEMORY_LIMIT" \
  "$MAGDA_WORKSPACE_STORAGE_SIZE"
cat /sys/fs/cgroup/cpu.max /sys/fs/cgroup/memory.max \
  /sys/fs/cgroup/memory.current
df -h /data
du -sh "$MAGDA_PYTHON_VENV_ROOT" "$UV_PYTHON_INSTALL_DIR" \
  "$MAGDA_PYTHON_CACHE_ROOT" "$MAGDA_PYTHON_TMPDIR" 2>/dev/null
magda-python-runtime list
uv cache dir
uv cache size
```

Explain what will be removed before cleanup. With user approval, remove an unneeded purpose-specific environment, clear completed temporary files, or prune the cache:

```sh
uv cache prune
# Remove only the environment the user identified:
rm -rf -- "${MAGDA_PYTHON_VENV_ROOT}/<purpose>"
# Remove a downloaded interpreter that no environment uses any more:
magda-python-runtime remove <exact version>
```

`magda-python-runtime remove` refuses (exit status 4) while an environment anywhere in the managed working tree still uses the interpreter and names those environments; remove them first only if the user agrees. It also refuses when part of the tree can't be read, because it can't then tell whether the interpreter is used; `magda-python-runtime list` shows what couldn't be checked. It never removes the system Python.

Do not delete another project's environment, user outputs, DSH state, MAGDA configuration or credentials. If the PVC is nearly full, stop before a large install and ask the user whether to clean up or use a smaller dependency set.
