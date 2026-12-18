import { expect } from "chai";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
    configPath,
    loadConfig,
    saveConfig,
    resolveProfile,
    resolveProfileSelection,
    noProfileError,
    ConfigFile
} from "../profile.js";
import { UsageError, exitCodeFor } from "../errors.js";

describe("profile store", () => {
    let tmp: string;
    let env: NodeJS.ProcessEnv;

    beforeEach(async () => {
        tmp = await fs.mkdtemp(path.join(os.tmpdir(), "mgd-test-"));
        env = { XDG_CONFIG_HOME: tmp };
    });
    afterEach(async () => {
        await fs.rm(tmp, { recursive: true, force: true });
    });

    it("computes config path under XDG_CONFIG_HOME", () => {
        expect(configPath(env)).to.equal(path.join(tmp, "mgd", "config.json"));
    });

    it("returns empty config when file missing", async () => {
        const cfg = await loadConfig(env);
        expect(cfg.profiles).to.deep.equal({});
    });

    it("round-trips config with strict permissions", async () => {
        const cfg: ConfigFile = {
            activeProfile: "default",
            profiles: {
                default: {
                    baseUrl: "https://x/api",
                    apiKeyId: "id",
                    apiKey: "k"
                }
            }
        };
        await saveConfig(cfg, env);
        const stat = await fs.stat(configPath(env));
        expect(stat.mode & 0o777).to.equal(0o600);
        const dirStat = await fs.stat(path.dirname(configPath(env)));
        expect(dirStat.mode & 0o777).to.equal(0o700);
        expect(await loadConfig(env)).to.deep.equal(cfg);
    });

    it("resolves active profile from file", () => {
        const cfg: ConfigFile = {
            activeProfile: "p1",
            profiles: { p1: { baseUrl: "https://a/api" } }
        };
        const { name, profile } = resolveProfile(cfg, env);
        expect(name).to.equal("p1");
        expect(profile?.baseUrl).to.equal("https://a/api");
    });

    it("env vars override file profile", () => {
        const cfg: ConfigFile = {
            activeProfile: "p1",
            profiles: {
                p1: { baseUrl: "https://a/api", apiKeyId: "x", apiKey: "y" }
            }
        };
        const { profile } = resolveProfile(cfg, {
            ...env,
            MGD_BASE_URL: "https://b/api",
            MGD_API_KEY_ID: "id2",
            MGD_API_KEY: "key2"
        });
        expect(profile).to.deep.equal({
            baseUrl: "https://b/api",
            apiKeyId: "id2",
            apiKey: "key2"
        });
    });

    it("takes the storage bucket from the profile, or MGD_BUCKET over it", () => {
        const cfg: ConfigFile = {
            activeProfile: "p1",
            profiles: { p1: { baseUrl: "https://a/api", bucket: "b1" } }
        };
        expect(resolveProfile(cfg, env).profile?.bucket).to.equal("b1");
        expect(
            resolveProfile(cfg, { ...env, MGD_BUCKET: "b2" }).profile?.bucket
        ).to.equal("b2");
        // with only MGD_BASE_URL and MGD_BUCKET, and no stored profile
        expect(
            resolveProfile(
                { profiles: {} },
                { ...env, MGD_BASE_URL: "https://c/api", MGD_BUCKET: "b3" }
            ).profile
        ).to.deep.equal({ baseUrl: "https://c/api", bucket: "b3" });
    });

    it("doesn't apply a stored profile's bucket to another site given by MGD_BASE_URL", () => {
        const cfg: ConfigFile = {
            activeProfile: "p1",
            profiles: { p1: { baseUrl: "https://a/api", bucket: "b1" } }
        };
        const { profile } = resolveProfile(cfg, {
            ...env,
            MGD_BASE_URL: "https://b/api"
        });
        expect(profile?.bucket).to.equal(undefined);
    });

    it("keeps a stored profile's bucket when MGD_BASE_URL names the same site", () => {
        const cfg: ConfigFile = {
            activeProfile: "p1",
            profiles: { p1: { baseUrl: "https://a/api", bucket: "b1" } }
        };
        for (const url of ["https://a/api", "https://a/api/", "https://a"]) {
            const { profile } = resolveProfile(cfg, {
                ...env,
                MGD_BASE_URL: url
            });
            expect(profile?.bucket, url).to.equal("b1");
        }
    });

    it("marks one-off profile and URL overrides as ineligible for global activation", () => {
        const cfg: ConfigFile = {
            activeProfile: "p1",
            profiles: {
                p1: { baseUrl: "https://a/api" },
                p2: { baseUrl: "https://b/api" }
            }
        };
        expect(resolveProfileSelection(cfg, env).mayActivateSkills).to.equal(
            true
        );
        const namedOverride = resolveProfileSelection(cfg, {
            ...env,
            MGD_PROFILE: "p2"
        });
        expect(namedOverride.mayActivateSkills).to.equal(false);
        expect(namedOverride.mayPersistAgentSkillIdentity).to.equal(true);
        const credentialOverride = resolveProfileSelection(cfg, {
            ...env,
            MGD_BASE_URL: "https://override/api"
        });
        expect(credentialOverride.mayActivateSkills).to.equal(false);
        expect(credentialOverride.mayPersistAgentSkillIdentity).to.equal(false);
    });

    it("MGD_PROFILE selects a named profile", () => {
        const cfg: ConfigFile = {
            activeProfile: "p1",
            profiles: {
                p1: { baseUrl: "https://a/api" },
                p2: { baseUrl: "https://b/api" }
            }
        };
        const { name, profile } = resolveProfile(cfg, {
            ...env,
            MGD_PROFILE: "p2"
        });
        expect(name).to.equal("p2");
        expect(profile?.baseUrl).to.equal("https://b/api");
    });
});

describe("noProfileError", () => {
    const env: NodeJS.ProcessEnv = {};

    it("is a UsageError (exit 2)", () => {
        const e = noProfileError({ profiles: {} }, env);
        expect(e).to.be.instanceOf(UsageError);
        expect(exitCodeFor(e)).to.equal(2);
    });

    it("points to `profile create` when no profiles exist", () => {
        const e = noProfileError({ profiles: {} }, env);
        expect(e.message).to.match(/profile create/);
        expect(e.message).to.not.match(/profile use/);
    });

    it("points to `profile use` and lists profiles when some exist but none is active", () => {
        const e = noProfileError(
            {
                profiles: {
                    prod: { baseUrl: "https://a/api" },
                    dev: { baseUrl: "https://b/api" }
                }
            },
            env
        );
        expect(e.message).to.match(/profile use/);
        expect(e.message).to.match(/MGD_PROFILE/);
        expect(e.message).to.contain("prod");
        expect(e.message).to.contain("dev");
    });

    it("names the missing profile when MGD_PROFILE points to an unknown one", () => {
        const e = noProfileError(
            { profiles: { prod: { baseUrl: "https://a/api" } } },
            { ...env, MGD_PROFILE: "ghost" }
        );
        expect(e.message).to.contain("ghost");
        expect(e.message).to.match(/MGD_PROFILE/);
        expect(e.message).to.contain("prod");
    });
});
