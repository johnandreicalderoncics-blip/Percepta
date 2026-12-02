#!/usr/bin/env bash
# Percepta VPS — Task 1: swap, firewall, SSH hardening.
# Run once on a fresh OVHcloud VPS-1 as the 'ubuntu' user:
#   bash setup-01-harden.sh
#
# Safe to re-run: every step checks whether it has already been done.
set -euo pipefail

say() { printf '\n=== %s ===\n' "$1"; }

# --- 1. Swap -----------------------------------------------------------------
# 4 GB of RAM is not enough to build the engine image; `pip install torch` is
# the memory peak of the whole project. Swap must exist before Docker does.
say "Swap"
if [ -f /swapfile ]; then
    echo "/swapfile already exists, skipping creation"
else
    sudo fallocate -l 2G /swapfile
    sudo chmod 600 /swapfile
    sudo mkswap /swapfile
fi

if swapon --show | grep -q '/swapfile'; then
    echo "/swapfile already active"
else
    sudo swapon /swapfile
fi

if grep -q '^/swapfile' /etc/fstab; then
    echo "/swapfile already in /etc/fstab"
else
    echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab > /dev/null
    echo "added /swapfile to /etc/fstab (survives reboot)"
fi

# Prefer RAM heavily over swap; swap here is a safety net for build spikes,
# not something we want the kernel reaching for during normal operation.
sudo sysctl -w vm.swappiness=10 > /dev/null
if ! grep -q '^vm.swappiness' /etc/sysctl.conf; then
    echo 'vm.swappiness=10' | sudo tee -a /etc/sysctl.conf > /dev/null
fi

# --- 2. Firewall -------------------------------------------------------------
# Only 22 (SSH), 80 and 443 (Caddy, later) are ever reachable. The engine on
# 8000 must never be exposed; it will be bound to 127.0.0.1 by Docker.
say "Firewall"
sudo ufw --force reset > /dev/null 2>&1 || true
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp comment 'SSH'
sudo ufw allow 80/tcp comment 'HTTP'
sudo ufw allow 443/tcp comment 'HTTPS'
sudo ufw --force enable

# ufw handles IPv6 only when this is on, and this VPS has a routable IPv6
# address — an IPv4-only firewall here would be a hole that looks closed.
if grep -q '^IPV6=no' /etc/default/ufw; then
    sudo sed -i 's/^IPV6=no/IPV6=yes/' /etc/default/ufw
    sudo ufw --force reload
    echo "enabled IPv6 firewalling"
fi

# --- 3. SSH hardening --------------------------------------------------------
# Key authentication is already proven working for this user, so disabling
# password login removes a remote attack path without removing our own access.
# The account password still works for sudo.
say "SSH hardening"
sudo cp /etc/ssh/sshd_config "/etc/ssh/sshd_config.bak.$(date +%s)"

harden() {
    local key="$1" value="$2"
    # Drop any existing setting, including ones commented out, then append ours.
    sudo sed -i "/^#\?${key}/d" /etc/ssh/sshd_config
    echo "${key} ${value}" | sudo tee -a /etc/ssh/sshd_config > /dev/null
}

harden PasswordAuthentication no
harden KbdInteractiveAuthentication no
harden PermitRootLogin prohibit-password
harden PubkeyAuthentication yes

# Ubuntu ships drop-in files that can override the main config; a setting left
# there would silently win over everything above.
if ls /etc/ssh/sshd_config.d/*.conf > /dev/null 2>&1; then
    sudo sed -i '/^PasswordAuthentication/d' /etc/ssh/sshd_config.d/*.conf
fi

sudo sshd -t && echo "sshd config valid"
sudo systemctl restart ssh

# --- 4. System updates -------------------------------------------------------
say "System updates"
sudo apt-get update -qq
sudo DEBIAN_FRONTEND=noninteractive apt-get upgrade -y -qq

# --- 5. Verify ---------------------------------------------------------------
say "Verification"
echo "--- memory and swap ---"
free -h
echo
echo "--- firewall ---"
sudo ufw status verbose
echo
echo "--- password auth (want: 'passwordauthentication no') ---"
sudo sshd -T | grep -E '^(passwordauthentication|permitrootlogin|pubkeyauthentication) '
echo
echo "--- disk ---"
df -h /
echo
say "Task 1 complete"
echo "Keep your current SSH session open until you have confirmed a NEW one works."
