#!/usr/bin/env bash
set -e
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -f "$SCRIPT_DIR/cli.js" ]; then
  ROOT_DIR="$SCRIPT_DIR"
elif [ -f "$SCRIPT_DIR/../cli.js" ]; then
  ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
else
  echo "[錯誤] 在 uninstall.sh 周邊目錄找不到 cli.js。" >&2
  exit 1
fi
cd "$ROOT_DIR"
if [ "$(uname -s)" = Darwin ] && [ -f "$ROOT_DIR/bin/ag-context-meter" ]; then
  bash "$ROOT_DIR/bin/ag-context-meter" suite-off
  domain="gui/$(id -u)"
  for label in com.antigravity.suite-settings com.antigravity.suite-menu; do
    launchctl disable "$domain/$label"
    launchctl bootout "$domain/$label" 2>/dev/null || true
  done
  exit 0
fi
node cli.js restore "$@"
