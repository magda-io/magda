# CHANGELOG

## v8.0.0

- [#4075](https://github.com/magda-io/magda/issues/4075): Requests no longer fail while a service Pod terminates (e.g. during a scale-down or rollout). The HTTP service Deployments (gateway, authorization-api and its `opa` sidecar, registry-api, search-api, search-api-node, storage-api, content-api, llm-services, agent-manager, admin-api, correspondence-api, tenant-api, web-server and semantic-search-api) now have a `preStop` hook that sleeps 10 seconds before `SIGTERM`, so a Pod keeps serving until it has been removed from the Service endpoints, and set `terminationGracePeriodSeconds` to 30. Both are set by `global.gracefulShutdown` (`enabled`, `preStopSleepSeconds`, `terminationGracePeriodSeconds`), which a chart's own `gracefulShutdown` overrides; `global.gracefulShutdown.enabled: false` turns it off. Pods now take up to 10 seconds longer to stop.
- [#4092](https://github.com/magda-io/magda/issues/4092): The region filter's map loads its boundary tiles from the deployment's own origin (`/api/v0/region-tiles/`) instead of the shared `https://tiles.magda.io` bucket. `magda-core` deploys the new [magda-region-tiles](https://github.com/magda-io/magda-region-tiles) chart (Martin with the tiles bundled), turned on by `global.regionTiles.enabled` (default `true`), and the gateway adds a read-only route for each layer. The new `search-api.appConfig.regionTileUrlTemplate` sets the tile URL of every region type at once (an explicit `regionMapping` still takes precedence), and the web client resolves a template that is a path against the search API's origin. `https://tiles.magda.io` is removed from the default CSP `connectSrc`. The region map now credits the publisher of the boundaries (the new `attribution` field of the region mapping). See the [migration notes](docs/docs/migration/8.0.0-region-tiles.md).
- **Behaviour change**, [#4092](https://github.com/magda-io/magda/issues/4092): The electoral divisions (region type `ELB`) now come from the ABS (`CED_2021`, CC BY 4.0) instead of the AEC, on the map and in the region index. The 151 divisions, their names and region IDs are the same, but boundaries can differ slightly and stop at the coast, so datasets that only cover the sea no longer match a coastal division. The region index version is now `28`, so the indexer rebuilds the region index during the upgrade. See the [migration notes](docs/docs/migration/8.0.0-region-tiles.md#electoral-divisions).
- [#4092](https://github.com/magda-io/magda/issues/4092): The indexer downloads a region file again when its URL (`regionSources.<type>.url`) changes, even if `regionLoading.cachePath` is a folder that is kept across upgrades. It used to reuse the file cached for that region type, whatever URL it came from. Files cached by earlier versions are no longer used and can be deleted. A failed download (e.g. `404`) is now reported as such, instead of the error page being saved and read as a region file.
- [#4094](https://github.com/magda-io/magda/issues/4094): The indexer finishes loading the regions after a failure or restart. It used to load the region files only once, right after creating the region index, so an interrupted load or a failed download left regions missing for good. It now records in the index which region types are completely loaded and loads the missing ones when it starts. A region type that can't be loaded no longer stops the others, and is tried again after 30 seconds, then with increasing delays up to 30 minutes (`regionLoader.retryInitialDelay` and `regionLoader.retryMaxDelay` in `indexer.appConfig`). `GET /v0/status/ready` of the indexer lists the region types that aren't loaded yet as `missingRegionTypes` (`null` if that isn't known). A region index built by an earlier version is loaded once more.
- The Access Group pages no longer show the Access Groups that Agent Services creates to share Agent Skills (resource type `object/agentSkill/user` or `object/agentSkill/system`), for any user: not in the **Access Groups** list, nor in the pickers for adding a dataset or user to an Access Group, and opening one's details page shows only a notice to manage it from the skill's sharing settings. Searching the list and the pickers now matches a group's name (it looked up a `title` field that doesn't exist). Every column but **Action** can now be resized, the **Description** column is removed (the group's details page shows it), and hovering over a long name shows it in full. On a group's details page, a long description now wraps instead of running past the panel's border.
- Updating an Agent Skill share group through the Authorization API no longer lowercases its operation (e.g. `object/agentSkill/user/read` was stored as `object/agentskill/user/read`), which made Agent Services reject the group and the skill's sharing fail with "This skill's sharing configuration is inconsistent".
- **Behaviour change**, remove the legacy access rules that allow storage objects without org unit set accessible by users with an org unit constrained `storage/object/read` permission.
- A record's **Version History** shows the day the version was created (e.g. "Created on 21st Dec 2026"). It showed the month number as an ordinal instead (e.g. "12th Dec 2026" for every day in December).
- [#4084](https://github.com/magda-io/magda/issues/4084): mgd's Agent Skill operation lock is now an OS file lock (built-in `node:sqlite`) instead of a loopback port. Another program listening on that port no longer makes every Agent Skill command fail with "lock is occupied and could not be verified". Lock files are in `~/.local/state/mgd/locks/` under the account's home folder, whatever `HOME` and the XDG variables say; `MGD_AGENT_SKILL_LOCK_DIR` overrides it with an absolute path (the agent runtime image sets `/data/local/state/mgd/locks`). mgd now needs Node.js 22.13 or later.
- [#3706](https://github.com/magda-io/magda/issues/3706): `mgd` uses the site's own storage bucket for dataset files instead of always assuming `magda-datasets`. It asks the storage API's new `GET /v0/storage/config` endpoint, which reports `defaultDatasetBucket` (from `global.defaultDatasetBucket`, passed to the storage API as the new `--defaultDatasetBucket` argument), the buckets it creates on startup (`defaultBuckets`, `autoCreateBuckets`), its upload size limits and upload expiries (`multipartUploadExpiry`, `incompleteUploadExpiryDays`), and its `version`; only when the endpoint doesn't exist (an older storage API) is the site asked through `server-config.js`. Any other failure, or a configuration that doesn't name the bucket, is reported instead of guessing (for `server-config.js`, only a missing file or one without a bucket means `magda-datasets`); the lookup gives up after 10 seconds, retries included, and `dist remove` finds the bucket before it changes anything. On a site with another bucket, `dataset add-file`, `dist download`, `dist replace-file` and `dist remove` failed (the storage API answered "Valid and authorized credentials required"), in Agent Workspace too. `--bucket`, the new `MGD_BUCKET` environment variable or a profile's bucket (`mgd profile create|update --bucket`) still override it, and `dist download` gains `--bucket`. Bucket overrides are for supplying or correcting the site's bucket: `dataset add-file` and `dist replace-file` warn when the file would go to a bucket the site doesn't serve dataset files from, as the web client couldn't download it. When the storage API refuses a request to a bucket the site doesn't use, mgd's error names the site's bucket. The storage API also keeps numeric-looking bucket names in `defaultBuckets` (e.g. `1234`) as strings; they were read as numbers. With `autoCreateBuckets` on, the storage-api chart now fails to install with a clear message when a bucket to create has a blank name (a blank `global.defaultDatasetBucket`, or a blank `defaultBuckets` entry), instead of the storage API failing at startup. See [Storage bucket](https://github.com/magda-io/magda/blob/next/packages/mgd/README.md#storage-bucket).
- [#4080](https://github.com/magda-io/magda/issues/4080): `mgd` uploads check the site's limits before they start, from the storage API's `GET /v0/storage/config`, instead of failing part way. A file that would need more parts than the site allows is uploaded in bigger parts, or refused before anything is sent when even the site's maximum part size isn't enough; parts stay between the site's minimum and maximum part size; `--part-size` (which now also takes sizes such as `32mb`) is checked against the site's limits; files too large for the site's single-request `uploadLimit` go in parts, and `--single-shot` (or the fallback when the storage API has no multipart upload) refuses them before uploading. A part that fails with a network or server error, or whose answer is cut off or has no etag, is sent again instead of abandoning the upload. The storage API can now complete an upload of 10,000 parts: it refused a part list over 100 KB (about 1,650 parts) with a 413 after every part had been uploaded. It accepts up to 2 MB, checks the list (at most 10,000 parts, each numbered 1 to 10,000 and listed once, with an etag of at most 128 characters), and reports `maxParts` and `minPartSizeBytes` in `GET /v0/storage/config` (`maxParts` also when an upload starts). On a site whose storage API doesn't report `maxParts`, mgd keeps to 1,500 parts so the list fits the older limit; the response that starts an upload decides, so an older replica during a rolling upgrade is covered too. When the site's limits can't be read, only the fixed limits are checked before the upload starts, and the upload session's limits decide.
- The `mgd` skill tells agents not to guess a storage bucket when mgd can't find out the site's bucket (`--bucket` and `MGD_BUCKET` only with a bucket the user or site administrator gives), and to report an upload the site's limits rule out instead of working around it with `--single-shot`, a guessed `--part-size` or by splitting the file. It no longer says uploads always switch to multipart at 16 MB.
- [#4077](https://github.com/magda-io/magda/issues/4077): In an LLM access profile's **Add role** pop-up, clicking a role after scrolling down the list no longer makes the list jump back to the top, where it looked as if a different role had been selected.
- [#4052](https://github.com/magda-io/magda/issues/4052): Add an opt-in Agent Workspace-powered **Chat to Magda** assistant with catalogue-page context, shared conversations and files, full-screen chat, and the option to continue the same conversation in Agent Workspace. The existing browser-local WebGPU chatbot remains the default. The current catalogue page reaches the model as a separate context message whenever it changes, never as part of the user's message; search text is limited to 256 characters and marked as entered in Magda's search box or from a link. Signed-out visitors see **Sign in to Chat to Magda** (`web-server.showChatbotSignInButton`, default on); after signing in they return to the same page, or see which access they lack. The Agent Workspace runtime installs DSH from the MAGDA maintenance release [`magda/0.2.1-alpha.1/1.0.6`](https://github.com/magda-io/dsh-fork/releases/tag/magda/0.2.1-alpha.1/1.0.6) unmodified. See the [user guide](<docs/docs/agent-workspace-user-guide.md#chat-to-magda-and-your-shared-workspace>), [deployment guide](<docs/docs/agent-workspace-deployment/chat-to-magda.md>) and [architecture](<docs/docs/architecture/chat-to-magda.md>).
- [#4050](https://github.com/magda-io/magda/issues/4050): The Agent Workspace page has a **Full screen** button that makes the Workspace fill the browser window, without MAGDA's header, Settings navigation and footer, while the conversation and any running task carry on. See [Open a Workspace](https://github.com/magda-io/magda/blob/next/docs/docs/agent-workspace-user-guide.md#open-a-workspace).
- Set the gateway's default `Cache-Control` helm chart config default value to (`gateway.defaultCacheControl`) to `private, max-age=60`.
- Make storage API downloads and errors always send `private, no-cache`, whatever `Cache-Control` was stored with the object.
- Fixes `PUT /v0/storage/{bucket}/{path}` to make it accepts bodies up to `uploadLimit` (it was capped at 100 KB).
- [#4048](https://github.com/magda-io/magda/issues/4048), [#4049](https://github.com/magda-io/magda/issues/4049): Org unit create, update and move are authorised on the org unit tree and the user's org unit as they are when the change is made, like deletions, so a concurrent change can no longer leave them with an out-of-date decision. Every org unit tree change answers 503 ("try again shortly") and changes nothing when another change holds the tree for more than 10 seconds, instead of waiting indefinitely. A user whose record was deleted while their change waited is refused (403). Updating an org unit with no name or description answers 400 (was 500), and creating one under a missing org unit 404 (was 400). The Org Units page shows the reason when a create, update or move fails. See [ADR 0016](docs/docs/adrs/0016-delegated-org-unit-management.md).
- [#4010](https://github.com/magda-io/magda/issues/4010), [#4017](https://github.com/magda-io/magda/issues/4017): Org unit management can be delegated. A user whose `authObject/orgUnit` permission has an org unit ownership constraint can now update org units in their own org unit's sub tree (including their own org unit), move org units within it, and delete org units and sub trees below their own org unit. Previously such a user could only read and create org units (8.0.0-alpha.3 also allowed update and move). Moving an org unit now needs `update` on it and, for every user, `create` on its new parent (previously `update` only). **Behaviour change**, for every user including administrators: an org unit can be deleted only when no org units are below it and no users are assigned to it, and a sub tree only when no users are assigned in it (409 otherwise). Deleting an org unit no longer moves its children up to its parent, and no deletion leaves users without an org unit. Records and other resources of a deleted org unit keep its id and are no longer reachable through org unit constrained permissions; an administrator can reassign them. Also: concurrent org unit tree changes can no longer corrupt the tree; `POST /v0/auth/orgunits/root` no longer accepts a caller-supplied id; assigning a user to an org unit that doesn't exist answers 400 instead of 500; deletions are logged as `orgUnitDeleted` lines. See [permission constraints](docs/docs/architecture/Guide%20to%20Magda%20Internals.md#what-permission-constraints-are-for) and [ADR 0016](docs/docs/adrs/0016-delegated-org-unit-management.md).
- [#4040](https://github.com/magda-io/magda/issues/4040): In the Agent Workspace, npm keeps its cache, temporary files and global installs (`npm install -g`) in the user's workspace, like Python's and R's packages, so `npm install` no longer fails with "npm cache dir isn't writable". Commands from global installs are on the `PATH`, after the image's own. See the [Agent Workspace deployment guide](docs/docs/agent-workspace-deployment.md).
- [#4027](https://github.com/magda-io/magda/issues/4027): When a model's server can't be reached (e.g. a self-hosted model whose machine is off), the Agent Workspace and other LLM Services clients get "The model service is not available now. Please try again later." within seconds. Before, a turn failed only after two to four minutes of retries, with "Error processing stream start". LLM Services checks that the server accepts connections for each bundled LiteLLM route with `providerParams.api_base`; hosted providers and external backends aren't checked. `llm-services.providerCheck` sets the check's timeout and how long its result is trusted, or turns it off. See the deployment guide's Models section.
- [#4034](https://github.com/magda-io/magda/issues/4034): The Agent Workspace Compact command (`/compact`) works behind a proxy that ends requests sending nothing for a minute or two, such as many CDNs and load balancers. If the Workspace hasn't answered a slash command within 15 seconds (`agent-services.runtimeCommandKeepaliveSeconds`), Agent Manager starts the answer and sends a space at that interval until it has. Before, such a proxy cut a compaction on a slow model off with "This operation was aborted". The Gateway now keeps an upstream `Cache-Control: no-transform` when a request asks for `no-cache`, so it doesn't compress, and hold back, such a response or a model stream.
- [#4029](https://github.com/magda-io/magda/issues/4029): The LLM Services Deployment takes `maxUnavailable` from `global.rollingUpdate.maxUnavailable`, like the other MAGDA Deployments. With it set to 1, `helm upgrade --wait` no longer hangs when it first enables LLM Services: it waited for LLM Services to be ready, which needs the `llm` database that the post-upgrade migrator creates.
- [#3997](https://github.com/magda-io/magda/issues/3997): Agent Manager, the Agent Workspace runtime and LLM Services use `global.image.pullPolicy`, like the other MAGDA images, unless their own `image.pullPolicy` is set. **Behaviour change:** they used `IfNotPresent` whatever the global setting, so a site that deploys a mutable tag with `global.image.pullPolicy: Always` kept running old images of them. Warm Workspace Sandboxes still keep the image they started with (see the [deployment guide's operational notes](docs/docs/agent-workspace-deployment/operations.md)).
- [#4023](https://github.com/magda-io/magda/issues/4023): Replace the retired community ingress-nginx controller with the F5 NGINX Ingress Controller as the `ingress` chart's default. **Behaviour change:** an install still on ingress-nginx must set `ingress.controller: ingress-nginx` until it moves. See the [F5 NGINX guide](docs/docs/agent-workspace-deployment/f5-nginx-ingress.md) for the settings and migration steps.
- [#4021](https://github.com/magda-io/magda/issues/4021): With a Qwen model served locally (`qwenLocal`), a compaction no longer fails with "Compaction could not produce a useful summary" when the model answers the summary request with a tool call. The Agent Workspace runtime installs MAGDA's release [`magda/0.3.9/1.0.1`](https://github.com/magda-io/dsh-qwen38-local-qol-fork/releases/tag/magda/0.3.9/1.0.1) of the dsh-qwen38-local-qol plugin, which sends `tool_choice: "none"` on compaction and session-title requests.
- [#4002](https://github.com/magda-io/magda/issues/4002): Agent Manager waits up to 30 minutes (previously 120 seconds) for an Agent Workspace runtime request to send anything, so the Compact command (`/compact`) works with a slow local model, whose summary takes minutes. Set it with `agent-services.runtimeIdleTimeoutSeconds`. A request that times out is answered 504 "Agent runtime request timed out" (previously 502 "Agent runtime unavailable"). A slash command such as `/compact` now counts as Workspace activity, and activity is renewed while such a request is pending, so a long command can't be idle-suspended part-way through.
- [#4001](https://github.com/magda-io/magda/issues/4001): The Gateway's `proxyTimeout` is now read in seconds, as documented. It was used as milliseconds, so `proxyTimeout: 1800` ended requests after 1.8 seconds. **Behaviour change:** a deployment that set it in milliseconds must divide it by 1000. The Gateway now refuses to start with a value that isn't a positive number. Unset still means no timeout (the docs wrongly said 120 seconds). The timeout also applies to the client's connection, so it ends a streaming response during a longer pause.
- [#4003](https://github.com/magda-io/magda/issues/4003): Agent Manager keeps renewing a Workspace's activity while an agent turn runs in a long session. Before, once the browser opened a session whose history was over 1 MiB (DSH sends it as one WebSocket frame), Agent Manager stopped reading that connection's status events, so `agent.magda.io/last-activity` stopped advancing and a turn longer than `IDLE_SUSPEND_SECONDS` (30 minutes) was suspended part-way through. Agent Manager now skips large frames as they pass and keeps watching, and logs activity transitions (`Foreground activity: ...`).
- [#3998](https://github.com/magda-io/magda/issues/3998): The Agent Workspace runtime installs MAGDA's release [`magda/0.3.9/1.0.0`](https://github.com/magda-io/dsh-qwen38-local-qol-fork/releases/tag/magda/0.3.9/1.0.0) of the dsh-qwen38-local-qol plugin, on upstream 0.3.9. Upstream 0.3.9 contains MAGDA's `finish_reason` check, so the fork no longer carries it as its own change. Behaviour is unchanged.
- [#4013](https://github.com/magda-io/magda/issues/4013): `GET /v0/auth/orgunits/:higherNodeId/topDownPathTo/:lowerNodeId` returns the path between the two org units. It always answered 400 ("higherNodeId cannot be empty.") because the route read the wrong parameter. An id that isn't a UUID now answers 400; nodes on the path the user can't read are left out, as before.
- [#3998](https://github.com/magda-io/magda/issues/3998): Agent Workspace supports a Qwen model served locally (oMLX, llama.cpp, NInfer or TabbyAPI). Setting `qwenLocal` on the model's entry makes the Workspace use MAGDA's fork of the [dsh-qwen38-local-qol](https://github.com/magda-io/dsh-qwen38-local-qol-fork) plugin: server-enforced thinking budgets per reasoning level, thinking off for session titles and compaction, and the plugin's context compaction. Requests still go through LLM Services (as Chat Completions) and bundled LiteLLM. Other models are unaffected. LLM Services now marks proxied model responses `Cache-Control: no-transform` (and streams `X-Accel-Buffering: no`), so the Gateway's gzip and nginx no longer hold streamed output back. See the Agent Workspace deployment guide's Models section.
- [#4004](https://github.com/magda-io/magda/issues/4004): The bundled LiteLLM's default memory is a 1Gi request and a 1536Mi limit (`llm-services.litellm.resources`; 8.0.0-alpha.2 and earlier had 256Mi and 1Gi). LiteLLM uses about 0.9-1 GB at idle, so at the 1Gi limit it was OOM-killed on a large request, such as one carrying an image, and the Agent Workspace turn failed.
- [#3992](https://github.com/magda-io/magda/issues/3992): Agent Workspace can use other Python versions than Debian's Python 3.11, for projects that require them (`requires-python`, `.python-version`): the agent downloads a CPython build with uv, after the user's approval, through `magda-python-runtime`, into the per-user PVC, and selects it per environment. uv now has `UV_PYTHON_DOWNLOADS=manual` and `UV_PYTHON_PREFERENCE=system` (previously `never` and `only-system`), so it still never downloads an interpreter by itself and keeps ordinary work on the system Python. Downloads need `releases.astral.sh` (or `github.com`); `agent-services.runtime.python.interpreterMirrorUrl` sets a mirror. The Office payload is unchanged.
- [#3995](https://github.com/magda-io/magda/issues/3995): The Agent Workspace agent searches the user's MAGDA catalogue with `mgd` for a dataset or data file that isn't in the working tree, before it asks for an upload or looks on the web. It asks which dataset to use when several match, and says so when none does
- [#3993](https://github.com/magda-io/magda/issues/3993): Agent Workspace can use other R versions than its default R 4.6.2: the agent downloads them on demand, after the user's approval, with `magda-r-runtime` (rig in non-root user mode) into the per-user PVC, and selects one per command with `MAGDA_R_VERSION`. Every R, including the default, is Posit's portable build installed by rig, so the image no longer has CRAN's Debian R or `r-base-dev`; the build toolchain is listed package by package. Package libraries are keyed by the exact R runtime. Downloading R needs `api.r-hub.io` and `cdn.posit.co`.
- [#3990](https://github.com/magda-io/magda/issues/3990): Agent Workspace includes R 4.6.2 and a shared build toolchain, and can install approved R packages on demand with `magda-r-packages`. Packages come from a dated snapshot of prebuilt binaries (`agent-services.runtime.r.repositoryUrl` sets another repository), and libraries persist on the per-user PVC.
- [#3978](https://github.com/magda-io/magda/issues/3978): A served model (`global.llmServices.defaultModel` or `additionalModels`) can set extra bundled LiteLLM route parameters with `providerParams`, e.g. `aws_region_name` for an AWS Bedrock route. Without it, LiteLLM sends a Bedrock request whose model id isn't an ARN to `us-west-2`, unless the region is set in its environment. The parameters go to LiteLLM only. The render refuses chart-managed keys (`model`, `api_key`, `reasoning_effort`) and credential-like keys: provider credentials still come only from `llm-services.litellm.providerSecret`.
- [#3979](https://github.com/magda-io/magda/issues/3979): The bundled LiteLLM is `ghcr.io/magda-io/litellm:v1.111.1`, which sends Claude models that use adaptive thinking (e.g. Opus 5.5 on AWS Bedrock) adaptive thinking with the requested reasoning effort. 8.0.0-alpha.0 bundled `v1.83.14-stable.patch.3`, which sent them `thinking.type: enabled` for any effort, and they rejected it with HTTP 400.
- [#3838](https://github.com/magda-io/magda/issues/3838): Add LLM access profiles, per-user/model soft token limits and usage pages. `agentWorkspace/access` opens the Agent Workspace; model invocation needs `llm/access/invoke` and an eligible LLM access profile, and nothing is granted automatically. Usage is measured from the model's final usage, or estimated when it's missing; estimates of incomplete attempts are discounted. The new `llm` database uses the existing PostgreSQL topology; no additional PostgreSQL server or Redis is required. See [release notes](docs/docs/llm-services-release-notes.md).
- [#3850](https://github.com/magda-io/magda/pull/3850), [#3864](https://github.com/magda-io/magda/pull/3864): New opt-in **Agent Workspace** and **Agent Skills** (closes #3849, #3861).
  - **Agent Workspace** (Settings → Agent Workspace) gives each user with the `agentWorkspace/access` permission a private, sandboxed coding and data-analysis agent in the browser. It works with the user's own permissions through the bundled `mgd` CLI, so it can find, read, analyse and publish datasets for them, and asks before making changes.
  - **Agent Skills** are reusable agent workflows (a `SKILL.md` plus supporting files) stored in the catalogue. After a task, the agent can save its workflow as a skill, published only with the user's approval. Skills are synced into the user's Workspace and, with `mgd agent-skill`, into local coding agents, so a workflow worked out once can be repeated by anyone it is shared with.
  - **Sharing:** a user's skills stay private until shared with selected users. System skills are available to everyone by default, or to an OrgUnit and selected users. Recipients choose which shared skills to install (Settings → Agent Workspace → **Shared Skills**, or `mgd agent-skill install`), and can fork one into their own skill to change it; the original is never modified.
  - Enable with `global.agentWorkspace.enabled`. It needs Kubernetes Agent Sandbox v1.0.4+ and an LLM backend; see the [Agent Workspace deployment guide](docs/docs/agent-workspace-deployment.md).
- [#3895](https://github.com/magda-io/magda/issues/3895): Agent Workspace can install approved Python dependencies on demand with pinned `uv` or venv-scoped pip. Environments, package caches and install temporaries persist on the per-user PVC, which is 10 GiB by default.
- [#3905](https://github.com/magda-io/magda/issues/3905): Datasets published through the Agent Workspace or `mgd` now get a publishing organisation the user chose. Before publishing a dataset without one, the agent asks with a short list of suggestions: the site's `defaultOrganizationId` when set, the source dataset's publisher, organisations the user created or used recently, and names found in the data. The user can also create a new organisation (if permitted), type a name, or leave it for now. New `mgd publisher suggest`, `create` and `set` commands, and `dataset publish`, `create --publish`, `update` and `add-file` report the dataset's `publisher` in their output. See [ADR 0015](docs/docs/adrs/0015-explicit-mgd-publisher-commands.md).
- [#3931](https://github.com/magda-io/magda/issues/3931): The Agent Manager's 120-second idle timeout applies to an Agent Workspace SSE stream (e.g. DSH Web's plugin events) only until its response starts, so idle streams stay open. Like WebSockets, an SSE stream ends when its client disconnects, the Workspace is reset, or the user loses `agentWorkspace/access`.
- [#3930](https://github.com/magda-io/magda/pull/3930): The Gateway gives clients `gateway.requestTimeout` (default 300 seconds) to send a request, with per-path overrides in `gateway.requestTimeoutPerPath`. When the Gateway or a service rejects a request before its body has arrived (e.g. 401 or 413 for an upload), the client now receives that status: the Gateway forwards it, stops sending the body, and discards the rest for up to `gateway.earlyRejectionLingerSeconds` (5) and `gateway.earlyRejectionMaxDiscardBytes` (16 MiB) before closing the connection. **Behaviour change:** when a service can't be reached, the Gateway answers 502 instead of 500, and a response a service cuts off part-way now ends as a closed connection.
- [#3923](https://github.com/magda-io/magda/pull/3923): New `global.llmServices.defaultModel.imageInput` setting (default `false`) declares whether the Agent Workspace model accepts images. Set it to `true` for a vision-capable model, such as the default GPT-6.1 Sol, so the agent can look at images, including its own renders of Office files. Leave it `false` for text-only models, which reject image requests.
- [#3921](https://github.com/magda-io/magda/pull/3921): Agent Workspace renders Chinese, Japanese and Korean text in Word and PowerPoint previews and renders. The runtime image includes the WenQuanYi Micro Hei font (about 5 MB), without which those characters would be dropped.
- [#3929](https://github.com/magda-io/magda/pull/3929): The Agent Workspace runtime installs DSH from the MAGDA maintenance release [`magda/0.2.1-alpha.1/1.0.5`](https://github.com/magda-io/dsh-fork/releases/tag/magda/0.2.1-alpha.1/1.0.5) of magda-io/dsh-fork.
- [#3917](https://github.com/magda-io/magda/pull/3917): Agent Workspace can read, create, check and render Word, PowerPoint and Excel files (`.docx`, `.pptx`, `.xlsx`) out of the box. The default Workspace memory limit (`agent-services.runtime.resources.limits.memory`) is 2560Mi. Agent Skill names `office-docx`, `office-pptx` and `office-xlsx` are reserved for the built-in skills.
- [#3904](https://github.com/magda-io/magda/pull/3904): The default Agent Workspace model (`global.llmServices.defaultModel.providerModel`) is `openai/gpt-6.1-sol`, with `medium` reasoning effort.
- [#3908](https://github.com/magda-io/magda/pull/3908): Datasets and distributions shared through an access group are now returned by search (closes #3907). An access group's pre-authorised `object/record` permission now also satisfies the same operation on datasets and distributions, so search agrees with registry reads.
- [#3912](https://github.com/magda-io/magda/pull/3912): An access group's Users tab now lists members for anyone allowed to manage the group (e.g. its owner), not only users who can read every user account (closes #3911). It uses the group's own member endpoints instead of the general role-user queries.
- [#3910](https://github.com/magda-io/magda/issues/3910), [#3914](https://github.com/magda-io/magda/issues/3914): Access groups are authorised with typed `object/accessGroup/{create,read,update,delete}` operations, and a new unassigned stock role, **Access Group Managers**, lets non-administrators create access groups and manage the ones they own. Access group records are written only through the access group API. **Behaviour change:** generic `object/record/*` permissions no longer authorise reading or managing an access group; members can no longer list a group's members (that needs `object/accessGroup/update`); a new owner or org unit must also be one the caller can manage; the authorization database migration converts existing groups' member roles. See [ADR 0012](docs/docs/adrs/0012-typed-access-group-authorisation.md) and [access groups](docs/docs/architecture/access-groups.md).
- [#3884](https://github.com/magda-io/magda/pull/3884): Semantic indexers now index distributions without a `dataset-format` aspect (e.g. files added with `mgd dataset add-file` when `magda-minion-format` isn't deployed), using the DCAT format instead (closes #3871). Existing indexers recrawl all distributions once on their next start. `mgd` sets the format of link-only distributions from the URL, labels compressed files by their content (`data.csv.gz` is `CSV`), and `dist replace-file` accepts `--format`.
- [#3880](https://github.com/magda-io/magda/pull/3880): Single record registry updates are now authorised inside the mutation transaction, so a failed or denied update changes nothing (closes #3872). Creating a record with `PUT` that another request creates at the same time now requires update permission instead of overwriting it, and these endpoints return JSON `ApiError` bodies. Registry defaults change: blocking IO thread pool 4 → 8, DB connection pool (`db.default.poolMaxSize`) 15 → 20; keep the DB pool larger than the DB operation thread pools if you override them.
- [#3878](https://github.com/magda-io/magda/pull/3878): Bulk registry mutation requests are limited to `bulkMutationMaxRecords` records (default 1000). **Behaviour change:** larger requests are rejected with a 400 error. Closes #3874.
- [#3876](https://github.com/magda-io/magda/pull/3876): Single record registry updates are now authorised using only the record's own tenant's aspects (multi-tenant deployments), and a record created by `PUT` is rolled back if the request fails.
- [#3870](https://github.com/magda-io/magda/pull/3870): Bulk record updates (e.g. `mgd dataset publish` / `unpublish`) are authorised with one batch decision through the new authorization API endpoint `POST /v0/opa/batchDecision` (closes #3869). **Behaviour change:** a bulk update is all-or-nothing and is denied (403) if any record isn't permitted. Agent Skill records and archives are written only by Agent Services, admins and users with unconstrained permissions, and unconstrained `object/record/*` permissions also apply to Agent Skill records.

## v7.1.2

- [#3886](https://github.com/magda-io/magda/issues/3886): Apply tenant, access-control and publishing-state filters to hybrid search k-NN queries and distribution keyword matching, so inaccessible distributions cannot supply a text or vector match. Dataset top-k queries also pre-filter by the selected dataset facets; radial queries use same-scope filters to avoid an OpenSearch 2.19.1 filter-rewrite bug. Index each distribution's own publishing state instead of its parent's; legacy distributions without a state remain published. The datasets index version is bumped to `54` and is rebuilt on upgrade.
- [#3955](https://github.com/magda-io/magda/pull/3955): Fix the CI builder image build hanging until timeout when a transient apt error made NodeSource's setup fall back to Ubuntu's Node.js 10 (whose `tzdata` prompts for a time zone). The build is now non-interactive, retries apt downloads and the NodeSource setup, and fails unless Node.js 22 is installed.

## v7.1.1

- [#3899](https://github.com/magda-io/magda/pull/3899): Upgrade magda-pdf-semantic-indexer to 1.0.3, fixing OOM kills when indexing scanned PDFs.
- [#3891](https://github.com/magda-io/magda/pull/3891): Fix the release pipeline never publishing the `latest` Docker image tag for stable releases.

## v7.1.0

- [#3888](https://github.com/magda-io/magda/pull/3888): Move `magda-scss-compiler` (from Node 20) and `magda-semantic-search-api` (from Node 18) to Node 22 (`node:22-alpine`), and fix two scss-compiler issues:
  - The compiled UI stylesheet could differ between runs, because the SCSS files were compiled in a random order.
  - The map styles (Leaflet CSS) were missing from the compiled UI stylesheet, and a broken `@import` was left in its place.
- [#3888](https://github.com/magda-io/magda/pull/3888): Upgrade magda-embedding-api to 1.2.0 and magda-preview-map to 2.1.1.
- [#3888](https://github.com/magda-io/magda/pull/3888): Upgrade the connectors, minions, OpenFaaS functions & auth plugins to Node v22.23.4: magda-ckan-connector 2.2.0, magda-csw-connector 2.1.0, magda-project-open-data-connector 2.1.0, magda-dap-connector 2.1.0, magda-minion-linked-data-rating 2.1.0, magda-minion-visualization 2.1.0, magda-minion-ckan-exporter 2.1.0, magda-minion-broken-link 3.1.0, magda-function-history-report 2.1.0, magda-function-esri-url-processor 2.1.0, magda-auth-google 4.0.1, magda-auth-internal 4.0.1, magda-auth-arcgis 3.0.1 & magda-auth-facebook 3.0.1.
- [#3888](https://github.com/magda-io/magda/pull/3888): Upgrade magda-minion-format to 2.0.3, magda-pdf-semantic-indexer to 1.0.2 and magda-csv-semantic-indexer to 1.0.0-alpha.3 (Node v24.22.1).
- [#3859](https://github.com/magda-io/magda/pull/3859): Fix owner-scoped `storage/object/*` permissions not matching objects uploaded through the Storage API (closes #3853). Uploads now store the owner under the `magda-owner-id` metadata key that authorization reads. Objects uploaded by earlier versions (owner stored under `magda-user-id`) keep their owner. Replacing an existing object now keeps its owner, and is authorised against the existing object's owner, not the uploader.
- [#3843](https://github.com/magda-io/magda/pull/3843): Add opt-in WebSocket proxying to magda-gateway routes (`websocket: true`). WebSocket connections are checked by the same authentication and access control as other requests, and only accepted from the Magda site's own origin by default (configurable via `websocketAllowedOrigins`).

## v7.0.1

- [#3840](https://github.com/magda-io/magda/pull/3840): Upgrade the auth plugins in the `local-deployment` chart to their official v7-compatible releases: `magda-auth-google` & `magda-auth-internal` v4.0.0, `magda-auth-arcgis` & `magda-auth-facebook` v3.0.0. The other v7-compatible plugins are also released: `magda-auth-oidc` v3.0.0, `magda-auth-okta` v2.0.0 & `magda-auth-aaf` v2.0.0. All require Magda v7.0.0 or above.

## v7.0.0

- [#3836](https://github.com/magda-io/magda/pull/3836): Replace the retired Data61 logo in the default site footer with the CSIRO logo, linking to https://www.csiro.au/. Customised footers are not changed.
- [#3835](https://github.com/magda-io/magda/pull/3835): Add **Home Page** (taglines, highlights & stories) and **UI Text** pages to the settings UI's **Site Content** section, replacing the legacy `/admin` editors:
  - Highlights rotate daily in a set order and can be featured until a date. Their background images are no longer stretched, and their links work with full URLs.
  - Stories can be reordered, and UI texts can be reset to their defaults.
  - The legacy `/admin` pages are removed, including `/admin/accounts` (use **Access Controls › Users / Roles** instead). `/admin` now redirects to `/admin/connectors`.
- [#3832](https://github.com/magda-io/magda/pull/3832): Add a **Site Content** section to the settings UI to manage the header navigation, the footer (menus, links & copyright), the logos & website icon, and the static pages, replacing the legacy `/admin` editors. The Users, Roles, Org Units, Resources & Access Groups pages are grouped under **Access Controls**.
  - **Behaviour change:** footer links to site paths (e.g. `/page/about`) now open in the same window, like the header. Set "New window" on a link to keep the previous behaviour. Footer links also use their saved target & rel.
  - Header & footer links to API paths (`/api/*`, `/auth/*`) opening in the same window no longer show the UI's "not found" page.
- [#3834](https://github.com/magda-io/magda/pull/3834): Fix the Organisations page and organisation search failing with a 500 error when no dataset has a publisher. The datasets index version is bumped to `53` (the index is rebuilt on upgrade).
- [#3831](https://github.com/magda-io/magda/pull/3831): Fix the settings UI's create forms (org unit, access group, permission & resource) showing values from the previously opened form, and a duplicate caret on registry record aspect panels.
- [#3830](https://github.com/magda-io/magda/pull/3830): Upgrade the UI component library `rsuite` from v5 to v6 (6.2.5), including its theme.
- #3808: Add the `distribution-contract` aspect (part of #3806) to describe how to access a distribution's file, API or service: protocol, endpoint, specification & documentation links, authentication (never credentials), operations and pagination, with where each value came from and whether it was reviewed. The distribution page shows it in a **How to use** tab. See the [Distribution Contract guide](./docs/docs/distribution-contract.md).
- #3807: Add the `data-dictionary` aspect (part of #3806) to describe a distribution's fields, entities, keys, relationships and dimensions, with where each value came from and whether it was reviewed. The distribution page shows it in a searchable **Structure** section. See the [Data Dictionary guide](./docs/docs/data-dictionary.md).
- [#3637](https://github.com/magda-io/magda/pull/3637): Support external PostgreSQL providers (AWS RDS, Azure Database for PostgreSQL, GCP Cloud SQL) as well as the in-cluster PostgreSQL (closes #3636, #3734, #3735, #3736):
  - Database connections use TLS by default, and the in-cluster PostgreSQL serves TLS by default.
  - A non-default privileged database username can be used (`global.postgresql.auth.username`).
  - Support SCRAM authentication (PostgreSQL 14+). The DB migrator's Flyway is upgraded from 4.2 to 12.11; existing deployments upgrade without re-running migrations.
  - An authentication plugin of an incompatible version is reported when the chart is rendered (`global.magdaCompatibilityCheck`).
- [#3767](https://github.com/magda-io/magda/pull/3767): Support verifying the database server's certificate (`sslmode=verify-ca` / `verify-full`) (#3739).
- [#3773](https://github.com/magda-io/magda/pull/3773): Make the PostgreSQL CA available to external authentication plugin charts, so they can also use `verify-ca` / `verify-full` (#3772).
- #3749: Upgrade the in-cluster PostgreSQL from 13.7 to 17.5. **This is a breaking change — please refer to the official version release notes for upgrading instructions.**
  - Fix registry-api failing to connect to PostgreSQL 15+ (SCRAM authentication).
  - Backups use a custom wal-g build (`ghcr.io/magda-io/magda-wal-g:3.0.8-magda-edcda8b`), as no released wal-g can back up PostgreSQL 15+ the way Magda does. Temporary, until a wal-g release includes [wal-g/wal-g#2262](https://github.com/wal-g/wal-g/pull/2262).
  - `helm template` / `helm install` print a harmless `coalesce.go:316: warning: cannot overwrite table with non table` warning per bundled PostgreSQL instance.
- #3750: Add an automated in-cluster PostgreSQL major upgrade path from v6 to v7. See the [PostgreSQL major upgrade runbook](./docs/docs/postgres-major-upgrade-runbook.md).
- [#3776](https://github.com/magda-io/magda/pull/3776): Show a clear error when the migrator's database user can't create objects in the `public` schema (no longer granted by default in PostgreSQL 15+), and detect such errors whatever the server's language (#3744, closes #3770).
- [#3777](https://github.com/magda-io/magda/pull/3777): Fix backup retention pruning misreporting its result, which could hide a real deletion failure (#3763).
- [#3752](https://github.com/magda-io/magda/pull/3752): Fix the backup CronJob succeeding, and still pruning old backups, after a failed backup (#3746).
- [#3792](https://github.com/magda-io/magda/pull/3792): Fix data previews:
  - ArcGIS FeatureServer distributions now preview (magda-minion-format 2.0.2).
  - The map preview works behind the gateway again, and its default OpenStreetMap base map loads (magda-preview-map 2.0.0).
- [#3793](https://github.com/magda-io/magda/pull/3793): Hide the map preview's "Open in National Map" button unless an external TerriaMap is configured (`openInExternalTerriaMapTargetUrl`), as nationalmap.gov.au has been discontinued (magda-io/magda-preview-map#54).
- [#3800](https://github.com/magda-io/magda/pull/3800): Add an **Open full map** button to the map preview. When no external TerriaMap is configured, it opens the dataset in the deployment's own full map, with the full TerriaJS UI (magda-io/magda-preview-map#53).
  - Upgrade magda-preview-map to 2.1.0, which adds a **Magda data catalog** to the full map so users can add other datasets they can access (magda-io/magda-preview-map#55).
- [#3801](https://github.com/magda-io/magda/pull/3801): Fix map preview & full map features blocked by the gateway's Content Security Policy: file upload, region-mapped CSVs and the "Natural Earth II" base map. See [Map Preview & Full Map: Content Security Policy](./docs/docs/preview-map-content-security-policy.md) (magda-io/magda-preview-map#56).
- [#3802](https://github.com/magda-io/magda/pull/3802): Show the **Open full map** button for datasets whose files are stored in Magda (magda-io/magda-preview-map#53).
- [#3804](https://github.com/magda-io/magda/pull/3804): Fix the dataset search region facet map showing "API key required" tiles. It now uses OpenStreetMap by default, and another tile provider can be set with the new web-server `regionFacetBaseMap` option. The gateway's default CSP `imgSrc` now allows `https://tile.openstreetmap.org` instead of `https://*.tile.openstreetmap.org` and `https://*.basemaps.cartocdn.com` (#3798).
- [#3826](https://github.com/magda-io/magda/pull/3826): Set a default 1Gi memory limit for the bundled MinIO, which previously had none and could starve other workloads on the node. Raise `storage-api.minio.resources.limits.memory` for much larger or many concurrent uploads.

## v6.2.1

- #3783: Document how to assign a dataset publisher through the `mgd` coding-agent skill.
- #3784: Document how to make remote/link distributions previewable through the `mgd` coding-agent skill.
- #3785: Restructure the `mgd` coding-agent skill for progressive loading to keep its context footprint scalable.

## v6.2.0

- #3758: Upgraded the in-cluster PostgreSQL backup tool wal-g to 3.0.8.

## v6.1.2

- Add a "How to build a semantic indexer" developer guide (`docs/docs/how-to-build-a-semantic-indexer.md`) and a "Semantic Search & Semantic Indexers" section in the [Guide to Magda Internals](./docs/docs/architecture/Guide%20to%20Magda%20Internals.md), documenting the two indexing tiers, the representation-first design approach (designing the indexed text backward from retrieval), and the semantic query API.
- Add a `README.md` for the [`@magda/semantic-indexer-sdk`](https://www.npmjs.com/package/@magda/semantic-indexer-sdk) package, which was previously blank on npm, linking to the new how-to guide.
- #3730: Add apidoc annotations for the semantic search query API (`magda-semantic-search-api`) — `POST`/`GET /v0/semantic-search/search` and `POST /v0/semantic-search/retrieve` now appear in the generated API docs and OpenAPI spec. Doc-comment (`@apiGroup`/`@api`) change only; no route or behaviour change.
- #3746: Fix silently-succeeding wal-g backup CronJob
- #3747: Add a wal-g backup/restore integration test harness (`magda-int-test-ts`) as a regression oracle for the in-cluster PostgreSQL modernisation baseline. Adds in-cluster DB backup/restore mechanics & RPO documentation.
- #3754: Make in-cluster PostgreSQL recovery target configurable via `backupRestore.recoveryMode.recoveryTarget` (roll-forward / point-in-time / base-backup). **Behaviour change:** the default recovery now **rolls forward to the latest archived WAL** (`"latest"`) instead of stopping at the base backup (`"immediate"`); set `recoveryTarget: "immediate"` to keep the previous behaviour.

## v6.1.1

- #3723: Fix `@magda/mgd` npm package publishing without its `bin/mgd.js` CLI bundle, which made `npm install -g @magda/mgd` install a broken `mgd` executable.
- #3724: Fix `mgd skills install --agent codex` installing the global Codex skill to `~/.codex/skills` instead of the discovered `~/.agents/skills` location (install/uninstall now also clean up the legacy path), and harden the coding-agent install prompts in the README to resolve a Node.js 22+ runtime via an existing version manager in non-interactive shells where bare `node`/`npm` is not on `PATH`.

## v6.1.0

- Added `@magda/mgd`, an installable local CLI for working with MAGDA catalogs, including profile and API-key authentication, keyword and semantic search, dataset and distribution management, resumable file transfers, custom aspects, publishing workflows, version tracking, machine-readable output and installable coding-agent skills (#3648, #3683).
- Added resumable large-file support to `storage-api` using S3 multipart uploads and HTTP Range downloads (#3681).
- #3678: Fix `storage-api` create-bucket route being registered at `/v0/storage/{bucketid}` instead of the documented `/v0/storage/buckets/{bucketid}`.
- Added tenant-scoped deletion of unused registry aspect definitions through `DELETE /v0/registry/aspects/{id}`, with conflict protection when records still reference the aspect (#3699).
- #3704: `registry-api` API docs — move the bulk (multi-record) aspect-write endpoints `PUT /v0/registry/records/aspects/{aspectId}` and `DELETE /v0/registry/records/aspectArrayItems/{aspectId}` from the "Registry Record Aspects" group into "Registry Record Service", so all "operate on a list of records" endpoints are grouped together with `PATCH /v0/registry/records`. Doc-comment (`@apiGroup`) change only; no route or behaviour change.
- Fixed `DELETE /api/v0/auth/users/:userId`, which previously failed with invalid SQL instead of deleting the user and cascading related data (#3708).
- Fixed semantic indexers failing to start with an invalid vector configuration by requiring Helm 3.17 or later, updating the CSV semantic indexer chart, and rolling the Helm 3.17.4 builder image into CI and downstream builder images (#3712, #3718).
- Updated the web client to advance a distribution's version when its metadata is edited, and made version-history handling robust to non-contiguous version numbers (#3721).

## v6.0.0

- #3598: Add configurable `on_disk` KNN vector workload mode for OpenSearch (foundation for semantic indexing); upgrade bundled OpenSearch and OpenSearch Dashboards from 2.17.1 to 2.19.1
- #3618: Add reusable Semantic Indexing Minion SDK for building LLM-based vector-indexing minions (chunking, embedding, OpenSearch indexing), implementing the generic semantic index data structure & OpenSearch mapping design (#3536)
- #3619: Add new `semantic-search-api` microservice with `/search` and `/retrieve` endpoints, gateway routing and Helm chart
- #3629: Semantic indexer framework: include record ID in skip log messages
- #3635: Add `filterByAccess` Registry API endpoint — takes a list of record IDs and an access operation (e.g. `object/record/read`) and returns only the records the current user can access
- #3638: Harden semantic indexer `autoDownload` handling to avoid crashes on malformed compressed responses
- #3643: Add access control to the semantic index query flow — filter semantic search results by the current user's read access, falling back to access-scoped retrieval when no authorised results are found (fixes #3608)
- #3643: Harden the Node.js builder image's Helm install step with multi-arch support (`arm64`/`amd64`) and retry + mirror fallback for `get.helm.sh`
- #3643: Add [`magda-pdf-semantic-indexer`](https://github.com/magda-io/magda-pdf-semantic-indexer) and [`magda-csv-semantic-indexer`](https://github.com/magda-io/magda-csv-semantic-indexer) as default `magda` chart dependencies, adding content-specific semantic indexing for PDF and CSV/tabular distributions (per #3608)
- #3663: Fix `global.searchEngine.semanticIndexer` defaults missing from `magda-core` chart, causing a nil pointer when templating `semantic-search-api` standalone
- #3664: Fix gateway `CrashLoopBackOff` caused by `null` CSP directives (e.g. `defaultSrc: null`) under helmet v8
- #3665: Fix NPM package publishing to use OIDC trusted publishing and fail loudly on real publish errors; bump the Node.js builder image's npm from 10.5.2 to 11.5.1

## v5.6.1

- Fix: use node 22 for auto jobs as it's required min. node engine

## v5.6.0

- Fix: recent search panel display organisation label incorrect
- Bump and rename sslcontext-kicktart to ayza by @Hakky54 in https://github.com/magda-io/magda/pull/3628
- Node 22 Upgrade
- Upgraded local in cluster use PostgreSQL build from 13.6 to [13.7](https://www.postgresql.org/docs/release/13.7/)

## v5.5.0

- Fix: search-api-auto-ping job "Couldn't find the binary git" error
- Upgraded local in cluster use PostgreSQL build from 13.5 to [13.6](https://www.postgresql.org/docs/release/13.6/)
- Upgrade react-icon to 5.5.0
- Enhancement: apply slim style to footers in all "settings" pages
- #3622 Refactor the chatbot message rendering UI to make it reusable
- #3624 Improve popup support to all "settings" pages

## v5.4.0

- #3612: Fix indexer failed to handle invalid contact data type
- #3615: Fix invalid tag items in metadata will trigger unexpected exception during rendering
- Fix: Role form should reset the content after save
- Enhancement: adjust the resource & operation setting section data grid column width
- Fix: Access Group UI orgUnit selector should load user's orgUnit as root unit when it's set
- Fix: Adjust builder images for CI pipelines building issues
- Fix integration test scala app termination issue by sending signals to sub-processes as well
- Fix daemontools installation in local postgres image build
- Enhancement: integration test will use correct docker socket path on MacOs
- Upgraded local in cluster use PostgreSQL build from 13.3 to [13.5](https://www.postgresql.org/docs/release/13.5/)
- Fix: access group assign user / dataset to access group APIs always deny non-admin users access

## v5.3.1

- Fix: sitemap will respond 404 with plain text error for invalid `afterToken` values
- Fix: update default CSP config for search selector region panel basemap tiles display
- Enhancement: Make JVM heap memory allocation related settings configurable for search-api, registry-api & indexer
- Adjustment: Tweak opensearch, search-api, registry-api & indexer default resource allocation limits
- Feature: Allow region loader file processing parallelism to be configurable (default to `1`)
- Enhancement: Auto-extract domain name from `.global.externalUrl` & improved helm chart document for [ingress](https://github.com/magda-io/magda/tree/main/deploy/helm/internal-charts/ingress)

## v5.3.0

- New feature: Access Group UI, useful when you need arbitrary access control management of datasets. Related to: #3269
- #3603: allow dataset editor tool UI notify popup launcher via postMessage
- Fix: The publishing organisation selection dropdown menu should not be obscured by other input elements.
- When the dataset editor tool UI is opened in the popup mode, the `save & button` will display the end page to the user rather than redirect the user to the draft dataset list.
- Fix: SQLConsole incorrect source function 0 index on distribution pages
- Adjusted allowed characters on "resource" / "operation" forms
- Reset the "resource" form content properly after the form is saved and closed
- #3606: Increase the default indexer CPU limit from 250m to 1200m as 250m
- #3607: "Remove an Dataset from an Access Group" API should remove the dataset distributions from the access group as well
- add request example to the "Add Roles to a user" api docs

## v5.2.0

- Fix: SQLConsole: reference error when join JSONL data source
- Improve: SQLConsole JSON & JSONL data error handling
- #3592: add delete user by ID API
- #3594: Remove the 500 words limit of the dataset description input of dataset metadata editor
- #3590: Make indexer working under Async mode
- #3595: Fixes: Make sure the metadata editor popup query parameter is carried over to next page properly

## v5.1.0

- #3586: Fixes Authorisation API helm chart incorrect reference `customPolicyConfigMaps` config field
- #3585: Gateway deployment didn't auto-roll for additional routes changes
- #3587: adds `removePrefix` to `magda.filesToJson` helm chart named template
- #3588: adds tile.openstreetmap.org to CSP imgSrc list in `magda-core` helm chart
- Fix: SQLConsole should display boolean values as "true" or "false" rather than an empty string.
- Fix: Ensure SQLConsole correctly encodes new lines in string values when downloading CSV files.
- Feature: Clicking SQLConsole result cell will show full content of cell.
- Upgrade dependencies: apidoc, jsonpath, underscore, minio client, html-to-text & kube client

## v5.0.1

- #3581 Make storage API upload limit configurable
- #3582 Add cache support to SQLConsole
- #3584 Make Registry WebHook Request Stream Timeout Configurable
- Upgrade dompurify to v3.2.4
- Fixes: when auto metadata extraction feature is disabled, the format metadata field should still be auto-prefilled
- Increases the default memory config for OpenSearch data node to 1024mi

## v5.0.0

- #3549 New feature: Hybrid search engine
- #3570 New feature: In-browser Local LLM powered Chatbot
- #3571 New feature: a SQL console UI Allows the user to run SQL on tabular data files at client side
- #3572 Allow different helmet config to be specified per request path & upgrade helmet to v8.0.0
- #3573 Make JVM MaxRAMPercentage option configurable for all scala services via helm charts
- #3575 Remove unused & obsolete isAdmin field on users table
- #3576 Avoid search engine entering idle mode
- #3574 Allow disabling frontend auto metadata extraction feature via config
- Include [magda-embedding-api](https://github.com/magda-io/magda-embedding-api) v1.1.0 to support #3549
- fixes: avoid bundling `auth-api-client` typescript definition in `authentication-plugin-sdk` to prevent TS2345 type error
- #3567: Upgrade opensearch to v2.17.1

## v4.2.6

- #3586: Fixes Authorisation API helm chart incorrect reference `customPolicyConfigMaps` config field
- #3585: Gateway deployment didn't auto-roll for additional routes changes
- #3587: adds `removePrefix` to `magda.filesToJson` helm chart named template

## v4.2.5

- Upgrade dompurify to v3.2.4

## v4.2.4

- #3559: Set `conflicts` to true when Indexer performs the trim operation.
- Increase indexer client connection idle-timeout to avoid encountering connection reset error for downloading large region files
- Upgraded OpenSearch to v2.16.0
- #3556: Serves robots.txt as content-type `text/plain` instead and other sitemap & crawler view related improvements.
- #3564: Add rel="canonical" annotations to dataset & distribution page crawler views

## v4.2.3

- #3553: Make Chart Preview & Table Preview Configurable per Dataset
- #3554: Replace "schema" portion of URL alike string with [URL] in user supplied content of any emails sent out

## v4.2.2

- Removed the `create-secrets` deployment helper command line tool script as it has not been used since Magda v1.

## v4.2.1

- #3551: Pagination Bar sometimes might generate `...` button with invalid page number

## v4.2.0

- #3545: Upgraded OpenSearch to v2.15.0

## v4.1.0

- #3487: Update to use ASGS 2021 and latest LGAs (2023) boundaries
- Added `indexed` field to region index & Bump region index version to `27`
  - Migration instruction can be found from [the migration doc](./docs/docs/migration/4.1.0.md)
- Adjusted & improved region config entry skip logic
- Improved the region loader performance
- Fixed: region loader failed to convert number type id property into a string

## v4.0.1

- Add helm chart configuration option allows users to disable gateway auto-gzip response feature
- #3541 Update default region files url to [Github repo release](https://github.com/magda-io/magda-regions)
- #3543 Make the region mapping served by search api configurable

## v4.0.0

- Use OpenSearch (v2.14.0) as main search engine
- Allow supply extra K8s manifests to deploy via `magda-core` `.Values.extraObjects`
- #3337 Stop releasing helm charts to charts.magda.io. Since v2, we started to release charts to Github container OCI registry
- #3337 Make all helm charts use github container registry `ghcr.io/magda-io`
- Upgrade [helm-docs](https://github.com/norwoodj/helm-docs) to 1.13.1

## v3.0.4

- #3527 correspondence API might reset the preset email resources to the default data unexpectedly during the service restart

## v3.0.3

- #3193 auto-remove Null byte from JSON input so it won't be rejected by registry

## v3.0.2

- #3513 Fixed Indexer reindex trigger job doesn't start
- #3516 Fixed released @magda NPM package esbuild commonjs bundle issue
- Added the API document for the sitemap endpoint
- Make getStorageApiResourceAccessUrl available via @magda/typescript-common & @magda/utils
- Fixed: update node engines requirements to all SDKs to 18.19.0
- Upgraded the broken link minion in `magda` chart to v3.0.0

## v3.0.1

- #3511 fixed Map Preview doesn't select the default feature layer correctly when it's supplied via query parameter

## v3.0.0

- #3472, #3484 Node.js 18 & React 18 Upgrade
- Converted all Node modules & release NPM packages to pure ESM modules
- Replaced ts-node with tsx
- Replaced nyc with c8
- Upgraded to typescript 5 & webpack 5
- #3486: Removed [@gov.au/pancake](https://www.npmjs.com/package/@gov.au/pancake) from dependencies
- Re-written frontend web worker handling
- Fixed: when the supplied API key is not found, 401 code will be responded rather than 500
- Adjusted CI pipeline workflow
- Replaced `isomorphic-fetch` with `cross-fetch`
- Replaced `request` lib usage (including registry client libs) with `cross-fetch` or `node-fetch`
- Removed `request` function export from `@magda/utils` & `@magda/typescript-common`
- Reduced the size of `magda-scss-compiler` docker image
- Upgraded `http-proxy`, `pg` & other dependencies
- Make sure generated storage filename contains only alphabets, digits, `-`, `_` & `.`
- Fixed table preview auto-fit the device screen width in mobile view
- Add usage tips to temporal facet filter

## v2.3.3

- #3495: fixed gateway might throw unhandled ERR_HTTP_HEADERS_SENT errors when proxy requests
- #3492: fixed webhook actors shouldn't use default dispatcher even with default config & code refactoring
- #3493: Allow user to manage the access to gateway proxied APIs
- Allow passing Magda API key as bearer token via Authorization header
- Allow `*` & `-` characters in resource & operation management UI

## v2.3.2

- #3485: New feature for registry records manager: able to search record by keywords & added records list view
- Display organizational unit ID info in the user general info panel
- Improved Registry event processing performance
- #3100: Conenctor SDK: Allow runtime filter code to be supply to connectors via Helm config
- Fixed an issue with docker build utiliy
- #3408: auto reset search dataset result cache when login status changes
- Allow users to open datasets & distributions in "Raw Record Editor" when the user has edit permission

## v2.3.1

- Use Magda forked version minio to support auth to GCS bucket using GCS [Workload Identity](https://cloud.google.com/kubernetes-engine/docs/how-to/workload-identity)

## v2.3.0

- #3455: Permission constraint exemption at resource level

## v2.2.6

- Upgrade magda-format-minion to v2.0.1
- #3478 Added the support of the new preview-map-settings aspect
- Move format `ESRI FEATURESERVER` under `csv-geo-au` in the default map preview format perference list
- Fixed: registry records editor UI doesn't encode long record ID correctly
- Provides HTTP header name information on user api key creation screen
- #3477: decision endpoint should make decision based on anonymous user's data when the user doesn't exist

## v2.2.5

- #3463: Fixed Registry API performance issues related to host connection pool & blocking DB IO
- #3467: Allow to disable scss-compiler job via helm chart config
- Upgrade CI deployment google & arcgis auth plugin to v2.0.1
- #3464: Allow set config for any config fields via helm chart `appConfig` field for all scala services
- #3466: Allow setting global SQL statement timeout for registry API
- #3473: Allow to specify service account for cloud sql proxy pod

## v2.2.4

- #3458: fixed Map Preview freeze when process (ill-formatted) CSIRO Marlin GeoServer WMS URLs
- Fixed an config field issue that could prevent inquiry form from functioning
- #3452 Add support of [Google Analytics 4](https://support.google.com/analytics/answer/10089681?hl=en) using [react-ga4](https://www.npmjs.com/package/react-ga4)
- Upgrade CSW connector to [v2.0.2](https://github.com/magda-io/magda-csw-connector/releases/tag/v2.0.2) in order to capture landing page info from some sources.
- Cache node-saas build for arm64 to speed up CI pipeline
- Turned on format & rating minion for Magda chart by default

## v2.2.3

- Fixed an issue that zendesk integration feedback form might not always be opened via footer link
- #3449: Gateway ckanRedirection module performance improvement
- related to #3448: make web server module to use read only registry node for site map generation
- #3443: Upgrade default Cloud SQL Proxy image version to 1.33.2-alpine
- #3239: Sitemap generation Performance Improvement
- #3238: Auto generated Sitemap url in robots.txt might contains extra `/`

## v2.2.2

- #3439: the orgUnitId of access-control aspect minLength should be 0
- #3440: ScalikeJDBC toOrConditionOpt or toAndConditionOpt may fail to generate round brackets correctly
- #3438: Gateway Chart should support an extra "additionalRoutes" field
- #3442: Admin api pod probe timeoutSeconds is set too short

## v2.2.1

- #3436 Fixed Download the history report Button triggers 404 error
- #3435 Upgrade outdated non-core modules

## v2.2.0

- Upgrade default connectors & minions version (to v2.0.0)
- Fixed indexer error: distribution/byteSize field should be in `long` type to support possible larger numbers
- Upgraded indexer weekly reindexer trigger container to node14
- Distribution page UI minor improvements: display file size (when available) & adjust margins between information blocks
- Improve the error message for `false` unconditional decision.
- #3420 add `merge` option support to PUT record API
- #3421 Improve dataset updating UI logic using `merge` option of the PUT record API
- Avoid sending unnecessary `aspects` field as the part of the context data created by RegistryExternalInterface
- #3426 People with orgUnit constraint permission should only be able to perform read operation on datasets not assigned to an orgUnit
- #3424 Set the default order by field for APIs
- #3427 Dataset Editor: offer more details via error message box when encounter insufficient permission error
- #3425 offer a button on dataset page to take the user back to data management tab
- Started to publish @magda/external-ui-plugin-sdk NPM package
- Upgrade react-router-dom to 5.3.4
- Refactored the frontend config object to remove duplicated config fields & added comments
- #3428 Allow multiple "Extra Visualisation Section" type UI Plugin Components to be mounted
- Upgraded CSW connector to v2.0.1
- #3431 Display dataset level licence information when the dataset has no distribution.

## v2.1.1

- #3412 Metadata Editor: improve the default empty value handling for `access-control` aspect `orgUnitId` field

## v2.1.0

- Use global state instead in ValidateUser
- Periodically refresh login status (Interval configurable via web-server helm chart)
- Allow setting landingPage uri for anonymousUser and authenticatedUser
- Logout action will redirect user to LandingPage
- #3406 Improve registry webHook processing SQL performance
- Increase indexer default http request / idle timeout to 90s / 120s and make them configurable via the indexer helm chart
- `/registry/hooks/{id}/ack` endpoint will assume `active` field is `true` when `active` is not specified and `succeeded` = `true`.
- `/registry/hooks/{id}/ack` endpoint will reset webhook retryCount when `active` field is `true`.
- #3410 Allow additional webhook options to be configured via minion options
- Fix `PUT` `/v0/registry/hooks/{id}`: didn't update webhook registered eventTypes properly
- Update create / update webhook API document re: required eventType data type
- The resume webhook action on minion's starting up should set the webhook to `active` (and consequently, reset the retryCount)
- Upgrade magda-minion-visualization to 2.0.0
- Upgrade magda-ckan-connector to 2.0.0
- Related to #3355, upgrade API version of all CronJob in `magda-core` to batch/v1 (for k8s 1.25 support)
- Metadata Editor: avoid dataset editor UI refresh when refresh the user state data
- Metadata Editor: make all orgUnitDropDown controls clearable configurable
- Metadata Editor: make sure orgUnitDropDown controls are only clearable when they are not compulsory fields
- Fixed: Registry Record Aspect Panel UI pagination issue
- Metadata Editor: when publishing dataset for the first time, the `hasEverPublished` field should be set to `true`
- Metadata Editor: UI adjustments on dataset published message page
- #3394 Make sure scala pods can be gracefully terminated within 15 seconds
- #3402 Allow access group users to have read permission to the access group itself

## v2.0.1

- #3397 Only allow users to edit datasets that are created by Magda
- #3398 Allow the "auto-fetch metadata" button to be turned off via Helm Config
- Improved login redirection logic & UI access validation logic
- Made legacy admin home only available to admin role users
- Fixed orgUnit setting UI section request incorrect operationUri
- Replaced "magda" keyword with language var or more generic term
- Updated the default footer copyright data61 logo
- Upgraded connect-pg-simple to 6.2.1

## v2.0.0

- #3231 Upgraded to Open Policy Agent v0.33.x
- #3253 Add New /auth/opa/decision Endpoint
- move pre-defined role ids into a single contants file in magda-typescript-common
- related #3250: Rewrote the OPA AST parser for better evaluation & reference handling
- related #3250: Added common policy entry point: entrypoint/allow.rego
- #3303 rename `dataset-access-control` aspect to `access-control` aspect
- #3256 Unified policy for secure both registry records & Elasticsearch datasets
- #3304 Implement authorisation enforcement for all registry API services according to the more generic auth model defined in #3256
- #3306 Added admin web UI for auth management
- Added new APIs for managing auth objects
- #3308 Policy enforcement on auth objects APIs
- Add `records/:id/aspects` & `records/:id/aspects/count` APIs to registry
- related #3250: Rewrite decision enforcement logic for search API
- #3326 Build OPA docker image with builtin policies & Run OPA as a side car
- #3330 Fine-tune Metadata creation tool workflow for the new auth model
- #3332 Policy Enforcement on Storage API using new auth model
- #3333 Rename access-control aspect orgUnitOwnerId field to orgUnitId
- #3335 Reshape Storage API (in progress)
- #3340 OPA AST parser takes too long to evaluate large response
- Increase registry default request timeout to 60s (from 30s)
- Bump Dataset index version to 49 & publishers index version to 7
- Fixed registry API generated ts client patchRecord API response type
- add `allowAutoCrawlOnStartingUp` option to indexer
- add `/v0/status/live` & `/v0/status/ready` endpoint to indexer
- Related to #3315, introduce `ServiceRunner` to launch an integrated test & dev environment
- #3315 rewrite auth related integration tests and execute tests using `ServiceRunner` rather than mini k8s cluster `kind`
- #3345 Add dataset index / delete by ID API endpoints to indexer
- Add `debug` switch to registry API, search API & Auth API
- Related to #3331, remove any logic related to obsolete `authnReadPolicyId` record field
- Related to #3331, remove obsolete policy files `object/registry/*`
- Added APIs for managing API keys
- #3345 Add adhoc dataset indexing APIs, secure with new auth model and expose via Gateway with other indexer APIs
- "My dataset section": Add Dataset deletion function & performance improvement
- Fixed: helm chart version update script incorrectly skip updating dependencies version when `versionUpdateExclude` config in package.json is empty
- Fixed: incorrect scss-compiler-config data might be generated if non-default docker image config is used.
- #3360: Recategorize auth object related API docs & more auth object related APIs for convenient of future UI development.
- Fixed: `set-scss-vars` script will use proper imagePullSecrets to generate the UI CSS update job
- Allow the `no cache` behaviour of `whoami` & `getUserById` api to be turned off
- #3269 Backend support for Access Group
- #3366 New Registry API capability: new filter operator, merge mode, group operations and more
- Add `target` & `rel` fields to footer link item schema
- Make sure dataset creation tool always create `dcat-dataset-strings` aspect for draft datasets
- Add `reversePageTokenOrder` parameter to registry APIs `GET /records`, `GET /records/summary` & `GET /records/:recordId/history`
- #3163 Fixed Registry history API incorrectly reports more event available on the last page
- #3383 Registry get records API didn't group aspectOrQuery correctly
- Upgrade to Node 14
- Upgrade bcrypt to 5.0.1
- Fixed auth policy: make sure datasets without `publishing` aspect will be considered published
- #3348 secure openfaas gateway with new auth model & update API docs
- #3317 Use multi-stage builds to build magda-scss-compile
- #3337 Release docker images & helm charts to Github container registry as well
- #3349 secure content API with new auth model
- #3350 secure admin API (managing connectors) with new auth model
- #3351 Secure tenant API with new auth model
- Related to #3331, remove legacy middlewares
- #3352 Remove usage of MUST_BE_ADMIN middleware in auth API
- #3380 Support Graceful Pod Shutdown
- Upgrade to typescript 4.2.4 & api-extractor 7.15.2
- Upgrade react-scripts to 4.0.3 & craco to 6.4.5
- Make region index initial creation execute in the background without blocking indexer
- #3343 Consolidate admin/settings UI functionalities
- #3395 Allow users to change the publishing status of published dataset
- Fixed metadata creation tool / editor cache handling issue & workflow improvements.

## 1.3.1

- #3367 Fixed Content API header item schema target field type
- #3369 Content API Get by id API didn't response content in correct mime type
- #3371 Content API Get by id API generate one more unnecessary DB query
- #3363: Update postgres helm chart repo url
- Upgrade openfaas helm chart to 5.5.5-magda.2 to be compatible with k8s 1.22
- #3362 explicitly mark pods using emptyDir as safe to evict for cluster-autoscaler
- minion SDK: allow crawlerRecordFetchNumber to be changed via runtime config e.g. env var
- Use format-minion v1.1.2

## 1.3.0

- Upgrade nodemailer to 6.7.3
- Upgrade urijs to 1.19.11 and @types/urijs to 1.19.19
- #3020 Remove all legacy auth provider from gateway and convert them into auth plugins in separate repos
- Add `authPluginAllowedExternalRedirectDomains` support to auth plugin spec & rewrite relevant packages
- Redirect users to login page with proper error message, when they try to access the admin pages that they don't have permissions.
- #3363: Update postgres helm chart repo url

## 1.2.1

- Upgrade magda-csw-connector to v1.1.1 for [license extraction issue on certain sources](https://github.com/magda-io/magda-csw-connector/issues/21)
- #3316 Upgrade node based service docker images to node 12
- #3318 Remove openlayers from dependencies list
- #3319 Upgrade kramdown to 2.3.1
- #3320 Upgrade djv to 2.1.4
- #3321 upgrade lodash to 4.17.21
- #3126 Remove Hardcoded "postgres" username from Content DB migration script
- #3233 use networking.k8s.io/v1 for default Ingress chart

## 1.2.0

- #3291 Remove log4j from scala codebase dependency list
- #3299 Add terria aspect when posting message if dataset format is "wms".
- #3293 Upgrade elasticsearch to 6.8.22
- Upgrade logback to 1.2.10
- #3294 Indexer will auto-fixes non-topologically closed Polygons / MultiPolygons
- Crawler will now wait for 3 seconds (used to be 1 second) before perform trim action to avoid timeout issue
- Refactor Indexer code to remove the redundant index queue
- Allow overiding publisher / format indice version number for search API
- #3301 Overide "LIQ NUM" & "REG AUD NUM" to category column type in Chart Preview
- General home tiles & background visual improvements.

## 1.1.0

- #3246 Upgrade default cloudSql proxy version to v1.26.0
- #3242 Allow default bucket names to be configured in `storage-api` & `web-server` charts
- #3243 Stop creating the unused bucket `magda-bucket` on startup
- #3262 Make magda's docker building scripts (@magda/docker-utils) support multi-arch build
- #3263 Build Multi-Arch (`linux/amd64` & `linux/arm64`) Docker Images in CI (Except `magda-postgres` & `magda-elasticsearch`)
- Related to #3263, Build Multi-Arch (`linux/amd64` & `linux/arm64`) Docker Image for `magda-elasticsearch` as well.
- Related to #3263, adjusted helm chart for elasticsearch to make it run properly on linux/arm64 platform.
- #3251 Fixed akka HTTP client POST request racing conditions
- Registry-api, search API & indexer are now listen at non 80 port as they now run as non-root user in docker containers. Corresponding k8s svcs are still exposing services at 80 port.
- Upgrade sbt to 1.4.9 to fix compatibility issues with apple m1 users
- Fix: correct db backup job default schedule to `0 15 * * 6`
- #3205: improve column type prediction logic & fixes the problem where visualisation / chart incorrectly put numeric columns to X
- #3273 Fixed: when fetch data failed for preview chart, there should be proper error message shown to users
- Fix TerriaJS sharing for data preview maps (See: https://github.com/TerriaJS/nationalmap/issues/1099)
- #3232: fixed base backup made by wal-g remotely might miss files
- #3192: Use use apiextensions.k8s.io/v1 for CRDs; Update all faas function charts
- Upgraded both [CSW](https://github.com/magda-io/magda-csw-connector) & [project open data](https://github.com/magda-io/magda-project-open-data-connector) connector to v1.1.0
- #3283 mitigate log4j DOS (denial of service) Vulnerability CVE-2021-45046
- #3285 Set default Google Cloud SQL proxy version to 1.11 (Seems 1.11 is more stable on high load. If prefer higher version, user can manually set image version via Helm chart config)

## 1.0.1

- Mitigate log4j Vulnerability (CVE-2021-44228) by upgrading to 2.15.0 and set `LOG4J_FORMAT_MSG_NO_LOOKUPS` environment variable to `true`

## 1.0.0

- #3197 Minion SDK: Make minion proactive crawling records number configurable
- #3208 rewritten Web Hook related API docs
- #3123 Upgraded to PosgreSQL 13
- #3213 SQL Compatibility adjustments for PosgreSQL 13
- #3212 Migrate backup / recovery solution to wal-g
- #3207 Auto-create db password secrets (backwards-compatible change)
- #3215 Auto-create jwtSecret & Session Secret when not exists (backwards-compatible change)
- #3216 Auto-create storage-secrets when not exists #3216 (backwards-compatible change)
- #3221 Make correspondence-api turned off by default
- #3223 "Open in NationalMap" button will send data with the version field
- #3226 Release `magda-common` library Helm Chart to Share Common Deployment Logic with Plugin Developers
- #3125 Skip previously run database migration scripts
- remove magda-auth-ckan from default CD deployment
- Related to #3229, implement docker image related templates
- Related to #3229, add `magdaModuleType: "core"` to all core chart annotation
- Related to #3229, internal charts use magda-common to handle docker image related logic
- #3236 Fix VACUUM statement syntax for postgreSQL 13
- #3237 Fix CloudSQL Chart incorrect set replicas when autoscaler is enabled
- #3234 use scheduling.k8s.io/v1 for PriorityClass
- Related to #3229, upgrade `connectors` to use magda-common to handle docker image related logic
- Related to #3229, upgrade `magda-preview-map` to use magda-common to handle docker image related logic
- Related to #3229, upgrade `minions` to use magda-common to handle docker image related logic
- Make migrator jobs backoff limit configurable
- Turn off TerriaJs V7 support in CI dev site deployment

## 0.0.60

- Updated dataset pages and Ask A Question options for datasets with no contact points
- Updated Suggest A Dataset form
- Set `CRYPTOGRAPHY_DONT_BUILD_RUST` in CI to fix the docker-compose installation issue
- Fixed #1774 #2736 use non-default service account for admin-api & allow admin-api to be deployed at different namespace rather than "default"
- Fixed #3073 Frontend can't handle invalid `dataset-publisher` aspect data and trigger a blank screen
- Fixed #3080 remove `--acl public-read` in CI as cloudfront has been setup for public read only access
- Upgraded JDK in base scala docker image
- Removed exclamation point in successHeader message for Ask A Question
- Fixed #3088: Gateway liveness probe response 301 when `enableHttpsRedirection` is on (Since v0.0.59)
- #3098 Add CralwerViewRouter to web-server to serve HTML static version of dataset & distribution page for recognised crawler
- Change the way of encoding web-server configMap json to avoid potential invalid JSON
- Make web-server deployment auto-roll when configMap data changes
- Pass `defaultTimeZone` & `image` config data to frontend for future usage
- web-server module will auto add tailing slash to incoming `baseExternalUrl` config value
- Upgrade caniuse-lite
- Move markdownToHtml to typescript common module so it's shared among web-client and other modules
- #3099 Ability to supply external react components to replace built-in UI components of magda-web-client
- #3071 Metadata authoring tool allows adding distributions / files without providing a data file
- Added `www.google-analytics.com` to the default CSP allowed list
- Metadata authoring tool:Fixed: avoid sending invalid char (e.g. '\n') to vocabulary APIs
- Metadata authoring tool: Will save format string as uppercase string
- Metadata authoring tool: Fixed an issue that "No License" value was incorrect set
- #3105 Make `scssVars` option for content-api helm chart accept dictionary rather than JSON string
- #3106 Set default value of `enableMultiTenants` to `false` for `magda-core` chart
- #3107 Set gateway chart `enableAuthEndpoint` option default value to `true`
- #3094 Make openfaas a dependecy of magda chart instead of magda-core
- #3111 Make SVG icons load via inline React Components rather than `<img/>`
- #3113 Fixed "Suggest a Dataset Form" Styling Issue
- #3115 Hide Home Page "My Datasets" Section when `cataloguing` = `false`
- #3117 Auto passing web-client config obj to external plugin components
- #3119 Make key redux actions & react-router available to external plugin components
- #3124 Add AWS RDS support to Helm Charts
- #3128 Create API key utils should report an error when no switch is provided rather then assumes `-c` switch
- #3129 Auth plugin SDK getAbsoluteUrl function should check the type of the baseUrl parameter
- More visual adjustment to the discourse integration
- Use [helm-docs v1.5.0](https://github.com/norwoodj/helm-docs/releases/tag/v1.5.0) in CI
- Related to #2925: Gateway deployment will auto roll on config map changes
- #3137 Allow UI Home Page Link URL to be configurable
- #3139 Make Open in National Map button Functionality Configurable & Compatible with both v7 & v8
- #3140 Ability to supply external CSS files to magda-web-client via Config
- #3138 Allow Edit Dataset Button to be replaced by External UI Plugins
- #3136 Added auth plugin customised logout process support to Gateway
- #3145 Upgrade `magda-preview-map` to v1.0.0 for proxy host list helm chart configuration support
- #3148 @magda/authentication-plugin-sdk was bundled incorrectly since 0.0.60-alpha.10
- #3150 Add a blank "Like/Dislike dataset" button as placeholder for external UI Plugin componnents
- #3156 web UI: display original source name when it's available
- #3157 strip html tags from dataset description on dataset result page
- #3159 Upper case first char of text display for "Update Frequency", "Tags" & "Themes" on dataset details page
- #3155 remove "keyword type" defined for "description" fields to avoid "term" oversize
- #3160 Add strip_html filter to "description" fields for elasticsearch indexing analyzer
- Remove "data.gov.au" keyword from "correspondence-api" email "from" field
- #3166 Update text description under the data source section on data detail page
- #3168 Fixed: double clicking the search icon button will clear search text input incorrectly
- #3171 Make Preview Map Preference Configurable
- #3173 Allow External UI plugin to be supplied to add support to particular format in a customised way
- #3177 Bring back Map Preview on Distribution Page
- #3174 When service is WMS / WFS, render a layer selection / Feature Type dropdown if multiple layers / feature types are available
- #3178 Better Error Handling for Preview Map via postMessage
- Upgrade format & rating minion to 1.0.0, Preview Map to 1.0.1
- #3179 Fixed Invalid HTML in description make Google Chrome Unresponsive
- Further simplify the error message from map preview module
- #3175 Make cloud sql proxy chart image version configurable, add autoscaler support & increase default resource
- #3185 Adjust migrator jobs running sequence so registry-db job will be run earlier
- #3170 Remove unused old admin UI endpoint from Gateway
- #3164 Add `showContactButtonForNoContactPointDataset` helm chart config option
- #3186 Fixed: avoid extra slash in inqury email dataset URLs
- #3188 Publish openfaas chart & Move openfaas helm chart out of main repo
- #3183 Make search input accept empty string as search query string
- #3167 Upgrade chrono-node to latest version
- Improve CSV visualisation tool date columns recognition logic
- #3161 Fixed: UTF-16 encoded CSV causes "unsupported Unicode escape sequence" error when saving a dataset draft
- Upgraded format-minion to v1.0.1
- #3198 Indexer will by default auto reindex / trim obsolete publisher / format weekly
- #3201 Fixed indexer might throw an error and interrupt crawling process upon invalid data
- #3343 Consolidate admin/settings UI functionalities into "Settings" area

## 0.0.59

- Allow Magda API endpoints to be served at non-root path
- Fixed: Distribution Page may show a blank page when the distribution has no downloadUrl #3039
- Fixed: Date Extractor for metadata creation tool will fail to process CSV or excel with incomplete rows #3040
- Other Date Extractor extration accuracy improvement
- Admin Panel User Admin feature should set/unset both isAdmin field & admin role for compatibility purpose #3033
- Make GET /auth/users/all API return user role info as well
- Make PUT /auth/users/:userId API accept other user field rather then `isAdmin` field only
- Release `acs-cmd` & `org-tree` as separate NPM packages
- Add set admin function to `acs-cmd` commandline utility package
- #3024 Gateway will automatically proxy all GET requests received at `/api/v0/registry` to registry read-only nodes (excepts Hooks APIs)
- #3053 Disabled `faas-idler` by default
- For #3010:
  - Set `autovacuum_freeze_max_age` & `autovacuum_multixact_freeze_max_age` default value to lower value (100k & 200K) for `events` table only
  - Added daily DB VACUUM ANALYZE script
  - Allow akka.http.server `requestTimeout` & `idleTimeout` to be configured via registry api helm chart
  - Allow gateway proxy timeout setting to be configured via gateway helm chart
- Change openfaas docker image repository
- #3057 Fixed: API `/auth/plugins` will skip the failed loading config item and return other config items without breaking request processing
- #3060 Upgrade urijs to 1.19.5
- #3051 Make command line tools DB PORT is configurable

## 0.0.58

- Added Documentation for Magda Helm Charts (generated using [helm-docs](https://github.com/norwoodj/helm-docs))
- Upgrade papaParse to 5.3.0 for the [Regular Expression Denial of Service (ReDos) vulnerability](https://github.com/magda-io/magda/network/alert/magda-web-client/package.json/papaparse/open)
- Fixed papaParse's chunk data loading HTTP 416 Error (on our forked repo)
- On dataset page, display an alert box when the dataset is superseded or retired
- Added Helm chart option to disable "use internal storage to store file" option in metadata creation tool UI
- Fixed: elasticsearch helm chart incorrect selector
- Updated cluster-issuer & certificate api version to be compatible with [cert-manager](https://cert-manager.io) v1.0
- Fixed: some helm chart (gateway & web) deployment doesn't allow setting `replicas` value properly
- Added an opt-in for chart/map/table previews if files are large.
- Upgraded helm-docs to v1.2.1
- Upgraded minio to 7.1.2
- Allowed region to be specified for storage API
- Made storage API process `BucketAlreadyExists` error code correctly when create bucket
- Fixed `magda-builder-scala` docker image failed to build due to expired resource link
- Fixed: Registry should not create an event when failed to delete the record #2976
- Fixed: Time Travel API response 500 sometimes #2977
- All registry APIs that create / changes / updates the data will now return the eventId of the event created for the operation #2983
- When submit a dataset, system will try to tag current version with relevant EventId #2980
- Keep tracking superseded data files in versions to avoid superseded data files being deleted #2981
- UI Changes that allow user to access the distribution page of different versions #2982
- Use pseudo url for data file stored in storage api #3000
- Turn off `Open In National Map` Button for Internal Storage data file Link
- Use [magda-preview-map](https://github.com/magda-io/magda-preview-map) v0.0.58
- Fixed: Dataset Creation Tool may not always capture format properly #3001
- Add Authentication Plugin Support to Gateway & UI
- Authentication Plugin Documentation
- Publish AuthApiClient as a NPM package
- Publish Authentication Plugin SDK as a NPM package
- Publish create-secrets tool as a NPM package
- Replace google auth provider with auth plugin [magda-auth-google](https://github.com/magda-io/magda-auth-google)
- Replace ckan auth provider with auth plugin [magda-auth-ckan](https://github.com/magda-io/magda-auth-ckan)
- Replace internal auth provider with auth plugin [magda-auth-internal](https://github.com/magda-io/magda-auth-internal)
- Remove Google, CKAN & internal auth provider code from Gateway codebase
- Publish docker image utils as a seperate NPM package @magda/docker-utils
- Use magda-auth-arcgis auth plugin instead
- Make `Add a dataset` link on Homepage (admin user only) go to metadata creation tool directly
- #2985 Allow default web route to be configured like all other route (allow specify method, auth etc.)
- Removed `createGenericProxy` from Gateway codebase

## 0.0.57

General:

- CSV Connector can now process ampersand character properly
- Fixed broken link minion causes json schema validation error
- Upgraded typescript to 3.7.2 & Use [Project References](https://www.typescriptlang.org/docs/handbook/project-references.html) to organize typescript project
- Upgraded prettier to 1.19.1 to [support typescript 3.7 better](https://prettier.io/blog/2019/11/09/1.19.0.html)
- Moved out [connectors](https://github.com/magda-io?utf8=%E2%9C%93&q=magda+connector) & [minions](https://github.com/magda-io?utf8=%E2%9C%93&q=magda-minion) from main magda repostory
- Broke helm chart to `magda-core` (core magda components excluding `connectors` & `minions`) & `magda` (full magda chart) and adjusted CI pipeline accordingly
- Release [npm packages](https://www.npmjs.com/search?q=%40magda) for building `connectors` & `minions` without depending on main repo
- Upgrade charts to use with Helm 3, Kubernetes 1.17 and Minikube 1.7.2
- Make recompiling and updating create secrets scripts an action in the CI
- Move [magda-preview-map](https://github.com/magda-io/magda-preview-map) out of the core repo
- Upgraded everything cert-manager related to work with v0.13
- Update build & run document to provide more information regarding running local build connector & minion docker images
- Update `building and running` documents: replace `npx` with `yarn` in all commands & replace keywords `npm dependecies` with `dependecies`
- Update `building and running` documents: remove `lerna` & `pancake` from `prerequisites` list
- New: Extract metadata from data portal URLs
- Fixed function is incorrectly deployed for UI only deployment
- Use helm3 in inttest:registryAuth step in CI
- Make Magda charts helm v3 charts
- Add migration document for migrating Magda release v0.0.56-RC6 or eariler to v0.0.57-0
- Use a feature flag to turn on/off the dataset approval workflow
- Add internal authentication provider allow user to be authenticated locally
- Upgrade to typescript 3.9.5
- Add missing `cloud-sql-proxy` dependecy to `magda-core` chart
- Add more operators to Registry /records & records/count API `aspectOrQuery`
- Add `aspectOrQuery`, `orderBy`, `orderByDir` & `orderNullFirst` parameters to Registry API /records & records/count
- Upgrade [bcrypt](https://www.npmjs.com/package/bcrypt) to 5.0.0
- Make the constructor of AuthorizedRegistryClient also accepts a customised jwt token.
- Set pwgen to `0.1.6` (was `^0.1.6`)
- Remove ESRI-portal related code from deployment charts
- Allow admin users to download history report of a dataset
- Fixed `building-and-running` doc: instruct users to update helm charts with `yarn update-all-charts`
- Added Docs of supplying custom policy files
- Openfaas should be turn on / of via condition field `global.openfaas.enabled` instead of `tags`.
- When `global.openfaas.enabled` is false, all openfaas dependent objects will either report error to users or be skiped for creation.
- Largely Reduced the web-server docker image size
- Fixed incorrect path in API docs #2964

UI:

- Fixed the issue of modifying date string in text input using backspaces to an empty string will cause text input to reset text input
- Added pre-specified options for themes on Add dataset page
- User can't input a future date to date of last modification on add dataset page
- Allow to config whether keywords / themes input can accept manual inputs (or only pre-defined phrases)
- Only check for validity in temporal filters (in the search dataset page)
- Allow a blacklist of strings to be specified for automatic keyword generation
- Make the global notification banner configurable
- Removed all references to the DTA Design System react components, so that all styles come through our SCSS compilation, which should make SCSS smaller and more consistent.
- Swap the order of custodian & team dropdown on add dataset page
- Updated text & margin of add files page to match the new design
- Updated Add Dataset Welcome screen options UI design
- Added UI for "Link to dataset already hosted online" box
- Added UI for "Link to an API or web service" box
- Added UI for storing files
- Added UI for "Publish as Open Data to data.gov.au"
- Refactor view dataset page & remove the edit function from the page
- Clarify tooltip text
- Use a new "All done!" screen at the end of the dataset flow
- Added Error Screen for adding distributions from URL feature & allow manually create distributions
- Disable edit button on harvested datasets
- Added the support of processing ESRI REST API URL
- Use IBM Plex Sans font
- Fixed: error notification no longer has a white background
- Added `add dataset review page`
- Make `add dataset page` save state data to registry (unless in preview mode) rather than localStorage
- Change search text to say "Search for data" instead of "Search for open data"
- Set flag `previewAddDataset` to `false` by default
- Made files that are dropped get uploaded, if this is specified by the user
- Bugfix: Read raw value from CSV files
- Add a flag `placeholderWorkflowsOn` to hide UI components that are not complete yet
- Add `MyDatasets` Section to Homepage (after logged in)
- Fix magda & ckan login options are missing
- Always set dataset publishing state to "published" no matter the approval flow is on / off
- Fix a sheet file contains date would cause blank screen during processing
- Set an error if security classification is at PROTECTED or above
- Add revised edit flow for adding/deleting/superceding existing distributions
- Show extra metadata on the dataset page
- Fixed ckan-export aspect's fields should be only changed via JSON patch from the frontend (#2887)
- Fixed patch ckan-export request trigger 400 error when the aspect doesn't exist at all
- Allowed UI to be served at a different URL path
- Fixed: incompatible `papaparse` version makes CSV file download fail (set to version 5.1.0 now)
- Fixed: Upgrade dompurify to 2.0.3 (#2952)
- Fixed: Borken SSO links (#2951)

Storage:

- Add an API for storing and streaming content
- Add a DELETE endpoint
- Improves error handling (returns 404 from GET if the file doesn't exist)
- Add apidocs
- Add endpoint to create a bucket
- Restrict file upload to admins only
- Add authorization to GET endpoint
- Support multipart upload
- Fixed: minio chart will not be deployed if storage-api is not turned on
- Make MinIO a dependency of storage's helm chart
- Make minio, by default, deploy with `Recreate` strategy

Gateway:

- Add /data to ckan URL, remove the `came_from` param
- Allow cookie option to be configured via helm chart
- Set cookie `secure` default value to `auto`
- Set dev site cookie `sameSite` attribute to `none`
- Allow to configure webRoutes in a way of similar to routes (i.e. specify method, auth etc)
- Make preview-map route configurable (through web route)
- Gateway will auto add headers to turn off cache if the incoming request carry a `Cache-Control` header that contains `no-cache` keyword
- Upgrade arcgis oAuth plugin to latest version used by Terria team #2959

Authorization:

- Made integration tests for authorisation run automatically as part of CI.
- Added ability to set per-record authorization policies in the registry (for getting a single record)
- Added ability to set per-record authorization policies in the registry (for getting multiple records)
- Added ability to use OPA policies that use data types other than strings in the registry
- Added authorization inside links with dereferencing on or off, for the `/records/<id>` endpoint
- Added authorization inside links with dereferencing on or off, for the `/records` endpoint
- Added per-record authorization around the `/records/summary/<recordid>` endpoint matching the `/records/<id>` one.
- Added per-record authorization around the `/records/summary` endpoint matching the `/records` one.
- Added per-record authorization around the `/records/<recordid>/history` endpoint
- Added per-record authorization around the `/records/<recordid>/history/<eventId>` endpoint
- Fixed a bug where the registry would attempt to query for policies against every single record id in the registry all at once.
- Added API Key authentication support
- Add auth policy to distribution records
- Allowed custom opa policy files to be supplied during the deployment
- Fixed: process `unconditional true` properly #2956
- Remove ESRI Policy from built-in OPA policy list (but still make them available for unit tests) #2958

Registry:

- Made events record the correct user id
- Fixed Registry History API Performance Issue when limit=1 & Updated Registry History API Document
- Fixed not support `Neg` operator in OPA policy
- Fixed: when `authnreadpolicyid` is set to empty string, registry will throw 500 error #2955

Search:

- Began work on a NodeJS-based search API to replace the scala one
- Allow fetch region record by region id
- Use a list of acronyms for publishers that have a 'Department of' in their name

Minions:

- Added a minion for publishing to CKAN

CI/CD:

- Use Directed Acyclic Graph in Gitlab CI
- Moved data.gov.au specific connector config out of the magda helm chart

Others:

- Use a "Year" column from a CSV file to extract a temporal extent
- Added tentative documentation/scripting for building and running on microk8s.
- Added tentative documentation/scripting for building and running on k3d.

## 0.0.56

General:

- Add multi-tenant support. Deployed as single tenant by default.
- Add access control capability to registry api, only applying to read operations currently.
  The registry service can be configured to support either hierarchical organization based access
  policy (default) or Esri groups based access policy.
- Add esri portal connector. Read its README.md file before use.
- Changed the way of `auth-secrets` to be created in gitlab
- Add horizontal pod autoscalers to crucial services

Registry:

- Changed database schema.
- Provide services based on Tenant IDs.
- Fixed PATCH request to registry won't trigger notification to webhook
- Moved provenance and information security information out of `dcat-dataset-strings`.
- Removed some unused fields from `dcat-dataset-strings` - it should now be back to looking more-or-less like DCAT.
- Added the feature of validating aspect data against JSON Schema (Default to off)
- Fixed request for all tenant records returning `[]`.
- Made the registry treat tenant id `NULL` as equivalent to tenant id `0`

Gateway:

- Add tenant ID header to client requests.
- Add ArcGIS/ESRI Authentication provider, including support for on-premise instances of ArcGIS Portal.
- Add Vanguard (WS-FED) Authentication provider
- Upgrade passport google strategy to 2.0.0 to solve the legacy API access issue
- Add `webProxyRoutesJson` command-line argument, allowing non-API proxy routes to be configured.
- Only start / keep sessions for logged-in users to make content cachable for non-logged-in users

Search:

- Prevent freeText query from being None which will cause score to be 0
- Add tenant specific search.
- Fixed facet options (publishers) API error: Invalid aggregation name
- Fixed Querying formats in upper case causes two formats to be selected

Indexer:

- Fixed indexer throws an error when temporalCoverage aspects intervals is an empty array
- Index datasets with tenant ID.
- Fixed indexer throws an error when affiliatedOrganisation field is created
- Fixed indexer incorrect parsing bounding box data in spatialCoverage aspect
- Added auth when crawling the registry
- Fixed Data.json spatial bounding box ordering not understood
- Handle and log the exception "Object is missing required member 'id'"

Cataloging:

- Added new aspects for publishing state and spatial coverage
- Updated Indexer and Search API to support publishingState
- Updated new dataset demo UI page to support adding new datasets
- Updated dataset ui page to be able to edit fields
- Added editor / editor type abstraction for making state management simpler for large forms.
- Added "Add Catalog" page

UI:

- Made dataset page printer friendly
- Display search box placeholder text at a lower opacity while the field is in focus.
- Showed text message if there are no tags to display in a dataset page.
- Removed gap after data quality star rating
- Replaced star emoji in static page markdown with quality star icon
- Refactored web client to group similar things together
- Implemented basic admin pages in react ui
- Started implementing new add dataset flow design changes
- Fixed web-client code loaded & run twice
- Added basic spatial preview to add dataset
- Revised add dataset first metadata page for conformance with design
- Improved edit dataset page overall styling & editor behaviour
- Show Database ownership information on dataset page (Admin Only)
- Added vocabulary suggestion for keywords & themes input on new dataset page
- Extracted keyword will be filtered by vocabulary APIs
- New add dataset page design
- Added new progress meter
- New design for file upload area
- New dropdown box design on `Dataset details and contents` page
- New Design for Multiple Tags input for keywords & Themes on `Dataset details and contents` page
- New Design for Accrual Periodicity Recurrence input on `Dataset details and contents` page
- New Design Spatial area input on `Dataset details and contents` page
- New Design for text input & text area input on add dataset pages
- Next & save button style adjustment on add dataset pages
- Update pagination to meet WCAG and use correct semantic HTML tags.
- New Design for files review box on `Details and Content` page
- Moved dataset description to Details and Contents page & added `additional notes` text box to submit page
- Added words count to Textarea
- Adjusted tooltip style & layout
- Overall page layout adjustment for `Details and Content` page
- fixed: keywords & themes extraction might produce duplicate keywords for different files
- Restricted dataset contact point display options to team members, team or org and made it save in the registry.
- Added ability to set the owning org unit in Add Dataset flow.
- Stopped keywords & themes extraction producing duplicate keywords for different files
- Capped the maximum input to retext for keyword extraction to prevent browser freezeup
- Made all keywords extracted lower case
- Made extracted keywords fall back on non-vocabulary-filtered keywords if it doesn't find enough keywords matching the vocabulary.
- Style adjustment for question Who can see the dataset once it is published on Access and Use page
- Added access location auto complete input on Access and Use page
- Fixed a JS error which causes blank screen on Organisations Page
- Fixed: drop a folder to Add dataset file drop area will break the UI
- Show an error message screen if the user is not allowed to access the add dataset page
- Updated security classification & sensitivity questions according to the new design
- Make sure all publish new dataset errors are captured and shown to users on add dataset page
- Added Custodian field to the 'People and Production' page
- Added the ability to add references to datasets that a new dataset was derived from.
- Added `dataset status` question to 'Details and Contents' page
- Fixed edit file panel text input layout
- Fixed a blank screen issue on dataset page
- Improve visualisation data processing:
- Use worker to download & process csv file
- Chart & table modules share the same data source to avoid unnecessary download
- Allow to set max. number of rows that accepted by the the visualisation module
- Fixed "NOT SET" appears on the dataset page for non-admins
- Made the add dataset flow only say it found keywords in the document if it actually did so.
- Made the datepicker for add dataset use the correct colours.
- Updated schema.org Dataset and DataDownload semantic markup for rich search results
- Fixed typos in no-print styling and adding keywords tooltip
- Added a preview mode for add dataset, that allows all users to use add dataset but prevents them from submitting.
- Fixed text wrap around tooltip
- Fixed Add Dataset / Licence setting: Long file names should be wrapped to the next line
- Added a new color (slightly grey) for preview screens
- Removed unnecessary margin in the filter facets
- Map Preview: avoid selecting Esri feature server distribution for preview
- Fixed mobile views incorrect min. width
- Drafts should be ordered by date on Drafts list page
- Changed text to reflect state/territory/country accordingly
- Fixed CSV loader didn't retry the different line ending correctly
- Saved publisher id in the database
- Added hover text for the tooltip beside the date-picker in the Add Dataset page
- Added a distribution hyperlink to the title of resource links
- Made the default name of a dataset blank
- Added a tooltip for dataset names
- Rename "Spatial area" to "Spatial extent"
- Fix issue with user manually typing dates
- Add tooltip to explain the difference between MB and MiB, KB and KiB, etc.
- Fixed `validateDOMNesting` warning
- Fixed warning for placeholder text being a boolean value
- Added unique key to the topmost `div` of `codelistEditor`
- Rename `license` to `licence` where appropriate
- Added unique keys to the props in `Stories.js`
- Added Mandatory Field Validation to the Add Dataset Flow
- Reworded `team` to `business area`
- Added tooltips to the `Production` section of the `People and Production` page
- Reworded the user access options
- Removed help icons without content
- Made print button call `window.stop` before `window.print`.
- Made read-only calls to the registry api use `/registry-read-only`.
- Fixed: if featureFlags are not set, edit buttons are always shown on dataset page
- Add specific color to recent search item text
- Improve keywords generation logic for Spreadsheet
- Mention that choosing state is optional
- Make spatial input default to Australia
- Render selected time intervals above the date picker so that nothing gets hidden

Gateway:

- Add ArcGIS/ESRI Authentication provider, including support for on-premise instances of ArcGIS Portal.
- Add Vanguard (WS-FED) Authentication provider
- Made organisation field an autocomplete in add dataset page.
- Corrected Vanguard Authentication Landing Url
- Fixed Google oAuth Error: authRouter

Access Control:

- Introduced Role & Permission Structure
- Recognise unauthenticated users as anonymous users role
- Introduced Open Policy Agent as policy evaluation engine
- Search API will return datasets based on user's Roles & Permissions
- Users with access to draft datasets can see a new `drafts` tab
- Organization hierarchy & make Organization hierarchy data available for access control
- Filter datasets based on user's current organization unit
- Added API to see what users will approve a potential dataset

Others:

- Made registry-api DB pool settings configurable via Helm
- Make broken link sleuther recrawl period configurable via Helm
- Set version of Helm used by GitLab CI to 2.16.1
- Format minion will trust dcat format if other measures indicate a ZIP format
- Format minion will trust dcat format if other measures indicate a ESRI REST format
- Added ASC to 4 stars rating list
- Removed Travis CI (Gitlab CI still remains)
- Disabled tenant-api & tenant-db when `enableMultiTenants` = false
- Excluded organisations that are owners of thesauruses (keyword taxonomies) from being considered as owners of datasets via CSW connector
- Fix data.json connector dcat-dataset-strings aspect so keywords are stored correctly
- Fix CSW connector may process XML response incorrectly and report `no id` error
- Fix: CSW connector should look for alternative location for title, keywords & spatial extend for aurin data source
- Upgrade Scala dependencies versions & added scalafmt support
- Fixed doc to reflect [lerna deprecating an option](https://github.com/lerna/lerna/commit/f2c3a92fe41b6fdc5d11269f0f2c3e27761b4c85)
- Fix potential memory leak by deregistering listener when Header is unmounted
- Removed unnecessary requirement for >= 1 keyword in the dcat-dataset-strings schema.

## 0.0.55

UI:

- Updated design system components
- Integrate sentry release notification and source map upload
- Added "role" to account page
- Fixed clicking out of search filter causes the results to refetch
- Provide access to CKAN Data API for enabled resources
- Changed label of email validation error message in suggest dataset page to be consistent with rest of the error messages in that page

Correspondence:

- Broadened search for a valid dataset email contact address

Others:

- Upgraded JDK version for magda-builder-scala to 8u201
- Added craco to allow for some Create React App overrides for a faster build and to allow use of PDFjs without warnings.
- Fixed Unable to use Google / Facebook Login on Preview Site
- Fixed warnings: `as` props is compulsory for AUpageAlert & boolean value was sent to `id` props
- Fixed docker build cache issue that causes DB image not build

## 0.0.54

Connectors:

- Add organisation ignore filter to CKAN connector

UI:

- Upgraded to create-react-app 2
- Fixed javascript error when user clicks away from facet dropdowns
- Distribution pages: prepend file-specific icon to title
- Added a basic new dataset page
- Fixed javascript errors in download analytics and pie charts
- Added results of automated metadata extraction spikes to add new dataset page

Analytics:

- Added dataset id to dataset request/feedback where applicable
- Added value to the "Search result and click" Google Analytics event that will show averages and other numeric aggregates in Google Analytics.
- Upgraded Elasticsearch to v6.5.4 Elastic4s to v6.5.1
- Elasticsearch related test cases run on Docker container than than local node
- Made search always match all input keywords (MatchAll mode)

Indexer:

- Fixed issues of snapshot creation & restore
- Indexer will auto reopen index if it's closed
- Added Geo Spatial Data Validation to Indexer
- Added `simplifyToleranceRatio` & `requireSimplify` Parameters to Indexer & Allow them to be configured per file & per data
- Used manual simplified STE region data
- Fixed timeout issue when filter by WA state

Others:

- Change content api delete response status code from to 204 to 200 so its content can be read.
- Upgraded Elasticsearch to v6.5.4 Elastic4s to v6.5.1
- Elasticsearch related test cases run on Docker container than than local node
- Fixed: datasets with null description could lead to blank search result page
- Stopped gateway from passing auth and single-hop headers through to other services

## 0.0.53

Connectors:

- Allowed Ckan connector to pull datasets belongs to a specified organisation
- Added `presetRecordAspects` & `extra` parameters supports to all connectors
- Improvements on CSW connector licence info retrieve

Dataset Page:

- When `dcat-dataset-strings.creation.isOpenData` is set, show `Public / Private` label accordingly

Others:

- Upgraded dependencies with snyk.io vulnerabilities.
- Allowed Favicon to be configurable through API & Admin UI
- Added `magda.reservedFor=statefulsets:NoSchedule` toleration to statefulsets.
- Improvement indexer scala test cases for Travis
- Made feature images easier to configure

## 0.0.52

Authentication:

- Added `Australian Access Federation` Rapid Connect Single-Sign-On‎ Support

Ops:

- `create-secrets` tool can create secret for `Australian Access Federation` Rapid Connect
- Allows gateway routes to be overiden from top level values file
- Added `enableCkanRedirection` switch to turn on or off Ckan redirection feature from gateway
- Added `global.enablePriorityClass` switch to turn on or off `priorityClassName` on deployment templates
- Improved responsiveness of registry-api when it's under load
- Made the content-api accept authentication by default
- Lowered the resource requirements for the apidocs-server based on data.gov.au usage.

Search:

- Made the lowest quality rating for a dataset in the search index 0.01, so that 0-quality datasets rank properly relative to each other.
  Others:
- Fixed /dashboard and /dataset?q=keyword redirects for migrating easily from CKAN sites

Accessibility:

- Added `aria-label` field to Facet buttons to reflect the current filter selection

Connectors:

- Made the CSV connector put the description column in the distribution description, not just the dataset one
- Fixed: CSW connector does not capture all distributions for some datasources (e.g. TERN)
- Fixed: CSW connector does not capture persistent URL or licences for some sources (eg. geoscience australia)

Interoperability:

- Fixed /dashboard and /dataset?q=keyword redirects for migrating easily from CKAN sites

Development:

- Made connector tests use the typescript of the code under test through ts-node, instead of the `/dist` directory.

Others:

- Changed terminology for data rating to `Linked Data Rating`
- Fixed: Empty source link shows as a working link on dataset page
- Removed hard-coded URL for CKAN authentication, made it configurable.

## 0.0.51

Accessibility:

- Made the image and the text wrapped in a single link and the set image alt value to null for stories on the home page
- Made navigation items screen readable by removing unnecessary aria-hidden label from menu
- Got screen reader to say "Open Data Quality: 3/5 stars" instead of repeating star rating text
- Stopped tab order reverting to body after tabbing through the search box
- Made the "Skip to Navigation" skip link go to the first navigation item rather than trying to target the wrapping `<div>`
- Change search selection color for non-home pages
- Fixed form error message not being heard in order by screen readers and also when field is in focus by putting them in the same label element.
- Fixed: Error messages are not associated with their form fields on suggest dataset form
- Made the data quality tooltip read its contents out, and link to the data quality page.

Charts:

- Fixed chart won't displayed correctly under IE11
- Added google analytics event when chart fails to load

Ops:

- Add readiness and liveness probes to all services
- Changed the migrators to look for "password" instead of "postgres-password" in the cloudsql-db-credentials secret.
- Added shortcut to build create secrets script for magda-config repo
- Added preemption priority classes
- Added ability to add fully customised affinity to statefulsets in helm
- Fixed docker image build script failed on windows platform
- Added `cloudsql-db-credentials` to create-secrets tool
- Only runtime dependencies will be included by docker image build script
- Fixed an file selector error in create-secrets script when current directory & non of its sub directory has \*.json file
- Changed SQL for querying aspects by path/value so that it could take advantage of JSONB indices.

Security:

- Redirect HTTP requests to HTTPS URLs

Search:

- Added boosting to results which have location information that overlaps a known region whose name/shortname appears in query text.
- Fixed stream processing issue when re-indexing, mitigating out-of-memory risk too
- Fixed index trimming failure issue when re-indexing
- Fixed: indexer throws an error when processes spatial data number with more than one decimal places
- Fixed stream processing issue when re-indexing, mitigating out-of-memory risk too

Others:

- Download unknown project open data licence URLs to extract human readable licence
- Removed the .bin extension from the logo

## 0.0.50

- Added configurable argument to `magda-web-server` module to accept Google Analytics IDs
- Make datasetSearchSuggestionScoreThreshold and searchResultsPerPage runtime configurable
- Hide dataset source for csv datasets
- Make sure MS Excel format does not break into two.
- Make home page items come from content api
- Make header menu items come from content api
- Remove all global references to config.appName and allow getting this configuration item from content api
- Changed some existing content ids to group things better
- Reorganised content api to require less number of requests to get small JSON content items
- Email Templates are configurable from content API
- Allow a CKAN non-root path to be used for redirects
- Allow CKAN resource downloads to pass through to CKAN to maintain links
- Add something to mock admin interface to make users admins and not
- Take CSW connector distribution access url and format from distributor field under distributionInfo as well as from transfer options (previous.)
- Delete registry API /records/{recordId}/aspects endpoint
- Hook actors will report its status to its parent actor when changes
- Updated external links on About page to open in new window
- Fixed some WA source spatial data are not indexed properly
- Boost the score weighting of name & acronym field during org seaching
- Sort by relevence unless keyword is "\*" (in this case sort by Alphabetical order) during org search
- Removed search.data.gov.au-specific third party javascript
- Added ability to include arbitrary HTML in `index.html` through the content api
- Fixed: added added vendor prefix to `au-select` component CSS
- Fixed content-api test case logic
- Migrate static pages to a json structure and make it editable.
- Hide "Download" button for distributions without downloadUrl
- Fixed content-api migrator script version conflict issue
- Make footer area configurable
- Fixed broken document link in docs/README.md
- Show quality rating only if present
- Fixed: cached auth api response causing login problems
- Upgraded java version for `magda-scala-builder` docker image to fix `unsatisfiable constraints` error
- Make jurisdiction field available from registry api
- Fixed an issue of scss-compiler not updated all variables
- Added more configurable scss variables
- Added internationalisation library to frontend
- Adjusted content-api to prevent SQL injection
- Made occurrences of "organisation" in the front-end configurable through internationalisation.
- Make jurisdiction information available from search api
- Organisation search result from search api will be aggregated based on jurisdiction and name
- Updated helm config to allow for statefulsets to be kept off GKE preemptible nodes.
- Switched `<a>` element in `HeaderNav` to be `<Link>` from `react-router-dom` to maintain router history
- Fixed: minion crawler may go into an endless loop
- Fixed an issue caused search Panel option filter stop working
- The CkanTransformer will remove generic organisation descriptions.
- Fixed non-RC versions not being released to docker hub.
- Fixed DAP connector not automatically being released to docker hub.
- Fixed an issue that `create-secrets` didn't handle `cloudsql-instance-credentials` & `storage-account-credentials` probably
- `create-secrets` will load ENV vars according to question data types
- Include Magda user agent in external HTTP resource accesses
- Made admin UI create CSV connector with internal URL
- Fixed magda-apidocs-server incorrectly builds into \$PWD directory on windows
- Fixed an issue that DAP connector not handle access error correctly
- Stopped caching anything requested through the admin ui.
- Removed old admin ui code
- Made access notes show up on distribution page with configurable text
- Added contact point to distribution page, made title configurable
- When `match-part` search strategy is used, a message is shown on UI
- Made broken link minion per domain request wait time configurable
- Fixed mobile menu not show-up properly
- Made the events page size and the webhook timeout configurable in the registry.
- Stopped the format minion from stalling on long URLs

## 0.0.49

- In web dataset page, made facet search reset when user clicks on facet button so that it does not show result from last time.
- Made issued and update date not appear when valid dates are not available.
- Specify correct externalURL and namespace for gitlab to fix deployment auth.
- Add a CSV connector
- Rename config page to admin; include connector management functionality
- Update content API to accept csvs
- Enable admin api and fix up admin api ability to work in speficied namespace
- Set CSW connector MD_Metadata dateStamp as issue date
- Made "Ask a question" button send the question directly to the contactPoint for the dataset if possible.
- Added ability to ensure that all emails go to default recipient despite what their normal recipient would be.
- Made contact point visible on dataset page
- Allowed UI SCSS variables to be changed via k8s job
- Added a `set-scss-vars` script for updating UI SCSS variables
- Fixed that `leaflet.css` had not been included by SCSS compiler
- Allowed the cluster to be protected by a password
- Made the add a dataset form appear where the results get to a certain configurable score threshold
- Made the CSW connector look for names for service-based datasets in another place
- Made CSW connector gracefully handle datasets without ids instead of crashing
- Fixed Gitlab UI only preview failed to download main CSS file
- Removed CORS handling from Scala APIs, should be entirely handled by the gateway.
- Made the format minion listen to `dcat-distribution-strings` instead of `dataset-distributions`, should be more efficient
- Better support for SPSS files in the format minion
- Made files marked with a ".extension" format resolve to "extension" correctly in the format minion.
- Fixed an redirection issue when handling 404 status from registry API
- Re-added admin api to released docker images
- Made gateway nominate its container port to fix it working with a password and also the GCE ingress
- Stopped the helm chart from assuming that the `postgres` user password and the `proxyuser` password are the same in GKE deploys
- Fixed the storage account credentials being created incorrectly through the secrets tool
- Allows gateway to redirect trailing slash for APIDocs module

## 0.0.48

- Add No results label when there are no results in organisation and location facets.
- Make sure CKAN connector doesn't loop forever if server reports wrong dataset count or empty page
- Remove AU govt logo and add more space to top menu.
- Whitelist KMZ.
- Rename sleuthers to minions
- Add ability to change content (logo).
- CSW connector will exit with code 1 if error happens
- Fixed an issue of format enhancer processing MIME
- Fixed an issue that format enhancer may exit when dcat-string not available
- Updated email template & make email clickable
- Updated aims connector URL
- Raised the default resources for registry-api.
- Added API document for Minions
- Updated magda links in footer.
- Switch apidocs root to `<host>`
- Removed unused jQuery dependency from format-minion
- Split the registry api into full and read only modes that can run separately in production
- Take open data connector licence from dataset level to distribution level and add basic black box test
- Fix logo vertical alignment and partially hidden issue
- Made header padding even
- Made the broken link minion use `GET` for everything and ignore the data.
- Fixed trim with zero records deleted returning 400

## 0.0.47

- Document public portions of authorization api
- Document search api
- Make contents API and contents database migrator for storing items which will be dynamically configurable in the future.
- Hyperlink organisation url on organisation page
- Align format facet based on its position on the page
- Reformat page title to be consistent throughout
- Remove browser default button background for search facet (for safari and IE)
- Removed `x-powered-by` & `server` headers from response
- Updated header logo to be correct branding type
- Uses the Header component from Design System
- Registry will now periodically retry Webhook
- Fixed an issue that connector record triming might not fully completed
- Fixed an issue that indexer webhook event types not properly setup
- Removed feedback-api, discussions-api and discussions-db as they're no longer used
- Moved standard and data.gov.au config to a separate repo
- Added better readiness probes to elasticsearch
- Adjusted resources requirements/limits
- Push footer below the fold while loading page content
- Unify tooltip styles across different instances, remove react-tooltip
- Change chart config dropdown label from xAxis to X axis and yAxis to Y axis
- Unify H1 size
- Fixed an issue that dataset / organisation debounced search request not cancel upon URL changes
- Upgraded terriajs server to 2.7.4 to address redirect vulnerability.
- Added apiDoc for indexer

## 0.0.46

- Make pagination on mobile responsive.
- Added cronjob for broken-link-sleuther
- Remove all starting non word chars from organisation title
- Make pagination on mobile responsive.
- Fixed inconsistent case with format
- Made broken links sleuther perform a get request with content range when head request returns 405 (method not allowed).
- Make pagination on mobile responsive.
- Fixed a facet overflow issue on desktop
- Allow user apply default date in filter
- Mobile menu style change
- Fixed Not found redirect working differently in different browsers, and fixed not found error preventing new record from showing
- Added mechanism to produce api documentation
- Fixed an issue where organisation Page dataset links set incorrect `publisher` query parameter
- Remove extra slash when additional info is missing on dataset page and distribution page
- Added a tooltip to organisation filter if it's clicked to from the org page the first time
- Hid filters on mobile
- Made it so that if you follow a link with filters active on mobile, the next search you make cancels them
- Added a more generic purple tooltip component
- Added `create-secrets` script for managing secrets
- Make source link wrap and add line break
- Made dev connector jobs execute every week only

## 0.0.45

- Redirect CKAN/DGA Urls
- Add config for fallback banner
- prevent old content being loaded when navigating through page history
- Display a 'clear search' link after error message
- Fixed inconsistent breakpoints
- Unify styles of tagline for search results
- Unify result count style
- Fixed a date filter bug that freeze UI on slow internet
- Fixed the error 'Can't call setState (or forceUpdate) on an unmounted component' for Data Preview
- Fixed `Clear All` button not clear filter panel UI state
- Change non-homepage search placeholder text color to WCAG AAA compliant
- Added more details in organisations/publishers page to reflect design.
- Adjusted sitemap and robots.txt to help google navigate around better
- Made the javascript work with chrome 41 (googlebot)
- Made the fallback banner site url configurable

## 0.0.44

- Added more analytics events for Downloads/Views by Organisation, Search result click and Dataset request/feedback
- Removed `button` element for distribution download link on dataset page.
- Updated documentation for setting up `Docker Edge` for Kubernetes.
- Modified error message text and omitted homepage articles if search error occurs.
- Changed chart icons on dataset page
- Made `elasticsearch` supports synonyms
- Upgraded `elasticsearch` to v6.3.0
- Enable organisation search
- Disabled scroll to zoom on dataset preview map until map is clicked on and added terria zoom controls to preview map
- Change appearance of mobile search box
- Improve filter button icon alignment
- adjust dataset page layout to accomodate new mobile design
- Disable /auth route in production & change gateway health checking endpoint to /v0/healthz
- Stopped indexer skipping datasets that have no distributions. These datasets can now be discovered via search.
- Added more heuristics to charting, made it parse dates and sort the x axis.
- Improve chart view on mobile
- Fixed `Ask a question about this dataset` button (on dataset page) won't open form on safari browser
- Remove input content from Scala service Malformat query parameter error message
- Improved mobile navigation
- Improved dataset page paddings and margins
- Moved express helmet to gateway module
- Make chart title wrap
- Upgraded TerriaJS to 6.0.4 in preview map
- Changed the preview map to not use terrain.
- Made CORS, CSP, Node-Helmet and proxied routes configurable through helm.
- Add links to about page
- Fixed a rendering glitch with react modal
- Trim empty rows off before table rendering to prevent empty rows after sorting by column
- Make suggestion form scrollable on short screen
- Default button color fix
- Small improvement on how search box looks on mobile and desktop
- Improve organisation search page
- Added extra contact fields to registry & search organization API
- Added connector for CSIRO DAP (thanks @jevy-wangfei!)
- Adjust line spacing for dataset page
- Fix the bug that which does not allow add another option to publisher or format filters once you have performed a search using the filter.
- Improved CSW connector to avoid incorrect organisation information being picked
- Replace banner svg icon
- Improved styling of suggest dataset form
- Improve distribution link alignment
- Improve UI for chart loading error
- Make dataset ask a question form only scrollable on short screens
- Added auto gzip compress to gateway
- Made CSW connector retrieve country field from alternative JSON path
- Fixed Sitemap times out if input is invalid
- Fixed Organisation content position moved (flicking) during data loading
- Fixed Organisation page router history issue
- Fixed Search Panel `Clear` button doesn't work
- Fixed bug where dataset ids where "undefined" in distribution URLs.
- Corrected incorrect source-link-status aspect name in UI dataset request URL
- Updated URL of City of Launceston connector.
- Keep search text in synch.
- Make pagination on mobile responsive.
- Made CKAN harvesters execute on an hourly basis.

## 0.0.43

- Fix design system react import for SASS overrides
- Add breadcrumb for dataset page and distribution page
- Added further styling filters to coverup markdown rendering on dataset pages
- Added UNSAFE\_ annotations or refactored to prepare for [React async rendering](https://reactjs.org/blog/2018/03/27/update-on-async-rendering.html).
- Hide zendesk floating feedback button on mobile
- Modified the look and layout of the distribution pages.
- Made close button on suggest form rounded and thicker
- Location and Date filters can be applied by clicking outside of the box
- Changed registry /records api `pageToken` as long type parameter to avoid runtime error
- Improved mobile responsiveness on dataset and search results page
- Updated homepage tagline.
- Upgraded `basemaps.cartocdn.com` url to HTTPS.
- Upgraded `rollbar.js` 2.3.9 -> 2.4.1
- Added community link to header
- Map filter clear button only active when region is selected
- Fixed a bug in search filter that makes filters irresponsible
- Fixed a bug on not able to get correct distribution and blank dataset title in breadcrumb
- Changed chart icons on dataset page
- Fixed: Enter a dataset page with `*` query string will see a blank page
- Fixed: when checking if fetch is required, dataset id from url params need to be decoded
- Enable organisation search

## 0.0.42

- Implemented the new pagination design
- remove border for basal button style to prevent duplication
- Use http://colorbrewer2.org/#type=sequential&scheme=BuPu&n=3 for data vis palette
- Do not load preview map on mobile, give user option to view in national map instead
- Added redirect for CKAN dataset URLs (UUID or slug) to their new canonical location
- Fixed pagination bar shows incorrect result count
- Added Zendesk feedback widget activated via footer link
- Made end of content spacing consistent
- Added `flex` display and set consistent padding from footer.
- Added filter count to search results
- Made filter selections move only when applied on publisher and format
- reset pagination on query change
- Removed underline from organisations in search
- Modified styling for `ask a question` button to use secondary AUButton styling.
- Restricted markdown <strong> tag to be default style.
- Added `bottom-border` property to make dataset filters stand out more.
- Fixed page refresh when using a dataset tag as a link.
- Replaced underscores with spaces on distribution links, making them wrap on mobile
- Improved modal design on report/ask a question on a dataset
- Removed `totalCount` field from registry api pagination objects.
- Added `/count` endpoint to registry api
- Set default quality to 0 when indexing
- Use Async appender for logback logging
- Removed logging to file
- Akka logging setting adjustment
- Made publisher and format filter search use the search backend instead of client-side autocomplete.
- Updated data quality explanation
- Made go-to-external-distribution button into an <a> tag instead of a javascript button.
- Update some results found message

## 0.0.41

- Create Suggest a Dataset Page
- Add Suggest a Dataset on search results page
- Fixed display of chart axis config dropdowns in Firefox.
- Fixed LanguageAnalyzerSpec from generating stop words as search values.
- Updated prettier config to not reformat package.json in to an invalid 4 space tab width.
- Positioned the buttons & format icons at middle position of the Files & APIs section
- Made publisher acronym search case insensitive & added test cases
- Added vertical spacing for `DataPreview` chart fields.
- Added file icon and divider to search results
- Stopped format/publisher filter search returning wrong doc counts when there's no text query.
- Fixed a issue that state region layer could be removed from region filter panel map
- Adjust search box placeholder color to be more visible on mobile and more consistent on desktop
- Corrected email template style to be inline with designs.
- Switched development/preview to use let's encrypt certificates for HTTPS.

## 0.0.40

- Changed Publishers to Organisations in UI
- Modified `MonthPicker` tooltip icon's right padding
- Location filter: Make state selectable on the inital region filter panel open
- Made region and dataset configurable in search api.
- Added publisher name acronyms to elasticsearch
- Removed underline on coat of arms.
- Implemented `Tooltip` component to replace `react-tooltip` from `QualityIndicator`
- Made region and dataset configurable in search api.
- Fixed open in national map button not send correct URL

## 0.0.39

- implemented new UI palette with accessibility improvements
- remove MUI
- remove /contact page as it duplicates functions of feedback form
- Use DTA design system for Feedback form
- Use DTA design system for all form elements
- Changed linked data rating sleuther to `PUT` instead of `PATCH` data quality aspect
- Made linked data rating sleuther take output of broken link sleuther into account
- Removed datasetQualityAspectDef from sleuther-broken-link
- Update the look of facet searchbox to be consistent with DTA design system
- Mobile Aus Gov logo links to homepage
- Change the tag type of the background link on the homepage in order to correct the page refreshing when it shouldn't
- Added gitlab CI build config
- Fixed indexer's ability to make/retrieve ES backups
- Added ability for magda-postgres to retrieve WAL backup as "immediate" rather than catching all the way up with the WAL log.
- Removed implied ability for magda postgres to use a backup method other than WAL (this never actually worked in practice)
- Replaced old `node-ci` script with `run-in-submodules`, which allows a command to be run in submodules based on matching
  the values in `package.json`.
- Removed `border-bottom` property for `Open Data Quality:` from DatasetSummary/Details page
- Apply Design System skip link/links styles
- Add schema.org/Dataset microdata semantic markup
- Use colours from DTA design guide
- Fixed distribution previews
- Made CSP report uri configurable
- Added stubbed correspondence api
- Added link to publisher page for publisher on dataset summary.
- Recent search will not save "\*" search
- Reduced homepage tagline bottom margin
- Brought back homepage animation
- Chart is available for Non-time series CSV data files now
- Map preview on `nationalmap` will be processed by `MagdaCatalogItem`
- Fixed a few issues with `format-sleuther`
- `format-sleuther` will use accessURL if download URL not available
- `format-sleuther` will recognise `www:download-1.0-http—csiro-oa-app` as `CSIRO Open App`
- `format-sleuther` will recognise `WWW:DOWNLOAD-1.0-http--downloaddata` as `html`
- `MagdaCatalogItem` will use accessURL if download URL not available
- `MagdaCatalogItem` will use `dataset-format` (if available) to determine CatalogItem type
- Added `ESRI REST` (ArcGIS) support to `MapPreview`
- Fixed the GAP under preview map loading box
- Switched to using yarn as the package manager
- Merge duplicate publisher records before display on publisher page
- Made frontend GA post to both terria and dga google analytics.
- Tagged correspondence api as a typescript api.
- Made auto deploy for master -> dev server reconfigure jobs.
- Fixed up docker scripts to make them handle multiple versions of yarn packages coexisting.
- Updated footer with govau design systems components.
- Made magda-web-server look for magda-web-client using require.resolve.
- Added tooltip to future dates on datepicker
- Header adjustment for new design system.
- Updated notification with govau design systems components & fixed a few minor error handling related issues
- Implemented SMTP client with `nodemailer` for correspondence api
- Simplified the way that search queries are sent to elasticsearch and boosted title to higher importance.
- Modified `Show full description` font-size.
- Added `recrawl` API endpoints to sleuther framework
- Added spacing between dataset publisher and created date.
- Fixed up datasets always showing as 0 stars.
- Added bottom margin to all static pages.
- Modified offending CSS properties in `MarkdownViewer`.
- Recent search caches images to avoid flickering icons issue on the first display
- Added standard space in between Download / New tab buttons on `DatasetDetails`.
- Reimplemented links from publisher names to their respective page.
- Make search filters stay on until specifically dismissed
- Added ui-only preview job to gitlab.
- Modified `DatasetSummary` description style to be default `au-body`
- Tweaked `au-btn` border-right to be white for search facets.
- Remove feedback form & button from both desktop & mobile view
- Made all data.gov.au environments use mailgun.
- Map Preview: Set default camera to Australia
- Map Preview: Mute errors from users
- Map Preview: Report selected distribution to console
- Adjusted pagination button styles
- Bumped regions index version to 21 because of region shortname

## 0.0.38

- Use button styles from DTA design guide
- Use grid system from DTA design guide
- Mobile search filter new look
- Feedback CSP endpoint now accepts both `application/csp-report` & `application/json` content-type
- When closed, hamburger menu on mobile switches to a X
- Will Scroll to top of the page when goes from link to link
- Made search filter icons consistent in color when they are applied
- Modified search results `Quality:` text to `Open Data Quality:`
- Removed excess vertical whitespace from hamburger menu
- Dataset page: Change icon for distribution page
- Changed data visualisation table height for either 5 or 10 rows, vertical scroll otherwise.
- DataPreview Table|Chart is hidden if no data is present.
- Empty search won't be saved as recent search item
- Adjust display of feedback link on mobile to be fixed in footer
- Stopped filters from disappearing when search is submitted
- Added loading spinner for preview map and dataset visualisation.
- Adjusted recent search box style
- Added delete button to recent search box
- Same search text with different filters will be considered as same searches
- Fixed an issue that accessURL won't be displayed on distribution page.
- Will not show distribution page if only accessURL is available.
- Handle gracefully when local storage is disabled (for recent search history widget)
- Fixed an issue that registry excludes linking aspects when there are no links
- Visual adjustments on Homepage & dataset page
- Changes on homepage config: different background & lozenge on different day
- Allow turn off homepage stories by set stories field to null
- Remove 'unspecified' item from publisher & format aggregation
- Added file icon hover tooltip on dataset page
- Brought back mobile version home page story style to avoid being run into each other
- Updated text for homepage articles.
- Update Privacy/About/Data Rating pages
- Updated SEO-friendliness of various headings (h3->h2)
- Display all publishers and hide search on publishers page
- Added `margin-bottom` spacing for footer links on mobile.
- Removed `box-shadow` style from selected search facets buttons
- Hide the \* when I click on the Dataset link in header or click through from a Publisher
- If format info is available from sleuther, format sleuther info should be used
- Enable homepage stories and updated homepage config
- Upgraded TerriaJs to 5.7.0 to fix the issue with previewing certain datasets
- Created `ISSUE_TEMPLATE.md` file
- Stopped user feedback from being duplicated
- Useless patch request to registry API should not trigger any event creation
- Allow users to select recent search item by arrow keys
- Add 3 more government CSW services
- Hide feedback form from mobile view
- Upgraded React and associates to v16.3
- Ensured scroll bars are shown on Chrome/Webkit except on search facet autocomplete lists
- Fixed an issue that users may see an error after page 4
- Fixed an issue that prevents users from searching current search text by clicking search button or pressing enter key
- keep distance between search box and the first story on mobile view
- Fixed an issue search may not be added to recent search list in some cases
- Make small position adjustment to the recent search icon
- Moved homepage config from S3 to local
- Added spacing between download & new tab button on dataset page
- Added spacing on byline of dataset page
- Made data quality rating use stars across search results and quality page, and made both use quality aspect.
- Fix placement and color of search box on desktop and mobile
- Stopped relying on visualisation minion to process a file before visualising the file as a chart

## 0.0.37

- Make search filter lozenges wrap when too long
- Hide created and updated dates if dates are not available
- Update email address for feedback including in map preview errors
- Make facets stack on mobile
- Use params q= 'xxx' to persist the search text in search page, dataset page and distribution pages
- Added Download button/link click tracking via Google Analytics
- Add CircleCI configuration to automatically build and deploy the public web interface
- Hid `Projects` on header
- Added recent searches function
- Extend eslint ruleset to enforce the use of the prettier tool
- Upgrade public web interface (but not preview map) to React 16
- Set `node-sass` (required by magda-web-client) version to `4.8.1` to solve lerna bootstrap 404 error.
- Added dataset quality page
- Added `Powered by Magda` footer link
- Modified `API Docs` footer link to use HTTPS
- Modified .vscode/settings to hide ALL `.css` files in @magda-web-client.
- Added Rollbar exception reporting for client side javascript
- Added IE9/10 polyfills so that the upgrade-your-browser message comes up
- Added a development unauthenticated API proxy for testing without CORS problems
- Updated date display format on search page
- Added Slash between created and updated date on dataset page
- Added in quality indicator tooltip for dataset lists
- Added new window link to Data61 from the "Developed by `data61-logo`" in footer.
- Added tooltip to search icon
- Hid download button on dataset page when download url is not available
- Updated footer links and layout
- Fixed an issue that prevents csv-geo-au data source to be opened in national map
- responsive background image for homepage
- Hidden top `go back to old site` for mobile views
- New Homepage Design except stories
- Open in National Map button now send config via postMessage (except IE <=11)
- Fixed web-server crash in in kubernete pod
- Removed query language from search api
- Stopped elasticsearch automatically creating indexes.
- Stopped recent searches showing "\*" as a dot
- Made recent searches work from parts deeper than `/`
- Brought back recent search feature to new home design & implemented the new design
- Added the data.gov.au s3 bucket to allow script sources
- Removed API docs from footer temporarily
- Changed "request dataset" link in footer to a mailto link
- Added the data.gov.au s3 bucket to allowed script sources
- Added feedback uri to server config.
- Modified search results `Quality:` text to `Open Data Quality:`
- Added eslint to travis build
- Fixed search.data.gov.au-specific problem where directing back to data.gov.au would cause an redirect back to search.data.gov.au

## 0.0.36

- Fixed a bug that stopped datasets with URL reserved characters in their id from being viewed.
- Map Previewer will select WMS data source by default (if available) for better big data handling

## 0.0.35

- Fixed preview map data loading issue: replaced dev site url
- Fixed `third-party.js` url in homepage

## 0.0.34

- Added +x permissions to docker image scripts that didn't have them.
- Fixed bug where navigation buttons were reversed in the new search results page.
- Added support to search for regions in the location filter by a short name and configured STE state regions to allow searching by acronym
- Map previewer will pick data distribution with best support for a dataset
- Map previewer will communicate with TerriaJs via `postMessage` rather than url
- Default map for map previewer has been changed to `Positron (Light)`
- Implement new dataset page design. Brought back Map previewer & Charter previewer.
- Added `onLoadingStart` & `onLoadingEnd` event handlers to the `DataPreviewMap` component of `magda-web-client` module.
- Made a click on the "Go back" link on the banner tag the user with a `noPreview` cookie for VWO to pick up on.
- Added request logging to `magda-web-server`.
- Added liveness probes to all helm services.
- Added a CSP and HSTS to magda web.
- Added default Cache-Control header to GET requests that go through the gateway.
- Fixed build process to produce minified release version of TerriaMap instead of dev version.
- Added robots.txt
- Minor visual adjustment based on Tash's feedback

## 0.0.33

- Added ability to get records from the registry by the value of their aspects.
- Set `kubernetes-client` (required by magda-admin-api) version to `3.17.2` to solve a travis build issue
- Stopped the registry api from timing out and returning an error code when trimming by source tag / id - now returns 202 if it takes too long.
- Added route for `/pages/*` requests so that `magda-web-server` won't response `Cannot GET /page/*`
- Added format sleuther
- Set `kubernetes-client` (required by magda-admin-api) version to `3.17.2` to solve the travis build issue.
- Added ability to get records from the registry by the value of their aspects.
- Added access control layer to Authorization APIs: All `private` APIs (uri starts with /private/) can only be accessed by Admin users.
- Auth API will return `401` status code for un-authorized users and `403` if the APIs require `admin` level access
- Added test cases for ApiClient class
- Added test cased for Authorization APIs
- Fixed minor frontend issue when Authorization APIs return non-json response
- Updated visualization sleuther to stream file downloads and csv parsing, and relax time field specifications.
- Added `userId` parameter to `package.json` of `magda-gateway` module
- Added execution permission to `setup.sh` to solve the issue that `magda-elastic-search` failed to start in minikube
- Updated format sleuther to be a bit more optimistic in its sleuthing
- Re-added viz sleuther to default helm config
- Added index to `"publisher"` field in recordaspects table in order to stop indexer webhook queries taking 10 minutes.
- Added a CONTRIBUTING.md file
- Fixed an issue that `Preview Map` doesn't support WFS API
- Made the indexer listen to delete record events and remove the deleted record from the index
- Added prettier `pre-commit` hook to make sure consistent code style
- Formatted existing typescript source code using `prettier`
- Updated `building-and-running.md`
- Added preview map support for geojson data type
- Merged latest changes (commits on or before 1st Feb 2018) from TerriaMap to `magda-preview-map` module
- Map previewer will zoom to dataset (except KML data)
- Removed `year` facet from search results, replaced it with a temporal field with earliest and latest dates in search results.
- Added Google Analytics Tag Manager Code / VWO code to `<head>`
- Added `feedback-api` microservice to collect feedback and create GitHub issues from it.
- Duplicated tags with different cases are now merged (at frontend)
- Tags contain possible separators (i.e. , ; | or /) are now split into shorter tags (at frontend)
- Separated database migrations from database images to facilitate use of managed SQL services - they now live in `magda-migrator-xx` directories and run as jobs on helm upgrade/install
- Added configuration for Google Cloud SQL
- Normalised DB names - now everything is magda-xx-db
- Made docker build scripts automatically adjust `FROM` statements to add `localhost:5000/` and the correct version tag where necessary
- Made datasets with years < 1000 AD index as being from the year 2xxx, as all that we've seen are typos so far.
- Changes on feedback form: Added (\*) to `Email` & `Feedback` fields heading. Added tooltip to display the validation error.
- Changes on feedback form: the distance between right border of the feedback form and browser window should be the same as the bottom border.

## 0.0.32

- Connectors now create organizations, datasets, and distributions with IDs prefixed by the type of record and by the ID of the connector. For example, `org-bom-Australian Bureau of Meteorology` is the organization with the ID `Australian Bureau of Meteorology` from the connector with ID `bom`. Other type prefixes are `ds` for dataset and `dist` for distribution. This change avoids conflicting IDs from different sources.
- Fixed a race condition in the registry that could lead to an error when multiple requests tried to create/update the same record simultaneously, which is fairly common when creating organizations in the CSW connector.
- Updated hooks so that each hook when running can skip over irrelevant events
- Made sure hook processing resumes when either the registry or the sleuther wakes back up.
- SA1 regions are no longer named after the SA2 region that contains them, reducing noise in the region search results. To find an actual SA1, users will need to search for its ID.
- The broken link sleuther now has its retry count for external links configurable separately to the retry count for contacting the registry, with a default of 3.
- Connectors now tag datasets that they've created with a `sourcetag` attribute - at the end of a crawl, they delete all records that were created by them without the latest `sourceTag`.
- Optimised the query that finds new events for each webhook
- Stopped async webhooks posting `success: false` on an uncaught failure, as this just causes them to process the same data and fail over and over.
- Stopped the broken link sleuther from failing completely when it gets a string that isn't a valid URL - now records as "broken".
