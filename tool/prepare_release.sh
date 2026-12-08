#!/usr/bin/env bash
# Copyright (C) 2026 Intel Corporation
# SPDX-License-Identifier: BSD-3-Clause

set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
if [[ $# -ne 1 ]]; then
  echo "Usage: bash tool/prepare_release.sh <downloaded-release-evidence.json>" >&2
  exit 2
fi

if [[ -n "${PUB_HOSTED_URL:-}" && "$PUB_HOSTED_URL" != "https://pub.dev" ]]; then
  echo "Release preparation requires Pub.dev; unset PUB_HOSTED_URL before continuing." >&2
  exit 1
fi
python3 tool/release_evidence.py verify --evidence "$1"
if [[ "$(uname -s)" == Darwin ]]; then
  gmake verify-extension-version
else
  make verify-extension-version
fi
flutter pub get
flutter analyze --fatal-infos --no-pub
flutter pub publish --dry-run
echo "Release checks passed. Review the dry run before publishing manually."
