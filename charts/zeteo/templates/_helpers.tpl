{{- define "zeteo.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "zeteo.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{- define "zeteo.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
app.kubernetes.io/name: {{ include "zeteo.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{- /* Takes (dict "root" $ "component" "api"). */ -}}
{{- define "zeteo.selectorLabels" -}}
app.kubernetes.io/name: {{ include "zeteo.name" .root }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end }}

{{- define "zeteo.image" -}}
{{- printf "%s:%s" .Values.image.repository (default .Chart.AppVersion .Values.image.tag) }}
{{- end }}

{{- define "zeteo.migrateImage" -}}
{{- printf "%s:%s" .Values.migrations.image.repository (default .Chart.AppVersion .Values.migrations.image.tag) }}
{{- end }}

{{- define "zeteo.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "zeteo.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{- define "zeteo.ingressHost" -}}
{{- default (regexReplaceAll ":[0-9]+$" (urlParse .Values.publicUrl).host "") .Values.ingress.host }}
{{- end }}

{{- /*
Refuses a configuration Zeteo would refuse at start, so the release fails
here and not in a crash-looping pod.
*/ -}}
{{- define "zeteo.validate" -}}
{{- if not .Values.publicUrl }}
{{- fail "publicUrl is required: Zeteo's externally reachable https:// URL" }}
{{- end }}
{{- if not (hasPrefix "https://" .Values.publicUrl) }}
{{- fail "publicUrl must be an https:// URL" }}
{{- end }}
{{- if eq (toString .Values.trustProxy) "" }}
{{- fail "trustProxy is required: \"1\" behind a single ingress, a CIDR list, or \"false\" with no proxy" }}
{{- end }}
{{- if eq (toString .Values.trustProxy) "true" }}
{{- fail "trustProxy \"true\" is refused by Zeteo: it would trust any client's X-Forwarded-For" }}
{{- end }}
{{- if not .Values.tereo.url }}
{{- fail "tereo.url is required: the Tereo Zeteo signs in through" }}
{{- end }}
{{- if not .Values.tereo.clientId }}
{{- fail "tereo.clientId is required: the client id Zeteo's service account has in Tereo" }}
{{- end }}
{{- if not .Values.secrets.existingSecret }}
{{- fail "secrets.existingSecret is required: a Secret holding DATABASE_URL, REDIS_URL, ZETEO_MASTER_KEY, CURSOR_KEYS, CURSOR_KEY_ID, TEREO_CLIENT_SECRET and REQUEST_HANDLER_KEY (see the README)" }}
{{- end }}
{{- if or (lt (int .Values.api.replicaCount) 1) (lt (int .Values.worker.replicaCount) 1) }}
{{- fail "api.replicaCount and worker.replicaCount must each be at least 1: without a worker pod no scheduled refresh or housekeeping runs" }}
{{- end }}
{{- if le (int .Values.terminationGracePeriodSeconds) (int .Values.shutdownTimeoutSeconds) }}
{{- fail "terminationGracePeriodSeconds must exceed shutdownTimeoutSeconds, or a pod is killed mid-drain" }}
{{- end }}
{{- end }}

{{- /* Zeteo's configuration, shared by the api and worker pods. */ -}}
{{- define "zeteo.env" -}}
- name: PUBLIC_URL
  value: {{ .Values.publicUrl | quote }}
- name: TRUST_PROXY
  value: {{ .Values.trustProxy | toString | quote }}
- name: TEREO_URL
  value: {{ .Values.tereo.url | quote }}
- name: TEREO_CLIENT_ID
  value: {{ .Values.tereo.clientId | quote }}
{{- with .Values.tereo.publicUrl }}
- name: UI_TEREO_URL
  value: {{ . | quote }}
{{- end }}
{{- with .Values.ui.clientId }}
- name: UI_CLIENT_ID
  value: {{ . | quote }}
{{- end }}
{{- with .Values.mcp.allowedClients }}
- name: MCP_ALLOWED_CLIENTS
  value: {{ join "," . | quote }}
{{- end }}
{{- with .Values.sourceAllowedHosts }}
- name: SOURCE_ALLOWED_HOSTS
  value: {{ join "," . | quote }}
{{- end }}
- name: SHUTDOWN_TIMEOUT_SECONDS
  value: {{ .Values.shutdownTimeoutSeconds | toString | quote }}
- name: LOG_LEVEL
  value: {{ .Values.logLevel | quote }}
{{- with .Values.otelExporterEndpoint }}
- name: OTEL_EXPORTER_OTLP_ENDPOINT
  value: {{ . | quote }}
{{- end }}
{{- range $name, $value := .Values.env }}
- name: {{ $name }}
  value: {{ $value | toString | quote }}
{{- end }}
{{- end }}

{{- /* The Secret Zeteo reads its credentials from. */ -}}
{{- define "zeteo.envFrom" -}}
- secretRef:
    name: {{ .Values.secrets.existingSecret }}
{{- with .Values.extraEnvFrom }}
{{ toYaml . }}
{{- end }}
{{- end }}
