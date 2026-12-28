#!/usr/bin/env bash
# Put the browser extension of Todo together, with the library of the host in it.
#
#   scripts/extension.sh              into dist/todo-extension
#   scripts/extension.sh <folder>     into that folder
#
# Then, in Chrome or Edge: Extensions, Developer mode, Load unpacked, and choose that folder.
set -euo pipefail
cd "$( dirname "${BASH_SOURCE[0]}" )/.."
to="${1:-dist/todo-extension}"
library="$( ../ProjectLambda/scripts/run.sh script-library )"
mkdir -p "$to"
cp -R clients/todo-extension/. "$to/"
printf '%s\n' "$library" > "$to/script.js"
echo "$to"
