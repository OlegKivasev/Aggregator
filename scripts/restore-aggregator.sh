#!/usr/bin/env bash
set -euo pipefail
umask 077

usage() {
  cat <<'EOF'
Usage:
  sudo bash restore-aggregator.sh --archive /path/to/aggregator-YYYY-MM-DD_HH-MM-SS.tar.zst.gpg [--passphrase-file /path/to/passphrase] [--skip-packages] [--skip-code]

Options:
  --archive PATH          Encrypted backup archive (.tar.zst.gpg) [required]
  --passphrase-file PATH  File with GPG passphrase (if omitted, GPG prompts interactively)
  --skip-packages         Do not install system packages (Node.js 26, pnpm, Caddy)
  --skip-code             Do not clone/update application directory or install npm/Playwright deps
  --skip-caddy            Do not install, overwrite, or start Caddy (useful when port 443 is occupied)
  -h, --help              Show this help
EOF
}

ARCHIVE=""
PASS_FILE=""
SKIP_PACKAGES=0
SKIP_CODE=0
SKIP_CADDY=0

while [ $# -gt 0 ]; do
  case "$1" in
    --archive) ARCHIVE="${2:-}"; shift 2 ;;
    --passphrase-file) PASS_FILE="${2:-}"; shift 2 ;;
    --skip-packages) SKIP_PACKAGES=1; shift ;;
    --skip-code) SKIP_CODE=1; shift ;;
    --skip-caddy) SKIP_CADDY=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage; exit 1 ;;
  esac
done

if [ "$(id -u)" -ne 0 ]; then
  echo "ERROR: Run this script as root (sudo)." >&2
  exit 1
fi

if [ -z "$ARCHIVE" ] || [ ! -f "$ARCHIVE" ]; then
  echo "ERROR: --archive file is required and must exist." >&2
  usage
  exit 1
fi

if [ -n "$PASS_FILE" ] && [ ! -f "$PASS_FILE" ]; then
  echo "ERROR: --passphrase-file not found: $PASS_FILE" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d /tmp/aggregator-restore-XXXXXX)"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

echo "=== 1. Ensuring basic tools (gpg, zstd, tar, curl, git) ==="
if ! command -v gpg >/dev/null 2>&1 || ! command -v zstd >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1 || ! command -v git >/dev/null 2>&1; then
  apt-get update -qq
  apt-get install -y -qq gpg zstd tar curl git ca-certificates gnupg
fi

echo "=== 2. Decrypting and extracting backup archive ==="
if [ -n "$PASS_FILE" ]; then
  gpg --batch --yes --pinentry-mode loopback \
      --passphrase-file "$PASS_FILE" \
      --decrypt "$ARCHIVE" \
    | zstd -d --stdout \
    | tar -C "$TMP_DIR" -xf -
else
  gpg --decrypt "$ARCHIVE" \
    | zstd -d --stdout \
    | tar -C "$TMP_DIR" -xf -
fi

MANIFEST="$TMP_DIR/manifest.json"
if [ ! -f "$MANIFEST" ]; then
  echo "ERROR: manifest.json missing in backup archive." >&2
  exit 1
fi

echo "=== 3. Installing runtime packages (Node.js 26, pnpm, Caddy) ==="
if [ "$SKIP_PACKAGES" -eq 0 ]; then
  if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/^v//' | cut -d. -f1)" -lt 26 ]; then
    curl -fsSL https://deb.nodesource.com/setup_26.x | bash -
    apt-get install -y -qq nodejs
  fi
  if ! command -v pnpm >/dev/null 2>&1; then
    npm install -g pnpm
  fi
  if [ "$SKIP_CADDY" -eq 0 ] && ! command -v caddy >/dev/null 2>&1; then
    apt-get install -y -qq debian-keyring debian-archive-keyring apt-transport-https
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
    chmod 644 /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -qq
    apt-get install -y -qq caddy
  fi
fi

