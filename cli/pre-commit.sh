#!/bin/sh
# Builds keyguard on the first run, inside the copy of this repository that pre-commit keeps.
set -e
cli=$(cd "$(dirname "$0")" && pwd)
if [ ! -x "$cli/target/hook/bin/keyguard" ]; then
    # From its own directory, so that the toolchain and cargo settings of the user's project do not apply.
    (cd "$cli" && cargo install --quiet --locked --path . --root target/hook)
fi
exec "$cli/target/hook/bin/keyguard" "$@"
