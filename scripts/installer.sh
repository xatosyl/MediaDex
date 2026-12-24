#!/bin/bash

# =================================================================
# MediaDex - Local System Installer (v1.12.1)
#
# Installs MediaDex as a systemd service on Debian/Ubuntu.
# Safe to run again on an existing installation to upgrade in place:
# the database, the covers and the existing .env are left untouched.
#
#   sudo ./scripts/installer.sh
# =================================================================

set -euo pipefail

# --- CONFIGURATION ---
INSTALL_DIR="/opt/mediadex"
SERVICE_NAME="mediadex"
USER="mediadex"
PORT="5000"
SOURCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# --- STATUS TEXTS ---
TXT_STEP1="[Phase 1] Installing system dependencies..."
TXT_STEP2="[Phase 2] Creating directory structure at $INSTALL_DIR and user $USER..."
TXT_STEP3="[Phase 3] Setting up Python virtual environment..."
TXT_STEP4="[Phase 4] Installing application files..."
TXT_STEP5="[Phase 5] Configuring systemd service..."
TXT_STEP6="[Phase 6] Starting and verifying the service..."
TXT_SUCCESS="[OK] Success."
TXT_ERROR="[ERROR]"


# Report which step failed instead of exiting silently.
trap 'echo ""; echo "$TXT_ERROR Installation aborted at line $LINENO."; \
      echo "        Command: ${BASH_COMMAND}"; exit 1' ERR

die() {
    echo ""
    echo "$TXT_ERROR $1"
    shift
    for line in "$@"; do echo "        $line"; done
    exit 1
}

copy_local_file() {
    local src="$1"
    local dst="$2"

    if [ ! -f "$src" ]; then
        die "Missing source file: $src"
    fi

    mkdir -p "$(dirname "$dst")"
    if [ "$src" = "$dst" ]; then return 0; fi
    cp -f "$src" "$dst"
}

# -----------------------------------------------------------------
# PREFLIGHT
# -----------------------------------------------------------------
if [ "${EUID}" -ne 0 ]; then
    die "Please run as root (or with sudo)."
fi

command -v apt-get >/dev/null 2>&1 || die \
    "This installer targets Debian or Ubuntu (apt-get not found)." \
    "On other distributions, install Python 3 and the packages from" \
    "docs/requirements.txt manually, then run run.py."

command -v systemctl >/dev/null 2>&1 || die \
    "systemd not found — this installer configures a systemd service." \
    "In a container, make sure it is not running with a minimal init."

# Single source of truth: every file listed here is verified, then copied.
# Keeping one list means the check and the copy can never drift apart.
REQUIRED_FILES=(
    "run.py"
    "config.py"
    "app/__init__.py"
    "app/models.py"
    "app/utils.py"
    "app/routes/__init__.py"
    "app/routes/auth.py"
    "app/routes/views.py"
    "app/routes/api.py"
    "app/routes/system.py"
    "app/templates/index.html"
    "app/templates/login.html"
    "app/templates/setup.html"
    "app/templates/404.html"
    "app/templates/500.html"
    "app/languages/en.json"
    "app/languages/de.json"
    "app/static/js/app.js"
    "app/static/js/auth.js"
    "app/static/js/theme-init.js"
    "app/static/css/app.css"
    "app/static/manifest.json"
    "app/static/favicon.svg"
    "app/static/favicon-16.png"
    "app/static/favicon-32.png"
    "app/static/favicon-196.png"
    "app/static/apple-touch-icon.png"
    "scripts/installer.sh"
    "README.md"
    "README-de.md"
    "docs/CHANGELOG.md"
    "LICENSE"
    "docs/requirements.txt"
)

MISSING_COUNT=0
MISSING_FIRST=""
for rel in "${REQUIRED_FILES[@]}"; do
    if [ ! -f "$SOURCE_DIR/$rel" ]; then
        MISSING_COUNT=$(( MISSING_COUNT + 1 ))
        if [ -z "$MISSING_FIRST" ]; then MISSING_FIRST="$rel"; fi
    fi
done

if [ "$MISSING_COUNT" -gt 0 ]; then
    die "The MediaDex source files were not found next to this script." \
        "" \
        "Looked in: $SOURCE_DIR" \
        "Missing:   $MISSING_FIRST (and $(( MISSING_COUNT - 1 )) more)" \
        "" \
        "This installer does not download anything by itself — it installs the" \
        "copy of MediaDex it is shipped in. Transfer the COMPLETE project folder" \
        "to the server and start the script from inside it:" \
        "" \
        "    scp -r MediaDex-1.12.1 root@<server>:/root/" \
        "    ssh root@<server>" \
        "    cd /root/MediaDex-1.12.1 && ./scripts/installer.sh"
fi

if [ -f "$INSTALL_DIR/config.py" ]; then
    MODE="Upgrading existing installation"
else
    MODE="Installing MediaDex"
fi

echo "=========================================="
echo "$MODE ..."
echo "=========================================="

# -----------------------------------------------------------------
# PHASE 1: System & Dependencies
# -----------------------------------------------------------------
echo "$TXT_STEP1"

export DEBIAN_FRONTEND=noninteractive

# Only what MediaDex needs. A full "apt upgrade" is deliberately not run:
# upgrading unrelated packages is not this installer's business and can take
# a very long time on a fresh container.
# ca-certificates matters — minimal images often lack it, and without it every
# HTTPS download (pip, TMDB) fails with a confusing SSL error.
apt-get update -qq
apt-get install -y -qq python3 python3-pip python3-venv ca-certificates curl >/dev/null

echo "$TXT_SUCCESS"

# -----------------------------------------------------------------
# PHASE 2: Directory & User
# -----------------------------------------------------------------
echo "$TXT_STEP2"