# Parse manifest with node
eval "$(node -e '
const fs = require("fs");
const m = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const esc = (s) => String(s || "").replace(/'\''/g, "'\''\\'\'''\''");
console.log("APP_DIR='\''" + esc(m.paths?.appDir === "/root/Aggregator" || !m.paths?.appDir ? "/opt/autoservice-aggregator" : m.paths.appDir) + "'\''");
console.log("STATE_DIR='\''" + esc(m.paths?.stateDir || "/var/lib/autoservice-aggregator") + "'\''");
console.log("GARAGE_DB_PATH='\''" + esc(m.paths?.garageDbPath || "/var/lib/autoservice-garage/garage.sqlite") + "'\''");
console.log("GIT_REMOTE='\''" + esc(m.git?.remote || "") + "'\''");
console.log("GIT_BRANCH='\''" + esc(m.git?.branch || "") + "'\''");
console.log("GIT_COMMIT='\''" + esc(m.git?.commit || "") + "'\''");
console.log("DB_SHA256='\''" + esc(m.database?.sha256 || "") + "'\''");
' "$MANIFEST")"

echo "Restoring snapshot from manifest:"
echo "  APP_DIR:        $APP_DIR"
echo "  STATE_DIR:      $STATE_DIR"
echo "  GARAGE_DB_PATH: $GARAGE_DB_PATH"
echo "  GIT_COMMIT:     $GIT_COMMIT ($GIT_BRANCH)"

echo "=== 4. Verifying SQLite snapshot integrity ==="
DB_SNAP="$TMP_DIR/db/garage.sqlite"
test -f "$DB_SNAP"
if [ -n "$DB_SHA256" ]; then
  ACTUAL_SHA="$(sha256sum "$DB_SNAP" | awk '{print $1}')"
  if [ "$ACTUAL_SHA" != "$DB_SHA256" ]; then
    echo "ERROR: DB SHA-256 mismatch! expected=$DB_SHA256 actual=$ACTUAL_SHA" >&2
    exit 1
  fi
fi
node -e '
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(process.argv[1], { readOnly: true });
const res = db.prepare("PRAGMA integrity_check").get();
db.close();
const val = res && Object.values(res)[0];
if (val !== "ok") {
  console.error("SQLite integrity_check failed:", val);
  process.exit(1);
}
console.log("SQLite integrity_check: ok");
' "$DB_SNAP"

echo "=== 5. Ensuring dedicated system user (aggregator) and stopping existing service ==="
APP_USER="aggregator"
PLAYWRIGHT_DST="/opt/playwright-browsers"
if ! id -u "$APP_USER" >/dev/null 2>&1; then
  useradd --system --home-dir "$APP_DIR" --no-create-home --shell /usr/sbin/nologin "$APP_USER"
fi
systemctl stop autoservice-aggregator 2>/dev/null || true

if [ "$SKIP_CODE" -eq 0 ] && [ -n "$GIT_REMOTE" ]; then
  echo "=== 6. Restoring application code and dependencies ==="
  if [ ! -d "$APP_DIR/.git" ]; then
    mkdir -p "$(dirname "$APP_DIR")"
    git clone "$GIT_REMOTE" "$APP_DIR"
  else
    git -C "$APP_DIR" fetch --all --tags
  fi
  if [ -n "$GIT_COMMIT" ]; then
    git -C "$APP_DIR" checkout --force "$GIT_COMMIT"
  elif [ -n "$GIT_BRANCH" ]; then
    git -C "$APP_DIR" checkout --force "$GIT_BRANCH"
  fi
  if [ -f "$TMP_DIR/code/git.patch" ]; then
    git -C "$APP_DIR" apply "$TMP_DIR/code/git.patch" || echo "WARN: could not apply git.patch cleanly"
  fi
  mkdir -p "$PLAYWRIGHT_DST"
  (cd "$APP_DIR" && pnpm install --frozen-lockfile && PLAYWRIGHT_BROWSERS_PATH="$PLAYWRIGHT_DST" npx playwright install --with-deps chromium)
  chown -R root:"$APP_USER" "$PLAYWRIGHT_DST"
  chmod -R u=rwX,g=rX,o= "$PLAYWRIGHT_DST"
fi

echo "=== 7. Restoring database, STATE_DIR, secrets, systemd and Caddy ==="
if [ -d "$APP_DIR" ]; then
  chown -R root:"$APP_USER" "$APP_DIR"
  chmod -R u=rwX,g=rX,o= "$APP_DIR"
fi

GARAGE_DIR="$(dirname "$GARAGE_DB_PATH")"
mkdir -p "$GARAGE_DIR"
chown -R "${APP_USER}:${APP_USER}" "$GARAGE_DIR"
chmod 700 "$GARAGE_DIR"
rm -f "${GARAGE_DB_PATH}-wal" "${GARAGE_DB_PATH}-shm"
cp -a "$DB_SNAP" "$GARAGE_DB_PATH"
chown "${APP_USER}:${APP_USER}" "$GARAGE_DB_PATH"
chmod 600 "$GARAGE_DB_PATH"

