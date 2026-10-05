#!/usr/bin/env bash
# ==============================================================================
# server-mode.sh - Toggle MacBook Pro between 24/7 Server Mode & Portable Laptop
# Zero emojis. Clean, robust, safe macOS power and daemon manager.
# ==============================================================================
set -e

CONFIG_DIR="$HOME/.config/mac-server"
BACKUP_FILE="$CONFIG_DIR/backup-pmset.txt"
STATE_FILE="$CONFIG_DIR/current-mode"
POCKETBRIDGE_DIR="/Users/suiseika/pocketBridge"
PB_SCRIPT="$POCKETBRIDGE_DIR/scripts/pb.sh"

# Ensure config directory exists
mkdir -p "$CONFIG_DIR"

# ------------------------------------------------------------------------------
# Helpers
# ------------------------------------------------------------------------------
get_local_ip() {
  ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo "127.0.0.1"
}

get_tailscale_ip() {
  if command -v tailscale >/dev/null 2>&1; then
    tailscale ip -4 2>/dev/null || true
  fi
}

get_battery_status() {
  pmset -g batt 2>/dev/null | grep -E "InternalBattery|drawing from" || echo "Unknown"
}

is_on_battery() {
  pmset -g batt 2>/dev/null | grep -q "Battery Power"
}

is_pb_running() {
  lsof -nP -iTCP:3000 -sTCP:LISTEN >/dev/null 2>&1
}

get_sleep_disabled() {
  pmset -g 2>/dev/null | grep -i "SleepDisabled" | awk '{print $2}' || echo "0"
}

check_root() {
  if [ "$(id -u)" -ne 0 ]; then
    echo "Administrative privileges are required to configure macOS power settings."
    echo "Requesting sudo access..."
    sudo -v || {
      echo "[ERROR] Failed to obtain administrative privileges. Aborting."
      exit 1
    }
  fi
}

save_backup_if_needed() {
  if [ ! -f "$BACKUP_FILE" ]; then
    echo "Saving current power management profile to $BACKUP_FILE..."
    {
      echo "# macOS pmset backup created $(date)"
      pmset -g custom
      echo ""
      echo "System-wide:"
      pmset -g
    } > "$BACKUP_FILE"
  fi
}

