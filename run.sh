#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
command -v python3 >/dev/null || { echo 'Install python3'; exit 1; }
if [[ ! -s public/vendor/lightweight-charts.standalone.production.js ]]; then
    command -v npm >/dev/null || { echo 'Install nodejs and npm to set up the chart library'; exit 1; }
    npm ci --no-audit --no-fund
fi
if [[ ! -s public/data/market.json || $# -gt 0 ]]; then python3 fetch.py "$@"; fi
echo 'Open http://127.0.0.1:8765'
exec python3 -m http.server 8765 --bind 127.0.0.1 --directory public
