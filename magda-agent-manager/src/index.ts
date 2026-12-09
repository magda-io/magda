import { URL } from "node:url";
import buildApp from "./buildApp.js";
import { ManagedApiKeyClient } from "./apiKeys.js";
import { AgentKubernetesClient } from "./kubernetes.js";
import { AgentManager } from "./manager.js";
import {
    DEFAULT_RUNTIME_COMMAND_KEEPALIVE_MS,
    DEFAULT_RUNTIME_IDLE_TIMEOUT_MS,
    DEFAULT_RUNTIME_MAX_UPLOAD_BYTES,
    RuntimeProxy
} from "./runtimeProxy.js";
import { createManagerServer } from "./server.js";
import { ManagerConfig, parseModelConfig } from "./types.js";
import AuthDecisionQueryClient from "magda-typescript-common/src/opa/AuthDecisionQueryClient.js";
import {
    HttpAgentSkillRegistry,
    HttpAgentSkillShareGroups,
    HttpAgentSkillStorage,
    OpaAgentSkillAuthorization
} from "./skills/clients.js";
import { AgentSkillService } from "./skills/service.js";

function required(name: string): string {
    const value = process.env[name];
    if (!value) throw new Error(`${name} is required`);
    return value;
}

function positiveInteger(name: string, fallback: number): number {
    const value = Number(process.env[name] || fallback);
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new Error(`${name} must be a positive integer`);
    }
    return value;
}

function nonNegativeInteger(name: string, fallback: number): number {
    const value = Number(process.env[name] ?? fallback);
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new Error(`${name} must be a non-negative integer`);
    }
    return value;
}

const externalUrl = process.env.EXTERNAL_URL || "http://localhost:6100";
const externalAuthority = new URL(externalUrl).host;
const config: ManagerConfig = {
    port: Number(process.env.PORT || 80),
    jwtSecret: required("JWT_SECRET"),
    namespace: process.env.SANDBOX_NAMESPACE || "magda-agent",
    installationId: required("MAGDA_INSTALLATION_ID"),
    warmPool: process.env.SANDBOX_WARM_POOL || "magda-agent-runc",
    authApiUrl: process.env.AUTH_API_URL || "http://authorization-api/v0",
    registryApiUrl: process.env.REGISTRY_API_URL || "http://registry-api/v0",
    storageApiUrl: process.env.STORAGE_API_URL || "http://storage-api/v0",
    defaultStorageBucket:
        process.env.DEFAULT_STORAGE_BUCKET || "magda-datasets",
    tenantId: nonNegativeInteger("TENANT_ID", 0),
    skillArchiveMaxCompressedBytes: positiveInteger(
        "SKILL_ARCHIVE_MAX_COMPRESSED_BYTES",
        8 * 1024 * 1024
    ),
    skillArchiveMaxUncompressedBytes: positiveInteger(
        "SKILL_ARCHIVE_MAX_UNCOMPRESSED_BYTES",
        32 * 1024 * 1024
    ),
    skillArchiveMaxEntries: positiveInteger("SKILL_ARCHIVE_MAX_ENTRIES", 256),
    skillArchiveMaxPathLength: positiveInteger(
        "SKILL_ARCHIVE_MAX_PATH_LENGTH",
        240
    ),
    skillArchiveMaxNestingDepth: positiveInteger(
        "SKILL_ARCHIVE_MAX_NESTING_DEPTH",
        8
    ),
    skillArchiveMaxMarkdownBytes: positiveInteger(
        "SKILL_ARCHIVE_MAX_MARKDOWN_BYTES",
        1024 * 1024
    ),
    systemUserId: required("SYSTEM_USER_ID"),
    managedApiKeyName:
        process.env.MANAGED_API_KEY_NAME || "magda-agent-workspace",
    externalUrl,
    externalAuthority,
    runtimePrefix: process.env.RUNTIME_PREFIX || "/v0/runtime",
    sandboxPort: Number(process.env.SANDBOX_PORT || 3080),
    agentContainer: process.env.AGENT_CONTAINER || "agent",
    launchTokenFile:
        process.env.DSH_LAUNCH_TOKEN_FILE ||
        "/run/magda-agent/dsh-launch-token",
    bootstrapCommand:
        process.env.BOOTSTRAP_COMMAND || "/usr/local/bin/magda-agent-bootstrap",
    magdaApiUrl:
        process.env.MAGDA_API_URL || `${externalUrl.replace(/\/$/, "")}/api`,
    llmApiUrl:
        process.env.MAGDA_LLM_API_URL ||
        `${externalUrl.replace(/\/$/, "")}/api/v0/llm/v1`,
    llmModelConfig: parseModelConfig(process.env.MAGDA_LLM_MODEL_CONFIG),
    hardDeleteSeconds: Number(process.env.HARD_DELETE_SECONDS || 8 * 60 * 60),
    idleSuspendSeconds: Number(process.env.IDLE_SUSPEND_SECONDS || 30 * 60),
    reconcileIntervalSeconds: Number(
        process.env.RECONCILE_INTERVAL_SECONDS || 30
    ),
    runtimeMaxBodyBytes: Number(
        process.env.RUNTIME_MAX_BODY_BYTES || 16 * 1024 * 1024
    ),
    runtimeMaxUploadBytes: Number(
        process.env.RUNTIME_MAX_UPLOAD_BYTES || DEFAULT_RUNTIME_MAX_UPLOAD_BYTES
    ),
    runtimeIdleTimeoutMs:
        positiveInteger(
            "RUNTIME_IDLE_TIMEOUT_SECONDS",
            DEFAULT_RUNTIME_IDLE_TIMEOUT_MS / 1000
        ) * 1000,
    runtimeCommandKeepaliveMs:
        positiveInteger(
            "RUNTIME_COMMAND_KEEPALIVE_SECONDS",
            DEFAULT_RUNTIME_COMMAND_KEEPALIVE_MS / 1000
        ) * 1000,
    runtimeAuthRecheckSeconds: Math.max(
        5,
        Number(process.env.RUNTIME_AUTH_RECHECK_SECONDS || 60)
    ),
    controlPlaneSecret: process.env.CONTROL_PLANE_SECRET || ""
};
if (
    config.skillArchiveMaxMarkdownBytes >
    config.skillArchiveMaxUncompressedBytes
) {
    throw new Error(
        "SKILL_ARCHIVE_MAX_MARKDOWN_BYTES must not exceed SKILL_ARCHIVE_MAX_UNCOMPRESSED_BYTES"
    );
}
if (!config.controlPlaneSecret) {
    throw new Error("CONTROL_PLANE_SECRET is required");
}

