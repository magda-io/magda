{{/* vim: set filetype=mustache: */}}
{{/*
  Generate the raw web.json from global and local values.

  Usage:
    web.json: {{ include "magda.web-server.webconfig" . | quote }}
    OR
    checksum/config: {{ include "magda.web-server.webconfig" . | sha256sum }}
*/}}
{{- define "magda.web-server.webconfig" -}}
{{- $agentWorkspaceEnabled := dig "agentWorkspace" "enabled" false .Values.global }}
{{- $useAgentWorkspaceForChatbot := .Values.useAgentWorkspaceForChatbot | default false }}
{{- if not (kindIs "bool" $useAgentWorkspaceForChatbot) }}
{{- fail "web-server.useAgentWorkspaceForChatbot must be a boolean" }}
{{- end }}
{{- if and .Values.enableChatbot $useAgentWorkspaceForChatbot (not $agentWorkspaceEnabled) }}
{{- fail "web-server.enableChatbot=true and web-server.useAgentWorkspaceForChatbot=true require global.agentWorkspace.enabled=true; enable Agent Workspace or set useAgentWorkspaceForChatbot=false for legacy WebLLM" }}
{{- end }}
{{- $webConfigDict := omit .Values "global" "autoscaler" "resources" "service" "replicas" }}
{{- $_ := set $webConfigDict "useAgentWorkspaceForChatbot" $useAgentWorkspaceForChatbot }}
{{- $_ := set $webConfigDict "baseExternalUrl" .Values.global.externalUrl }}
{{- $_ := set $webConfigDict "authPluginRedirectUrl" .Values.global.authPluginRedirectUrl }}
{{- $_ := .Values.global.useLocalStyleSheet | default .Values.useLocalStyleSheet | set $webConfigDict "useLocalStyleSheet" }}
{{- $_ := .Values.defaultDatasetBucket | default .Values.global.defaultDatasetBucket | set $webConfigDict "defaultDatasetBucket" }}
{{- $_ := .Chart.Version | dict "tag" | merge (.Values.global.image | default dict | deepCopy | merge (deepCopy .Values.image)) | set $webConfigDict "image" }}
{{- $_ := set $webConfigDict.featureFlags "agentWorkspace" $agentWorkspaceEnabled }}
{{- $_ := set $webConfigDict.featureFlags "llmServices" (dig "llmServices" "enabled" false .Values.global) }}
{{- mustToRawJson $webConfigDict }}
{{- end -}}
