#!/usr/bin/env bash
set -euo pipefail
umask 077

usage() {
  cat <<'EOF'
Usage:
  sudo bash scripts/harden-server.sh [options]

Migrates autoservice-aggregator from root (/root/Aggregator) to a dedicated
unprivileged system user ("aggregator") in /opt/autoservice-aggregator with
systemd sandboxing, strict file permissions, and Playwright browser relocation.

Options:
  --source-dir PATH   Existing app directory (default: auto-detected from systemd or /root/Aggregator)
  --target-dir PATH   Target non-root app directory (default: /opt/autoservice-aggregator)
  --user NAME         Dedicated system user/group (default: aggregator)
  --lock-ssh          Disable SSH password auth & root password login (ONLY if /root/.ssh/authorized_keys is non-empty)
  --dry-run           Print planned actions without modifying the system
  -h, --help          Show this help
EOF
}

SOURCE_DIR=""
TARGET_DIR="/opt/autoservice-aggregator"
APP_USER="aggregator"
LOCK_SSH=0
DRY_RUN=0

while [ $# -gt 0 ]; do
  case "$1" in
    --source-dir) SOURCE_DIR="${2:-}"; shift 2 ;;
    --target-dir) TARGET_DIR="${2:-}"; shift 2 ;;
    --user) APP_USER="${2:-}"; shift 2 ;;
    --lock-ssh) LOCK_SSH=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage; exit 1 ;;
  esac
done

if [ "$(id -u)" -ne 0 ]; then
  echo "ERROR: Run this script as root (sudo)." >&2
  exit 1
fi

SERVICE_NAME="autoservice-aggregator"
UNIT_FILE="/etc/systemd/system/${SERVICE_NAME}.service"
DROPIN_DIR="/etc/systemd/system/${SERVICE_NAME}.service.d"
HARDENING_CONF="${DROPIN_DIR}/hardening.conf"
CRED_DIR="/etc/autoservice-aggregator"
CRED_FILE="${CRED_DIR}/credentials.env"
PLAYWRIGHT_DST="/opt/playwright-browsers"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_DIR="/root/autoservice-hardening-backup-${TIMESTAMP}"

if [ ! -f "$UNIT_FILE" ]; then
  echo "ERROR: Systemd unit not found: ${UNIT_FILE}" >&2
  exit 1
fi

if [ ! -f "$CRED_FILE" ]; then
  echo "ERROR: Credentials file not found: ${CRED_FILE}" >&2
  exit 1
fi

# Auto-detect current WorkingDirectory if --source-dir was not specified
if [ -z "$SOURCE_DIR" ]; then
  DETECTED_WD="$(systemctl show -p WorkingDirectory --value "$SERVICE_NAME" 2>/dev/null || true)"
  if [ -n "$DETECTED_WD" ] && [ -d "$DETECTED_WD" ]; then
    SOURCE_DIR="$DETECTED_WD"
  else
    SOURCE_DIR="/root/Aggregator"
  fi
fi

# Read non-secret paths and presence flags from credentials.env without echoing secret values
read_env_value() {
  local key="$1"
  awk -F= -v k="$key" '
    $0 ~ /^[[:space:]]*#/ { next }
    {
      line = $0
      sub(/^[[:space:]]+/, "", line)
      if (index(line, k "=") == 1) {
        val = substr(line, length(k) + 2)
        gsub(/^[[:space:]]+|[[:space:]]+$/, "", val)
        if ((val ~ /^".*"$/) || (val ~ /^'\''.*'\''$/)) {
          val = substr(val, 2, length(val) - 2)
        }
        last = val
      }
    }
    END { print last }
  ' "$CRED_FILE"
}

RAW_STATE_DIR="$(read_env_value "STATE_DIR")"
RAW_GARAGE_DB_PATH="$(read_env_value "GARAGE_DB_PATH")"
HAS_ENC_KEY="$(read_env_value "SUPPLIER_CREDENTIALS_ENCRYPTION_KEY")"
HAS_ADMIN_PW="$(read_env_value "AGGREGATOR_ADMIN_PASSWORD")"

