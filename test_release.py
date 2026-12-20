"""Verify the built XPI and the Zotero update feed without accessing GitHub."""
from pathlib import Path
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parent
RELEASES = "https://github.com/jiachunjin/zotero-codex/releases"
PLUGIN = "codex-reader@local.zotero"


class ReleaseTest(unittest.TestCase):
    def test_release(self):
        metadata = json.loads((ROOT / "plugin/manifest.json").read_bytes())
        version = metadata["version"]
        app = metadata["applications"]["zotero"]
        self.assertEqual(app["id"], PLUGIN)
        self.assertEqual(app["update_url"], RELEASES + "/latest/download/updates.json")
        name = f"Codex-Reader-{version}.xpi"
        with tempfile.TemporaryDirectory() as tmp:
            build = [sys.executable, str(ROOT / "build.py"), "--release", "--tag"]
            wrong = subprocess.run(build + ["v0.0.0-wrong"], cwd=tmp, capture_output=True)
            self.assertNotEqual(wrong.returncode, 0)
            self.assertFalse((Path(tmp) / "dist").exists())
            subprocess.run(build + ["v" + version], cwd=tmp, check=True)
            folder = Path(tmp) / "dist"
            xpi = folder / name
            with zipfile.ZipFile(xpi) as z:
                self.assertIsNone(z.testzip())
                self.assertCountEqual(z.namelist(), ["bootstrap.js", "manifest.json"])
                self.assertEqual(json.loads(z.read("manifest.json")), metadata)
                js = z.read("bootstrap.js")
                self.assertIn(f'version:"{version}"'.encode(), js)
                self.assertNotIn(b"__PLUGIN_VERSION__", js)
                subprocess.run(["node", "--check"], input=js, check=True)

            updates = json.loads((folder / "updates.json").read_bytes())
            self.assertEqual(list(updates["addons"]), [PLUGIN])
            entry, = updates["addons"][PLUGIN]["updates"]
            self.assertEqual(entry["version"], version)
            self.assertEqual(entry["update_link"], f"{RELEASES}/download/v{version}/{name}")
            self.assertEqual(entry["update_hash"], "sha256:" + hashlib.sha256(xpi.read_bytes()).hexdigest())
            for key in ("strict_min_version", "strict_max_version"):
                self.assertEqual(entry["applications"]["zotero"][key], app[key])
            subprocess.run([sys.executable, str(ROOT / "build.py")], cwd=tmp, check=True)
            self.assertEqual(xpi.read_bytes(), (Path(tmp) / name).read_bytes())


if __name__ == "__main__":
    unittest.main()
