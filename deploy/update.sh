#!/usr/bin/env bash
# Deploy the current source to the box.
#
# Run from the repository root on your own machine:
#   bash deploy/update.sh [engine|server|web|all]
#
# Builds the React app locally (the box has no Node), ships the source, and
# rebuilds only what changed. Docker's layer cache makes a code-only change
# take seconds rather than re-installing PyTorch.
set -euo pipefail

HOST="${PERCEPTA_HOST:-ubuntu@139.99.239.139}"
KEY="${PERCEPTA_KEY:-$HOME/.ssh/percepta_vps}"
REMOTE=/home/ubuntu/percepta
TARGET="${1:-all}"

ssh_box() { ssh -i "$KEY" -o BatchMode=yes "$HOST" "$@"; }
say() { printf '\n=== %s ===\n' "$1"; }

ship() {
    local dir="$1"
    tar --exclude=.venv --exclude=node_modules --exclude=__pycache__ \
        --exclude='*.pyc' --exclude=.git --exclude=.env \
        -czf "/tmp/percepta-$dir.tar.gz" "$dir"
    scp -i "$KEY" -o BatchMode=yes "/tmp/percepta-$dir.tar.gz" "$HOST:/tmp/"
    ssh_box "tar -xzf /tmp/percepta-$dir.tar.gz -C $REMOTE"
}

if [ "$TARGET" = "engine" ] || [ "$TARGET" = "all" ]; then
    say "engine"
    ship engine
    ssh_box "cd $REMOTE/deploy && docker compose build engine && docker compose up -d engine"
fi

if [ "$TARGET" = "server" ] || [ "$TARGET" = "all" ]; then
    say "server"
    ship server
    ssh_box "cd $REMOTE/deploy && docker compose build express && docker compose up -d express"
fi

if [ "$TARGET" = "web" ] || [ "$TARGET" = "all" ]; then
    say "web"
    # The frontend does NOT live on the box. Cloudflare's Worker serves it, so
    # deploying the web app means building and pushing to Cloudflare, exactly
    # as it has always worked.
    (cd percepta-react && npm run build && npx wrangler deploy)
fi

say "status"
ssh_box "cd $REMOTE/deploy && docker compose ps"

say "health"
ssh_box "curl -fsSk --resolve api.percepta.fun:443:127.0.0.1 https://api.percepta.fun/api/health || echo 'API health check failed — inspect the express and caddy logs.'"
