#!/usr/bin/env python3
# Copyright (C) 2026 Intel Corporation
# SPDX-License-Identifier: BSD-3-Clause

"""Collect and verify release checks for the exact schematic source commit."""

import argparse
import hashlib
import json
from pathlib import Path
import platform
import re
import subprocess


ROOT = Path(__file__).resolve().parents[1]
PLATFORMS = {
    "linux-x64": ("Linux", "x86_64"),
    "macos-arm64": ("Darwin", "arm64"),
    "macos-x64": ("Darwin", "x86_64"),
}
FILES = (
    "pubspec.yaml",
    "assets/js/elk.bundled.js",
    "assets/js/elk_layout_only_native.js",
    "assets/js/LICENSE",
    "assets/js/README.md",
    "assets/licenses/elkjs_LICENSES.txt",
    "js_bridge/elk_layout_only.js",
    "THIRD_PARTY_NOTICES.md",
)
ELK_SHA256 = "cd56bf0ddb7ad2587583461d523fdd974dc56b59efd20cdfee954e1112ff1a49"


def git(root, *args):
    return subprocess.run(
        ["git", "-C", str(root), *args],
        check=True, capture_output=True, text=True,
    ).stdout.strip()


def source(root):
    status = git(root, "status", "--porcelain", "--untracked-files=all")
    if status:
        raise ValueError(f"Release evidence requires a clean source checkout:\n{status}")
    if (root / "pubspec_overrides.yaml").exists():
        raise ValueError("Remove pubspec_overrides.yaml before release validation")
    commit = git(root, "rev-parse", "HEAD")
    if not re.fullmatch(r"[a-f0-9]{40}", commit):
        raise ValueError("Invalid source commit")
    text = (root / "pubspec.yaml").read_text()
    version = re.search(r"^version:\s*([0-9]+\.[0-9]+\.[0-9]+)\s*$", text, re.M)
    if not version:
        raise ValueError("pubspec.yaml must declare a stable release version")
    if not re.search(rf"^##\s+{re.escape(version[1])}\s*$",
                     (root / "CHANGELOG.md").read_text(), re.M):
        raise ValueError("CHANGELOG.md must contain the release version")
    files = {
        name: hashlib.sha256((root / name).read_bytes()).hexdigest()
        for name in FILES
    }
    if files["assets/js/elk.bundled.js"] != ELK_SHA256:
        raise ValueError("Bundled ELK differs from the verified distribution")
    return {
        "schema": 1,
        "package": "rohd_schematic_viewer",
        "version": version[1],
        "source_commit": commit,
        "files": files,
    }


def collect(root, selected, output):
    if (platform.system(), platform.machine()) != PLATFORMS[selected]:
        raise ValueError(f"{selected} must be validated on its matching host")
    record = {**source(root), "platform": selected}
    output.mkdir(parents=True, exist_ok=True)
    (output / f"{selected}.json").write_text(json.dumps(record, indent=2) + "\n")


def assemble(root, inputs, output):
    expected = source(root)
    for selected in PLATFORMS:
        record = json.loads((inputs / f"{selected}.json").read_text())
        if record != {**expected, "platform": selected}:
            raise ValueError(f"Release evidence mismatch: {selected}")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps({**expected, "platforms": list(PLATFORMS)}, indent=2) + "\n")


def verify(root, evidence):
    expected = {**source(root), "platforms": list(PLATFORMS)}
    if json.loads(evidence.read_text()) != expected:
        raise ValueError("Release evidence does not match this checkout or all required platforms")
    if git(root, "symbolic-ref", "--short", "HEAD") != "main":
        raise ValueError("Publish preparation requires a main checkout")
    if git(root, "rev-parse", "refs/remotes/origin/main") != expected["source_commit"]:
        raise ValueError("Checkout does not match origin/main; pull main before preparing")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    collector = commands.add_parser("collect")
    collector.add_argument("--platform", choices=PLATFORMS, required=True)
    collector.add_argument("--output", type=Path, required=True)
    assembler = commands.add_parser("assemble")
    assembler.add_argument("--inputs", type=Path, required=True)
    assembler.add_argument("--output", type=Path, required=True)
    verifier = commands.add_parser("verify")
    verifier.add_argument("--evidence", type=Path, required=True)
    args = parser.parse_args()
    try:
        if args.command == "collect":
            collect(ROOT, args.platform, args.output)
        elif args.command == "assemble":
            assemble(ROOT, args.inputs, args.output)
        else:
            verify(ROOT, args.evidence)
        print(f"Release evidence {args.command} passed.")
    except (OSError, ValueError, json.JSONDecodeError,
            subprocess.CalledProcessError) as error:
        parser.exit(1, f"Release evidence error: {error}\n")


if __name__ == "__main__":
    main()
