#!/bin/sh
# Fetch resorter.r from the upstream repo into web/.
#
# It is deliberately NOT committed here: this project uses Gwern's script
# exactly as hiAndrewQuinn/resorter publishes it, and a vendored copy would
# only ever drift. Pin RESORTER_REF to a commit SHA for reproducible builds.
set -eu
RESORTER_REF="${RESORTER_REF:-main}"
URL="https://raw.githubusercontent.com/hiAndrewQuinn/resorter/${RESORTER_REF}/resorter.r"
echo "fetching $URL"
curl -fsSL "$URL" -o "$(dirname "$0")/web/resorter.r"
echo "ok: $(wc -l < "$(dirname "$0")/web/resorter.r") lines"
