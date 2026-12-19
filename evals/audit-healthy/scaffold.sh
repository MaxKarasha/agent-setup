#!/usr/bin/env bash
# Seeds the empty eval workspace with the synthetic fixture tests/fixtures/healthy-nonstandard and makes it a git repository.
set -euo pipefail
[ -z "$(ls -A .)" ] || { echo "run in an empty dir" >&2; exit 1; }
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cp -R "$here/../../tests/fixtures/healthy-nonstandard/." .
git init -q
git add -A
git -c user.name=eval -c user.email=eval@example.invalid commit -q -m fixture
