#!/usr/bin/env node
// R runtimes, magda-r-runtime, magda-r-packages and the shared build toolchain,
// checked INSIDE the built image as the runtime user. Needs no network: runtime
// selection uses stand-in runtimes, package installs use a local CRAN-like
// repository built here, and the native builds use only the image.
//   docker run --rm --network none --entrypoint node \
//     --mount type=bind,src="$PWD/magda-agent-runtime/test-image-r.mjs",dst=/tmp/test-image-r.mjs,readonly \
//     -e R_VERSION=4.6.2 -e R_REPOSITORY_URL="$(docker run --rm --entrypoint printenv IMAGE MAGDA_R_REPOSITORY_URL)" \
//     -e RIG_VERSION=0.11.1 -e R_BUILD_SHA256=<the image architecture's R_BUILD_SHA256_*> \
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
const expectedRig = process.env.RIG_VERSION;
const expectedBuild = process.env.R_BUILD_SHA256;
assert.ok(expectedR, "R_VERSION must be passed in from the image build");
assert.ok(expectedRepository, "R_REPOSITORY_URL must be passed in");
assert.ok(expectedRig, "RIG_VERSION must be passed in");
assert.match(
    expectedBuild ?? "",
    /^[0-9a-f]{64}$/,
    "R_BUILD_SHA256 must be passed in"
);
assert.equal(process.getuid(), 10001, "Qualify the non-root runtime user");

