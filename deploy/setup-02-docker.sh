#!/usr/bin/env bash
# Percepta VPS — Task 2: Docker Engine and the Compose plugin.
# Run after setup-01-harden.sh, as the 'ubuntu' user:
#   bash setup-02-docker.sh
#
# Safe to re-run.
set -euo pipefail

say() { printf '\n=== %s ===\n' "$1"; }

# --- 1. Docker Engine from Docker's own repository ---------------------------
# Ubuntu's archive carries docker.io, which lags and ships no Compose plugin.
# Docker's repository gives current Engine, buildx and `docker compose` (v2).
say "Docker repository"
if [ -f /etc/apt/keyrings/docker.asc ]; then
    echo "Docker apt key already present"
else
    sudo install -m 0755 -d /etc/apt/keyrings
    sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    sudo chmod a+r /etc/apt/keyrings/docker.asc
fi

# Ubuntu 26.04's codename may be newer than Docker's published suites. Fall back
# to the most recent suite Docker actually ships if there is no exact match.
CODENAME="$(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")"
if ! curl -fsSI "https://download.docker.com/linux/ubuntu/dists/${CODENAME}/Release" > /dev/null 2>&1; then
    echo "Docker publishes no suite for '${CODENAME}'; falling back to 'noble'"
    CODENAME=noble
fi
echo "using Docker suite: ${CODENAME}"

echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${CODENAME} stable" \
    | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt-get update -qq

# --- 2. Install --------------------------------------------------------------
say "Install"
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq \
    docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

sudo systemctl enable --now docker

# --- 3. Let the login user run Docker without sudo ---------------------------
# Takes effect on the next login, which is why this script ends with a reboot
# prompt rather than a verification of unprivileged access.
say "Permissions"
if id -nG "$USER" | tr ' ' '\n' | grep -qx docker; then
    echo "$USER already in the docker group"
else
    sudo usermod -aG docker "$USER"
    echo "added $USER to the docker group (needs a new login)"
fi

# --- 4. Keep the disk from filling quietly -----------------------------------
# Container logs default to unbounded. On a 40 GB disk that is a slow leak that
# only shows up weeks later, usually at the worst time.
say "Log limits"
if [ -f /etc/docker/daemon.json ]; then
    echo "/etc/docker/daemon.json already exists, leaving it alone"
else
    sudo tee /etc/docker/daemon.json > /dev/null <<'JSON'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "3" }
}
JSON
    sudo systemctl restart docker
    echo "capped container logs at 3 x 10 MB"
fi

# --- 5. Verify ---------------------------------------------------------------
say "Verification"
echo "--- docker ---"
sudo docker --version
echo "--- compose (must be v2, invoked as 'docker compose') ---"
sudo docker compose version
echo "--- run a container ---"
sudo docker run --rm hello-world | head -5
echo "--- disk ---"
df -h /

say "Task 2 complete"
echo "Now reboot:  sudo reboot"
echo "The reboot applies your docker group membership, clears the deferred"
echo "service restarts from Task 1, and proves swap survives a restart."
