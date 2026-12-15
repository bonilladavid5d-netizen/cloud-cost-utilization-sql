#!/usr/bin/env python3
"""Check that the dashboard tests catch deliberate defects.

    python dashboard/tests/mutation_check.py

Each mutation is applied to a temporary copy of dashboard/ and
results/portfolio/; the test suite must FAIL on every one of them and
PASS on the unmodified copy. Nothing in the repository is modified.
"""

import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

# (name, file relative to the copy, text to replace, replacement)
MUTATIONS = [
    ("altered source data (one cent in a2)",
     "results/portfolio/a2_cost_by_department_region_environment.csv", None, None),
    ("duplication by join (spend rows counted twice)",
     "dashboard/site/assets/js/model.js",
     "return data.spend.filter(function (r) { return matches(r, f, APPLICABILITY.spend); });",
     "var x = data.spend.filter(function (r) { return matches(r, f, APPLICABILITY.spend); }); return x.concat(x.slice(0, 3));"),
    ("double counting (unbudgeted spend added to comparable actual)",
     "dashboard/site/assets/js/model.js",
     "var comparableActual = sum(comparableRows, 'actual_cents');",
     "var comparableActual = sum(rows, 'actual_cents');"),
    ("division by zero (percentage on a zero budget)",
     "dashboard/site/assets/js/model.js",
     "variance_pct: comparableBudget > 0 ? variance / comparableBudget * 100 : null,",
     "variance_pct: variance / comparableBudget * 100,"),
    ("missing value turned into zero (empty CSV cell -> 0)",
     "dashboard/scripts/prepare_data.py",
     '    if value == "":\n        return None\n    d = Decimal(value)',
     '    if value == "":\n        return 0\n    d = Decimal(value)'),
    ("filter inconsistency (month filter applied to 90-day indicators)",
     "dashboard/site/assets/js/model.js",
     "servers:  { departments: true, month: false, regions: true,  environment: true },",
     "servers:  { departments: true, month: true, regions: true,  environment: true },"),
    ("simulator rounding (floor instead of half up)",
     "dashboard/site/assets/js/model.js",
     "return Math.floor((cents * pct + 50) / 100);",
     "return Math.floor((cents * pct) / 100);"),
]


def make_copy(tmp):
    shutil.copytree(ROOT / "dashboard", tmp / "dashboard",
                    ignore=shutil.ignore_patterns("__pycache__"))
    (tmp / "results").mkdir()
    shutil.copytree(ROOT / "results" / "portfolio", tmp / "results" / "portfolio")


def run_suite(tmp):
    # Rebuild the data file first, as a developer would after a change.
    subprocess.run([sys.executable, str(tmp / "dashboard/scripts/prepare_data.py")], capture_output=True)
    proc = subprocess.run([sys.executable, str(tmp / "dashboard/tests/run_tests.py")], capture_output=True, text=True)
    lines = [ln for ln in (proc.stdout + proc.stderr).splitlines() if "FAIL" in ln or "Error" in ln]
    return proc.returncode, lines[:2]


def main():
    results = []
    with tempfile.TemporaryDirectory() as base:
        clean = Path(base) / "clean"
        make_copy(clean)
        rc, _ = run_suite(clean)
        baseline_ok = rc == 0
        print(f"baseline (no mutation): exit={rc} -> {'PASS' if baseline_ok else 'FAIL'}")
        ok = baseline_ok
        for i, (name, rel, old, new) in enumerate(MUTATIONS):
            tmp = Path(base) / f"m{i}"
            make_copy(tmp)
            path = tmp / rel
            text = path.read_text()
            if old is None:   # change one amount by one cent
                lines = text.splitlines(keepends=True)
                head, _, value = lines[1].rstrip("\n").rpartition(",")
                cents = round(float(value) * 100) + 1
                lines[1] = f"{head},{cents // 100}.{cents % 100:02d}\n"
                text_new = "".join(lines)
            else:
                if text.count(old) != 1:
                    print(f"mutation '{name}': target text not found exactly once")
                    sys.exit(2)
                text_new = text.replace(old, new)
            path.write_text(text_new)
            rc, why = run_suite(tmp)
            caught = rc != 0
            ok = ok and caught
            print(f"{'CAUGHT ' if caught else 'MISSED '} {name}: exit={rc}")
            for line in why:
                print(f"         {line.strip()[:150]}")
            results.append(caught)
    print(f"\n{sum(results)}/{len(results)} mutations caught; unmodified copy passes: {baseline_ok}")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
