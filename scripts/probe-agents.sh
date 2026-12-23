#!/usr/bin/env bash
set -euo pipefail

echo "=== Probing CLI agents for radar-agent-bridge ==="

for cmd in hermes agy opencode; do
  echo ""
  echo "--- [$cmd] ---"
  if command -v "$cmd" >/dev/null 2>&1; then
    bin_path="$(command -v "$cmd")"
    echo "path: $bin_path"
    echo "version:"
    timeout 5s "$cmd" --version 2>&1 | head -n 5 || echo "  (--version failed or timed out)"
    echo "help (first 25 lines):"
    timeout 5s "$cmd" --help 2>&1 | head -n 25 || echo "  (--help failed or timed out)"
  else
    echo "MISSING: $cmd not found in PATH"
  fi
done

echo ""
echo "Update agent-bridge/engines.json if any CLI requires different subcommands or flags."
