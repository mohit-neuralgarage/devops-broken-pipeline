# DevOps Broken Pipeline — Fixed

Node.js + Express API behind nginx, backed by PostgreSQL. Docker Compose for local, Kubernetes manifests included.

**Status:** all 19 issues fixed · stack verified running · `0` known vulnerabilities.

---

## Quick start

Requires Docker Engine 20.10+ and Compose v2. No Docker Desktop needed.

```bash
# 1. Generate .env  (see .env.example for the field reference)
cat > .env <<EOF
POSTGRES_USER=appuser
POSTGRES_PASSWORD=$(openssl rand -base64 24 | tr -d '=+/')
POSTGRES_DB=appdb
JWT_SECRET=$(openssl rand -base64 48 | tr -d '=+/')
EOF
chmod 600 .env

# 2. Build and start
docker compose up -d --build

# 3. Verify
curl http://localhost/          # {"message":"Hello","dbTime":"..."}
curl http://localhost/ready     # {"status":"ready"}
```

| Task | Command |
|---|---|
| Status | `docker compose ps` |
| Logs | `docker compose logs -f app` |
| Rebuild | `docker compose up -d --build` |
| Stop | `docker compose down` |
| Stop + wipe DB | `docker compose down -v` |

Compose fails fast with a named error if a variable is missing — it never substitutes a default.

> `.env` is read at first start only. Postgres bakes credentials in at initdb, so changing the password later needs `docker compose down -v`.

---

## Endpoints

| Path | Purpose | Checks DB? |
|---|---|---|
| `/` | Demo payload with DB timestamp | Yes |
| `/live` | Liveness — is the process alive? | **No** |
| `/ready` | Readiness — can it serve traffic? | Yes (503 if down) |
| `/health` | Alias of `/ready` | Yes |

Liveness deliberately skips the database. If it checked it, a DB outage would restart every replica and turn a degraded system into a total one.

---

## Issues found and fixed

`B` = blocker (stack could not run at all).

| # | | Issue | Root cause | Fix |
|---|---|---|---|---|
| 1 | `B` | `compose build` fails | `build: ./backend` — no such directory | Point at `./app` |
| 2 | `B` | `docker build` fails | `COPY src .` — no `src/` directory | `COPY server.js ./` |
| 3 | `B` | Cannot reach Postgres | `DATABASE_HOST: dbserver` (service is `db`); port `5433` (Postgres uses `5432`) | `db` / `5432` |
| 4 | `B` | nginx 502 | `proxy_pass http://application:3001` — wrong host and port | `app:3000` |
| 5 | `B` | K8s `CrashLoopBackOff` | `command: ["node","index.js"]` overrides image `CMD`; no `index.js` exists | Removed override |
| 6 | `B` | Health check always fails | `/health` hardcoded to `res.status(500)` | Split into real `/live` + `/ready` |
| 7 | | Hardcoded credentials | `user:'postgres', password:'password'` in source and Compose | Env-sourced, fail fast if absent |
| 8 | | Liveness probe 404s | Probe targets `/live`; route never existed | Route added |
| 9 | | No reconnect after DB blip | `pg.Client` is a single connection | `pg.Pool` + retry with backoff |
| 10 | | Startup race | `depends_on` waits for container start, not readiness | `condition: service_healthy` + `pg_isready` |
| 11 | | Requests dropped on deploy | No `SIGTERM` handler; Node ran as PID 1 | Graceful drain + `dumb-init` |
| 12 | | Non-reproducible builds | `npm install`, no lockfile, caret ranges | `npm ci` + committed lockfile + exact pins |
| 13 | | Pods unreachable | No `Service` object | `Service` + `ConfigMap` added |
| 14 | | Ran as root | No `USER` / `securityContext` | Non-root everywhere |
| 15 | | Database data loss | No volume — data in container layer | Named `pgdata` volume |
| 16 | | No CI | `.github/` did not exist at all | Workflow: build + scan + smoke test |
| 17 | | Secrets committable | No `.gitignore` | `.gitignore` + `.env.example` |
| 18 | | 7 CVEs (3 High) | `express@4.19.2` transitives — `path-to-regexp` ReDoS, `send` XSS, `body-parser` DoS | Bumped to `4.22.2` → **0 vulns** |
| 19 | | CRLF corruption | Windows line endings appended `\r` to the DB password | Normalised to LF |

---

## Further enhancements for production readiness

Beyond fixing the breakage, the following were added:

| Area | Added |
|---|---|
| **App** | Startup env validation (no silent defaults) · pooled connections with timeouts · retry with backoff · graceful drain on `SIGTERM` · `helmet` · 100 kb body limit · structured JSON logs · central 404 + error middleware, no stack traces leaked |
| **Image** | Multi-stage build · Alpine base · `NODE_ENV=production` · runs as `node` (uid 1000) · `dumb-init` as PID 1 · `.dockerignore` · `HEALTHCHECK` |
| **Compose** | Healthchecks on `app` and `db` with readiness gating · pinned tags (no `:latest`) · `restart: unless-stopped` · named volume · read-only config mount · isolated network · app not published to host, reachable only via nginx |
| **nginx** | Runtime DNS re-resolution (`resolver` + variable upstream) · forwards `Host` / `X-Real-IP` / `X-Forwarded-*` · connect, send and read timeouts · `server_tokens off` · security headers |
| **Kubernetes** | `Service` + `ConfigMap` · Secret as template only · startup, liveness and readiness probes · CPU and memory requests + limits · `runAsNonRoot`, `readOnlyRootFilesystem`, `allowPrivilegeEscalation: false`, `capabilities: drop [ALL]`, `seccompProfile: RuntimeDefault` · 30s termination grace · rolling update with `maxUnavailable: 0` · 2 replicas |
| **CI** | Actions pinned by commit SHA, not mutable tags · `npm ci` → test → build → Trivy scan (fails on HIGH/CRITICAL) → smoke test against the live stack |

Two of these are worth calling out, because the obvious one-line fix looks fine and then fails intermittently in production:

- **nginx DNS caching.** A literal hostname in `proxy_pass` is resolved once at startup and cached forever, so nginx keeps 502-ing after the app container is recreated with a new IP. The `resolver` + variable upstream forces re-resolution.
- **The CI smoke test.** It boots the real stack and polls `/ready`. Every bug in the table above only surfaces at build or run time — no amount of static review would have caught them.

---

## Verification

```
docker compose ps          app healthy · db healthy · nginx up
GET /                      200  {"message":"Hello","dbTime":"2026-07-29T10:03:14.275Z"}
GET /ready                 200  {"status":"ready"}
GET /live                  200  {"status":"alive"}
GET /does-not-exist        404  {"error":"not found"}
docker compose exec app id uid=1000(node) gid=1000(node)
db identity                appuser @ appdb · PostgreSQL 16.3
SIGTERM                    {"level":"info","msg":"received SIGTERM, draining connections"}
npm audit                  found 0 vulnerabilities
```

Startup order observed: `db Started → db Healthy → app Started → app Healthy → nginx Started` — readiness gating working, no race.

**Failure-mode test**

```bash
docker compose stop db
curl -s -o /dev/null -w 'ready=%{http_code}\n' http://localhost/ready   # 503
curl -s -o /dev/null -w 'live=%{http_code}\n'  http://localhost/live    # 200
docker compose start db                                                 # self-heals
```

Readiness fails while liveness holds — the pod leaves rotation instead of being restart-looped.

---

## Assumptions

- `app/` is the real service directory; `backend/` was never meant to exist
- Flat file layout is authoritative — only the Dockerfile `COPY` and the k8s `command` disagreed
- Postgres on `5432`, app on `3000`
- `postgres`/`password` was a hardcoded default, not a credential that had to be matched
- Single service, single database; migrations out of scope

---

## Known limitations

**K8s manifests are structurally correct but not deployable as-is**, by design:
- `image:` has a `REPLACE_WITH_DIGEST` placeholder — needs a real registry and digest
- `app-secret` must be created out-of-band (see `kubernetes/secret.example.yaml`)
- `DATABASE_HOST` points at a `postgres` Service with no StatefulSet included

**Next steps**
1. Node 20 left maintenance April 2026 — move base image to `node:22-alpine`
2. No test suite yet; `npm test` is a placeholder
3. Add TLS at nginx (HTTP only today)
4. Rotate the original `postgres`/`password` — permanent in Git history
5. Add Postgres StatefulSet (or managed RDS / Cloud SQL) plus backup and restore
6. Add SBOM, cosign signing, Dependabot

---

## Layout

```
├── app/
│   ├── .dockerignore
│   ├── Dockerfile           multi-stage, non-root, dumb-init
│   ├── package.json         exact pins
│   ├── package-lock.json    committed for npm ci
│   └── server.js            pooling, retry, probes, graceful shutdown
├── kubernetes/
│   ├── deployment.yaml      ConfigMap + Service + Deployment
│   └── secret.example.yaml  template only — no real values
├── nginx/nginx.conf         runtime DNS re-resolution, headers, timeouts
├── .github/workflows/ci.yml build → scan → smoke test
├── docker-compose.yml       healthcheck gating, pinned images, volume
├── .env.example             template — commit this
└── .env                     real secrets — gitignored, never commit
```