resolve_path() {
  local p="$1"
  local fallback="$2"
  if [ -z "$p" ]; then
    echo "$fallback"
  elif [[ "$p" == /* ]]; then
    echo "$p"
  else
    echo "${TARGET_DIR}/${p#./}"
  fi
}

STATE_DIR="$(resolve_path "$RAW_STATE_DIR" "/var/lib/autoservice-aggregator")"
GARAGE_DB_PATH="$(resolve_path "$RAW_GARAGE_DB_PATH" "/var/lib/autoservice-garage/garage.sqlite")"
GARAGE_DIR="$(dirname "$GARAGE_DB_PATH")"

# Extract raw ExecStart from the base unit file (preserving exact command)
BASE_EXEC_START="$(awk -F= '/^[[:space:]]*ExecStart=/{sub(/^[[:space:]]*ExecStart=/, ""); val=$0} END{print val}' "$UNIT_FILE")"
NEW_EXEC_START="$BASE_EXEC_START"
if [ -n "$BASE_EXEC_START" ] && [ "$SOURCE_DIR" != "$TARGET_DIR" ]; then
  NEW_EXEC_START="${BASE_EXEC_START//"$SOURCE_DIR"/"$TARGET_DIR"}"
fi

echo "=== Autoservice Aggregator Hardening Plan ==="
echo "  Service:          ${SERVICE_NAME}"
echo "  Target user:      ${APP_USER}"
echo "  Source dir:       ${SOURCE_DIR}"
echo "  Target dir:       ${TARGET_DIR}"
echo "  STATE_DIR:        ${STATE_DIR}"
echo "  GARAGE_DB_PATH:   ${GARAGE_DB_PATH}"
echo "  Playwright cache: ${PLAYWRIGHT_DST}"
echo "  Backup dir:       ${BACKUP_DIR}"
echo "  Lock SSH:         ${LOCK_SSH}"
if [ -n "$HAS_ENC_KEY" ]; then
  echo "  SUPPLIER_CREDENTIALS_ENCRYPTION_KEY: already configured"
else
  echo "  SUPPLIER_CREDENTIALS_ENCRYPTION_KEY: MISSING (will generate 32-byte key into credentials.env)"
fi
if [ -n "$HAS_ADMIN_PW" ]; then
  echo "  WARNING: AGGREGATOR_ADMIN_PASSWORD is still set in ${CRED_FILE}; remove it after confirming admin login."
fi

if [ "$DRY_RUN" -eq 1 ]; then
  echo "=== DRY RUN COMPLETE (no changes made) ==="
  exit 0
fi

echo "=== 1. Backing up current systemd configuration ==="
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
cp -a "$UNIT_FILE" "$BACKUP_DIR/"
if [ -d "$DROPIN_DIR" ]; then
  cp -a "$DROPIN_DIR" "$BACKUP_DIR/"
fi
cp -a "$CRED_FILE" "$BACKUP_DIR/credentials.env.bak"
chmod 600 "$BACKUP_DIR/credentials.env.bak"

echo "=== 2. Creating dedicated system user (${APP_USER}) ==="
if ! id -u "$APP_USER" >/dev/null 2>&1; then
  useradd --system --home-dir "$TARGET_DIR" --no-create-home --shell /usr/sbin/nologin "$APP_USER"
fi

echo "=== 3. Stopping ${SERVICE_NAME} ==="
systemctl stop "$SERVICE_NAME" 2>/dev/null || true

echo "=== 4. Migrating application directory to ${TARGET_DIR} ==="
if [ "$SOURCE_DIR" != "$TARGET_DIR" ]; then
  if [ ! -d "$SOURCE_DIR" ]; then
    echo "ERROR: Source directory does not exist: ${SOURCE_DIR}" >&2
    exit 1
  fi
  if [ -d "$TARGET_DIR" ]; then
    echo "  ${TARGET_DIR} already exists — syncing from ${SOURCE_DIR} (preserving .git)"
    if command -v rsync >/dev/null 2>&1; then
      rsync -a --delete "$SOURCE_DIR/" "$TARGET_DIR/"
    else
      rm -rf "${TARGET_DIR:?}"
      cp -a "$SOURCE_DIR" "$TARGET_DIR"
    fi
  else
    mkdir -p "$(dirname "$TARGET_DIR")"
    cp -a "$SOURCE_DIR" "$TARGET_DIR"
  fi
  # Keep a non-active copy of the old directory only if it was under /root
  if [[ "$SOURCE_DIR" == /root/* ]] && [ ! -e "${SOURCE_DIR}.migrated-${TIMESTAMP}" ]; then
    mv "$SOURCE_DIR" "${SOURCE_DIR}.migrated-${TIMESTAMP}"
    echo "  Moved old directory to ${SOURCE_DIR}.migrated-${TIMESTAMP} (delete it once verified)."
  fi
else
  echo "  Application is already in ${TARGET_DIR}."
fi

if command -v git >/dev/null 2>&1 && [ -d "${TARGET_DIR}/.git" ]; then
  git config --system --replace-all safe.directory "$TARGET_DIR" 2>/dev/null || true
fi

# Relocate relative STATE_DIR / GARAGE_DB_PATH data if they lived inside old SOURCE_DIR
if [ -n "$RAW_STATE_DIR" ] && [[ "$RAW_STATE_DIR" != /* ]]; then
  echo "  Note: STATE_DIR is relative (${RAW_STATE_DIR}) -> resolved to ${STATE_DIR}"
fi
if [ -n "$RAW_GARAGE_DB_PATH" ] && [[ "$RAW_GARAGE_DB_PATH" != /* ]]; then
  echo "  Note: GARAGE_DB_PATH is relative (${RAW_GARAGE_DB_PATH}) -> resolved to ${GARAGE_DB_PATH}"
fi

echo "=== 5. Relocating Playwright browsers (if installed under /root) ==="
mkdir -p "$PLAYWRIGHT_DST"
if [ -d /root/.cache/ms-playwright ] && [ -z "$(ls -A "$PLAYWRIGHT_DST" 2>/dev/null || true)" ]; then
  cp -a /root/.cache/ms-playwright/. "$PLAYWRIGHT_DST/"
  echo "  Copied /root/.cache/ms-playwright -> ${PLAYWRIGHT_DST}"
fi
chown -R root:"$APP_USER" "$PLAYWRIGHT_DST"
chmod -R u=rwX,g=rX,o= "$PLAYWRIGHT_DST"

echo "=== 6. Ensuring SUPPLIER_CREDENTIALS_ENCRYPTION_KEY in credentials.env ==="
if [ -z "$HAS_ENC_KEY" ]; then
  GENERATED_KEY=""
  if command -v openssl >/dev/null 2>&1; then
    GENERATED_KEY="$(openssl rand -hex 32)"
  else
    GENERATED_KEY="$(node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("hex"))')"
  fi
  printf '\n# Generated by harden-server.sh (%s)\nSUPPLIER_CREDENTIALS_ENCRYPTION_KEY=%s\n' "$TIMESTAMP" "$GENERATED_KEY" >> "$CRED_FILE"
  unset GENERATED_KEY
  echo "  Added SUPPLIER_CREDENTIALS_ENCRYPTION_KEY to ${CRED_FILE} (value not printed)."
fi

echo "=== 7. Applying least-privilege ownership and permissions ==="
# Application code: root owns it; aggregator can read/execute, cannot modify code
chown -R root:"$APP_USER" "$TARGET_DIR"
chmod -R u=rwX,g=rX,o= "$TARGET_DIR"

# Secrets directory: readable by aggregator group only
chown root:"$APP_USER" "$CRED_DIR"
chmod 750 "$CRED_DIR"
chown root:"$APP_USER" "$CRED_FILE"
chmod 640 "$CRED_FILE"

# Writable data directories: owned exclusively by aggregator
mkdir -p "$STATE_DIR" "$GARAGE_DIR"
chown -R "${APP_USER}:${APP_USER}" "$STATE_DIR"
chmod 700 "$STATE_DIR"
find "$STATE_DIR" -type f -exec chmod 600 {} +
find "$STATE_DIR" -type d -exec chmod 700 {} +

chown -R "${APP_USER}:${APP_USER}" "$GARAGE_DIR"
chmod 700 "$GARAGE_DIR"
find "$GARAGE_DIR" -type f -exec chmod 600 {} +
find "$GARAGE_DIR" -type d -exec chmod 700 {} +

echo "=== 8. Writing systemd hardening drop-in (${HARDENING_CONF}) ==="
mkdir -p "$DROPIN_DIR"
chmod 755 "$DROPIN_DIR"

# Deduplicate ReadWritePaths when STATE_DIR == GARAGE_DIR
if [ "$STATE_DIR" = "$GARAGE_DIR" ]; then
  RW_PATHS="${STATE_DIR}"
else
  RW_PATHS="${STATE_DIR} ${GARAGE_DIR}"
fi

{
  echo "[Service]"
  echo "User=${APP_USER}"
  echo "Group=${APP_USER}"
  echo "WorkingDirectory=${TARGET_DIR}"
  if [ -n "$NEW_EXEC_START" ] && [ "$NEW_EXEC_START" != "$BASE_EXEC_START" ]; then
    echo "ExecStart="
    echo "ExecStart=${NEW_EXEC_START}"
  fi
  echo "Environment=NODE_ENV=production"
  echo "Environment=HOME=/tmp"
  echo "Environment=XDG_CACHE_HOME=/tmp/.cache"
  echo "Environment=XDG_CONFIG_HOME=/tmp/.config"
  echo "Environment=PLAYWRIGHT_BROWSERS_PATH=${PLAYWRIGHT_DST}"
  echo "NoNewPrivileges=true"
  echo "PrivateTmp=true"
  echo "ProtectHome=true"
  echo "ProtectSystem=strict"
  echo "ProtectKernelTunables=true"
  echo "ProtectKernelModules=true"
  echo "ProtectKernelLogs=true"
  echo "ProtectControlGroups=true"
  echo "RestrictSUIDSGID=true"
  echo "RestrictRealtime=true"
  echo "LockPersonality=true"
  echo "CapabilityBoundingSet="
  echo "AmbientCapabilities="
  echo "ReadWritePaths=${RW_PATHS}"
} > "$HARDENING_CONF"
chmod 644 "$HARDENING_CONF"

if echo "$NEW_EXEC_START" | grep -q '/root/'; then
  echo "WARNING: ExecStart still references /root/: ${NEW_EXEC_START}"
  echo "  Update ${UNIT_FILE} to use /usr/bin/node so ProtectHome=true does not block it."
fi

echo "=== 9. Reloading systemd and starting ${SERVICE_NAME} ==="
systemctl daemon-reload
systemctl enable "$SERVICE_NAME" >/dev/null 2>&1 || true
systemctl restart "$SERVICE_NAME"

HEALTH_OK=0
for _ in $(seq 1 15); do
  if systemctl is-active --quiet "$SERVICE_NAME"; then
    CODE="$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/health || true)"
    if [ "$CODE" = "200" ]; then
      HEALTH_OK=1
      break
    fi
  fi
  sleep 1
done

if [ "$HEALTH_OK" -ne 1 ]; then
  echo "ERROR: ${SERVICE_NAME} did not pass http://127.0.0.1:3000/api/health within 15s!" >&2
  echo "--- Last 40 journal lines ---" >&2
  journalctl -u "$SERVICE_NAME" -n 40 --no-pager >&2 || true
  echo "--- Rollback instructions ---" >&2
  echo "  rm -f ${HARDENING_CONF}" >&2
  echo "  cp -a ${BACKUP_DIR}/${SERVICE_NAME}.service ${UNIT_FILE}" >&2
  echo "  systemctl daemon-reload && systemctl restart ${SERVICE_NAME}" >&2
  exit 1
fi

MAIN_PID="$(systemctl show -p MainPID --value "$SERVICE_NAME")"
RUN_USER="$(ps -o user= -p "$MAIN_PID" | tr -d '[:space:]')"
echo "  Service status: active (PID=${MAIN_PID}, user=${RUN_USER})"
echo "  Health check:   http://127.0.0.1:3000/api/health -> 200 OK"
if [ "$RUN_USER" != "$APP_USER" ]; then
  echo "ERROR: Expected service to run as ${APP_USER}, got ${RUN_USER}" >&2
  exit 1
fi

echo "=== 10. Optional SSH hardening & host security checks ==="
if [ "$LOCK_SSH" -eq 1 ]; then
  if [ -s /root/.ssh/authorized_keys ] && grep -Eq '^(ssh-|ecdsa-|sk-)' /root/.ssh/authorized_keys; then
    mkdir -p /etc/ssh/sshd_config.d
    cat > /etc/ssh/sshd_config.d/99-autoservice-hardening.conf <<'SSHEOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
MaxAuthTries 4
SSHEOF
    chmod 644 /etc/ssh/sshd_config.d/99-autoservice-hardening.conf
    if sshd -t; then
      systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true
      echo "  SSH password login disabled (key-only root login enabled)."
    else
      rm -f /etc/ssh/sshd_config.d/99-autoservice-hardening.conf
      echo "ERROR: sshd -t failed; reverted SSH hardening config." >&2
    fi
  else
    echo "  SKIPPED --lock-ssh: /root/.ssh/authorized_keys has no SSH keys. Add your public key first to avoid lockout!"
  fi
else
  echo "  SSH config unchanged (re-run with --lock-ssh after verifying SSH key login)."
fi

LEFTOVER_AUDIT_USERS="$(awk -F: '$1 ~ /^codex-audit-/ {print $1}' /etc/passwd || true)"
if [ -n "$LEFTOVER_AUDIT_USERS" ]; then
  echo "  WARNING: Found temporary audit account(s): ${LEFTOVER_AUDIT_USERS}"
  echo "  Remove if no longer needed: userdel -r <username>"
fi

if command -v ufw >/dev/null 2>&1; then
  echo "  UFW status:"
  ufw status | sed 's/^/    /'
else
  echo "  Note: ufw is not installed; verify firewall rules allow only 22/tcp, 80/tcp, 443/tcp+udp."
fi

echo ""
echo "=== HARDENING COMPLETE ==="
echo "Recommended follow-up checks:"
echo "  1. Rotate root password now if it was ever shared: passwd"
echo "  2. Update any deploy/backup scripts on the server to pull from ${TARGET_DIR} (instead of /root/Aggregator)."
echo "  3. After verifying Mladov/suppliers/1C work cleanly, remove ${SOURCE_DIR}.migrated-${TIMESTAMP} and ${BACKUP_DIR}."
if [ -n "$HAS_ADMIN_PW" ]; then
  echo "  4. Remove AGGREGATOR_ADMIN_PASSWORD from ${CRED_FILE} once admin login via DB is confirmed."
fi
