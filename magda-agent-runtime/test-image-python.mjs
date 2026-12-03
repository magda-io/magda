#!/usr/bin/env node
// On-demand Python interpreters (magda-python-runtime and uv), checked INSIDE
// the built image as the runtime user. Needs no network: the two test builds
// come from a local python-build-standalone mirror, and every proxy points at a
// closed port so that any other download fails.
//   docker run --rm --network none --entrypoint node \
//     --mount type=bind,src="$PWD/magda-agent-runtime/test-image-python.mjs",dst=/tmp/test-image-python.mjs,readonly \
//     --mount type=bind,src=<mirror>,dst=/tmp/python-mirror,readonly \
//     -e PYTHON_TEST_MIRROR=/tmp/python-mirror -e PYTHON_TEST_BUILD=20261026 \
//     -e PYTHON_TEST_VERSIONS="3.12.16 3.13.18" -e UV_VERSION=0.13.6 \
//     IMAGE /tmp/test-image-python.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
    appendFile,
    chmod,
    cp,
    mkdir,
    mkdtemp,
    readFile,
    readdir,
    rm,
    writeFile
} from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

let checks = 0;
async function check(name, body) {
    try {
        await body();
        console.log(`ok ${++checks} - ${name}`);
    } catch (cause) {
        throw new Error(`FAIL - ${name}`, { cause });
    }
}

function run(command, args, options = {}) {
    const result = spawnSync(command, args, {
        encoding: "utf8",
        timeout: 600_000,
        ...options,
        env: options.env ?? env
    });
    if (result.error) throw result.error;
    return result;
}

function ok(result, label) {
    assert.equal(
        result.status,
        0,
        `${label} exited ${result.status}:\n${result.stdout}\n${result.stderr}`
    );
    return result.stdout;
}

const mirror = process.env.PYTHON_TEST_MIRROR;
const build = process.env.PYTHON_TEST_BUILD;
const versions = (process.env.PYTHON_TEST_VERSIONS ?? "").split(/\s+/);
const uvVersion = process.env.UV_VERSION;
assert.ok(mirror && existsSync(mirror), "PYTHON_TEST_MIRROR must be mounted");
assert.match(build ?? "", /^\d{8}$/, "PYTHON_TEST_BUILD must be passed in");
assert.equal(versions.length, 2, "PYTHON_TEST_VERSIONS: two exact versions");
for (const version of versions) assert.match(version, /^3\.\d+\.\d+$/);
assert.ok(uvVersion, "UV_VERSION must be passed in");
assert.equal(process.getuid(), 10001, "Qualify the non-root runtime user");

const managed = "/data/workspace/agent-harness/default-workspace";
await check(
    "the image defaults allow only explicit interpreter downloads",
    () => {
        assert.equal(process.env.UV_PYTHON_DOWNLOADS, "manual");
        assert.equal(process.env.UV_PYTHON_PREFERENCE, "system");
        assert.equal(process.env.UV_PYTHON_INSTALL_DIR, `${managed}/.python`);
        assert.equal(process.env.UV_PYTHON_INSTALL_BIN, "0");
    }
);

const systemVersion = ok(
    spawnSync(
        "/usr/bin/python3",
        ["-c", "import platform; print(platform.python_version())"],
        {
            encoding: "utf8"
        }
    ),
    "system python"
).trim();
assert.ok(
    !versions.includes(systemVersion),
    "Test versions absent from the image"
);
const office =
    "/usr/local/lib/magda-agent/primary-runtime/dependencies/python/bin/python3";

const root = await mkdtemp("/tmp/magda-python-test-");
const workspace = path.join(root, "workspace");
const closed = "http://127.0.0.1:9";
const env = {
    ...process.env,
    HOME: path.join(root, "home"),
    XDG_DATA_HOME: path.join(root, "home/.local/share"),
    MAGDA_PYTHON_CACHE_ROOT: path.join(workspace, ".cache"),
    UV_CACHE_DIR: path.join(workspace, ".cache/uv"),
    PIP_CACHE_DIR: path.join(workspace, ".cache/pip"),
    MAGDA_PYTHON_TMPDIR: path.join(workspace, ".tmp"),
    MAGDA_PYTHON_VENV_ROOT: path.join(workspace, ".venvs"),
    UV_PYTHON_INSTALL_DIR: path.join(workspace, ".python"),
    UV_PYTHON_INSTALL_MIRROR: `file://${mirror}`,
    HTTP_PROXY: closed,
    HTTPS_PROXY: closed,
    ALL_PROXY: closed,
    http_proxy: closed,
    https_proxy: closed,
    UV_HTTP_RETRIES: "0"
};
for (const directory of [
    env.HOME,
    env.UV_CACHE_DIR,
    env.PIP_CACHE_DIR,
    env.MAGDA_PYTHON_TMPDIR,
    env.MAGDA_PYTHON_VENV_ROOT,
    env.UV_PYTHON_INSTALL_DIR
]) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
}

