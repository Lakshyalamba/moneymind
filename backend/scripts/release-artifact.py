"""Package and verify a local, thin MoneyMind release. No deployment is performed."""
import argparse
import hashlib
import io
import json
import re
from pathlib import Path, PurePosixPath
import tarfile
import tempfile


ROOT = Path(__file__).resolve().parents[2]
MANIFEST = "release-manifest.json"
LIMIT = 32 * 1024 * 1024
REVISION = re.compile(r"[a-zA-Z0-9._-]{1,80}")
FIXED = {
    ".nvmrc", "backend/package.json", "backend/package-lock.json", "backend/prisma/schema.prisma",
    "backend/prisma/migrations/migration_lock.toml", "backend/scripts/prisma-offline.js",
    "backend/scripts/migration-release-blocked.js", "backend/statement-worker/extract.py",
    "backend/statement-worker/requirements.txt", "frontend/dist/index.html",
    "frontend/dist/_headers", "frontend/dist/_redirects",
}
PATTERNS = (
    r"backend/src/(?!tests/)(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_.-]+\.js",
    r"backend/prisma/migrations/[0-9]+_[a-z_]+/migration\.sql",
    r"rules/[a-z]+/[a-z]+\.json",
    r"frontend/dist/assets/[A-Za-z0-9_-]+\.(?:js|css|woff2|svg|png|webp|ico|webmanifest)",
)


def permitted(path):
    return path in FIXED or any(re.fullmatch(pattern, path) for pattern in PATTERNS)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def files(root):
    groups = [root / path for path in (
        "backend/src", "backend/prisma/migrations", "frontend/dist", "rules"
    )]
    candidates = {root / path for path in FIXED if (root / path).exists()}
    for group in groups:
        candidates.update(path for path in group.rglob("*") if not path.is_dir())
    for file in sorted(candidates):
        name = file.relative_to(root).as_posix()
        if permitted(name):
            if file.is_symlink() or not file.is_file() or file.resolve() != file:
                raise ValueError("Release inputs must be regular files under the source root")
            if file.stat().st_size > LIMIT:
                raise ValueError("Release file exceeds the size limit")
            yield name, file.read_bytes()


def validate_inventory(names):
    required = FIXED.copy()
    required |= {"backend/src/bootstrap.js", "backend/src/worker.js", "rules/global/general.json"}
    if not required.issubset(names) or not any(name.startswith("frontend/dist/assets/") for name in names):
        raise ValueError("Release inventory is incomplete")


def build(root, output, revision):
    if not REVISION.fullmatch(revision):
        raise ValueError("Invalid revision label")
    members = dict(files(root.resolve()))
    validate_inventory(members)
    manifest = {"format": 1, "revision": revision, "files": {name: digest(data) for name, data in members.items()}}
    members[MANIFEST] = json.dumps(manifest, sort_keys=True, separators=(",", ":")).encode() + b"\n"
    if sum(map(len, members.values())) > LIMIT:
        raise ValueError("Release exceeds the size limit")
    with output.open("xb") as stream, tarfile.open(fileobj=stream, mode="w", format=tarfile.USTAR_FORMAT) as archive:
        for name, data in sorted(members.items()):
            member = tarfile.TarInfo(name)
            member.size = len(data)
            member.mode = 0o644
            archive.addfile(member, io.BytesIO(data))
    print(digest(output.read_bytes()))


def verify(archive, expected, revision):
    if archive.stat().st_size > LIMIT + 1024 * 1024:
        raise ValueError("Archive exceeds the size limit")
    encoded = archive.read_bytes()
    if digest(encoded) != expected:
        raise ValueError("Release archive digest mismatch")
    members = {}
    with tarfile.open(fileobj=io.BytesIO(encoded), mode="r:") as container:
        for member in container:
            path = PurePosixPath(member.name)
            if (member.name in members or not member.isfile() or path.as_posix() != member.name or
                    (member.name != MANIFEST and not permitted(member.name))):
                raise ValueError("Release archive contains an invalid member")
            with container.extractfile(member) as stream:
                data = stream.read()
            if len(data) != member.size:
                raise ValueError("Release archive contains truncated data")
            members[member.name] = data
    if MANIFEST not in members:
        raise ValueError("Release manifest is missing")
    manifest = json.loads(members.pop(MANIFEST))
    hashes = {name: digest(data) for name, data in members.items()}
    if not isinstance(manifest, dict) or manifest.get("format") != 1 or manifest.get("files") != hashes:
        raise ValueError("Release manifest digest mismatch")
    if not REVISION.fullmatch(revision) or manifest.get("revision") != revision:
        raise ValueError("Release revision mismatch")
    validate_inventory(members)
    return manifest, members


def promote(archive, expected, destination, revision):
    manifest, members = verify(archive, expected, revision)
    if destination.exists() or destination.is_symlink():
        raise ValueError("Use an unused release directory")
    with tempfile.TemporaryDirectory(prefix=".mm-release-", dir=destination.parent) as scratch:
        staged = Path(scratch) / "release"
        staged.mkdir(mode=0o700)
        for name, data in members.items():
            path = staged / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        (staged / MANIFEST).write_text(json.dumps(manifest, sort_keys=True) + "\n")
        staged.rename(destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)
    pack = subparsers.add_parser("build")
    pack.add_argument("output", type=Path)
    pack.add_argument("--source", type=Path, default=ROOT)
    pack.add_argument("--revision", required=True)
    stage = subparsers.add_parser("promote")
    stage.add_argument("archive", type=Path)
    stage.add_argument("sha256")
    stage.add_argument("destination", type=Path)
    stage.add_argument("--revision", required=True)
    args = parser.parse_args()
    if args.command == "build":
        build(args.source, args.output, args.revision)
    else:
        promote(args.archive, args.sha256, args.destination, args.revision)


if __name__ == "__main__":
    main()
