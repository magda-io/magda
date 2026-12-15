# Managed Chat to Magda embedding

Runtime/client support for epic #4052. This browser plugin connects the Agent Workspace frame to its Magda host page. It does not own the Magda launcher, lifecycle, route context derivation, session identity storage or catalogue authorization; the web client does. It runs only when the frame URL carries `bridge=<nonce>` and the frame is embedded.

## DSH extension points used

The pinned DSH release is installed unmodified. The plugin uses extension points from the MAGDA fork ([magda-io/dsh-fork#42](https://github.com/magda-io/dsh-fork/pull/42)):

| Extension point | Use |
| --- | --- |
| `ctx.uiWorkspace.claimSelection()` | Claimed at apply. Native startup restoration never opens a Session, and the frame never reads or writes the persisted `dsh.sessions.current` value that same-origin frames share. Chat holds the claim for its lifetime. The full view releases it after the host's `init`: immediately without a handoff (native restoration runs), or after opening the handed-off Session. If the host never sends `init`, the claim is released after 10 seconds. |
| `ctx.layout.hideNavigation()` | Chat only: zero-width left column at every width, no sidebar occupant, sidebar toggles do nothing. |
| `conversation.hero.brand.title` / `conversation.hero.description` | Filled by `@magda/dsh-client-managed-profile` with the Chat to Magda title and the collapsed About help. |
| `ctx.conversation.addSubmissionPreparer()` | Chat only: attaches the page-context block to each submission (below). |
| `chatLinkResolver` service | Recognised catalogue links in Chat messages (below). |

Workspace management is configuration: `magda.cordis.patch.yml` sets `ui-workspace`'s `managedWorkspaces: true`, which removes adding and deleting Workspaces (including Mod+O).

## Protocol version 1

All messages have `{channel:"magda-agent-workspace",version:1,nonce,type}`. The nonce is the immutable iframe `bridge` query value, 16–128 ASCII letters/digits/underscore/hyphen. Both sides check the exact origin and source window and reject unknown properties.

Except `hello`, commands have a `requestId` of 1–128 ASCII letters/digits/underscore/hyphen. Session IDs use the same character set.

| Type | Additional fields | Result |
| --- | --- | --- |
| `hello` | none, no requestId | `ready` again; handles load/listener races |
| `init` | `basePath:string`, optional `sessionId:string` | `session`; the full view without identity returns `ack` and restores natively |
| `new-session` | none | chat only: `session` for a fresh native session |
| `open-session` | `sessionId:string` | chat only: `session` for that exact valid identity |
| `context` | `revision:nonnegative safe integer`, `context:null\|PageContext` | chat only: the answer to a `request-context`; `ack` with revision |

Events are `ready {mode}`, `session {requestId?,sessionId,busy}`, `ack {requestId,revision?}`, `error {requestId?,code,message}`, `navigate-catalogue {path,sessionId}` and `request-context {requestId,sessionId}`. The full view reports no Session changes after a handoff; the user's selection there is the Workspace's own.

Error codes:

- `session-unavailable`: the requested Session is missing, archived or outside the managed Workspace, or the chat could not be opened. The host forgets that Session; New Chat recovers.
- `workspace-not-ready`: the Workspace's sessions and workspaces did not arrive over its connection within 60 seconds. The chat is not lost: the host keeps it and can retry with a fresh frame, which opens a new connection. Runtimes before this code report the timeout as `session-unavailable`.
- `invalid-command`: the command was rejected (wrong mode, not initialized, invalid fields).

`basePath` is the trusted router basename (`""`, `"/catalogue"`, or slash-separated valid encoded path components without trailing slash), not a URL or an agent value.

`PageContext` permits only `datasetId`, `distributionId`, `organisationId`, `searchQuery`, `searchQueryFrom` and `pageUrl`. `searchQuery` is at most 256 characters; `searchQueryFrom` is `"search-box"` (the user entered this exact text in Magda's search box in this tab) or `"link"` (anything else, including a reload); it describes the text, not the navigation and requires non-empty `searchQuery`. IDs are bounded 512-character strings without control characters, `/`, `%`, `?`, `#` or `\`, and not `.` or `..`. A distribution requires a dataset; organisation, dataset and search contexts are exclusive. `pageUrl` must be the same-origin canonical catalogue URL under `basePath` and agree with the IDs or query.

## Page context

For each chat submission, the preparer asks the host for the committed page (`request-context`) and waits up to 5 seconds; a cancelled, timed-out or disposed request fails the submission, and the composer restores the draft. A page returns one text block, `<magda-page-context v="1">{json}</magda-page-context>`, with `<` escaped in the JSON; no page returns no block. DSH keeps the block out of the echo and the queue editor.

The Host plugin [`@magda/dsh-page-context`](../dsh-page-context/lib/page-context.js) removes the block in `agent/pre-step`, validates it again and, when the page differs from the latest snapshot on the model-visible surface, inserts a `magda-page-context` snapshot message after the user's message. The user's message stays exactly what the user typed. Invalid data is dropped and treated as no page.

Supported-page context reaches the configured model when the page changes, even when it is irrelevant to the request. Relevance guidance is not a transmission filter.

## Catalogue links

`chatLinkResolver.resolve(url)` recognises `/dataset/<encoded-id>`, `/dataset/<encoded-id>/distribution/<encoded-id>`, `/organisations/<encoded-id>`, `/search`, or `/search?q=<encoded-query>` (only `q`), and returns the absolute URL under the trusted basename. Mutation/admin/API routes, traversal, malformed encodings and other parameters are not recognised and keep DSH's default handling.

In chat, a plain click emits `navigate-catalogue` for the selected session; the parent router validates the path again and navigates. Modified clicks and the ordinary Workspace open the URL in a new tab.

## Tests

`yarn test` in the runtime directory runs `test-embed.mjs` (bridge, selection claims, preparer, link resolution, full-view behaviour) and `test-page-context.mjs` (Host plugin rules and wiring). They run the plugin in a VM with fake DSH services; browser qualification against a deployment is separate (`magda-web-client/test/README.md`).
