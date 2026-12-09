{{/*
  The LLM models Magda serves: `global.llmServices.defaultModel` followed by
  `global.llmServices.additionalModels`, each one entry of the same shape. LLM
  Services (its allowlist), bundled LiteLLM (one route per model) and the
  Agent Workspace (the model `agent-services.model` selects) all render from
  these helpers, so the rules live in one place and the charts can't disagree.
  They're in `global` because a subchart sees only its own values and
  `global`. Visible to every chart rendered under magda-core, which depends on
  magda-common. Render-time errors name the offending field.
*/}}

{{/*
  Validate one model entry and return it as normalised JSON:

  {
    "alias": "magda-agent-default",
    "providerModel": "openai/gpt-6.1-sol",   (may be "")
    "providerParams": {},                    (extra bundled LiteLLM route params)
    "displayName": "Magda Agent Default",    (defaults to the alias)
    "contextWindow": 1050000,
    "maxTokens": 128000,
    "imageInput": false,
    "reasoningEfforts": {"low": "low", ...}, (or false)
    "reasoningEffort": "medium",             (a declared level, or "")
    "auxiliaryReasoningEffort": null,        (as given: null when unset)
    "qwenLocal": {...}                       (only when set; see
                                              magda.llmModel.qwenLocal)
  }

  `auxiliaryReasoningEffort` stays null when unset, because what it falls back
  to depends on the consumer: the Workspace may choose its own main-turn
  effort (see agent-services.workspaceModelJson).

  Usage: include "magda.llmModel.entry" (dict "entry" $entry "path" "global.llmServices.defaultModel")
*/}}
{{- define "magda.llmModel.entry" -}}
{{- $p := .path -}}
{{- $m := .entry -}}
{{- if not (kindIs "map" $m) -}}
{{- fail (printf "%s must be a map; got %s" $p (kindOf $m)) -}}
{{- end -}}
{{- $fields := list "alias" "providerModel" "providerParams" "displayName" "contextWindow" "maxTokens" "imageInput" "reasoningEfforts" "reasoningEffort" "auxiliaryReasoningEffort" "qwenLocal" -}}
{{- range $key := keys $m | sortAlpha -}}
{{- if not (has $key $fields) -}}
{{- fail (printf "%s has an unknown field %q; the fields are %s" $p $key (join ", " $fields)) -}}
{{- end -}}
{{- end -}}
{{- $levels := include "magda.llmModel.levels" . | fromJsonArray -}}

{{- $alias := index $m "alias" -}}
{{- if or (ne (kindOf $alias) "string") (empty (trim (toString $alias))) -}}
{{- fail (printf "%s.alias must be a non-empty string" $p) -}}
{{- end -}}
{{- if ne $alias (trim $alias) -}}
{{- fail (printf "%s.alias must not have leading or trailing whitespace" $p) -}}
{{- end -}}

{{- $providerModel := index $m "providerModel" -}}
{{- if eq (kindOf $providerModel) "invalid" -}}
{{- $providerModel = "" -}}
{{- end -}}
{{- if ne (kindOf $providerModel) "string" -}}
{{- fail (printf "%s.providerModel must be a string; got %s" $p (kindOf $providerModel)) -}}
{{- end -}}
{{- if ne $providerModel (trim $providerModel) -}}
{{- fail (printf "%s.providerModel must not have leading or trailing whitespace" $p) -}}
{{- end -}}