mkdir -p "$STATE_DIR"
rm -rf "${STATE_DIR:?}/"*
cp -a "$TMP_DIR/state/." "$STATE_DIR/"
chown -R "${APP_USER}:${APP_USER}" "$STATE_DIR"
chmod 700 "$STATE_DIR"
find "$STATE_DIR" -type f -exec chmod 600 {} +
find "$STATE_DIR" -type d -exec chmod 700 {} +

mkdir -p /etc/autoservice-aggregator
chown root:"$APP_USER" /etc/autoservice-aggregator
chmod 750 /etc/autoservice-aggregator
cp -a "$TMP_DIR/etc/autoservice-aggregator/credentials.env" /etc/autoservice-aggregator/credentials.env
chown root:"$APP_USER" /etc/autoservice-aggregator/credentials.env
chmod 640 /etc/autoservice-aggregator/credentials.env

if [ -f "$TMP_DIR/etc/systemd/system/autoservice-aggregator.service" ]; then
  cp -a "$TMP_DIR/etc/systemd/system/autoservice-aggregator.service" /etc/systemd/system/autoservice-aggregator.service
fi
mkdir -p /etc/systemd/system/autoservice-aggregator.service.d
chmod 755 /etc/systemd/system/autoservice-aggregator.service.d
if [ -d "$TMP_DIR/etc/systemd/system/autoservice-aggregator.service.d" ]; then
  cp -a "$TMP_DIR/etc/systemd/system/autoservice-aggregator.service.d/." /etc/systemd/system/autoservice-aggregator.service.d/
fi
if [ ! -f /etc/systemd/system/autoservice-aggregator.service.d/hardening.conf ]; then
  if [ "$STATE_DIR" = "$GARAGE_DIR" ]; then
    RW_PATHS="${STATE_DIR}"
  else
    RW_PATHS="${STATE_DIR} ${GARAGE_DIR}"
  fi
  cat > /etc/systemd/system/autoservice-aggregator.service.d/hardening.conf <<HARDEOF
[Service]
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${APP_DIR}
Environment=NODE_ENV=production
Environment=HOME=/tmp
Environment=XDG_CACHE_HOME=/tmp/.cache
Environment=XDG_CONFIG_HOME=/tmp/.config
Environment=PLAYWRIGHT_BROWSERS_PATH=${PLAYWRIGHT_DST}
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=strict
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectKernelLogs=true
ProtectControlGroups=true
RestrictSUIDSGID=true
RestrictRealtime=true
LockPersonality=true
CapabilityBoundingSet=
AmbientCapabilities=
ReadWritePaths=${RW_PATHS}
HARDEOF
  chmod 644 /etc/systemd/system/autoservice-aggregator.service.d/hardening.conf
fi

if [ "$SKIP_CADDY" -eq 0 ] && [ -f "$TMP_DIR/etc/caddy/Caddyfile" ]; then
  if [ -f /etc/caddy/Caddyfile ]; then
    cp -a /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak.$(date +%s)"
  fi
  cp -a "$TMP_DIR/etc/caddy/Caddyfile" /etc/caddy/Caddyfile
fi

echo "=== 8. Starting services ==="
systemctl daemon-reload
systemctl enable autoservice-aggregator
systemctl restart autoservice-aggregator
if [ "$SKIP_CADDY" -eq 0 ]; then
  systemctl enable caddy
  systemctl reload-or-restart caddy
fi

sleep 3
systemctl is-active --quiet autoservice-aggregator
if [ "$SKIP_CADDY" -eq 0 ]; then
  systemctl is-active --quiet caddy
fi

echo "=== 9. Health checks ==="
HTTP_CODE="$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/health)"
echo "/api/health HTTP status: ${HTTP_CODE}"
ONEC_SECRET="$(grep -E '^ONEC_REPAIRS_INTEGRATION_SECRET=' /etc/autoservice-aggregator/credentials.env | tail -n 1 | cut -d= -f2- || true)"
if [ -n "$ONEC_SECRET" ]; then
  curl -fsS -H "Authorization: Bearer ${ONEC_SECRET}" http://127.0.0.1:3000/api/integration/1c/repairs/status && echo ""
fi

echo "=== RESTORE COMPLETE ==="
echo "Next step: point DNS A-record for aggregator.kovlab.com to this server's IP."
