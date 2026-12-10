# Release Sequence

Pub.dev package versions are immutable. GitHub Release assets are preparation
artifacts, not published Pub packages, and can be replaced explicitly **only
while testing an unpublished version**. Never replace them after publishing
that version on Pub.dev.

The schematic package includes ELK JavaScript and its notices. Linux QuickJS
comes from the hosted `flutter_js` dependency; macOS uses the system
JavaScriptCore. There is no separate schematic native bridge to download or
insert into the Pub package. The release workflow builds Linux and both macOS
architectures and publishes evidence that all three checked the same source
and ELK files.

## 1. Prepare and merge

1. Update `pubspec.yaml` and `CHANGELOG.md`; run `make sync-version` to update
   the VS Code extension manifests. Review and merge the changes into `main`.
2. Wait for the **General** push workflow to pass on that exact `main` commit.
   The release flow rejects other refs, stale main commits, and commits without
   a successful latest General push run.

## 2. Run Release Checks

Release Checks jobs that run on Ubuntu use `intel-ubuntu-latest` in the
Intel repository and `ubuntu-latest` elsewhere. The workflow actions use
Node.js 24 and require Actions Runner v2.327.1 or later on self-hosted runners.
Node.js commands in the workflow use the version selected by `.nvmrc`.

Manually dispatch **Release Checks** from `main`. It validates the Linux x64,
macOS arm64, and macOS x64 builds, including real native ELK layout and
JavaScript/WASM browser tests on Linux. It verifies the bundled ELK files and
notices against the source and combines the platform evidence only when all
three use the same commit, package version, and asset hashes.

The macOS build regenerates its ignored CocoaPods lockfile from the
Flutter-resolved local pods. Release validation still rejects any changes
to tracked files or unignored build outputs.

After rechecking `main` and General, the workflow uploads
`rohd_schematic_viewer-release.json` to the GitHub Release named
`schematic-viewer-<version>`. Existing identical evidence is reused. Different
evidence is rejected unless `replace_test_asset` is explicitly selected.
Replacement fails if Pub.dev already has that version or cannot be checked.
Use that option only for an unpublished test version. If replacement fails
after deleting an old asset, the workflow fails; rerun it to restore evidence.

The GitHub release tag is an artifact namespace, not the source of truth for
publication: replacing test evidence does not move an existing tag. Always
verify the evidence's source commit against the pulled `main` checkout.

The platform script can also be run locally on its matching host:

```bash
bash tool/validate_release_platform.sh macos-arm64
```

Select `linux-x64`, `macos-arm64`, or `macos-x64` to match the host.
The Linux browser tests require Chrome or Chromium and `CHROME_EXECUTABLE`.
Release Checks uses the same Playwright Chromium as General CI and limits the
browser tests to 15 minutes. CI sets `XDG_CONFIG_HOME` under the runner's
temporary directory so Flutter and Chromium do not dirty the source checkout.
A single-host run does not constitute a complete release.

## 3. Pull and prepare locally

After the workflow completes successfully, use a clean checkout with no
`pubspec_overrides.yaml` and unset `PUB_HOSTED_URL` if it points to Unpub:

```bash
git switch main
git pull --ff-only origin main
mkdir -p build/release-download
gh release download "schematic-viewer-$(awk '/^version:/ {print $2; exit}' pubspec.yaml)" \
  --repo intel/rohd-schematic-viewer \
  --pattern rohd_schematic_viewer-release.json \
  --dir build/release-download --clobber
bash tool/prepare_release.sh build/release-download/rohd_schematic_viewer-release.json
```

The helper verifies the exact source commit, local `origin/main`, version,
ELK hashes, all required platform records, and a clean checkout. It checks
version alignment, analyzes hosted dependencies, and runs a Pub dry run. It
does not upload or publish anything. If `main` advances or any asset changes,
rerun General and Release Checks for the new commit before preparing again.

## 4. Optional local Unpub rehearsal

Use an empty local Unpub registry or an unused test version: a version already
uploaded to the local registry may not be replaceable. Keep any corporate
proxy settings and ensure loopback is excluded from the proxy. Rehearse only
after the evidence verification above, in a disposable copy:

```bash
stage="$(mktemp -d)"
git archive HEAD | tar -x -C "$stage"
python3 - "$stage/pubspec.yaml" <<'PY'
from pathlib import Path
import re
import sys

path = Path(sys.argv[1])
text = path.read_text()
if re.search(r"^publish_to:", text, re.M):
    raise SystemExit("Package already sets publish_to")
text, count = re.subn(r"^(version:.*)$", r"\1\npublish_to: http://127.0.0.1:4000",
                      text, count=1, flags=re.M)
if count != 1:
    raise SystemExit("Could not locate package version")
path.write_text(text)
PY
(cd "$stage" && PUB_HOSTED_URL=http://127.0.0.1:4000 flutter pub publish --dry-run)
(cd "$stage" && PUB_HOSTED_URL=http://127.0.0.1:4000 flutter pub publish)
```

The staged `publish_to` prevents accidentally publishing this rehearsal to
Pub.dev. If the local version is already present, use a fresh local registry;
do not change the verified source or overwrite a public package version.
Repeat the separate wave-viewer rehearsal in dependency order.

## 5. Publish manually

For the combined viewer release, publish `dart_wellen` first, wait until the
exact version is available, then publish `rohd_wave_viewer`. Publish
`rohd_schematic_viewer` after its own Release Checks and local preparation.
See the wave viewer's release guide for its artifact installation and hosted
package staging commands.

Before the real Pub publication, clear any `PUB_HOSTED_URL` used for Unpub,
review the dry-run inventory and version, and verify the evidence again. Then,
from this clean schematic checkout, run `flutter pub publish` and confirm the
package appears on Pub.dev. The workflow never publishes to Pub.dev. Corrections
after publication require a new version.
