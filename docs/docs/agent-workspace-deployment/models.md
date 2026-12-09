# Models

The models LLM Services serves and the Agent Workspace uses: their entries, reasoning efforts, image input, provider route parameters, Qwen models served locally, and when a change applies. Part of the [Agent Workspace deployment guide](../agent-workspace-deployment.md).

The models Magda serves are `global.llmServices.defaultModel` followed by
`global.llmServices.additionalModels`, each one entry of the same shape. The
default model is the Agent Workspace's model unless `agent-services.model`
selects another, and the deployment's default for other applications. API
clients name the model they call by its alias: LLM Services' OpenAI-compatible
endpoints require `model`. The list lives in
`global` because a Helm subchart sees only its own values and `global`: each
model is described once, and LLM Services, bundled LiteLLM and Agent Services
all render from it through shared helpers, so they can't disagree.
`defaultModel` is a map rather than the first item of one list, because Helm
merges maps but replaces lists whole: a single field of the default can be
overridden (`--set global.llmServices.defaultModel.reasoningEffort=high`), and
adding a model doesn't mean restating the default.

| Field | LLM Services | Bundled LiteLLM | Workspace (DSH), when selected |
| --- | --- | --- | --- |
| `alias` (unique) | allowlist entry | `model_name` | model id and default selection |
| `providerModel` | — | `litellm_params.model` | — |
| `providerParams` | — | other `litellm_params`, e.g. `aws_region_name` | — |
| `displayName` (empty: the alias) | — | — | model name in the Workspace |
| `contextWindow`, `maxTokens` | — | — | model limits; `maxTokens` must not exceed `contextWindow` |
| `imageInput` | — | — | model input (`text`, or `text` and `image`) |
| `reasoningEfforts` | — | maps `reasoningEffort` to its API value | the levels the model accepts, or `false` |
| `reasoningEffort` | — | `reasoning_effort`: the **mapped** value, omitted for `""` or a model that doesn't reason | effort for main turns |
| `auxiliaryReasoningEffort` | — | — | effort for session titles and context compaction |
| `qwenLocal` (unset: off) | — | — | the Qwen local-model support, below |

The stable public alias is `magda-agent-default`; changing only
`providerModel` changes the bundled backend route without changing DSH or LLM
Services clients. The default is GPT-6.1 Sol with a 1,050,000-token context
window, 128,000-token maximum output and `medium` reasoning. When selecting
another model, update `providerModel`, `contextWindow`, `maxTokens`,
`imageInput` and the reasoning fields to its capabilities. See the
[GPT-6.1 Sol model specification](https://developers.openai.com/api/docs/models/gpt-6.1-sol).

**Reasoning: what the model can do, and what the deployment wants.**

- `reasoningEfforts` is the model's capability: a map from a level (`off`,
  `minimal`, `low`, `medium`, `high`, `xhigh`, `max`) to the value sent to the
  API as `reasoning.effort`, or `false` for a model that doesn't reason. Unset,
  it's the default model's levels, `low` to `max`, each sent as its own name.
  A map you set replaces the default whole, so list every level the model
  accepts. The Workspace offers only the declared levels, labelled by level
  name, and refuses any other before sending a request.
- `off` needs an explicit value, such as `none`, and only works if the provider
  accepts a value that means off: some OpenAI models take `none`, some only
  `minimal`, and the default model takes neither.
- `reasoningEffort` is the model's default reasoning effort, also used for the
  Workspace agent's turns: a declared level, or `""` for the provider's
  default.
- `auxiliaryReasoningEffort` is the model's reasoning effort for the
  Workspace's session titles and context compaction: a declared level. `""`:
  the model's `reasoningEffort`. Unset (`null`): the Workspace's main-turn
  effort. When the Workspace's main-turn effort is the provider's default
  (`reasoningEffort: ""`), this must be empty or unset too: titles and
  compaction then also use the provider's default.
- There's no separate on/off switch: a model that doesn't reason is
  `reasoningEfforts: false`, and turning reasoning off for cost is
  `reasoningEffort: off` on a model that declares `off`.

| Situation | Config | Main turns | Titles and compaction |
| --- | --- | --- | --- |
| Reasoning model that can't turn reasoning off (default) | defaults | `medium` | `medium` |
| …with cheaper, faster titles | `auxiliaryReasoningEffort: low` | `medium` | `low` |
| Reasoning model that can turn reasoning off | add `off: none` to `reasoningEfforts`; set `reasoningEffort: off`, or `auxiliaryReasoningEffort: off` | as set (`none` for off) | as set |
| Leave it to the provider | `reasoningEffort: ""` | the provider's default | the provider's default |
| Model that doesn't reason | `reasoningEfforts: false`, `reasoningEffort: ""` | no reasoning, no levels offered | no reasoning |

