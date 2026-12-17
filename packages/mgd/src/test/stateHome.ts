import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Agent Skill lock files go under XDG_STATE_HOME. Point it at a temporary
// folder for the whole run, so tests (and the processes they start) never
// write lock files into the real home folder.
const stateHome = fs.mkdtempSync(path.join(os.tmpdir(), "mgd-test-state-"));
process.env.XDG_STATE_HOME = stateHome;

export const mochaHooks = {
    afterAll() {
        fs.rmSync(stateHome, { recursive: true, force: true });
    }
};
