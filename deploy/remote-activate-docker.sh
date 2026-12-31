#!/usr/bin/env bash
# Контейнерный прод mailing52 на mailing52.ru
set -euo pipefail

APP=/opt/mailing52
cd "$APP"

mkdir -p "$APP/data" "$APP/.wa-auth" "$APP/certbot/www" "$APP/certbot/conf" "$APP/dist"
# uid/gid совпадают с USER mailing52 в Dockerfile
chown -R 992:982 "$APP/data" "$APP/.wa-auth"
find "$APP/data" -type d -exec chmod 750 {} +
find "$APP/data" -type f -exec chmod 640 {} +
chmod 700 "$APP/.wa-auth" || true
find "$APP/.wa-auth" -type f -exec chmod 600 {} +
chmod 600 "$APP/.env" 2>/dev/null || true

if [[ ! -f "$APP/.env" ]]; then
  echo "ERROR: нет $APP/.env"
  exit 1
fi

if [[ -f "$APP/certbot/conf/live/mailing52.ru/fullchain.pem" ]]; then
  cp "$APP/deploy/nginx-docker-https.conf" "$APP/deploy/nginx-docker-active.conf"
else
  cp "$APP/deploy/nginx-docker-http.conf" "$APP/deploy/nginx-docker-active.conf"
fi

echo "==> docker compose up"
docker compose up -d --build --remove-orphans
docker compose exec -T nginx nginx -s reload || true

health_url() {
  if [[ -f "$APP/certbot/conf/live/mailing52.ru/fullchain.pem" ]]; then
    curl -sfk --connect-timeout 5 --resolve mailing52.ru:443:127.0.0.1 "https://mailing52.ru/api/health"
  else
    curl -sf --connect-timeout 5 -H "Host: mailing52.ru" "http://127.0.0.1/api/health"
  fi
}

echo "==> wait api"
for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
  if health_url >/dev/null; then
    break
  fi
  sleep 1
done

health_url || true
echo

test -f "$APP/dist/index.html"
echo "OK: docker mailing52"
