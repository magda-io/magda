### Deploy the F5 NGINX Ingress Controller

Magda's ingress chart renders for the [F5 NGINX Ingress Controller](https://github.com/nginx/kubernetes-ingress) by default (`ingress.controller: f5-nginx`). The community ingress-nginx controller is retired. See the [F5 NGINX guide](../../../docs/docs/agent-workspace-deployment/f5-nginx-ingress.md) for the settings, and for moving an existing install off ingress-nginx.

```bash
helm repo add nginx-stable https://helm.nginx.com/stable
helm repo update

helm upgrade --install nginx-ingress nginx-stable/nginx-ingress \
  --namespace nginx-ingress --create-namespace --version 2.9.1 \
  -f f5-nginx-values.yaml --wait
```

Before upgrading the controller, apply its CRDs: Helm doesn't upgrade them.

```bash
kubectl apply --server-side --force-conflicts \
  -f https://raw.githubusercontent.com/nginx/kubernetes-ingress/v<controller-version>/deploy/crds.yaml
```
