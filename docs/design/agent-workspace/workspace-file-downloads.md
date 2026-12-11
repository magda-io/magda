# Catalogue-native preservation of Agent Workspace outputs

- **Status:** open proposal for MAGDA v8; not implemented or security-qualified.
- **Scope:** catalogue-first preservation, agent guidance, DSH file actions, secure local file export, multi-output dataset creation and catalogue-native local development through `mgd`.
- **Tracking:** [Epic #4062](https://github.com/magda-io/magda/issues/4062), roadmap children #4063–#4067. The temporary-workspace wording refinement in #4055/#4060 is independent.
- **Related:** [Workspace architecture](../../docs/architecture/agent-workspace.md), [security and trust boundaries](../../docs/architecture/agent-workspace-security.md), [deployment](../../docs/agent-workspace-deployment.md) and [Workspace E2E tests](../../docs/e2e-test-cases/agent-workspace.md).
- **Source baseline:** Magda `next` at `06732d5500db62fc21d160bb40943c6c3c7208b0`; DSH runtime tag `magda/0.2.1-alpha.1/1.0.5`, commit `a32caf75031439f3a4804abbc321686ab602449f`. The proposal is based on source inspection, not a deployed prototype.

## 1. Motivation and scope

**Product principle: Agent Workspace is for working with data. Magda datasets are for preserving, managing, sharing and reusing data. File downloads are for interoperability.**

Rather than a general-purpose coding agent with catalogue access as an extra tool, Magda can offer a catalogue-native research and analysis environment. The user discovers authorised datasets, works with them in the private temporary workspace or a local development environment, then saves meaningful reviewed outputs back into the catalogue as durable data assets. Files remain necessary for scientific software, but local file copies need not be the primary system for managing data assets. The catalogue is the authoritative reference for preserved outputs, with access, metadata, provenance and distributions governed by existing Magda policy.

![Catalogue-native workflow: discover and analyse data, preserve related outputs in Magda, reuse via Agent Workspace or local mgd; local file export remains available](./_resources/catalogue-native-workflow.svg)

The original download requirement is retained as a complementary capability, not a competing destination. A user may need a chart for a slide, a report for external delivery, an export to another system or a personal one-off deliverable. Do not make download deliberately difficult, require catalogue publication, invoke a model or create a catalogue record merely to retrieve a file. Conversely, place the catalogue-native option at the point where users otherwise look for a download button, and explain its practical benefits.

The small #4060 copy refinement teaches users: **“Ask the agent to save important results as datasets in Magda before signing out.”** No new Save UI or download implementation is required to merge that PR.

### 1.1 Existing download motivation (retained)

Users can ask the agent to produce reports, charts, spreadsheets, scripts, data exports and other artifacts in their private Workspace. The DSH Workspace Files sidebar lets them browse and preview files, but it has no explicit per-file download action. A user should not have to publish a dataset to Magda, ask the LLM to encode a file, copy its contents manually or use an external transfer service to retrieve their work.

This is a fundamental v8 usability requirement, particularly for scientific and data-analysis workloads. Downloads save an existing file to the user's device; publication to the catalogue remains a separate, explicitly authorised operation. Downloads do not create catalogue records, change visibility, mutate source files or incur LLM calls. They are available for user-uploaded files as well as agent-generated files, including binary formats without a preview renderer.

**Download goals (retained)**

- Download an individual regular file directly from the Workspace Files tree.
- Make the same action available from file previews and agent chat deliverables so users do not need to navigate the tree to retrieve a result.
- Preserve original bytes and filename, handle failures clearly, and support users' existing browser download workflow.
- Support large scientific data files without unbounded runtime, proxy or browser memory consumption.
- Preserve the existing Workspace identity, access control, storage and sandbox boundaries.
- Keep the implementation reusable in DSH rather than coupling generic UI behaviour to Magda.

**Non-goals for the download increment alone:** publishing or sharing data (tracked separately under the epic), downloading other users' files, arbitrary server filesystem exports, permanent public links, external object storage, directory archives and batch downloads. These last two are candidates for later work. A local download is not a new data-access grant or a way to circumvent deployment data-export policy.

## 2. Proposed user experience

### 2A. Catalogue-first actions

![File tree and native preview mock-up: Save to Magda is the primary preservation action, with secondary download and existing native actions](./_resources/catalogue-save-actions.svg)

*Proposed combined experience, not an implemented screenshot. The Magda-specific action and generic Download are independently deliverable. Keep unavailable actions out of the UI until their implementations are qualified.*

**Save to Magda** is the preferred label (rather than Publish dataset): saving does not inherently mean public sharing. Place it in the file-tree context/overflow menu ahead of Download, and as a discoverable labelled action in the shared native preview toolbar where space allows. Contribute the same action to existing presented-file cards and applicable changed-file reviews; preserve native preview/open/reveal and path-copy behaviour. Example menu order: Open preview, Save to Magda (Preserve and reuse this file as a dataset), Download file, Copy file path. The download icon can remain a convenient secondary shortcut. Avoid nested interactive controls; support keyboard, touch, narrow preview-only and full workspace layouts. Keep the lite chatbot native right preview and session continuity. Do not require access to its hidden left file tree.

Clicking Save to Magda is an explicit user intent to prepare a save, not blanket authorisation to publish, overwrite or change permissions. Prefer a small managed action that prepares a draft request for the existing coding agent using the selected, validated Session/workspace/file coordinates; allow create new dataset or add to an existing authorised dataset. Investigate native draft/session action APIs and action slots before choosing the exact mechanism. If another turn is active or a draft exists, do not silently replace it or launch a concurrent writer; ask, queue with clear user control, or choose a suitable session. No inference just from browsing a file. Reuse existing agent workflows, not a second frontend dataset uploader. Show the files and destination, obtain required confirmations, explain the actual draft/published and access state, and report verified dataset links only after successful durable save. A partial operation must not be presented as success. See section 11 for authority and implementation details.

### 2B. Direct download surfaces (original design)

![Proposed Workspace Files sidebar, context menu, chat deliverable and preview download actions; hidden files preference](./_resources/workspace-file-downloads-mockup.svg)

*Original download-only engineering illustration retained for #4065, not the preferred final action hierarchy. The combined catalogue-first mock-up above supersedes it for placement of Save to Magda. File names, values and layout are examples.*

### 2.1 Workspace Files

- Clicking a folder still expands or collapses it. Clicking a file still opens the existing appropriate preview.
- A regular file has a Download icon on hover and keyboard focus, with an accessible label such as “Download results.csv”. On touch devices it must be discoverable without hover (e.g. an overflow action).
- A contextual menu can offer **Open preview**, **Download file** and **Copy file path**. Provide a keyboard-accessible menu trigger as well as right-click where supported. Copy path is a convenience, not a public link.
- Keep the row's preview action and download/menu buttons independent; no nested buttons or accidental preview activation when downloading.
- Show a pending state and prevent accidental duplicate transfers; make failure, cancellation, size-limit and retry behaviour clear. Do not report that a local file has been saved when the browser has merely started a download.
- Preserve the basename (including extension and Unicode); the browser manages the local destination and duplicate filenames. Do not require a supported preview type.
- Do not expose downloads on directories or other non-regular entries in the initial version. A file deleted or replaced between listing and clicking should fail cleanly or be explicitly re-resolved according to a documented policy.

### 2.2 Document preview

Add a Download action to the shared document preview toolbar, not each renderer independently. It downloads the original file, not the rendered HTML, a converted document, a screenshot or only the currently displayed text page. It should remain available when the preview format is unsupported or the preview itself cannot load because of a size limit, provided the underlying file is eligible for download.

### 2.3 Chat deliverables

Add Download to existing presented-file cards and, where appropriate, changed-file review actions. Preserve click-to-preview and native open/reveal actions. Use the card's authorised Session/file coordinates rather than trusting arbitrary model-generated URLs or ambiguous basenames. For a report or data file presented by an agent, a user can download it directly from the response.

The direct-download increment does not require automatically discovering every file created by shell/Python/R processes or changing the agent's prompt. Proactive catalogue preservation is a separate roadmap item (section 11). The tree remains the fallback for files not represented by existing deliverable events. A future improvement may investigate how agents explicitly present final artifacts.

### 2.4 Hidden files (related, independent improvement)

The tree currently displays runtime directories such as `.cache`, `.python`, `.R`, `.tmp` and `.venvs`. Hide dotfiles and dot-directories by default at every level and offer a discoverable **Show hidden files** preference. Ordinary user data and outputs remain prominent. Advanced users can opt in to inspect runtime files (and project configuration such as `.gitignore`).

This is a presentation preference, **not an authorisation boundary** or a substitute for protecting credentials. Choose an appropriate per-user/local preference persistence scope; preserve expanded-state and refresh behaviour. Consider listing truncation: filtering a capped response may hide otherwise useful files, so do not imply the listing is complete. Keep this change independently reviewable and do not block core downloads on it.

## 3. Existing implementation and reuse opportunities

The [runtime Dockerfile](../../../magda-agent-runtime/Dockerfile) pins a release archive of the DSH fork; Magda's [AgentWorkspacePage](../../../magda-web-client/src/Components/Settings/AgentWorkspacePage.tsx) embeds DSH in an iframe. The DSH client owns the file tree, preview and deliverable surfaces.

The following DSH references are pinned to the runtime commit above:

| Existing code | Relevance |
| --- | --- |
| [ui-sidebar-files / FilesBody.tsx](https://github.com/magda-io/dsh-fork/blob/a32caf75031439f3a4804abbc321686ab602449f/packages/client/ui-sidebar-files/src/client/FilesBody.tsx) | File rows open a resource; directories toggle; other entries are inert. The current action slot is at the tree header, not at each file row. |
| [ui-sidebar-files / face.ts](https://github.com/magda-io/dsh-fork/blob/a32caf75031439f3a4804abbc321686ab602449f/packages/client/ui-sidebar-files/src/client/face.ts) and [index.ts](https://github.com/magda-io/dsh-fork/blob/a32caf75031439f3a4804abbc321686ab602449f/packages/client/ui-sidebar-files/src/client/index.ts) | Injected asynchronous business face, Session-scoped store, directory watch and list Remote wiring. Extend this style rather than embedding host calls in tree rendering. |
| [api-workspace-files](https://github.com/magda-io/dsh-fork/tree/a32caf75031439f3a4804abbc321686ab602449f/packages/api/workspace-files) | Existing Session-addressed binary and metadata APIs. |
| [ui-sidebar-documentpreview / index.ts](https://github.com/magda-io/dsh-fork/blob/a32caf75031439f3a4804abbc321686ab602449f/packages/client/ui-sidebar-documentpreview/src/client/index.ts) | Already uses `readBytes` for document content and exposes document action slots. |
| [ImageBody.tsx](https://github.com/magda-io/dsh-fork/blob/a32caf75031439f3a4804abbc321686ab602449f/packages/client/ui-sidebar-documentpreview/src/client/image/ImageBody.tsx) | Existing browser Blob/object URL creation and disposal pattern. |
| [PresentedFileCard.tsx](https://github.com/magda-io/dsh-fork/blob/a32caf75031439f3a4804abbc321686ab602449f/packages/client/ui-deliverables/src/client/PresentedFileCard.tsx) and [file-actions.ts](https://github.com/magda-io/dsh-fork/blob/a32caf75031439f3a4804abbc321686ab602449f/packages/client/ui-deliverables/src/client/file-actions.ts) | Existing delivery cards and action contribution slots. Current native action contract carries authorised Session event coordinates; assess whether to extend it or introduce a separate reusable download action. |
| [Magda Agent Manager runtimeProxy.ts](../../../magda-agent-manager/src/runtimeProxy.ts) | Validates Workspace identity, resolves the caller's sandbox and pipes upstream HTTP responses. Long-lived WebSocket/SSE responses already have revocation tracking. |

The existing workspaceFiles Remote provides:

| Operation | Purpose |
| --- | --- |
| `list(sessionId, path, signal)` | List a directory |
| `stat(sessionId, path, signal)` | Metadata including version and size if known |
| `read(sessionId, path, range, signal)` | Paginated UTF-8 text |
| `readBytes(sessionId, path, options, signal)` | Complete binary bytes or a bounded byte window |
| `changes(sessionId, path, signal)` | Observe file or directory changes |

`readBytes` returns raw binary via multipart transport as a Uint8Array rather than Base64. Passing an empty options object requests the complete file; a range requests a bounded byte window. Default caps documented in the pinned [workspace-files README](https://github.com/magda-io/dsh-fork/blob/a32caf75031439f3a4804abbc321686ab602449f/packages/api/workspace-files/README.md) are 32 MiB for a complete file (`maxFileBytes`) and 2 MiB per byte window (`maxBytes`). Verify effective configuration at runtime rather than hard-coding the defaults.

**Important distinction:** directory listing is workspace-contained; existing file reads and file watches use the composed filesystem's read authority and are not necessarily workspace-contained. Final symlinks and non-regular files are rejected for file reads, but this alone does not establish containment through ancestor symlinks or concurrent path changes. See section 6.

## 4. First implementation: existing binary Remote and browser download

Prefer this small increment if the existing read authority is acceptable for the file surfaces and the security review confirms the required scope; otherwise introduce a narrowly scoped host export operation before exposing the relevant actions.

```mermaid
flowchart TD
    A[User clicks Download in DSH] --> B[Shared client download action]
    B --> C["workspaceFiles.readBytes (Session, path)"]
    C --> D[Magda Gateway and Agent Manager]
    D --> E[Authenticated user's DSH sandbox]
    E --> F[Workspace filesystem on PVC]
    F --> G[Binary response through existing proxy]
    G --> H[Browser Blob and download]
```

1. Resolve the file and Session using existing resource/event coordinates; verify that the UI action refers to an eligible file. Apply the server-side scope requirements in section 6 where applicable.
2. Optionally use metadata to provide a useful size-limit explanation before reading. Request the entire file through the authenticated Remote, with cancellation.
3. On success create an application/octet-stream Blob from the returned bytes; create an object URL; initiate a browser download using an anchor with a sanitised basename and the download attribute.
4. Revoke the URL after the browser has had a chance to consume it, including cleanup on error/unmount as appropriate. Report typed errors and never save a truncated response as a successful file.

Illustrative client pseudocode (not a production patch; error presentation and lifetimes follow DSH conventions):

```typescript
async function downloadFile(remote, sessionId, path, signal) {
    const result = await remote.workspaceFiles.readBytes(
        sessionId, path, {}, signal
    );
    if (!result.ok) {
        return showDownloadFailure(result);
    }
    if (signal.aborted) return;

    const url = URL.createObjectURL(
        new Blob([result.value.data], { type: "application/octet-stream" })
    );
    try {
        const link = document.createElement("a");
        link.href = url;
        link.download = safeBasename(path);
        document.body.appendChild(link);
        try {
            link.click();
        } finally {
            link.remove();
        }
    } finally {
        scheduleObjectUrlCleanup(url);
    }
}
```

Prefer a reusable, testable browser action/service with an injected Remote and explicit lifetime, rather than duplicating the Blob logic across the three surfaces. Use the existing DSH slot/registration mechanisms where practical; the tree may need a new per-file slot or a small direct change to its generic component. Localise labels in the existing dictionaries. Verify that asynchronous download initiation from the embedded iframe works in supported browsers, including Safari, and that actual browser sandbox/CSP settings permit the required operation without unnecessary relaxation.

**Benefits:** no new Magda REST API, Kubernetes service/container, persistent storage, temporary object store, signed links, LLM calls or token consumption for ordinary files. Original binary formats work even when no viewer exists. Existing authenticated Workspace routing remains in use.

## 5. Larger files: native streaming download

The complete-file API is designed for previews and small binary reads, not arbitrarily large scientific exports (CSV, Parquet, GeoTIFF, NetCDF or ZIP). Increasing the 32 MiB cap to 1 GiB is not an appropriate general solution: full-file buffers can put significant pressure on DSH, the browser and constrained Workspace pods.

| Approach | Trade-off | Recommendation |
| --- | --- | --- |
| Complete `readBytes` + Blob | Small change; bounded by configured cap; buffers complete file | Initial increment |
| Repeated range reads + Blob | Bypasses the complete-file cap using bounded windows; still accumulates the whole result in browser memory and must handle concurrent changes | Optional interim solution, not unlimited |
| Native HTTP streaming download | Requires a route and browser-authentication integration; bounded memory with backpressure | Target for large files |

For any range-based approach, enforce a separate overall size/concurrency cap, validate offsets and EOF, cancel promptly and check file version/size across reads. DSH's read metadata is not a transactional snapshot; version comparison alone cannot prove consistency against concurrent writes. Do not silently assemble a mixed-version file. Browser filesystem streaming APIs may be considered an optional enhancement but are not a cross-browser prerequisite.

### 5.1 Proposed streaming contract

A possible DSH endpoint (illustrative URL, not an existing API):

```http
GET /api/workspace/files/download?sessionId=...&path=...
```

Use the Session-derived workspace and the authenticated request, never a client-chosen sandbox, user ID or host path. Stream the original regular file using the filesystem abstraction or a securely opened descriptor, with backpressure and cancellation; avoid loading the complete file or staging a second copy on disk.

Example response:

```http
Content-Type: application/octet-stream
Content-Disposition: attachment; filename="results.csv"
Content-Length: 104857600
Cache-Control: private, no-store
X-Content-Type-Options: nosniff
```

Use properly escaped ASCII fallback and RFC 6266/5987-compatible UTF-8 filename encoding. Set Content-Length only when accurate for the chosen representation and consistent with the open file. For modified files choose and document a stable snapshot/open-handle or failure policy; if transfer integrity cannot be guaranteed, abort rather than returning false success. HTTP Range/resume support can be deferred, or added with correct validator and 206/416 semantics.

### 5.2 Authentication and delivery

Agent Manager's existing HTTP forwarding uses `upstreamResponse.pipe(res)`, so a streaming response should fit the architecture; this is not proof the full Gateway/ingress path supports the desired limits. Manager obtains trusted `X-Magda-Session` context and selects the caller's Workspace; DSH launch credentials are exchanged server-side. A normal browser anchor navigation cannot set arbitrary request headers. Verify how Gateway supplies trusted identity for a native same-origin download, including iframe behaviour and DSH session authority, before choosing an endpoint and URL scheme.

Prefer the existing cookie/Gateway identity flow if it works. If an authenticated preparation request and short-lived download ticket are needed, bind the ticket to the authorised user, Workspace instance, Session and specific file; expire it promptly, prevent unintended replay, and re-authorise at redemption. Avoid reusable bearer credentials in query strings, chat, referrers or logs. Do not bypass existing Host/Origin, CSRF (where applicable), or same-origin policy. Do not expose a sandbox port directly.

### 5.3 Workspace lifetime and proxy behaviour

- An active transfer should count as bounded meaningful Workspace activity, independently of LLM turns, so idle reclamation does not kill an ongoing download. Renew only while a live transfer makes progress; release on completion, abort, failure or a configured deadline. A stalled browser or abandoned connection must not hold a Workspace open indefinitely.
- On access revocation, logout, explicit termination/reset or sandbox replacement, close applicable downloads and clean up resources. Extend Manager's existing stream tracking if necessary (it currently explicitly tracks WebSocket and SSE streams; ordinary HTTP downloads must be assessed separately).
- Test Gateway, Agent Manager and both supported ingress configurations (including F5 and ingress-nginx where applicable): buffering, response headers, compression, request/response idle timeout, slow clients, disconnect propagation and partial response failures. Preserve streaming backpressure all the way to the browser.
- Bound concurrent exports, maximum transfer duration and size according to deployment needs; expose operational limits only where justified. Record resource use in realistic constrained pods. Do not confuse upload limits, preview caps and download limits.

The implementer may choose the streaming route as the first implementation if it is simpler and adequately qualified; preserve the same UX and security requirements either way.

## 6. Security and trust boundaries

The [existing security model](../../docs/architecture/agent-workspace-security.md) remains authoritative: the authenticated Magda user, not the request body, determines the per-installation/user sandbox. The agent executes untrusted code with the user's deliberately delegated credential. Download functionality must not grant authority beyond the user's own Workspace or introduce a new cross-user access path.

- **Authentication and ownership:** use existing Gateway/Manager identity and `agentWorkspace/access`; bind Session and file to the authorised sandbox. Reject unauthenticated, revoked, cross-user, stale or arbitrary sandbox/session selectors. Revalidate long-lived transfers according to existing lifecycle/revocation policy.
- **Path containment:** for any new dedicated download endpoint, resolve relative paths on the server under the authorised workspace root and reject traversal, absolute paths outside it, encoded traversal, NULs, final or ancestor symlink escapes, directory/device/socket/FIFO and other non-regular targets. Use a race-resistant open/check strategy appropriate to the backend, not only a lexical prefix check or check-then-open realpath. Review hard-link and mount-boundary semantics where relevant. Do not silently widen the broader existing DSH read API.
- **Initial client path:** reusing readBytes adds UI convenience, not a new host privilege, but client-side filtering is not a security boundary. Tree actions are scoped to listed workspace entries; preview and chat references can be broader. Decide and test the allowed export scope on the host where restriction is required. Do not expose protected runtime credentials or non-workspace files merely because a preview or model reference names them. If existing readBytes cannot enforce the agreed export scope, implement a dedicated bounded export operation or defer those surfaces pending it. Do not globally change unrelated DSH read semantics without reviewing compatibility.
- **Untrusted contents:** use attachment delivery (not inline executable navigation) for HTML/SVG and other active content. Use a safe basename and robust header encoding. Browser Blob downloads should not render untrusted bytes as a document. Prevent XSS, filename/header injection and unsafe object URL reuse.
- **Data handling:** prevent shared-cache reuse, avoid logging tokens or sensitive filenames/paths unnecessarily and follow deployment export restrictions. The user explicitly initiates the download; the agent cannot trigger unsolicited browser downloads by writing a file or emitting prose. No public sharing or cross-user URL mechanism is implied.
- **Abuse and lifecycle:** rate/concurrency limits where needed, bounded memory, cancellation, timeout and access revocation. A download cannot bypass the existing Workspace reset/termination or sandbox isolation policy. No new sandbox network permissions, cluster privileges or provider credentials should be required.

This is an application-level proposal; it does not resolve or waive cloud runtime/network isolation qualification.

## 7. Component ownership and integration

| Component | Proposed responsibility |
| --- | --- |
| DSH `ui-sidebar-files` | Per-file action, context/overflow menu, separate hidden-files preference |
| DSH `ui-sidebar-documentpreview` | Shared preview action, including unsupported previews |
| DSH `ui-deliverables` | Download action for presented files / applicable changed-file reviews |
| DSH shared client action and `api-workspace-files` | Reusable download orchestration; existing binary RPC or scoped/streaming endpoint as needed |
| Magda Agent Manager / Gateway | Verify authentication, streaming, cancellation, timeouts, revocation and lifecycle; minimal changes if required |
| Magda Agent Runtime | Adopt updated DSH fork release and verify both architectures |
| Magda Web Client | Likely unchanged for first increment; adjust only if embedding/authentication compatibility requires it |

Implement primarily in [magda-io/dsh-fork](https://github.com/magda-io/dsh-fork), using existing extension/slot seams where practical, rather than patching or overlaying DSH's iframe DOM from Magda. Generic file download is a candidate for upstream contribution; do not block Magda on upstream acceptance. Follow the fork's release and pinned archive verification conventions: update the tag, source SHA and both architecture checksums together as required in the [runtime Dockerfile](../../../magda-agent-runtime/Dockerfile). Reconcile the maintained architecture, user guide, release notes and E2E tests after implementation, and archive/remove this proposal as appropriate.

## 8. Direct-download implementation stages (#4065)

| Stage | Scope | Priority |
| --- | --- | --- |
| 1 | Individual files from Workspace Files; existing bounded binary API or appropriately scoped export API | High |
| 2 | Shared action in document previews and chat deliverables | High |
| 3 | True large-file streaming, authentication, activity and resource qualification | High for data-intensive workloads |
| 4 | Multi-select and directory ZIP downloads | Medium / follow-up |
| 5 | Hide/show hidden files | Medium / independent follow-up |

Stages 1 and 2 can share a PR and download action, provided the export scope is agreed. Stage 3 may be brought forward if expected v8 workloads require it or the streaming route is a better overall solution. Stage 4 needs separate design for archive path safety, symlink policy, deterministic relative names, file count/size caps, compression CPU, cancellation and avoidance of unintended hidden/runtime directories. Stage 5 is independent and can be shipped earlier.

The proposed release target is v8: at minimum a safe, reliable individual-file download should be present before general release. Large-file support is important for scientific data users; decide its release gate using representative workloads and measured constraints. These are proposed priorities, not fixed implementation commitments.

## 9. Acceptance and test plan

**DSH unit/component tests**

- Existing tree navigation, expansion, watch/refresh and preview behaviour unchanged. File-only download buttons are keyboard accessible and touch-discoverable; actions do not activate the preview row; labels/locales correct.
- Same action in preview (including unpreviewable file) and existing delivered-file card with correct Session coordinates. An ambiguous or unauthorised reference cannot download an unrelated file.
- Compare original and downloaded bytes for text (including final newlines), empty files, CSV, PNG, PDF, DOCX/XLSX, scripts and an unrecognised binary format. Check spaces, Unicode and special characters in filenames.
- Exercise pending/double click, cancellation, file deletion, unsupported type, size-limit, aborted/truncated transport and typed error states. Verify cleanup of object URLs, resources and listeners.
- Verify hidden-file default and toggle at nested levels, preference behaviour and refresh/truncation; ensure this is not relied upon for authorisation.

**Host and integration security tests**

- Positive test for the user's regular files; negative tests for unauthenticated requests, revoked permission, another user's workspace/session, stale instance, malformed path, traversal, symlink/ancestor escapes and non-regular files. Test concurrent file changes and race resistance. Assert attachment headers and cache controls.
- Test browser downloads through a deployed Magda Gateway/Manager and embedded DSH, not merely a standalone DSH fixture. Cover supported Chromium, Firefox and Safari behaviour and actual deployment CSP/iframe policy.
- Re-test logout, idle reclamation, explicit reset/termination and sandbox replacement; active downloads renew only bounded activity, revocation cancels them, client disconnect releases resources promptly. No orphan file handles, hung requests or lingering Workspace activity.
- Ensure ordinary catalogue and skill publication behaviour and permissions are unchanged.

**Large-file qualification (stage 3)**

- Test below, at and above effective preview/read caps and representative scientific files (e.g. 100 MiB and 1 GiB where deployment storage/limits allow). Compare hashes, peak RSS in sandbox, Manager and browser where measurable, transfer duration, slow network and concurrent transfers.
- Verify end-to-end streaming rather than hidden buffering, with both ingress options as applicable; test proxy timeout, disconnect, cancellation, corruption/truncation detection, and Range/resume only if implemented.
- Test on minikube and representative production-like GKE/gVisor deployment; document effective limits, resource constraints and any deployment-specific exceptions. This is not a substitute for separate cloud security qualification.

## 10. Decisions to confirm during implementation

1. Whether initial download surfaces can safely reuse the existing read authority or need a dedicated server-enforced workspace-only export operation immediately.
2. Whether to deliver native streaming in the initial PR, and what measured size/concurrency limits and activity policy are appropriate.
3. Whether to use existing action slots, add a generic per-file slot, or make small direct DSH UI changes; keep a reusable shared implementation and upstreamability.
4. Native browser authentication and transfer lifetime semantics, including revocation and file mutation during transfer.
5. Persistence and placement of the hidden-files preference and whether batch/ZIP work merits a separate issue.

The design intentionally leaves these choices open to the implementer based on source findings and qualification. No runtime code or deployment configuration is changed by this document.

## 11. Catalogue-native preservation design

### 11.1 Proactive guidance after meaningful deliverables (#4063)

![Agent presents an analysis CSV, report and script, then offers to save them together as a Magda dataset](./_resources/catalogue-save-offer.svg)

At completion of a substantial analysis, research deliverable or other useful collection of outputs, the agent understands more than the file tree: the original task, source data, generated artifacts and methodology. It should make an optional offer, for example: “Would you like me to save these results together as a Magda dataset so you can access and reuse them in future work?” Native question/approval cards are a suitable existing interaction where supported; concise prose is also acceptable. Offer after meaningful deliverables, not every intermediate file, cache, log or Q&A. Respect a user's explicit save/no-save request, avoid repeated prompts and unnecessary model calls. Do not interrupt unfinished work or automatically upload anything. No implicit publish on logout, suspend, task completion or download.

Use the existing [mgd core skill](../../../packages/mgd/skills/SKILL.md), [authoring guidance](../../../packages/mgd/skills/authoring.md), [dataset elicitation](../../../packages/mgd/skills/dataset-elicitation.md), [publisher guidance](../../../packages/mgd/skills/publisher.md) and [managed catalogue guidance](../../../magda-agent-runtime/dsh-catalogue-guidance/lib/index.js). The existing CLI supports draft creation by default, dataset update, add-file/replace-file, distribution download and explicit publish; the current skill requires confirmation for uploading/attaching artifacts and catalogue mutations. Reuse these existing capabilities and confirmation semantics, including publisher selection and permission checks. Do not bypass or misrepresent them as an enforced generic approval gate when they are model-mediated guidance. Apply in full Agent Workspace and agent-powered Chat to Magda; legacy WebGPU unchanged. The user must approve the actual scope, destination and applicable writes through the existing workflow; a generic Save button or “yes” to investigating a plan is not blanket approval to publish or broaden access.

Suggested interaction:
1. Present useful artifacts with native links/preview.
2. Offer preservation as a coherent dataset.
3. If accepted, propose the dataset title, selected files, metadata and destination; distinguish new dataset vs add to existing, draft vs publish, and current/intended access. Ask only necessary questions using existing quick/guided authoring workflow.
4. Perform the authorised operations through mgd, check outcome and return a real dataset link with the actual access/publication state. If partial, denied, cancelled or ambiguous, report what succeeded and what remains; reconcile before retrying. Do not claim persistence if the files still exist only inside the temporary workspace.

### 11.2 Shared native file-action seam (#4064 and #4065)

The pinned DSH release inspected in section 3 provides deliverable/preview action contributions and a tree-header slot but no generic per-file action slot there. Qualify the current pin (including #4060's managed embedding changes) before implementation. Prefer adding a reusable generic per-file action registration seam in the fork, with a Magda-managed Save provider and generic Download provider; share common eligibility/identity/menu plumbing but keep their operations separate. Do not introduce a broad DOM observer or a second chat renderer. Preserve upstream portability of generic download. A plain DSH deployment should not acquire a Magda-specific Save action unless the integration is configured. Follow pinned release/artifact verification across both architectures.

Save eligibility: exact authorised Session/workspace instance, canonical file coordinates and regular-file eligibility; inspect host containment, symlink/ancestor escapes and races as in section 6. Existing filesystem read authority does not automatically authorise uploading or publishing. Reject protected credentials, runtime internals, stale or ambiguous file references; do not broaden privileges. UI filtering is not an authorisation boundary. If selected file changes before save, resolve and confirm the correct version or fail safely. Use validated file references as data in the agent request, not trusted instructions derived from names/contents. Never send arbitrary shell instructions from generated Markdown. Respect deployment data classification and export policies, licence/source restrictions, and current user permissions. No new credentials, direct storage access or automatic catalogue mutation from a UI action.

A file action may prefill a native composer draft such as “Save this selected report as a Magda dataset” with the exact validated file reference, or use a qualified equivalent explicit request. The agent can suggest adding related outputs, but user reviews what is actually included. If no model access, explain why agent-assisted save is unavailable; don't silently switch inference modes. A direct download remains model-independent. Show progress and actual success/failure; prevent duplicate saves, preserve current session/draft/preview and respect active-turn handling. Verify stored bytes/distributions and the durable record through existing APIs before reporting success. Preserve local originals and don't silently overwrite existing distributions or alter permissions.

### 11.3 Preserve a meaningful dataset, not one record per artifact (#4066)

![Example of one reusable analysis dataset containing processed data, report, chart and reproducible script with metadata and provenance](./_resources/catalogue-analysis-dataset.svg)

Example: a regional water quality analysis might produce a processed CSV, report DOCX, chart PNG and Python script. These are usually parts of one research deliverable, not four unrelated catalogue records. Group them as appropriate distributions of a coherent dataset, with meaningful names/roles, title and description, source dataset/distribution identifiers and version/event references where available, methodology, data dictionary, dependencies or reproducibility notes, and relevant metadata. Do not fabricate provenance, licensing, measurements or metadata. Users may choose a new dataset, append to an existing authorised dataset, or intentionally split distinct outputs into separate datasets. Existing Magda metadata/Data Understanding features should be used where appropriate, not invented as a new schema requirement.

Investigate multi-file selection in the tree and/or an explicit task-output review manifest, reusing native selection/action seams if supported. Show candidate file paths, sizes and roles; let the user include/exclude and review the final scope. Never silently scan and publish all files, hidden/runtime content, secrets or irrelevant intermediates. A selection is not automatic upload approval. Batch catalogue preservation is distinct from multi-file ZIP export: group distributions without requiring a local archive. Existing create/add/replace/publish commands may involve multiple writes, not an atomic transaction. Handle partial success, retries, duplication, changing file versions and cancelled approvals honestly. Link verified saved data and show how to reuse it in a fresh workspace. Where helpful, capture reusable methods as Agent Skills under their existing separate approval model; a dataset is not a replacement for a reusable skill.

### 11.4 Local catalogue-native workflow through mgd (#4067)

Agent Workspace and local Python/R, VS Code or other coding agents should work against the same catalogue references. Existing mgd search/get, distribution retrieval and create/upload/update/publish operations are the initial path; provide a concrete example of retrieving an authorised dataset/distribution by ID, materialising working files for local tools, then saving reviewed outputs back to Magda and reusing the result from a fresh workspace. The user should not have to manually track which copy is authoritative.

Explore stable dataset/distribution references (including version/event IDs where supported), explicit materialisation locations, cache reuse/invalidation, integrity checks, portable manifests/project recipes, provenance and convenient output registration. Inspect actual CLI contracts and representative workflows before deciding whether a new command/cache abstraction is justified. Distinguish current functionality from proposed improvements; do not promise a virtual filesystem, zero materialised files, immutable snapshots without actual version support, or transparent offline access. Bound local caches, document removal/refresh and sensitive-data retention, respect auth/revocation/export policy and do not persist plaintext tokens or silently upload/overwrite. Start with documentation and small CLI improvements; split more substantial work after discovery.

### 11.5 Product roadmap and sequencing

| Roadmap stage | Scope | Tracking | Suggested sequencing |
| --- | --- | --- | --- |
| 1 | Temporary-workspace wording recommends saving as datasets | #4060 / #4055 | Independent, finish now |
| 2 | Proactive agent guidance after meaningful deliverables | #4063 | Small initial increment |
| 3 | First-class Save to Magda file/preview/artifact actions | #4064 | Coordinate shared DSH action seam |
| 4 | Direct file downloads and large-file qualification | #4065 | Original requirements in sections 2B–10; can run in parallel |
| 5 | Multi-file selection and intelligent dataset grouping | #4066 | Builds on guidance and Save actions |
| 6 | Catalogue-native local development through mgd | #4067 | Longer-term discovery and incremental delivery |

Parent epic #4062. This table is the product roadmap; section 8 remains the internal download engineering sequence. Preserve the original safe individual-file export v8 release target (large-file gating informed by workload/resource measurements). Do not make all broader roadmap stages release prerequisites or delay #4060. Hidden-files visibility and ZIP export remain independent follow-ups as originally proposed. Decisions about components, slots, confirmation UI and local CLI features are intentionally open to implementing engineers based on actual source and qualification.

### 11.6 Additional acceptance and qualification

- Agent guidance: representative substantial deliverable, intermediate files, unrelated question, explicit save/no-save, permissions denied, partial writes, multi-output task; no unsolicited catalogue writes or repeated offers. Real-model evidence is representative, not a guarantee of model compliance.
- Native Save action: tree, previews (including eligible unsupported files) and presented artifacts; keyboard/touch, narrow/fullscreen, duplicate names, stale refs, changing files, permission loss, active turn, unsent draft, session identity and no unintended iframe reload or lifecycle writes. Verify draft/confirmation, new/existing dataset selection, actual published/draft access status and accurate links.
- Multi-file preservation: review candidate manifest, exclude unrelated/hidden files, compare saved distribution bytes and metadata, verify provenance where known, handle partial outcomes/cancel/retry; retrieve the result in a fresh workspace.
- Download: preserve section 9's full test plan; no model calls or catalogue mutation, independent from Save; verify action placement and existing preview behaviour.
- Local workflow: demonstrate authorised retrieval, explicit refresh/integrity/version semantics where supported, reviewed output registration and subsequent reuse, with correct auth/cache cleanup and no hidden uploads.
- Maintain user guide, deployment/security and architecture documentation, release notes, bundled mgd guidance and E2E evidence. Update the maintained docs when implemented and archive/reconcile this proposal. Use generic illustrative datasets, not real sensitive data.

The success measure is not number of files uploaded or datasets created. It is that users can preserve meaningful work, find and reuse it later, and collaborate under appropriate access policy, while still having a reliable escape hatch for interoperability. No telemetry or automatic publishing requirement is introduced.