const kubernetes = new AgentKubernetesClient(config);
const apiKeys = new ManagedApiKeyClient({
    authApiUrl: config.authApiUrl,
    jwtSecret: config.jwtSecret,
    systemUserId: config.systemUserId,
    name: config.managedApiKeyName
});
let manager: AgentManager;
const proxy = new RuntimeProxy(config, kubernetes, (userId, activityTime) =>
    manager.recordMeaningfulActivity(userId, activityTime)
);
manager = new AgentManager(config, kubernetes, apiKeys, proxy);
const skillRegistry = new HttpAgentSkillRegistry(
    config.registryApiUrl,
    config.tenantId
);
const skillAuthorization = new OpaAgentSkillAuthorization(
    new AuthDecisionQueryClient(config.authApiUrl)
);
const skillService = new AgentSkillService({
    registry: skillRegistry,
    storage: new HttpAgentSkillStorage(
        config.storageApiUrl,
        config.defaultStorageBucket
    ),
    authorization: skillAuthorization,
    installationRegistry: skillRegistry,
    installationAuthorization: skillAuthorization,
    shareGroups: new HttpAgentSkillShareGroups(
        config.authApiUrl,
        config.registryApiUrl,
        config.tenantId
    ),
    tenantId: config.tenantId,
    jwtSecret: config.jwtSecret,
    archiveLimits: {
        maxCompressedBytes: config.skillArchiveMaxCompressedBytes,
        maxUncompressedBytes: config.skillArchiveMaxUncompressedBytes,
        maxEntries: config.skillArchiveMaxEntries,
        maxPathLength: config.skillArchiveMaxPathLength,
        maxNestingDepth: config.skillArchiveMaxNestingDepth,
        maxSkillMarkdownBytes: config.skillArchiveMaxMarkdownBytes
    }
});
const app = buildApp(config, manager, skillService);
const server = createManagerServer(config.runtimePrefix, app, proxy);
let reconciliation: Promise<void> | undefined;
const reconcile = () => {
    if (reconciliation) return reconciliation;
    reconciliation = manager
        .reconcileIdleWorkspaces()
        .catch((error) =>
            console.error("Agent Workspace reconciliation failed", error)
        )
        .finally(() => {
            reconciliation = undefined;
        });
    return reconciliation;
};
void reconcile();
const reconcileTimer = setInterval(
    reconcile,
    config.reconcileIntervalSeconds * 1000
);
reconcileTimer.unref();

server.listen(config.port, () =>
    console.log(
        JSON.stringify({
            event: "agent-manager-listening",
            port: config.port,
            namespace: config.namespace,
            warmPool: config.warmPool
        })
    )
);

process.on("SIGTERM", () => {
    clearInterval(reconcileTimer);
    proxy.closeAll();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
});