Examples, as `global.llmServices.defaultModel` overrides (an entry in
`additionalModels` takes the same fields):

```yaml
# Cheaper, faster session titles and compaction.
auxiliaryReasoningEffort: low
```

```yaml
# A model that accepts `none`, with reasoning off for titles and compaction.
providerModel: openai/<model>
reasoningEfforts:
  off: none
  low: low
  medium: medium
  high: high
reasoningEffort: medium
auxiliaryReasoningEffort: off
```

```yaml
# Let the provider choose the effort.
reasoningEffort: ""
```

```yaml
# A model that doesn't reason.
providerModel: openai/<model>
reasoningEfforts: false
reasoningEffort: ""
```

```yaml
# A provider that spells a level differently: the Workspace shows "Low", the
# API receives "minimal".
reasoningEfforts:
  low: minimal
  high: high
reasoningEffort: low
```

Invalid combinations fail the render with a message naming the field: an
unknown field or level, a level without a value (including `off`), a map with
no level other than `off`, an effort the model doesn't declare, and an effort
on a model that doesn't reason.

`imageInput` declares whether the model accepts images. It is `false` by
default, so the agent sends text only and a text-only `providerModel` needs no
other change. With `true`, the agent can attach images, including its own
renders of the Office files it creates, and check their layout. Set it only for
a vision-capable model such as the default GPT-6.1 Sol: a text-only model
rejects a request with an image and the turn fails.

**Provider route parameters.** `providerParams` adds LiteLLM route parameters
(`litellm_params`) to the model's bundled LiteLLM route, for settings the other
fields don't cover. They go to LiteLLM only, not to LLM Services or the
Workspace. For example, an AWS Bedrock route names its region with
`aws_region_name`. Without it, LiteLLM takes the region from an ARN model id,
then `AWS_REGION_NAME` or `AWS_REGION`, then `us-west-2`. A Claude model on an
Australia-only inference profile then fails with "The provided model
identifier is invalid":

```yaml
# Claude on AWS Bedrock, Australia-only inference (ap-southeast-2). The
# provider Secret holds a Bedrock API key, which LiteLLM sends as a bearer
# token.
providerModel: bedrock/au.anthropic.claude-opus-5-5
providerParams:
  aws_region_name: ap-southeast-2
contextWindow: 1000000
maxTokens: 128000
imageInput: true
# Adaptive thinking, with Opus 5.5's effort levels (LiteLLM 1.111.1 or later;
# 1.83.14 sent a thinking setting the model rejects, #3979).
reasoningEfforts: {low: low, medium: medium, high: high, xhigh: xhigh, max: max}
reasoningEffort: medium
```

The chart sets `model`, `api_key` and `reasoning_effort` itself, so
`providerParams` can't. It also refuses anything that looks like a credential
(a key with a `key`, `secret`, `token`, `password` or `credential(s)` part):
provider credentials come only from `llm-services.litellm.providerSecret`.
`providerParams` needs a `providerModel`: with an external backend, configure
the route there. Like `providerModel`, it is the operator's responsibility
that LiteLLM accepts the parameters: they aren't checked against the
provider. For any model that can take minutes to send its first token (a
self-hosted model, or a very long prompt), add `keepalive_seconds: 15`: the
Workspace's requests otherwise fail after 120 to 300 seconds without data
(see "Keep the stream alive while the model reads", below).

