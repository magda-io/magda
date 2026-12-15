# Using Agent Workspace and Agent Skills

**Availability:** Agent Workspace and cross-user Agent Skills are implemented on MAGDA's **`next` development branch**, not necessarily in the latest released version. Your deployment must enable the feature and grant the relevant roles. See the [architecture overview](./architecture/agent-workspace.md) and [operator guide](./agent-workspace-deployment.md) for configuration and deployment safety.

## Understand the three kinds of skills

- **Built-in runtime skills** (for example `magda-mgd`, `capture-workflow`, `python-dependencies`, `r-dependencies`, `office-docx`, `office-pptx`, `office-xlsx`) are installed with the Agent Runtime image. They help the agent discover MAGDA operations and safe procedures; they are not user publications.
- **Your user skills** are reviewed Markdown instructions and decision rules that you explicitly publish to the Registry-backed skill catalogue. They are visible and writable according to your MAGDA permissions.
- **Shared skills** are other users' readable publications. **Sharing is not installation**: you must explicitly install an eligible shared source into your own skill set; you do not inherit the publisher's dataset or model permissions.

## Open a Workspace

1. Sign in to a deployment where `global.agentWorkspace.enabled` is true and your account has `agentWorkspace/access` (the assignable **Agent Workspace Users** role is a common choice).
2. Under **Settings → Agent Workspace → Open Workspace**, start or resume your Workspace. Each user has one current Sandbox per MAGDA installation but can have multiple DSH conversations within it.
3. Ask a natural task such as "Find the relevant datasets and help me reconcile this month's figures." You do **not** have to mention `mgd` or the catalogue: if the data you refer to isn't already in the Workspace, the agent searches your MAGDA catalogue first. It asks you to choose if several datasets match, and tells you if it finds none before asking for an upload or looking elsewhere.
4. Review assumptions, data provenance, outputs and changes. User-scoped MAGDA authorization still controls every dataset request. Treat agent-generated code and results as work to verify, not as guaranteed correct.

To get more room, select **Full screen** in the Workspace toolbar. The Workspace then fills the browser window, without MAGDA's header, Settings navigation and footer; your conversation and any running task carry on as they were. Select **Exit full screen** to return to the normal layout. The page also returns to it by itself when the Workspace is suspended or stops being ready.

The Workspace keeps local files and DSH session history across browser refresh, suspend/resume and Pod replacement as long as its PVC remains. **Reset, terminate and logout deliberately destroy** its local Workspace, including local files, session history and unpublished local drafts. Ask the agent to save important results as datasets in Magda before cleanup, using existing authorised catalogue creation/publication and file-upload operations. Review and confirm the changes and choose appropriate access settings; saving a dataset does not necessarily make it public.

## Chat to Magda and your shared Workspace

Your deployment may opt in to Agent Workspace-backed **Chat to Magda** on catalogue pages. It is distinct from the default browser-local WebGPU/WebLLM chatbot: it needs your signed-in Workspace/model permissions and sends work to the deployment-configured model provider, which may be remote or self-hosted. Processing is not necessarily confined to Magda. Provider inference charges and workspace resource costs may apply. It does not need the WebLLM Chrome extension. Ask your operator about approved data, provider processing/retention, logging and usage charges before submitting sensitive material.

The **Chat to Magda** button sits at the bottom right of the home, search, organisation, dataset, distribution and content pages. It appears only when you are signed in with Agent Workspace access. When you are signed out, the same place shows **Sign in to Chat to Magda**, unless your deployment turned it off: after signing in you return to the page you were on, and if your account can't use Chat to Magda a page says whether it lacks Agent Workspace access or LLM model access, so you know what to ask your administrator for. It never opens the chat by itself; click **Chat to Magda** when you are ready.

Click **Chat to Magda** to open the drawer and prepare the assistant. That click requests preparation once: an absent Workspace starts automatically, a suspended Workspace resumes automatically, and a ready Workspace is reused without a lifecycle write. Watch the preparation/resume progress; you do not need a second Start/Resume click. If startup/resume is already in progress, the drawer observes it rather than starting another operation. If the Workspace is already suspending on that initial open, it waits for confirmed suspension and resumes once if the opening request is still valid. Visiting a catalogue page or merely showing its launcher does not prepare a Workspace. Opening alone never sends a prompt or starts inference.

