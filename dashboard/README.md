# Cloud Cost & Infrastructure Intelligence — dashboard

A static, interactive dashboard over the approved results of this case study. **All data is simulated.**

**Live:** https://bonilladavid5d-netizen.github.io/cloud-cost-utilization-sql/

## Architecture

```
PostgreSQL (sql/)  ──►  results/portfolio/*.csv   (approved exports, unchanged)
                               │
                               ▼
        dashboard/scripts/prepare_data.py          validate + reshape (Python, stdlib)
                               │
                               ▼
        dashboard/site/data/dashboard-data.json    one JSON row per CSV row
                               │
                               ▼
  dashboard/site/  index.html · assets/js/model.js (pure logic) · assets/js/app.js (UI)
                   Apache ECharts 5.5.1 (jsDelivr CDN), Inter (Google Fonts)
                               │
                               ▼
        GitHub Actions ──► tests ──► GitHub Pages (only dashboard/site/ is published)
```

There is no backend and no database connection: the page loads one JSON file and computes every filter in the browser.

## Data

Only `results/portfolio/` is read (never `results/small/`). The seven sources and their grain:

| Source | Grain | Used for |
|---|---|---|
| `a2_cost_by_department_region_environment.csv` | month × department × region × environment | spend, monthly trend, rankings, concentration, environment split |
| `a3_budget_vs_actual.csv` | department × month | budget, variance, exceptions |
| `a5_spend_trend_concentration.csv` | department × month | cross-check of department-month spend (tests) |
| `a4_low_utilization.csv` | server (90 days) | utilization, low-utilization spend, server table |
| `a1_uptime_by_server_month.csv` | server × month | running time by month in the server detail |
| `a6_offhours_savings_by_server.csv` | eligible server (90 days) | simulator |
| `a6_offhours_savings_summary.csv` | department + total | reference totals (tests) |

`prepare_data.py` converts USD to integer cents, keeps empty cells as `null` (missing is never zero) and records the SHA-256 of each source. It also validates headers, unique keys, status rules and cross-file consistency. Nothing is aggregated or added there.

**Joins.** Server tables join `a4`, `a1` and `a6` on `server_id` (one-to-one, plus three monthly rows from `a1`, which are shown separately and never multiplied). Spend and budget are never joined row by row: each view reads the source that has its grain.

**Rounding.** Each CSV row is rounded to the cent, so sums of many rows drift by a few cents depending on the source:

| Total | Department × month (a3) | a2 rows | Server rows (a4 / a6) |
|---|---:|---:|---:|
| Spend | 111,407.98 | 111,407.95 | 111,408.06 |
| Low-utilization spend | — | — | 23,938.87 (database: 23,938.84) |
| Off-hours potential savings | 14,006.15 (summary row) | — | 14,006.19 |

The dashboard does not adjust any value to hide this:
- headline KPIs are shown to the nearest dollar, where all sources agree ($111,408 · $23,939 · $14,006);
- tables show each row's exact cents;
- totals inside one view always come from one source, so they are internally consistent.

## Filters and periods

| View | Department | Month | Region | Environment |
|---|:-:|:-:|:-:|:-:|
| Spend (overview charts) | ✓ | ✓ | ✓ | ✓ |
| Budget (a3) | ✓ | ✓ | — | — |
| Utilization (a4, 90 days) | ✓ | — | ✓ | ✓ |
| Simulator (a6, 90 days) | ✓ | — | ✓ | ✓ (development only) |

- A filter that does not exist at a source's grain is disabled in that view and listed as "not applied" next to the filters.
- Ninety-day indicators are never prorated by month.
- In the overview, each KPI card states its own period.

## Indicators

- **Budget execution / variance** compare only department-months with a budget above zero. Spend in months with a zero budget or no budget row is reported separately as "spend without a usable budget"; no percentage is computed on a zero or missing budget.
- **Low utilization** uses the case study's classification: low utilization observed during the 90-day period, measured on observed running time in seconds (see [`docs/methodology.md`](../docs/methodology.md)).
- **Simulator.** Starts from the existing off-hours scenario (`sql/analysis/06_offhours_savings_scenario.sql`: development, non-critical servers; on Monday–Friday 07:00–20:00 UTC).
  - Implementing *p* % is assumed to save *p* % of each selection's potential savings, rounded once to the cent. This linear rule is an assumption of the simulator.
  - Results are potential savings, not realized savings.
  - Low-utilization spend is a separate, overlapping opportunity and is never added to them.

## Tests

```bash
python3 dashboard/tests/run_tests.py
```

- **Python** (`test_data.py`, 16 tests):
  - the source files match the approved SHA-256;
  - the data file is up to date and strict JSON;
  - the headline figures hold (500 servers; 111,407.98 at department × month grain; 61.1 % / 38.9 %; 126 low-utilization servers; 21.5 %);
  - keys are unique, there is one JSON row per CSV row, and a3/a5/a2 agree;
  - missing values stay `null`.
- **JavaScript** (`model_tests.js`, run with Node in CI and JavaScriptCore on macOS):
  - breakdowns and filter partitions add up to the totals;
  - the month filter never changes 90-day indicators;
  - no percentage on zero or missing budgets, and no NaN on empty selections;
  - one-to-one server joins;
  - the simulator at 0 %, 50 % and 100 % (with clamping, exclusions and department partitions);
  - CSV escaping.

## Update the dashboard

1. Regenerate the approved results with the pipeline (`python3 scripts/run_pipeline.py --size portfolio`) and review them.
2. Rebuild the data file: `python3 dashboard/scripts/prepare_data.py`.
3. If the results changed on purpose, update `APPROVED_SHA256` in `dashboard/tests/test_data.py` and any headline figure the tests check.
4. Run `python3 dashboard/tests/run_tests.py`.
5. Open a pull request. The workflow runs the same checks; after merging to `main` it publishes `dashboard/site/` to GitHub Pages.

To preview locally, serve the folder over HTTP (the page loads its data with `fetch`, which browsers block on `file://`):

```bash
python3 -m http.server --directory dashboard/site 8000
```
