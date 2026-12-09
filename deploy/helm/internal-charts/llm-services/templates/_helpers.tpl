{{/*
  The deployment-wide model allowlist: the aliases of the served models,
  global.llmServices.defaultModel followed by additionalModels (validated by
  the shared magda.llmModels helper), as a JSON array.
*/}}
{{- define "llm-services.effectiveAllowedModelsJson" -}}
{{- $aliases := list -}}
{{- range include "magda.llmModels" . | fromJsonArray -}}
{{- $aliases = append $aliases .alias -}}
{{- end -}}
{{- toJson $aliases -}}
{{- end -}}

{{/*
  Each served model's provider base URL (its bundled LiteLLM route's
  `providerParams.api_base`), as a JSON object from alias to URL. LLM Services
  checks that the address accepts connections before it forwards a request, so
  a model server that is off is reported at once (#4027). Empty with an
  external backend, for models without an api_base (hosted providers), and
  with providerCheck.enabled off.
*/}}
{{- define "llm-services.providerEndpointsJson" -}}
{{- $endpoints := dict -}}
{{- if and .Values.litellm.enabled .Values.providerCheck.enabled -}}
{{- range include "magda.llmModels" . | fromJsonArray -}}
{{- $apiBase := get (.providerParams | default dict) "api_base" -}}
{{- if and (kindIs "string" $apiBase) $apiBase -}}
{{- $_ := set $endpoints .alias $apiBase -}}
{{- end -}}
{{- end -}}
{{- end -}}
{{- toJson $endpoints -}}
{{- end -}}
