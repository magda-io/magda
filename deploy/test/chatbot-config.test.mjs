import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";

// Render the actual web-server chart and shared helpers without downloading or
// rebuilding the umbrella chart's unrelated dependencies.
const deployRoot = fileURLToPath(new URL("../", import.meta.url));
const fixture = mkdtempSync(path.join(tmpdir(), "magda-chatbot-helm-"));
mkdirSync(path.join(fixture, "charts"));
cpSync(
    path.join(deployRoot, "helm/internal-charts/web-server"),
    path.join(fixture, "charts/web-server"),
    { recursive: true }
);
cpSync(
    path.join(deployRoot, "helm/magda-common"),
    path.join(fixture, "charts/magda-common"),
    { recursive: true }
);
writeFileSync(
    path.join(fixture, "Chart.yaml"),
    "apiVersion: v2\nname: chatbot-config-test\nversion: 1.0.0\n"
);
after(() => {
    assert.equal(path.dirname(fixture), tmpdir());
    assert.ok(path.basename(fixture).startsWith("magda-chatbot-helm-"));
    rmSync(fixture, { recursive: true });
});

function render(webServer = {}, agentWorkspaceEnabled) {
    const global = {
        externalUrl: "https://catalogue.example.test/magda/",
        authPluginRedirectUrl: "/sign-in-redirect",
        rollingUpdate: { maxUnavailable: 0 },
        llmServices: { enabled: false }
    };
    if (agentWorkspaceEnabled !== undefined) {
        global.agentWorkspace = { enabled: agentWorkspaceEnabled };
    }
    const valuesPath = path.join(fixture, "test-values.json");
    writeFileSync(
        valuesPath,
        JSON.stringify({ global, "web-server": webServer })
    );
    const result = spawnSync(
        "helm",
        ["template", "test", fixture, "--values", valuesPath],
        { encoding: "utf8" }
    );
    assert.ifError(result.error);
    return result;
}

function successfulRender(webServer, agentWorkspaceEnabled) {
    const result = render(webServer, agentWorkspaceEnabled);
    assert.equal(result.status, 0, result.stderr);
    const configLine = result.stdout.match(/^\s*web\.json: (.+)$/m);
    assert.ok(configLine, "rendered ConfigMap contains web.json");
    const config = JSON.parse(JSON.parse(configLine[1]));
    const checksum = result.stdout.match(/^\s*checksum\/config: (.+)$/m)?.[1];
    assert.ok(checksum, "Deployment includes config checksum");
    return { config, checksum };
}

for (const master of [false, true]) {
    for (const selector of [false, true]) {
        for (const workspace of [false, true]) {
            test(`master=${master}, agent selector=${selector}, workspace=${workspace}`, () => {
                const values = {
                    enableChatbot: master,
                    useAgentWorkspaceForChatbot: selector
                };
                if (master && selector && !workspace) {
                    const result = render(values, workspace);
                    assert.notEqual(result.status, 0);
                    assert.match(
                        result.stderr,
                        /require global\.agentWorkspace\.enabled=true/
                    );
                } else {
                    const { config } = successfulRender(values, workspace);
                    assert.equal(config.enableChatbot, master);
                    assert.equal(config.useAgentWorkspaceForChatbot, selector);
                    assert.equal(config.featureFlags.agentWorkspace, workspace);
                }
            });
        }
    }
}

test("chart defaults keep chatbot off and legacy selected with absent workspace config", () => {
    const { config } = successfulRender();
    assert.equal(config.enableChatbot, false);
    assert.equal(config.useAgentWorkspaceForChatbot, false);
    assert.equal(config.featureFlags.agentWorkspace, false);
});

test("existing enableChatbot-only installations retain legacy extension settings", () => {
    const { config } = successfulRender({ enableChatbot: true });
    assert.equal(config.useAgentWorkspaceForChatbot, false);
    assert.equal(config.llmExtensionId, "ljadmjdilnpmlhopijgimonfackfngmi");
    assert.equal(config.llmExtensionRequiredVer, "^1.0.4");
    assert.equal(config.enableSQLConsole, true);
});

test("local feature flag cannot bypass disabled authoritative global workspace flag", () => {
    const result = render(
        {
            enableChatbot: true,
            useAgentWorkspaceForChatbot: true,
            featureFlags: { agentWorkspace: true }
        },
        false
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /require global\.agentWorkspace\.enabled=true/);
    const { config } = successfulRender(
        {
            enableChatbot: true,
            useAgentWorkspaceForChatbot: true,
            featureFlags: { agentWorkspace: false }
        },
        true
    );
    assert.equal(config.featureFlags.agentWorkspace, true);
});

test("agent opt-in with omitted global workspace config fails clearly", () => {
    const result = render({
        enableChatbot: true,
        useAgentWorkspaceForChatbot: true
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /require global\.agentWorkspace\.enabled=true/);
});

test("quoted selector is rejected rather than treating false as truthy", () => {
    const result = render({ useAgentWorkspaceForChatbot: "false" }, true);
    assert.notEqual(result.status, 0);
    assert.match(
        result.stderr,
        /useAgentWorkspaceForChatbot must be a boolean/
    );
});

test("upgrade and explicit rollback preserve legacy config and roll Deployment checksum", () => {
    const legacyValues = {
        enableChatbot: true,
        llmExtensionId: "custom-extension",
        llmExtensionRequiredVer: ">=1.0.4"
    };
    const legacy = successfulRender(legacyValues, true);
    const agent = successfulRender(
        { ...legacyValues, useAgentWorkspaceForChatbot: true },
        true
    );
    const rollback = successfulRender(
        { ...legacyValues, useAgentWorkspaceForChatbot: false },
        true
    );
    assert.notEqual(agent.checksum, legacy.checksum);
    assert.equal(rollback.checksum, legacy.checksum);
    assert.deepEqual(rollback.config, legacy.config);
    assert.equal(agent.config.llmExtensionId, "custom-extension");
    assert.equal(
        agent.config.featureFlags.llmServices,
        false,
        "selector does not override independent model-service configuration"
    );
    const disabledWorkspace = successfulRender(
        { ...legacyValues, useAgentWorkspaceForChatbot: false },
        false
    );
    assert.equal(disabledWorkspace.config.useAgentWorkspaceForChatbot, false);
});
