#!/usr/bin/env bash
# Check the apps, and run their tests against a host built from ProjectLambda, which has to be
# in the folder beside this one.
#
#   scripts/test.sh              everything
#   scripts/test.sh browser      only the browser tests
#
# What follows "browser" goes to Playwright, such as --project=chromium todo.spec.js.
set -euo pipefail
cd "$( dirname "${BASH_SOURCE[0]}" )/.."
here="$PWD"
host="$( dirname "$here" )/ProjectLambda"
[ -x "$host/scripts/test.sh" ] || { echo "error: there is no ProjectLambda in $host" >&2; exit 1; }

# The server of public sites, which is a program of its own.
sites() {
	cargo build --quiet --locked --manifest-path "$host/crates/sites/Cargo.toml" --target-dir "$host/target/sites"
}

browser() {
	sites
	"$host/scripts/test.sh" browser --config "$here/tests/playwright.config.js" "$@"
}

if [ "${1:-}" = browser ]; then
	browser "${@:2}"
	exit
fi
"$host/scripts/format.py" --check "$here"
"$host/scripts/run.sh" check "$here" --run
cargo test --quiet --locked --release --features serde --manifest-path shared/uno-rules/Cargo.toml --target-dir "$host/target/apps"
node tests/sky.js
python3 tests/sort_list.py
python3 tests/todo_lambdas.py
python3 tests/find_slides.py
python3 tests/export_slides.py
python3 tests/slides_lambdas.py
browser
# The other two picks of encryption that the owner can make. With "private" no app can let the host read.
TEST_LEVEL=convenient browser --project=chromium
TEST_LEVEL=private browser --project=chromium --grep-invert readable
