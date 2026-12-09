#!/usr/bin/env bash
# Copyright (C) 2026 Intel Corporation
# SPDX-License-Identifier: BSD-3-Clause

set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
platform="${1:?Usage: bash tool/validate_release_platform.sh <platform>}"
if [[ $# -ne 1 ]]; then
  echo "Expected exactly one platform." >&2
  exit 2
fi

case "$platform:$(uname -s):$(uname -m)" in
  linux-x64:Linux:x86_64)
    make_command=make
    ;;
  macos-arm64:Darwin:arm64|macos-x64:Darwin:x86_64)
    make_command=gmake
    ;;
  *)
    echo "Platform $platform does not match this build host." >&2
    exit 1
    ;;
esac

flutter pub get
"$make_command" verify-extension-version
if [[ "$platform" == linux-x64 ]]; then
  "$make_command" linux-release web-release
  LIBQUICKJSC_TEST_PATH="$root/build/linux/x64/release/bundle/lib/libquickjs_c_bridge_plugin.so" \
    flutter test test/schematic_layout_native_test.dart
  if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
    timeout --verbose --kill-after=15s 15m "$make_command" test-web
  else
    "$make_command" test-web
  fi
  asset_roots=(
    "$root/build/linux/x64/release/bundle/data/flutter_assets/assets"
    "$root/build/web/assets/assets"
  )
else
  flutter test test/schematic_layout_native_test.dart
  (cd test/fixtures/macos_consumer && flutter test test/consumer_test.dart)
  "$make_command" macos-release
  asset_roots=(
    "$root/build/macos/Build/Products/Release/rohd_schematic_viewer.app/Contents/Frameworks/App.framework/Resources/flutter_assets/assets"
  )
fi

for assets in "${asset_roots[@]}"; do
  cmp assets/js/elk.bundled.js "$assets/js/elk.bundled.js"
  cmp assets/js/elk_layout_only_native.js "$assets/js/elk_layout_only_native.js"
  cmp assets/js/LICENSE "$assets/js/LICENSE"
  cmp assets/js/README.md "$assets/js/README.md"
  cmp assets/licenses/elkjs_LICENSES.txt "$assets/licenses/elkjs_LICENSES.txt"
done

python3 tool/release_evidence.py collect \
  --platform "$platform" --output build/release-evidence