{{- /* Extra LiteLLM route parameters (bundled LiteLLM only), e.g. a Bedrock
  route's aws_region_name. The chart manages model, api_key and
  reasoning_effort itself, and provider credentials come only from the
  provider Secret, so neither may be set here. */ -}}
{{- $providerParams := index $m "providerParams" -}}
{{- if eq (kindOf $providerParams) "invalid" -}}
{{- $providerParams = dict -}}
{{- end -}}
{{- if not (kindIs "map" $providerParams) -}}
{{- fail (printf "%s.providerParams must be a map of LiteLLM route parameters; got %s" $p (kindOf $providerParams)) -}}
{{- end -}}
{{- if and $providerParams (eq $providerModel "") -}}
{{- fail (printf "%s.providerParams applies only to bundled LiteLLM routes, which need a providerModel" $p) -}}
{{- end -}}
{{- range $key := keys $providerParams | sortAlpha -}}
{{- if has $key (list "model" "api_key" "reasoning_effort") -}}
{{- fail (printf "%s.providerParams.%s is set by the chart; use providerModel, the provider Secret (llm-services.litellm.providerSecret) or reasoningEffort instead" $p $key) -}}
{{- end -}}
{{- $parts := splitList "_" (lower $key) -}}
{{- range $credential := list "key" "secret" "token" "password" "credential" "credentials" -}}
{{- if has $credential $parts -}}
{{- fail (printf "%s.providerParams.%s looks like a credential; provider credentials come only from the provider Secret (llm-services.litellm.providerSecret), never from values" $p $key) -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{- $displayName := index $m "displayName" -}}
{{- if eq (kindOf $displayName) "invalid" -}}
{{- $displayName = "" -}}
{{- end -}}
{{- if ne (kindOf $displayName) "string" -}}
{{- fail (printf "%s.displayName must be a string; got %s" $p (kindOf $displayName)) -}}
{{- end -}}
{{- $displayName = trim $displayName | default $alias -}}

{{- $numbers := dict -}}
{{- range $name := list "contextWindow" "maxTokens" -}}
{{- $value := index $m $name -}}
{{- if not (has (kindOf $value) (list "int" "int64" "float64")) -}}
{{- fail (printf "%s.%s must be a positive integer; got %v (%s)" $p $name $value (kindOf $value)) -}}
{{- end -}}
{{- if or (le (float64 $value) 0.0) (ne (float64 $value) (floor (float64 $value))) -}}
{{- fail (printf "%s.%s must be a positive integer; got %v" $p $name $value) -}}
{{- end -}}
{{- $_ := set $numbers $name (int64 $value) -}}
{{- end -}}
{{- if gt (get $numbers "maxTokens") (get $numbers "contextWindow") -}}
{{- fail (printf "%s.maxTokens (%v) must not exceed contextWindow (%v)" $p (get $numbers "maxTokens") (get $numbers "contextWindow")) -}}
{{- end -}}

{{- $imageInput := index $m "imageInput" -}}
{{- if eq (kindOf $imageInput) "invalid" -}}
{{- $imageInput = false -}}
{{- end -}}
{{- if ne (kindOf $imageInput) "bool" -}}
{{- fail (printf "%s.imageInput must be true or false; got %v (%s)" $p $imageInput (kindOf $imageInput)) -}}
{{- end -}}

{{- /* Capability: false, or a map from a DSH level to the value sent to the API. */ -}}
{{- $efforts := index $m "reasoningEfforts" -}}
{{- if eq (kindOf $efforts) "invalid" -}}
{{- /* The default model's levels. A default map in values.yaml would be merged
  into every operator's map (and Helm can't delete a key from a global), so it
  lives here and an operator's map replaces it whole. */ -}}
{{- $efforts = dict "low" "low" "medium" "medium" "high" "high" "xhigh" "xhigh" "max" "max" -}}
{{- end -}}
{{- if kindIs "bool" $efforts -}}
{{- if $efforts -}}
{{- fail (printf "%s.reasoningEfforts must be false (a model that doesn't reason) or a map from a level (%s) to the value sent to the API; got true" $p (join ", " $levels)) -}}
{{- end -}}
{{- else if kindIs "map" $efforts -}}
{{- range $level := keys $efforts | sortAlpha -}}
{{- if not (has $level $levels) -}}
{{- fail (printf "%s.reasoningEfforts has an unknown level %q; the levels are %s" $p $level (join ", " $levels)) -}}
{{- end -}}
{{- $value := get $efforts $level -}}
{{- if or (ne (kindOf $value) "string") (empty (trim (toString $value))) -}}
{{- fail (printf "%s.reasoningEfforts.%s must be a non-empty string: the value sent to the API (for example %s: %s)" $p $level $level (ternary "none" $level (eq $level "off"))) -}}
{{- end -}}
{{- end -}}
{{- if not (without (keys $efforts) "off") -}}
{{- fail (printf "%s.reasoningEfforts must declare at least one level other than off; set it to false for a model that doesn't reason" $p) -}}
{{- end -}}
{{- else -}}
{{- fail (printf "%s.reasoningEfforts must be false (a model that doesn't reason) or a map from a level (%s) to the value sent to the API; got %v (%s)" $p (join ", " $levels) $efforts (kindOf $efforts)) -}}
{{- end -}}

{{- /* Wanted efforts: a declared level, or "" to send none. */ -}}
{{- $reasoningEffort := index $m "reasoningEffort" -}}
{{- if eq (kindOf $reasoningEffort) "invalid" -}}
{{- $reasoningEffort = "" -}}
{{- end -}}
{{- include "magda.llmModel.checkEffort" (dict "value" $reasoningEffort "path" (printf "%s.reasoningEffort" $p) "efforts" $efforts) -}}
{{- $auxiliary := index $m "auxiliaryReasoningEffort" -}}
{{- if ne (kindOf $auxiliary) "invalid" -}}
{{- include "magda.llmModel.checkEffort" (dict "value" $auxiliary "path" (printf "%s.auxiliaryReasoningEffort" $p) "efforts" $efforts) -}}
{{- end -}}

{{- $qwenLocal := include "magda.llmModel.qwenLocal" (dict "value" (index $m "qwenLocal") "path" (printf "%s.qwenLocal" $p) "efforts" $efforts "reasoningEffort" $reasoningEffort "contextWindow" (get $numbers "contextWindow") "maxTokens" (get $numbers "maxTokens")) | fromJson -}}

{{- $entry := dict
    "alias" $alias
    "providerModel" $providerModel
    "providerParams" $providerParams
    "displayName" $displayName
    "contextWindow" (get $numbers "contextWindow")
    "maxTokens" (get $numbers "maxTokens")
    "imageInput" $imageInput
    "reasoningEfforts" $efforts
    "reasoningEffort" $reasoningEffort
    "auxiliaryReasoningEffort" $auxiliary -}}
{{- with get $qwenLocal "value" -}}
{{- $_ := set $entry "qwenLocal" . -}}
{{- end -}}
{{- toJson $entry -}}
{{- end -}}

{{/*
  The Workspace's Qwen local-model support (#3998): the Magda-maintained
  dsh-qwen38-local-qol plugin's adapter and compaction backend, for a Qwen
  model served by oMLX, llama.cpp, NInfer or TabbyAPI. Unset (null), the
  Workspace uses its standard adapter. Set (a map, possibly empty), returns
  {"value": {...}} with upstream's defaults filled in:

  {
    "dialect": "omlx",                       (llamacpp, ninfer, tabbyapi, omlx)
    "thinkingBudgets": {"low": 2048, "medium": 4096, "xhigh": 8192},
    "compactThresholdPct": 80,               (50 to 99)
    "summaryMaxTokens": 24576,               (the summary's minimum output cap)
    "summarize": {                           (what a summary request leaves out)
      "images": "strip", "keepTurns": 5, "toolChars": 2000, "capRatio": 0.75
    }
  }

  The plugin's efforts are off, low, medium and xhigh, so reasoningEfforts may
  declare only those; their values are sent as the effort, and the plugin
  offers exactly the declared levels (its efforts option, set by the
  Workspace's patch). Only the declared levels' budgets are rendered.
  reasoningEffort must be set (the plugin's default effort). A thinking
  budget must leave 8192 tokens of maxTokens for the answer, as the plugin
  requires.
  maxTokens plus the plugin's guard (a quarter of it, at least 1024) must fit
  in the part of the window above compactThresholdPct, the rule the plugin's
  settings page applies: otherwise compaction would start earlier than set.

  Usage: include "magda.llmModel.qwenLocal" (dict "value" $v "path" "x.qwenLocal" "efforts" $efforts "reasoningEffort" $e "contextWindow" $w "maxTokens" $o) | fromJson
*/}}
{{- define "magda.llmModel.qwenLocal" -}}
{{- $p := .path -}}
{{- $q := .value -}}
{{- if eq (kindOf $q) "invalid" -}}
{{- dict "value" nil | toJson -}}
{{- else -}}
{{- if not (kindIs "map" $q) -}}
{{- fail (printf "%s must be a map (it may be empty, to use the defaults); got %s" $p (kindOf $q)) -}}
{{- end -}}
{{- range $key := keys $q | sortAlpha -}}
{{- if not (has $key (list "dialect" "thinkingBudgets" "compactThresholdPct" "summaryMaxTokens" "summarize")) -}}
{{- fail (printf "%s has an unknown field %q; the fields are dialect, thinkingBudgets, compactThresholdPct, summaryMaxTokens, summarize" $p $key) -}}
{{- end -}}
{{- end -}}
{{- $dialects := list "omlx" "llamacpp" "ninfer" "tabbyapi" -}}
{{- $dialect := index $q "dialect" | default "omlx" -}}
{{- if or (ne (kindOf $dialect) "string") (not (has $dialect $dialects)) -}}
{{- fail (printf "%s.dialect must be one of %s; got %v" $p (join ", " $dialects) $dialect) -}}
{{- end -}}
{{- $qwenEfforts := list "low" "medium" "xhigh" -}}
{{- if not (kindIs "map" .efforts) -}}
{{- fail (printf "%s needs a reasoning model: reasoningEfforts must be a map of the plugin's levels (off, %s)" $p (join ", " $qwenEfforts)) -}}
{{- end -}}
{{- range $level := keys .efforts | sortAlpha -}}
{{- if not (has $level (prepend $qwenEfforts "off")) -}}
{{- fail (printf "%s: reasoningEfforts may declare only the plugin's levels (off, %s); got %q" $p (join ", " $qwenEfforts) $level) -}}
{{- end -}}
{{- end -}}
{{- if not .reasoningEffort -}}
{{- fail (printf "%s needs reasoningEffort: the plugin's default effort, a level declared in reasoningEfforts" $p) -}}
{{- end -}}
{{- $budgets := dict "low" 2048 "medium" 4096 "xhigh" 8192 -}}
{{- $givenBudgets := index $q "thinkingBudgets" -}}
{{- if ne (kindOf $givenBudgets) "invalid" -}}
{{- if not (kindIs "map" $givenBudgets) -}}
{{- fail (printf "%s.thinkingBudgets must be a map from a level (%s) to a token count; got %s" $p (join ", " $qwenEfforts) (kindOf $givenBudgets)) -}}
{{- end -}}
{{- range $level, $budget := $givenBudgets -}}
{{- if not (has $level $qwenEfforts) -}}
{{- fail (printf "%s.thinkingBudgets has an unknown level %q; the levels are %s" $p $level (join ", " $qwenEfforts)) -}}
{{- end -}}
{{- if not (hasKey $.efforts $level) -}}
{{- fail (printf "%s.thinkingBudgets.%s is set, but reasoningEfforts doesn't declare %s" $p $level $level) -}}
{{- end -}}
{{- if or (not (has (kindOf $budget) (list "int" "int64" "float64"))) (le (float64 $budget) 0.0) (ne (float64 $budget) (floor (float64 $budget))) -}}
{{- fail (printf "%s.thinkingBudgets.%s must be a positive integer; got %v" $p $level $budget) -}}
{{- end -}}
{{- $_ := set $budgets $level (int64 $budget) -}}
{{- end -}}
{{- end -}}
{{- /* Only the declared levels: the plugin offers one level per budget. */ -}}
{{- range $level := $qwenEfforts -}}
{{- if not (hasKey $.efforts $level) -}}
{{- $_ := unset $budgets $level -}}
{{- end -}}
{{- end -}}
{{- range $level := keys $budgets | sortAlpha -}}
{{- if gt (add (get $budgets $level) 8192) (int64 $.maxTokens) -}}
{{- fail (printf "%s.thinkingBudgets.%s (%v) leaves under 8192 tokens of maxTokens (%v) for the answer: thinking and the answer share maxTokens" $p $level (get $budgets $level) $.maxTokens) -}}
{{- end -}}
{{- end -}}
{{- $numbers := dict "compactThresholdPct" 80 "summaryMaxTokens" 24576 -}}
{{- range $name := list "compactThresholdPct" "summaryMaxTokens" -}}
{{- $value := index $q $name -}}
{{- if ne (kindOf $value) "invalid" -}}
{{- if or (not (has (kindOf $value) (list "int" "int64" "float64"))) (le (float64 $value) 0.0) (ne (float64 $value) (floor (float64 $value))) -}}
{{- fail (printf "%s.%s must be a positive integer; got %v" $p $name $value) -}}
{{- end -}}
{{- $_ := set $numbers $name (int64 $value) -}}
{{- end -}}
{{- end -}}
{{- $pct := get $numbers "compactThresholdPct" -}}
{{- if or (lt (int64 $pct) 50) (gt (int64 $pct) 99) -}}
{{- fail (printf "%s.compactThresholdPct must be from 50 to 99; got %v" $p $pct) -}}
{{- end -}}
{{- /* The plugin compacts at the lower of pct x window and window - maxTokens -
  guard, where guard is a quarter of maxTokens (at least 1024, at most a
  quarter of the rest of the window). Its settings page keeps maxTokens low
  enough for pct to apply; without that page, Helm refuses a maxTokens that
  would make the trigger earlier than compactThresholdPct. */ -}}
{{- $maxTokens := int64 .maxTokens -}}
{{- $window := int64 .contextWindow -}}
{{- $guard := max 1024 (min (div $maxTokens 4) (div (sub $window $maxTokens) 4)) -}}
{{- $room := div (mul $window (sub 100 (int64 $pct))) 100 -}}
{{- if gt (add $maxTokens $guard) $room -}}
{{- $largest := div (mul $room 4) 5 -}}
{{- if lt $largest 4096 -}}
{{- $largest = sub $room 1024 -}}
{{- end -}}
{{- fail (printf "%s: maxTokens (%v) plus the plugin's guard (%v) must fit in the %v tokens of contextWindow (%v) above compactThresholdPct (%v%%), or compaction starts at %v tokens instead of %v. Lower maxTokens to at most %v, or lower compactThresholdPct, or raise contextWindow" $p $maxTokens $guard $room $window $pct (sub (sub $window $maxTokens) $guard) (sub $window $room) $largest) -}}
{{- end -}}
{{- $summarize := dict "images" "strip" "keepTurns" 5 "toolChars" 2000 "capRatio" 0.75 -}}
{{- $givenSummarize := index $q "summarize" -}}
{{- if ne (kindOf $givenSummarize) "invalid" -}}
{{- if not (kindIs "map" $givenSummarize) -}}
{{- fail (printf "%s.summarize must be a map; got %s" $p (kindOf $givenSummarize)) -}}
{{- end -}}
{{- range $key, $value := $givenSummarize -}}
{{- if eq $key "images" -}}
{{- if not (has $value (list "strip" "keep")) -}}
{{- fail (printf "%s.summarize.images must be strip or keep; got %v" $p $value) -}}
{{- end -}}
{{- $_ := set $summarize $key $value -}}
{{- else if has $key (list "keepTurns" "toolChars") -}}
{{- if or (not (has (kindOf $value) (list "int" "int64" "float64"))) (lt (float64 $value) 0.0) (ne (float64 $value) (floor (float64 $value))) -}}
{{- fail (printf "%s.summarize.%s must be a whole number, 0 or more (0 is off); got %v" $p $key $value) -}}
{{- end -}}
{{- $_ := set $summarize $key (int64 $value) -}}
{{- else if eq $key "capRatio" -}}
{{- if or (not (has (kindOf $value) (list "int" "int64" "float64"))) (lt (float64 $value) 0.1) (gt (float64 $value) 2.0) -}}
{{- fail (printf "%s.summarize.capRatio must be a number from 0.1 to 2; got %v" $p $value) -}}
{{- end -}}
{{- $_ := set $summarize $key (float64 $value) -}}
{{- else -}}
{{- fail (printf "%s.summarize has an unknown field %q; the fields are images, keepTurns, toolChars, capRatio" $p $key) -}}
{{- end -}}
{{- end -}}
{{- end -}}
{{- $summaryFloor := max (get $numbers "summaryMaxTokens") .maxTokens -}}
{{- if ge (add $summaryFloor 2048) (int64 .contextWindow) -}}
{{- fail (printf "%s: a summary needs at least %v output tokens (the larger of summaryMaxTokens and maxTokens) plus 2048, which leaves no room in contextWindow (%v) for the conversation it summarises" $p $summaryFloor .contextWindow) -}}
{{- end -}}
{{- dict "value" (dict "dialect" $dialect "thinkingBudgets" $budgets "compactThresholdPct" $pct "summaryMaxTokens" (get $numbers "summaryMaxTokens") "summarize" $summarize) | toJson -}}
{{- end -}}
{{- end -}}

{{/* The DSH reasoning levels, in DSH's order, as a JSON array. */}}
{{- define "magda.llmModel.levels" -}}
{{- list "off" "minimal" "low" "medium" "high" "xhigh" "max" | toJson -}}
{{- end -}}

{{/*
  Fail unless `value` is "" or a level `efforts` declares (`efforts` is a
  model's reasoningEfforts: a map, or false). Emits nothing.
  Usage: include "magda.llmModel.checkEffort" (dict "value" $v "path" "x.reasoningEffort" "efforts" $efforts)
*/}}
{{- define "magda.llmModel.checkEffort" -}}
{{- $value := .value -}}
{{- if ne (kindOf $value) "string" -}}
{{- fail (printf "%s must be a string: a level declared in reasoningEfforts, or \"\" to send none; got %v (%s)" .path $value (kindOf $value)) -}}
{{- end -}}
{{- if ne $value "" -}}
{{- if not (kindIs "map" .efforts) -}}
{{- fail (printf "%s must be \"\" or unset when reasoningEfforts is false (a model that doesn't reason); got %q" .path $value) -}}
{{- end -}}
{{- if not (hasKey .efforts $value) -}}
{{- $declared := list -}}
{{- range $level := include "magda.llmModel.levels" . | fromJsonArray -}}
{{- if hasKey $.efforts $level -}}
{{- $declared = append $declared $level -}}
{{- end -}}
{{- end -}}
{{- fail (printf "%s must be \"\" or a level declared in reasoningEfforts (%s); got %q" .path (join ", " $declared) $value) -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{/*
  Validate global.llmServices.defaultModel and additionalModels, and return the
  served models, default first, as a JSON array of normalised entries (see
  magda.llmModel.entry). Aliases are unique.

  Usage: {{- $models := include "magda.llmModels" . | fromJsonArray -}}
*/}}
{{- define "magda.llmModels" -}}
{{- $llmServices := get .Values.global "llmServices" | default dict -}}
{{- $models := list (include "magda.llmModel.entry" (dict "entry" (index $llmServices "defaultModel") "path" "global.llmServices.defaultModel") | fromJson) -}}
{{- $additional := index $llmServices "additionalModels" -}}
{{- if eq (kindOf $additional) "invalid" -}}
{{- $additional = list -}}
{{- end -}}
{{- if not (kindIs "slice" $additional) -}}
{{- fail (printf "global.llmServices.additionalModels must be a list of model entries; got %s" (kindOf $additional)) -}}
{{- end -}}
{{- range $index, $entry := $additional -}}
{{- $path := printf "global.llmServices.additionalModels[%d]" $index -}}
{{- $model := include "magda.llmModel.entry" (dict "entry" $entry "path" $path) | fromJson -}}
{{- range $models -}}
{{- if eq .alias $model.alias -}}
{{- fail (printf "%s.alias %q is already used by another model; aliases must be unique" $path $model.alias) -}}
{{- end -}}
{{- end -}}
{{- $models = append $models $model -}}
{{- end -}}
{{- toJson $models -}}
{{- end -}}
