{{/* vim: set filetype=mustache: */}}

{{- define "magda.registry-deployment" }}
apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{ .name }}
spec:
  replicas: {{ .deploymentConfig.replicas | default 1 }}
  strategy:
    rollingUpdate:
      maxUnavailable: {{ .root.Values.global.rollingUpdate.maxUnavailable | default 0 }}
  selector:
    matchLabels:
      service: {{ .name }}
  template:
    metadata:
      annotations:
        checksum/config: {{ include "magda.registry-api.appConfig" .root | sha256sum | quote }}
      labels:
        service: {{ .name }}
    spec:
{{- if and (.root.Capabilities.APIVersions.Has "scheduling.k8s.io/v1") .root.Values.global.enablePriorityClass }}
      priorityClassName: magda-8
{{- end }}
      {{- include "magda.imagePullSecrets" .root | indent 6 }}
      {{- include "magda.terminationGracePeriodSeconds" (dict "root" .root "indent" 6) }}
      containers:
      - name: {{ .name }}
        env:
        - name: JWT_SECRET
          valueFrom:
            secretKeyRef:
              name: auth-secrets
              key: jwt-secret
        {{- include "magda.db-client-credential-env" (dict "dbName" "registry-db" "dbUserEnvName" "POSTGRES_USER" "dbPasswordEnvName" "POSTGRES_PASSWORD" "root" .root)  | indent 8 }}
        {{- include "magda.db-client-sslmode-env" .root | indent 8 }}
        image: {{ include "magda.image" .root | quote }}
        imagePullPolicy: {{ include "magda.imagePullPolicy" .root | quote }}
        {{- include "magda.preStopLifecycle" (dict "root" .root "indent" 8) }}
        ports:
        - containerPort: 6101
        command:
        - "bin/magda-registry-api"
{{- if not (empty .root.Values.jvmInitialHeapSize) }}
        - "-J-Xms{{ .root.Values.jvmInitialHeapSize }}"
{{- end }}
{{- if not (empty .root.Values.jvmMaxHeapSize) }}
        - "-J-Xmx{{ .root.Values.jvmMaxHeapSize }}"
{{- end }}
{{- if and (empty .root.Values.jvmMaxHeapSize) .root.Values.jvmMaxRamPercentage }}
        - "-J-XX:MaxRAMPercentage={{ .root.Values.jvmMaxRamPercentage | printf "%.2f" }}"
{{- end }}
{{- if and (empty .root.Values.jvmInitialHeapSize) .root.Values.jvmInitialRamPercentage }}
        - "-J-XX:InitialRAMPercentage={{ .root.Values.jvmInitialRamPercentage | printf "%.2f" }}"
{{- end }}
{{- if and (empty .root.Values.jvmInitialHeapSize) .root.Values.jvmMinRamPercentage }}
        - "-J-XX:MinRAMPercentage={{ .root.Values.jvmMinRamPercentage | printf "%.2f" }}"
{{- end }}
{{- if .root.Values.jvmPrintFlagsFinal }}
        - "-J-XX:+PrintFlagsFinal"
{{- end }}
        - "-Dconfig.file=/etc/config/deploy-application.conf"
        - "-Drole={{ .role }}"
        - "-Dakka.http.server.request-timeout={{ .deploymentConfig.requestTimeout }}"
        - "-Dakka.http.server.idle-timeout={{ .deploymentConfig.idleTimeout }}"
        - "-Dhttp.externalUrl.v0={{ .root.Values.global.externalUrl }}/api/v0/registry"
{{- if .root.Values.global.enableLivenessProbes }}
        livenessProbe:
          httpGet:
            path: /v0/status/live
            port: 6101
          initialDelaySeconds: 60
          periodSeconds: 10
          timeoutSeconds: {{ .root.Values.livenessProbe.timeoutSeconds | default 10 }}
        readinessProbe:
          httpGet:
            path: /v0/status/ready
            port: 6101
          initialDelaySeconds: 60
          periodSeconds: 10
          timeoutSeconds: 10
{{- end }}
        resources:
{{ .deploymentConfig.resources | default .root.Values.resources | toYaml | indent 10 }}
        volumeMounts:
        - name: app-config-volume
          mountPath: /etc/config
{{- if eq (include "magda.postgres-client-ca-enabled" .root) "true" }}
        {{- include "magda.postgres-client-ca-volumemount" .root | nindent 8 }}
{{- end }}
      volumes:
      - name: app-config-volume
        configMap:
          name: registry-api-app-conf
{{- if eq (include "magda.postgres-client-ca-enabled" .root) "true" }}
      {{- include "magda.postgres-client-ca-volume" .root | nindent 6 }}
{{- end }}
{{- end }}
        
