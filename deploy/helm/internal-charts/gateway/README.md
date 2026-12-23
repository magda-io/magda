# gateway

![Version: 7.1.0](https://img.shields.io/badge/Version-7.1.0-informational?style=flat-square)

The Gateway Component of Magda that routes incoming requets to other magda components.

## Requirements

Kubernetes: `>= 1.14.0-0`

## Values

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| additionalRoutes | object | {} | a list of additional routes that should be avaialble under `/api/v0/` path. Different from `routes` config field, routes supplied via this field will merge with `defaultRoutes` (default system API routes). Therefore, users doesn't have to specify all default system API routes in this field in order to keep all system API routes working. When users supply value via this config field, any value supplied via `routes` field will be ignored. |
| agentManagerControlSecret.key | string | `"token"` |  |
| agentManagerControlSecret.name | string | `"magda-agent-control"` |  |
| agentManagerUrl | string | `nil` | Optional internal Agent Manager URL. When set, logout destroys the user's current Agent Workspace before the Magda session is removed. |
| authPlugins | list | `[]` | a list of authentication plugin config item.  Each authentication plugin config item can contain the following fields: <ul> <li>`key`: (string) the unique key of the auth plugin. Allowed characters: [a-zA-Z0-9\-] </li> <li>`baseUrl`: (string) the `baseUrl` where gateway proxy request to. </li> </ul> More info on authentication plugin see [Authentication Plugin Specification](https://github.com/magda-io/magda/blob/master/docs/docs/authentication-plugin-spec.md) |
| autoscaler.enabled | bool | `false` |  |
| autoscaler.maxReplicas | int | `3` |  |
| autoscaler.minReplicas | int | `1` |  |
| autoscaler.targetCPUUtilizationPercentage | int | `80` |  |
| ckanRedirectionDomain | string | `nil` | CKAN redirection target CKAN instance domain (e.g. `data.gov.au`). See `enableCkanRedirection` for more details. |
| ckanRedirectionPath | string | `nil` | CKAN redirection target CKAN instance path (e.g. `/data`). See `enableCkanRedirection` for more details. |
| cookie | object | default value see `Description` | Session cookie settings. <br/> More info: https://github.com/expressjs/session#cookie <br/> Supported options are:<br/> <ul> <li>`expires`: A fix cookie expire date. The expires option should not be set directly; instead only use the maxAge option.</li> <li>`httpOnly`: Default: true.</li> <li>`maxAge`: Default: 7 * 60 * 60 * 1000 (7 hours)</li> <li>`path`: Default: '/'.</li> <li>`sameSite`: Default: lax </li> <li>`secure`: Default: true </li> </ul> |
| cors.exposedHeaders[0] | string | `"Content-Range"` |  |
| cors.exposedHeaders[1] | string | `"X-Content-Range"` |  |
| cors.exposedHeaders[2] | string | `"Accept-Ranges"` |  |
| cors.exposedHeaders[3] | string | `"Content-Length"` |  |
| cors.exposedHeaders[4] | string | `"x-magda-event-id"` |  |
| csp | object | `{}` | Since Magda v5, the content security policy config section here is deprecated. You should set `content security policy` config via the `contentSecurityPolicy` key of the `helmet` config section. This config section is still supported for backwards compatibility reasons and will be removed in future. The config supplied here will override the config supplied via `helmet.contentSecurityPolicy.directives`. |
| defaultCacheControl | string | `"private, max-age=60"` | If a successful `GET` response that goes through the gateway doesn't set Cache-Control, it'll be set to this value; an error response gets `private, no-store` instead. Set to null to disable. The default lets the user's browser reuse a response for 60 seconds; the web client sends `Cache-Control: no-cache` when it needs a fresh one. Keep it `private`: most API responses depend on the signed-in user, and `public` only adds that shared caches (a CDN or caching proxy) may store a response and serve it to other users. |
| defaultImage.pullPolicy | string | `"IfNotPresent"` |  |
| defaultImage.pullSecrets | bool | `false` |  |
| defaultImage.repository | string | `"ghcr.io/magda-io"` |  |
| defaultRoutes | object | Default value see [defaultRoutes Default Value](#default-value-for-defaultroutes-field) section below | Default routes list here are available under `/api/v0/` path. See [Proxy Target Definition](#proxy-target-definition) section below for route format. |
| defaultWebRouteConfig.auth | bool | `false` | whether this target requires session. Otherwise, session / password related midddleware won't run |
| defaultWebRouteConfig.methods | list | `["GET"]` | array of string. "all" means all methods will be proxied  |
| defaultWebRouteConfig.redirectTrailingSlash | bool | `false` | make /xxx auto redirect to /xxxx/ |
| defaultWebRouteConfig.to | string | `""` | the default web router proxy target. Optional. If set, the default web route set via `web` option will be ignored. |
| disableGzip | bool | `false` | By default, response will be auto-gizpped depends on MIME type. Set this to true to disable it. |
| earlyRejectionLingerSeconds | int | `5` | After an error response (4xx/5xx) sent before the request body has arrived, e.g. a rejected upload, how long (in seconds) the gateway keeps reading and discarding the body before it closes the connection. Closing straight away could stop the client (nginx, for a browser) receiving the response. If the response itself stalls, the connection is closed at most twice this long after the rejection started. |
| earlyRejectionMaxDiscardBytes | int | `16777216` | After an error response sent before the request body has arrived, the most bytes of the body the gateway reads and discards before it closes the connection. |
| enableAuthEndpoint | bool | `true` | whether or not enable auth endpoint. You can turn it off if you don't need to log into any account. |
| enableCkanRedirection | bool | `false` | wether or not enable CKAN redirection. when it's on, any incoming ckan alike URL will be redirected to the CKAN instance URL  that is specified by config option `ckanRedirectionDomain` and `ckanRedirectionPath`. |
| enableHttpsRedirection | bool | `false` | whether or not redirect incoming request using HTTP protocol to HTTPs |
| enableWebAccessControl | bool | `false` | wether or not enable http basic auth access control. `username` & `password` will be retrieved from k8s secrets `web-access-secret`, `username` & `password` fields. |
| helmet | object | `{"contentSecurityPolicy":{"directives":{"defaultSrc":null,"fontSrc":null,"imgSrc":null,"scriptSrc":["'self'"],"scriptSrcAttr":null,"styleSrc":null,"workerSrc":["'self'","blob:"]}},"originAgentCluster":false,"referrerPolicy":{"policy":"strict-origin-when-cross-origin"},"strictTransportSecurity":false,"xContentTypeOptions":false,"xDnsPrefetchControl":false,"xDownloadOptions":false,"xFrameOptions":false,"xPermittedCrossDomainPolicies":false}` | Helmet config options. See https://www.npmjs.com/package/helmet Since Magda v5, you should supply content security policy config via `contentSecurityPolicy` key here. A separate `csp` config section for content security policy is deprecated and will be removed in future. You should review the default config values here and [helmet default settings](https://github.com/helmetjs/helmet?tab=readme-ov-file#reference) to determine whether you need to change the settings here. |
| helmetPerPath | object | `{}` | Allow optionally to set different helmet config per request path. e.g. you can specify different config for path `/routeA/abc` with: helmetPerPath:   "/routeA/abc":      referrerPolicy:       policy: strict-origin-when-cross-origin |
| image.name | string | `"magda-gateway"` |  |
| proxyTimeout | int | nil (no timeout) | How long (in seconds) a proxied request may go without data before the gateway ends it. It applies to the request to the upstream service and to the client's connection, so it also ends a long streaming response (e.g. SSE, or an Agent Workspace model stream) during a pause longer than this. If not set, there is no timeout. |
| regionTiles.sources | list | `["STE_2021","SA1_2021","SA2_2021","SA3_2021","SA4_2021","LGA_2023","ELB_2021","POA_2021"]` | Source IDs of the region tile service. The gateway adds a read-only (`GET`/`HEAD`), unauthenticated route `region-tiles/<source ID>` for each of them (unless `routes` / `additionalRoutes` already has that route, or a broad `region-tiles` route, which then replaces them all). Add the IDs of custom tile archives here. |
| regionTiles.target | string | `"http://region-tiles:3000"` | The region tile service the gateway routes `/api/v0/region-tiles/<source ID>/` to, when `global.regionTiles.enabled` is `true`. |
| registryQueryCacheMaxKeys | number | `nil` | Specifies a maximum amount of keys that can be stored in the registryQueryCache. By default, it will be set to 500 seconds if leave blank. |
| registryQueryCacheStdTTL | number | `nil` | The standard ttl as number in seconds for every generated cache element in the registryQueryCache. To disable the cache, set this value to `0`. By default, it will be set to 600 seconds if leave blank. |
| requestTimeout | int | `300` | How long (in seconds) a client has to send a whole request, headers and body, before the gateway answers `408` and closes the connection. It limits slow clients that hold connections open (Node's `server.requestTimeout`). `0` means no limit. Override it for particular paths with `requestTimeoutPerPath`. |
| requestTimeoutPerPath | object | {} | Per request path overrides of `requestTimeout`, in seconds, e.g. `{"/api/v0/storage": 900}`. A path applies to itself and everything below it, and the longest matching path wins. When `global.agentWorkspace.enabled` is true, the Agent Workspace upload route `/api/v0/agent/runtime/api/session/uploadFileBinary` defaults to `3600`, so uploads of up to `global.agentWorkspace.maxUploadBytes` have an hour to arrive; set the path here to change it. |
| resources.limits.cpu | string | `"200m"` |  |
| resources.requests.cpu | string | `"50m"` |  |
| resources.requests.memory | string | `"40Mi"` |  |
| routes | object | {} | routes list here are available under `/api/v0/` path. If empty, the value of `defaultRoutes` will be used. See below. |
| service.externalPort | int | `80` |  |
| service.internalPort | int | `80` |  |
| service.type | string | `"NodePort"` |  |
| skipAuth | bool | `false` | when set to true, API will not query policy engine for auth decision but assume it's always permitted.  It's for debugging only. |
| web | string | `"http://web"` | Default web route.  This is the last route of the proxy. Main UI should be served from here. |
| webRoutes | object | `{"preview-map":"http://preview-map:6110"}` | extra web routes. See [Proxy Target Definition](#proxy-target-definition) section below for route format. |
| websocketHandshakeTimeout | int | nil (60 seconds default value will be used) | How long (in seconds) the target of a `websocket: true` route has to answer a WebSocket handshake. The client receives a `504` when the target doesn't answer in time. It doesn't limit the lifetime of an established WebSocket connection. |

#### Proxy Target Definition

A proxy target definition that defines `defaultRoutes` or `webRoutes` above support the following fields:
- `to`: target url
- `methods`: array of string or objects with fields "method" & "target".
  - When the array item is a string, the string stands for the HTTP method. "all" means all methods.
  - When the array item us an object, the object can have the following fields:
    - "method": the HTTP method of the requests to be proxied. "all" means all methods.
    - "target": the alternative proxy target URL
- `auth`: whether this target requires session. Otherwise, session / password related midddleware won't run
- `redirectTrailingSlash`: make /xxx auto redirect to /xxxx/
- `statusCheck`: check target's live status from the gateway
- `accessControl`: whether the access of this target will be controlled by the built-in access control.
  - If `accessControl` is set to `true`, the gateway will check the access control of this target. Default: `false`
  - You can create a `api/[basepath]` resource in `settings` UI to present the access to this target. Here, `[basepath]` is the `string key` when configure this `Proxy Target`.
    - e.g. In the `defaultRoutes` below, the `basepath` of `search` is `search`, so you can create a `api/search` resource in `settings` UI to control the access of this target.
    - Or create a `api/registry` resource to control the access of `registry` target.
    - Or create a `api/registry/hooks` resource to control the access of `registry/hooks` target.
  - Besides `resource`, you are also required to define `operation` one or more `operation` that associate with the created resource in order to grant the access to any user roles.
    - The `operation` should be created in the format of `api/[basepath]/[path pattern]/[method]`.
      - Here, `[method]` is the HTTP method of the requests. `ALL` means all methods will be matched.
      - `[path pattern]` is the path pattern (in glob notion, see [here](https://www.openpolicyagent.org/docs/latest/policy-reference/#glob) for more info) of the requests. `*` means any path. `**` means any path and its sub-paths.
    - e.g. For `api/registry` resources, you can create `operation` `api/registry/**/ALL` to control the access of all methods of `registry` target. Here, `**` will match any path.
    - Or create `operation` `api/registry/records/records/123/GET` to match `GET` HTTP request with path to `records/123`.
  - Once the system admin creates proper `resource` & `operation` records for the proxy target, he can grant access to those endpoints by creating permission & role records.
  - More information of the access control system, please refer to [this doc](https://github.com/magda-io/magda/blob/main/docs/docs/architecture/Guide%20to%20Magda%20Internals.md#new-authorisation-model--implementation)

- `websocket`: whether WebSocket upgrade requests (`GET` with `Upgrade: websocket`) are forwarded to the target. Default: `false`.
  - The handshake passes the same middleware as other requests on the route (session / API key authentication when `auth` or `accessControl` is `true`, access control, tenant header), and the target receives the `X-Magda-Session` header of the authenticated user. `Cookie` & `Authorization` headers are not forwarded.
  - A handshake rejected before it reaches the target (e.g. `403` from access control) is answered with a plain HTTP response. Upgrades on routes without `websocket: true` are answered with `400`. A target that doesn't answer the handshake within `websocketHandshakeTimeout` gets the client a `504`.
  - Upgraded connections are closed when the gateway receives `SIGTERM`. Your ingress / load balancer must allow long-lived connections (e.g. the `ingress` chart's `proxyReadTimeout`, which the F5 NGINX Workspace routes default to 3600 s; GKE `BackendConfig` `timeoutSec`).
  - The handshake's `Origin` header is validated against the route's `websocketAllowedOrigins` (see below) before access control runs and before anything is sent to the target. By default only the origin of `global.externalUrl` is allowed.
- `websocketAllowedOrigins`: the origins allowed to open a WebSocket on a `websocket: true` route. Only applies to WebSocket upgrade requests; ordinary HTTP requests and CORS are not affected.
  - Omitted (default): only the origin of the gateway's `externalUrl` (`global.externalUrl`) is allowed. The origin is the scheme, hostname and non-default port; the URL path is ignored, e.g. `https://magda.example.com/some/path` allows `https://magda.example.com`.
  - A non-empty list: exactly these origins are allowed; the list replaces the `externalUrl` default. Each entry must be `http(s)://host[:port]` (an optional trailing `/` is accepted) without path, query, fragment, credentials or wildcards; otherwise the gateway fails to start. Matching compares complete normalised origins (scheme, lowercase hostname, port with defaults removed), never hostname suffixes.
  - `[]`: Origin validation is disabled for the route. Only use this when the target validates `Origin` itself, or the route isn't used by browsers.
  - When validation is enabled, a handshake with a missing, `null`, malformed or non-matching `Origin` header is rejected with `403`.
  - If no `externalUrl` is configured and `websocketAllowedOrigins` is omitted, Origin isn't validated. Both the Helm chart and the gateway's own `--externalUrl` option default `externalUrl` to `http://localhost:6100`, so validation is on unless explicitly disabled.
  - Why: browsers don't apply CORS to WebSocket handshakes. Without this check, a page on another site could open a WebSocket that carries the user's Magda session cookie (cross-site WebSocket hijacking). The check is an additional browser safeguard: it does not replace session / API key authentication, access control or authorisation in the target, and non-browser clients can send any `Origin`.
  - Multi-tenant deployments: list every trusted portal origin explicitly, e.g.

    ```yaml
    gateway:
      additionalRoutes:
        agent/runtime:
          to: http://agent-manager/v0/runtime
          auth: true
          websocket: true
          websocketAllowedOrigins:
            - https://admin.magda.example.com
            - https://tenant-a.example.com
            - https://tenant-b.example.com
    ```

    This is a route-level allowlist, not tenant-specific authorisation: any listed origin can open a WebSocket on the route. Tenant identification and the target's / OPA authorisation must still enforce tenant boundaries.

A proxy target be also specify in a simply string form, in which case, Gateway assumes a GET method, no auth proxy route is requested.

#### Default Value for `defaultRoutes` field

```yaml
defaultRoutes:
  search:
    to: http://search-api/v0
    auth: true
  "registry/hooks":
    to: http://registry-api/v0/hooks
    auth: true
  registry:
    to: http://registry-api/v0
    methods:
    - method: get
      target: http://registry-api-read-only/v0
    - method: head
      target: http://registry-api-read-only/v0
    - method: options
      target: http://registry-api-read-only/v0
    - method: post
      target: http://registry-api/v0
    - method: put
      target: http://registry-api/v0
    - method: patch
      target: http://registry-api/v0
    - method: delete
      target: http://registry-api/v0
    auth: true
  registry-read-only:
    to: http://registry-api-read-only/v0
    auth: true
  registry-auth: #left here for legacy reasons - use /registry
    to: http://registry-api/v0
    auth: true
  auth:
    to: http://authorization-api/v0/public
    auth: true
  opa:
    to: http://authorization-api/v0/opa
    auth: true
    statusCheck: false
  admin:
    to: http://admin-api/v0
    auth: true
  content:
    to: http://content-api/v0
    auth: true
  storage:
    to: http://storage-api/v0
    auth: true
  correspondence:
    to: http://correspondence-api/v0/public
  apidocs:
    to: http://apidocs-server/
    redirectTrailingSlash: true
  tenant:
    to: http://tenant-api/v0
    auth: true
  "indexer/reindex":
    to: http://indexer/v0/reindex
    auth: true
  "indexer/dataset":
    to: http://indexer/v0/dataset
    auth: true
```