const helper = (...args) =>
    run("magda-python-runtime", args, { cwd: workspace });
const pyVersion = (python) =>
    ok(
        run(python, [
            "-c",
            "import platform, sys; print(platform.python_version(), sys.base_prefix)"
        ]),
        python
    )
        .trim()
        .split(" ");
const installs = async () =>
    (await readdir(env.UV_PYTHON_INSTALL_DIR)).filter(
        (name) => !name.startsWith(".")
    );
const sha256 = async (file) =>
    createHash("sha256")
        .update(await readFile(file))
        .digest("hex");
const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
const [versionA, versionB] = versions;
const minor = (version) => version.split(".").slice(0, 2).join(".");

try {
    await check(
        "ordinary environments use the system Python and download nothing",
        async () => {
            ok(
                run(
                    "uv",
                    [
                        "venv",
                        "-q",
                        path.join(env.MAGDA_PYTHON_VENV_ROOT, "plain")
                    ],
                    { cwd: workspace }
                ),
                "uv venv"
            );
            assert.deepEqual(
                pyVersion(
                    path.join(env.MAGDA_PYTHON_VENV_ROOT, "plain/bin/python")
                ),
                [systemVersion, "/usr"]
            );
            const refused = run(
                "uv",
                [
                    "venv",
                    "-q",
                    "--python",
                    minor(versionA),
                    path.join(env.MAGDA_PYTHON_VENV_ROOT, "refused")
                ],
                { cwd: workspace }
            );
            assert.notEqual(
                refused.status,
                0,
                "uv must not download an interpreter implicitly"
            );
            assert.match(
                refused.stderr,
                /Python downloads are set to 'manual'/
            );
            assert.deepEqual(await installs(), []);
        }
    );

    await check(
        "plan resolves a request offline and changes nothing",
        async () => {
            const plan = JSON.parse(
                ok(helper("plan", minor(versionA), "--json"), "plan")
            );
            assert.equal(plan.action, "download");
            assert.equal(plan.version, versionA);
            assert.equal(plan.build, build);
            assert.equal(plan.key, `cpython-${versionA}-linux-${arch}-gnu`);
            assert.ok(
                plan.url.startsWith(`file://${mirror}/${build}/`),
                plan.url
            );
            // Packages are planned for the exact version: a minor version
            // means its first release to uv's resolver.
            assert.ok(
                ok(helper("plan", minor(versionA)), "plan text").includes(
                    `uv pip compile --python-version ${versionA} `
                ),
                "plan names the exact version for the package preflight"
            );
            const needs = path.join(root, "needs-exact");
            await mkdir(needs);
            await writeFile(
                path.join(needs, "pyproject.toml"),
                `[project]\nname = "needs-exact"\nversion = "1.0"\nrequires-python = ">=${versionA}"\n[build-system]\nrequires = []\nbuild-backend = "none"\n`
            );
            await writeFile(path.join(needs, "requirements.txt"), "./\n");
            const compile = (version) =>
                run(
                    "uv",
                    [
                        "pip",
                        "compile",
                        "--offline",
                        "-q",
                        "--python-version",
                        version,
                        "requirements.txt"
                    ],
                    { cwd: needs }
                );
            assert.notEqual(compile(minor(versionA)).status, 0);
            ok(compile(versionA), "uv pip compile for the exact version");
            // A range: its lowest minor version that is still supported, an
            // open one reuses the system Python, and one whose versions are all
            // past end of life gets the newest, with a note.
            const range = JSON.parse(
                ok(
                    helper("plan", `>=${minor(versionA)}`, "--json"),
                    "plan range"
                )
            );
            assert.equal(range.version, versionA);
            assert.equal(range.endOfLife, null);
            const open = JSON.parse(
                ok(helper("plan", ">=3.8", "--json"), "plan open range")
            );
            assert.equal(open.action, "reuse");
            assert.equal(open.interpreter.managed, false);
            const old = JSON.parse(
                ok(helper("plan", "<3.11", "--json"), "plan old range")
            );
            assert.equal(minor(old.version), "3.10");
            assert.match(old.endOfLife, /end of life/);
            const reuse = JSON.parse(
                ok(
                    helper("plan", minor(systemVersion), "--json"),
                    "plan system"
                )
            );
            assert.equal(reuse.action, "reuse");
            assert.equal(reuse.interpreter.managed, false);
            assert.deepEqual(await installs(), []);
        }
    );

    await check("plan and install refuse unsupported requests", async () => {
        for (const [request, status] of [
            ["3.16", 3], // only a pre-release exists
            ["3.16.0a1", 3],
            [`${minor(versionB)}t`, 3],
            ["pypy@3.10", 3],
            ["2.7", 3],
            ["3.99", 3],
            ["3.12;id", 64]
        ]) {
            const refused = helper("plan", request);
            assert.equal(
                refused.status,
                status,
                `plan ${request}: ${refused.stderr}`
            );
        }
        assert.equal(
            helper("install", minor(versionA)).status,
            64,
            "install needs an exact version"
        );
        assert.deepEqual(await installs(), []);
    });

    await check(
        "a missing download fails truthfully and leaves nothing behind",
        async () => {
            const empty = path.join(root, "empty-mirror");
            await mkdir(empty);
            const failed = run("magda-python-runtime", ["install", versionA], {
                cwd: workspace,
                env: { ...env, UV_PYTHON_INSTALL_MIRROR: `file://${empty}` }
            });
            assert.equal(failed.status, 5, failed.stderr);
            assert.match(failed.stderr, /downloading CPython .* failed/);
            assert.deepEqual(await installs(), []);
        }
    );

    await check("a download that fails its checksum is discarded", async () => {
        const tampered = path.join(root, "tampered-mirror");
        await cp(mirror, tampered, { recursive: true });
        const [file] = (
            await readdir(path.join(tampered, build))
        ).filter((name) => name.startsWith(`cpython-${versionA}+`));
        await appendFile(path.join(tampered, build, file), "x");
        const failed = run("magda-python-runtime", ["install", versionA], {
            cwd: workspace,
            env: { ...env, UV_PYTHON_INSTALL_MIRROR: `file://${tampered}` }
        });
        assert.equal(failed.status, 5, failed.stderr);
        assert.match(failed.stderr, /SHA-256/);
        assert.deepEqual(await installs(), []);
    });

    for (const version of versions) {
        await check(
            `install CPython ${version} as the runtime user and record its source`,
            async () => {
                ok(helper("install", version), `install ${version}`);
                const key = `cpython-${version}-linux-${arch}-gnu`;
                const record = JSON.parse(
                    await readFile(
                        path.join(
                            env.UV_PYTHON_INSTALL_DIR,
                            key,
                            "MAGDA-PYTHON-SOURCE.json"
                        ),
                        "utf8"
                    )
                );
                assert.equal(record.version, version);
                assert.equal(record.arch, arch);
                assert.equal(record.build, build);
                assert.equal(record.uv, uvVersion);
                assert.ok(
                    record.url.startsWith(
                        `file://${mirror}/${build}/cpython-${version}%2B${build}-`
                    ),
                    record.url
                );
                assert.ok(record.upstreamUrl.startsWith("https://"));
                assert.match(
                    ok(helper("install", version), "reinstall"),
                    /already installed/
                );
            }
        );
    }

    await check("installs write only into the install directory", async () => {
        assert.ok(
            !existsSync(path.join(env.HOME, ".local/bin")),
            "no executable links in ~/.local/bin"
        );
        assert.ok(
            !existsSync(path.join(env.XDG_DATA_HOME, "uv")),
            "nothing in uv's default data directory"
        );
        assert.deepEqual(
            await readdir(path.join(env.UV_PYTHON_INSTALL_DIR, ".temp")),
            []
        );
    });

    const projects = {};
    await check(
        "projects get their required interpreters with requirements unchanged",
        async () => {
            for (const [name, version, files] of [
                [
                    "needs-a",
                    versionA,
                    {
                        "pyproject.toml": `[project]\nname = "needs-a"\nversion = "0.1.0"\nrequires-python = "==${minor(
                            versionA
                        )}.*"\ndependencies = []\n`
                    }
                ],
                [
                    "needs-b",
                    versionB,
                    {
                        "pyproject.toml": `[project]\nname = "needs-b"\nversion = "0.1.0"\nrequires-python = ">=3.11"\ndependencies = []\n`,
                        ".python-version": `${minor(versionB)}\n`
                    }
                ]
            ]) {
                const directory = path.join(workspace, name);
                await mkdir(directory);
                for (const [file, content] of Object.entries(files))
                    await writeFile(path.join(directory, file), content);
                const before = await sha256(
                    path.join(directory, "pyproject.toml")
                );
                const venv = path.join(env.MAGDA_PYTHON_VENV_ROOT, name);
                const plan = JSON.parse(
                    ok(helper("plan", directory, "--json"), `plan ${name}`)
                );
                assert.equal(
                    plan.action,
                    "reuse",
                    `${name}: ${JSON.stringify(plan)}`
                );
                assert.equal(plan.interpreter.version, version);
                ok(
                    run("uv", ["sync", "-q", "--offline"], {
                        cwd: directory,
                        env: { ...env, UV_PROJECT_ENVIRONMENT: venv }
                    }),
                    `uv sync ${name}`
                );
                const [actual, prefix] = pyVersion(
                    path.join(venv, "bin/python")
                );
                assert.equal(actual, version);
                assert.ok(prefix.startsWith(env.UV_PYTHON_INSTALL_DIR), prefix);
                assert.equal(
                    await sha256(path.join(directory, "pyproject.toml")),
                    before,
                    "pyproject.toml unchanged"
                );
                projects[name] = { venv, version };
            }
            // A project's .python-version and requires-python must both hold:
            // its .python-version alone would choose the system Python here.
            const both = path.join(workspace, "needs-both");
            await mkdir(both);
            await writeFile(path.join(both, ".python-version"), ">=3.11\n");
            await writeFile(
                path.join(both, "pyproject.toml"),
                `[project]\nname = "needs-both"\nversion = "0.1.0"\nrequires-python = "==${minor(
                    versionB
                )}.*"\ndependencies = []\n`
            );
            const bothPlan = JSON.parse(
                ok(helper("plan", both, "--json"), "plan needs-both")
            );
            assert.equal(bothPlan.action, "reuse");
            assert.equal(bothPlan.interpreter.version, versionB);
            assert.deepEqual(bothPlan.requests, [
                ">=3.11",
                `==${minor(versionB)}.*`
            ]);
            // Requirements that no interpreter can meet are reported, not
            // resolved by picking one of them.
            await writeFile(
                path.join(both, ".python-version"),
                `${minor(versionA)}\n`
            );
            const conflict = helper("plan", path.join(both, "pyproject.toml"));
            assert.equal(conflict.status, 4, conflict.stderr);
            assert.match(conflict.stderr, /no Python satisfies all of/);
            // A project the system Python satisfies keeps using it.
            assert.deepEqual(
                pyVersion(
                    path.join(env.MAGDA_PYTHON_VENV_ROOT, "plain/bin/python")
                ),
                [systemVersion, "/usr"]
            );
            ok(
                run(
                    "uv",
                    [
                        "venv",
                        "-q",
                        path.join(env.MAGDA_PYTHON_VENV_ROOT, "plain-after")
                    ],
                    { cwd: workspace }
                ),
                "uv venv"
            );
            assert.deepEqual(
                pyVersion(
                    path.join(
                        env.MAGDA_PYTHON_VENV_ROOT,
                        "plain-after/bin/python"
                    )
                ),
                [systemVersion, "/usr"]
            );
        }
    );

    await check("the system and Office Python are unchanged", () => {
        assert.deepEqual(pyVersion("/usr/bin/python3"), [
            systemVersion,
            "/usr"
        ]);
        assert.deepEqual(pyVersion(office), [systemVersion, "/usr"]);
        ok(
            run(office, ["-c", "import docx, pptx, openpyxl, pandas"]),
            "office imports"
        );
    });

    for (const name of Object.keys(projects)) {
        await check(
            `a native extension builds against ${name}'s interpreter headers`,
            async () => {
                const { venv, version } = projects[name];
                const directory = path.join(root, `ext-${name}`);
                await mkdir(directory);
                await writeFile(
                    path.join(directory, "magdaext.c"),
                    "#define PY_SSIZE_T_CLEAN\n#include <Python.h>\n" +
                        "static PyObject *ver(PyObject *s, PyObject *a) { return PyUnicode_FromString(PY_VERSION); }\n" +
                        'static PyMethodDef m[] = {{"ver", ver, METH_NOARGS, ""}, {NULL, NULL, 0, NULL}};\n' +
                        'static struct PyModuleDef d = {PyModuleDef_HEAD_INIT, "magdaext", NULL, -1, m};\n' +
                        "PyMODINIT_FUNC PyInit_magdaext(void) { return PyModule_Create(&d); }\n"
                );
                // The compile and link commands setuptools would use, from the
                // interpreter's own sysconfig (setuptools isn't available offline).
                await writeFile(
                    path.join(directory, "build.py"),
                    [
                        "import shlex, subprocess, sysconfig",
                        "include = sysconfig.get_paths()['include']",
                        "cc = shlex.split(sysconfig.get_config_var('CC')) + shlex.split(sysconfig.get_config_var('CFLAGS'))",
                        "subprocess.run(cc + ['-fPIC', '-I', include, '-c', 'magdaext.c', '-o', 'magdaext.o'], check=True)",
                        "subprocess.run(shlex.split(sysconfig.get_config_var('LDSHARED')) + ['magdaext.o', '-o', 'magdaext' + sysconfig.get_config_var('EXT_SUFFIX')], check=True)",
                        "print(include)",
                        ""
                    ].join("\n")
                );
                const include = ok(
                    run(path.join(venv, "bin/python"), ["build.py"], {
                        cwd: directory,
                        env: { ...env, TMPDIR: env.MAGDA_PYTHON_TMPDIR }
                    }),
                    "build"
                ).trim();
                assert.ok(
                    include.startsWith(env.UV_PYTHON_INSTALL_DIR),
                    `headers from ${include}`
                );
                assert.equal(
                    ok(
                        run(
                            path.join(venv, "bin/python"),
                            ["-c", "import magdaext; print(magdaext.ver())"],
                            { cwd: directory }
                        ),
                        "import"
                    ).trim(),
                    version
                );
            }
        );
    }

    await check(
        "list shows each interpreter and the environments that use it",
        () => {
            const { interpreters: list, scanProblems } = JSON.parse(
                ok(helper("list", "--json"), "list")
            );
            assert.deepEqual(scanProblems, []);
            const system = list.find((item) => !item.managed);
            assert.equal(system.version, systemVersion);
            for (const name of Object.keys(projects)) {
                const item = list.find(
                    (entry) =>
                        entry.managed &&
                        entry.version === projects[name].version
                );
                assert.ok(item, `${name}'s interpreter is listed`);
                assert.equal(item.build, build);
                assert.deepEqual(item.environments, [projects[name].venv]);
            }
        }
    );

    await check(
        "remove keeps an interpreter that an environment uses",
        async () => {
            const refused = helper("remove", versionA);
            assert.equal(refused.status, 4, refused.stderr);
            assert.match(
                refused.stderr,
                new RegExp(`used by: ${projects["needs-a"].venv}`)
            );
            assert.equal(
                helper("remove", systemVersion).status,
                4,
                "the system Python stays"
            );
            await rm(projects["needs-a"].venv, { recursive: true });
            ok(helper("remove", versionA), "remove");
            assert.deepEqual(
                await installs(),
                [
                    `cpython-${minor(versionB)}-linux-${arch}-gnu`,
                    `cpython-${versionB}-linux-${arch}-gnu`
                ].sort()
            );
            assert.equal(
                pyVersion(path.join(projects["needs-b"].venv, "bin/python"))[0],
                versionB
            );
        }
    );

    await check(
        "remove finds environments at any depth and refuses an incomplete scan",
        async () => {
            const nested = path.join(workspace, "projects/a/b/c/d/e/f/g/.venv");
            await mkdir(path.dirname(nested), { recursive: true });
            ok(
                run("uv", ["venv", "-q", "--python", versionB, nested], {
                    cwd: workspace
                }),
                "nested venv"
            );
            await rm(projects["needs-b"].venv, { recursive: true });
            const refused = helper("remove", versionB);
            assert.equal(refused.status, 4, refused.stderr);
            assert.match(refused.stderr, new RegExp(`used by: ${nested}`));
            await rm(nested, { recursive: true });
            const locked = path.join(workspace, "locked");
            await mkdir(locked, { mode: 0o000 });
            try {
                const incomplete = helper("remove", versionB);
                assert.equal(incomplete.status, 4, incomplete.stderr);
                assert.match(
                    incomplete.stderr,
                    /cannot check which environments/
                );
                const { scanProblems } = JSON.parse(
                    ok(helper("list", "--json"), "list")
                );
                assert.equal(scanProblems.length, 1, scanProblems.join("; "));
            } finally {
                await chmod(locked, 0o700);
            }
            ok(helper("remove", versionB), "remove after the scan completes");
            assert.deepEqual(await installs(), []);
        }
    );
} finally {
    await rm(root, { recursive: true, force: true });
}
console.log(`Python interpreter checks passed: ${checks}`);
