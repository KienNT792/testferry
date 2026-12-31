{{- /* Every object starts with the release name, so that several builds can run in one namespace. */ -}}
{{- define "testferry.labels" -}}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{- define "testferry.pod" -}}
enableServiceLinks: false
{{- with .Values.serviceAccount }}
serviceAccountName: {{ . }}
{{- end }}
{{- with .Values.imagePullSecret }}
imagePullSecrets:
  - name: {{ . }}
{{- end }}
{{- with .Values.nodeSelector }}
nodeSelector: {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.tolerations }}
tolerations: {{- toYaml . | nindent 2 }}
{{- end }}
{{- end }}

{{- /* "secret:<name>/<key>" reads a Secret that exists in the namespace. Everything else is a plain value. */ -}}
{{- define "testferry.env" -}}
{{- range $name, $value := .env }}
- name: {{ $name }}
{{- if hasPrefix "secret:" (toString $value) }}
{{- $parts := splitList "/" (trimPrefix "secret:" $value) }}
  valueFrom:
    secretKeyRef:
      name: {{ first $parts }}
      key: {{ last $parts }}
{{- else }}
  value: {{ tpl (toString $value) $.root | quote }}
{{- end }}
{{- end }}
{{- end }}

{{- /* A pod waits until other parts of the release answer. */ -}}
{{- define "testferry.wait" -}}
- name: wait
  image: {{ .root.Values.tests.image }}
  command: [sh, {{ .root.Values.tests.scripts }}/wait.sh]
  args:
{{- range .for }}
    - {{ tpl . $.root | quote }}
{{- end }}
{{- end }}
