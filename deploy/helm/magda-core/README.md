# magda-core

![Version: 7.1.0](https://img.shields.io/badge/Version-7.1.0-informational?style=flat-square)

A complete solution for managing, publishing and discovering government data, private and open. This chart includes all core magda modules.

## PostgreSQL client TLS and CA verification

`global.postgresql.client.sslmode` controls how every Magda service, DB
migrator Job and the `registry-db` auto-vacuum CronJob connect to PostgreSQL:
`disable`, `require` (the default), `verify-ca` and `verify-full` are
supported (`prefer`/`allow` are rejected at render time — see the
[AWS deployment guide](https://github.com/magda-io/magda/blob/main/docs/docs/deploy-to-aws.md#postgresql-client-ssltls-mode-sslmode)).
**Exception:** the external authentication plugins (`magda-auth-*`) do not yet
read this value — they connect to the session DB in plaintext regardless of
`sslmode`, a pre-existing gap tracked separately, not something `verify-full`
newly guarantees against.

**`verify-ca`/`verify-full` require `global.postgresql.client.sslRootCertSecret.name`.**
Helm fails to render — with an explanatory guard message, not a runtime crash
loop — if you set either `verify-` mode without also pointing
`sslRootCertSecret.name` at a Secret holding your database's CA certificate.
This holds **even when the server's CA is a publicly-trusted root** (for
example Azure Database for PostgreSQL's DigiCert Global Root G2): Magda's DB
migrator image ships a libpq older than version 16, which has no
`sslrootcert=system` support, so there is deliberately no system/bundled
trust-store fallback to fall back to. Supply your provider's CA bundle
regardless — AWS RDS's `global-bundle.pem`, Azure's DigiCert Global Root G2 /
Microsoft RSA Root CA 2017, or (when connecting directly rather than through
`global.useCloudSql`'s plaintext proxy sidecar) Cloud SQL's `server-ca.pem` —
and create the Secret before installing. See the
[AWS deployment guide](https://github.com/magda-io/magda/blob/main/docs/docs/deploy-to-aws.md#verify-ca--verify-full-the-ca-secret-is-mandatory-with-no-fallback)
for a worked RDS example and the
[Helm helper contracts](https://github.com/magda-io/magda/blob/main/docs/docs/helm-helper-contracts.md#the-postgresql-client-ca-delivery-helpers)
doc for how the CA is delivered to each workload.

**Homepage:** <https://github.com/magda-io/magda>

## Source Code

* <https://github.com/magda-io/magda>

## Requirements

| Repository | Name | Version |
|------------|------|---------|
| file://../internal-charts/admin-api | admin-api | 7.1.0 |
| file://../internal-charts/agent-services | agent-services | 7.1.0 |
| file://../internal-charts/apidocs-server | apidocs-server | 7.1.0 |
| file://../internal-charts/authorization-api | authorization-api | 7.1.0 |
| file://../internal-charts/authorization-db | authorization-db | 7.1.0 |
| file://../internal-charts/cloud-sql-proxy | cloud-sql-proxy | 7.1.0 |
| file://../internal-charts/combined-db | combined-db | 7.1.0 |
| file://../internal-charts/content-api | content-api | 7.1.0 |
| file://../internal-charts/content-db | content-db | 7.1.0 |
| file://../internal-charts/correspondence-api | correspondence-api | 7.1.0 |
| file://../internal-charts/elasticsearch | elasticsearch | 7.1.0 |
| file://../internal-charts/gateway | gateway | 7.1.0 |
| file://../internal-charts/indexer | indexer | 7.1.0 |
| file://../internal-charts/ingress | ingress | 7.1.0 |
| file://../internal-charts/llm-services-db | llm-services-db | 7.1.0 |
| file://../internal-charts/llm-services | llm-services | 7.1.0 |
| file://../internal-charts/opensearch-dashboards | opensearch-dashboards | 7.1.0 |
| file://../internal-charts/opensearch | opensearch | 7.1.0 |
| file://../internal-charts/priorities | priorities | 7.1.0 |
| file://../internal-charts/rds-dev-proxy | rds-dev-proxy | 7.1.0 |
| file://../internal-charts/registry-api | registry-api | 7.1.0 |
| file://../internal-charts/registry-db | registry-db | 7.1.0 |
| file://../internal-charts/search-api-node | search-api-node | 7.1.0 |
| file://../internal-charts/search-api | search-api | 7.1.0 |
| file://../internal-charts/semantic-search-api | semantic-search-api | 7.1.0 |
| file://../internal-charts/session-db | session-db | 7.1.0 |
| file://../internal-charts/storage-api | storage-api | 7.1.0 |
| file://../internal-charts/tenant-api | tenant-api | 7.1.0 |
| file://../internal-charts/tenant-db | tenant-db | 7.1.0 |
| file://../internal-charts/web-server | web-server | 7.1.0 |
| file://../magda-common | magda-common | 7.1.0 |
| oci://ghcr.io/magda-io/charts | magda-embedding-api | 1.2.0 |
| oci://ghcr.io/magda-io/charts | preview-map(magda-preview-map) | 2.1.1 |
| oci://ghcr.io/magda-io/charts | region-tiles(magda-region-tiles) | 1.0.0 |

## Values

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| autoCreateAuthSecrets | bool | `true` | Whether or not auto create a k8s secrets named `auth-secrets` that contains: <ul> <li> JWT secret, under key: `jwt-secret`. Used internally by Magda gateway to issue JWT token.</li> <li> Session secret, under key: `session-secret`. Used by Magda gateway for managing session data.</li> </ul> The auto generated secrets will be 32 chars (256bits) long. |
| extraObjects | list | `[]` | Array of extra K8s manifests to deploy Each item in the array can be a valid K8s manifest in yaml or string type. When manifest is in string type, it will be parsed as a template with the root object as the context. Therefore, any values can be referenced in the template string e.g. `{{ .Values.xxxxx }}`. Example: extraObjects: - apiVersion: policy/v1 # This is a manifest item written in YAML   kind: PodDisruptionBudget   metadata:     name: my-pdb   spec:     maxUnavailable: 1     selector:       matchLabels:         app: my-app - |   # This is a manifest item written in template string. `|` is used to preserve the new lines.    apiVersion: v1   kind: PodDisruptionBudget   metadata:     name: my-pdb     labels:        {{- include "magda.common.labels.standard" (dict "root" .) | nindent 4 }}   spec:     maxUnavailable: 1     selector:       matchLabels:         {{- include "magda.common.labels.matchLabels" (dict "root" .) | nindent 6 }} |
| gateway.helmet.contentSecurityPolicy.directives.connectSrc[0] | string | `"'self'"` |  |
| gateway.helmet.contentSecurityPolicy.directives.imgSrc[0] | string | `"'self'"` |  |
| gateway.helmet.contentSecurityPolicy.directives.imgSrc[1] | string | `"data:"` |  |
| gateway.helmet.contentSecurityPolicy.directives.imgSrc[2] | string | `"https://tile.openstreetmap.org"` |  |
| gateway.helmetPerPath."/assets/alasql.html" | object | `{"contentSecurityPolicy":{"directives":{"scriptSrc":["'self'","'unsafe-eval'"]}}}` | allow alasql to compile SQL query at frontend in its separate window/iframe |
| gateway.helmetPerPath./preview-map/*.contentSecurityPolicy.directives.connectSrc[0] | string | `"'self'"` |  |
| gateway.helmetPerPath./preview-map/*.contentSecurityPolicy.directives.connectSrc[1] | string | `"*.cesium.com"` |  |
| gateway.helmetPerPath./preview-map/*.contentSecurityPolicy.directives.connectSrc[2] | string | `"https://tile.openstreetmap.org"` |  |
| gateway.helmetPerPath./preview-map/*.contentSecurityPolicy.directives.connectSrc[3] | string | `"https://*.tile.openstreetmap.org"` |  |
| gateway.helmetPerPath./preview-map/*.contentSecurityPolicy.directives.connectSrc[4] | string | `"blob:"` |  |
| gateway.helmetPerPath./preview-map/*.contentSecurityPolicy.directives.connectSrc[5] | string | `"https://tiles.terria.io"` |  |
| gateway.helmetPerPath./preview-map/*.contentSecurityPolicy.directives.connectSrc[6] | string | `"https://vector-tiles.terria.io"` |  |
| gateway.helmetPerPath./preview-map/*.contentSecurityPolicy.directives.connectSrc[7] | string | `"https://storage.googleapis.com/terria-datasets-public/"` |  |
| gateway.helmetPerPath./preview-map/*.contentSecurityPolicy.directives.imgSrc[0] | string | `"*"` |  |
| gateway.helmetPerPath./preview-map/*.contentSecurityPolicy.directives.imgSrc[1] | string | `"data:"` |  |
| gateway.helmetPerPath./preview-map/*.contentSecurityPolicy.directives.scriptSrc[0] | string | `"'self'"` |  |
| gateway.helmetPerPath./preview-map/*.contentSecurityPolicy.directives.scriptSrc[1] | string | `"'unsafe-eval'"` |  |
| gateway.helmetPerPath./preview-map/*.contentSecurityPolicy.directives.scriptSrc[2] | string | `"'unsafe-inline'"` |  |
| gateway.helmetPerPath./preview-map/*.contentSecurityPolicy.directives.scriptSrc[3] | string | `"blob:"` |  |
| gateway.helmetPerPath./preview-map/*.contentSecurityPolicy.directives.styleSrc[0] | string | `"'self'"` |  |
| gateway.helmetPerPath./preview-map/*.contentSecurityPolicy.directives.styleSrc[1] | string | `"blob:"` |  |
| gateway.helmetPerPath./preview-map/*.contentSecurityPolicy.directives.styleSrc[2] | string | `"'unsafe-inline'"` |  |
| gateway.helmetPerPath./preview-map/*.contentSecurityPolicy.directives.styleSrc[3] | string | `"fonts.googleapis.com"` |  |
| gateway.helmetPerPath./preview-map/*.contentSecurityPolicy.directives.workerSrc[0] | string | `"'self'"` |  |
| gateway.helmetPerPath./preview-map/*.contentSecurityPolicy.directives.workerSrc[1] | string | `"blob:"` |  |
| global.agentWorkspace.enabled | bool | `false` | Enable the opt-in integrated Agent Workspace MVP. The target cluster must have Kubernetes Agent Sandbox v1.0.4 or newer installed. |
| global.agentWorkspace.maxUploadBytes | int | `1073741824` | Largest file, in bytes, a user can attach in the Agent Workspace (default 1 GiB). The Manager streams uploads, so this doesn't add to its memory; each file is stored on the user's Workspace PVC. The bundled ingress raises the body-size limit of the upload route to match. |
| global.agentWorkspace.sandboxNamespace | string | `""` | Namespace containing per-user SandboxClaim, Sandbox and PVC resources. Empty derives a collision-resistant name from the Helm release namespace. |
| global.authPluginAllowedExternalRedirectDomains | list | `[]` | By default, at end of authentication process, an auth plugin will never redirect the user to an external domain,  even if `authPluginRedirectUrl` is configured to an URL with an external domain. Unless an external domain is added to the whitelist i.e. this `authPluginAllowedExternalRedirectDomains` config,  any auth plugins will always ignore the domain part of the url (if supplied) and only redirect the user to the URL path under the current domain. Please note: you add a url host string to this list. e.g. "abc.com:8080" |
| global.authPluginRedirectUrl | string | `"/sign-in-redirect"` | the redirection url after the whole authentication process is completed. Authentication Plugins will use this value as default setting. The following query parameters might be present to supply the authentication result: <ul> <li>result: (string) Compulsory. Possible value: "success" or "failure". </li> <li>errorMessage: (string) Optional. Text message to provide more information on the error to the user. </li> </ul> The default built-in landing "/sign-in-redirect" route supports an additional `redirectTo` query parameter. If this parameter not presents, the user will be redirected further to the frontend route `/account` which is the account page . Otherwise, user will redirected to the url path specified by `redirectTo` query parameter. Please note: `redirectTo` only accept an URL path (e.g. `/a/b/c`). External domain urls are not supported.  You can config `authPluginRedirectUrl` to an full URL string rather than a URL path (which imply current domain). However, unless an external domain is added to `authPluginAllowedExternalRedirectDomains`, an auth plugin should never redirect the user to the external domain. |
| global.awsRdsEndpoint | string | `nil` | AWS RDS DB instance access endpoint. e.g. xxxx.xxxx.ap-southeast-2.rds.amazonaws.com. Compulsory if `useAwsRdsDb` = true |
| global.defaultAdminUserId | string | `"00000000-0000-4000-8000-000000000000"` |  |
| global.defaultDatasetBucket | string | `"magda-datasets"` | The name of the bucket to store datasets in by default |
| global.enableLivenessProbes | bool | `false` | Whether or not enabled livenessProbes on all services |
| global.enableMultiTenants | bool | `false` |  |
| global.enablePriorityClass | bool | `false` | whether enable magda priority class.  When `true`, Magda will create priorityClassName from "magda-10" to "magda-0" where "magda-10" indicates the highest priority.  At this moment, "magda-10" is only allocated to gateway. Please note: When you use in-k8s postgreSQL, you need to manually set the priority class for db instance to `magda-9`  as it currently has no priority class set by default.  Other components will be auto-assigned appropriate priority class when `enablePriorityClass` is on. |
| global.exposeNodePorts | bool | `false` |  |
| global.externalUrl | string | `"http://localhost:6100"` |  |
| global.gapiIds | list | `[]` |  |
| global.gracefulShutdown.enabled | bool | `true` | Whether the HTTP service Deployments (gateway, authorization-api incl. its opa sidecar, registry-api, search-api, storage-api, content-api, llm-services, agent-manager etc.) get a `preStop` delay and an explicit `terminationGracePeriodSeconds`. The delay keeps a terminating Pod serving until Kubernetes has removed it from the Service endpoints, so requests don't fail during a scale-down or rollout. Set to `false` to render neither and keep the Kubernetes defaults. A chart can override any of these keys with its own `gracefulShutdown` value (e.g. `authorization-api.gracefulShutdown.preStopSleepSeconds`). |
| global.gracefulShutdown.preStopSleepSeconds | int | `10` | How long (in seconds) the `preStop` hook sleeps before the container receives `SIGTERM`. |
| global.gracefulShutdown.terminationGracePeriodSeconds | int | `30` | The Pod's `terminationGracePeriodSeconds`. It includes the `preStop` delay, so it must be greater than `preStopSleepSeconds` and leave time for the service to close its connections (5 seconds by default). |
| global.image.pullPolicy | string | `"IfNotPresent"` |  |
| global.image.repository | string | `"ghcr.io/magda-io"` |  |
| global.llmServices.additionalModels | list | `[]` | More models LLM Services serves, each an entry with the same fields as `defaultModel`. The served models (the allowlist, and bundled LiteLLM's routes) are `defaultModel` followed by these; aliases must be unique. With bundled LiteLLM, each needs a `providerModel`, and every route uses the one provider Secret (`llm-services.litellm.providerSecret`). |
| global.llmServices.defaultModel.alias | string | `"magda-agent-default"` | Public model alias: the LLM Services allowlist entry, the bundled LiteLLM `model_name` and, when the Workspace uses it, its DSH model id. |
| global.llmServices.defaultModel.auxiliaryReasoningEffort | string | `null` (the Workspace's main-turn effort) | The model's reasoning effort for the Workspace's session titles and context compaction: a level declared in `reasoningEfforts`. Empty: `reasoningEffort`. Unset (`null`): the Workspace's main-turn effort. Must be empty or unset when the Workspace's main-turn effort is the provider's default. A lower level makes titles cheaper and faster. |
| global.llmServices.defaultModel.contextWindow | int | `1050000` | Model context-window capability. |
| global.llmServices.defaultModel.displayName | string | `"Magda Agent Default"` | Name shown for the model in the Workspace. Empty: the alias. |
| global.llmServices.defaultModel.imageInput | bool | `false` | Whether the model accepts image input. When true, the Workspace agent can look at images, including its own renders of the Office files it creates, to check their layout. Set it to true only for a vision-capable model, such as the default `openai/gpt-6.1-sol`: a text-only model given an image rejects the request, and the turn fails. Off by default, so changing `providerModel` to a text-only model needs no other change. |
| global.llmServices.defaultModel.maxTokens | int | `128000` | Model maximum output tokens, including reasoning tokens. |
| global.llmServices.defaultModel.providerModel | string | `"openai/gpt-6.1-sol"` | Bundled LiteLLM only: the provider model routed behind the alias. |
| global.llmServices.defaultModel.providerParams | map | `null` (none) | Bundled LiteLLM only: extra LiteLLM route parameters (`litellm_params`) for this model, e.g. `{aws_region_name: ap-southeast-2}` for an AWS Bedrock route, whose region LiteLLM otherwise takes from an ARN model id, the environment or `us-west-2`. They go to LiteLLM only, not to LLM Services or the Workspace. `model`, `api_key` and `reasoning_effort` are set by the chart, and credentials (any key with a `key`, `secret`, `token`, `password` or `credential(s)` part) are refused: they come only from `llm-services.litellm.providerSecret`. |
| global.llmServices.defaultModel.qwenLocal | map | `null` (off) | For a Qwen model served locally (oMLX, llama.cpp, NInfer or TabbyAPI): the Workspace uses MAGDA's fork of the dsh-qwen38-local-qol plugin, with server-enforced thinking budgets, thinking off for titles and compaction, and the plugin's context compaction. `{}` takes the plugin's defaults: `{dialect: omlx, thinkingBudgets: {low: 2048, medium: 4096, xhigh: 8192}, compactThresholdPct: 80, summaryMaxTokens: 24576, summarize: {images: strip, keepTurns: 5, toolChars: 2000, capRatio: 0.75}}`. `reasoningEfforts` may then declare only `off`, `low`, `medium` and `xhigh`; the plugin offers exactly the declared levels, and `reasoningEffort` must be set to one of them. `maxTokens` plus a quarter of it must fit in the window above `compactThresholdPct`. Give a local model's route `providerParams.keepalive_seconds` so long prompt reads don't time out. See the Agent Workspace deployment guide. |
| global.llmServices.defaultModel.reasoningEffort | string | `"medium"` | The model's default reasoning effort, also used for the Workspace agent's turns: a level declared in `reasoningEfforts`. Empty: the provider's default. |
| global.llmServices.defaultModel.reasoningEfforts | map or false | `null` (`{low: low, medium: medium, high: high, xhigh: xhigh, max: max}`) | Capability: the reasoning levels the model accepts, as a map from a level (`off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`) to the value sent to the API (`reasoning.effort`), or `false` for a model that doesn't reason. Unset (`null`): the default model's levels, `low` to `max`, each sent as its own name. A map you set replaces the default whole, so list every level the model accepts. `off` needs an explicit value, such as `none`, and only works if the provider accepts it: the default model can't turn reasoning off. |
| global.llmServices.enabled | bool | `false` | Enable the authenticated Magda LLM facade independently of Agent Workspace. |
| global.logLevel | string | `"INFO"` |  |
| global.namespace | string | `"default"` |  |
| global.postgresql.allowDefaultExternalDbPostgresUser | bool | `false` | When using external DB services (`useCloudSql` or `useAwsRdsDb`), chart rendering fails by default if `auth.username` is left as `postgres` to prevent accidental use of the wrong privileged account. Set this to `true` only when your external privileged account is intentionally named `postgres`. |
| global.postgresql.auth.existingSecret | string | `"db-main-account-secret"` | the secret that contains privileged PostgreSQL account password. The password will be loaded from key "postgresql-password" of the secret data. Previously (before v1.0.0), we used to load the password from "cloudsql-db-credentials" secret `password` field when use cloud provider DB services. Since v1.0.0, our helm chart can auto-create the secret and copy the content of "cloudsql-db-credentials" secret when: <ul>   <li> "autoCreateSecret" is set to true</li>   <li> "cloudsql-db-credentials" exists </li> </ul> for backward compatibility purposes. <br/><br/> Please note: when supplying the secret manually, it's recommend to set `"helm.sh/resource-policy": keep` annotation on the secret to avoid the secret being removed by Helm.<br/><br/> e.g. you can set the annotation of the secret with the following command: `kubectl annotate --namespace [install namespace] secret db-main-account-secret 'helm.sh/resource-policy'=keep` <br/><br/> When you supply this secret yourself AND use a non-default `username` with the in-cluster PostgreSQL, it must contain <b>two</b> keys, not one: <ul>   <li>`postgresql-password` - the privileged user's password</li>   <li>`postgresql-postgres-password` - the built-in `postgres` superuser's password</li> </ul> The packaged PostgreSQL subchart references the second key without marking it optional, so if it is missing every database pod stops at `CreateContainerConfigError` and never starts. Magda generates both keys for you when `autoCreateSecret` is `true` and the secret is either absent or owned by the release; a pre-existing secret you manage is never modified. External databases (`useAwsRdsDb` / `useCloudSql`) do not use the second key. The two data keys are unchanged from v6 (`postgresql-password` and, for a non-default username, `postgresql-postgres-password`) — only the values path that names the secret moved under `auth`. |
| global.postgresql.auth.username | string | `"postgres"` | PostgreSQL username For in-k8s PostgreSQL, a user account will be auto-created with superuser privileges when username is `postgres`. It's recommended use superuser `postgres` for in-k8s PostgreSQL deployments. For cloud provider DB services (e.g. CloudSQL or AWS RDS), set this value to your external privileged DB account username. This user will only be used for DB schema migrators to cerate DB schema and restricted DB accounts that are used by Magda internal services to access DB. If you have to use a user account rather than `postgres`, the user account needs to have sufficient permissions to run all DB migration scripts ([e.g. here](https://github.com/magda-io/magda/tree/master/magda-migrator-registry-db/sql)). Note: Until the ticket #3126 is fixed, using a DB username rather than `postgres` will trigger an error when content DB migrate runs. <br/><br/> For the in-cluster PostgreSQL this value <b>cannot be changed after the first boot</b>. The `CREATEDB`/`CREATEROLE` grant that makes a non-default privileged user workable is applied by an initdb script, and initdb scripts run only once, against an empty data directory. Pointing an existing deployment at a new username therefore leaves that account without the privileges the DB migrators need, and the migrators will fail with `permission denied to create role`. Choose the username at install time, or grant the privileges by hand (`ALTER ROLE <name> CREATEDB CREATEROLE;`) after changing it. |
| global.postgresql.autoCreateSecret | bool | `true` | When `true`, the secret named by `auth.existingSecret` is auto-created whenever it is absent (or is owned by the current Helm release); a pre-existing secret you manage is left unchanged. Creation applies to <b>both</b> the in-cluster and external-DB (`useAwsRdsDb` / `useCloudSql`) cases — it is <b>not</b> gated on the database type. Only the password <i>value</i> differs: for an external DB it is copied from the legacy "cloudsql-db-credentials" secret's `password` field when that secret exists (backward compatibility); in every other case a random password is generated.<br/><br/> <b>Important for external databases:</b> if you do not pre-create this secret with your real master-account password, Helm auto-creates it with a <i>random</i> password that will not match your managed DB account — services and migrator Jobs then fail with a password-authentication error rather than an obvious missing-secret error. Pre-create it (see `existingSecret` above) when pointing Magda at an external database. |
| global.postgresql.client.sslRootCertSecret | object | `{"key":"ca.crt","name":""}` | Kubernetes Secret supplying the CA certificate used to verify the PostgreSQL server certificate. REQUIRED whenever `sslmode` is `verify-ca` or `verify-full` — the chart fails to render without it, even if your server's CA is a publicly-trusted root, because Magda's DB migrator images ship libpq < 16 and cannot use a system trust store. Mounted read-only at /etc/magda/postgresql-ca/root.crt. |
| global.postgresql.client.sslRootCertSecret.key | string | `"ca.crt"` | Key within the Secret whose value is the PEM CA bundle. |
| global.postgresql.client.sslRootCertSecret.name | string | `""` | Name of the Secret holding the CA bundle. Empty disables CA mounting. |
| global.postgresql.client.sslmode | string | `""` | The `sslmode` used by all Magda services, DB migrators and the backup job when connecting to PostgreSQL. Injected as the standard libpq `PGSSLMODE` environment variable, and as an `sslmode=` JDBC URL parameter for the JVM-based components. Exception: the external authentication plugins (magda-auth-*) do not yet read this value and connect to the session DB in plaintext regardless (a pre-existing, separately tracked gap) -- this value is not a blanket guarantee across every workload that talks to PostgreSQL. Supported values are `require` (encrypt, without verifying the server certificate), `disable` (plaintext), `verify-ca` and `verify-full` (verify the server certificate). `prefer` and `allow` are rejected: node-postgres cannot negotiate them consistently, so accepting them would give the Node services different semantics from every other component. `verify-ca` / `verify-full` REQUIRE `sslRootCertSecret.name` below — rendering fails without it, even for a publicly-trusted CA, because Magda's DB migrator images ship libpq < 16 and have no system trust-store fallback. Leave empty to auto-resolve: `disable` when `useCloudSql` is enabled (the cloud_sql_proxy listener is plaintext by design and performs TLS to Cloud SQL itself), `require` otherwise. Setting this to `disable` is the single-flag rollback to the previous (unenforced, plaintext) client behaviour. The in-cluster PostgreSQL server always serves TLS by default; its listener is controlled per DB chart by `<db-chart>.magda-postgres.postgresql.tls.enabled` (there is no `global` equivalent — see the `magda-postgres` chart README). Turning that listener off while this value still resolves to `require` is rejected at render time rather than failing at runtime. |
| global.regionTiles.enabled | bool | `true` | Deploy the [region boundary tile service](https://github.com/magda-io/magda-region-tiles) (`region-tiles`) for the search region filter's map, and serve its tiles on the deployment's origin at `/api/v0/region-tiles/` through the gateway. The search API's region mapping then points at it. When set to `false`, supply `search-api.appConfig.regionTileUrlTemplate` (e.g. your own tile server) or a complete `search-api.appConfig.regionMapping`, unless the web client or search API isn't deployed. Partial installations (`tags.all: false`) that don't want the service must set this to `false`, as this condition takes precedence over tags. |
| global.rollingUpdate.maxUnavailable | int | `0` |  |
| global.searchEngine.hybridSearch.enabled | bool | `true` | whether to enable hybrid search. When `true`, Magda will combine the both LLM powered semantic (vector) & lexical (keyword) search to improve search relevance. [magda-embedding-api](https://github.com/magda-io/magda-embedding-api) will be enabled and used for embedding generation at both indexing & search stage for the semantic search. Please note: to turn on/off the hybrid search feature of a non-upgrade deployment, you need to: - manually delete the existing index,  - deploy and reindex the data by requesting full index action via indexer `reindex` API. When upgrade from older version, no manual actions are required (as a new index will be auto-created based on the index version number). |
| global.searchEngine.semanticIndexer.indexName | string | `"semantic-index"` |  |
| global.searchEngine.semanticIndexer.indexVersion | int | `1` | System wide agreed version. |
| global.searchEngine.semanticIndexer.knnVectorFieldConfig.compressionLevel | string | `"32x"` | The compression_level mapping parameter selects a quantization encoder that reduces vector memory consumption by the given factor. |
| global.searchEngine.semanticIndexer.knnVectorFieldConfig.dimension | int | `768` | Dimension of the embedding vectors. |
| global.searchEngine.semanticIndexer.knnVectorFieldConfig.efConstruction | int | `100` | Similar to efSearch but used during index construction. Higher values improve search quality but increase index build time. |
| global.searchEngine.semanticIndexer.knnVectorFieldConfig.efSearch | int | `100` | The size of the candidate queue during search. Larger values may improve search quality but increase search latency. |
| global.searchEngine.semanticIndexer.knnVectorFieldConfig.encoder | string | `nil` | FAISS Encoder configuration (If compressionLevel is set, encoder will be ignored). |
| global.searchEngine.semanticIndexer.knnVectorFieldConfig.m | int | `16` | The maximum number of graph edges per vector. Higher values increase memory usage but may improve search quality. |
| global.searchEngine.semanticIndexer.knnVectorFieldConfig.mode | string | `"on_disk"` | Vector workload mode: `on_disk` or `in_memory`. |
| global.searchEngine.semanticIndexer.knnVectorFieldConfig.spaceType | string | `"l2"` |  |
| global.searchEngine.semanticIndexer.numberOfReplicas | int | `0` |  |
| global.searchEngine.semanticIndexer.numberOfShards | int | `1` |  |
| global.useAwsRdsDb | bool | `false` | whether to use AWS RDS DB config.  When this option is on, all other database type e.g. `useCombinedDb` & `useCloudSql` must be turned off. When this option is on and you want to set `autoCreateSecret` = true in order to auto create DB client password secret, you need to make sure magda.combined-db chart is selected (i.e. tags.combined-db = true). Otherwise, there will be no DB client password secret to be created (although `autoCreateSecret` = true ) |
| global.useCloudSql | bool | `false` | whether to use Google Cloud SQL database.  When this option is on, all other database type e.g. `useCombinedDb` & `useAwsRdsDb` must be turned off. When this option is on and you want to set `autoCreateSecret` = true in order to auto create DB client password secret, you need to make sure magda.combined-db chart is selected (i.e. tags.combined-db = true). Otherwise, there will be no DB client password secret to be created (although `autoCreateSecret` = true ) |
| global.useCombinedDb | bool | `true` |  |
| global.useInK8sDbInstance | object | `{"authorization-db":false,"content-db":false,"llm-services-db":false,"registry-db":false,"session-db":false,"tenant-db":false}` | When `useCombinedDb` = false, setting any key to true will create an in-k8s DB instance for the particular database. Please note: you must set `useCombinedDb` = false before set any of the field to `true`. Otherwise, all db requests will still be forwarded to the combined DB instance other than each individual database instance. |
| preview-map.serverConfig.securityHeaders.contentSecurityPolicy | bool | `false` | Turn off terriajs-server's own Content-Security-Policy header. Behind the Magda gateway, the policy for `/preview-map/*` is set by `gateway.helmetPerPath."/preview-map/*"`; terriajs-server would add a second, report-only policy whose `/csp-report` reports never reach preview-map through the gateway. terriajs-server's other security headers are unchanged. |
| tags | object | see default value of each individual tag below. | Control on/ off of each modules.  To turn on/off openfaas, please set value to `global.openfaas.enabled` |
| tags.admin-api | bool | `false` | turn on / off [admin-api](../internal-charts/admin-api/README.md) Part of default modules. Only need to set to `true` to manually turn on when `tags.all` is false. |
| tags.all | bool | `true` | Set to `true` to turn on all default modules.  When `tags.all` is `false`, a default module will only be turned off when the corresponding module tag is `false` as well.  Please note: since v1.0.0, correspondence-api is not part of default modules anymore.  |
| tags.apidocs-server | bool | `false` | turn on / off [apidocs-server](../internal-charts/apidocs-server/README.md) Part of default modules. Only need to set to `true` to manually turn on when `tags.all` is false. |
| tags.authorization-api | bool | `false` | turn on / off [authorization-api](../internal-charts/authorization-api/README.md) Part of default modules. Only need to set to `true` to manually turn on when `tags.all` is false. |
| tags.authorization-db | bool | `false` | turn on / off [authorization-db](../internal-charts/authorization-db/README.md) Part of default modules. Only need to set to `true` to manually turn on when `tags.all` is false. |
| tags.cloud-sql-proxy | bool | `false` | turn on / off [cloud-sql-proxy](../internal-charts/cloud-sql-proxy/README.md) |
| tags.combined-db | bool | `false` | turn on / off [combined-db](../internal-charts/combined-db/README.md) Part of default modules. Only need to set to `true` to manually turn on when `tags.all` is false. Please not: unless you attempt to run logical DBs over seperate physical DBs (via `global.useInK8sDbInstance.xxx`),  you should always enable this module (even when you use cloud based DB service e.g. AWS RDS or Google Cloud SQL). |
| tags.content-api | bool | `false` | turn on / off [content-api](../internal-charts/content-api/README.md) Part of default modules. Only need to set to `true` to manually turn on when `tags.all` is false. |
| tags.content-db | bool | `false` | turn on / off [content-db](../internal-charts/content-db/README.md) |
| tags.correspondence-api | bool | `false` | turn on / off [content-db](../internal-charts/correspondence-api/README.md) |
| tags.elasticsearch | bool | `false` | turn on / off [elasticsearch](../internal-charts/elasticsearch/README.md) Please note: this module is no longer used since v4.0.0. `opensearch` chart is used instead. However, this module will still be kept for offering upgrade path for existing users v3 users. User can opt to turn on this `elasticsearch` to keep existing search engine running while building index on new opensearch engine. |
| tags.gateway | bool | `false` | turn on / off [gateway](../internal-charts/gateway/README.md) Part of default modules. Only need to set to `true` to manually turn on when `tags.all` is false. |
| tags.indexer | bool | `false` | turn on / off [indexer](../internal-charts/indexer/README.md) Part of default modules. Only need to set to `true` to manually turn on when `tags.all` is false. |
| tags.ingress | bool | `false` | turn on / off [ingress](../internal-charts/ingress/README.md) |
| tags.opensearch | bool | `false` | turn on / off [opensearch](../internal-charts/opensearch/README.md) Part of default modules. Only need to set to `true` to manually turn on when `tags.all` is false. |
| tags.opensearch-dashboards | bool | `false` | turn on / off [opensearch-dashboards](../internal-charts/opensearch-dashboards/README.md) Part of default modules. Only need to set to `true` to manually turn on when `tags.all` is false. |
| tags.preview-map | bool | `false` | turn on / off [preview-map](https://github.com/magda-io/magda-preview-map) Part of default modules. Only need to set to `true` to manually turn on when `tags.all` is false. |
| tags.priorities | bool | `true` | whether or not deploy Magda defined PriorityClass. Useful to schedule different payload on different nodes. |
| tags.rds-dev-proxy | bool | `false` | turn on / off [rds-dev-proxy](../internal-charts/rds-dev-proxy/README.md) It's only for accessing AWS RDS db for admin / testing purposes within the k8s cluster. |
| tags.region-tiles | bool | `false` | turn on / off [region-tiles](https://github.com/magda-io/magda-region-tiles). Note: `global.regionTiles.enabled` takes precedence over this tag. |
| tags.registry-api | bool | `false` | turn on / off [registry-api](../internal-charts/registry-api/README.md) Part of default modules. Only need to set to `true` to manually turn on when `tags.all` is false. |
| tags.registry-db | bool | `false` | turn on / off [registry-db](../internal-charts/registry-db/README.md) Part of default modules. Only need to set to `true` to manually turn on when `tags.all` is false. |
| tags.search-api | bool | `false` | turn on / off [search-api](../internal-charts/search-api/README.md) Part of default modules. Only need to set to `true` to manually turn on when `tags.all` is false. |
| tags.search-api-node | bool | `false` | turn on / off [search-api-node](../internal-charts/search-api-node/README.md) It's an experimental nodejs implementation of search-api. Should only be turned on for testing purposes. |
| tags.session-db | bool | `false` | turn on / off [session-db](../internal-charts/session-db/README.md) Part of default modules. Only need to set to `true` to manually turn on when `tags.all` is false. |
| tags.storage-api | bool | `false` | turn on / off [storage-api](../internal-charts/storage-api/README.md) Part of default modules. Only need to set to `true` to manually turn on when `tags.all` is false. |
| tags.tenant-api | bool | `false` | turn on / off [tenant-api](../internal-charts/tenant-api/README.md) Part of default modules. Only need to set to `true` to manually turn on when `tags.all` is false. |
| tags.tenant-db | bool | `false` | turn on / off [tenant-db](../internal-charts/tenant-db/README.md) Part of default modules. Only need to set to `true` to manually turn on when `tags.all` is false. |
| tags.web-server | bool | `false` | turn on / off [web-server](../internal-charts/web-server/README.md) Part of default modules. Only need to set to `true` to manually turn on when `tags.all` is false. |

