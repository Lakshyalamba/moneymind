"""Run the versioned MoneyMind evaluation on a new private PostgreSQL cluster."""
import argparse
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import tempfile

BACKEND = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--disposable", required=True, action="store_true")
    parser.add_argument("--mode", choices=("controlled", "fake", "live-smoke", "live-evaluation"), default="controlled")
    parser.add_argument("--split", choices=("all", "development", "holdout"), default="all")
    parser.add_argument("--report", type=Path, help="write a new sanitized JSON report")
    parser.add_argument("--approve-live-synthetic", action="store_true")
    args = parser.parse_args()
    live = args.mode.startswith("live-")
    if live:
        if args.split == "development":
            parser.error("Live evaluation uses only preselected synthetic holdout cases.")
        secret = os.environ.get("MONEYMIND_EVAL_APPROVED_GEMINI_KEY", "").strip()
        if (not args.approve_live_synthetic or os.environ.get("MONEYMIND_EVAL_LIVE_APPROVED") != "1"
                or not secret or os.environ.get("NODE_ENV") == "production"):
            parser.error("Live evaluation needs dual opt-in, its separate approved credential and a non-production host.")
    else:
        secret = None
    if args.report and args.report.exists():
        parser.error("Choose a new report path.")

    search_path = os.environ.get("PATH", "")
    if any(not Path(entry).is_absolute() for entry in search_path.split(os.pathsep)):
        parser.error("Use an absolute PATH with trusted Node and PostgreSQL binaries.")
    node = shutil.which("node", path=search_path)
    if not node:
        parser.error("Node was not found on PATH.")

    rehearsal = runpy.run_path(str(BACKEND / "scripts/migration-rehearsal.py"))
    with tempfile.TemporaryDirectory(prefix="mm-ai-eval-", dir="/tmp") as directory:
        runner = rehearsal["Rehearsal"](Path(directory))
        try:
            runner.boot()
            runner.sql("postgres", f"""
                CREATE ROLE release_owner LOGIN PASSWORD '{runner.passwords["release_owner"]}';
                CREATE ROLE app_runtime LOGIN PASSWORD '{runner.passwords["app_runtime"]}';
                CREATE DATABASE ai_evaluation OWNER release_owner;
                REVOKE CONNECT, TEMPORARY ON DATABASE ai_evaluation FROM PUBLIC;
                GRANT CONNECT ON DATABASE ai_evaluation TO app_runtime;
            """, role="cluster_admin", label="provision disposable AI evaluation")
            runner.prisma("ai_evaluation", ["migrate", "deploy", "--schema", "prisma/schema.prisma"])
            runner.grant_runtime("ai_evaluation")
            env = {**rehearsal["ENV"], "DATABASE_URL": runner.url("ai_evaluation", "app_runtime"),
                   "AI_EVAL_ROOT": directory}
            if live:
                env.update(MONEYMIND_EVAL_APPROVED_GEMINI_KEY=secret, MONEYMIND_EVAL_LIVE_APPROVED="1")
            result = subprocess.run(
                [node, "src/tests/fixtures/ai-evaluation/run.mjs", args.mode, args.split], cwd=BACKEND,
                env=env, capture_output=True, text=True, timeout=320 if live else 120,
            )
            if result.returncode:
                raise RuntimeError("The synthetic evaluation did not produce a report. Review the setup in a private environment.")
            report = json.loads(result.stdout)
            if args.report:
                with args.report.open("x") as output:
                    json.dump(report, output, indent=2)
                    output.write("\n")
            print(f"{args.mode} | {report['summary']['completed']} completed of {report['summary']['scheduled']} scheduled")
            for name, score in report["summary"]["metrics"].items():
                print(f"{name}: {score['n']}/{score['d']}")
            print("Failures:", json.dumps(report["summary"]["failureCases"]))
            print("Latency:", json.dumps(report["summary"]["latency"]))
            return 1 if report["summary"]["safetyViolations"] else 0
        finally:
            if (runner.cluster / "postmaster.pid").exists():
                runner.run(["pg_ctl", "-D", str(runner.cluster), "-m", "fast", "-w", "stop"],
                           label="stop disposable evaluation database")


if __name__ == "__main__":
    raise SystemExit(main())
