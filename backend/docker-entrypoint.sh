#!/bin/sh
set -eu

echo "Applying database migrations..."
python -m alembic -c alembic.ini upgrade head

echo "Starting Huyanxia API on 0.0.0.0:${PORT:-80}..."
exec python -m uvicorn app.main:app \
  --host 0.0.0.0 \
  --port "${PORT:-80}" \
  --proxy-headers \
  --forwarded-allow-ips="*"
