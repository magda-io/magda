#!/usr/bin/env node
// R, magda-r-packages and the shared build toolchain, checked INSIDE the built
// image as the runtime user. Needs no network: package installs use a local
// CRAN-like repository built here, and the native builds use only the image.
//   docker run --rm --network none --entrypoint node \
//     --mount type=bind,src="$PWD/magda-agent-runtime/test-image-r.mjs",dst=/tmp/test-image-r.mjs,readonly \
//     -e R_VERSION=4.6.2 -e R_REPOSITORY_URL="$(docker run --rm --entrypoint printenv IMAGE MAGDA_R_REPOSITORY_URL)" \
//     IMAGE /tmp/test-image-r.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { constants } from "node:fs";
import {
    access,
    mkdir,
    mkdtemp,
    readFile,
    readdir,
    rm,
    stat,
    writeFile
} from "node:fs/promises";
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
        env: options.env ?? process.env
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

const expectedR = process.env.R_VERSION;
const expectedRepository = process.env.R_REPOSITORY_URL;
assert.ok(expectedR, "R_VERSION must be passed in from the image build");
assert.ok(expectedRepository, "R_REPOSITORY_URL must be passed in");
assert.equal(process.getuid(), 10001, "Qualify the non-root runtime user");

const root = await mkdtemp("/tmp/magda-r-test-");
const workspace = path.join(root, "workspace");
const env = {
    ...process.env,
    MAGDA_R_HOME: path.join(workspace, ".R"),
    MAGDA_R_LIBRARY_ROOT: path.join(workspace, ".R/library"),
    MAGDA_R_CACHE_ROOT: path.join(workspace, ".cache"),
    MAGDA_R_TMPDIR: path.join(workspace, ".tmp")
};
for (const directory of [
    env.MAGDA_R_LIBRARY_ROOT,
    env.MAGDA_R_CACHE_ROOT,
    env.MAGDA_R_TMPDIR
]) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
}
const rscript = (args, extra = {}) =>
    run("Rscript", args, { env: { ...env, ...extra } });
const helper = (args, extra = {}) =>
    run("magda-r-packages", args, { env: { ...env, ...extra } });
const platform = ok(
    rscript(["-e", 'cat(R.version[["platform"]])']),
    "R platform"
);
const libraryRoot = path.join(env.MAGDA_R_LIBRARY_ROOT, "4.6", platform);