# ------------------------------------------------------------------------------
# Server Mode (Enable)
# ------------------------------------------------------------------------------
enable_server_mode() {
  echo "================================================================================"
  echo " ACTIVATING MACBOOK SERVER MODE"
  echo "================================================================================"
  
  check_root
  save_backup_if_needed

  # Battery check & warning
  if is_on_battery; then
    local batt_line
    batt_line=$(pmset -g batt | grep -o "[0-9]\+%.*" || echo "discharging")
    echo ""
    echo "[WARNING] Running on BATTERY power ($batt_line)."
    echo "[WARNING] Operating as a 24/7 server will drain your battery."
    echo "[WARNING] Connect your MagSafe / USB-C charger for uninterrupted uptime."
    echo ""
  fi

  echo "Configuring macOS kernel power settings for 24/7 headless operation..."

  # 1. Disable sleep system-wide (prevents clamshell sleep when lid is closed)
  sudo pmset -a disablesleep 1

  # 2. Never sleep system on AC power
  sudo pmset -c sleep 0

  # 3. Display sleep after 2 minutes to protect screen & eliminate heat inside closed lid
  sudo pmset -c displaysleep 2
  sudo pmset -b displaysleep 2

  # 4. Wake on LAN / network access (womp)
  sudo pmset -a womp 1

  # 5. Automatically wake on AC power attach
  sudo pmset -a acwake 1

  # 6. Keep TCP network connections alive during display sleep
  sudo pmset -a tcpkeepalive 1

  # 7. Automatically reboot after power outage
  sudo pmset -a autorestart 1

  # 8. Keep system awake while terminal / SSH sessions exist
  sudo pmset -a ttyskeepawake 1

  # Record state
  echo "server" > "$STATE_FILE"

  echo "Power configuration applied successfully."

  # PocketBridge service handling
  echo ""
  echo "Checking PocketBridge background service..."
  if [ -x "$PB_SCRIPT" ]; then
    if ! is_pb_running; then
      echo "Starting PocketBridge background service via LaunchAgent..."
      "$PB_SCRIPT" start >/dev/null 2>&1 || true
      sleep 2
    fi
  fi

  echo ""
  echo "================================================================================"
  echo " SERVER MODE ACTIVE"
  echo "================================================================================"
  echo "  - Clamshell Lid Sleep:  DISABLED (You can safely shut the MacBook lid)"
  echo "  - Idle System Sleep:    DISABLED (Server remains active 24/7)"
  echo "  - Display Backlight:    Turns off after 2 min (Protects display & prevents heat)"
  echo "  - Auto-Restart on Loss: ENABLED"
  echo "  - Wake on Network:      ENABLED"
  echo ""

  local_ip=$(get_local_ip)
  ts_ip=$(get_tailscale_ip)
  host_name=$(hostname -s)

  echo "Network Endpoints:"
  echo "  - Local Wi-Fi:          http://${local_ip}:3000"
  if [ -n "$ts_ip" ]; then
    echo "  - Tailscale VPN:        http://${ts_ip}:3000"
  fi
  echo "  - Bonjour / mDNS:       http://${host_name}.local:3000"

  # Query live tunnel URL from PocketBridge if reachable
  if is_pb_running && command -v curl >/dev/null 2>&1; then
    local tunnel_url
    tunnel_url=$(curl -s --connect-timeout 2 http://127.0.0.1:3000/api/status 2>/dev/null | grep -o '"tunnelUrl":"[^"]*"' | cut -d'"' -f4 || true)
    if [ -n "$tunnel_url" ]; then
      echo "  - Cloudflare Public:    ${tunnel_url}"
    fi
  fi

  echo ""
  echo "IMPORTANT SAFETY NOTICE:"
  echo "  Do NOT put your MacBook in a closed bag or backpack while Server Mode is active."
  echo "  The CPU will continue running and trap heat inside the bag."
  echo "  Before packing your MacBook, switch back to laptop mode: 'server-mode off'"
  echo "================================================================================"
}

# ------------------------------------------------------------------------------
# Laptop Mode (Disable)
# ------------------------------------------------------------------------------
disable_server_mode() {
  local stop_pb=false
  if [ "$1" = "--stop-pb" ] || [ "$1" = "--stop-services" ]; then
    stop_pb=true
  fi

  echo "================================================================================"
  echo " RESTORING REGULAR MACBOOK LAPTOP MODE"
  echo "================================================================================"

  check_root

  echo "Restoring macOS kernel power settings to standard portable profile..."

  # 1. Re-enable system sleep on lid close
  sudo pmset -a disablesleep 0

  # 2. Restore standard system idle sleep timers
  sudo pmset -b sleep 1
  sudo pmset -c sleep 1

  # 3. Restore standard display sleep timers (e.g. 10 minutes on AC, 5 on battery)
  sudo pmset -b displaysleep 5
  sudo pmset -c displaysleep 10

  # 4. Disable server-specific wake triggers
  sudo pmset -a womp 0
  sudo pmset -a acwake 0
  sudo pmset -a tcpkeepalive 0
  sudo pmset -a autorestart 0

  # Record state
  echo "laptop" > "$STATE_FILE"

  echo "Power configuration restored to laptop defaults."

  # Optional PocketBridge shutdown
  if [ "$stop_pb" = true ]; then
    if [ -x "$PB_SCRIPT" ]; then
      echo "Stopping PocketBridge background service..."
      "$PB_SCRIPT" stop >/dev/null 2>&1 || true
    fi
  else
    if is_pb_running; then
      echo ""
      echo "Note: PocketBridge background daemon is still running on port 3000."
      echo "      It will sleep normally when you close the lid."
      echo "      To stop PocketBridge completely, run: 'pb stop' or 'server-mode off --stop-pb'."
    fi
  fi

  echo ""
  echo "================================================================================"
  echo " LAPTOP MODE RESTORED"
  echo "================================================================================"
  echo "  - Clamshell Lid Sleep:  ENABLED (MacBook will sleep when lid is closed)"
  echo "  - Battery Sleep:        System sleeps after 1 min idle, display dims after 5 min"
  echo "  - AC Sleep:             System sleeps after 1 min idle, display dims after 10 min"
  echo "  - Safe for Backpack:    YES (Safe to unplug and carry in bag)"
  echo "================================================================================"
}

# ------------------------------------------------------------------------------
# Status
# ------------------------------------------------------------------------------
show_status() {
  local sleep_disabled
  sleep_disabled=$(get_sleep_disabled)

  local recorded_state="unknown"
  if [ -f "$STATE_FILE" ]; then
    recorded_state=$(cat "$STATE_FILE")
  fi

  echo "================================================================================"
  echo " MACBOOK SYSTEM & SERVER STATUS"
  echo "================================================================================"

  if [ "$sleep_disabled" = "1" ]; then
    echo "Mode:                    SERVER (24/7 Headless Clamshell Mode)"
    echo "Lid-Closed Sleep:        DISABLED (Will stay awake with lid closed)"
  else
    echo "Mode:                    LAPTOP (Standard Portable Profile)"
    echo "Lid-Closed Sleep:        ENABLED (Will sleep when lid closed)"
  fi

  echo ""
  echo "Power & Battery:"
  pmset -g batt 2>/dev/null | sed 's/^/  /' || echo "  Unable to read battery state"

  echo ""
  echo "Active Power Management Settings:"
  pmset -g live 2>/dev/null | grep -E "(displaysleep|disksleep|sleep|womp|acwake|tcpkeepalive|autorestart|lowpowermode|SleepDisabled)" | sed 's/^/  /'

  echo ""
  echo "PocketBridge Service:"
  if is_pb_running; then
    echo "  Status:                RUNNING (Port 3000)"
    local local_ip
    local_ip=$(get_local_ip)
    echo "  Local Web URL:         http://${local_ip}:3000"

    if command -v curl >/dev/null 2>&1; then
      local status_json
      status_json=$(curl -s --connect-timeout 2 http://127.0.0.1:3000/api/status 2>/dev/null || true)
      if [ -n "$status_json" ]; then
        local tunnel_url
        tunnel_url=$(echo "$status_json" | grep -o '"tunnelUrl":"[^"]*"' | cut -d'"' -f4 || true)
        if [ -n "$tunnel_url" ]; then
          echo "  Cloudflare Tunnel:     ${tunnel_url}"
        fi
        local active_model
        active_model=$(echo "$status_json" | grep -o '"activeModel":"[^"]*"' | cut -d'"' -f4 || true)
        if [ -n "$active_model" ]; then
          echo "  Active Model:          ${active_model}"
        fi
      fi
    fi
  else
    echo "  Status:                STOPPED"
    echo "  To start:              pb start"
  fi

  echo "================================================================================"
}

# ------------------------------------------------------------------------------
# Display Off (Immediate Screen Blank without sleep)
# ------------------------------------------------------------------------------
display_off() {
  echo "Putting internal and external displays to sleep immediately..."
  echo "System and background server services remain running."
  echo "Press any key or touch trackpad to wake display."
  pmset displaysleepnow
}

# ------------------------------------------------------------------------------
# Entrypoint Router
# ------------------------------------------------------------------------------
case "${1:-status}" in
  on|enable|server)
    enable_server_mode
    ;;
  off|disable|laptop)
    disable_server_mode "$2"
    ;;
  toggle)
    if [ "$(get_sleep_disabled)" = "1" ]; then
      disable_server_mode "$2"
    else
      enable_server_mode
    fi
    ;;
  status)
    show_status
    ;;
  display-off|screen-off|dim)
    display_off
    ;;
  help|-h|--help)
    echo "MacBook Server Mode CLI Manager"
    echo ""
    echo "Usage:"
    echo "  server-mode [command]"
    echo "  mac-server  [command]"
    echo ""
    echo "Commands:"
    echo "  on, server       Activate Server Mode (disable lid sleep, enable 24/7 uptime)"
    echo "  off, laptop      Restore Laptop Mode (re-enable lid sleep, restore defaults)"
    echo "  status           Show current power mode, battery, and service endpoints"
    echo "  toggle           Switch between Server Mode and Laptop Mode"
    echo "  display-off      Blank display immediately while keeping server active"
    echo "  help             Display this help message"
    echo ""
    echo "Options for 'off':"
    echo "  server-mode off --stop-pb    Restore laptop mode and also stop PocketBridge"
    echo ""
    echo "Examples:"
    echo "  server-mode on        # Turn MacBook into a 24/7 server"
    echo "  server-mode off       # Turn back into regular laptop before putting in bag"
    echo "  server-mode status    # Check live status"
    ;;
  *)
    echo "Unknown command: $1"
    echo "Run 'server-mode help' for available commands."
    exit 1
    ;;
esac
