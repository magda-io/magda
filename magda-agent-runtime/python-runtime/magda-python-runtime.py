#!/usr/bin/python3 -I
"""magda-python-runtime: list, plan, install and remove Python interpreters.

uv downloads CPython builds on demand into this Workspace's storage
($UV_PYTHON_INSTALL_DIR). This helper adds what uv leaves out: it refuses
pre-releases and non-standard builds, records each build's source, plans an
install without changing anything, and removes an interpreter only when no
environment uses it. Run `magda-python-runtime help` for the commands.
"""

import json
import os
import platform
import re
import subprocess
import sys
from datetime import datetime, timezone

USAGE = """\
Usage: magda-python-runtime <command> [arguments]

Commands:
  list [--json]          Show the Python interpreters (Debian's system Python and
                         those downloaded into this Workspace) and the
                         environments that use each. Offline.
  plan REQUEST [--json]  Show the interpreter REQUEST needs: an installed one to
                         reuse, or the exact build it would download. Offline;
                         changes nothing.
  install VERSION        Download and install an exact CPython release (as shown
                         by plan) into this Workspace's storage. Ask the user
                         first: it downloads about 30 MB.
  remove VERSION         Remove a downloaded interpreter that no environment uses.

REQUEST is a version (3.12), an exact version (3.12.16), a range (">=3.12" or
">=3.10,<3.13"), or a project: a directory, pyproject.toml or .python-version
file (its .python-version, else its requires-python). An installed interpreter
that satisfies it is reused; otherwise a range resolves to the newest release of
its lowest minor version that is still supported (">=3.12" gives 3.12.x).

Select an interpreter with uv itself, for example
  uv venv --python 3.12 "$MAGDA_PYTHON_VENV_ROOT/<purpose>"
uv uses Debian's Python unless a request, .python-version or requires-python
needs another installed version, and never downloads one by itself.
"""

# Python's release-cycle end-of-life dates for versions uv still offers.
END_OF_LIFE = {"3.8": "2024-10", "3.9": "2025-10", "3.10": "2026-10", "3.11": "2027-10"}
DOWNLOAD_HOSTS = (
    "releases.astral.sh (Astral's copy of python-build-standalone), falling back to "
    "github.com and its release-asset host (release-assets.githubusercontent.com)"
)
UPSTREAM_PREFIXES = ("https://releases.astral.sh/github/python-build-standalone/releases/download",)
SOURCE_RECORD = "MAGDA-PYTHON-SOURCE.json"
SUPPORTED = "standard CPython releases (not pre-releases, free-threaded or debug builds, PyPy or GraalPy)"