{{/*
  Generate the raw app-conf.json from global and local values.
  It will also consider older version config format for best backward compatibility effort.
  Usage:
    deploy-application.conf: {{ include "magda.registry-api.appConfig" . | quote }}
    OR
    checksum/config: {{ include "registry-api.appConfig" . | sha256sum }}
*/}}
{{- define "magda.registry-api.appConfig" -}}
{{- $appConfigDictInVal := (get .Values "appConfig") | default dict | mustDeepCopy }}
{{- $scalikejdbc := get $appConfigDictInVal "scalikejdbc" | default dict }}
{{- $scalikejdbcGlobal := get $scalikejdbc "global" | default dict }}
{{- $loggingSQLAndTime := get $scalikejdbcGlobal "loggingSQLAndTime" | default dict }}
{{- if not (hasKey $loggingSQLAndTime "logLevel") }}
{{- $_ := set $loggingSQLAndTime "logLevel" (get .Values.global "logLevel" | default "INFO") }}
{{- $_ := set $scalikejdbcGlobal "loggingSQLAndTime" $loggingSQLAndTime }}
{{- $_ := set $scalikejdbc "global" $scalikejdbcGlobal }}
{{- $_ := set $appConfigDictInVal "scalikejdbc" $scalikejdbc }}
{{- end }}
{{- $akka := get $appConfigDictInVal "akka" | default dict }}
{{- if not (hasKey $akka "loglevel") }}
{{- $_ := set $akka "loglevel" (get .Values.global "logLevel" | default "INFO") }}
{{- $_ := set $appConfigDictInVal "akka" $akka }}
{{- end }}
{{- $appConfigDict := dict }}
{{- $dbCfg := .Values.db | default dict }}
{{- if $dbCfg | empty | not }}
  {{- $dbDefaultCfg := dict }}
  {{- if hasKey $dbCfg "poolInitialSize" }}
  {{- $_ := set $dbDefaultCfg "poolInitialSize" (get $dbCfg "poolInitialSize") }}
  {{- end }}
  {{- if hasKey $dbCfg "poolMaxSize" }}
  {{- $_ := set $dbDefaultCfg "poolMaxSize" (get $dbCfg "poolMaxSize") }}
  {{- end }}
  {{- if hasKey $dbCfg "poolConnectionTimeoutMillis" }}
  {{- $_ := set $dbDefaultCfg "poolConnectionTimeoutMillis" (get $dbCfg "poolConnectionTimeoutMillis") }}
  {{- end }}
  {{- $_ := set $appConfigDict "db" (dict "default" $dbDefaultCfg) }}
{{- end }}
{{- $appConfigDict = mergeOverwrite dict $appConfigDictInVal (deepCopy $appConfigDict) }}
{{- if hasKey .Values "validateJsonSchema" }}
{{- $_ := set $appConfigDict "validateJsonSchema" .Values.validateJsonSchema }}
{{- end }}
{{- /*
  registry-api connects via pgjdbc, which does not read PGSSLMODE. Carry the
  resolved sslmode as a JDBC URL parameter instead. Only append when the URL
  doesn't already specify one, so a user who hand-writes the full URL keeps
  control.
*/}}
{{- $dbSection := (get $appConfigDict "db") | default dict }}
{{- $dbDefault := (get $dbSection "default") | default dict }}
{{- $dbUrl := (get $dbDefault "url") | default "" | toString }}
{{- /*
  Detect an existing `sslmode` *query parameter*, not merely the substring
  `sslmode=` anywhere in the URL — a password or path that happens to contain
  `sslmode=` must not suppress the append. Split off the query string (everything
  after the first `?`) and look for a parameter whose key is `sslmode`
  (case-insensitively, since pgjdbc treats property names case-insensitively).
*/}}
{{- $hasSslmode := false }}
{{- if contains "?" $dbUrl }}
{{- $query := $dbUrl | splitList "?" | rest | join "?" }}
{{- range ($query | splitList "&") }}
{{- if hasPrefix "sslmode=" (. | lower) }}
{{- $hasSslmode = true }}
{{- end }}
{{- end }}
{{- end }}
{{- if and $dbUrl (not $hasSslmode) }}
{{- $separator := ternary "&" "?" (contains "?" $dbUrl) }}
{{- $_ := set $dbDefault "url" (printf "%s%ssslmode=%s" $dbUrl $separator (include "magda.postgres-client-sslmode" .)) }}
{{- $_ := set $dbSection "default" $dbDefault }}
{{- $_ := set $appConfigDict "db" $dbSection }}
{{- end }}
{{- /*
  When a CA secret is configured, also carry its mounted path as pgjdbc's
  `sslrootcert` parameter (pgjdbc ignores PGSSLROOTCERT). No secret => no
  `sslrootcert=` is appended. Only append when not already present.
*/}}
{{- $dbUrl2 := (get $dbDefault "url") | default "" | toString }}
{{- if and (eq (include "magda.postgres-client-ca-enabled" .) "true") $dbUrl2 (not (contains "sslrootcert=" ($dbUrl2 | lower))) }}
{{- $sep := ternary "&" "?" (contains "?" $dbUrl2) }}
{{- $_ := set $dbDefault "url" (printf "%s%ssslrootcert=/etc/magda/postgresql-ca/root.crt" $dbUrl2 $sep) }}
{{- $_ := set $dbSection "default" $dbDefault }}
{{- $_ := set $appConfigDict "db" $dbSection }}
{{- end }}
{{- mustToRawJson $appConfigDict }}
{{- end -}}