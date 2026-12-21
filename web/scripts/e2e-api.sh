#!/usr/bin/env bash
# Starts the API on :8000 against its own database, kikapu_e2e, freshly seeded. Local dev data is not touched.
# Needs: docker compose up -d db (from the repository root) and uv.
set -euo pipefail
cd "$(dirname "$0")/../../api"
docker compose -f ../docker-compose.yml exec -T db psql -U kikapu -d kikapu -c "DROP DATABASE IF EXISTS kikapu_e2e WITH (FORCE)"
docker compose -f ../docker-compose.yml exec -T db psql -U kikapu -d kikapu -c "CREATE DATABASE kikapu_e2e"
export DATABASE_URL="postgres://kikapu:kikapu@localhost:${KIKAPU_DB_PORT:-5432}/kikapu_e2e"
export DJANGO_SETTINGS_MODULE=config.settings.local
uv run python manage.py migrate --noinput
uv run python manage.py createcachetable
uv run python manage.py seed_demo --households 40 --guests 20 --live
exec uv run python manage.py runserver 8000 --noreload
