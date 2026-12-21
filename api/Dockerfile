# The API image, used by Railway (railway.json builder DOCKERFILE) and by docker compose for end-to-end tests.
FROM python:3.12-slim AS base

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PROJECT_ENVIRONMENT=/opt/venv \
    PATH="/opt/venv/bin:$PATH"

COPY --from=ghcr.io/astral-sh/uv:0.10 /uv /usr/local/bin/uv

WORKDIR /app
COPY pyproject.toml uv.lock .python-version ./
RUN uv sync --frozen --no-dev --no-install-project

COPY . .
# Static files (Django admin) are collected at build time. The key only exists for this one command.
RUN SECRET_KEY=build-only DJANGO_SETTINGS_MODULE=config.settings.production \
    python manage.py collectstatic --noinput

RUN useradd --create-home --uid 10001 kikapu && chown -R kikapu /app
USER kikapu

ENV DJANGO_SETTINGS_MODULE=config.settings.production
EXPOSE 8000
# No access log: search URLs carry phone numbers (docs/decisions.md D31).
CMD ["sh", "-c", "gunicorn config.wsgi --workers 3 --threads 2 --timeout 30 --bind 0.0.0.0:${PORT:-8000}"]
