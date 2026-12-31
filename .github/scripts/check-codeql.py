"""Check CodeQL SARIF locally so pull requests need no security-events write grant."""

import json
import sys
from pathlib import Path


reports = sorted(Path(sys.argv[1]).glob("*.sarif"))
if not reports:
    sys.exit("CodeQL did not produce a SARIF report.")

errors = 0
results = 0
for report in reports:
    for run in json.loads(report.read_text(encoding="utf-8"))["runs"]:
        rules = {rule["id"]: rule for rule in run["tool"]["driver"].get("rules", [])}
        for result in run.get("results", []):
            results += 1
            rule_id = result.get("ruleId")
            default_level = rules.get(rule_id, {}).get("defaultConfiguration", {}).get("level")
            if result.get("level", default_level) == "error":
                errors += 1
                for location in result.get("locations", [{}]):
                    physical = location.get("physicalLocation", {})
                    uri = physical.get("artifactLocation", {}).get("uri", "unknown path")
                    line = physical.get("region", {}).get("startLine", 0)
                    print(f"{rule_id} at {uri}:{line}")

print(f"CodeQL reported {results} results, including {errors} errors.")
sys.exit(1 if errors else 0)
