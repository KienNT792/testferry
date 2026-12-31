{{- /* Every object starts with the release name, so that several builds can run in one namespace. */ -}}
{{- define "orders.labels" -}}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}