const root = await mkdtemp("/tmp/magda-r-test-");
const workspace = path.join(root, "workspace");
const env = {
    ...process.env,
    MAGDA_R_HOME: path.join(workspace, ".R"),
    MAGDA_R_RUNTIME_ROOT: path.join(workspace, ".R/runtimes"),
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
const defaultRuntime = process.env.MAGDA_R_DEFAULT_RUNTIME;
const record = async (directory) =>
    Object.fromEntries(
        (await readFile(path.join(directory, "MAGDA-R-RUNTIME"), "utf8"))
            .trim()
            .split("\n")
            .map((line) => line.split(/: (.*)/s).slice(0, 2))
    );
const defaultRecord = await record(defaultRuntime);
const libraryRoot = path.join(env.MAGDA_R_LIBRARY_ROOT, defaultRecord.Runtime);

try {
    await check(`R ${expectedR} is installed by rig and wrapped`, async () => {
        const version = ok(run("R", ["--version"], { env }), "R --version");
        assert.match(
            version.split("\n")[0],
            new RegExp(`^R version ${expectedR.replaceAll(".", "\\.")} `)
        );
        for (const name of [
            "R",
            "Rscript",
            "magda-r-packages",
            "magda-r-runtime"
        ]) {
            assert.equal(
                ok(run("sh", ["-c", `command -v ${name}`]), name).trim(),
                `/usr/local/bin/${name}`
            );
        }
        assert.equal(process.env.MAGDA_R_REPOSITORY_URL, expectedRepository);
        assert.equal(
            defaultRuntime,
            `/usr/local/lib/magda-agent/r/R/${expectedR}`
        );
        // Exactly one R, the pinned portable build: no Debian or CRAN APT R.
        assert.equal(defaultRecord.Version, expectedR);
        assert.equal(defaultRecord.SHA256, expectedBuild);
        assert.equal(defaultRecord.Scope, "image");
        assert.equal(defaultRecord.Installer, `rig ${expectedRig}`);
        assert.equal(
            defaultRecord.Runtime,
            `${expectedR}-${defaultRecord.Platform}-${
                defaultRecord.Arch
            }-${expectedBuild.slice(0, 12)}`
        );
        assert.match(defaultRecord.Platform, /^manylinux_2_\d+$/);
        assert.deepEqual(await readdir("/usr/local/lib/magda-agent/r/R"), [
            expectedR
        ]);
        for (const absent of ["/usr/bin/R", "/usr/bin/Rscript", "/usr/lib/R"]) {
            await assert.rejects(access(absent), `${absent} must not exist`);
        }
        const dpkg = run("dpkg-query", ["-W", "-f=${Package}\\n"]).stdout;
        assert.doesNotMatch(dpkg, /^r-(base|cran|recommended)/m);
        assert.equal(
            run("sh", ["-c", "grep -rl cran /etc/apt/ || true"]).stdout,
            ""
        );
        assert.equal(
            ok(
                run("/usr/local/lib/magda-agent/rig/bin/rig", ["--version"]),
                "rig --version"
            ).trim(),
            `RIG -- The R Installation Manager ${expectedRig}`
        );
        // R talks TLS with the system CA bundle, not rig's downloaded one, and
        // an operator's SSL_CERT_FILE wins.
        const ca = (extra) =>
            ok(
                rscript(
                    [
                        "-e",
                        'cat(Sys.getenv(c("SSL_CERT_FILE", "CURL_CA_BUNDLE")))'
                    ],
                    extra
                ),
                "CA"
            );
        assert.equal(
            ca({}),
            "/etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt"
        );
        assert.equal(
            ca({ SSL_CERT_FILE: "/operator.pem" }),
            "/operator.pem /operator.pem"
        );
    });

    await check("R runtimes are root-owned and read-only", async () => {
        for (const directory of [
            defaultRuntime,
            path.join(defaultRuntime, "lib/R/library"),
            path.join(defaultRuntime, "lib/R/etc"),
            "/usr/local/lib/magda-agent/r",
            "/usr/local/lib/magda-agent/r/lib",
            "/usr/local/lib/magda-agent/rig/bin",
            "/usr/local/lib/magda-agent/r-runtime"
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
            `install.packages("x", lib = "${defaultRuntime}/lib/R/library", repos = NULL)`
        ]);
        assert.notEqual(attempt.status, 0);
    });

    await check("R and Rscript keep their files on the PVC paths", async () => {
        await mkdir(path.join(libraryRoot, "default"), { recursive: true });
        const probe =
            'cat(tempdir(), Sys.getenv("XDG_CACHE_HOME"), Sys.getenv("R_USER_CACHE_DIR"), ' +
            'Sys.getenv("R_USER_DATA_DIR"), Sys.getenv("R_USER_CONFIG_DIR"), .libPaths()[1], ' +
            'Sys.getenv("MAGDA_R_RUNTIME_ID"), sep = "\\n")';
        const expectFiles = (output) => {
            const [
                tmp,
                cache,
                rCache,
                data,
                config,
                lib,
                id
            ] = output.trim().split("\n");
            assert.equal(id, defaultRecord.Runtime);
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

    // Stand-in runtimes on the PVC path: a record like magda-r-runtime writes
    // and R/Rscript that report how they were started. Selection must be
    // exact, never download, and keep each runtime's libraries apart.
    const runtimeRoot = path.join(env.MAGDA_R_RUNTIME_ROOT, "R");
    const fakeRuntime = async (version, { recorded = true } = {}) => {
        const directory = path.join(runtimeRoot, version);
        const id = `${version}-manylinux_2_34-test-0123456789ab`;
        await mkdir(path.join(directory, "bin"), { recursive: true });
        for (const name of ["R", "Rscript"]) {
            await writeFile(
                path.join(directory, "bin", name),
                `#!/bin/sh\necho "${name} ${version} $MAGDA_R_RUNTIME_ID $R_LIBS_USER $*"\n`,
                { mode: 0o755 }
            );
        }
        if (recorded) {
            await writeFile(
                path.join(directory, "MAGDA-R-RUNTIME"),
                `Format: 1\nRuntime: ${id}\nVersion: ${version}\nPlatform: manylinux_2_34\n` +
                    `Arch: test\nURL: https://example.test/R-${version}.tar.gz\n` +
                    "SHA256: 0123456789ab\nInstaller: rig test\nScope: workspace\n"
            );
        }
        return id;
    };
    const runtime = (args, extra = {}) =>
        run("magda-r-runtime", args, { env: { ...env, ...extra } });

    await check(
        "MAGDA_R_VERSION selects an installed runtime per command",
        async () => {
            const older = await fakeRuntime("9.1.0");
            const newer = await fakeRuntime("9.1.2");
            await fakeRuntime("9.2.0", { recorded: false });
            const started = (version, extra = {}) =>
                ok(
                    rscript(["x.R"], { MAGDA_R_VERSION: version, ...extra }),
                    `Rscript under ${version}`
                ).trim();
            const library = (id) =>
                path.join(env.MAGDA_R_LIBRARY_ROOT, id, "default");
            assert.equal(
                started("9.1"),
                `Rscript 9.1.2 ${newer} ${library(newer)} x.R`
            );
            assert.equal(
                started("9.1.0"),
                `Rscript 9.1.0 ${older} ${library(older)} x.R`
            );
            assert.equal(started(older).split(" ")[1], "9.1.0");
            // A library inherited from a parent R of another runtime is
            // replaced; one set explicitly for another runtime is refused.
            assert.equal(
                started("9.1.2", {
                    R_LIBS_USER: library(defaultRecord.Runtime),
                    MAGDA_R_AUTO_LIBS: library(defaultRecord.Runtime)
                }),
                `Rscript 9.1.2 ${newer} ${library(newer)} x.R`
            );
            const crossed = rscript(["x.R"], {
                MAGDA_R_VERSION: "9.1.2",
                R_LIBS_USER: library(defaultRecord.Runtime)
            });
            assert.equal(crossed.status, 64);
            assert.match(crossed.stderr, /is a library for runtime/);
            // Not installed (or not verified): fail fast, download nothing.
            for (const version of ["9.2", "9.2.0", "4.4"]) {
                const missing = rscript(["x.R"], { MAGDA_R_VERSION: version });
                assert.equal(missing.status, 69, version);
                assert.match(
                    missing.stderr,
                    new RegExp(
                        `R ${version.replaceAll(".", "\\.")} is not installed`
                    )
                );
                assert.match(missing.stderr, /magda-r-runtime plan/);
            }
            // The helper runs under the selected interpreter.
            assert.match(
                ok(
                    helper(["list"], { MAGDA_R_VERSION: "9.1" }),
                    "helper under 9.1"
                ),
                new RegExp(
                    `^Rscript 9\\.1\\.2 ${newer} .* --vanilla /usr/local/lib/magda-agent/r-runtime/r-packages\\.R list`
                )
            );
            const listed = ok(runtime(["list"]), "magda-r-runtime list");
            assert.match(
                listed,
                new RegExp(
                    `^${expectedR.replaceAll(".", "\\.")}\\s+default\\s+${
                        defaultRecord.Runtime
                    }\\s`,
                    "m"
                )
            );
            assert.match(
                listed,
                new RegExp(`^9\\.1\\.2\\s+workspace\\s+${newer}\\s+none$`, "m")
            );
            assert.doesNotMatch(listed, /^9\.2\.0/m);
            assert.equal(
                ok(runtime(["id"]), "id").trim(),
                defaultRecord.Runtime
            );
            assert.equal(
                ok(runtime(["path", "9.1"]), "path").trim(),
                path.join(runtimeRoot, "9.1.2")
            );
            assert.match(
                ok(runtime(["plan", "9.1.0"]), "plan installed"),
                /R 9\.1\.0 is already installed .*: nothing to download/
            );
            assert.equal(runtime(["plan", "devel"]).status, 64);
            assert.equal(runtime(["install", "3.6.3"]).status, 3);
            // Removal keeps runtimes that libraries use, and the default.
            await mkdir(library(older), { recursive: true });
            await writeFile(path.join(library(older), "MAGDA-R-MANIFEST"), "");
            const inUse = runtime(["remove", "9.1.0"]);
            assert.equal(inUse.status, 4);
            assert.match(inUse.stderr, /still has package libraries: default/);
            await rm(path.join(library(older), "MAGDA-R-MANIFEST"));
            ok(runtime(["remove", "9.1.0"]), "remove an unused runtime");
            await assert.rejects(access(path.join(runtimeRoot, "9.1.0")));
            assert.equal(runtime(["remove", expectedR]).status, 4);
            for (const version of ["9.1.2", "9.2.0"]) {
                await rm(path.join(runtimeRoot, version), { recursive: true });
            }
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
            assert.match(
                recorded,
                new RegExp(`^Runtime: ${defaultRecord.Runtime}$`, "m")
            );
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
        "magda-r-packages plans for an R that isn't installed yet",
        async () => {
            const planned = {
                MAGDA_R_VERSION: "4.0.5",
                MAGDA_R_REPOSITORY_URL: await repository("repo-r-versions", [
                    await packageDir("magdatestold", "1.0.0", {
                        DESCRIPTION: description(
                            "magdatestold",
                            "1.0.0",
                            "Depends: R (>= 3.5.0)\nImports: stats\n"
                        ),
                        NAMESPACE: "export(old1)\n",
                        "R/old.R": "old1 <- function() 1\n"
                    }),
                    await packageDir("magdatestnew", "1.0.0", {
                        DESCRIPTION: description(
                            "magdatestnew",
                            "1.0.0",
                            "Depends: R (>= 4.4.0)\n"
                        ),
                        NAMESPACE: "export(new1)\n",
                        "R/new.R": "new1 <- function() 1\n"
                    })
                ])
            };
            const plan = ok(
                helper(["plan", "magdatestold"], planned),
                "plan for R 4.0.5"
            );
            assert.match(plan, /^R: {10}4\.0\.5 \(not installed yet/m);
            assert.match(
                plan,
                /To install: 1 packages \(1 requested, 0 dependencies, 0 upgrades\)/
            );
            const newer = helper(["plan", "magdatestnew"], planned);
            assert.equal(newer.status, 3, newer.stdout + newer.stderr);
            assert.match(
                newer.stdout,
                /Not available from the repository for R 4\.0\.5:\n {2}magdatestnew \(needs R \(>= 4\.4\.0\)\)/
            );
            // The default R itself can install it: the filter is the planned
            // version's, not the running R's.
            assert.match(
                ok(
                    helper(["plan", "--library", "planned", "magdatestnew"], {
                        MAGDA_R_REPOSITORY_URL: planned.MAGDA_R_REPOSITORY_URL
                    }),
                    "plan under the default R"
                ),
                /magdatestnew\s+1\.0\.0\s+R code only/
            );
            const install = helper(["install", "magdatestold"], planned);
            assert.equal(install.status, 69);
            assert.match(install.stderr, /R 4\.0\.5 is not installed/);
        }
    );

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
        "a newer recommended package supersedes R's bundled copy; base packages don't",
        async () => {
            const bundled = ok(
                rscript(["-e", 'cat(packageDescription("spatial")$Version)']),
                "bundled spatial"
            ).trim();
            const repo = {
                MAGDA_R_REPOSITORY_URL: await repository("repo-bundled", [
                    await packageDir("spatial", "99.0.0", {
                        DESCRIPTION: description("spatial", "99.0.0"),
                        NAMESPACE: "export(sp99)\n",
                        "R/sp.R": "sp99 <- function() 99\n"
                    }),
                    await packageDir("magdatestsp", "1.0.0", {
                        DESCRIPTION: description(
                            "magdatestsp",
                            "1.0.0",
                            "Imports: spatial (>= 99.0.0)\n"
                        ),
                        NAMESPACE: "importFrom(spatial, sp99)\nexport(sp)\n",
                        "R/sp.R": "sp <- function() sp99()\n"
                    }),
                    await packageDir("magdatestbase", "1.0.0", {
                        DESCRIPTION: description(
                            "magdatestbase",
                            "1.0.0",
                            "Imports: stats (>= 99.0)\n"
                        ),
                        NAMESPACE: "export(b1)\n",
                        "R/b.R": "b1 <- function() 1\n"
                    })
                ])
            };
            const plan = ok(
                helper(["plan", "--library", "bundled", "magdatestsp"], repo),
                "plan over a bundled package"
            );
            assert.match(
                plan,
                new RegExp(
                    `spatial\\s+99\\.0\\.0\\s+R code only\\s+\\(newer than R's bundled ${bundled.replaceAll(
                        ".",
                        "\\."
                    )}\\)`
                )
            );
            assert.match(plan, /R's own copies stay unchanged/);
            ok(
                helper(
                    ["install", "--library", "bundled", "magdatestsp"],
                    repo
                ),
                "install over a bundled package"
            );
            const versions = (extra) =>
                ok(
                    rscript(
                        ["-e", 'cat(packageDescription("spatial")$Version)'],
                        extra
                    ),
                    "spatial version"
                ).trim();
            assert.equal(
                versions({ R_LIBS_USER: path.join(libraryRoot, "bundled") }),
                "99.0.0"
            );
            assert.equal(versions({}), bundled);
            const base = helper(
                ["plan", "--library", "bundled", "magdatestbase"],
                repo
            );
            assert.equal(base.status, 3, base.stdout + base.stderr);
            assert.match(
                base.stdout,
                new RegExp(
                    `magdatestbase needs stats \\(>= 99\\.0\\), but stats ${expectedR.replaceAll(
                        ".",
                        "\\."
                    )} is part of R itself`
                )
            );
        }
    );

    await check(
        "magda-r-runtime plan survives a failed download-size lookup",
        async () => {
            // A stand-in rig resolves to a build whose host refuses connections.
            const fakeRig = path.join(root, "fake-rig");
            await writeFile(
                fakeRig,
                '#!/bin/sh\necho \'[{"version": "9.3.1", "url": "http://127.0.0.1:9/R-9.3.1-manylinux_2_34-arm64.tar.gz"}]\'\n',
                { mode: 0o755 }
            );
            const plan = ok(
                runtime(["plan", "9.3.1"], { MAGDA_R_RIG: fakeRig }),
                "plan with an unreachable build host"
            );
            assert.match(plan, /R 9\.3\.1 resolves to R 9\.3\.1/);
            assert.match(
                plan,
                /R-9\.3\.1-manylinux_2_34-arm64\.tar\.gz \(size unknown: the download host did not answer\)/
            );
            assert.match(plan, /magda-r-runtime install 9\.3\.1/);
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
