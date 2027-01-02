{{/*
  Resolve the graceful shutdown settings of a service Deployment.
  Each key is looked up in `.Values.gracefulShutdown` (the chart's own override) first,
  then in `.Values.global.gracefulShutdown`, then falls back to the built-in default:
  - `enabled`: true
  - `preStopSleepSeconds`: 10
  - `terminationGracePeriodSeconds`: 30
  Fails when enabled and `terminationGracePeriodSeconds` is not greater than `preStopSleepSeconds`.
  Parameters / Input:
    Must passing the root scope as the template input.
  Return:
    The settings as a JSON string.
  Usage:
    {{- $settings := include "magda.gracefulShutdown.settings" . | mustFromJson }}
*/}}
{{- define "magda.gracefulShutdown.settings" -}}
  {{- $global := (.Values.global | default dict).gracefulShutdown | default dict }}
  {{- $local := .Values.gracefulShutdown | default dict }}
  {{- $settings := dict "enabled" true "preStopSleepSeconds" 10 "terminationGracePeriodSeconds" 30 }}
  {{- range $key := list "enabled" "preStopSleepSeconds" "terminationGracePeriodSeconds" }}
    {{- range $source := list $global $local }}
      {{- if and (hasKey $source $key) (not (kindIs "invalid" (index $source $key))) }}
        {{- $_ := set $settings $key (get $source $key) }}
      {{- end }}
    {{- end }}
  {{- end }}
  {{- if $settings.enabled }}
    {{- $sleep := $settings.preStopSleepSeconds | int }}
    {{- $grace := $settings.terminationGracePeriodSeconds | int }}
    {{- if lt $sleep 1 }}
      {{- fail (printf "gracefulShutdown.preStopSleepSeconds must be at least 1 (got %v); set gracefulShutdown.enabled to false to turn the preStop delay off" $settings.preStopSleepSeconds) }}
    {{- end }}
    {{- if le $grace $sleep }}
      {{- fail (printf "gracefulShutdown.terminationGracePeriodSeconds (%d) must be greater than gracefulShutdown.preStopSleepSeconds (%d), so the service has time to close its connections after the preStop delay" $grace $sleep) }}
    {{- end }}
    {{- $_ := set $settings "preStopSleepSeconds" $sleep }}
    {{- $_ := set $settings "terminationGracePeriodSeconds" $grace }}
  {{- end }}
  {{- $settings | mustToJson }}
{{- end -}}

{{/*
  Render the Pod level `terminationGracePeriodSeconds` field of a service Deployment,
  or nothing (Kubernetes default) when graceful shutdown is disabled.
  See "magda.gracefulShutdown.settings" for the values it reads.
  Parameters / Input: a dict with:
    `root`: the root scope.
    `indent`: the number of spaces to indent the output (placed on a new line).
  Usage (in the Pod spec, before `containers:`):
    {{- include "magda.terminationGracePeriodSeconds" (dict "root" . "indent" 6) }}
*/}}
{{- define "magda.terminationGracePeriodSeconds" -}}
  {{- $settings := include "magda.gracefulShutdown.settings" .root | mustFromJson }}
  {{- if $settings.enabled }}
    {{- printf "terminationGracePeriodSeconds: %d" ($settings.terminationGracePeriodSeconds | int) | nindent (.indent | int) }}
  {{- end }}
{{- end -}}

{{/*
  Render a container `lifecycle` field whose `preStop` hook sleeps before Kubernetes sends `SIGTERM`,
  so the Pod is removed from the Service endpoints while its server still accepts connections.
  Renders nothing when graceful shutdown is disabled.
  See "magda.gracefulShutdown.settings" for the values it reads.
  Parameters / Input: a dict with:
    `root`: the root scope.
    `indent`: the number of spaces to indent the output (placed on a new line).
  Usage (in a container):
    {{- include "magda.preStopLifecycle" (dict "root" . "indent" 8) }}
*/}}
{{- define "magda.preStopLifecycle" -}}
  {{- $settings := include "magda.gracefulShutdown.settings" .root | mustFromJson }}
  {{- if $settings.enabled }}
    {{- $lifecycle := dict "preStop" (dict "exec" (dict "command" (list "sleep" ($settings.preStopSleepSeconds | int | toString)))) }}
    {{- dict "lifecycle" $lifecycle | toYaml | nindent (.indent | int) }}
  {{- end }}
{{- end -}}
