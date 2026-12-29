# Controlled Deployment & Rollback Runbook (`lscs-mls-api`)

> **Guardrail:** Always deploy pre-built, CI-verified immutable images (by tag or `@sha256:` digest). **Never** build images on the VPS. Keep dev, staging, and production databases, secrets, and networks isolated.

## Pre-Deployment Checklist (Dev / Staging)
1. Verify VPS free disk (`>= 10 GiB`), RAM headroom, and CPU load.
2. Take a timestamped PostgreSQL backup **before** running migrations:
   ```sh
   pg_dump "$DB_URL" --format=custom --file="mls-backup-$(date -u +%Y%m%dT%H%M%SZ).dump"
   ```
3. Confirm environment variables are populated via secret manager / host env (see `api-v2/.env.example`):
   - Required: `POSTGRES_USER`, `POSTGRES_PASSWORD`, `DB_URL`, `JWT_SECRET` (CSPRNG >= 32 bytes), `CORS_ORIGINS` (exact HTTPS frontend origin(s), never `*`), `API_IMAGE`.
   - Staging OAuth: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` (`https://<api-host>/auth/google/callback`).
   - Keep `ENABLE_COURSE_SCRAPER=false` until scraper session provisioning and admin allowlist (`SCRAPER_ADMIN_EMAILS`) are explicitly approved.
4. Record the currently running `API_IMAGE` digest/tag for rollback before updating.

## Rollout
```sh
docker compose -f deploy/docker-compose.<env>.yml pull migrate api
docker compose -f deploy/docker-compose.<env>.yml up -d postgres
docker compose -f deploy/docker-compose.<env>.yml run --rm migrate
docker compose -f deploy/docker-compose.<env>.yml up -d api
```
Verify:
- `docker compose -f deploy/docker-compose.<env>.yml run --rm migrate node scripts/migrate.mjs --status` reports `0 pending`.
- `curl -fsS http://127.0.0.1:3000/health/live` returns `200`.
- `curl -fsS http://127.0.0.1:3000/health` returns `200` with `"database":"ok"`.
- Container sustains `healthy` with `0` restarts.

## Application Rollback
1. Set `API_IMAGE` back to the previously recorded immutable tag/digest.
2. Restart only `api` (skip `migrate` if no destructive schema change occurred):
   ```sh
   API_IMAGE="<previous-digest>" docker compose -f deploy/docker-compose.<env>.yml up -d --no-deps api
   ```
3. Confirm `/health` returns `200` and monitor logs (`docker compose -f deploy/docker-compose.<env>.yml logs --tail=50 api`).

## Database Rollback (Only If Migration Must Be Reverted)
1. Stop `api`: `docker compose -f deploy/docker-compose.<env>.yml stop api`.
2. Restore the pre-deploy custom-format dump into the target isolated database:
   ```sh
   pg_restore --clean --if-exists --no-owner --dbname="$DB_URL" mls-backup-<timestamp>.dump
   ```
3. Redeploy the previous `API_IMAGE` and re-verify `/health` and migration `--status`.

## Git Rollback Reference
- `lscs-mls-web` pre-PR-#29 `dev` HEAD: `6b81fbf` (`git revert 4aad22e`).
- `lscs-mls-api` pre-PR-#60 `dev` HEAD: `1b30de3`.
