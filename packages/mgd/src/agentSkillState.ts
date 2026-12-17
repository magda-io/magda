import os from "node:os";
import path from "node:path";
import { lstat, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { AsyncLocalStorage } from "node:async_hooks";
import { resolveAgentSkillTargets } from "./skills.js";

function managedPathAnchor(target: string): string {
    const candidates = [process.env.HOME, os.tmpdir()]
        .filter((value): value is string => !!value)
        .map((value) => path.resolve(value))
        .filter(
            (value) =>
                target === value || target.startsWith(`${value}${path.sep}`)
        )
        .sort((a, b) => b.length - a.length);
    return candidates[0] || path.parse(target).root;
}

export async function assertRealManagedAncestors(
    target: string
): Promise<void> {
    const resolved = path.resolve(target);
    const anchor = managedPathAnchor(resolved);
    const relative = path.relative(anchor, resolved);
    const components = relative ? relative.split(path.sep) : [];
    let current = anchor;
    for (const component of ["", ...components]) {
        if (component) current = path.join(current, component);
        try {
            const found = await lstat(current);
            if (found.isSymbolicLink() || !found.isDirectory()) {
                throw new Error(
                    `Agent Skill path must have only real directory ancestors: ${current}`
                );
            }
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
            throw error;
        }
    }
}

export async function ensureRealDirectory(
    directory: string,
    mode = 0o700
): Promise<void> {
    const resolved = path.resolve(directory);
    const anchor = managedPathAnchor(resolved);
    await mkdir(anchor, { recursive: true, mode });
    await assertRealManagedAncestors(anchor);
    const relative = path.relative(anchor, resolved);
    let current = anchor;
    for (const component of relative ? relative.split(path.sep) : []) {
        current = path.join(current, component);
        try {
            const found = await lstat(current);
            if (found.isSymbolicLink() || !found.isDirectory())
                throw new Error(
                    `Agent Skill directory must be a real directory: ${current}`
                );
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
            try {
                await mkdir(current, { mode });
            } catch (error) {
                // Another process created it first; check it like our own.
                if ((error as NodeJS.ErrnoException).code !== "EEXIST")
                    throw error;
            }
            const created = await lstat(current);
            if (created.isSymbolicLink() || !created.isDirectory())
                throw new Error(
                    `Agent Skill directory must be a real directory: ${current}`
                );
        }
    }
}

export function managedChildPath(root: string, name: string): string {
    const resolvedRoot = path.resolve(root);
    const child = path.resolve(resolvedRoot, name);
    if (path.dirname(child) !== resolvedRoot) {
        throw new Error("Agent Skill managed path escaped its root");
    }
    return child;
}
/** The Agent Skill data folder (verified caches and local state). */
function agentSkillDataDirectory(): string {
    const dataHome =
        process.env.XDG_DATA_HOME && process.env.XDG_DATA_HOME.trim()
            ? process.env.XDG_DATA_HOME
            : path.join(os.homedir(), ".local", "share");
    return path.resolve(dataHome, "mgd", "agent-skills");
}

/**
 * Overrides the lock folder. It must be absolute, and every process sharing a
 * data folder or skill root must use the same value.
 */
export const AGENT_SKILL_LOCK_DIR_ENV = "MGD_AGENT_SKILL_LOCK_DIR";

/** The home folder from the account record, which HOME cannot change. */
function accountHomeDirectory(): string {
    try {
        const { homedir } = os.userInfo();
        if (homedir) return homedir;
    } catch {
        // No account record (some containers): fall back to HOME.
    }
    return os.homedir();
}

/**
 * Lock files live in one folder per user account, outside the data folder and
 * the skill roots. It ignores HOME and the XDG variables, so every process the
 * user runs finds the same locks even when tools set those differently.
 */
export function agentSkillLockFolder(): string {
    const explicit = process.env[AGENT_SKILL_LOCK_DIR_ENV]?.trim();
    // A relative folder would resolve against each process's working
    // directory, so processes in different folders would not share the lock.
    if (explicit && !path.isAbsolute(explicit))
        throw new Error(
            `${AGENT_SKILL_LOCK_DIR_ENV} must be an absolute path (got "${explicit}")`
        );
    return path.resolve(
        explicit ||
            path.join(accountHomeDirectory(), ".local", "state", "mgd", "locks")
    );
}

/** Create the lock folder; concurrent first use is fine with recursive mkdir. */
async function ensureLockFolder(folder: string): Promise<void> {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const found = await lstat(folder);
    if (found.isSymbolicLink() || !found.isDirectory())
        throw new Error(
            `Agent Skill lock folder must be a real directory: ${folder}`
        );
}

/** One lock for the data folder plus one per skill root, in a fixed order. */
function agentSkillLockIdentities(): string[] {
    return [
        `state:${agentSkillDataDirectory()}`,
        ...resolveAgentSkillTargets({ env: process.env }).map(
            ({ root }) => `root:${path.resolve(root)}`
        )
    ]
        .filter((value, index, values) => values.indexOf(value) === index)
        .sort();
}

/** The lock file for one identity: a hash, so any path maps to one name. */
function agentSkillLockFile(identity: string): string {
    return path.join(
        agentSkillLockFolder(),
        `${createHash("sha256").update(identity).digest("hex")}.lock`
    );
}

type Sqlite = typeof import("node:sqlite");
type LockHandle = InstanceType<Sqlite["DatabaseSync"]>;

let sqlite: Sqlite | undefined;

/**
 * Load node:sqlite, whose file locks the OS releases when a process exits.
 * Node 22 prints an ExperimentalWarning the first time the module loads; it
 * is dropped here because mgd's stderr is read by people and agents.
 */
function loadSqlite(): Sqlite {
    if (sqlite) return sqlite;
    const emitWarning = process.emitWarning;
    process.emitWarning = function (
        this: NodeJS.Process,
        warning: string | Error,
        ...rest: unknown[]
    ) {
        const message = typeof warning === "string" ? warning : warning.message;
        const option = rest[0] as string | { type?: string } | undefined;
        const type =
            typeof option === "string"
                ? option
                : option?.type ??
                  (typeof warning === "string" ? undefined : warning.name);
        if (type === "ExperimentalWarning" && /SQLite/.test(message)) return;
        return (emitWarning as (...args: unknown[]) => void).call(
            this,
            warning,
            ...rest
        );
    } as typeof process.emitWarning;
    try {
        sqlite = createRequire(import.meta.url)("node:sqlite") as Sqlite;
    } catch (error) {
        throw new Error(
            `Agent Skill operations need Node.js 22.13 or later (this is ${
                process.version
            }): ${(error as Error).message}`
        );
    } finally {
        process.emitWarning = emitWarning;
    }
    return sqlite;
}

function isBusy(error: unknown): boolean {
    const { errcode, message } = error as {
        errcode?: number;
        message?: string;
    };
    // SQLITE_BUSY is 5; extended codes keep it in the low byte.
    return (
        (typeof errcode === "number" && (errcode & 0xff) === 5) ||
        /database is locked/i.test(message || "")
    );
}

async function acquireAgentSkillLock(identity: string): Promise<LockHandle> {
    const file = agentSkillLockFile(identity);
    await ensureLockFolder(path.dirname(file));
    try {
        const found = await lstat(file);
        if (found.isSymbolicLink() || !found.isFile())
            throw new Error(`Agent Skill lock must be a regular file: ${file}`);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const { DatabaseSync } = loadSqlite();
    const handle = new DatabaseSync(file);
    try {
        // An exclusive transaction takes the file lock now, without waiting.
        handle.exec("BEGIN EXCLUSIVE");
        return handle;
    } catch (error) {
        handle.close();
        if (isBusy(error))
            throw new Error(
                "Another mgd agent-skill operation is already running"
            );
        throw new Error(
            `Could not take the Agent Skill lock ${file}: ${
                (error as Error).message
            }`
        );
    }
}

function releaseAgentSkillLock(handle: LockHandle): void {
    try {
        handle.exec("ROLLBACK");
    } finally {
        handle.close();
    }
}

// Held handles stay referenced here: a collected handle closes its file and
// would release the lock while the operation is still running.
const heldLocks = new Set<LockHandle>();

const agentSkillLockContext = new AsyncLocalStorage<boolean>();

export async function withAgentSkillStateLock<T>(
    fn: () => Promise<T>
): Promise<T> {
    if (agentSkillLockContext.getStore()) return fn();
    const handles: LockHandle[] = [];
    try {
        for (const identity of agentSkillLockIdentities()) {
            const handle = await acquireAgentSkillLock(identity);
            heldLocks.add(handle);
            handles.push(handle);
        }
        return await agentSkillLockContext.run(true, fn);
    } finally {
        for (const handle of handles.reverse()) {
            heldLocks.delete(handle);
            releaseAgentSkillLock(handle);
        }
    }
}
