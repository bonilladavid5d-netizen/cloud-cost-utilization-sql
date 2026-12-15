"""Data tests for the dashboard (standard library only).

Checks that the dashboard data file is an exact, typed copy of the
approved portfolio results and that the headline figures hold.
"""

import csv
import hashlib
import json
import sys
import unittest
from collections import defaultdict
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "dashboard" / "scripts"))
import prepare_data  # noqa: E402

DATA_FILE = ROOT / "dashboard" / "site" / "data" / "dashboard-data.json"
SOURCE = ROOT / "results" / "portfolio"

# SHA-256 of the approved results (commit 161f320). A change to any source
# file must be deliberate: update these values together with the data file.
APPROVED_SHA256 = {
    "a1_uptime_by_server_month.csv": "5eeb55a0d3b68dd4567e85948a1e0941fb1b2b0d034253e584b565c3c631f260",
    "a2_cost_by_department_region_environment.csv": "5a54283bf94b8bfbd64518664b2004a420e4a3adb4ea3c451b2becfab89f4e9c",
    "a3_budget_vs_actual.csv": "2c48e57775d9a01578f0b1cb57c0fd4526ada4617d7d7bf017192889012e90fc",
    "a4_low_utilization.csv": "23ab89431b449c3dc0dfb71ce8aa9fd52f393bed2b9532b7c1c7ada64ea35603",
    "a5_spend_trend_concentration.csv": "306f9254c047d1bc1d2e822159851b6888cf10c1f6d10e1aae74afd312ceb342",
    "a6_offhours_savings_by_server.csv": "f8e1965ace42d491140e3fa148670edbdd6b2b728b12d5329b39215570b41fe9",
    "a6_offhours_savings_summary.csv": "b3a76d56e7ab805a6c30f5e849d0141f1ee6f0e713270a1488b8e7335e20c72b",
}


def rows(name):
    with (SOURCE / name).open() as fh:
        return list(csv.DictReader(fh))


def usd(rows_, key, cond=lambda r: True):
    return sum((Decimal(r[key]) for r in rows_ if cond(r) and r[key] != ""), Decimal(0))


class SourceIntegrity(unittest.TestCase):
    def test_sources_match_approved_hashes(self):
        for name, expected in APPROVED_SHA256.items():
            actual = hashlib.sha256((SOURCE / name).read_bytes()).hexdigest()
            self.assertEqual(actual, expected, f"{name} differs from the approved results")

    def test_data_file_records_the_same_hashes(self):
        meta = json.loads(DATA_FILE.read_text())["meta"]
        self.assertEqual(meta["source_dir"], "results/portfolio")
        self.assertEqual({k: v["sha256"] for k, v in meta["sources"].items()}, APPROVED_SHA256)

    def test_data_file_is_up_to_date(self):
        self.assertEqual(DATA_FILE.read_text(), prepare_data.render(prepare_data.build()),
                         "run dashboard/scripts/prepare_data.py")

    def test_strict_json(self):
        json.loads(DATA_FILE.read_text(), parse_constant=lambda c: self.fail(f"non-standard constant {c}"))


class HeadlineFigures(unittest.TestCase):
    """Required checks; cents are compared exactly where the source grain allows."""

    def test_servers(self):
        self.assertEqual(len(rows("a4_low_utilization.csv")), 500)

    def test_total_spend(self):
        self.assertEqual(usd(rows("a3_budget_vs_actual.csv"), "actual_usd"), Decimal("111407.98"))
        self.assertEqual(usd(rows("a5_spend_trend_concentration.csv"), "cost_usd"), Decimal("111407.98"))
        a2 = usd(rows("a2_cost_by_department_region_environment.csv"), "compute_cost_usd")
        self.assertLessEqual(abs(a2 - Decimal("111407.98")), Decimal("0.05"), "a2 row rounding drift")
        self.assertEqual(round(a2), 111408)

    def test_environment_split(self):
        a2 = rows("a2_cost_by_department_region_environment.csv")
        total = usd(a2, "compute_cost_usd")
        prod = usd(a2, "compute_cost_usd", lambda r: r["environment"] == "production")
        self.assertEqual(round(prod / total * 100, 1), Decimal("61.1"))
        self.assertEqual(round((total - prod) / total * 100, 1), Decimal("38.9"))

    def test_low_utilization(self):
        a4 = rows("a4_low_utilization.csv")
        low = [r for r in a4 if r["utilization_class"] == "low_utilization"]
        self.assertEqual(len(low), 126)
        low_cost = usd(low, "compute_cost_usd")
        self.assertLessEqual(abs(low_cost - Decimal("23938.84")), Decimal("0.005") * len(low))
        self.assertEqual(round(low_cost), 23939)
        self.assertEqual(round(low_cost / usd(a4, "compute_cost_usd") * 100, 1), Decimal("21.5"))

    def test_offhours_scenario(self):
        summary = {r["department_name"]: r for r in rows("a6_offhours_savings_summary.csv")}
        self.assertEqual(Decimal(summary["ALL"]["potential_savings_usd"]), Decimal("14006.15"))
        per_server = usd(rows("a6_offhours_savings_by_server.csv"), "potential_savings_usd")
        self.assertLessEqual(abs(per_server - Decimal("14006.15")), Decimal("0.005") * 270)
        self.assertEqual(round(per_server), 14006)


