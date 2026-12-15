#!/usr/bin/env python3
"""Build the dashboard data file from the approved portfolio results.

    python dashboard/scripts/prepare_data.py          # write site/data/dashboard-data.json
    python dashboard/scripts/prepare_data.py --check  # fail if the committed file is stale

Reads only results/portfolio/*.csv (never results/small/) and reshapes the
seven analysis exports into one JSON document for the static dashboard.
Nothing is aggregated or invented here: every row of the JSON is one row
of a source CSV, with types made explicit:
  * USD amounts become integer cents (exact; the CSVs carry two decimals);
  * empty CSV cells become null, never 0 (missing is not zero);
  * 't' / 'f' become booleans.
The script validates headers, keys, enumerations and cross-file
consistency, and records the SHA-256 of every source file so tests can
detect any later change to the approved results.
"""

import argparse
import csv
import hashlib
import json
import sys
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE_DIR = ROOT / "results" / "portfolio"
OUTPUT = ROOT / "dashboard" / "site" / "data" / "dashboard-data.json"

MONTHS = ["2025-01-01", "2025-02-01", "2025-03-01"]
ENVIRONMENTS = {"production", "development"}
BUDGET_STATUSES = {"budgeted", "zero_budget", "no_budget"}
CLASSES = {"low_utilization", "normal", "insufficient_data", "no_activity"}

SOURCES = {
    "a1": ("a1_uptime_by_server_month.csv",
           ["server_id", "hostname", "department_name", "environment", "month",
            "uptime_hours", "active_hours", "uptime_share_of_month"]),
    "a2": ("a2_cost_by_department_region_environment.csv",
           ["month", "department_name", "cost_center", "region", "environment",
            "active_servers", "billed_hours", "compute_cost_usd"]),
    "a3": ("a3_budget_vs_actual.csv",
           ["department_name", "cost_center", "month", "budget_usd", "actual_usd",
            "budget_status", "variance_usd", "variance_pct", "has_no_servers"]),
    "a4": ("a4_low_utilization.csv",
           ["server_id", "hostname", "department_name", "environment", "is_critical",
            "instance_type", "region", "active_hour_bins", "observed_hour_bins",
            "running_seconds", "observed_seconds", "uptime_hours", "observed_running_hours",
            "metric_coverage", "cpu_avg_pct", "cpu_p95_pct", "mem_avg_pct",
            "compute_cost_usd", "utilization_class"]),
    "a5": ("a5_spend_trend_concentration.csv",
           ["department_name", "month", "cost_usd", "prev_month_cost_usd", "mom_change_usd",
            "mom_change_pct", "rank_in_month", "share_of_month", "cumulative_share_of_month"]),
    "a6": ("a6_offhours_savings_by_server.csv",
           ["server_id", "hostname", "department_name", "instance_type", "region",
            "uptime_hours", "shutdown_window_hours", "eligible_cost_usd", "potential_savings_usd"]),
    "a6s": ("a6_offhours_savings_summary.csv",
            ["department_name", "eligible_servers", "eligible_servers_with_activity",
             "uptime_hours", "shutdown_window_hours", "eligible_cost_usd",
             "potential_savings_usd", "savings_share_of_eligible"]),
}


class DataError(Exception):
    pass


def check(condition, message):
    if not condition:
        raise DataError(message)


def cents(value, field):
    """'4025.84' -> 402584. Empty -> None. Rejects more than two decimals."""
    if value == "":
        return None
    amount = Decimal(value) * 100
    check(amount == amount.to_integral_value(), f"{field}: {value!r} has more than 2 decimals")
    return int(amount)


def number(value):
    """Decimal text -> JSON number. Empty -> None."""
    if value == "":
        return None
    d = Decimal(value)
    return int(d) if d == d.to_integral_value() and "." not in value else float(d)


def integer(value, field):
    check(value != "" and Decimal(value) == Decimal(value).to_integral_value(),
          f"{field}: expected an integer, got {value!r}")
    return int(Decimal(value))


def boolean(value, field):
    check(value in ("t", "f"), f"{field}: expected t/f, got {value!r}")
    return value == "t"


def read(key):
    name, header = SOURCES[key]
    path = SOURCE_DIR / name
    raw = path.read_bytes()
    rows = list(csv.DictReader(raw.decode("utf-8").splitlines()))
    check(rows, f"{name} is empty")
    check(list(rows[0].keys()) == header, f"{name}: unexpected header {list(rows[0].keys())}")
    return name, rows, {"rows": len(rows), "sha256": hashlib.sha256(raw).hexdigest()}


def unique(rows, key_fn, name):
    keys = [key_fn(r) for r in rows]
    check(len(keys) == len(set(keys)), f"{name}: duplicate keys")


