# Controlled Deployment, Dokploy Alignment & Rollback Runbook (`lscs-mls-api`)

> **Guardrail:** Always deploy pre-built, CI-verified immutable images (by tag or `@sha256:` digest). **Never** build images on the VPS. Keep dev, staging, and production databases, secrets, and networks isolated.

## Dokploy / Swarm Alignment (No Duplicate Infrastructure)
- **Ingress & TLS:** Do **not** deploy a second reverse proxy or certbot container. Existing Dokploy Traefik terminates TLS and routes domains over the existing `dokploy-network`.
- **Ports (no collisions):** Standalone loopback defaults are `dev: 127.0.0.1:3100 -> 3000` and `staging: 127.0.0.1:3200 -> 3000` (avoiding Next.js `3000`/`3001`). When deploying inside Dokploy behind Traefik, remove `ports:` and attach only `api` to `dokploy-network`; keep `postgres` on the internal-only network (`internal: true`). Standalone Compose attaches only the API to a second egress network for Google OAuth; retain an outbound HTTPS route in Dokploy.
- **Database reuse:** If Dokploy already provides a managed PostgreSQL 18 service for the target environment, omit the `postgres` service from Compose and point `DB_URL` at the existing isolated database.
- **PostgreSQL 18 volume path:** Mount persistent volumes to **`/var/lib/postgresql`** (NOT `/var/lib/postgresql/data`). PostgreSQL 18+ nests `PGDATA` at `/var/lib/postgresql/18/docker`.
- **Swarm resource limits:** Limits and reservations are declared under `deploy.resources` (honored by both Compose v2 and Swarm). Note: `depends_on: service_completed_successfully` is Compose v2 only — in Swarm mode, run `migrate` explicitly as a pre-deploy gate before updating the `api` service.
- **Frontend build-time env:** `lscs-mls-web` bakes `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_GOOGLE_CLIENT_ID` at **Docker build time** via `--build-arg`. Build distinct immutable images per environment (or promote via approved build config) — runtime env changes do **not** update static Next.js client bundles.

## Mandatory Deployment Gates (Still Open)
1. **Existing database migration (Issue #56):** Confirm whether any `legacy-v1` MySQL production data must be backfilled into PostgreSQL 18 (or if starting fresh). Always back up before running migrations. The initial migration refuses an untracked existing MLS schema; review and baseline it explicitly rather than treating it as fresh. `--status` is read-only.
2. **Live Google OAuth verification (Issue #40):** Register environment-specific redirect URIs (`https://<api-host>/auth/google/callback`) and test sign-in with both a verified `@dlsu.edu.ph` account (must succeed & store user) and a non-DLSU account (must return `403` & not insert user).
3. **Scraper remains disabled:** Keep `ENABLE_COURSE_SCRAPER=false` until an authorized institutional data source / session workflow replaces interactive Turnstile handling in `src/scripts/login.ts`.
4. **Google `tokeninfo` nonproduction constraint:** `api-v2` validates Google tokens via officially supported `POST https://oauth2.googleapis.com/tokeninfo` (plus `/oauth2/v3/userinfo` for `access_token` flows), enforcing `aud`, `iss`, `exp`, `email_verified`, `@dlsu.edu.ph`, required `hd`, and `sub`. Google explicitly notes `tokeninfo` is intended for dev/debugging due to extra network round-trips and throttling risk. This is acceptable for low-traffic nonproduction dev/staging restoration, **not** claimed production-ready — adopt local JWKS verification (e.g., `google-auth-library`) before high-traffic production release.
5. **Immutable publishing & acceptance fixture:** Use `.github/workflows/publish-image.yml` (manual `workflow_dispatch`, Trivy-gated, `@sha256:` digest output) to publish nonproduction images; never build on the VPS or deploy `latest`. For isolated acceptance while the scraper is disabled, an owner-approved synthetic fixture is provided at `api-v2/scripts/fixtures/acceptance-courses.sql` (do not run against production).

## Coordinated Merge Sequence (Preserve Attribution & History)
Do **not** merge or deploy until all reviewers sign off:
1. **`dlsu-lscs/lscs-mls-api` PR #60 (`fix/docker-deployment-reliability` → `dev`):** Contains the merge commit of `origin/feat/49-env-config-v2` (PR #59), preserving `Jeck-bot`'s original commits and authorship untouched.
   - **Use a merge commit (NOT squash merge)** so `Jeck-bot`'s commits remain distinct in `dev` history!
2. **`dlsu-lscs/lscs-mls-api` PR #59 (`feat/49-env-config-v2`):** After PR #60 merges, close PR #59 with a reference note pointing to the merge commit (or let GitHub auto-mark it merged if commits match) — do **not** delete contributor branch `feat/49-env-config-v2` without `Jeck-bot`'s confirmation.
3. **`dlsu-lscs/lscs-mls-web` PR #30 (`fix/api-v2-contract-alignment` → `dev`):** Merge immediately after (or alongside) API PR #60 so the aligned `cid`/`tid`/`eid`, `/users/:id/courses`, `/courses/*`, and cookie JWT contracts ship in lockstep.

## Rollout (Standalone Compose Mode)
1. Verify VPS free disk (`>= 10 GiB`), RAM headroom, and CPU load.
2. Take a timestamped PostgreSQL backup **before** migrations:
   ```sh
   pg_dump "$DB_URL" --format=custom --file="mls-backup-$(date -u +%Y%m%dT%H%M%SZ).dump"
   ```
3. Record the currently running `API_IMAGE` digest/tag for rollback. A Docker liveness probe uses `/health/live`; separately require database readiness via `/health`. Do not make transient database outages trigger Swarm task replacements.
4. Pull, migrate, activate, and verify:
   ```sh
   docker compose -f deploy/docker-compose.<env>.yml pull migrate api
   docker compose -f deploy/docker-compose.<env>.yml up -d postgres
   docker compose -f deploy/docker-compose.<env>.yml run --rm migrate
   docker compose -f deploy/docker-compose.<env>.yml up -d api
   ```
   - `docker compose -f deploy/docker-compose.<env>.yml run --rm migrate node scripts/migrate.mjs --status` must report `0 pending`.
   - `GET /health/live` → `200`; `GET /health` → `200` with `"database":"ok"`; `restarts=0`.

## Rollback
- **Application rollback:** Restore previous `API_IMAGE` digest and run `API_IMAGE="<prev>" docker compose -f deploy/docker-compose.<env>.yml up -d --no-deps api`.
- **Database rollback (only if migration must be reverted):** Stop `api`, restore `pg_restore --clean --if-exists --no-owner --dbname="$DB_URL" mls-backup-<ts>.dump`, redeploy previous `API_IMAGE`, and re-verify `/health` and `migrate --status`.
- **Git rollback references:** `lscs-mls-web` pre-PR-#29 `dev` = `6b81fbf` (`git revert 4aad22e`); `lscs-mls-api` pre-PR-#60 `dev` = `1b30de3`.
