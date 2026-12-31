"""Exercise the real API and worker against a private, synthetic PostgreSQL cluster."""
import argparse
import os
from pathlib import Path
import runpy
import subprocess
import tempfile


backend = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--disposable", action="store_true", required=True)
parser.add_argument("--browser", action="store_true", help="verify the built SPA and run the six controlled Chrome scenarios")
parser.add_argument("--diagnostics", action="store_true", help="sample disposable PostgreSQL plans and wait classes")
args = parser.parse_args()
rehearsal = runpy.run_path(str(backend / "scripts/migration-rehearsal.py"))

if args.browser:
    subprocess.run(["node", "scripts/check-build.mjs"], cwd=backend.parent / "frontend", check=True)
    subprocess.run(["python3", "scripts/browser-owner-rehearsal.py", "--disposable"], cwd=backend, check=True,
                   env={**rehearsal["ENV"], **{key: os.environ[key] for key in (
                       "MONEYMIND_TEST_CHROME", "MONEYMIND_STATEMENT_PYTHON"
                   ) if key in os.environ}})

with tempfile.TemporaryDirectory(prefix="mm-system-", dir="/tmp") as directory:
    runner = rehearsal["Rehearsal"](Path(directory))
    try:
        runner.boot(statement_stats=args.diagnostics)
        runner.sql("postgres", f"""
            CREATE ROLE release_owner LOGIN PASSWORD '{runner.passwords["release_owner"]}';
            CREATE ROLE app_runtime LOGIN PASSWORD '{runner.passwords["app_runtime"]}';
            CREATE ROLE job_runtime LOGIN PASSWORD '{runner.passwords["job_runtime"]}';
            CREATE DATABASE system_fixture OWNER release_owner;
            REVOKE CONNECT, TEMPORARY ON DATABASE system_fixture FROM PUBLIC;
            GRANT CONNECT ON DATABASE system_fixture TO app_runtime, job_runtime;
        """, role="cluster_admin", label="provision system fixture roles")
        runner.prisma("system_fixture", ["migrate", "deploy", "--schema", "prisma/schema.prisma"])
        if args.diagnostics:
            runner.sql("system_fixture", "CREATE EXTENSION pg_stat_statements",
                       role="cluster_admin", label="enable disposable query timing")
        runner.grant_runtime("system_fixture")
        runner.grant_worker("system_fixture")
        result = runner.run(["node", "src/tests/fixtures/systemReadiness.mjs"], label="bounded system readiness fixture",
                            extra_env={"DATABASE_URL": runner.url("system_fixture", "app_runtime"),
                                       "SYSTEM_WORKER_URL": runner.url("system_fixture", "job_runtime"),
                                       **({"SYSTEM_OBSERVER_URL": runner.url("system_fixture", "cluster_admin")}
                                          if args.diagnostics else {}),
                                       "SYSTEM_ROOT": directory})
        print(result.stdout, end="")
    finally:
        if (runner.cluster / "postmaster.pid").exists():
            runner.run(["pg_ctl", "-D", str(runner.cluster), "-m", "fast", "-w", "stop"],
                       label="stop system fixture cluster")
