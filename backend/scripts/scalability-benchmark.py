"""Compare bounded service and SQL workloads in fresh disposable PostgreSQL databases."""
import argparse
import os
from pathlib import Path
import platform
import runpy
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--disposable", action="store_true", required=True)
parser.add_argument("--backend", type=Path, default=Path(__file__).resolve().parents[1],
                    help="built backend whose services to measure")
args = parser.parse_args()
backend = args.backend.resolve()
fixture = Path(__file__).with_name("scalability-benchmark.mjs")
rehearsal = runpy.run_path(str(fixture.with_name("migration-rehearsal.py")))
print(platform.platform(), platform.machine(), flush=True)
with tempfile.TemporaryDirectory(prefix="mm-bench-", dir="/tmp") as directory:
    runner = rehearsal["Rehearsal"](Path(directory))
    try:
        runner.boot(statement_stats=True)
        runner.sql("postgres", f"""
            CREATE ROLE release_owner LOGIN PASSWORD '{runner.passwords["release_owner"]}';
            CREATE DATABASE perf OWNER release_owner;
        """, role="cluster_admin", label="create disposable benchmark database")
        runner.run(["node", "node_modules/prisma/build/index.js", "migrate", "deploy"],
                   cwd=backend, extra_env={"DATABASE_URL": runner.url("perf", "release_owner")},
                   label="apply benchmark schema")
        runner.sql("perf", "CREATE EXTENSION pg_stat_statements;", role="cluster_admin",
                   label="enable statement measurement in the disposable cluster")
        result = runner.run(["node", str(fixture)], cwd=backend, label="measure bounded synthetic workloads",
                            extra_env={"DATABASE_URL": runner.url("perf", "release_owner") + "&connection_limit=6",
                                       "MONEYMIND_BENCHMARK_SOCKET": str(runner.socket)})
        print(result.stdout, end="")
    finally:
        if (runner.cluster / "postmaster.pid").exists():
            runner.run(["pg_ctl", "-D", str(runner.cluster), "-m", "fast", "-w", "stop"],
                       label="stop disposable benchmark PostgreSQL")
