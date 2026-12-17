import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Agent Skill lock files default to the account's home folder. Point
// MGD_AGENT_SKILL_LOCK_DIR at a temporary folder for the whole run, so tests
// (and the processes they start) never write lock files into the real home.
const root = fs.mkdtempSync(path.join(os.tmpdir(), "mgd-test-locks-"));
process.env.MGD_AGENT_SKILL_LOCK_DIR = path.join(root, "locks");

export const mochaHooks = {
    afterAll() {
        fs.rmSync(root, { recursive: true, force: true });
    }
};
