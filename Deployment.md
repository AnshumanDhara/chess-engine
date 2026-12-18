# Deployment Guide

This guide documents how the **chess-engine** Lichess bot is deployed, configured, and automatically updated inside the LXC container (`anshuman-chessBot`).

## Directory & File Locations

| Path | Purpose |
| :--- | :--- |
| `/root/chess-engine` | Git repository root and working directory |
| `/root/chess-engine/.env` | Lichess bot API token (git-ignored, `chmod 600`) |
| `/root/chess-engine/.env.example` | Template for environment variables |
| `/root/chess-engine/lichess.cjs` | Lichess bot entrypoint |
| `/usr/local/bin/deploy-chess-engine.sh` | Automated pull, install, and restart script |
| `/etc/systemd/system/chess-bot.service` | Always-on systemd service running `node lichess.cjs` |
| `/etc/systemd/system/chess-engine-deploy.service` | Oneshot systemd service that runs the deploy script |
| `/etc/systemd/system/chess-engine-deploy.timer` | Timer triggering deploys at 12:00 PM and 8:00 PM daily |
| `/var/log/chess-engine-deploy.log` | Output log for automated pull and deploy runs |

## Prerequisites

* Node.js 18 or newer
* Git
* Systemd (enabled by default in Debian/Ubuntu LXC containers)
* A Lichess bot API token

## Initial Setup

### 1. Clone the repository

```bash
cd /root
git clone https://github.com/AnshumanDhara/chess-engine.git
cd /root/chess-engine
```

*(If the repository is private, run `git config --global credential.helper store` before cloning, paste your GitHub PAT as the password, and restrict permissions with `chmod 600 ~/.git-credentials`.)*

### 2. Configure the `.env` file

Copy the example file and insert your Lichess bot API token:

```bash
cd /root/chess-engine
cp .env.example .env
nano .env
```

Replace the placeholder value with your token (no spaces around `=`), save (`Ctrl+O`, `Enter`), and exit (`Ctrl+X`).

Lock down file permissions so only `root` can read the token:

```bash
chmod 600 /root/chess-engine/.env
```

Because `.env` is listed in `.gitignore`, automated `git pull` updates will not overwrite or delete it.

### 3. Create the deployment script

Create `/usr/local/bin/deploy-chess-engine.sh`:

```bash
cat <<'EOF' > /usr/local/bin/deploy-chess-engine.sh && chmod +x /usr/local/bin/deploy-chess-engine.sh
#!/usr/bin/env bash
set -euo pipefail
REPO_DIR="/root/chess-engine"
cd "$REPO_DIR"
git fetch origin
LOCAL=$(git rev-parse HEAD)
REMOTE=$(git rev-parse @{u})
if [ "$LOCAL" != "$REMOTE" ]; then
  echo "[$(date -Is)] Updating $LOCAL -> $REMOTE"
  git pull --ff-only
  npm install --no-audit --no-fund
  systemctl restart chess-bot.service
  echo "[$(date -Is)] Restarted chess-bot.service"
else
  echo "[$(date -Is)] Already up to date."
fi
EOF
```

### 4. Set up systemd services and timer

Create the bot service, deploy service, and daily timer (12:00 PM and 8:00 PM container local time):

```bash
cat <<'EOF' > /etc/systemd/system/chess-bot.service
[Unit]
Description=Lichess Chess Bot (chess-engine)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/root/chess-engine
EnvironmentFile=/root/chess-engine/.env
ExecStart=/usr/bin/env node lichess.cjs
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

cat <<'EOF' > /etc/systemd/system/chess-engine-deploy.service
[Unit]
Description=Pull and deploy chess-engine
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/bin/deploy-chess-engine.sh
StandardOutput=append:/var/log/chess-engine-deploy.log
StandardError=append:/var/log/chess-engine-deploy.log
EOF

cat <<'EOF' > /etc/systemd/system/chess-engine-deploy.timer
[Unit]
Description=Run chess-engine deploy at 12:00 PM and 8:00 PM daily

[Timer]
OnCalendar=*-*-* 12,20:00:00
Persistent=true

[Install]
WantedBy=timers.target
EOF

systemctl daemon-reload
systemctl enable --now chess-bot.service chess-engine-deploy.timer
```

## Updating `.env` Later

1. Edit `/root/chess-engine/.env` with `nano /root/chess-engine/.env`.
2. Restart the bot to apply the change:

   ```bash
   systemctl restart chess-bot.service
   ```

## Operations & Troubleshooting

| Task | Command |
| :--- | :--- |
| Check bot status | `systemctl status chess-bot.service` |
| View live bot logs | `journalctl -u chess-bot.service -f` |
| Restart bot manually | `systemctl restart chess-bot.service` |
| Trigger a deploy immediately | `systemctl start chess-engine-deploy.service` |
| Check next scheduled deploy | `systemctl list-timers chess-engine-deploy.timer` |
| View deployment log | `cat /var/log/chess-engine-deploy.log` |
| Verify container timezone | `timedatectl` |