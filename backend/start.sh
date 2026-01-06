#!/bin/sh
# Wrapper startup script for the backend.
# - Reads Postgres credentials from Docker secrets if available:
#     /run/secrets/pg_user and /run/secrets/pg_pw
# - Falls back to environment variables if secrets are not present.
# - Constructs DATABASE_URL when not explicitly provided.
# - Exports commonly-used env vars and starts uvicorn.
#
# Usage: the Dockerfile can use this as the container CMD. The script is POSIX sh compatible.

set -eu

# Helper to safely read secret file (strip trailing newline/carriage returns)
_read_secret() {
  file="$1"
  if [ -f "$file" ]; then
    # remove CR/LF
    tr -d '\r\n' < "$file"
  else
    return 1
  fi
}

# Read secrets if present
if secret_val=$(_read_secret /run/secrets/pg_user 2>/dev/null); then
  DB_USER="$secret_val"
fi

if secret_val=$(_read_secret /run/secrets/pg_pw 2>/dev/null); then
  DB_PASSWORD="$secret_val"
fi

# Allow other secret file names (optional)
if [ -z "${DB_USER:-}" ] && secret_val=$(_read_secret /run/secrets/POSTGRES_USER 2>/dev/null); then
  DB_USER="$secret_val"
fi
if [ -z "${DB_PASSWORD:-}" ] && secret_val=$(_read_secret /run/secrets/POSTGRES_PASSWORD 2>/dev/null); then
  DB_PASSWORD="$secret_val"
fi

# Fallback to env vars when secrets are not used
DB_USER="${DB_USER:-${POSTGRES_USER:-postgres}}"
DB_PASSWORD="${DB_PASSWORD:-${POSTGRES_PASSWORD:-postgres}}"

# Host/port/dbname fallbacks (can be provided via .env / docker-compose env_file)
DB_HOST="${DB_HOST:-${DATABASE_HOST:-postgres_db}}"
DB_PORT="${DB_PORT:-${DATABASE_PORT:-5432}}"
DB_NAME="${DB_NAME:-${POSTGRES_DB:-appdb}}"

# If DATABASE_URL is not provided, construct it
if [ -z "${DATABASE_URL:-}" ]; then
  # URL-encode minimal: replace newline/carriage and ensure no spaces; this is a simple approach.
  # For complex passwords with special chars, consider providing DATABASE_URL directly via env.
  DATABASE_URL="postgresql://${DB_USER}:${DB_PASSWORD}@${DB_HOST}:${DB_PORT}/${DB_NAME}"
  export DATABASE_URL
fi

# Export conventional/compat env vars some libraries expect
export POSTGRES_USER="${DB_USER}"
export POSTGRES_PASSWORD="${DB_PASSWORD}"
export POSTGRES_DB="${DB_NAME}"
export POSTGRES_HOST="${DB_HOST}"
export POSTGRES_PORT="${DB_PORT}"

# Optional: print a short, non-sensitive startup line (do not print secrets)
echo "Starting backend: app=main:app host=0.0.0.0 port=8080 db=${DB_HOST}:${DB_PORT}/${DB_NAME}"

# Execute the server process (replace with your desired server command if needed)
exec uvicorn main:app --host 0.0.0.0 --port 8080 --reload