class NoDuplication(unittest.TestCase):
    def setUp(self):
        self.data = json.loads(DATA_FILE.read_text())

    def test_one_json_row_per_csv_row(self):
        counts = {k: v["rows"] for k, v in self.data["meta"]["sources"].items()}
        self.assertEqual(len(self.data["spend"]), counts["a2_cost_by_department_region_environment.csv"])
        self.assertEqual(len(self.data["budget"]), counts["a3_budget_vs_actual.csv"])
        self.assertEqual(len(self.data["servers"]), counts["a4_low_utilization.csv"])
        self.assertEqual(len(self.data["uptime"]), counts["a1_uptime_by_server_month.csv"])
        self.assertEqual(len(self.data["offhours"]), counts["a6_offhours_savings_by_server.csv"])

    def test_keys_are_unique(self):
        d = self.data
        self.assertEqual(len({(r["month"], r["department"], r["region"], r["environment"]) for r in d["spend"]}), len(d["spend"]))
        self.assertEqual(len({(r["department"], r["month"]) for r in d["budget"]}), len(d["budget"]))
        self.assertEqual(len({r["server_id"] for r in d["servers"]}), 500)
        self.assertEqual(len({(r["server_id"], r["month"]) for r in d["uptime"]}), 1500)
        self.assertEqual(len({r["server_id"] for r in d["offhours"]}), len(d["offhours"]))

    def test_no_double_counting_across_sources(self):
        d = self.data
        a3 = {(r["department"], r["month"]): r["actual_cents"] for r in d["budget"]}
        a5 = {(r["department"], r["month"]): r["cost_cents"] for r in d["trend"]}
        self.assertEqual(a3, a5, "a3 actual and a5 cost must be the same department-month spend")
        a2 = defaultdict(int)
        for r in d["spend"]:
            a2[(r["department"], r["month"])] += r["cost_cents"]
        for key, value in a5.items():
            self.assertLessEqual(abs(a2.get(key, 0) - value), 5, f"{key}: a2 vs a5")

    def test_cents_match_source_text(self):
        source = rows("a2_cost_by_department_region_environment.csv")
        for src, out in zip(source, self.data["spend"]):
            self.assertEqual(Decimal(src["compute_cost_usd"]) * 100, out["cost_cents"])


class MissingIsNotZero(unittest.TestCase):
    def setUp(self):
        self.data = json.loads(DATA_FILE.read_text())

    def test_budget_status(self):
        for r in self.data["budget"]:
            if r["budget_status"] == "no_budget":
                self.assertIsNone(r["budget_cents"])
                self.assertIsNone(r["variance_cents"])
            elif r["budget_status"] == "zero_budget":
                self.assertEqual(r["budget_cents"], 0)
            if r["budget_status"] != "budgeted":
                self.assertIsNone(r["variance_pct"], "no percentage on zero or missing budget")

    def test_server_metrics(self):
        for s in self.data["servers"]:
            if s["utilization_class"] == "no_activity":
                self.assertEqual(s["running_seconds"], 0)
                for k in ("cpu_avg_pct", "cpu_p95_pct", "mem_avg_pct", "metric_coverage"):
                    self.assertIsNone(s[k], f"{k} must stay null for server {s['server_id']}")
            else:
                self.assertIsNotNone(s["metric_coverage"])

    def test_empty_cells_become_null(self):
        source = rows("a3_budget_vs_actual.csv")
        empty = sum(1 for r in source for v in r.values() if v == "")
        nulls = sum(1 for r in self.data["budget"] for v in r.values() if v is None)
        self.assertEqual(empty, nulls)


if __name__ == "__main__":
    unittest.main()
