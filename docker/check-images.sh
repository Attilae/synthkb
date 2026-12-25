#!/usr/bin/env bash
# Builds the production images, starts them, and checks what a deploy depends on.
set -euo pipefail
cd "$(dirname "$0")/.."
compose=(docker compose -f compose.images.yml)
finish() {
  status=$?
  [ $status -eq 0 ] || "${compose[@]}" logs --tail 40 || true
  "${compose[@]}" down --volumes >/dev/null 2>&1
  exit $status
}
trap finish EXIT

"${compose[@]}" up --build --detach --quiet-pull
web=http://localhost:53000
curl --fail --silent --show-error --retry 30 --retry-delay 1 --retry-all-errors "$web/api/health" >/dev/null
echo "web is healthy, so its migration worked"

for user in web api worker; do
  [ "$("${compose[@]}" exec -T $user id -u)" != 0 ] || { echo "$user runs as root"; exit 1; }
done

# The API must answer on IPv4 and IPv6: Railway's private network can use either.
for host in 127.0.0.1 ::1; do
  "${compose[@]}" exec -T api python - "$host" <<'PY'
import http.client, sys, time
for attempt in range(30):
    try:
        connection = http.client.HTTPConnection(sys.argv[1], 8000, timeout=5)
        connection.request("GET", "/health")
        assert connection.getresponse().status == 200
        break
    except ConnectionRefusedError:
        time.sleep(1)
else:
    sys.exit(f"no answer on {sys.argv[1]}")
PY
  echo "api answers on $host"
done

# The web app reaches the API, and the catalog query runs on a new database.
"${compose[@]}" exec -T web node -e '
  fetch(process.env.AI_SERVICE_URL + "/catalog").then((r) => process.exit(r.ok ? 0 : 1))'
# The research agent saves its steps in tables that LangGraph makes during the migration.
"${compose[@]}" exec -T api python -c '
from synthkb.database import get_engine
from synthkb.research_runs import checkpointer
with checkpointer(get_engine()) as saver:
    assert saver.get_tuple({"configurable": {"thread_id": "none"}}) is None'
echo "the research agent can save its steps"
page=$(curl --fail --silent "$web/sign-up")
grep -q "invite-only" <<<"$page"
curl --fail --silent --head "$web/" | grep -qi "x-frame-options: SAMEORIGIN"
[ "$(curl --fail --silent --output /dev/null --write-out '%{content_type}' "$web/picture")" = image/png ]
# Pictures of items are drawn on request, which needs the fonts.
"${compose[@]}" exec -T web test -f assets/archivo-heading.ttf
grep -q "$web/picture" <<<"$(curl --fail --silent -A Slackbot "$web/")"
echo "links have a picture"
echo "pages render, the catalog answers, and sign-up needs an invitation"

# Sign-in attempts are limited per visitor, not for everyone together.
attempt() {
  curl --silent --output /dev/null --write-out '%{http_code}' "$web/api/auth/sign-in/email" \
    -H "X-Real-IP: $1" -H "Origin: $web" -H 'Content-Type: application/json' \
    -d '{"email":"nobody@example.com","password":"wrong password"}'
}
for _ in 1 2 3; do attempt 203.0.113.1 >/dev/null; done
[ "$(attempt 203.0.113.1)" = 429 ]
[ "$(attempt 203.0.113.2)" = 401 ]
echo "sign-in attempts are limited per visitor"

# The PDF reader is a child process without environment variables.
"${compose[@]}" exec -T worker python -c '
from synthkb.parse import ParseError, parse_pdf
try:
    parse_pdf(b"not a pdf")
except ParseError as exc:
    assert "could not be read" in str(exc), exc'
echo "the PDF reader starts"

"${compose[@]}" exec -T web node_modules/.bin/auth create-admin --yes \
  --email admin@example.com --password "correct horse battery" >/dev/null
echo "an admin can be created"

"${compose[@]}" stop worker api web >/dev/null 2>&1
for service in worker api web; do
  code=$(docker inspect --format '{{.State.ExitCode}}' "$("${compose[@]}" ps --all --quiet $service)")
  [ "$code" != 137 ] || { echo "$service had to be killed"; exit 1; }
  echo "$service stopped by itself ($code)"
done