**A Qwen model served locally (`qwenLocal`).** For a Qwen model that you
serve yourself, with [oMLX](https://github.com/jundot/omlx), llama.cpp's
`llama-server`, NInfer or TabbyAPI, set `qwenLocal` on its entry. The Workspace
then uses MAGDA's fork of the
[dsh-qwen38-local-qol](https://github.com/magda-io/dsh-qwen38-local-qol-fork)
plugin instead of its standard adapter, with the plugin's settings for these
models:

- thinking on for the agent's turns, with a hard **thinking budget** per level
  that the server enforces, so thinking leaves room in `maxTokens` for the
  answer or tool call;
- thinking **off** for session titles and context compaction, whatever
  `auxiliaryReasoningEffort` says;
- the plugin's **context compaction**: it compacts at `compactThresholdPct`
  of the context window, below a guard that keeps room for the next answer,
  shortens what the summary request sends (older reasoning, images, long tool
  results), and gives the summary an output cap that fits the window, refusing
  a summary that can't fit before the request is sent.

```yaml
# Qwen3.8 27B on oMLX, reached through bundled LiteLLM.
providerModel: openai/Qwen3.8-27B-oQ8e-mtp   # LiteLLM's OpenAI-compatible route
providerParams:
  api_base: http://<omlx-host>:8000/v1
  keepalive_seconds: 15            # LiteLLM keepalive while the model reads: see below
displayName: Qwen3.8 27B
contextWindow: 131072
maxTokens: 20480                   # at most 20971 at 80% of 131072: see below
imageInput: true                   # Qwen3.8 27B reads images on oMLX 0.8.5
reasoningEfforts: {"off": none, low: low, medium: medium, xhigh: xhigh}   # quoted: YAML reads a bare off as false
reasoningEffort: medium
qwenLocal:
  dialect: omlx                    # omlx (default), llamacpp, ninfer or tabbyapi
  thinkingBudgets: {low: 2048, medium: 4096, xhigh: 8192}   # the defaults
  compactThresholdPct: 80          # default; 50 to 99
  summaryMaxTokens: 24576          # default: the summary's minimum output cap
  summarize:                       # what a summary request leaves out; the defaults:
    images: strip                  # strip (images as text) or keep
    keepTurns: 5                   # the last turns whose reasoning is kept; 0 keeps none
    toolChars: 2000                # longer tool results are cut; 0 cuts none
    capRatio: 0.75                 # the summary's output cap, relative to its input (0.1 to 2)
```

`qwenLocal: {}` takes every default, which are the plugin's own. The plugin's
levels are `off`, `low`, `medium` and `xhigh`, so `reasoningEfforts` may
declare only those, and the value of each is sent as the effort. The plugin
offers exactly the declared levels (`off` too, only if declared), and
`reasoningEffort` must be set to one of them. The chart renders a thinking
budget only for each declared level, and refuses a `thinkingBudgets` entry
for an undeclared one. Session titles and summaries run with thinking off
either way. Each thinking
budget must leave 8,192 tokens of `maxTokens` for the answer, and the larger of
`summaryMaxTokens` and `maxTokens`, plus 2,048, must be less than
`contextWindow`. Set `contextWindow` and `maxTokens` to what the server is
started with (oMLX's model settings), not the model's maximum: the plugin
works out when to compact and how long a summary may be from them. A summary
may ask for more output than `maxTokens`: at least `summaryMaxTokens`, and up
to `summarize.capRatio` times its own input (three quarters by default),
within the window. Keep the server's output limit (oMLX's
`max_tokens` setting) at or above `summaryMaxTokens`.

The plugin compacts at whichever comes first: `compactThresholdPct` of the
window, or the point that still leaves room for `maxTokens` plus a guard of a
quarter of it. Its settings page keeps `maxTokens` small enough for the
percentage to apply; without that page, the chart refuses a `maxTokens` whose
guarded room doesn't fit above the percentage, and names the largest that
does. With a 131,072-token window at 80%, that's 20,971; `maxTokens: 32768`
would move compaction to 90,112 tokens (69%), so use a lower percentage or a
larger window to keep it.

**Keep the stream alive while the model reads.** A self-hosted model sends
nothing until it has read the prompt, and a long session's prompt sometimes
has to be read again from the start, which can take several minutes. With no
data for that long, the request fails: DSH's HTTP client ends a response after
300 seconds without data, and LLM Services after 120 seconds. Turn on
LiteLLM's keepalive for the route with `keepalive_seconds` in
`providerParams`, as in the example above: LiteLLM then sends an SSE comment
every 15 seconds until the model answers. See the
[architecture reference](../architecture/agent-workspace.md#qwen-models-served-locally-3998)
for when prompts are read again, and the
[qualification record](../../investigations/v8-qwen-omlx-qualification.md#measurements-behind-the-guides-advice)
for measured reading speeds.

**When the model server is off.** For a route with `providerParams.api_base`,
LLM Services first checks that the server accepts a TCP connection (within 3
seconds; a result is trusted for 5 seconds; see `llm-services.providerCheck`).
If it doesn't, LLM Services
answers at once with "The model service is not available now. Please try
again later." (code `llm_model_unavailable`): as one error event in a stream,
which the Workspace shows as the turn's error, and as 503 otherwise. Nothing is
sent to LiteLLM or counted as usage. Without the check, LiteLLM retries for two
to four minutes and ends the stream with "Error processing stream start"
(#4027). The check shows the server is reachable, not that the model is ready,
and a request in the first few seconds after the server stops can still take
LiteLLM's slow path. Routes without an `api_base` (hosted providers) and an
external backend aren't checked.

**Summaries and the prompt cache.** By default the plugin shortens the copy
of the conversation that a summary request sends (`summarize` above, upstream's
defaults), and the server reads all of that copy. For a server with a prompt
cache, such as oMLX, set `summarize: {keepTurns: 1000, toolChars: 0, images:
keep}`: the request then repeats the conversation as it was sent, the server
reads most of it from its cache, and the summary keeps more of the detail.
The cost is a larger request: the plugin refuses a summary whose request
leaves less of the window than the summary's output cap, so leave `summarize`
at its defaults for a small window or a high `compactThresholdPct`. How
automatic compaction runs is in the
[architecture reference](../architecture/agent-workspace.md#compaction-in-a-long-session).
The Workspace's Compact command
(`/compact`) is a single request that answers only once the summary is
written. Agent Manager waits up to `agent-services.runtimeIdleTimeoutSeconds`
(default 1800, 30 minutes) for it. If the Workspace hasn't answered within
15 seconds (`agent-services.runtimeCommandKeepaliveSeconds`), Agent Manager
starts the answer and sends a space at that interval until it has (#4034), so a proxy in front of MAGDA that ends requests
sending nothing for a minute or two doesn't cut the command off. A proxy that
limits a request's total time must still allow as long as the summary takes.
Automatic compaction runs inside a turn and isn't affected.

The requests still go through LLM Services and its access checks and
metering, as Chat Completions (`/api/v0/llm/v1/chat/completions`), with the
user's Workspace credential. Bundled LiteLLM's OpenAI-compatible route
(`openai/<model>`) passes the plugin's thinking controls through unchanged
(see the architecture reference's request path). Images reach the model only
with `imageInput: true`.

**Checked on a deployed site** (#3997): Qwen3.8 27B on oMLX 0.7.0rc1 and
0.8.5, through bundled LiteLLM 1.111.1, with the values above: an ordinary
user's catalogue task with measured usage, streaming, two requests at once,
automatic compaction and `/compact` behind a proxy, cancelled streams,
thinking budgets, image input, long contexts and the model server being down.
The results and measurements are in the
[Qwen on oMLX qualification record](../../investigations/v8-qwen-omlx-qualification.md).

Other models are unaffected: without `qwenLocal`, the Workspace's adapter,
agent preset and compaction are DSH's. With it, only the `standard` agent
preset (the default) uses the plugin's compaction; the plugin has no Settings
page in the Workspace, and the user can't change its settings. See
[Qwen models served locally](../architecture/agent-workspace.md#qwen-models-served-locally-3998)
for what the plugin does and how MAGDA integrates it.

**The Workspace's model.** `agent-services.model` selects one of the served
models by `alias` (empty: the default model). It can also choose the
Workspace's efforts, but not what the model can do, which comes only from the
model's entry:

```yaml
global:
  llmServices:
    additionalModels:
      - alias: magda-coder
        providerModel: openai/<model>
        displayName: Magda Coder
        contextWindow: 400000
        maxTokens: 64000
        imageInput: true
        reasoningEfforts: {low: low, medium: medium, high: high}
        reasoningEffort: medium      # the model's default effort
agent-services:
  model:
    alias: magda-coder
    reasoningEffort: high            # empty or unset (null): the entry's reasoningEffort
    auxiliaryReasoningEffort: low    # unset (null): the entry's, else the line above
```

Other applications keep using the default model. The Workspace's title and
compaction effort is `agent-services.model.auxiliaryReasoningEffort` if set
(empty: the entry's `reasoningEffort`), else the entry's
`auxiliaryReasoningEffort` if set (not `null`; empty: the entry's
`reasoningEffort`), else the Workspace's main-turn effort. An alias that isn't served, an effort the model doesn't
declare, or any other field fails the render.

**When a change applies.** The model config reaches each Workspace as one
non-secret Pod env value, `MAGDA_LLM_MODEL_CONFIG`; the per-user bootstrap on
the PVC holds only credentials and base URLs.

- LLM Services and bundled LiteLLM pick up a change on the next rollout.
- Unclaimed warm Sandboxes are replaced as soon as the SandboxTemplate changes
  (the warm pool's `Recreate` update strategy), so new Workspaces start with
  the current config.
- A claimed Sandbox keeps its own copy of the Pod template. The Agent Manager
  writes the current config into it each time the Workspace resumes, so a
  running Workspace picks up a change after it next suspends and resumes
  (`idleSuspendSeconds` after the user leaves). No reset is needed.
- A claimed Sandbox also keeps its runtime image: a Workspace moves to a new
  runtime image when it's reset.