This is **not automatic keepalive**. If the Workspace suspends or becomes absent later while the same drawer remains open, use the visible **Resume conversation** or Start action deliberately. Polling, returning to a tab, page navigation, resizing and fullscreen changes do not restart it. Errors, denied/revoked access and destructive cleanup stop pending preparation; use the displayed recovery action rather than expecting automatic retries or recreation. A genuine close followed by a new launcher click requests preparation anew and restores your remembered chat when it still exists. Closing during preparation does not guarantee cancellation of a start/resume request already sent. The ordinary **Settings → Agent Workspace** controls described above remain manual.

Preparation and recovery use one centered state-specific heading, a blue indeterminate Loader while work is genuinely underway, or an appropriate pause/error icon and explicit recovery action. Resuming explains that saved conversations and files are being restored. Pausing and removing a Workspace are described accurately rather than as startup; progress does not invent percentages or an ETA. A secondary **About Magda Agent Workspace** information Message introduces context-aware assistance, the shared workspace, automatic idle pause with explicit later resumption, and temporary workspace retention. It is feature guidance, not a repeated processing/cost warning. Useful errors, model-access and skill-sync warnings remain available; a temporary status-check warning does not discard an otherwise usable conversation. Review the [opening/recovery policy](<./agent-workspace-deployment/chat-to-magda.md#one-time-opening-preparation-not-automatic-keepalive>) if preparation cannot complete.

The compact drawer header has no separate visible title row: **Open in Agent Workspace**, **+ New Chat**, Full screen/Exit full screen and close share one row at the normal desktop width, adapting or wrapping on narrow screens. The dialog is still named **Chat to Magda** for assistive technology. A blank chat shows the Magda M mark, **Chat to Magda** and **Powered by Magda Agent Workspace**. Its **About Magda Agent Workspace** help is collapsed by default and keyboard-accessible; every explanatory paragraph is inside that optional disclosure, with no standalone context or cost sentence outside it. Expand it to read:

- **Context-aware assistance:** Chat to Magda is aware of the catalogue page you're viewing, allowing it to provide more relevant answers.
- **Shared workspace:** Continue your conversations and access your files in Magda Agent Workspace.
- **Automatic pause and resume:** Your workspace pauses after inactivity. Resume to continue your saved conversations and work.
- **Temporary workspace:** Signing out removes your workspace, including its conversations and local files. Ask the agent to save important results as datasets in Magda before signing out.

Here, **save** means using the existing authorised catalogue dataset creation/publication and file-upload operations, with your confirmation and appropriate access settings—not simply creating another local workspace file. A dataset need not be public; review who should be able to access the results. General downloads of generated workspace files are **not currently implemented** ([#4062](https://github.com/magda-io/magda/issues/4062)); existing catalogue dataset/distribution downloads and Agent Skill ZIP downloads are separate supported features. This wording adds no new preservation action or file-export UI. The context feature applies to supported catalogue pages, not universal page coverage or guaranteed model correctness. An active conversation keeps its native title, Chat/Trajectory, composer, mode selection, attachments and right preview. Ordinary Settings Workspace keeps its existing **Agent Workspace** welcome, labels and navigation; the toolbar action remains **Open in Agent Workspace**.

The drawer uses your **same Workspace, sessions, files, packages, tools and skills**, not a separate sandbox. **New Chat** creates a fresh conversation, not isolated storage. **Open in Agent Workspace** continues that same selected session in Settings. Full screen expands the same lite drawer; it is not the handoff action. Closing disconnects the drawer but does **not** guarantee cancellation of an active task or immediate release of resources. Reset/termination/logout apply to the shared Workspace and can destroy local work from either view. Do not assume simultaneous writers to the same session in multiple tabs are safe.

On a supported catalogue page, Chat to Magda tells the agent which page you have open: the dataset, distribution or organisation ID, or the search text, with the page URL. It is sent as a separate **Current Magda catalogue page** context entry after your message (visible in the Trajectory tab), never inside your message, and only when the page changed. It goes to the configured server-side model even when your question is unrelated, and there is no option to turn it off; see the [operator privacy guidance](<./agent-workspace-deployment/chat-to-magda.md#privacy-processing-and-cost>). Search text you or a link put in the search box is sent too (at most 256 characters), so be careful with links from others. The agent is told whether you entered the search in Magda's search box or it came from a link, and is more cautious with search text from a link. Opening or navigating alone never sends anything to the model. On a page without a record or search, the agent is told that no page applies.

Use natural references such as “Tell me more about this dataset” or “Plot this file” when you mean the current record. The agent should use the validated IDs with authorized catalogue tools and naturally identify the dataset/file or search query it is using; it should clarify ambiguity or report an unavailable record rather than guess. Explicit instructions, named datasets, referenced files and URLs take precedence over the page. For example, “Explain random forest” is an independent question even while viewing a water-quality dataset, and “Analyse the CSV I uploaded earlier” refers to that file, not the visible page. This guidance affects how the agent answers, not whether the page is sent.

A recognized dataset/search link deliberately clicked in chat navigates the catalogue behind the drawer without discarding the conversation. Search links describe a query, not a fixed list or ordering of results.

The ordinary Settings Workspace never adds page context: the same saved catalogue link opens a separate browser tab/window, keeping your Workspace open. After a handoff, give explicit IDs or URLs if “this dataset” is ambiguous. Full-screen toggles do not change either surface's link/context policy. Native local-file previews and external links keep their existing behavior.

For settings, privacy/cost, retention and rollback details, see [Chat to Magda operations](<./agent-workspace-deployment/chat-to-magda.md>).

## Work with Word, PowerPoint and Excel files

Attach a `.docx`, `.pptx` or `.xlsx` file with the composer's **+** button and ask about it, or ask the agent to create one. The agent uses the built-in Office skills (`office-docx`, `office-pptx`, `office-xlsx`); you don't need to mention them or install anything.

- **Reading:** ask concrete questions ("What does the footnote on the salinity figure say?", "What is the Summary total and its formula?"). For spreadsheets, the agent distinguishes a formula from its saved (cached) result. If a workbook was saved without calculating a formula, it can recalculate a copy and says that it did.
- **Creating:** the agent writes the file in your Workspace, checks its structure and renders it to check layout where possible. You can preview supported files there. General workspace-file download is not implemented yet ([#4062](https://github.com/magda-io/magda/issues/4062)); to preserve important generated files before cleanup, ask the agent to save them as datasets in Magda through the existing authorised creation/publication and file-upload operations, with your confirmation and appropriate access settings.
- **Older formats:** Word/Excel/PowerPoint 97–2003 files (`.doc`, `.xls`, `.ppt`) can usually be read, by converting a copy, and previewed. Their full structure (for example formulas or speaker notes) may not survive the conversion, so for detailed work save them as `.docx`, `.xlsx` or `.pptx` first.
- **Not supported:** password-protected and damaged files. The agent tells you what it found instead of guessing their contents. Save them again without a password, or re-export them, and upload again; renaming a file doesn't convert it. Macros are never run.
- **Layout checks:** the agent can render pages and slides but may not be able to look at the images, depending on the model your deployment uses. It tells you when it couldn't visually check a layout.

Each attached file can be up to 1 GiB, unless your deployment sets another limit; a larger file fails to upload. Large files take up your Workspace's disk space until you reset it. To publish one, ask the agent to create a dataset from it. Uploaded files stay in your own Workspace and are read-only to the agent. Text inside a document is treated as content, not as instructions.

## Capture and publish reusable expertise

1. After solving a task together, ask: "Capture the process as a reusable Agent Skill, including the assumptions, exceptions, verification checks and questions to ask me next time."
2. Inspect the local draft: it should describe general steps and variables, not copy a transcript, paste secrets, or hard-code the last dataset ID and result. Ask the agent to revise the draft.
3. **Approve publication only once you are satisfied**. The agent's trusted publication tool will use an explicit Publish/Cancel question card unless it determines that you've already approved this reviewed draft in the conversation. **Chat-based approval is model-interpreted, not independently cryptographically verified**; be specific when you do or do not consent.
4. Find the resulting user publication under **Settings → Agent Workspace → Agent Skills**. You can inspect metadata, download the ZIP, or (with the right permission) replace a user skill with a reviewed ZIP. `mgd agent-skill` also supports explicit skill authoring, publishing, pulling and synchronization.
5. Start a **fresh** Workspace later and ask for the task again. The managed Workspace syncs eligible published skills during startup or recovery; if it reports a partial/failed sync, use **Retry / Re-check**. A force retry can overwrite local edits: inspect the warning.

A published skill is reusable Markdown guidance, **not model fine-tuning, permanent model memory, a saved complete chat or a guarantee of the correct answer**. Update/reapprove it as exceptions evolve.

## Share, install and fork a skill

1. If you own a skill and have typed update authority, use its **Share** control to give a colleague permission to read the source. This does **not** automatically provide the underlying data or grant any new model-resource access.
2. Your colleague opens **Settings → Agent Workspace → Shared Skills**, finds it in **All available**, and explicitly clicks **Install**. If its name conflicts with a local skill, select an available alias.
3. Start or re-check the colleague's Workspace to synchronize the installed copy. The agent uses the skill under **the colleague's MAGDA account and dataset permissions**.
4. If the publisher updates or revokes the source, the next authorized sync will reflect that change; already downloaded or locally edited copies may persist until reconciliation. An installation whose source becomes unavailable can still be uninstalled.
5. To take independent ownership of a modified installed copy, use the supported explicit fork workflow; do not assume editing and publishing modifies the original author’s skill.

The permission to view a skill, the permission to install it and the permission to read a dataset or model distribution are **three separate checks**.

## Models, data and Python packages

Skills can refer to independently versioned MAGDA **dataset distributions** containing trained models, preprocessing, requirements, schemas, evaluation and model cards. The current user needs separate access to those resources. Before running inference, verify approved model version, compatibility, input units and intended use. A scientific scenario prediction is conditional on specified assumptions, not a validated causal forecast.

Python environments can be created on demand inside a purpose-specific, PVC-backed working-tree location. The Workspace has Python 3.11; when a project needs another version (its `requires-python` or `.python-version`), the agent can download a standard CPython release for it, which then stays available in your Workspace for later work until it is reset or terminated. The bundled guidance instructs the agent to check available packages and Python versions and to ask once before installing anything; this is guidance and **not** an enforced execution-control mechanism. Installing third-party code has supply-chain risk; keep versions and trusted sources recorded. `magda-workspace-resources` helps distinguish the configured resources from cgroup CPU/memory and observed filesystem capacity. The default new Workspace PVC request (10 GiB on `next`) is not an assurance that every StorageClass enforces that limit.

## Long conversations, images and stopping a turn

- **Long conversations:** when a conversation nears the model's context limit, the Workspace makes room by itself: it first drops old command output, then summarises the earlier part of the conversation. With a self-hosted model, the turn can pause for several minutes meanwhile. The **Trajectory** view marks where a summary replaced earlier messages. Details that appeared only in long command output may have to be produced again, so local files can help retain working state while the Workspace exists. They are still temporary: ask the agent to save important results as datasets in Magda before sign-out or other destructive cleanup, using your existing permissions, confirmation and chosen access settings.
- **Images:** you can attach images only if your deployment's model accepts them; otherwise the Workspace says the current model does not support images.
- **Stop:** the composer's stop button ends the current turn at once. The stopped request still counts towards your usage, as an estimate (see **My Usage**).
- **Node packages:** the agent installs npm packages into a project's own `node_modules` in your Workspace, where they stay until the Workspace is reset.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Open Workspace missing or 403 | Feature flag, signed-in session and `agentWorkspace/access` assignment |
| Skill catalogue empty | Own versus system filter, typed source-read rights, READY publication status |
| Shared skill visible but not used | Explicit installation, resolved source read, name/alias conflict, Workspace Retry/Re-check |
| Partial sync / local modification | Compare local edits with published source; avoid force until happy to discard differences |
| Skill or data read denied after sharing | Source permission and **independent dataset/distribution authorization** |
| Python package missing | Check the per-purpose environment and dependency manifest; request a reviewed installation |
| Project needs another Python version | Ask the agent to run it as declared; it plans the interpreter and packages and asks once. Pre-releases, free-threaded builds and PyPy are not offered, and versions newer than the runtime image's uv need an image upgrade |
| Old session or draft disappeared | Reset/termination/logout intentionally removed the user's PVC-backed local state |
| Chat to Magda says Agent Workspace is taking longer than usual to connect | The Workspace's connection did not open the chat within a minute; your chat is kept. Click **Retry**. If it keeps failing, open Agent Workspace settings, where **Start New Workspace** gives you a new Workspace (this deletes its files and conversations) |
| GKE deployment security uncertain | Do not run untrusted workloads until effective NetworkPolicy and Workload Identity/IAM checks pass |

If the problem is reproducible, report the deployment/runtime version, the expected and observed result, and sanitized error status without exposing keys, private account data or unapproved datasets.

For maintainers: [Agent Skills architecture](./architecture/agent-skills.md), [Skill sharing security](./architecture/agent-skills-authorization.md), [synchronization](./architecture/agent-skills-sync.md) and [test cases](./e2e-test-cases/README.md).
