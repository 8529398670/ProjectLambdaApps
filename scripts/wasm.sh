#!/usr/bin/env bash
# Build the lambdas in Rust that run as WebAssembly. Each has its source in its folder, and gets a
# main.wasm beside it, which is committed: the host never builds it.
#
#   scripts/wasm.sh              the ones whose source has changed
#   scripts/wasm.sh <name> ...   these
#
# The page of Uno gets the rules of the lambda too, as pages/uno/rules.js. That is made again whenever
# shared/uno-rules has changed.
#
# The compiler is in an image with a fixed version, so it needs Docker and nothing else.
set -euo pipefail
cd "$( dirname "${BASH_SOURCE[0]}" )/.."
here="$PWD"
host="${PROJECT_LAMBDA:-$( dirname "$here" )/ProjectLambda}"
[ -x "$host/scripts/run.sh" ] || { echo "error: there is no ProjectLambda in $host" >&2; exit 1; }
# The version is a part of the name, so another one is built with its own image.
rust=1.99
image="projectlambda-wasm-apps:$rust"

built_from() {
	"$host/scripts/run.sh" built-from "$here" "lambdas/$1"
}

names=( "$@" )
if [ $# = 0 ]; then
	for folder in lambdas/*/; do
		name="$( basename "$folder" )"
		[ -f "$folder/Cargo.toml" ] && [ ! -f "$folder/Dockerfile" ] || continue
		if [ -f "$folder/main.wasm" ] && [ "$( built_from "$name" )" = "$( cat "$folder/main.wasm.from" 2>/dev/null )" ]; then
			continue
		fi
		names+=( "$name" )
	done
fi
# The rules for the page, with a line that says from which source they are.
rules=pages/uno/rules.js
rules_from="$( cd shared/uno-rules && cat Cargo.toml Cargo.lock src/*.rs | shasum -a 256 | cut -d ' ' -f 1 )"
has_rules=1
grep -q "$rules_from" "$rules" 2>/dev/null || has_rules=0
if [ "${#names[@]}" = 0 ] && [ "$has_rules" = 1 ]; then
	echo "Every main.wasm is the one of its source"
	exit
fi

docker build --quiet --tag "$image" - >/dev/null <<END
FROM rust:$rust-alpine3.24
RUN rustup target add wasm32-wasip1 wasm32-unknown-unknown
END
out="$( mktemp -d )"
trap 'rm -rf "$out"' EXIT
for name in ${names[@]+"${names[@]}"}; do
	folder="lambdas/$name"
	[ -f "$folder/Cargo.toml" ] || { echo "error: $folder has no Cargo.toml" >&2; exit 1; }
	[ -f "$folder/Cargo.lock" ] || ( cd "$folder" && cargo generate-lockfile )
	# The paths in the program are those of the image, so it is the same on every machine. It comes
	# on stdout, because not every folder here can be written from there.
	docker run --rm --volume "$here:/repo:ro" \
		--volume projectlambda-wasm-crates:/usr/local/cargo/registry \
		--workdir "/repo/$folder" "$image" sh -c \
		'cargo build --quiet --release --locked --target wasm32-wasip1 --target-dir /tmp/target &&
		cat /tmp/target/wasm32-wasip1/release/main.wasm' >"$out/main.wasm"
	cp "$out/main.wasm" "$folder/main.wasm"
	built_from "$name" >"$out/from"
	cp "$out/from" "$folder/main.wasm.from"
	echo "$folder/main.wasm: $(( $( wc -c <"$folder/main.wasm" ) / 1000 )) KB"
done
if [ "$has_rules" = 0 ]; then
	docker run --rm --volume "$here:/repo:ro" \
		--volume projectlambda-wasm-crates:/usr/local/cargo/registry \
		--workdir /repo/shared/uno-rules "$image" sh -c \
		'cargo build --quiet --release --locked --lib --target wasm32-unknown-unknown --target-dir /tmp/target &&
		cat /tmp/target/wasm32-unknown-unknown/release/uno_rules.wasm' >"$out/rules.wasm"
	{
		echo "// The rules of shared/uno-rules as WebAssembly in Base64. scripts/wasm.sh makes this from the"
		echo "// source with the SHA-256 $rules_from."
		echo "export default \"$( base64 <"$out/rules.wasm" | tr -d '\n' )\";"
	} >"$rules"
	echo "$rules: $(( $( wc -c <"$out/rules.wasm" ) / 1000 )) KB"
fi
