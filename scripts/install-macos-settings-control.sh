#!/usr/bin/env bash
set -euo pipefail

if [ "$(uname -s)" != Darwin ]; then
  echo "Antigravity 設定總開關目前支援 macOS。" >&2
  exit 1
fi

command_path="$1"
shift
label="com.antigravity.suite-settings"
legacy_label="com.antigravity.suite-menu"
domain="gui/$(id -u)"
agent_dir="$HOME/Library/LaunchAgents"
storage_dir="$HOME/.config/antigravity-context-meter"
plist="$agent_dir/$label.plist"

mkdir -p "$agent_dir" "$storage_dir" "$HOME/Library/Logs"
staging="$(mktemp -d "$agent_dir/.suite-settings.XXXXXX")"
trap 'rm -f "$staging/agent.plist"; rmdir "$staging"' EXIT

node - "$staging/agent.plist" "$label" "$command_path" "${AG_LIVE_LABEL:-}" "$HOME/Library/Logs/antigravity-suite-settings.log" "$@" <<'NODE'
const fs = require('node:fs');
const [file, label, command, liveLabel, log, ...options] = process.argv.slice(2);
const xml = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const args = ['/bin/bash', command, '_settings-control', ...options.filter((option) => option === '--no-remote')];
fs.writeFileSync(file, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(label)}</string>
  <key>ProgramArguments</key><array>${args.map((arg) => `<string>${xml(arg)}</string>`).join('')}</array>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
  ${liveLabel ? `<key>EnvironmentVariables</key><dict><key>AG_LIVE_LABEL</key><string>${xml(liveLabel)}</string></dict>` : ''}
</dict>
</plist>
`);
NODE
/usr/bin/plutil -lint "$staging/agent.plist"
if [ -f "$plist" ] && cmp -s "$plist" "$staging/agent.plist" &&
   launchctl print "$domain/$label" >/dev/null 2>&1; then
  launchctl kickstart -k "$domain/$label"
else
  if [ -f "$plist" ]; then cp -p "$plist" "$plist.bak"; fi
  mv -f "$staging/agent.plist" "$plist"
  if launchctl bootout "$domain/$label" 2>/dev/null; then
    for _ in $(seq 1 30); do
      if ! launchctl print "$domain/$label" >/dev/null 2>&1; then break; fi
      sleep 0.1
    done
  fi
  launchctl enable "$domain/$label"
  launchctl bootstrap "$domain" "$plist"
fi
if [ -f "$agent_dir/$legacy_label.plist" ] || launchctl print "$domain/$legacy_label" >/dev/null 2>&1; then
  launchctl disable "$domain/$legacy_label"
  launchctl bootout "$domain/$legacy_label" 2>/dev/null || true
fi
echo "已安裝 Antigravity 設定內的 Suite 總開關。"
