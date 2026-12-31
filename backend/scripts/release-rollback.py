"""Boot verified candidate and previous artifacts on the same restored synthetic schema."""
from contextlib import contextmanager
import http.client
import json
from pathlib import Path
import runpy
import secrets
import socket
import subprocess
import time
import uuid


class LocalHttp(http.client.HTTPConnection):
    def __init__(self, path):
        super().__init__("localhost", timeout=4)
        self.path = path

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(str(self.path))


def send(path, route, status, *, body=None, token=None, key=None):
    conn = LocalHttp(path)
    headers = {"X-MoneyMind-Client": "bearer"}
    if token:
        headers["Authorization"] = "Bearer " + token
    if key:
        headers["Idempotency-Key"] = key
    if body is not None:
        headers["Content-Type"] = "application/json"
    try:
        conn.request("GET" if body is None else "POST", "/api" + route,
                     None if body is None else json.dumps(body), headers)
        response = conn.getresponse()
        if response.status != status:
            raise RuntimeError(f"Artifact API expected HTTP {status}, got {response.status}")
        return json.load(response)
    finally:
        conn.close()


@contextmanager
def serving(backend, path, environment):
    with subprocess.Popen(["node", "src/bootstrap.js"], cwd=backend,
                          env={**environment, "PORT": str(path)},
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as process:
        try:
            for _ in range(100):
                if process.poll() is not None:
                    raise RuntimeError("Artifact API failed to start")
                if path.is_socket():
                    break
                time.sleep(0.05)
            else:
                raise RuntimeError("Artifact API listen deadline elapsed")
            yield
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=12)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
                    raise RuntimeError("Artifact API exceeded the drain deadline") from None
                if process.returncode != 0:
                    raise RuntimeError("Artifact API failed to exit cleanly")


def verified_release(backend):
    artifact = runpy.run_path(str(Path(__file__).with_name("release-artifact.py")))
    root = backend.resolve().parent
    manifest = json.loads((root / artifact["MANIFEST"]).read_bytes())
    installed = {name: artifact["digest"](data) for name, data in artifact["files"](root)}
    if not artifact["REVISION"].fullmatch(manifest["revision"]) or manifest["files"] != installed:
        raise RuntimeError("Promoted release files differ from the release manifest")
    return manifest


def rehearse(runner, paths, environment):
    candidate, previous = (path.resolve() for path in paths)
    current = verified_release(candidate)
    old = verified_release(previous)
    if current["revision"] == old["revision"]:
        raise RuntimeError("Rollback requires two different release revisions")
    historical = {name: digest for name, digest in old["files"].items() if name.startswith("backend/prisma/")}
    if not historical or historical != {name: digest for name, digest in current["files"].items()
                                         if name.startswith("backend/prisma/")}:
        raise RuntimeError("This rollback rehearsal requires identical schema and migration inputs")
    env = {**environment, "NODE_ENV": "production", "DATABASE_URL": runner.url("restored", "app_runtime"),
           "FRONTEND_URL": "https://app.fixture.invalid", "AUTH_ACCESS_TOKEN_KEY": secrets.token_hex(32), "WEBHOOK_ENCRYPTION_KEY": secrets.token_hex(32)}
    candidate_socket = runner.root / "candidate.sock"
    with serving(candidate, candidate_socket, env):
        send(candidate_socket, "/health/ready", 200)
        session = send(candidate_socket, "/signup", 201, body={
            "name": "Synthetic restore probe",
            "email": uuid.uuid4().hex + "@fixture.invalid", "password": secrets.token_urlsafe(24),
        })
        token = session["token"]
        account = send(candidate_socket, "/accounts", 201, token=token, key=str(uuid.uuid4()), body={
            "name": "Synthetic release probe", "currency": "INR", "type": "CHECKING",
            "openingDate": "2024-01-01", "openingBalance": "7.05",
        })
    # This is an already migrated disposable restoration. Verify no new history is required.
    history = runner.sql("restored", 'SELECT migration_name, checksum FROM "_prisma_migrations" ORDER BY migration_name;').stdout
    runner.run(["node", "node_modules/prisma/build/index.js", "migrate", "deploy", "--schema", "prisma/schema.prisma"],
               cwd=candidate, label="candidate migration replay from accepted P2.2 schema",
               extra_env={"DATABASE_URL": runner.url("restored", "release_owner")})
    if history != runner.sql("restored", 'SELECT migration_name, checksum FROM "_prisma_migrations" ORDER BY migration_name;').stdout:
        raise RuntimeError("Rollback rehearsal changed migration history")
    previous_socket = runner.root / "previous.sock"
    with serving(previous, previous_socket, env):
        send(previous_socket, "/health", 200)
        balance = send(previous_socket, "/accounts/" + account["id"] + "/balance", 200, token=token)
        if balance["balance"] != "7.05":
            raise RuntimeError("Rollback changed the committed balance or invalidated the existing session")
    print("Artifact rollback: previous P2.2 API read the candidate session and exact balance on the restored schema",
          flush=True)
