import { expect } from "chai";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import net from "node:net";
import {
    agentSkillLockFolder,
    ensureRealDirectory,
    withAgentSkillStateLock
} from "../agentSkillState.js";

async function pathExists(target: string): Promise<boolean> {
    return fs
        .lstat(target)
        .then(() => true)
        .catch(() => false);
}

describe("Agent Skill state locking", () => {
    let temporaryDirectory: string;
    let originalConfigHome: string | undefined;
    let originalDataHome: string | undefined;
    let originalProjectionRoot: string | undefined;
    let originalLockFolder: string | undefined;

    beforeEach(async () => {
        temporaryDirectory = await fs.mkdtemp(
            path.join(os.tmpdir(), "mgd-agent-skill-state-")
        );
        originalConfigHome = process.env.XDG_CONFIG_HOME;
        originalDataHome = process.env.XDG_DATA_HOME;
        originalProjectionRoot = process.env.MGD_AGENT_SKILL_DIR;
        process.env.XDG_CONFIG_HOME = temporaryDirectory;
        process.env.XDG_DATA_HOME = path.join(temporaryDirectory, "data");
        // A fresh lock folder per test, so first-use creation is exercised.
        originalLockFolder = process.env.MGD_AGENT_SKILL_LOCK_DIR;
        process.env.MGD_AGENT_SKILL_LOCK_DIR = path.join(
            temporaryDirectory,
            "locks"
        );
    });

    afterEach(async () => {
        if (originalConfigHome === undefined)
            delete process.env.XDG_CONFIG_HOME;
        else process.env.XDG_CONFIG_HOME = originalConfigHome;
        if (originalDataHome === undefined) delete process.env.XDG_DATA_HOME;
        else process.env.XDG_DATA_HOME = originalDataHome;
        if (originalProjectionRoot === undefined)
            delete process.env.MGD_AGENT_SKILL_DIR;
        else process.env.MGD_AGENT_SKILL_DIR = originalProjectionRoot;
        if (originalLockFolder === undefined)
            delete process.env.MGD_AGENT_SKILL_LOCK_DIR;
        else process.env.MGD_AGENT_SKILL_LOCK_DIR = originalLockFolder;
        await fs.rm(temporaryDirectory, { recursive: true, force: true });
    });

    async function startLockHolder(env: NodeJS.ProcessEnv) {
        const moduleUrl = new URL("../agentSkillState.ts", import.meta.url)
            .href;
        const child = spawn(
            process.execPath,
            [
                "--import=tsx/esm",
                "--input-type=module",
                "-e",
                `import { withAgentSkillStateLock } from ${JSON.stringify(
                    moduleUrl
                )}; await withAgentSkillStateLock(async () => { console.log("locked"); await new Promise(() => setInterval(() => {}, 1000)); });`
            ],
            { env, stdio: ["ignore", "pipe", "inherit"] }
        );
        await new Promise<void>((resolve, reject) => {
            child.once("error", reject);
            child.stdout!.once("data", () => resolve());
        });
        return child;
    }

    it("permits same-operation reentrancy and a later operation", async () => {
        expect(
            await withAgentSkillStateLock(() =>
                withAgentSkillStateLock(async () => "nested")
            )
        ).to.equal("nested");
        expect(await withAgentSkillStateLock(async () => "released")).to.equal(
            "released"
        );
    });

    it("uses one projection lock across different config homes", async () => {
        const child = await startLockHolder({ ...process.env });
        let caught: unknown;
        const previous = process.env.XDG_CONFIG_HOME;
        process.env.XDG_CONFIG_HOME = path.join(
            temporaryDirectory,
            "other-config"
        );
        try {
            await withAgentSkillStateLock(async () => undefined);
        } catch (error) {
            caught = error;
        } finally {
            process.env.XDG_CONFIG_HOME = previous;
            child.kill("SIGKILL");
            await new Promise<void>((resolve) =>
                child.once("exit", () => resolve())
            );
        }
        expect(caught).to.be.instanceOf(Error);
        expect((caught as Error).message).to.include("already running");
    });

    it("locks a shared explicit projection across different data homes", async () => {
        process.env.MGD_AGENT_SKILL_DIR = path.join(
            temporaryDirectory,
            "shared-projection"
        );
        const child = await startLockHolder({ ...process.env });
        let caught: unknown;
        const previous = process.env.XDG_DATA_HOME;
        process.env.XDG_DATA_HOME = path.join(temporaryDirectory, "other-data");
        try {
            await withAgentSkillStateLock(async () => undefined);
        } catch (error) {
            caught = error;
        } finally {
            process.env.XDG_DATA_HOME = previous;
            child.kill("SIGKILL");
            await new Promise<void>((resolve) =>
                child.once("exit", () => resolve())
            );
        }
        expect(caught).to.be.instanceOf(Error);
        expect((caught as Error).message).to.include("already running");
    });

    it("fails closed while the lock holder event loop is blocked", async () => {
        const moduleUrl = new URL("../agentSkillState.ts", import.meta.url)
            .href;
        const child = spawn(
            process.execPath,
            [
                "--import=tsx/esm",
                "--input-type=module",
                "-e",
                `import { withAgentSkillStateLock } from ${JSON.stringify(
                    moduleUrl
                )}; await withAgentSkillStateLock(async () => { console.log("locked"); const until=Date.now()+1500; while(Date.now()<until){} await new Promise(() => setInterval(() => {}, 1000)); });`
            ],
            { env: process.env, stdio: ["ignore", "pipe", "inherit"] }
        );
        await new Promise<void>((resolve, reject) => {
            child.once("error", reject);
            child.stdout!.once("data", () => resolve());
        });
        let caught: unknown;
        try {
            await withAgentSkillStateLock(async () => "must not run");
        } catch (error) {
            caught = error;
        } finally {
            child.kill("SIGKILL");
            await new Promise<void>((resolve) =>
                child.once("exit", () => resolve())
            );
        }
        expect(caught).to.be.instanceOf(Error);
        expect((caught as Error).message).to.include("already running");
    });

    it("releases its OS-managed lock when the owner process is terminated", async () => {
        const moduleUrl = new URL("../agentSkillState.ts", import.meta.url)
            .href;
        const child = spawn(
            process.execPath,
            [
                "--import=tsx/esm",
                "--input-type=module",
                "-e",
                `import { withAgentSkillStateLock } from ${JSON.stringify(
                    moduleUrl
                )}; await withAgentSkillStateLock(async () => { console.log("locked"); await new Promise(() => setInterval(() => {}, 1000)); });`
            ],
            { env: process.env, stdio: ["ignore", "pipe", "inherit"] }
        );
        await new Promise<void>((resolve, reject) => {
            child.once("error", reject);
            child.stdout!.once("data", (chunk) => {
                if (String(chunk).includes("locked")) resolve();
                else
                    reject(new Error("child did not acquire Agent Skill lock"));
            });
        });
        child.kill("SIGKILL");
        await new Promise<void>((resolve) =>
            child.once("exit", () => resolve())
        );
        expect(
            await withAgentSkillStateLock(async () => "recovered after exit")
        ).to.equal("recovered after exit");
    });

    it("is not blocked by another program listening on a loopback port", async function () {
        // The lock used to listen on a loopback port picked from a hash of
        // the data folder, and gave up when a silent program held that port.
        const dataFolder = path.resolve(
            process.env.XDG_DATA_HOME!,
            "mgd",
            "agent-skills"
        );
        const digest = createHash("sha256")
            .update(`state:${dataFolder}`)
            .digest();
        const port = 20000 + (digest.readUInt16BE(0) % 10000);
        const silent = net.createServer(() => undefined);
        try {
            await new Promise<void>((resolve, reject) => {
                silent.once("error", reject);
                silent.listen({ host: "127.0.0.1", port }, resolve);
            });
        } catch {
            this.skip();
        }
        try {
            expect(
                await withAgentSkillStateLock(async () => "not blocked")
            ).to.equal("not blocked");
        } finally {
            await new Promise<void>((resolve) => silent.close(() => resolve()));
        }
    });

    it("keeps holding the lock after the holder is garbage collected", async () => {
        const moduleUrl = new URL("../agentSkillState.ts", import.meta.url)
            .href;
        // The operation awaits a promise nothing references, so only the
        // lock module itself can keep the lock's handle alive.
        const child = spawn(
            process.execPath,
            [
                "--expose-gc",
                "--import=tsx/esm",
                "--input-type=module",
                "-e",
                `import { withAgentSkillStateLock } from ${JSON.stringify(
                    moduleUrl
                )}; withAgentSkillStateLock(() => new Promise(() => { setTimeout(() => { for (let i = 0; i < 5; i++) globalThis.gc(); console.log("collected"); }, 50); })); setInterval(() => {}, 1000);`
            ],
            { env: process.env, stdio: ["ignore", "pipe", "inherit"] }
        );
        await new Promise<void>((resolve, reject) => {
            child.once("error", reject);
            child.stdout!.once("data", () => resolve());
        });
        let caught: unknown;
        try {
            await withAgentSkillStateLock(async () => "must not run");
        } catch (error) {
            caught = error;
        } finally {
            child.kill("SIGKILL");
            await new Promise<void>((resolve) =>
                child.once("exit", () => resolve())
            );
        }
        expect(caught).to.be.instanceOf(Error);
        expect((caught as Error).message).to.include("already running");
    });

    it("prints no Node.js warnings while taking the lock", async () => {
        const moduleUrl = new URL("../agentSkillState.ts", import.meta.url)
            .href;
        const child = spawn(
            process.execPath,
            [
                "--import=tsx/esm",
                "--input-type=module",
                "-e",
                `import { withAgentSkillStateLock } from ${JSON.stringify(
                    moduleUrl
                )}; console.log(await withAgentSkillStateLock(async () => "done"));`
            ],
            { env: process.env, stdio: ["ignore", "pipe", "pipe"] }
        );
        let stdout = "";
        let stderr = "";
        child.stdout!.on("data", (chunk) => (stdout += chunk));
        child.stderr!.on("data", (chunk) => (stderr += chunk));
        const code = await new Promise<number | null>((resolve) =>
            child.once("exit", resolve)
        );
        expect(stderr).to.equal("");
        expect(code).to.equal(0);
        expect(stdout.trim()).to.equal("done");
    });

    it("creates no files in the data folder or the skill root", async () => {
        const root = path.join(temporaryDirectory, "missing-root");
        process.env.MGD_AGENT_SKILL_DIR = root;
        expect(await withAgentSkillStateLock(async () => "locked")).to.equal(
            "locked"
        );
        expect(await pathExists(root)).to.equal(false);
        expect(await pathExists(process.env.XDG_DATA_HOME!)).to.equal(false);
    });

    it("serializes simultaneous contenders on a fresh lock folder", async () => {
        expect(
            await pathExists(process.env.MGD_AGENT_SKILL_LOCK_DIR!)
        ).to.equal(false);
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        let active = 0;
        let maximumActive = 0;
        const contender = () =>
            withAgentSkillStateLock(async () => {
                active += 1;
                maximumActive = Math.max(maximumActive, active);
                await gate;
                active -= 1;
                return "winner";
            });
        const operations = [contender(), contender(), contender(), contender()];
        const settledPromise = Promise.allSettled(operations);
        await new Promise((resolve) => setTimeout(resolve, 20));
        release();
        const settled = await settledPromise;
        expect(maximumActive).to.equal(1);
        expect(
            settled.filter((item) => item.status === "fulfilled")
        ).to.have.length(1);
        const reasons = settled
            .filter(
                (item): item is PromiseRejectedResult =>
                    item.status === "rejected"
            )
            .map((item) => String((item.reason as Error).message));
        expect(reasons).to.have.length(3);
        for (const reason of reasons)
            expect(reason).to.include("already running");
    });

    it("lets concurrent callers create the same new directory", async () => {
        const directory = path.join(temporaryDirectory, "new", "nested");
        const results = await Promise.allSettled(
            [1, 2, 3, 4].map(() => ensureRealDirectory(directory))
        );
        expect(results.map((result) => result.status)).to.deep.equal([
            "fulfilled",
            "fulfilled",
            "fulfilled",
            "fulfilled"
        ]);
        expect((await fs.lstat(directory)).isDirectory()).to.equal(true);
    });

    it("keeps the lock folder in the account's home whatever HOME and XDG_STATE_HOME say", () => {
        const originalHome = process.env.HOME;
        const originalStateHome = process.env.XDG_STATE_HOME;
        delete process.env.MGD_AGENT_SKILL_LOCK_DIR;
        process.env.HOME = path.join(temporaryDirectory, "other-home");
        process.env.XDG_STATE_HOME = path.join(
            temporaryDirectory,
            "other-state"
        );
        try {
            expect(agentSkillLockFolder()).to.equal(
                path.join(
                    os.userInfo().homedir,
                    ".local",
                    "state",
                    "mgd",
                    "locks"
                )
            );
        } finally {
            if (originalHome === undefined) delete process.env.HOME;
            else process.env.HOME = originalHome;
            if (originalStateHome === undefined)
                delete process.env.XDG_STATE_HOME;
            else process.env.XDG_STATE_HOME = originalStateHome;
        }
    });

    it("uses MGD_AGENT_SKILL_LOCK_DIR for the lock folder when it is set", () => {
        const folder = path.join(temporaryDirectory, "explicit-locks");
        process.env.MGD_AGENT_SKILL_LOCK_DIR = folder;
        expect(agentSkillLockFolder()).to.equal(folder);
    });

    it("refuses a relative MGD_AGENT_SKILL_LOCK_DIR", async () => {
        // A relative folder resolves against each process's working
        // directory, so two processes could take separate locks on one root.
        process.env.MGD_AGENT_SKILL_LOCK_DIR = "relative/locks";
        expect(() => agentSkillLockFolder()).to.throw(
            "MGD_AGENT_SKILL_LOCK_DIR must be an absolute path"
        );
        let caught: unknown;
        try {
            await withAgentSkillStateLock(async () => "must not run");
        } catch (error) {
            caught = error;
        }
        expect((caught as Error).message).to.include(
            "MGD_AGENT_SKILL_LOCK_DIR must be an absolute path"
        );
        expect(await pathExists(path.resolve("relative"))).to.equal(false);
    });

    it("locks processes with different XDG_STATE_HOME values out of each other", async () => {
        const child = await startLockHolder({
            ...process.env,
            XDG_STATE_HOME: path.join(temporaryDirectory, "state-a")
        });
        const previous = process.env.XDG_STATE_HOME;
        process.env.XDG_STATE_HOME = path.join(temporaryDirectory, "state-b");
        let caught: unknown;
        try {
            await withAgentSkillStateLock(async () => "must not run");
        } catch (error) {
            caught = error;
        } finally {
            if (previous === undefined) delete process.env.XDG_STATE_HOME;
            else process.env.XDG_STATE_HOME = previous;
            child.kill("SIGKILL");
            await new Promise<void>((resolve) =>
                child.once("exit", () => resolve())
            );
        }
        expect(caught).to.be.instanceOf(Error);
        expect((caught as Error).message).to.include("already running");
    });

    it("releases the lock when the protected operation throws", async () => {
        const expected = new Error("operation failed");
        let caught: unknown;
        try {
            await withAgentSkillStateLock(async () => {
                throw expected;
            });
        } catch (error) {
            caught = error;
        }
        expect(caught).to.equal(expected);
        expect(await withAgentSkillStateLock(async () => "recovered")).to.equal(
            "recovered"
        );
    });
});
