
## Root Causes and Fixes

| Issue | Root Cause | Fix |
| --- | --- | --- |
| Docker Compose build failed | Compose pointed to `./backend`, but the app is in `./app`. | Changed build path to `./app`. |
| Docker image could not start correctly | Dockerfile copied `src`, but the app entrypoint is `server.js`. | Copied `server.js` and ran `node server.js`. |
| Docker image was larger than needed | Runtime used full `node:20` image and installed deps in one stage. | Changed to multi-stage `node:20-alpine` image with production deps only. |
| App could not connect to Postgres | DB host/port were wrong: `dbserver:5433`. Compose service is `db` and Postgres listens on `5432`. | Set `DATABASE_HOST=db` and `DATABASE_PORT=5432`. |
| DB config was hardcoded | App had DB user, password, and database name hardcoded in `server.js`. | Moved DB config to environment variables. |
| Nginx returned `502` | Nginx pointed to `application:3001`, but the Compose service is `app` on port `3000`. | Changed upstream to `app:3000`. |
| Kubernetes Service had no endpoints | Service selector used `app: broken-app`, but pods used `app: broken`. | Updated Service selector to `app: broken`. |
| Kubernetes pod crashed | Deployment ran `node index.js`, but the app file is `server.js`. | Changed command to `node server.js`. |
| Kubernetes tried to pull local image | Local Minikube image `broken-app:latest` is not in a registry. | Added `imagePullPolicy: Never`. |
| Kubernetes app config was missing | Deployment referenced secrets/config that were not properly defined. | Added `ConfigMap` for non-secret config and `Secret` for password/JWT. |
| Kubernetes liveness probe failed | Probe used `/live`, but the app does not expose that route. | Changed liveness probe path to `/`. |

## Run With Docker Compose

```bash
docker compose up --build
```

Test:

```bash
curl http://localhost/
```

Expected:

```text
Hello
```

## Run With Minikube

```bash
minikube start
eval $(minikube docker-env)
docker build -t broken-app:latest ./app
kubectl apply -f kubernetes/configmap.yaml
kubectl apply -f kubernetes/secret.yaml
kubectl apply -f kubernetes/service.yaml
kubectl apply -f kubernetes/deployment.yaml
kubectl rollout status deployment/broken-app
curl http://$(minikube ip):32000/
```

Expected:

```text
Hello
```

## Validation

```bash
docker build -t broken-app:latest ./app
docker compose config
kubectl apply --dry-run=client -f kubernetes/configmap.yaml -f kubernetes/secret.yaml -f kubernetes/service.yaml -f kubernetes/deployment.yaml
```
