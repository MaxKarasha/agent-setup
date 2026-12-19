#!/usr/bin/env bash
# Seeds the empty eval workspace with the synthetic fixture tests/fixtures/healthy-nonstandard and makes it a git repository.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cp -R "$here/../../tests/fixtures/healthy-nonstandard/." .
git init -q
git add -A
git -c user.name=eval -c user.email=eval@example.invalid commit -q -m fixture