class Failure(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def arch():
    machine = platform.machine()
    return {"amd64": "x86_64", "arm64": "aarch64"}.get(machine, machine)


def install_dir():
    directory = os.environ.get("UV_PYTHON_INSTALL_DIR")
    if not directory:
        raise Failure(78, "UV_PYTHON_INSTALL_DIR is not set")
    return directory


def uv(*args, check=True):
    result = subprocess.run(["uv", *args], capture_output=True, text=True)
    if check and result.returncode != 0:
        raise Failure(70, f"uv {' '.join(args)} failed:\n{result.stderr.strip()}")
    return result


def uv_json(*args):
    return json.loads(uv(*args, "--output-format", "json").stdout or "[]")


def uv_version():
    return uv("--version").stdout.split()[1]


def is_final(version):
    return re.fullmatch(r"\d+\.\d+\.\d+", version) is not None


def version_key(version):
    return tuple(int(part) for part in version.split("."))


def minor_of(version):
    return ".".join(version.split(".")[:2])


def standard(entry):
    return (
        entry.get("implementation") == "cpython"
        and entry.get("variant") == "default"
        and entry.get("libc") == "gnu"
        and entry.get("os") == "linux"
        and entry.get("arch") == arch()
        and is_final(entry.get("version", ""))
    )


# uv lists each build's download URL, on the operator's mirror when one is set
# (UV_PYTHON_INSTALL_MIRROR): <mirror or upstream>/<build>/<file>.
def build_of(url):
    match = re.search(r"/(\d{8})/[^/]+$", url or "")
    return match.group(1) if match else None


def upstream_url(url):
    """The build's URL on python-build-standalone's own release host."""
    match = re.search(r"/(\d{8}/[^/]+)$", url or "")
    return f"{UPSTREAM_PREFIXES[0]}/{match.group(1)}" if match else url


def hosts():
    mirror = os.environ.get("UV_PYTHON_INSTALL_MIRROR")
    if mirror:
        host = re.sub(r"^[a-z]+://([^/]*).*$", r"\1", mirror) or mirror
        return f"the operator's mirror ({host})"
    return DOWNLOAD_HOSTS


def read_request(spec):
    """A uv version request, and where it came from."""
    path = spec
    if os.path.isdir(path):
        for name in (".python-version", "pyproject.toml"):
            if os.path.isfile(os.path.join(path, name)):
                path = os.path.join(path, name)
                break
        else:
            raise Failure(4, f"{spec} has no .python-version or pyproject.toml")
    if os.path.isfile(path):
        if os.path.basename(path) == "pyproject.toml":
            import tomllib

            try:
                with open(path, "rb") as file:
                    project = tomllib.load(file).get("project", {})
            except (OSError, tomllib.TOMLDecodeError) as cause:
                raise Failure(4, f"cannot read {path}: {cause}")
            request = project.get("requires-python")
            if not request:
                raise Failure(4, f"{path} declares no requires-python")
            return request.strip(), f"{path} requires Python {request.strip()}"
        with open(path, encoding="utf-8") as file:
            lines = [line.strip() for line in file if line.strip() and not line.startswith("#")]
        if not lines:
            raise Failure(4, f"{path} names no Python version")
        return lines[0], f"{path} names Python {lines[0]}"
    return spec.strip(), None


def check_request(request):
    """Refuse requests for builds this Workspace doesn't support."""
    plain = re.sub(r"^(cpython|python)@?", "", request.lower())
    if re.search(r"(pypy|graalpy|pyodide)", plain) or re.search(r"\d(t|d|\+freethreaded|\+debug)\b", plain):
        raise Failure(3, f"'{request}' is not supported: this Workspace downloads only {SUPPORTED}")
    if re.search(r"(a|b|rc)\d*$|dev", plain):
        raise Failure(3, f"'{request}' is a pre-release; this Workspace downloads only {SUPPORTED}")
    if not re.fullmatch(r"[0-9.,<>=!~* ]+", plain):
        raise Failure(64, f"unsupported request '{request}': use a version (3.12), an exact version (3.12.16), a range (\">=3.12\") or a project path")
    return plain


def environments():
    """Virtual environments in the managed working tree: (path, interpreter home)."""
    venv_root = os.environ.get("MAGDA_PYTHON_VENV_ROOT")
    roots = [r for r in (venv_root, os.path.dirname(venv_root) if venv_root else None) if r]
    skip = {".python", ".cache", ".tmp", ".R", ".git", "node_modules", "__pycache__"}
    found = {}
    for root in roots:
        base_depth = root.rstrip("/").count("/")
        for directory, subdirs, files in os.walk(root):
            if "pyvenv.cfg" in files:
                home = None
                try:
                    with open(os.path.join(directory, "pyvenv.cfg"), encoding="utf-8") as file:
                        for line in file:
                            key, _, value = line.partition("=")
                            if key.strip() == "home":
                                home = value.strip()
                except OSError:
                    pass
                if home:
                    found[os.path.realpath(directory)] = os.path.realpath(home)
                subdirs[:] = []
                continue
            subdirs[:] = [d for d in subdirs if d not in skip]
            if directory.count("/") - base_depth >= 6:
                subdirs[:] = []
    return sorted(found.items())


def installed():
    """Installed standard CPython interpreters, system and downloaded."""
    managed_root = os.path.realpath(install_dir())
    result = []
    seen = set()
    for entry in uv_json("python", "list", "--only-installed"):
        if entry.get("implementation") != "cpython" or entry.get("variant") != "default":
            continue
        executable = entry["path"]
        if not os.path.isabs(executable):
            executable = os.path.join(os.getcwd(), executable)
        real = os.path.realpath(executable)
        if real in seen:
            continue
        seen.add(real)
        managed = real.startswith(managed_root + os.sep)
        prefix = os.path.dirname(os.path.dirname(real))
        item = {
            "version": entry["version"],
            "key": entry["key"],
            "managed": managed,
            "executable": real,
            "prefix": prefix,
        }
        if managed:
            item["build"] = read_text(os.path.join(prefix, "BUILD"))
            record = read_json(os.path.join(prefix, SOURCE_RECORD))
            item["source"] = record.get("url") if record else None
            item["installedBy"] = "magda-python-runtime" if record else "uv"
        else:
            item["source"] = "the runtime image (Debian package python3)"
        result.append(item)
    envs = environments()
    for item in result:
        item["environments"] = [
            path for path, home in envs
            if home == os.path.dirname(item["executable"])
            or (item["managed"] and home.startswith(item["prefix"] + os.sep))
        ]
    return sorted(result, key=lambda i: (i["managed"], version_key(i["version"])))


def read_text(path):
    try:
        with open(path, encoding="utf-8") as file:
            return file.read().strip() or None
    except OSError:
        return None


def read_json(path):
    try:
        with open(path, encoding="utf-8") as file:
            return json.load(file)
    except (OSError, ValueError):
        return None


def downloads(request):
    """The catalogue's builds for a request, standard ones first."""
    entries = uv_json("python", "list", "--only-downloads", "--all-versions", request)
    return [e for e in entries if standard(e)], entries


def end_of_life(version):
    date = END_OF_LIFE.get(minor_of(version))
    if date and date <= datetime.now(timezone.utc).strftime("%Y-%m"):
        return f"Python {minor_of(version)} reached end of life in {date} and no longer receives security fixes."
    return None


def cmd_list(args):
    items = installed()
    if "--json" in args:
        print(json.dumps(items, indent=2))
        return 0
    print(f"{'VERSION':<9} {'SOURCE':<11} {'BUILD':<9} ENVIRONMENTS")
    for item in items:
        kind = "downloaded" if item["managed"] else "system"
        envs = ", ".join(item["environments"]) or "none"
        print(f"{item['version']:<9} {kind:<11} {item.get('build') or '-':<9} {envs}")
        print(f"          {item['executable']}")
    print()
    print("Select one with uv's --python, e.g. uv venv --python 3.12 \"$MAGDA_PYTHON_VENV_ROOT/<purpose>\"")
    return 0


def choose(matches):
    """The build to download for a request: the newest patch release of the
    lowest minor version that is still supported. A range's lower bound is what
    a project declares it works with, and an established version is the most
    likely to have wheels for its packages. If every match is past end of life,
    the newest."""
    supported = [e for e in matches if not end_of_life(e["version"])]
    if not supported:
        return max(matches, key=lambda e: version_key(e["version"]))
    lowest = min(version_key(minor_of(e["version"])) for e in supported)
    return max(
        (e for e in supported if version_key(minor_of(e["version"])) == lowest),
        key=lambda e: version_key(e["version"]),
    )


def plan(spec):
    request, origin = read_request(spec)
    request = check_request(request)
    try:
        found = uv_json("python", "list", "--only-installed", request)
    except Failure as failure:
        if "Invalid version request" in str(failure):
            raise Failure(3, f"Python {request} is not offered: {str(failure).splitlines()[-1].removeprefix('error: ')}")
        raise
    candidates = [i for i in installed() if i["key"] in {e["key"] for e in found}]
    result = {"request": request, "origin": origin}
    if candidates:
        system = [c for c in candidates if not c["managed"]]
        chosen = system[0] if system else max(candidates, key=lambda c: version_key(c["version"]))
        result.update(action="reuse", interpreter=chosen)
        return result
    matches, everything = downloads(request)
    if not matches:
        if any(not is_final(e["version"]) for e in everything):
            raise Failure(3, f"Python {request} exists only as a pre-release; this Workspace downloads only {SUPPORTED}")
        if everything:
            raise Failure(3, f"Python {request} is available only as builds this Workspace does not support; it downloads {SUPPORTED}")
        newest = downloads(">=3")[0]
        latest = max((e["version"] for e in newest), key=version_key, default="none")
        raise Failure(
            3,
            f"uv {uv_version()} has no CPython build matching '{request}' for {arch()} Linux "
            f"(its newest is {latest}). A Python release newer than uv's catalogue needs a newer uv in the runtime image.",
        )
    chosen = choose(matches)
    result.update(
        action="download",
        version=chosen["version"],
        key=chosen["key"],
        build=build_of(chosen["url"]),
        url=chosen["url"],
        hosts=hosts(),
        endOfLife=end_of_life(chosen["version"]),
        installDir=os.path.join(install_dir(), chosen["key"]),
    )
    return result


def cmd_plan(args):
    json_out = "--json" in args
    args = [a for a in args if a != "--json"]
    if len(args) != 1:
        raise Failure(64, "plan needs one REQUEST")
    result = plan(args[0])
    if json_out:
        print(json.dumps(result, indent=2))
        return 0
    if result["origin"]:
        print(result["origin"] + ".")
    if result["action"] == "reuse":
        chosen = result["interpreter"]
        kind = "the image's system Python" if not chosen["managed"] else "downloaded earlier"
        print(f"Python {chosen['version']} ({kind}, {chosen['executable']}) satisfies {result['request']}: nothing to download.")
        print(f"Use it with: uv venv --python {chosen['version']} \"$MAGDA_PYTHON_VENV_ROOT/<purpose>\"")
        return 0
    print(f"No installed Python satisfies {result['request']}. It resolves to CPython {result['version']} "
          f"(python-build-standalone build {result['build']}, {arch()} Linux).")
    print(f"Download:    {result['url']} (about 30 MB; uv verifies its SHA-256)")
    print(f"Installs to: {result['installDir']} (about 90 MB on this Workspace's storage)")
    print(f"Hosts:       {result['hosts']}")
    if result["endOfLife"]:
        print(f"Note:        {result['endOfLife']}")
    print()
    print(f"Installing it needs the user's approval. Then: magda-python-runtime install {result['version']}")
    print("Plan the packages for it before asking, so one approval covers both: read the project's uv.lock, or resolve")
    print(f"its requirements with uv pip compile --python-version {minor_of(result['version'])} <requirements> (installs nothing).")
    return 0


def find_managed(version):
    for item in installed():
        if item["managed"] and (item["version"] == version or item["key"] == version):
            return item
    return None


def cmd_install(args):
    if len(args) != 1:
        raise Failure(64, "install needs one exact VERSION, such as 3.12.16 (see magda-python-runtime plan)")
    version = args[0]
    check_request(version)
    if not is_final(version):
        raise Failure(64, f"install needs an exact version such as 3.12.16, not '{version}': run magda-python-runtime plan {version} first")
    existing = find_managed(version)
    if existing:
        print(f"Python {version} is already installed ({existing['executable']}): nothing to download.")
        return 0
    matches, _ = downloads(version)
    if not matches:
        raise Failure(3, f"uv {uv_version()} has no standard CPython {version} build for {arch()} Linux")
    entry = matches[0]
    started = datetime.now(timezone.utc)
    print(f"Downloading CPython {version} (build {build_of(entry['url'])}) from {hosts()}...", file=sys.stderr)
    result = uv("python", "install", "--no-bin", entry["key"], check=False)
    if result.returncode != 0:
        message = result.stderr.strip()
        if "No download found" in message:
            raise Failure(3, f"no CPython {version} build is available:\n{message}")
        if "Hash mismatch" in message:
            raise Failure(5, f"the download did not match its expected SHA-256 and was discarded:\n{message}")
        raise Failure(5, f"downloading CPython {version} failed (is {hosts()} reachable?):\n{message}")
    item = find_managed(version)
    if not item:
        raise Failure(70, f"uv reported success but no CPython {version} is installed")
    check = subprocess.run(
        [item["executable"], "-I", "-c", "import platform, ssl, sys, sysconfig; print(platform.python_version()); print(sysconfig.get_paths()['include'])"],
        capture_output=True, text=True,
    )
    lines = check.stdout.split()
    if check.returncode != 0 or not lines or lines[0] != version:
        raise Failure(70, f"the installed interpreter does not run as Python {version}: {check.stderr.strip()}")
    record = {
        "implementation": "cpython",
        "version": version,
        "key": entry["key"],
        "arch": arch(),
        "build": build_of(entry["url"]),
        "url": entry["url"],
        "upstreamUrl": upstream_url(entry["url"]),
        "uv": uv_version(),
        "installedAt": started.strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    with open(os.path.join(item["prefix"], SOURCE_RECORD), "w", encoding="utf-8") as file:
        json.dump(record, file, indent=2)
        file.write("\n")
    seconds = (datetime.now(timezone.utc) - started).total_seconds()
    print(f"Installed CPython {version} (build {record['build']}, {arch()}) in {seconds:.0f}s: {item['executable']}")
    print(f"Headers:   {lines[1] if len(lines) > 1 else 'unknown'}")
    print(f"Use it:    uv venv --python {version} \"$MAGDA_PYTHON_VENV_ROOT/<purpose>\"")
    return 0


def cmd_remove(args):
    if len(args) != 1:
        raise Failure(64, "remove needs one exact VERSION, such as 3.12.16")
    item = find_managed(args[0])
    if not item:
        if any(i["version"] == args[0] for i in installed()):
            raise Failure(4, f"Python {args[0]} is the image's system Python and cannot be removed")
        raise Failure(4, f"no downloaded Python {args[0]} is installed (see magda-python-runtime list)")
    if item["environments"]:
        raise Failure(
            4,
            f"Python {item['version']} is used by: {', '.join(item['environments'])}. "
            "Remove those environments first (with the user's approval), or keep the interpreter.",
        )
    result = uv("python", "uninstall", item["key"], check=False)
    if result.returncode != 0:
        raise Failure(70, f"uv python uninstall failed:\n{result.stderr.strip()}")
    print(f"Removed Python {item['version']} ({item['prefix']}).")
    return 0


def main(argv):
    if not argv or argv[0] in ("help", "-h", "--help"):
        print(USAGE, end="")
        return 0 if argv else 64
    commands = {"list": cmd_list, "plan": cmd_plan, "install": cmd_install, "remove": cmd_remove}
    command = commands.get(argv[0])
    if not command:
        print(USAGE, end="", file=sys.stderr)
        return 64
    try:
        return command(argv[1:])
    except Failure as failure:
        print(f"magda-python-runtime: {failure}", file=sys.stderr)
        return failure.status


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