mkdir -p "$INSTALL_DIR"/{app/routes,app/templates,app/static/css,app/static/js,app/languages,scripts,data/backups,data/covers,docs}

if ! id -u "$USER" > /dev/null 2>&1; then
    useradd -r -s /usr/sbin/nologin -d "$INSTALL_DIR" "$USER"
fi

echo "$TXT_SUCCESS"

# -----------------------------------------------------------------
# PHASE 3: Virtual Environment (venv) + Dependencies
# -----------------------------------------------------------------
echo "$TXT_STEP3"

if [ ! -x "$INSTALL_DIR/venv/bin/python" ]; then
    python3 -m venv "$INSTALL_DIR/venv" || die \
        "Could not create the Python virtual environment." \
        "Is the python3-venv package available for your Python version?"
fi

"$INSTALL_DIR/venv/bin/pip" install --quiet --upgrade pip

# Errors stay visible here: a failed dependency install is the most common
# cause of a service that will not start.
if ! "$INSTALL_DIR/venv/bin/pip" install --quiet -r "$SOURCE_DIR/docs/requirements.txt"; then
    die "Installing the Python dependencies failed (see the output above)." \
        "Most often this is a missing internet connection or DNS in the container."
fi

echo "$TXT_SUCCESS"

# -----------------------------------------------------------------
# PHASE 4: Install Application Files
# -----------------------------------------------------------------
echo "$TXT_STEP4"

for rel in "${REQUIRED_FILES[@]}"; do
    copy_local_file "$SOURCE_DIR/$rel" "$INSTALL_DIR/$rel"
done

chmod +x "$INSTALL_DIR/scripts/installer.sh"

echo "$TXT_SUCCESS"

# -----------------------------------------------------------------
# PHASE 5: Configuration (.env) & systemd service
# -----------------------------------------------------------------
echo "$TXT_STEP5"

# Never regenerate an existing .env: a fresh SECRET_KEY would invalidate every
# session, and any settings the operator changed would be silently reverted.
if [ -f "$INSTALL_DIR/.env" ]; then
    echo "       Keeping existing .env (SECRET_KEY and settings preserved)."
    PORT="$(grep -E '^PORT=' "$INSTALL_DIR/.env" | cut -d= -f2 | tr -d '[:space:]' || true)"
    PORT="${PORT:-5000}"
else
    SECRET_KEY="$("$INSTALL_DIR/venv/bin/python" -c 'import secrets; print(secrets.token_hex(32))')"
    cat << EOF > "$INSTALL_DIR/.env"
HOST=0.0.0.0
PORT=$PORT
SECRET_KEY=$SECRET_KEY
MAX_UPLOAD_MB=10
SESSION_COOKIE_SECURE=0
TRUST_PROXY=0
EOF
    chmod 600 "$INSTALL_DIR/.env"
fi

cat << EOF > /etc/systemd/system/$SERVICE_NAME.service
[Unit]
Description=MediaDex Web Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$USER
Group=$USER
WorkingDirectory=$INSTALL_DIR
Environment="PATH=$INSTALL_DIR/venv/bin"
# Without this, Python block-buffers stdout when it is not a terminal, so the
# startup message and the AUDIT log lines would reach the journal only once
# 8 KB have piled up — and would be lost entirely on a crash.
Environment="PYTHONUNBUFFERED=1"
EnvironmentFile=$INSTALL_DIR/.env
ExecStart=$INSTALL_DIR/venv/bin/python $INSTALL_DIR/run.py
Restart=always
RestartSec=3

# Modest hardening — MediaDex only ever writes below $INSTALL_DIR.
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectHome=true

[Install]
WantedBy=multi-user.target
EOF

chown -R "$USER":"$USER" "$INSTALL_DIR"
chmod 600 "$INSTALL_DIR/.env"

systemctl daemon-reload
systemctl enable "$SERVICE_NAME" >/dev/null 2>&1

echo "$TXT_SUCCESS"

# -----------------------------------------------------------------
# PHASE 6: Start & verify
# -----------------------------------------------------------------
echo "$TXT_STEP6"

systemctl restart "$SERVICE_NAME"

# "systemctl restart" returns success as soon as the process was spawned, so it
# says nothing about whether the application actually came up. Ask the app.
STARTED=0
for _ in $(seq 1 20); do
    if curl -fsS -o /dev/null "http://127.0.0.1:${PORT}/login" 2>/dev/null; then
        STARTED=1
        break
    fi
    systemctl is-active --quiet "$SERVICE_NAME" || break
    sleep 1
done

if [ "$STARTED" -ne 1 ]; then
    echo ""
    echo "$TXT_ERROR MediaDex was installed, but the service is not responding on port $PORT."
    echo ""
    echo "--- Last log lines ------------------------------------------"
    journalctl -u "$SERVICE_NAME" -n 25 --no-pager 2>/dev/null || true
    echo "-------------------------------------------------------------"
    echo ""
    echo "Useful commands:"
    echo "    systemctl status $SERVICE_NAME"
    echo "    journalctl -u $SERVICE_NAME -f"
    exit 1
fi

echo "$TXT_SUCCESS"

# --- FINAL SUMMARY ---
SERVER_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
if [ -z "$SERVER_IP" ]; then SERVER_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{print $7; exit}' || true)"; fi
if [ -z "$SERVER_IP" ]; then SERVER_IP="<server-ip>"; fi

echo ""
echo "=========================================="
echo "       INSTALLATION COMPLETE!"
echo "=========================================="
echo "Access URL:  http://${SERVER_IP}:${PORT}"
echo ""
echo "Open the URL in a browser and create your administrator account."
echo "A free TMDB API key enables automatic covers and descriptions."
echo "=========================================="
