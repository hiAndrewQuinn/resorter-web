#!/bin/sh
# Fetch resorter.r and serve web/ locally with the COOP/COEP headers webR needs.
set -eu
cd "$(dirname "$0")"
./fetch-resorter.sh
exec python3 devserver.py "${1:-8000}"
