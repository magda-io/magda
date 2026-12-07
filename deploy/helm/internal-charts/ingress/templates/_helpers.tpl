{{- /*
"true" when the Ingresses are rendered for the F5 NGINX Ingress Controller,
empty for community ingress-nginx. GCE ingress (`ingressClass: gce`) always
gets the single ingress-nginx-style Ingress, whose nginx annotations it ignores.
*/ -}}
{{- define "magda.ingress.isF5" -}}
{{- $controller := .Values.controller | default "f5-nginx" -}}
{{- if not (has $controller (list "f5-nginx" "ingress-nginx")) -}}
{{- fail (printf "ingress.controller must be `f5-nginx` or `ingress-nginx`; got %q" $controller) -}}
{{- end -}}
{{- if and (eq $controller "f5-nginx") (ne (.Values.ingressClass | default "") "gce") -}}
true
{{- end -}}
{{- end -}}
