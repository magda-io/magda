#!/usr/bin/env node
// npm's cache, temporary files and global installs on the user's PVC (#4040),
// checked INSIDE the built image as the runtime user. Needs no network: the
// test package is packed locally, and the registry and every proxy point at a
// closed port so that any download fails.
//   docker run --rm --network none --entrypoint node \
//     --mount type=bind,src="$PWD/magda-agent-runtime/test-image-node.mjs",dst=/tmp/test-image-node.mjs,readonly \
//     IMAGE /tmp/test-image-node.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
    lstat,
    mkdir,
    mkdtemp,
    readdir,
    rm,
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
        timeout: 300_000,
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

assert.equal(process.getuid(), 10001, "Qualify the non-root runtime user");

const managed = "/data/workspace/agent-harness/default-workspace";
await check("the image points npm into the managed working tree", async () => {
    assert.equal(process.env.npm_config_cache, `${managed}/.cache/npm`);
    assert.equal(process.env.npm_config_prefix, `${managed}/.npm-global`);
    assert.equal(process.env.MAGDA_NODE_TMPDIR, `${managed}/.tmp`);
    const entries = process.env.PATH.split(":");
    assert.equal(entries.at(-1), `${managed}/.npm-global/bin`);
    assert.ok(
        entries.indexOf("/usr/local/bin") < entries.length - 1,
        "global npm commands must come after the image's own"
    );
    for (const command of ["npm", "npx"]) {
        const stat = await lstat(`/usr/local/bin/${command}`);
        assert.ok(
            stat.isFile(),
            `/usr/local/bin/${command} must be the wrapper`
        );
    }
});

const root = await mkdtemp("/tmp/magda-node-test-");
const workspace = path.join(root, "workspace");
const closed = "http://127.0.0.1:9";
const env = {
    ...process.env,
    HOME: path.join(root, "home"),
    npm_config_cache: path.join(workspace, ".cache/npm"),
    npm_config_prefix: path.join(workspace, ".npm-global"),
    MAGDA_NODE_TMPDIR: path.join(workspace, ".tmp"),
    PATH: `${process.env.PATH}:${path.join(workspace, ".npm-global/bin")}`,
    npm_config_registry: closed,
    npm_config_audit: "false",
    npm_config_fund: "false",
    npm_config_update_notifier: "false",
    npm_config_fetch_retries: "0",
    HTTP_PROXY: closed,
    HTTPS_PROXY: closed,
    http_proxy: closed,
    https_proxy: closed
};
for (const directory of [
    env.HOME,
    env.npm_config_cache,
    env.npm_config_prefix,
    env.MAGDA_NODE_TMPDIR
]) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
}

try {
    const source = path.join(root, "source");
    await mkdir(source);
    await writeFile(
        path.join(source, "package.json"),
        JSON.stringify({
            name: "magda-npm-test",
            version: "1.0.0",
            bin: { "magda-npm-test": "cli.js" },
            main: "index.js"
        })
    );
    await writeFile(
        path.join(source, "index.js"),
        "module.exports = () => 'magda npm test';\n"
    );
    await writeFile(
        path.join(source, "cli.js"),
        "#!/usr/bin/env node\nconsole.log(require('./index.js')());\n",
        { mode: 0o755 }
    );
    let tarball;
    await check("npm packs a local package", async () => {
        const out = ok(
            run("npm", ["pack", "--pack-destination", root], { cwd: source }),
            "npm pack"
        );
        tarball = path.join(root, out.trim().split("\n").at(-1));
        assert.ok(existsSync(tarball), `${tarball} must exist`);
    });

    const project = path.join(workspace, "project");
    await mkdir(project);
    await writeFile(
        path.join(project, "package.json"),
        JSON.stringify({
            name: "project",
            version: "1.0.0",
            private: true,
            scripts: { tmpdir: "node -p \"require('node:os').tmpdir()\"" }
        })
    );
    await check(
        "a project install writes node_modules, a lockfile and the PVC cache",
        async () => {
            ok(
                run("npm", ["install", tarball], { cwd: project }),
                "npm install"
            );
            assert.ok(
                existsSync(path.join(project, "node_modules/magda-npm-test"))
            );
            assert.ok(existsSync(path.join(project, "package-lock.json")));
            assert.ok(
                (await readdir(env.npm_config_cache)).includes("_cacache"),
                "npm's cache must be under npm_config_cache"
            );
            assert.ok(
                !existsSync(path.join(env.HOME, ".npm")),
                "npm must not write ~/.npm"
            );
        }
    );
    await check("npm ci reinstalls from the lockfile", async () => {
        await rm(path.join(project, "node_modules"), { recursive: true });
        ok(run("npm", ["ci"], { cwd: project }), "npm ci");
        assert.equal(
            ok(
                run("npx", ["--no-install", "magda-npm-test"], {
                    cwd: project
                }),
                "npx"
            ).trim(),
            "magda npm test"
        );
    });
    await check("npm's scripts use the PVC temporary directory", () => {
        const out = ok(
            run("npm", ["run", "--silent", "tmpdir"], { cwd: project }),
            "npm run"
        );
        assert.equal(out.trim(), env.MAGDA_NODE_TMPDIR);
    });
    await check(
        "a global install goes to the PVC prefix and runs",
        async () => {
            ok(
                run("npm", ["install", "--global", tarball], { cwd: root }),
                "npm install --global"
            );
            assert.ok(
                existsSync(
                    path.join(
                        env.npm_config_prefix,
                        "lib/node_modules/magda-npm-test"
                    )
                )
            );
            assert.ok(
                !existsSync("/usr/local/lib/node_modules/magda-npm-test")
            );
            assert.equal(
                ok(
                    run("magda-npm-test", [], { cwd: root }),
                    "global command"
                ).trim(),
                "magda npm test"
            );
        }
    );
} finally {
    await rm(root, { recursive: true, force: true });
}
console.log(`1..${checks}`);
