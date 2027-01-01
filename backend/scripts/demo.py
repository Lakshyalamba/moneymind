"""Build a local portfolio session in a newly initialized, socket-only PostgreSQL cluster."""
import argparse
from base64 import b64encode
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from hashlib import sha256
from http.cookiejar import CookieJar
import json
import os
from pathlib import Path
import runpy
import secrets
import signal
import socket
from stat import S_IMODE
import subprocess
import sys
import tempfile
import time
from urllib.error import URLError
from urllib.request import HTTPCookieProcessor, ProxyHandler, Request, build_opener
from uuid import uuid4


BACKEND = Path(__file__).resolve().parents[1]
DIST = BACKEND.parent / "frontend" / "dist"
SCRIPTS = BACKEND / "scripts" / "demo"
REHEARSAL = runpy.run_path(str(BACKEND / "scripts" / "migration-rehearsal.py"))
require = REHEARSAL["require"]
IMPORT = "/api/transactions/import"
CREDENTIALS = "access.json"


def provision(cluster, root):
    cluster.boot()
    cluster.sql("postgres", f"""
        CREATE ROLE release_owner LOGIN PASSWORD '{cluster.passwords["release_owner"]}';
        CREATE ROLE app_runtime LOGIN PASSWORD '{cluster.passwords["app_runtime"]}';
        CREATE DATABASE portfolio OWNER release_owner;
        REVOKE CONNECT, TEMPORARY ON DATABASE portfolio FROM PUBLIC;
        GRANT CONNECT ON DATABASE portfolio TO app_runtime;
    """, role="cluster_admin", label="provision demo database and scoped roles")
    cluster.prisma("portfolio", ["migrate", "deploy", "--schema", "prisma/schema.prisma"])
    cluster.history("portfolio")
    cluster.grant_runtime("portfolio")
    env = {
        "NODE_ENV": "development",
        "DATABASE_URL": cluster.url("portfolio", "app_runtime"),
        "AUTH_ACCESS_TOKEN_KEY": secrets.token_hex(32),
    }
    login = {"email": "avery@fixture.invalid", "password": secrets.token_urlsafe(24)}
    access = root / CREDENTIALS
    with os.fdopen(os.open(access, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as file:
        json.dump(login, file)
        file.write("\n")
    require(S_IMODE(access.stat().st_mode) == 0o600, "Demo access file must be private")
    cluster.run(["node", str(SCRIPTS / "fixtures.mjs"), str(access)],
                label="load synthetic accounts and activity", extra_env=env)
    date = (datetime.now(timezone.utc).date() - timedelta(days=1)).isoformat()
    sample = root / "synthetic-bank.csv"
    sample.write_text("Statement Currency: INR\n"
                      "Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance\n"
                      f"{date},UPI Zomato,DEMO-MEAL,{date},632.51,,99.99\n", encoding="utf8")
    return env, login, sample


def export_synthetic_seed(cluster, root, sample, destination):
    destination.mkdir(mode=0o700)
    seed = destination / "synthetic-seed.sql"
    seed.touch(mode=0o600, exist_ok=False)
    cluster.run([
        "pg_dump", *cluster.connection("portfolio", "release_owner"), "--data-only",
        "--no-owner", "--no-privileges", "--schema=public",
        '--exclude-table=public."_prisma_migrations"', '--exclude-table-data=public."OutboxEvent"',
        '--exclude-table-data=public."DurableJob"', "--file", str(seed),
    ], label="export synthetic database rows from the disposable cluster",
       extra_env={"PGPASSWORD": cluster.passwords["release_owner"]})
    # The ledger's insert trigger resolves application tables in public during a data-only restore.
    dump = seed.read_bytes()
    pg_dump_path = b"\nSELECT pg_catalog.set_config('search_path', '', false);\n"
    require(dump.count(pg_dump_path) == 1, "Unexpected pg_dump search path in synthetic seed")
    seed.write_bytes(dump.replace(
        pg_dump_path, b"\nSELECT pg_catalog.set_config('search_path', 'pg_catalog, public', false);\n", 1
    ))
    access = destination / CREDENTIALS
    with os.fdopen(os.open(access, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as file:
        file.write((root / CREDENTIALS).read_bytes())
    (destination / sample.name).write_bytes(sample.read_bytes())
    (destination / "synthetic-seed.sha256").write_text(f"{sha256(seed.read_bytes()).hexdigest()}  {seed.name}\n")
    print(f"Synthetic seed and private reviewer sign-in file written to {destination}", flush=True)


class Client:
    def __init__(self, port):
        self.origin = f"http://127.0.0.1:{port}"
        self.opener = build_opener(ProxyHandler({}), HTTPCookieProcessor(CookieJar()))
        self.context = ""
        self.proof = ""

    def send(self, path, body=None, *, expected=200, key=None):
        headers = {}
        if self.context:
            headers["X-MoneyMind-Session-Context"] = self.context
        if body is not None:
            headers.update({"Origin": self.origin, "X-CSRF-Token": self.proof, "Content-Type": "application/json"})
        if key is not None:
            headers["Idempotency-Key"] = key
        request = Request(self.origin + path, json.dumps(body).encode() if body is not None else None, headers)
        try:
            with self.opener.open(request, timeout=10) as response:
                require(response.status == expected, f"Unexpected response for {path}: {response.status}")
                data = response.read()
                return (json.loads(data) if response.headers.get_content_type() == "application/json" else data,
                        response.headers)
        except URLError as error:
            raise RuntimeError(f"Demo request failed for {path}: {error}") from None

    def sign_in(self, login):
        self.proof = self.send("/api/auth/csrf?intent=entry")[0]["csrfToken"]
        _, headers = self.send("/api/login", login)
        self.context = headers.get("X-MoneyMind-Session-Context", "")
        require(bool(self.context), "Missing browser session context")
        self.proof = self.send("/api/auth/csrf")[0]["csrfToken"]


def wait_ready(client, process):
    deadline = time.monotonic() + 15
    while process.poll() is None and time.monotonic() < deadline:
        try:
            readiness, _ = client.send("/api/health/ready")
            if readiness["status"] == "ready":
                return
        except RuntimeError:
            time.sleep(0.1)
    raise RuntimeError("Demo API did not become ready")


def verify(client, login, sample):
    for route in ("/", "/accounts", "/imports", "/chat", "/dashboard", "/simulator"):
        body, headers = client.send(route)
        policy = headers.get("Content-Security-Policy", "")
        require(b'id="root"' in body and "script-src" in policy and "'unsafe-eval'" not in policy,
                f"Invalid SPA fallback or policy for {route}")

    spec, _ = client.send("/api/openapi.json")
    alias, _ = client.send("/api/v1/openapi.json")
    operations = {"/api/auth/csrf": "get", "/api/login": "post", "/api/transactions": "get",
                  "/api/accounts": "get", "/api/transfers": "post", "/api/recurring": "get",
                  IMPORT + "/extract": "post", IMPORT + "/batches/{id}/confirm": "post",
                  "/api/ai/copilot": "post", "/api/predictive": "get", "/api/simulations": "post"}
    require(spec["openapi"] == "3.0.0" and spec == alias, "OpenAPI aliases differ")
    for route, method in operations.items():
        operation = spec["paths"][route][method]
        require(bool(operation["responses"]), f"OpenAPI responses missing for {route}")

    client.sign_in(login)
    accounts, _ = client.send("/api/accounts")
    require(accounts["trackedAssets"] == [{"currency": "INR", "balance": "86674.00"}],
            "Synthetic tracked balance differs from expected ledger")
    checking = next(row for row in accounts["items"] if row["type"] == "CHECKING")
    for route in ("/api/transactions", "/api/recurring", "/api/budgets", "/api/goals"):
        result, _ = client.send(route)
        require(bool(result), f"Empty demo fixture for {route}")

    forecast, _ = client.send("/api/predictive?currency=INR&horizon=7d")
    require(forecast["status"] == "ready", "Predictive demo lacks sufficient history")
    simulation, _ = client.send("/api/simulations", {
        "currency": "INR", "mode": "assumptions", "horizon": "7d",
        "manual": {"startingBalance": "25000.00", "dailyIncome": "0.00", "dailyExpense": "120.00"},
        "scenarios": [{"name": "Before purchase", "assumptions": []}]
    })
    require(simulation["status"] == "ready", "Assumption-only demo unavailable")
    answer, _ = client.send("/api/ai/copilot", {"question": "Show my financial summary"})
    require(bool(answer.get("facts")), "Controlled Copilot did not return evidence")

    payload = {"format": "csv", "extension": "csv", "mime": "text/csv", "file": b64encode(sample.read_bytes()).decode(),
               "config": {"accountId": checking["id"], "currency": None, "dateFormat": "ISO",
                          "signed": False, "confirmed": False, "referenceNamespace": None}}
    preview, _ = client.send(IMPORT + "/extract", payload, expected=201)
    batch = IMPORT + "/batches/" + preview["id"]
    rows, _ = client.send(batch + "/rows")
    require("DEMO-MEAL" in json.dumps(rows), "No staged original statement evidence")
    before, _ = client.send("/api/accounts")
    require(before["trackedAssets"] == accounts["trackedAssets"], "Extraction wrote to the ledger")
    binding = {k: preview[k] for k in ("revision", "digest")}
    reviewed, _ = client.send(batch + "/review", {**binding, "changes": [
        {"rowId": rows["items"][0]["id"], "action": "SELECT"}
    ]})
    require(reviewed["summary"]["ready"], "Statement review is not ready for confirmation")
    after_review, _ = client.send("/api/accounts")
    require(after_review["trackedAssets"] == accounts["trackedAssets"], "Statement review wrote to the ledger")
    approval = {k: reviewed[k] for k in ("revision", "digest")}
    key = str(uuid4())
    posted, _ = client.send(batch + "/confirm", approval, key=key)
    replay, _ = client.send(batch + "/confirm", approval, key=key)
    receipt, _ = client.send(batch + "/receipt")
    require(posted["replayed"] is False and replay["replayed"] is True and
            posted["result"] == replay["result"] == receipt and len(receipt["postings"]) == 1,
            "Confirmation did not recover one stable statement receipt")
    after, _ = client.send("/api/accounts")
    require(Decimal(after["trackedAssets"][0]["balance"]) == Decimal("86041.49"),
            "Import did not post the exact expected expense")
    print("PASS SPA, OpenAPI aliases, browser login, exact balances, statement evidence and posting, "
          "Copilot, forecast and simulation", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--disposable", required=True, action="store_true")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--verify", action="store_true", help="verify HTTP and clean up instead of keeping the preview open")
    modes.add_argument("--export-seed", type=Path, metavar="NEW_DIRECTORY",
                       help="export only synthetic seed files from the disposable cluster without serving HTTP")
    parser.add_argument("--port", type=int, help="loopback port (default 4189; chooses a free port in verification mode)")
    parser.add_argument("--statement-python", default=sys.executable,
                        help="Python executable from the environment with the pinned PDF requirements")
    args = parser.parse_args()
    if not args.export_seed:
        require((DIST / "_headers").is_file() and (DIST / "index.html").is_file(), "Build the frontend before running the demo")
    port = args.port or 4189
    if args.verify and args.port is None:
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            port = listener.getsockname()[1]
    require(1024 <= port <= 65535, "Use an unprivileged loopback port")
    python = Path(args.statement_python).absolute()
    if not args.export_seed:
        subprocess.run([str(python), "-c", "import pypdf"], check=True, env=REHEARSAL["ENV"])

    def stop(_signum, _frame):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, stop)
    with tempfile.TemporaryDirectory(prefix="mm-portfolio-", dir="/tmp") as directory:
        root = Path(directory)
        cluster = REHEARSAL["Rehearsal"](root)
        process = None
        try:
            env, login, sample = provision(cluster, root)
            if args.export_seed:
                export_synthetic_seed(cluster, root, sample, args.export_seed.resolve())
                return
            process = subprocess.Popen(["node", str(SCRIPTS / "serve.mjs"), directory, str(DIST), str(port)],
                                       cwd=BACKEND, start_new_session=True,
                                       env={**REHEARSAL["ENV"], **env, "MONEYMIND_STATEMENT_PYTHON": str(python)})
            client = Client(port)
            wait_ready(client, process)
            if args.verify:
                verify(client, login, sample)
            else:
                print(f"Preview: {client.origin}\nLocal sign-in file: {root / CREDENTIALS}\nSample CSV: {sample}",
                      flush=True)
                require(process.wait() == 0, "Demo server stopped unexpectedly")
        except KeyboardInterrupt:
            print("Stopping the local demo.", flush=True)
        finally:
            if process and process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=12)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait()
            if (cluster.cluster / "postmaster.pid").exists():
                cluster.run(["pg_ctl", "-D", str(cluster.cluster), "-m", "fast", "-w", "stop"],
                            label="stop disposable portfolio cluster")


if __name__ == "__main__":
    main()