try {
    await check(`R ${expectedR} is pinned and wrapped`, async () => {
        const version = ok(run("/usr/bin/R", ["--version"]), "R --version");
        assert.match(
            version.split("\n")[0],
            new RegExp(`^R version ${expectedR.replaceAll(".", "\\.")} `)
        );
        for (const name of ["R", "Rscript", "magda-r-packages"]) {
            assert.equal(
                ok(run("sh", ["-c", `command -v ${name}`]), name).trim(),
                `/usr/local/bin/${name}`
            );
        }
        assert.equal(process.env.MAGDA_R_REPOSITORY_URL, expectedRepository);
    });

    await check(
        "R's system libraries are root-owned and read-only",
        async () => {
            for (const directory of [
                "/usr/lib/R/library",
                "/usr/lib/R/site-library",
                "/usr/local/lib/R/site-library",
                "/etc/R"
            ]) {
                const info = await stat(directory);
                assert.equal(info.uid, 0, `${directory} must be owned by root`);
                await assert.rejects(
                    access(directory, constants.W_OK),
                    `${directory} must not be writable by UID 10001`
                );
            }
            const attempt = rscript([
                "-e",
                'install.packages("x", lib = "/usr/local/lib/R/site-library", repos = NULL)'
            ]);
            assert.notEqual(attempt.status, 0);
        }
    );

    await check("R and Rscript keep their files on the PVC paths", async () => {
        await mkdir(path.join(libraryRoot, "default"), { recursive: true });
        const probe =
            'cat(tempdir(), Sys.getenv("XDG_CACHE_HOME"), Sys.getenv("R_USER_CACHE_DIR"), ' +
            'Sys.getenv("R_USER_DATA_DIR"), Sys.getenv("R_USER_CONFIG_DIR"), .libPaths()[1], sep = "\\n")';
        const expectFiles = (output) => {
            const [tmp, cache, rCache, data, config, lib] = output
                .trim()
                .split("\n");
            assert.ok(tmp.startsWith(`${env.MAGDA_R_TMPDIR}/Rtmp`), tmp);
            assert.equal(cache, env.MAGDA_R_CACHE_ROOT);
            assert.equal(rCache, `${env.MAGDA_R_CACHE_ROOT}/R`);
            assert.equal(data, `${env.MAGDA_R_HOME}/data`);
            assert.equal(config, `${env.MAGDA_R_HOME}/config`);
            assert.equal(lib, path.join(libraryRoot, "default"));
        };
        expectFiles(ok(rscript(["-e", probe]), "Rscript"));
        // --vanilla skips the site profile but not the wrapper's paths.
        expectFiles(
            ok(rscript(["--vanilla", "-e", probe]), "Rscript --vanilla")
        );
        const script = path.join(root, "probe.R");
        await writeFile(script, `${probe}\n`);
        expectFiles(ok(run("R", ["-s", "-f", script], { env }), "R -f"));
        // Only R's processes get these paths; the host runtime keeps its own.
        assert.equal(process.env.TMPDIR, undefined);
        assert.equal(process.env.XDG_CACHE_HOME, undefined);
        const unset = { ...env };
        delete unset.MAGDA_R_TMPDIR;
        assert.notEqual(run("Rscript", ["-e", "1"], { env: unset }).status, 0);
    });

    await check(
        "the site profile selects the repository and binaries",
        async () => {
            const [repos, agent, ncpus] = ok(
                rscript([
                    "-e",
                    'cat(getOption("repos")[["CRAN"]], getOption("HTTPUserAgent"), getOption("Ncpus"), sep = "\\n")'
                ]),
                "options"
            )
                .trim()
                .split("\n");
            assert.equal(repos, expectedRepository);
            assert.match(
                agent,
                new RegExp(
                    `^R/${expectedR.replaceAll(
                        ".",
                        "\\."
                    )} R \\(${expectedR.replaceAll(".", "\\.")} ${platform} `
                )
            );
            assert.equal(ncpus, "1");
        }
    );

    // A compiled package and a pure-R package that imports it, as source
    // packages in a local repository: installing them exercises the helper's
    // plan, a real source build with the toolchain, the manifest and restore.
    const packages = path.join(root, "packages");
    const writePackage = async (name, version, files) => {
        const directory = path.join(packages, `${name}-${version}`, name);
        for (const [file, content] of Object.entries(files)) {
            await mkdir(path.dirname(path.join(directory, file)), {
                recursive: true
            });
            await writeFile(path.join(directory, file), content);
        }
        return path.dirname(directory);
    };
    const description = (name, version, extra = "") =>
        `Package: ${name}\nVersion: ${version}\nTitle: MAGDA Test Package\n` +
        "Description: Exercises magda-r-packages in the image build.\n" +
        "Author: MAGDA\nMaintainer: MAGDA <noreply@magda.io>\nLicense: Apache License 2.0\n" +
        extra;
    const compiled = (version) => ({
        DESCRIPTION: description("magdatestc", version),
        NAMESPACE:
            'useDynLib(magdatestc, .registration = TRUE, .fixes = "C_")\nexport(add2)\n',
        "R/add.R":
            "add2 <- function(a, b) .Call(C_magda_add, as.numeric(a), as.numeric(b))\n",
        "src/add.c":
            "#include <R.h>\n#include <Rinternals.h>\n#include <R_ext/Rdynload.h>\n" +
            "SEXP magda_add(SEXP a, SEXP b) { return ScalarReal(asReal(a) + asReal(b)); }\n" +
            'static const R_CallMethodDef calls[] = {{"magda_add", (DL_FUNC) &magda_add, 2}, {NULL, NULL, 0}};\n' +
            "void R_init_magdatestc(DllInfo *info) { R_registerRoutines(info, NULL, calls, NULL, NULL); R_useDynamicSymbols(info, FALSE); }\n"
    });
    const repository = async (name, entries) => {
        const contrib = path.join(root, name, "src/contrib");
        await mkdir(contrib, { recursive: true });
        for (const directory of entries) {
            ok(
                run(
                    "R",
                    [
                        "CMD",
                        "build",
                        "--no-manual",
                        "--no-build-vignettes",
                        directory
                    ],
                    { cwd: contrib, env }
                ),
                `R CMD build ${directory}`
            );
        }
        ok(
            rscript([
                "-e",
                `tools::write_PACKAGES("${contrib}", type = "source")`
            ]),
            "write_PACKAGES"
        );
        return `file://${path.join(root, name)}`;
    };
    const repoV1 = await repository("repo-v1", [
        path.join(
            await writePackage("magdatestc", "1.0.0", compiled("1.0.0")),
            "magdatestc"
        ),
        path.join(
            await writePackage("magdatestr", "1.0.0", {
                DESCRIPTION: description(
                    "magdatestr",
                    "1.0.0",
                    "Imports: magdatestc\n"
                ),
                NAMESPACE: "importFrom(magdatestc, add2)\nexport(total)\n",
                "R/total.R": "total <- function(...) Reduce(add2, list(...))\n"
            }),
            "magdatestr"
        )
    ]);
    const local = { MAGDA_R_REPOSITORY_URL: repoV1 };
    let repoV2;
    const manifest = path.join(libraryRoot, "default/MAGDA-R-MANIFEST");

    await check(
        "magda-r-packages plans a source build before installing",
        async () => {
            const plan = ok(helper(["plan", "magdatestr"], local), "plan");
            assert.match(
                plan,
                /To install: 2 packages \(1 requested, 1 dependencies, 0 upgrades\)/
            );
            assert.match(
                plan,
                /magdatestc\s+1\.0\.0\s+source build with compiled code\s+\(dependency\)/
            );
            assert.match(plan, /magdatestr\s+1\.0\.0\s+R code only/);
            assert.match(plan, /need compiling from source/);
            const missing = helper(
                ["plan", "magdatestr", "no-such-package"],
                local
            );
            assert.equal(missing.status, 3);
            assert.match(
                missing.stdout,
                /no-such-package \(not in the repository\)/
            );
        }
    );

    await check(
        "magda-r-packages compiles, installs and records a manifest",
        async () => {
            const output = ok(
                helper(["install", "magdatestr"], local),
                "install"
            );
            assert.match(output, /magdatestr 1\.0\.0/);
            const recorded = await readFile(manifest, "utf8");
            assert.match(recorded, new RegExp(`^Repository: ${repoV1}$`, "m"));
            assert.match(
                recorded,
                new RegExp(
                    `^RVersion: ${expectedR.replaceAll(".", "\\.")}$`,
                    "m"
                )
            );
            assert.match(recorded, new RegExp(`^Platform: ${platform}$`, "m"));
            assert.match(recorded, /^Requested: magdatestr$/m);
            assert.match(
                recorded,
                /^Resolved: magdatestc \(1\.0\.0\), magdatestr \(1\.0\.0\)$/m
            );
            assert.equal(
                ok(
                    rscript(["-e", "cat(magdatestr::total(2, 3, 4))"]),
                    "load"
                ).trim(),
                "9"
            );
            // Build temporaries stayed on the PVC path, not in /tmp's other trees.
            assert.ok(
                (await readdir(env.MAGDA_R_TMPDIR)).includes("r-install-logs")
            );
            const again = ok(
                helper(["install", "magdatestr"], local),
                "reinstall"
            );
            assert.match(
                again,
                /Already installed: magdatestr\nNothing to install\./
            );
        }
    );

    await check(
        "magda-r-packages restores and verifies every version",
        async () => {
            const restored = ok(
                helper(["restore", "--library", "copy", manifest]),
                "restore"
            );
            assert.match(
                restored,
                /Restored 2 packages; every version matches the manifest\./
            );
            assert.equal(
                ok(
                    rscript(["-e", "cat(magdatestr::total(1, 1))"], {
                        R_LIBS_USER: path.join(libraryRoot, "copy")
                    }),
                    "load copy"
                ).trim(),
                "2"
            );
            const other = path.join(root, "other-platform.manifest");
            await writeFile(
                other,
                (await readFile(manifest, "utf8")).replace(
                    /^Platform: .*$/m,
                    "Platform: other-linux-gnu"
                )
            );
            const refused = helper(["restore", "--library", "x", other]);
            assert.equal(refused.status, 4);
            assert.match(
                refused.stderr,
                /was recorded with R .* on other-linux-gnu/
            );
            repoV2 = await repository("repo-v2", [
                path.join(
                    await writePackage(
                        "magdatestc",
                        "1.0.1",
                        compiled("1.0.1")
                    ),
                    "magdatestc"
                )
            ]);
            const moved = path.join(root, "moved.manifest");
            await writeFile(
                moved,
                (await readFile(manifest, "utf8")).replace(
                    /^Repository: .*$/m,
                    `Repository: ${repoV2}`
                )
            );
            const gone = helper(["restore", "--library", "y", moved]);
            assert.equal(gone.status, 2);
            assert.match(
                gone.stderr,
                /no longer serves these recorded versions: magdatestc 1\.0\.0/
            );
        }
    );

    const packageDir = async (name, version, files) =>
        path.join(await writePackage(name, version, files), name);
    const needsC = (name, constraint) => ({
        DESCRIPTION: description(
            name,
            "1.0.0",
            `Imports: magdatestc (${constraint})\n`
        ),
        NAMESPACE: "importFrom(magdatestc, add2)\nexport(twice)\n",
        "R/twice.R": "twice <- function(x) add2(x, x)\n"
    });

    await check(
        "magda-r-packages plans upgrades and unmet version requirements",
        async () => {
            const moving = {
                MAGDA_R_REPOSITORY_URL: await repository("repo-moving", [
                    await packageDir("magdatestc", "1.0.0", compiled("1.0.0")),
                    path.join(packages, "magdatestr-1.0.0", "magdatestr")
                ])
            };
            ok(
                helper(
                    ["install", "--library", "moving", "magdatestr"],
                    moving
                ),
                "install from the moving repository"
            );
            // The same repository moves on: a newer magdatestc, a package that
            // needs it, and one whose requirement nothing can meet.
            await repository("repo-moving", [
                await packageDir("magdatestc", "1.1.0", compiled("1.1.0")),
                await packageDir(
                    "magdatestn",
                    "1.0.0",
                    needsC("magdatestn", ">= 1.1.0")
                ),
                await packageDir(
                    "magdatestx",
                    "1.0.0",
                    needsC("magdatestx", ">= 9.0")
                )
            ]);
            const plan = ok(
                helper(["plan", "--library", "moving", "magdatestn"], moving),
                "plan with an upgrade"
            );
            assert.match(
                plan,
                /To install: 2 packages \(1 requested, 0 dependencies, 1 upgrades\)/
            );
            assert.match(
                plan,
                /magdatestc\s+1\.1\.0\s+source build with compiled code\s+\(upgrade from 1\.0\.0\)/
            );
            assert.match(plan, /This upgrades packages already in the library/);
            ok(
                helper(
                    ["install", "--library", "moving", "magdatestn"],
                    moving
                ),
                "install with an upgrade"
            );
            const listed = ok(
                helper(["list", "--library", "moving"], moving),
                "list"
            );
            assert.match(listed, /magdatestc\s+1\.1\.0/);
            assert.match(listed, /magdatestn\s+1\.0\.0\s+\(requested\)/);
            const conflict = helper(
                ["plan", "--library", "moving", "magdatestx"],
                moving
            );
            assert.equal(conflict.status, 3);
            assert.match(
                conflict.stdout,
                /magdatestx needs magdatestc \(>= 9\.0\), but magdatestc 1\.1\.0 is the repository's version/
            );
        }
    );

    await check(
        "a library keeps the repository it was created with",
        async () => {
            const moved = helper(["install", "magdatestr"], {
                MAGDA_R_REPOSITORY_URL: repoV2
            });
            ok(moved, "install with a changed Workspace default");
            assert.ok(moved.stdout.includes(`Repository: ${repoV1}\n`));
            assert.ok(
                moved.stderr.includes(
                    `uses ${repoV1}, recorded when it was created. The Workspace default is now ${repoV2}.`
                ),
                moved.stderr
            );
            assert.match(
                await readFile(manifest, "utf8"),
                new RegExp(`^Repository: ${repoV1}$`, "m")
            );
            const unreachable = path.join(libraryRoot, "unreachable");
            await mkdir(unreachable, { recursive: true });
            await writeFile(
                path.join(unreachable, "MAGDA-R-MANIFEST"),
                (await readFile(manifest, "utf8")).replace(
                    /^Repository: .*$/m,
                    `Repository: file://${root}/no-such-repository`
                )
            );
            const gone = helper([
                "plan",
                "--library",
                "unreachable",
                "magdatestr"
            ]);
            assert.equal(gone.status, 5);
            assert.match(
                gone.stderr,
                /cannot read the package index from file:/
            );
            const mixed = helper(["restore", "--library", "moving", manifest]);
            assert.equal(mixed.status, 4);
            assert.match(mixed.stderr, /Restore into a new library/);
        }
    );

    await check(
        "a failed load check fails the install and writes no manifest",
        async () => {
            const library = path.join(libraryRoot, "load-check");
            // Exits only in the helper's load check (R_LIBS_USER is the
            // library), not during R CMD INSTALL's own test loads.
            const repoQ = await repository("repo-q", [
                await packageDir("magdatestq", "1.0.0", {
                    DESCRIPTION: description("magdatestq", "1.0.0"),
                    NAMESPACE: "export(q1)\n",
                    "R/q.R": "q1 <- function() 1\n",
                    "R/zzz.R":
                        '.onLoad <- function(libname, pkgname) if (identical(Sys.getenv("R_LIBS_USER"), Sys.getenv("MAGDA_TEST_EXIT_LIBRARY"))) quit(save = "no", status = 17L)\n'
                })
            ]);
            const failed = helper(
                ["install", "--library", "load-check", "magdatestq"],
                {
                    MAGDA_R_REPOSITORY_URL: repoQ,
                    MAGDA_TEST_EXIT_LIBRARY: library
                }
            );
            assert.equal(failed.status, 2, failed.stdout + failed.stderr);
            assert.match(failed.stderr, /the load check exited with status 17/);
            assert.match(
                failed.stderr,
                /installed but cannot be loaded: magdatestq; the manifest was not updated/
            );
            await assert.rejects(
                access(path.join(library, "MAGDA-R-MANIFEST")),
                "a failed install must not write a manifest"
            );
            // The repository is recorded before installing, so the partly
            // populated library stays bound to it after the Workspace default
            // changes: an unrelated package comes from repoQ or not at all.
            assert.equal(
                (
                    await readFile(
                        path.join(library, "MAGDA-R-REPOSITORY"),
                        "utf8"
                    )
                ).trim(),
                repoQ
            );
            const unrelated = helper(
                ["install", "--library", "load-check", "magdatestr"],
                { MAGDA_R_REPOSITORY_URL: repoV1 }
            );
            assert.equal(
                unrelated.status,
                3,
                unrelated.stdout + unrelated.stderr
            );
            assert.ok(unrelated.stdout.includes(`Repository: ${repoQ}\n`));
            assert.match(
                unrelated.stdout,
                /magdatestr \(not in the repository\)/
            );
            await assert.rejects(
                access(path.join(library, "MAGDA-R-MANIFEST"))
            );
            // Packages whose repository was never recorded (a direct
            // install.packages()) are not added to or restored over.
            const orphan = path.join(libraryRoot, "orphan");
            await mkdir(orphan, { recursive: true });
            ok(
                rscript([
                    "-e",
                    `install.packages("magdatestc", lib = "${orphan}", repos = "${repoV1}", quiet = TRUE)`
                ]),
                "direct install.packages"
            );
            for (const command of [
                ["install", "--library", "orphan", "magdatestr"],
                ["restore", "--library", "orphan", manifest]
            ]) {
                const refused = helper(command, local);
                assert.equal(refused.status, 4, command.join(" "));
                assert.match(
                    refused.stderr,
                    /has packages but no recorded repository/
                );
            }
        }
    );

    await check("the toolchain builds a Python native extension", async () => {
        const directory = path.join(root, "python-ext");
        await mkdir(directory);
        await writeFile(
            path.join(directory, "magdaext.c"),
            "#define PY_SSIZE_T_CLEAN\n#include <Python.h>\n" +
                'static PyObject *add(PyObject *s, PyObject *a) { long x, y; if (!PyArg_ParseTuple(a, "ll", &x, &y)) return NULL; return PyLong_FromLong(x + y); }\n' +
                'static PyMethodDef m[] = {{"add", add, METH_VARARGS, ""}, {NULL, NULL, 0, NULL}};\n' +
                'static struct PyModuleDef d = {PyModuleDef_HEAD_INIT, "magdaext", NULL, -1, m};\n' +
                "PyMODINIT_FUNC PyInit_magdaext(void) { return PyModule_Create(&d); }\n"
        );
        await writeFile(
            path.join(directory, "setup.py"),
            "from setuptools import Extension, setup\n" +
                "setup(name='magdaext', version='1.0', ext_modules=[Extension('magdaext', ['magdaext.c'])])\n"
        );
        ok(
            run("python3", ["setup.py", "-q", "build_ext", "--inplace"], {
                cwd: directory,
                env: { ...env, TMPDIR: env.MAGDA_R_TMPDIR }
            }),
            "build_ext"
        );
        assert.equal(
            ok(
                run(
                    "python3",
                    ["-c", "import magdaext; print(magdaext.add(2, 3))"],
                    {
                        cwd: directory
                    }
                ),
                "import"
            ).trim(),
            "5"
        );
    });

    await check(
        "the toolchain builds a Node addon with the bundled headers",
        async () => {
            const directory = path.join(root, "node-addon");
            const devdir = path.join(root, "node-gyp-devdir");
            await mkdir(directory);
            await writeFile(
                path.join(directory, "binding.gyp"),
                JSON.stringify({
                    targets: [{ target_name: "addon", sources: ["addon.c"] }]
                })
            );
            await writeFile(
                path.join(directory, "addon.c"),
                "#include <node_api.h>\n" +
                    "static napi_value add(napi_env e, napi_callback_info i) { size_t n = 2; napi_value a[2]; double x, y; napi_value r;\n" +
                    "  napi_get_cb_info(e, i, &n, a, NULL, NULL); napi_get_value_double(e, a[0], &x); napi_get_value_double(e, a[1], &y);\n" +
                    "  napi_create_double(e, x + y, &r); return r; }\n" +
                    'NAPI_MODULE_INIT() { napi_value f; napi_create_function(env, "add", NAPI_AUTO_LENGTH, add, NULL, &f); return f; }\n'
            );
            assert.equal(process.env.npm_config_nodedir, "/usr/local");
            // A header download would need the network: point it at a closed port.
            ok(
                run(
                    "node",
                    [
                        "/usr/local/lib/node_modules/npm/node_modules/node-gyp/bin/node-gyp.js",
                        "rebuild",
                        `--devdir=${devdir}`
                    ],
                    {
                        cwd: directory,
                        env: {
                            ...env,
                            HOME: root,
                            TMPDIR: env.MAGDA_R_TMPDIR,
                            http_proxy: "http://127.0.0.1:9",
                            https_proxy: "http://127.0.0.1:9"
                        }
                    }
                ),
                "node-gyp rebuild"
            );
            assert.equal(
                ok(
                    run(
                        "node",
                        [
                            "-e",
                            "process.stdout.write(String(require('./build/Release/addon.node')(2, 3)))"
                        ],
                        { cwd: directory }
                    ),
                    "require addon"
                ),
                "5"
            );
            const downloaded = await readdir(devdir).catch(() => []);
            assert.deepEqual(
                downloaded,
                [],
                "node-gyp must not download Node headers"
            );
        }
    );
} finally {
    await rm(root, { recursive: true, force: true });
}
console.log(`R runtime checks passed: ${checks}`);
