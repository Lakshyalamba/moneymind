"""Exercise reproducible build and promotion with temporary synthetic release inputs."""
import contextlib
import io
from pathlib import Path
import runpy
import tempfile
import unittest


artifact = runpy.run_path(str(Path(__file__).with_name("release-artifact.py")))


class ReleaseArtifactTest(unittest.TestCase):
    def test_reproducibility_and_selection(self):
        with tempfile.TemporaryDirectory(prefix="mm-release-check-") as scratch:
            root = Path(scratch)
            source = root / "source"
            for name in artifact["FIXED"] | {
                "backend/src/bootstrap.js", "backend/src/worker.js", "rules/global/general.json",
                "frontend/dist/assets/index-placeholder.js",
            }:
                member = source / name
                member.parent.mkdir(parents=True, exist_ok=True)
                member.write_text("synthetic fixture\n")
            one, two = root / "one.tar", root / "two.tar"
            with contextlib.redirect_stdout(io.StringIO()):
                artifact["build"](source, one, "expected-revision")
                artifact["build"](source, two, "expected-revision")
            self.assertEqual(one.read_bytes(), two.read_bytes())
            digest = artifact["digest"](one.read_bytes())
            destination = root / "promoted"
            with self.assertRaisesRegex(ValueError, "revision mismatch"):
                artifact["promote"](one, digest, destination, "different-revision")
            with self.assertRaisesRegex(ValueError, "archive digest mismatch"):
                artifact["promote"](one, "0" * 64, destination, "expected-revision")
            self.assertFalse(destination.exists())
            artifact["promote"](one, digest, destination, "expected-revision")
            self.assertEqual(destination.stat().st_mode & 0o777, 0o700)
            with self.assertRaisesRegex(ValueError, "unused release directory"):
                artifact["promote"](one, digest, destination, "expected-revision")


if __name__ == "__main__":
    unittest.main()
