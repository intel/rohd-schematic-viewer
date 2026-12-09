#!/usr/bin/env python3
# Copyright (C) 2026 Intel Corporation
# SPDX-License-Identifier: BSD-3-Clause

import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock


SCRIPT = Path(__file__).resolve().parents[1] / "release_evidence.py"
spec = importlib.util.spec_from_file_location("release_evidence", SCRIPT)
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


class ReleaseEvidenceTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        for name in release.FILES:
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("asset\n")
        (self.root / "pubspec.yaml").write_text("version: 0.3.3\n")
        (self.root / "CHANGELOG.md").write_text("## 0.3.3\n")
        patcher = mock.patch.object(release, "git", side_effect=self.git)
        patcher.start()
        self.addCleanup(patcher.stop)
        patcher = mock.patch.object(
            release, "ELK_SHA256",
            release.hashlib.sha256(b"asset\n").hexdigest(),
        )
        patcher.start()
        self.addCleanup(patcher.stop)
        self.commit = "a" * 40
        self.branch = "main"
        self.remote = self.commit
        self.dirty = ""

    def git(self, root, *args):
        if args[0] == "status":
            return self.dirty
        if args[0] == "symbolic-ref":
            return self.branch
        if args[-1] == "refs/remotes/origin/main":
            return self.remote
        return self.commit

    def evidence(self):
        directory = self.root / "records"
        directory.mkdir()
        expected = release.source(self.root)
        for selected in release.PLATFORMS:
            (directory / f"{selected}.json").write_text(
                json.dumps({**expected, "platform": selected})
            )
        output = self.root / "result.json"
        release.assemble(self.root, directory, output)
        return directory, output

    def test_complete_evidence_matches_main(self):
        _, output = self.evidence()
        release.verify(self.root, output)

    def test_missing_or_mismatched_platform_is_rejected(self):
        directory, _ = self.evidence()
        record = directory / "macos-x64.json"
        record.write_text(json.dumps({**release.source(self.root), "platform": "linux-x64"}))
        with self.assertRaisesRegex(ValueError, "macos-x64"):
            release.assemble(self.root, directory, self.root / "result.json")
        record.unlink()
        with self.assertRaises(FileNotFoundError):
            release.assemble(self.root, directory, self.root / "result.json")

    def test_stale_commit_branch_and_remote_are_rejected(self):
        _, output = self.evidence()
        self.commit = "b" * 40
        with self.assertRaisesRegex(ValueError, "does not match"):
            release.verify(self.root, output)
        self.commit = "a" * 40
        self.branch = "feature"
        with self.assertRaisesRegex(ValueError, "main checkout"):
            release.verify(self.root, output)
        self.branch = "main"
        self.remote = "b" * 40
        with self.assertRaisesRegex(ValueError, "origin/main"):
            release.verify(self.root, output)

    def test_modified_assets_overrides_and_dirty_checkout_are_rejected(self):
        _, output = self.evidence()
        (self.root / "assets/js/elk.bundled.js").write_text("modified\n")
        with self.assertRaisesRegex(ValueError, "ELK"):
            release.verify(self.root, output)
        (self.root / "assets/js/elk.bundled.js").write_text("asset\n")
        (self.root / "pubspec_overrides.yaml").write_text("dependency_overrides:\n")
        with self.assertRaisesRegex(ValueError, "pubspec_overrides"):
            release.verify(self.root, output)
        (self.root / "pubspec_overrides.yaml").unlink()
        self.dirty = " M pubspec.yaml\n?? unexpected.txt"
        with self.assertRaisesRegex(ValueError, r"pubspec\.yaml\n\?\? unexpected\.txt"):
            release.verify(self.root, output)

    def test_collect_rejects_wrong_host(self):
        with mock.patch.object(release.platform, "system", return_value="Darwin"), \
             mock.patch.object(release.platform, "machine", return_value="arm64"):
            with self.assertRaisesRegex(ValueError, "matching host"):
                release.collect(self.root, "linux-x64", self.root / "records")


if __name__ == "__main__":
    unittest.main()