def build():
    sources, raw = {}, {}
    for key in SOURCES:
        name, rows, info = read(key)
        sources[name] = info
        raw[key] = rows

    departments = [r["department_name"] for r in raw["a3"] if r["month"] == MONTHS[0]]
    dept_set = set(departments)

    # a2: month x department x region x environment (priced usage only)
    unique(raw["a2"], lambda r: (r["month"], r["department_name"], r["region"], r["environment"]), "a2")
    spend = []
    for r in raw["a2"]:
        check(r["month"] in MONTHS and r["environment"] in ENVIRONMENTS
              and r["department_name"] in dept_set, f"a2: unexpected row {r}")
        spend.append({
            "month": r["month"], "department": r["department_name"], "cost_center": r["cost_center"],
            "region": r["region"], "environment": r["environment"],
            "active_servers": integer(r["active_servers"], "a2.active_servers"),
            "billed_hours": number(r["billed_hours"]),
            "cost_cents": cents(r["compute_cost_usd"], "a2.compute_cost_usd"),
        })

    # a3: department x month, complete grid
    unique(raw["a3"], lambda r: (r["department_name"], r["month"]), "a3")
    check(len(raw["a3"]) == len(dept_set) * len(MONTHS), "a3 is not a complete department x month grid")
    budget = []
    for r in raw["a3"]:
        status = r["budget_status"]
        check(status in BUDGET_STATUSES, f"a3: unknown status {status}")
        row = {
            "department": r["department_name"], "cost_center": r["cost_center"], "month": r["month"],
            "budget_cents": cents(r["budget_usd"], "a3.budget_usd"),
            "actual_cents": cents(r["actual_usd"], "a3.actual_usd"),
            "budget_status": status,
            "variance_cents": cents(r["variance_usd"], "a3.variance_usd"),
            "variance_pct": number(r["variance_pct"]),
            "has_no_servers": boolean(r["has_no_servers"], "a3.has_no_servers"),
        }
        # Status rules from sql/analysis/03_budget_vs_actual.sql
        if status == "no_budget":
            check(row["budget_cents"] is None and row["variance_cents"] is None
                  and row["variance_pct"] is None, f"a3: inconsistent no_budget row {r}")
        elif status == "zero_budget":
            check(row["budget_cents"] == 0 and row["variance_pct"] is None, f"a3: inconsistent zero_budget row {r}")
        else:
            check(row["budget_cents"] > 0 and row["variance_pct"] is not None, f"a3: inconsistent budgeted row {r}")
        budget.append(row)

    # a5: department x month
    unique(raw["a5"], lambda r: (r["department_name"], r["month"]), "a5")
    trend = [{
        "department": r["department_name"], "month": r["month"],
        "cost_cents": cents(r["cost_usd"], "a5.cost_usd"),
        "prev_month_cost_cents": cents(r["prev_month_cost_usd"], "a5.prev_month_cost_usd"),
        "mom_change_cents": cents(r["mom_change_usd"], "a5.mom_change_usd"),
        "mom_change_pct": number(r["mom_change_pct"]),
        "rank_in_month": integer(r["rank_in_month"], "a5.rank_in_month"),
        "share_of_month": number(r["share_of_month"]),
        "cumulative_share_of_month": number(r["cumulative_share_of_month"]),
    } for r in raw["a5"]]

    # a4: one row per server, 90-day period
    unique(raw["a4"], lambda r: r["server_id"], "a4")
    servers = []
    for r in raw["a4"]:
        check(r["utilization_class"] in CLASSES and r["environment"] in ENVIRONMENTS
              and r["department_name"] in dept_set, f"a4: unexpected row {r}")
        servers.append({
            "server_id": integer(r["server_id"], "a4.server_id"), "hostname": r["hostname"],
            "department": r["department_name"], "environment": r["environment"],
            "is_critical": boolean(r["is_critical"], "a4.is_critical"),
            "instance_type": r["instance_type"], "region": r["region"],
            "active_hour_bins": integer(r["active_hour_bins"], "a4.active_hour_bins"),
            "observed_hour_bins": integer(r["observed_hour_bins"], "a4.observed_hour_bins"),
            "running_seconds": integer(r["running_seconds"], "a4.running_seconds"),
            "observed_seconds": integer(r["observed_seconds"], "a4.observed_seconds"),
            "uptime_hours": number(r["uptime_hours"]),
            "observed_running_hours": number(r["observed_running_hours"]),
            "metric_coverage": number(r["metric_coverage"]),
            "cpu_avg_pct": number(r["cpu_avg_pct"]),
            "cpu_p95_pct": number(r["cpu_p95_pct"]),
            "mem_avg_pct": number(r["mem_avg_pct"]),
            "cost_cents": cents(r["compute_cost_usd"], "a4.compute_cost_usd"),
            "utilization_class": r["utilization_class"],
        })
    server_ids = {s["server_id"] for s in servers}

    # a1: server x month
    unique(raw["a1"], lambda r: (r["server_id"], r["month"]), "a1")
    check(len(raw["a1"]) == len(server_ids) * len(MONTHS), "a1 is not a complete server x month grid")
    uptime = [{
        "server_id": integer(r["server_id"], "a1.server_id"), "month": r["month"],
        "uptime_hours": number(r["uptime_hours"]),
        "active_hours": integer(r["active_hours"], "a1.active_hours"),
        "uptime_share_of_month": number(r["uptime_share_of_month"]),
    } for r in raw["a1"]]
    check({u["server_id"] for u in uptime} == server_ids, "a1 and a4 server ids differ")

    # a6: eligible servers (development, not critical), 90-day period
    unique(raw["a6"], lambda r: r["server_id"], "a6")
    offhours = []
    for r in raw["a6"]:
        row = {
            "server_id": integer(r["server_id"], "a6.server_id"), "hostname": r["hostname"],
            "department": r["department_name"], "instance_type": r["instance_type"], "region": r["region"],
            "uptime_hours": number(r["uptime_hours"]),
            "shutdown_window_hours": number(r["shutdown_window_hours"]),
            "eligible_cost_cents": cents(r["eligible_cost_usd"], "a6.eligible_cost_usd"),
            "potential_savings_cents": cents(r["potential_savings_usd"], "a6.potential_savings_usd"),
        }
        check(row["server_id"] in server_ids, f"a6: server {row['server_id']} not in a4")
        check(0 <= row["potential_savings_cents"] <= row["eligible_cost_cents"],
              f"a6: savings outside [0, eligible cost] for server {row['server_id']}")
        offhours.append(row)

    unique(raw["a6s"], lambda r: r["department_name"], "a6 summary")
    offhours_summary = [{
        "department": r["department_name"],
        "eligible_servers": integer(r["eligible_servers"], "a6s.eligible_servers"),
        "eligible_servers_with_activity": integer(r["eligible_servers_with_activity"], "a6s.with_activity"),
        "uptime_hours": number(r["uptime_hours"]),
        "shutdown_window_hours": number(r["shutdown_window_hours"]),
        "eligible_cost_cents": cents(r["eligible_cost_usd"], "a6s.eligible_cost_usd"),
        "potential_savings_cents": cents(r["potential_savings_usd"], "a6s.potential_savings_usd"),
        "savings_share_of_eligible": number(r["savings_share_of_eligible"]),
    } for r in raw["a6s"]]

    return {
        "meta": {
            "title": "Cloud Cost & Infrastructure Intelligence",
            "simulated": True,
            "notice": "All servers, departments, prices, budgets and measurements are simulated.",
            "source_dir": "results/portfolio",
            "sources": sources,
            "period": {"start": "2025-01-01", "end_exclusive": "2025-04-01", "days": 90, "timezone": "UTC"},
            "months": MONTHS,
            "money": "USD amounts are integer cents; each source row was rounded to the cent",
            "missing_values": "null means not available / not defined; it is never used for zero",
            "repository": "https://github.com/bonilladavid5d-netizen/cloud-cost-utilization-sql",
        },
        "departments": [{
            "department": r["department_name"], "cost_center": r["cost_center"],
            "has_no_servers": boolean(r["has_no_servers"], "a3.has_no_servers"),
        } for r in raw["a3"] if r["month"] == MONTHS[0]],
        "spend": spend,
        "budget": budget,
        "trend": trend,
        "servers": servers,
        "uptime": uptime,
        "offhours": offhours,
        "offhours_summary": offhours_summary,
    }


def render(document):
    return json.dumps(document, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n"


def main():
    parser = argparse.ArgumentParser(description="Prepare the dashboard data file.")
    parser.add_argument("--check", action="store_true",
                        help="verify that the committed data file matches the source CSVs")
    args = parser.parse_args()
    try:
        text = render(build())
    except DataError as exc:
        sys.exit(f"Data validation failed: {exc}")
    if args.check:
        current = OUTPUT.read_text() if OUTPUT.exists() else ""
        if current != text:
            sys.exit("dashboard-data.json is out of date: run dashboard/scripts/prepare_data.py")
        print("dashboard-data.json is up to date with results/portfolio/")
        return
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(text)
    print(f"Wrote {OUTPUT.relative_to(ROOT)} ({len(text.encode()):,} bytes)")


if __name__ == "__main__":
    main()
