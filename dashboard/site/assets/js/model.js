/*
 * Cloud Cost & Infrastructure Intelligence — data model.
 *
 * Pure functions over dashboard-data.json (no DOM), shared by the page
 * and by the automated tests. Rules:
 *   - Money is handled in integer cents; nothing is rounded until display.
 *   - null means "not available / not defined" and is never treated as 0.
 *   - A filter is applied to a dataset only when that dataset has the
 *     dimension (see APPLICABILITY). Ninety-day indicators ignore the
 *     month filter instead of being prorated.
 *   - Percentages are computed only when the denominator is above zero;
 *     otherwise they are null.
 */
(function (root) {
  'use strict';

  var ALL = 'all';

  // Granularity of each source: which global filters can apply to it.
  var APPLICABILITY = {
    spend:    { departments: true, month: true,  regions: true,  environment: true },  // a2
    budget:   { departments: true, month: true,  regions: false, environment: false }, // a3
    servers:  { departments: true, month: false, regions: true,  environment: true },  // a4 (90 days)
    offhours: { departments: true, month: false, regions: true,  environment: true }   // a6 (90 days, development only)
  };

  function emptyFilters() {
    return { departments: [], month: ALL, regions: [], environment: ALL };
  }

  function activeFilters(f) {
    return {
      departments: f.departments.length > 0,
      month: f.month !== ALL,
      regions: f.regions.length > 0,
      environment: f.environment !== ALL
    };
  }

  // Filters that are set but cannot apply to a dataset.
  function ignoredFilters(f, dataset) {
    var active = activeFilters(f);
    var rules = APPLICABILITY[dataset];
    return Object.keys(active).filter(function (k) { return active[k] && !rules[k]; });
  }

  function matches(row, f, rules) {
    if (rules.departments && f.departments.length && f.departments.indexOf(row.department) < 0) return false;
    if (rules.month && f.month !== ALL && row.month !== f.month) return false;
    if (rules.regions && f.regions.length && f.regions.indexOf(row.region) < 0) return false;
    if (rules.environment && f.environment !== ALL && row.environment !== f.environment) return false;
    return true;
  }

  function sum(rows, key) {
    var total = 0;
    for (var i = 0; i < rows.length; i++) total += rows[i][key];
    return total;
  }

  // Share as a fraction; null when the denominator is not positive.
  function ratio(part, whole) {
    return whole > 0 ? part / whole : null;
  }

  // Round half up for non-negative integers: cents * pct / 100.
  function scaleCents(cents, pct) {
    return Math.floor((cents * pct + 50) / 100);
  }

  function byName(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

  function createModel(data) {
    var months = data.meta.months.slice();
    var departments = data.departments.map(function (d) { return d.department; }).sort(byName);
    var regions = Array.from(new Set(data.servers.map(function (s) { return s.region; }))).sort(byName);
    var serverById = {};
    data.servers.forEach(function (s) { serverById[s.server_id] = s; });
    // a6 has no environment column: every eligible server is development
    // (checked by the tests through a4).
    var offhours = data.offhours.map(function (o) {
      var s = serverById[o.server_id];
      return Object.assign({}, o, { environment: s.environment, utilization_class: s.utilization_class });
    });
    var noServerDepartments = data.departments.filter(function (d) { return d.has_no_servers; })
      .map(function (d) { return d.department; });

    function scopeDepartments(f) {
      return f.departments.length ? departments.filter(function (d) { return f.departments.indexOf(d) >= 0; })
                                  : departments.slice();
    }

    function spendRows(f) {
      return data.spend.filter(function (r) { return matches(r, f, APPLICABILITY.spend); });
    }

    // ----- Spend (a2): month x department x region x environment -------
    function spendSummary(f) {
      var rows = spendRows(f);
      var total = sum(rows, 'cost_cents');

      // Monthly evolution keeps every month (the month filter only
      // highlights one) so the trend stays readable.
      var noMonth = Object.assign({}, f, { month: ALL });
      var trendRows = spendRows(noMonth);
      var byMonth = months.map(function (m) {
        var mr = trendRows.filter(function (r) { return r.month === m; });
        return {
          month: m,
          production_cents: sum(mr.filter(function (r) { return r.environment === 'production'; }), 'cost_cents'),
          development_cents: sum(mr.filter(function (r) { return r.environment === 'development'; }), 'cost_cents'),
          total_cents: sum(mr, 'cost_cents')
        };
      });

      var byDepartment = scopeDepartments(f).map(function (d) {
        var c = sum(rows.filter(function (r) { return r.department === d; }), 'cost_cents');
        return { department: d, cost_cents: c, share: ratio(c, total), has_no_servers: noServerDepartments.indexOf(d) >= 0 };
      }).sort(function (a, b) { return b.cost_cents - a.cost_cents || byName(a.department, b.department); });

      var running = 0;
      var concentration = byDepartment.map(function (d) {
        running += d.cost_cents;
        return { department: d.department, cost_cents: d.cost_cents, share: d.share, cumulative_share: ratio(running, total) };
      });

      var envs = f.environment === ALL ? ['production', 'development'] : [f.environment];
      var byEnvironment = envs.map(function (e) {
        var c = sum(rows.filter(function (r) { return r.environment === e; }), 'cost_cents');
        return { environment: e, cost_cents: c, share: ratio(c, total) };
      });

      return { rows: rows, total_cents: total, by_month: byMonth, by_department: byDepartment,
               concentration: concentration, by_environment: byEnvironment,
               ignored: ignoredFilters(f, 'spend') };
    }

    // ----- Budget (a3): department x month ---------------------------------
    function budgetSummary(f) {
      var rows = data.budget.filter(function (r) { return matches(r, f, APPLICABILITY.budget); });
      var comparableRows = rows.filter(function (r) { return r.budget_status === 'budgeted'; });
      var comparableBudget = sum(comparableRows, 'budget_cents');
      var comparableActual = sum(comparableRows, 'actual_cents');
      var variance = comparableActual - comparableBudget;
      var unbudgeted = rows.filter(function (r) { return r.budget_status !== 'budgeted' && r.actual_cents > 0; });
      var budgetNoServers = rows.filter(function (r) { return r.has_no_servers && r.budget_cents > 0; });

      var byDepartment = scopeDepartments(f).map(function (d) {
        var dr = rows.filter(function (r) { return r.department === d; });
        var comp = dr.filter(function (r) { return r.budget_status === 'budgeted'; });
        var b = sum(comp, 'budget_cents');
        var a = sum(comp, 'actual_cents');
        return {
          department: d,
          budget_cents: b,
          actual_cents: a,
          variance_cents: comp.length ? a - b : null,
          variance_pct: comp.length && b > 0 ? (a - b) / b * 100 : null,
          unbudgeted_actual_cents: sum(dr.filter(function (r) { return r.budget_status !== 'budgeted'; }), 'actual_cents'),
          total_actual_cents: sum(dr, 'actual_cents'),
          statuses: dr.map(function (r) { return r.budget_status; }),
          has_no_servers: noServerDepartments.indexOf(d) >= 0
        };
      }).sort(function (x, y) {
        return (y.variance_cents === null ? -Infinity : y.variance_cents) -
               (x.variance_cents === null ? -Infinity : x.variance_cents) || byName(x.department, y.department);
      });

      var exceptions = []
        .concat(rows.filter(function (r) { return r.budget_status === 'budgeted' && r.variance_cents > 0; })
          .sort(function (a, b) { return b.variance_cents - a.variance_cents; })
          .map(function (r) { return Object.assign({ exception: 'over_budget' }, r); }))
        .concat(rows.filter(function (r) { return r.budget_status === 'zero_budget' && r.actual_cents > 0; })
          .map(function (r) { return Object.assign({ exception: 'spend_with_zero_budget' }, r); }))
        .concat(rows.filter(function (r) { return r.budget_status === 'no_budget' && r.actual_cents > 0; })
          .map(function (r) { return Object.assign({ exception: 'spend_without_budget' }, r); }))
        .concat(budgetNoServers.map(function (r) { return Object.assign({ exception: 'budget_without_servers' }, r); }));

      return {
        rows: rows,
        comparable: {
          months: comparableRows.length,
          budget_cents: comparableBudget,
          actual_cents: comparableActual,
          variance_cents: comparableRows.length ? variance : null,
          variance_pct: comparableBudget > 0 ? variance / comparableBudget * 100 : null,
          execution_pct: comparableBudget > 0 ? comparableActual / comparableBudget * 100 : null
        },
        unbudgeted: { rows: unbudgeted, actual_cents: sum(unbudgeted, 'actual_cents') },
        budget_without_servers: { rows: budgetNoServers, budget_cents: sum(budgetNoServers, 'budget_cents') },
        total_actual_cents: sum(rows, 'actual_cents'),
        by_department: byDepartment,
        exceptions: exceptions,
        ignored: ignoredFilters(f, 'budget')
      };
    }

    // ----- Servers (a4): one row per server, 90 days -------------------
    function histogram(values, edges) {
      var counts = edges.slice(0, -1).map(function () { return 0; });
      values.forEach(function (v) {
        for (var i = 0; i < counts.length; i++) {
          var last = i === counts.length - 1;
          if (v >= edges[i] && (v < edges[i + 1] || (last && v <= edges[i + 1]))) { counts[i]++; break; }
        }
      });
      return edges.slice(0, -1).map(function (lo, i) { return { from: lo, to: edges[i + 1], count: counts[i] }; });
    }

    var PCT_EDGES = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    var COVERAGE_EDGES = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];

    function serversSummary(f) {
      var rows = data.servers.filter(function (s) { return matches(s, f, APPLICABILITY.servers); });
      var total = sum(rows, 'cost_cents');
      var classes = ['low_utilization', 'normal', 'insufficient_data', 'no_activity'];
      var byClass = {};
      classes.forEach(function (c) {
        var cr = rows.filter(function (s) { return s.utilization_class === c; });
        byClass[c] = { servers: cr.length, cost_cents: sum(cr, 'cost_cents') };
      });
      var low = rows.filter(function (s) { return s.utilization_class === 'low_utilization'; });
      var withCpu = rows.filter(function (s) { return s.cpu_avg_pct !== null; });
      var withMem = rows.filter(function (s) { return s.mem_avg_pct !== null; });
      var withCoverage = rows.filter(function (s) { return s.metric_coverage !== null; });
      return {
        rows: rows,
        servers: rows.length,
        total_cents: total,
        by_class: byClass,
        low_share: ratio(byClass.low_utilization.cost_cents, total),
        low_critical: low.filter(function (s) { return s.is_critical; }).length,
        low_production: low.filter(function (s) { return s.environment === 'production'; }).length,
        critical: rows.filter(function (s) { return s.is_critical; }).length,
        cpu_histogram: histogram(withCpu.map(function (s) { return s.cpu_avg_pct; }), PCT_EDGES),
        mem_histogram: histogram(withMem.map(function (s) { return s.mem_avg_pct; }), PCT_EDGES),
        coverage_histogram: histogram(withCoverage.map(function (s) { return s.metric_coverage; }), COVERAGE_EDGES),
        with_metrics: withCpu.length,
        without_metrics: rows.length - withCpu.length,
        ignored: ignoredFilters(f, 'servers')
      };
    }

    function serverDetail(id) {
      var s = serverById[id];
      if (!s) return null;
      var o = offhours.filter(function (x) { return x.server_id === id; });
      return {
        server: s,
        monthly_uptime: data.uptime.filter(function (u) { return u.server_id === id; })
          .sort(function (a, b) { return byName(a.month, b.month); }),
        offhours: o.length ? o[0] : null
      };
    }

    // ----- Optimization simulator (a6 scenario) ----------------------------
    // eligible servers come from the existing SQL scenario; `excluded` is a
    // list of server ids the user unticked; pct is 0-100 (linear assumption).
    function simulator(f, excluded, pct) {
      pct = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
      var skip = {};
      (excluded || []).forEach(function (id) { skip[id] = true; });
      var eligible = offhours.filter(function (o) { return matches(o, f, APPLICABILITY.offhours); });
      var selected = eligible.filter(function (o) { return !skip[o.server_id]; });
      var eligibleCost = sum(selected, 'eligible_cost_cents');
      var potential = sum(selected, 'potential_savings_cents');
      var hypothetical = scaleCents(potential, pct);
      var scopeFilters = Object.assign({}, f, { month: ALL });
      var scopeSpend = sum(spendRows(scopeFilters), 'cost_cents');
      var overlap = selected.filter(function (o) { return o.utilization_class === 'low_utilization'; });

      var deptNames = Array.from(new Set(selected.map(function (o) { return o.department; }))).sort(byName);
      var byDepartment = deptNames.map(function (d) {
        var dr = selected.filter(function (o) { return o.department === d; });
        var p = sum(dr, 'potential_savings_cents');
        return { department: d, servers: dr.length, eligible_cost_cents: sum(dr, 'eligible_cost_cents'),
                 potential_savings_cents: p, hypothetical_savings_cents: scaleCents(p, pct) };
      }).sort(function (a, b) { return b.potential_savings_cents - a.potential_savings_cents; });

      return {
        pct: pct,
        eligible: eligible,
        selected: selected.map(function (o) {
          return Object.assign({ hypothetical_savings_cents: scaleCents(o.potential_savings_cents, pct) }, o);
        }),
        eligible_servers: eligible.length,
        selected_servers: selected.length,
        eligible_cost_cents: eligibleCost,
        potential_savings_cents: potential,
        hypothetical_savings_cents: hypothetical,
        resulting_eligible_cost_cents: eligibleCost - hypothetical,
        scope_spend_cents: scopeSpend,
        resulting_scope_spend_cents: scopeSpend - hypothetical,
        savings_share_of_scope: ratio(hypothetical, scopeSpend),
        overlap_low_utilization: { servers: overlap.length, potential_savings_cents: sum(overlap, 'potential_savings_cents') },
        by_department: byDepartment,
        ignored: ignoredFilters(f, 'offhours')
      };
    }

    return {
      data: data,
      months: months,
      departments: departments,
      regions: regions,
      spendSummary: spendSummary,
      budgetSummary: budgetSummary,
      serversSummary: serversSummary,
      serverDetail: serverDetail,
      simulator: simulator
    };
  }

  // ----- CSV export -----------------------------------------------------------
  function csvCell(value) {
    if (value === null || value === undefined) return '';
    var s = String(value);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function centsToDecimal(cents) {
    if (cents === null || cents === undefined) return null;
    var sign = cents < 0 ? '-' : '';
    var abs = Math.abs(cents);
    var frac = String(abs % 100);
    return sign + Math.floor(abs / 100) + '.' + (frac.length < 2 ? '0' + frac : frac);
  }

  // columns: [{ key, label, cents? }]
  function toCsv(columns, rows) {
    var lines = [columns.map(function (c) { return csvCell(c.label); }).join(',')];
    rows.forEach(function (r) {
      lines.push(columns.map(function (c) {
        var v = typeof c.value === 'function' ? c.value(r) : r[c.key];
        return csvCell(c.cents ? centsToDecimal(v) : v);
      }).join(','));
    });
    return lines.join('\r\n') + '\r\n';
  }

  root.DashboardModel = {
    ALL: ALL,
    APPLICABILITY: APPLICABILITY,
    emptyFilters: emptyFilters,
    activeFilters: activeFilters,
    ignoredFilters: ignoredFilters,
    createModel: createModel,
    scaleCents: scaleCents,
    toCsv: toCsv,
    centsToDecimal: centsToDecimal
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
