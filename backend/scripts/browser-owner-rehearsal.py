import argparse
from pathlib import Path
import runpy
import tempfile
import os
import signal
import subprocess

parser = argparse.ArgumentParser(description="Run controlled Chrome tests in a private synthetic PostgreSQL cluster.")
parser.add_argument("--disposable", action="store_true", required=True)
parser.add_argument("--scenario", choices=("google", "transitions", "oauth", "accounts", "recurrence", "recurrence-error", "recurrence-states", "imports", "copilot", "predictive", "simulation"), action="append")
parser.add_argument("--copilot-preview", type=Path, help="save a PNG from the controlled Copilot scenario")
parser.add_argument("--predictive-preview", type=Path, help="save a PNG from the controlled predictive scenario")
parser.add_argument("--simulation-preview", type=Path, help="save a PNG from the controlled simulation scenario")
args = parser.parse_args()
scenarios = args.scenario or ("google", "transitions", "oauth", "accounts", "recurrence", "imports")
backend = Path(__file__).resolve().parents[1]
os.chdir(backend)
rehearsal = runpy.run_path(str(backend / "scripts/migration-rehearsal.py"))
for scenario in scenarios:
    print(f"Controlled browser scenario {scenario}", flush=True)
    with tempfile.TemporaryDirectory(prefix="mm-owner-browser-", dir="/tmp") as directory:
        obj = rehearsal["Rehearsal"](Path(directory))
        try:
            obj.boot()
            obj.sql("postgres", f"""
                CREATE ROLE release_owner LOGIN PASSWORD '{obj.passwords["release_owner"]}';
                CREATE ROLE app_runtime LOGIN PASSWORD '{obj.passwords["app_runtime"]}';
                CREATE DATABASE browser OWNER release_owner;
                REVOKE CONNECT, TEMPORARY ON DATABASE browser FROM PUBLIC;
                GRANT CONNECT ON DATABASE browser TO app_runtime;
            """, role="cluster_admin", label="provision browser fixture database")
            obj.prisma("browser", ["migrate", "deploy", "--schema", "prisma/schema.prisma"])
            obj.grant_runtime("browser")
            process = subprocess.Popen(
                ["node", "src/tests/fixtures/browserOwnerIsolation.mjs", scenario], cwd=Path.cwd(),
                env={**rehearsal["ENV"], "E2E_DATABASE_URL": obj.url("browser", "app_runtime"),
                     "MONEYMIND_STATEMENT_PYTHON": os.environ.get("MONEYMIND_STATEMENT_PYTHON", ""),
                     **({"MONEYMIND_COPILOT_PREVIEW": str(args.copilot_preview.resolve())}
                        if args.copilot_preview and scenario == "copilot" else {}),
                     **({"MONEYMIND_PREDICTIVE_PREVIEW": str(args.predictive_preview.resolve())}
                        if args.predictive_preview and scenario == "predictive" else {}),
                     **({"MONEYMIND_SIMULATION_PREVIEW": str(args.simulation_preview.resolve())}
                        if args.simulation_preview and scenario == "simulation" else {}),
                     **({"MONEYMIND_TEST_CHROME": os.environ["MONEYMIND_TEST_CHROME"]}
                        if os.environ.get("MONEYMIND_TEST_CHROME") else {})},
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, start_new_session=True,
            )
            try:
                stdout, stderr = process.communicate(timeout=90)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGTERM)
                stdout, stderr = process.communicate()
                for line in stdout.splitlines():
                    if line.startswith("PASS "):
                        print(line, flush=True)
                raise RuntimeError("Controlled Chrome fixture timed out") from None
            for password in obj.passwords.values():
                stdout = stdout.replace(password, "[redacted]")
                stderr = stderr.replace(password, "[redacted]")
            print(stdout, end="", flush=True)
            print(f"Chromium {scenario}: exit {process.returncode}", flush=True)
            if process.returncode:
                raise RuntimeError(stderr[-3000:])
        finally:
            if (obj.cluster / "postmaster.pid").exists():
                obj.run(["pg_ctl", "-D", str(obj.cluster), "-m", "fast", "-w", "stop"], label="stop browser fixture cluster")
