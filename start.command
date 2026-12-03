#!/bin/zsh
set -eu
cd -- "${0:A:h}"

supports_vite() {
  "$1" -e '
    const [major, minor] = process.versions.node.split(".").map(Number)
    process.exit((major === 20 && minor >= 19) || (major === 22 && minor >= 12) || major > 22 ? 0 : 1)
  ' >/dev/null 2>&1
}

node_bin="$(command -v node || true)"
if [[ -z "$node_bin" ]] || ! supports_vite "$node_bin"; then
  node_bin="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
fi

if [[ ! -x "$node_bin" ]] || ! supports_vite "$node_bin"; then
  print -u2 "Install Node.js 22.12 or newer, then run ./start.command again."
  exit 1
fi

if [[ ! -f node_modules/vite/bin/vite.js ]]; then
  print -u2 "Synq dependencies are missing. Run pnpm install in this folder first."
  exit 1
fi

exec "$node_bin" node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5175 --strictPort
