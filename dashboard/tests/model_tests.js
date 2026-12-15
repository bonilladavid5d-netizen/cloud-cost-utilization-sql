/*
 * Automated tests for dashboard/site/assets/js/model.js.
 * Run through dashboard/tests/run_tests.py, which prepends
 *   var DATA = <dashboard-data.json>;
 * and model.js, then executes the bundle with Node (CI) or jsc (macOS).
 * Any failed assertion throws; the last line must be JS_TESTS_OK.
 */
/* global DATA, DashboardModel */
(function () {
  'use strict';
  var out = (typeof console !== 'undefined' && console.log) ? function (s) { console.log(s); } : print;
  var M = DashboardModel;
  var model = M.createModel(DATA);
  var passed = 0;
  var current = '';

  function fail(msg) { throw new Error('FAIL [' + current + '] ' + msg); }
  function show(v) { return typeof v === 'number' ? String(v) : JSON.stringify(v); }  // keeps Infinity / NaN visible
  function eq(actual, expected, label) {
    if (actual !== expected) fail(label + ': expected ' + show(expected) + ', got ' + show(actual));
    passed++;
  }
  function ok(cond, label) { if (!cond) fail(label); passed++; }
  function test(name, fn) { current = name; fn(); out('PASS  ' + name); }
  function F(over) { return Object.assign(M.emptyFilters(), over || {}); }
  function round1(x) { return Math.round(x * 1000) / 10; }  // fraction -> % with 1 decimal
  function dollars(cents) { return Math.round(cents / 100); }

  var sumCsv = function (rows, k) { return rows.reduce(function (a, r) { return a + r[k]; }, 0); };
  var A2_TOTAL = sumCsv(DATA.spend, 'cost_cents');
  var A3_TOTAL = sumCsv(DATA.budget, 'actual_cents');

  test('required headline figures', function () {
    var s = model.spendSummary(F());
    eq(model.serversSummary(F()).servers, 500, 'servers analyzed');
    eq(A3_TOTAL, 11140798, 'department x month spend (a3) in cents');
    eq(s.total_cents, A2_TOTAL, 'overview spend equals the sum of a2 rows');
    ok(Math.abs(s.total_cents - 11140798) <= 5, 'a2 row rounding drift within 5 cents');
    eq(dollars(s.total_cents), 111408, 'headline spend in whole dollars');
    var prod = s.by_environment.filter(function (e) { return e.environment === 'production'; })[0];
    var dev = s.by_environment.filter(function (e) { return e.environment === 'development'; })[0];
    eq(round1(prod.share), 61.1, 'production share');
    eq(round1(dev.share), 38.9, 'development share');
    var u = model.serversSummary(F());
    eq(u.by_class.low_utilization.servers, 126, 'low-utilization servers');
    eq(dollars(u.by_class.low_utilization.cost_cents), 23939, 'low-utilization spend (whole dollars)');
    ok(Math.abs(u.by_class.low_utilization.cost_cents - 2393884) <= 126 / 2, 'low-utilization spend within row rounding of 23,938.84');
    eq(round1(u.low_share), 21.5, 'low-utilization share of spend');
    eq(u.by_class.normal.servers, 312, 'normal servers');
    eq(u.by_class.insufficient_data.servers, 54, 'insufficient data');
    eq(u.by_class.no_activity.servers, 8, 'no activity');
  });

  test('no duplication: every breakdown sums to the total', function () {
    var s = model.spendSummary(F());
    eq(sumCsv(s.by_department, 'cost_cents'), s.total_cents, 'departments');
    eq(sumCsv(s.by_environment, 'cost_cents'), s.total_cents, 'environments');
    eq(sumCsv(s.by_month, 'total_cents'), s.total_cents, 'months');
    s.by_month.forEach(function (m) { eq(m.production_cents + m.development_cents, m.total_cents, 'month split ' + m.month); });
    var last = s.concentration[s.concentration.length - 1];
    eq(last.cumulative_share, 1, 'cumulative share ends at 100 %');
    var u = model.serversSummary(F());
    eq(Object.keys(u.by_class).reduce(function (a, k) { return a + u.by_class[k].servers; }, 0), 500, 'classes partition servers');
    eq(Object.keys(u.by_class).reduce(function (a, k) { return a + u.by_class[k].cost_cents; }, 0), u.total_cents, 'classes partition cost');
  });

  test('filter consistency: partitions add up to the unfiltered total', function () {
    var total = model.spendSummary(F()).total_cents;
    var parts = {
      month: model.months,
      departments: model.departments.map(function (d) { return [d]; }),
      regions: model.regions.map(function (r) { return [r]; }),
      environment: ['production', 'development']
    };
    Object.keys(parts).forEach(function (dim) {
      var s = 0;
      parts[dim].forEach(function (v) { var o = {}; o[dim] = v; s += model.spendSummary(F(o)).total_cents; });
      eq(s, total, 'spend partitioned by ' + dim);
    });
    var bt = model.budgetSummary(F()).total_actual_cents;
    var bs = 0;
    model.months.forEach(function (m) { bs += model.budgetSummary(F({ month: m })).total_actual_cents; });
    eq(bs, bt, 'budget actual partitioned by month');
    var st = model.serversSummary(F()).servers;
    var ss = 0;
    model.regions.forEach(function (r) { ss += model.serversSummary(F({ regions: [r] })).servers; });
    eq(ss, st, 'servers partitioned by region');
    var two = model.spendSummary(F({ departments: [model.departments[0], model.departments[1]] })).total_cents;
    eq(two, model.spendSummary(F({ departments: [model.departments[0]] })).total_cents +
            model.spendSummary(F({ departments: [model.departments[1]] })).total_cents, 'multi-select is additive');
  });

  test('a2 department x month matches a5 within row rounding', function () {
    DATA.trend.forEach(function (t) {
      var c = model.spendSummary(F({ departments: [t.department], month: t.month })).total_cents;
      ok(Math.abs(c - t.cost_cents) <= 5, t.department + ' ' + t.month + ' a2 ' + c + ' vs a5 ' + t.cost_cents);
    });
  });

  test('month filter never changes 90-day indicators', function () {
    var base = F({ departments: ['Payments'], regions: ['na-east'] });
    var withMonth = F({ departments: ['Payments'], regions: ['na-east'], month: '2025-02-01' });
    eq(JSON.stringify(model.serversSummary(withMonth).by_class), JSON.stringify(model.serversSummary(base).by_class), 'servers');
    var a = model.simulator(base, [], 60), b = model.simulator(withMonth, [], 60);
    eq(b.hypothetical_savings_cents, a.hypothetical_savings_cents, 'simulator savings');
    eq(b.scope_spend_cents, a.scope_spend_cents, 'simulator scope spend (always 90 days)');
    ok(model.serversSummary(withMonth).ignored.indexOf('month') >= 0, 'month reported as not applied');
    ok(model.budgetSummary(F({ regions: ['na-east'] })).ignored.indexOf('regions') >= 0, 'region reported as not applied to budgets');
    eq(model.budgetSummary(F({ regions: ['na-east'] })).total_actual_cents, A3_TOTAL, 'budget not silently filtered by region');
  });

  test('budget: no percentage on zero or missing budgets', function () {
    var b = model.budgetSummary(F());
    DATA.budget.forEach(function (r) {
      if (r.budget_status === 'no_budget') { eq(r.budget_cents, null, 'no_budget keeps null budget'); eq(r.variance_pct, null, 'no_budget pct'); }
      if (r.budget_status === 'zero_budget') { eq(r.budget_cents, 0, 'zero budget is 0'); eq(r.variance_pct, null, 'zero_budget pct'); }
    });
    eq(b.comparable.months, 22, 'comparable department-months');
    var budgeted = DATA.budget.filter(function (r) { return r.budget_status === 'budgeted'; });
    eq(b.comparable.actual_cents, sumCsv(budgeted, 'actual_cents'), 'comparable actual counts budgeted months only');
    eq(b.comparable.budget_cents, sumCsv(budgeted, 'budget_cents'), 'comparable budget');
    eq(b.comparable.actual_cents + b.unbudgeted.actual_cents, b.total_actual_cents, 'comparable + unbudgeted = total, each counted once');
    eq(b.total_actual_cents, A3_TOTAL, 'total actual');
    ok(isFinite(b.comparable.variance_pct) && isFinite(b.comparable.execution_pct), 'comparable percentages are finite');
    var zeroOnly = model.budgetSummary(F({ departments: ['Internal Tools'], month: '2025-03-01' }));
    eq(zeroOnly.comparable.months, 0, 'zero-budget month is not comparable');
    eq(zeroOnly.comparable.variance_pct, null, 'no % for zero budget');
    eq(zeroOnly.comparable.execution_pct, null, 'no execution % for zero budget');
    eq(zeroOnly.unbudgeted.actual_cents, 416388, 'spend with zero budget reported separately');
    var noneOnly = model.budgetSummary(F({ departments: ['Marketing Technology'], month: '2025-02-01' }));
    eq(noneOnly.comparable.variance_pct, null, 'no % for missing budget');
    eq(noneOnly.unbudgeted.actual_cents, 429200, 'spend without budget reported separately');
    var kinds = b.exceptions.map(function (e) { return e.exception; });
    ok(kinds.indexOf('spend_with_zero_budget') >= 0 && kinds.indexOf('spend_without_budget') >= 0 &&
       kinds.indexOf('budget_without_servers') >= 0, 'all exception kinds identified');
    var lab = b.by_department.filter(function (d) { return d.department === 'Research Lab'; })[0];
    ok(lab.has_no_servers && lab.actual_cents === 0 && lab.budget_cents === 360000, 'Research Lab: budget, no servers, zero spend');
    var over = b.by_department.filter(function (d) { return d.variance_cents > 0; }).map(function (d) { return d.department; }).sort();
    eq(JSON.stringify(over), JSON.stringify(['Customer Applications', 'Platform Engineering', 'Security Operations']), 'departments over budget (comparable months)');
  });

  test('division by zero and empty selections', function () {
    var lab = model.spendSummary(F({ departments: ['Research Lab'] }));
    eq(lab.total_cents, 0, 'department without servers has zero spend');
    lab.by_department.forEach(function (d) { eq(d.share, null, 'share undefined on zero total'); });
    lab.concentration.forEach(function (d) { eq(d.cumulative_share, null, 'cumulative share undefined on zero total'); });
    var none = model.serversSummary(F({ departments: ['Research Lab'] }));
    eq(none.servers, 0, 'no servers');
    eq(none.low_share, null, 'low share undefined with no spend');
    var prodSim = model.simulator(F({ environment: 'production' }), [], 100);
    eq(prodSim.selected_servers, 0, 'scenario has no production servers');
    eq(prodSim.hypothetical_savings_cents, 0, 'no savings outside the scenario');
    eq(prodSim.savings_share_of_scope !== null ? prodSim.savings_share_of_scope : 0, 0, 'share is 0, not NaN');
    var empty = model.simulator(F({ departments: ['Research Lab'] }), [], 50);
    eq(empty.savings_share_of_scope, null, 'share undefined when scope spend is 0');
  });

  test('missing values are not zeros', function () {
    var idle = DATA.servers.filter(function (s) { return s.utilization_class === 'no_activity'; });
    eq(idle.length, 8, 'idle servers');
    idle.forEach(function (s) {
      eq(s.cpu_avg_pct, null, 'cpu of idle server');
      eq(s.metric_coverage, null, 'coverage of idle server');
    });
    var u = model.serversSummary(F());
    eq(u.with_metrics + u.without_metrics, 500, 'servers with and without metrics');
    eq(u.cpu_histogram.reduce(function (a, b) { return a + b.count; }, 0), u.with_metrics, 'histogram excludes missing values');
    eq(u.coverage_histogram.reduce(function (a, b) { return a + b.count; }, 0), 492, 'coverage histogram excludes servers that never ran');
    var d = model.serverDetail(91);
    eq(d.server.cpu_avg_pct, null, 'detail keeps null');
    eq(d.monthly_uptime.length, 3, 'three monthly uptime rows');
  });

  test('server detail joins are one-to-one', function () {
    var d = model.serverDetail(135);
    eq(d.server.server_id, 135, 'server');
    eq(d.monthly_uptime.length, 3, 'a1 rows');
    ok(d.offhours === null || d.offhours.server_id === 135, 'a6 row');
    eq(d.server.observed_hour_bins, 182, 'reference server 135 bins');
    eq(d.server.utilization_class, 'insufficient_data', 'reference server 135 class');
    eq(model.serverDetail(999999), null, 'unknown server');
    DATA.offhours.forEach(function (o) {
      var s = model.serverDetail(o.server_id).server;
      ok(s.environment === 'development' && s.is_critical === false, 'eligible server ' + o.server_id + ' is development and not critical');
    });
  });

  test('simulator at 0, 50 and 100 %', function () {
    var potential = sumCsv(DATA.offhours, 'potential_savings_cents');
    var eligible = sumCsv(DATA.offhours, 'eligible_cost_cents');
    var s0 = model.simulator(F(), [], 0);
    var s50 = model.simulator(F(), [], 50);
    var s100 = model.simulator(F(), [], 100);
    eq(s100.selected_servers, 270, 'all eligible servers selected');
    eq(s0.hypothetical_savings_cents, 0, '0 %: no savings');
    eq(s0.resulting_scope_spend_cents, s0.scope_spend_cents, '0 %: spend unchanged');
    eq(s100.hypothetical_savings_cents, potential, '100 %: full scenario potential');
    eq(dollars(s100.hypothetical_savings_cents), 14006, '100 %: 14,006 USD');
    eq(s50.hypothetical_savings_cents, M.scaleCents(potential, 50), '50 %: half, rounded half up once');
    eq(s50.hypothetical_savings_cents, Math.floor((potential + 1) / 2), '50 % value');
    eq(s100.resulting_eligible_cost_cents, eligible - potential, 'resulting eligible cost');
    eq(s100.resulting_scope_spend_cents, A2_TOTAL - potential, 'resulting total spend');
    ok(s100.hypothetical_savings_cents <= s100.eligible_cost_cents, 'savings never exceed eligible cost');
    eq(model.simulator(F(), [], 150).pct, 100, 'pct clamped to 100');
    eq(model.simulator(F(), [], -5).pct, 0, 'pct clamped to 0');
    var ids = s100.selected.slice(0, 10).map(function (o) { return o.server_id; });
    var partial = model.simulator(F(), ids, 100);
    eq(partial.selected_servers, 260, 'unticked servers excluded');
    eq(partial.potential_savings_cents, potential - s100.selected.slice(0, 10).reduce(function (a, o) { return a + o.potential_savings_cents; }, 0), 'excluded savings removed');
    var deptSum = 0;
    model.departments.forEach(function (d) { deptSum += model.simulator(F({ departments: [d] }), [], 100).potential_savings_cents; });
    eq(deptSum, potential, 'department partitions add up');
    eq(sumCsv(s100.by_department, 'potential_savings_cents'), potential, 'by-department chart adds up');
  });

  test('scenario savings are not added to low-utilization spend', function () {
    var s = model.simulator(F(), [], 100);
    var u = model.serversSummary(F());
    ok(s.overlap_low_utilization.servers > 0, 'overlap exists and is reported');
    ok(s.hypothetical_savings_cents < u.total_cents, 'savings below total spend');
    eq(s.overlap_low_utilization.servers, 88, 'eligible servers that are also low utilization');
  });

  test('CSV export escaping and cents', function () {
    var csv = M.toCsv([{ key: 'name', label: 'Name' }, { key: 'v', label: 'Value USD', cents: true }],
                      [{ name: 'Data & "Analytics", Inc', v: 402584 }, { name: 'x', v: null }, { name: 'y', v: -5 }]);
    eq(csv, 'Name,Value USD\r\n"Data & ""Analytics"", Inc",4025.84\r\nx,\r\ny,-0.05\r\n', 'csv text');
  });

  test('data file is strict JSON without non-finite numbers', function () {
    var bad = 0;
    (function walk(v) {
      if (typeof v === 'number' && !isFinite(v)) bad++;
      else if (v && typeof v === 'object') Object.keys(v).forEach(function (k) { walk(v[k]); });
    })(DATA);
    eq(bad, 0, 'non-finite numbers');
  });

  out('JS tests: ' + passed + ' assertions passed');
  out('JS_TESTS_OK');
})();
