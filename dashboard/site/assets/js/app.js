/*
 * Cloud Cost & Infrastructure Intelligence — user interface.
 * All numbers come from DashboardModel (model.js); this file only renders.
 */
(function () {
  'use strict';

  var M = window.DashboardModel;
  var model = null;

  var COLORS = {
    navy: '#1b365d', steel: '#6e8db8', steelLight: '#b9c8dc', gray: '#a3abb7',
    amber: '#b7791f', good: '#1f7a4d', bad: '#b42318', text: '#0f1b2d', text2: '#46546a',
    text3: '#6b778a', grid: '#e9ecf0', surface: '#ffffff'
  };
  var FONT = 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
  var MONTH_LONG = { '2025-01-01': 'January 2025', '2025-02-01': 'February 2025', '2025-03-01': 'March 2025' };
  var MONTH_SHORT = { '2025-01-01': 'Jan 2025', '2025-02-01': 'Feb 2025', '2025-03-01': 'Mar 2025' };
  var CLASS_LABEL = { low_utilization: 'Low utilization', normal: 'Normal', insufficient_data: 'Insufficient data', no_activity: 'No activity' };
  var ENV_LABEL = { production: 'Production', development: 'Development' };
  var FILTER_LABEL = { departments: 'Department', month: 'Month', regions: 'Region', environment: 'Environment' };
  var VIEW_DATASET = { overview: null, budget: 'budget', utilization: 'servers', simulator: 'offhours' };
  var NOT_APPLIED_REASON = {
    budget: 'budgets are set per department and month',
    servers: 'utilization indicators cover the full 90 days',
    offhours: 'the savings scenario covers the full 90 days'
  };

  var state = {
    view: 'overview',
    filters: M.emptyFilters(),
    utilClass: 'all',
    criticalOnly: false,
    server: null,
    simPct: 100,
    simExcluded: {},
    simSearch: '',
    sort: {}
  };

  // ---------------------------------------------------------------- format
  var nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
  var nf1 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  var nf2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function usd0(c) { return isNum(c) ? (c < 0 ? '−' : '') + '$' + nf0.format(Math.round(Math.abs(c) / 100)) : '—'; }
  function usd2(c) { return isNum(c) ? (c < 0 ? '−' : '') + '$' + nf2.format(Math.abs(c) / 100) : '—'; }
  function signedUsd0(c) { return isNum(c) ? (c > 0 ? '+' : '') + usd0(c) : '—'; }
  function pct1(p) { return isNum(p) ? nf1.format(p) + '%' : '—'; }            // p already in percent
  function signedPct1(p) { return isNum(p) ? (p > 0 ? '+' : p < 0 ? '−' : '') + nf1.format(Math.abs(p)) + '%' : '—'; }
  function share1(f) { return isNum(f) ? nf1.format(f * 100) + '%' : '—'; }   // fraction
  function num0(v) { return isNum(v) ? nf0.format(v) : '—'; }
  function num1(v) { return isNum(v) ? nf1.format(v) : '—'; }
  function compactUsd(v) {  // v in dollars, for axes
    var a = Math.abs(v);
    return (v < 0 ? '−' : '') + '$' + (a >= 1000 ? nf0.format(a / 1000) + 'K' : nf0.format(a));
  }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function periodLabel(f) { return f.month === M.ALL ? 'Jan–Mar 2025' : MONTH_LONG[f.month]; }
  function fixedPeriodLabel(f) { return f.month === M.ALL ? '90 days' : '90 days · month filter not applied'; }

  // ---------------------------------------------------------------- charts
  var charts = {};
  var resizeObserver = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(function (entries) {
        entries.forEach(function (e) { var c = charts[e.target.id]; if (c) c.resize(); });
      })
    : null;

  function chart(id) {
    if (!charts[id]) {
      var el = document.getElementById(id);
      charts[id] = echarts.init(el, null, { renderer: 'canvas' });
      if (resizeObserver) resizeObserver.observe(el);
    }
    return charts[id];
  }

  function setChart(id, option, emptyMessage) {
    var el = document.getElementById(id);
    var overlay = el.querySelector('.empty-state');
    var c = chart(id);
    if (emptyMessage) {
      c.clear();
      if (!overlay) {
        overlay = document.createElement('div');
        overlay.className = 'empty-state';
        el.appendChild(overlay);
      }
      overlay.textContent = emptyMessage;
      return c;
    }
    if (overlay) overlay.remove();
    c.setOption(Object.assign(baseOption(), option), true);
    return c;
  }

  function baseOption() {
    return {
      textStyle: { fontFamily: FONT, color: COLORS.text2 },
      animationDuration: 250,
      grid: { left: 8, right: 16, top: 28, bottom: 8, containLabel: true },
      tooltip: {
        trigger: 'item', confine: true, borderColor: '#cdd3db', borderWidth: 1, padding: [8, 10],
        textStyle: { fontFamily: FONT, color: COLORS.text, fontSize: 12 },
        extraCssText: 'box-shadow:0 6px 18px rgba(15,27,45,.12);border-radius:6px;'
      }
    };
  }

  function axisCommon() {
    return {
      axisLine: { lineStyle: { color: '#cdd3db' } },
      axisTick: { show: false },
      axisLabel: { color: COLORS.text3, fontSize: 11 },
      splitLine: { lineStyle: { color: COLORS.grid } }
    };
  }

  // Common axis style first, specific settings last (so formatters survive).
  function axis(spec) {
    var common = axisCommon();
    var out = Object.assign({}, common, spec);
    out.axisLabel = Object.assign({}, common.axisLabel, spec.axisLabel || {});
    return out;
  }

  function narrow() { return window.innerWidth < 640; }

  // ---------------------------------------------------------------- tables
  // columns: { key, label, num?, render?(row), sortValue?(row) }
  function renderTable(id, columns, rows, opts) {
    opts = opts || {};
    var wrap = document.getElementById(id);
    var sort = state.sort[id] || opts.defaultSort || null;
    var sorted = rows.slice();
    if (sort) {
      var col = columns.filter(function (c) { return c.key === sort.key; })[0];
      var val = col && col.sortValue ? col.sortValue : function (r) { return r[sort.key]; };
      var dir = sort.dir === 'asc' ? 1 : -1;
      sorted.sort(function (a, b) {
        var x = val(a), y = val(b);
        var xn = x === null || x === undefined, yn = y === null || y === undefined;
        if (xn || yn) return xn === yn ? 0 : xn ? 1 : -1;   // missing values last
        if (typeof x === 'string') return x.localeCompare(y) * dir;
        return (x - y) * dir;
      });
    }
    var html = ['<table><thead><tr>'];
    columns.forEach(function (c) {
      var ariaSort = sort && sort.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none';
      html.push('<th scope="col" class="' + (c.num ? 'num' : '') + '" aria-sort="' + ariaSort + '">' +
        '<button type="button" data-sort="' + esc(c.key) + '">' + esc(c.label) + '</button></th>');
    });
    html.push('</tr></thead><tbody>');
    if (!sorted.length) {
      html.push('<tr><td class="table-empty" colspan="' + columns.length + '">' + esc(opts.emptyText || 'No rows for the current filters.') + '</td></tr>');
    }
    sorted.forEach(function (r, i) {
      var key = opts.rowKey ? opts.rowKey(r) : '';
      var cls = (opts.onRowClick ? 'clickable' : '') + (opts.selected !== undefined && key === opts.selected ? ' is-selected' : '');
      html.push('<tr class="' + cls + '" data-row="' + i + '">');
      columns.forEach(function (c) {
        var v = c.render ? c.render(r) : esc(r[c.key]);
        html.push('<td class="' + (c.num ? 'num' : '') + '">' + v + '</td>');
      });
      html.push('</tr>');
    });
    if (opts.footer && sorted.length) html.push(opts.footer);
    html.push('</tbody></table>');
    wrap.innerHTML = html.join('');
    wrap.querySelectorAll('th button').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-sort');
        var cur = state.sort[id] || opts.defaultSort || {};
        state.sort[id] = { key: k, dir: cur.key === k && cur.dir === 'desc' ? 'asc' : 'desc' };
        renderTable(id, columns, rows, opts);
      });
    });
    if (opts.onRowClick) {
      wrap.querySelectorAll('tbody tr[data-row]').forEach(function (tr) {
        tr.addEventListener('click', function () { opts.onRowClick(sorted[Number(tr.getAttribute('data-row'))]); });
      });
    }
  }

  function statusChip(text, kind) { return '<span class="status ' + (kind ? 'status-' + kind : '') + '">' + esc(text) + '</span>'; }
  function varianceCell(c) {
    if (!isNum(c)) return '—';
    return '<span class="' + (c > 0 ? 'pos-bad' : c < 0 ? 'pos-good' : '') + '">' + (c > 0 ? '+' : '') + usd2(c) + '</span>';
  }
  function variancePctCell(p) {
    if (!isNum(p)) return '—';
    return '<span class="' + (p > 0 ? 'pos-bad' : p < 0 ? 'pos-good' : '') + '">' + signedPct1(p) + '</span>';
  }
  var BUDGET_STATUS = {
    budgeted: ['Budgeted', ''], zero_budget: ['Zero budget', 'flag'], no_budget: ['No budget', 'flag']
  };

  // ---------------------------------------------------------------- KPIs
  // k: { label, value, sub, period, fixed, tone, na }
  function renderKpis(id, items) {
    document.getElementById(id).innerHTML = items.map(function (k) {
      return '<div class="kpi' + (k.na ? ' kpi-na' : '') + '">' +
        '<span class="kpi-label">' + esc(k.label) + '</span>' +
        '<span class="kpi-value ' + (k.tone ? 'pos-' + k.tone : '') + '" title="' + esc(k.value) + '">' + esc(k.value) + '</span>' +
        (k.sub ? '<span class="kpi-sub">' + esc(k.sub) + '</span>' : '') +
        '<span class="kpi-period' + (k.fixed ? ' is-fixed' : '') + '">' + esc(k.period) + '</span></div>';
    }).join('');
  }

  // ---------------------------------------------------------------- filters
  function buildMulti(key, options) {
    var host = document.getElementById('f-' + key);
    host.innerHTML = '<button type="button" class="multi-button" aria-haspopup="true" aria-expanded="false"><span></span></button>' +
      '<div class="multi-panel" hidden>' +
      options.map(function (o) {
        return '<label><input type="checkbox" value="' + esc(o) + '"> ' + esc(o) + '</label>';
      }).join('') +
      '<label class="multi-clear"><button type="button" class="btn-link btn">Clear selection</button></label></div>';
    var btn = host.querySelector('.multi-button');
    var panel = host.querySelector('.multi-panel');
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var open = panel.hidden;
      closeAllPanels();
      panel.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
    });
    panel.addEventListener('click', function (e) { e.stopPropagation(); });
    panel.querySelectorAll('input[type=checkbox]').forEach(function (cb) {
      cb.addEventListener('change', function () {
        var values = Array.prototype.filter.call(panel.querySelectorAll('input[type=checkbox]'), function (x) { return x.checked; })
          .map(function (x) { return x.value; });
        state.filters[key] = values;
        renderAll(true);   // keep the panel open while selecting
      });
    });
    panel.querySelector('.multi-clear button').addEventListener('click', function () {
      state.filters[key] = [];
      renderAll();
    });
  }

  function closeAllPanels() {
    document.querySelectorAll('.multi-panel').forEach(function (p) {
      p.hidden = true;
      p.parentNode.querySelector('.multi-button').setAttribute('aria-expanded', 'false');
    });
  }

  function syncFilterControls() {
    var f = state.filters;
    ['departments', 'regions'].forEach(function (key) {
      var host = document.getElementById('f-' + key);
      var label = f[key].length === 0 ? (key === 'departments' ? 'All departments' : 'All regions')
        : f[key].length === 1 ? f[key][0] : f[key].length + ' selected';
      host.querySelector('.multi-button span').textContent = label;
      host.querySelectorAll('input[type=checkbox]').forEach(function (cb) { cb.checked = f[key].indexOf(cb.value) >= 0; });
    });
    document.getElementById('f-month').value = f.month;
    document.getElementById('f-environment').value = f.environment;

    var dataset = VIEW_DATASET[state.view];
    var rules = dataset ? M.APPLICABILITY[dataset] : { departments: true, month: true, regions: true, environment: true };
    Object.keys(FILTER_LABEL).forEach(function (key) {
      var box = document.querySelector('.filter[data-filter="' + key + '"]');
      var disabled = !rules[key];
      box.classList.toggle('is-disabled', disabled);
      var control = key === 'month' ? document.getElementById('f-month') : key === 'environment'
        ? document.getElementById('f-environment') : box.querySelector('.multi-button');
      control.disabled = disabled;
      control.title = disabled ? 'Not applied in this view: ' + NOT_APPLIED_REASON[dataset] + '.' : '';
    });

    var parts = [];
    if (f.departments.length) parts.push(f.departments.join(', '));
    if (f.month !== M.ALL) parts.push(MONTH_LONG[f.month]);
    if (f.regions.length) parts.push(f.regions.join(', '));
    if (f.environment !== M.ALL) parts.push(ENV_LABEL[f.environment]);
    var status = parts.length ? 'Filtered by: ' + parts.join(' · ') + '.' : 'No filters applied: all departments, months, regions and environments.';
    if (dataset) {
      var ignored = M.ignoredFilters(f, dataset);
      if (ignored.length) {
        status += ' ' + ignored.map(function (k) { return FILTER_LABEL[k]; }).join(' and ') +
          ' not applied in this view: ' + NOT_APPLIED_REASON[dataset] + '.';
      }
    } else if (state.view === 'overview' && f.month !== M.ALL) {
      status += ' Utilization, low-utilization spend and savings keep their 90-day values.';
    }
    document.getElementById('filter-status').textContent = status;
  }

  function toggleIn(list, value) {
    var i = list.indexOf(value);
    if (i >= 0) list.splice(i, 1); else list.push(value);
  }

  // ---------------------------------------------------------------- overview
  function renderOverview() {
    var f = state.filters;
    var s = model.spendSummary(f);
    var b = model.budgetSummary(f);
    var u = model.serversSummary(f);
    var sim = model.simulator(f, [], 100);
    var prod = s.by_environment.filter(function (e) { return e.environment === 'production'; })[0];
    var dev = s.by_environment.filter(function (e) { return e.environment === 'development'; })[0];
    var budgetNA = b.ignored.length > 0;
    var noComparable = b.comparable.months === 0;

    renderKpis('overview-kpis', [
      { label: 'Compute spend', value: usd0(s.total_cents),
        sub: 'Production ' + share1(prod ? prod.share : null) + ' · Development ' + share1(dev ? dev.share : null),
        period: periodLabel(f) },
      budgetNA ? { label: 'Budget execution', value: 'Not available', na: true,
        sub: 'Budgets are set per department and month, not by region or environment.', period: periodLabel(f) }
      : noComparable ? { label: 'Budget execution', value: 'No budgeted months', na: true,
        sub: 'The selection has no department-month with a budget above zero.', period: periodLabel(f) }
      : { label: 'Budget execution', value: pct1(b.comparable.execution_pct),
        sub: usd0(b.comparable.actual_cents) + ' of ' + usd0(b.comparable.budget_cents) + ' (budgeted months)', period: periodLabel(f) },
      budgetNA || noComparable ? { label: 'Budget variance', value: 'Not available', na: true,
        sub: budgetNA ? 'Clear region and environment filters to compare with budgets.' : 'No comparable budget.', period: periodLabel(f) }
      : { label: 'Budget variance', value: signedUsd0(b.comparable.variance_cents),
        tone: b.comparable.variance_cents > 0 ? 'bad' : b.comparable.variance_cents < 0 ? 'good' : '',
        sub: signedPct1(b.comparable.variance_pct) + ' vs budget · ' + usd0(b.unbudgeted.actual_cents) + ' spent without a usable budget',
        period: periodLabel(f) },
      { label: 'Servers analyzed', value: num0(u.servers),
        sub: num0(u.with_metrics) + ' with observed metrics', period: fixedPeriodLabel(f), fixed: f.month !== M.ALL },
      { label: 'Low-utilization spend', value: usd0(u.by_class.low_utilization.cost_cents),
        sub: share1(u.low_share) + ' of server spend · ' + num0(u.by_class.low_utilization.servers) + ' servers',
        period: fixedPeriodLabel(f), fixed: f.month !== M.ALL },
      { label: 'Potential savings (scenario)', value: usd0(sim.potential_savings_cents),
        tone: sim.potential_savings_cents > 0 ? 'good' : '',
        sub: 'Off-hours schedule, ' + num0(sim.selected_servers) + ' eligible servers · not realized',
        period: fixedPeriodLabel(f), fixed: f.month !== M.ALL }
    ]);

    // Monthly evolution: all months, the filtered month highlighted.
    document.getElementById('tag-monthly').textContent = f.month === M.ALL ? 'All months' : 'All months · ' + MONTH_SHORT[f.month] + ' highlighted';
    var trendTotal = s.by_month.reduce(function (a, m) { return a + m.total_cents; }, 0);
    var fade = function (m) { return f.month === M.ALL || f.month === m.month ? 1 : 0.3; };
    var envs = f.environment === M.ALL ? ['production', 'development'] : [f.environment];
    setChart('ch-monthly', {
      legend: { top: 0, right: 0, itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 12 } },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: function (v) { return usd2(Math.round(v * 100)); } },
      xAxis: axis({ type: 'category', data: s.by_month.map(function (m) { return MONTH_SHORT[m.month]; }) }),
      yAxis: axis({ type: 'value', axisLabel: { color: COLORS.text3, fontSize: 11, formatter: compactUsd } }),
      series: envs.map(function (e) {
        return {
          name: ENV_LABEL[e], type: 'bar', stack: 'spend', barMaxWidth: 64,
          itemStyle: { color: e === 'production' ? COLORS.navy : COLORS.steel },
          data: s.by_month.map(function (m) {
            return { value: m[e + '_cents'] / 100, itemStyle: { opacity: fade(m) } };
          })
        };
      })
    }, trendTotal === 0 ? 'No priced usage for the current filters.' : null)
      .off('click').on('click', function (p) {
        var m = model.months[p.dataIndex];
        state.filters.month = state.filters.month === m ? M.ALL : m;
        renderAll();
      });

    setChart('ch-environment', {
      tooltip: { formatter: function (p) { return esc(p.name) + '<br>' + usd2(Math.round(p.value * 100)) + ' · ' + share1(p.data.share); } },
      xAxis: axis({ type: 'value', axisLabel: { color: COLORS.text3, fontSize: 11, formatter: compactUsd } }),
      yAxis: axis({ type: 'category', inverse: true, data: s.by_environment.map(function (e) { return ENV_LABEL[e.environment]; }) }),
      grid: { left: 8, right: 64, top: 8, bottom: 8, containLabel: true },
      series: [{
        type: 'bar', barMaxWidth: 36,
        data: s.by_environment.map(function (e) {
          return { value: e.cost_cents / 100, share: e.share, itemStyle: { color: e.environment === 'production' ? COLORS.navy : COLORS.steel } };
        }),
        label: { show: true, position: 'right', color: COLORS.text, fontSize: 12, formatter: function (p) { return share1(p.data.share); } }
      }]
    }, s.total_cents === 0 ? 'No priced usage for the current filters.' : null)
      .off('click').on('click', function (p) {
        var e = s.by_environment[p.dataIndex].environment;
        state.filters.environment = state.filters.environment === e ? M.ALL : e;
        renderAll();
      });

    setChart('ch-departments', {
      tooltip: { formatter: function (p) {
        var d = s.by_department[p.dataIndex];
        return esc(d.department) + '<br>' + usd2(d.cost_cents) + (d.share !== null ? ' · ' + share1(d.share) + ' of selection' : '') +
          (d.has_no_servers ? '<br>No servers in this department' : '');
      } },
      grid: { left: 8, right: 70, top: 8, bottom: 8, containLabel: true },
      xAxis: axis({ type: 'value', axisLabel: { color: COLORS.text3, fontSize: 11, formatter: compactUsd } }),
      yAxis: Object.assign({ type: 'category', inverse: true, data: s.by_department.map(function (d) { return d.department; }),
        axisLabel: { color: COLORS.text, fontSize: 12, width: narrow() ? 110 : 170, overflow: 'truncate' } }, { axisLine: { show: false }, axisTick: { show: false } }),
      series: [{
        type: 'bar', barMaxWidth: 22, itemStyle: { color: COLORS.navy },
        data: s.by_department.map(function (d) { return d.cost_cents / 100; }),
        label: { show: true, position: 'right', fontSize: 11, color: COLORS.text2, formatter: function (p) {
          var d = s.by_department[p.dataIndex];
          return d.has_no_servers ? 'No servers' : compactUsd(p.value);
        } }
      }]
    }, s.by_department.length === 0 ? 'No departments in the current selection.' : null)
      .off('click').on('click', function (p) {
        toggleIn(state.filters.departments, s.by_department[p.dataIndex].department);
        renderAll();
      });

    var conc = s.concentration;
    setChart('ch-concentration', {
      legend: { top: 0, right: 0, itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 12 } },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: function (ps) {
        var d = conc[ps[0].dataIndex];
        return esc(d.department) + '<br>Share: ' + share1(d.share) + '<br>Cumulative: ' + share1(d.cumulative_share) + '<br>' + usd2(d.cost_cents);
      } },
      grid: { left: 8, right: 16, top: 32, bottom: 8, containLabel: true },
      xAxis: Object.assign({ type: 'category', data: conc.map(function (d) { return d.department; }),
        axisLabel: { color: COLORS.text3, fontSize: 10, interval: 0, rotate: narrow() ? 50 : 30, width: narrow() ? 80 : 110, overflow: 'truncate' } }, { axisTick: { show: false }, axisLine: { lineStyle: { color: '#cdd3db' } } }),
      yAxis: axis({ type: 'value', min: 0, max: 100, axisLabel: { color: COLORS.text3, fontSize: 11, formatter: '{value}%' } }),
      series: [
        { name: 'Share of spend', type: 'bar', barMaxWidth: 34, itemStyle: { color: COLORS.steelLight },
          data: conc.map(function (d) { return d.share === null ? null : d.share * 100; }) },
        { name: 'Cumulative share', type: 'line', symbolSize: 7, lineStyle: { width: 2, color: COLORS.navy }, itemStyle: { color: COLORS.navy },
          data: conc.map(function (d) { return d.cumulative_share === null ? null : d.cumulative_share * 100; }) }
      ]
    }, s.total_cents === 0 ? 'No spend to rank for the current filters.' : null)
      .off('click').on('click', function (p) {
        toggleIn(state.filters.departments, conc[p.dataIndex].department);
        renderAll();
      });

    document.getElementById('tag-exceptions').textContent = budgetNA
      ? 'Department and month filters only' : periodLabel(f);
    var EXC = {
      over_budget: ['Over budget', 'over'], spend_with_zero_budget: ['Spend with zero budget', 'flag'],
      spend_without_budget: ['Spend without budget', 'flag'], budget_without_servers: ['Budget without servers', 'flag']
    };
    renderTable('tbl-exceptions', [
      { key: 'department', label: 'Department', render: function (r) { return esc(r.department); } },
      { key: 'month', label: 'Month', render: function (r) { return esc(MONTH_SHORT[r.month]); } },
      { key: 'exception', label: 'Exception', render: function (r) { return statusChip(EXC[r.exception][0], EXC[r.exception][1]); } },
      { key: 'budget_cents', label: 'Budget', num: true, render: function (r) { return r.budget_cents === null ? 'No budget' : usd2(r.budget_cents); } },
      { key: 'actual_cents', label: 'Actual', num: true, render: function (r) { return usd2(r.actual_cents); } },
      { key: 'variance_cents', label: 'Variance', num: true, render: function (r) { return varianceCell(r.variance_cents); } },
      { key: 'variance_pct', label: 'Variance %', num: true, render: function (r) { return variancePctCell(r.variance_pct); } }
    ], b.exceptions, { emptyText: 'No budget exceptions for the current filters.' });
  }

  // ---------------------------------------------------------------- budget
  function renderBudget() {
    var f = state.filters;
    var b = model.budgetSummary(f);
    var c = b.comparable;
    var none = c.months === 0;
    renderKpis('budget-kpis', [
      { label: 'Budget (budgeted months)', value: usd0(c.budget_cents), sub: num0(c.months) + ' department-months with a budget above zero', period: periodLabel(f) },
      { label: 'Actual (budgeted months)', value: usd0(c.actual_cents), sub: none ? 'No comparable budget' : 'Execution ' + pct1(c.execution_pct), period: periodLabel(f) },
      { label: 'Variance', value: none ? 'Not available' : signedUsd0(c.variance_cents), na: none,
        tone: c.variance_cents > 0 ? 'bad' : c.variance_cents < 0 ? 'good' : '',
        sub: none ? 'No department-month with a budget above zero' : signedPct1(c.variance_pct) + ' vs budget', period: periodLabel(f) },
      { label: 'Spend without a usable budget', value: usd0(b.unbudgeted.actual_cents),
        tone: b.unbudgeted.actual_cents > 0 ? 'bad' : '',
        sub: b.unbudgeted.rows.length ? b.unbudgeted.rows.map(function (r) {
          return r.department + ' (' + MONTH_SHORT[r.month] + ', ' + (r.budget_status === 'zero_budget' ? 'zero' : 'none') + ')';
        }).join('; ') : 'None in the selection', period: periodLabel(f) },
      { label: 'Budget without servers', value: usd0(b.budget_without_servers.budget_cents),
        sub: b.budget_without_servers.rows.length ? Array.from(new Set(b.budget_without_servers.rows.map(function (r) { return r.department; }))).join(', ') + ' (no servers, no spend)' : 'None in the selection',
        period: periodLabel(f) },
      { label: 'Total spend (all statuses)', value: usd0(b.total_actual_cents), sub: 'Department × month results', period: periodLabel(f) }
    ]);

    var depts = b.by_department.filter(function (d) { return d.variance_cents !== null; });
    var byBudget = depts.slice().sort(function (x, y) { return y.budget_cents - x.budget_cents; });
    setChart('ch-budget-actual', {
      legend: { top: 0, right: 0, itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 12 } },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: function (ps) {
        var d = byBudget[ps[0].dataIndex];
        return esc(d.department) + '<br>Budget: ' + usd2(d.budget_cents) + '<br>Actual: ' + usd2(d.actual_cents) +
          '<br>Variance: ' + (d.variance_cents > 0 ? '+' : '') + usd2(d.variance_cents) + ' (' + signedPct1(d.variance_pct) + ')' +
          (d.unbudgeted_actual_cents ? '<br>Plus ' + usd2(d.unbudgeted_actual_cents) + ' in months without a usable budget' : '') +
          (d.has_no_servers ? '<br>No servers in this department' : '');
      } },
      grid: { left: 8, right: 16, top: 32, bottom: 8, containLabel: true },
      xAxis: axis({ type: 'value', axisLabel: { color: COLORS.text3, fontSize: 11, formatter: compactUsd } }),
      yAxis: { type: 'category', inverse: true, data: byBudget.map(function (d) { return d.department; }),
        axisLabel: { color: COLORS.text, fontSize: 12, width: narrow() ? 100 : 160, overflow: 'truncate' }, axisLine: { show: false }, axisTick: { show: false } },
      series: [
        { name: 'Budget', type: 'bar', barGap: '10%', barMaxWidth: 14, itemStyle: { color: COLORS.steelLight }, data: byBudget.map(function (d) { return d.budget_cents / 100; }) },
        { name: 'Actual', type: 'bar', barMaxWidth: 14, itemStyle: { color: COLORS.navy }, data: byBudget.map(function (d) { return d.actual_cents / 100; }) }
      ]
    }, depts.length ? null : 'No department-month with a budget above zero in the selection.')
      .off('click').on('click', function (p) { toggleIn(state.filters.departments, byBudget[p.dataIndex].department); renderAll(); });

    setChart('ch-variance', {
      tooltip: { formatter: function (p) {
        var d = depts[p.dataIndex];
        return esc(d.department) + '<br>' + (d.variance_cents > 0 ? '+' : '') + usd2(d.variance_cents) + ' · ' + signedPct1(d.variance_pct) + ' vs budget';
      } },
      grid: { left: 8, right: 24, top: 8, bottom: 8, containLabel: true },
      xAxis: axis({ type: 'value', axisLabel: { color: COLORS.text3, fontSize: 11, formatter: compactUsd } }),
      yAxis: { type: 'category', inverse: true, data: depts.map(function (d) { return d.department; }),
        axisLabel: { color: COLORS.text, fontSize: 12, width: narrow() ? 100 : 160, overflow: 'truncate' }, axisLine: { show: false }, axisTick: { show: false } },
      series: [{
        type: 'bar', barMaxWidth: 20,
        data: depts.map(function (d) {
          return { value: d.variance_cents / 100, itemStyle: { color: d.variance_cents > 0 ? COLORS.bad : COLORS.good } };
        }),
        label: { show: true, position: 'right', fontSize: 11, color: COLORS.text2, formatter: function (p) { return signedPct1(depts[p.dataIndex].variance_pct); } }
      }]
    }, depts.length ? null : 'No department-month with a budget above zero in the selection.')
      .off('click').on('click', function (p) { toggleIn(state.filters.departments, depts[p.dataIndex].department); renderAll(); });

    // Heatmap: department x month, variance % where a budget above zero exists.
    var months = f.month === M.ALL ? model.months : [f.month];
    var deptList = Array.from(new Set(b.rows.map(function (r) { return r.department; }))).sort();
    var cells = [], special = [];
    b.rows.forEach(function (r) {
      var x = months.indexOf(r.month), y = deptList.indexOf(r.department);
      if (r.budget_status === 'budgeted') cells.push({ value: [x, y, r.variance_pct], row: r });
      else special.push({ value: [x, y, 0], row: r });
    });
    setChart('ch-heatmap', {
      tooltip: { formatter: function (p) {
        var r = p.data.row;
        return esc(r.department) + ' · ' + MONTH_LONG[r.month] + '<br>Budget: ' + (r.budget_cents === null ? 'not defined' : usd2(r.budget_cents)) +
          '<br>Actual: ' + usd2(r.actual_cents) + '<br>Variance: ' + (r.variance_cents === null ? '—' : (r.variance_cents > 0 ? '+' : '') + usd2(r.variance_cents)) +
          ' (' + (r.variance_pct === null ? 'no % without a budget above zero' : signedPct1(r.variance_pct)) + ')' +
          (r.has_no_servers ? '<br>No servers in this department' : '');
      } },
      grid: { left: 8, right: 16, top: 8, bottom: 56, containLabel: true },
      xAxis: { type: 'category', data: months.map(function (m) { return MONTH_SHORT[m]; }), axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: COLORS.text2, fontSize: 12 }, splitArea: { show: false } },
      yAxis: { type: 'category', inverse: true, data: deptList, axisTick: { show: false }, axisLine: { show: false },
        axisLabel: { color: COLORS.text, fontSize: 12, width: narrow() ? 100 : 170, overflow: 'truncate' } },
      visualMap: { seriesIndex: 0, min: -30, max: 30, calculable: false, orient: 'horizontal', left: 'center', bottom: 0, itemWidth: 12, itemHeight: 160,
        text: ['+30% over', '−30% under'], textStyle: { color: COLORS.text3, fontSize: 11 },
        inRange: { color: ['#1f7a4d', '#9fcfb3', '#f4f5f7', '#eea79e', '#b42318'] } },
      series: [
        { type: 'heatmap', data: cells, itemStyle: { borderColor: '#fff', borderWidth: 2 },
          label: { show: true, fontSize: 11, color: COLORS.text, formatter: function (p) {
            return signedPct1(p.data.row.variance_pct) + (p.data.row.has_no_servers ? ' · no servers' : '');
          } } },
        { type: 'heatmap', data: special, itemStyle: { color: '#e6e9ee', borderColor: '#fff', borderWidth: 2 },
          label: { show: true, fontSize: 11, color: COLORS.text2, formatter: function (p) {
            return p.data.row.budget_status === 'zero_budget' ? 'Zero budget' : 'No budget';
          } } }
      ]
    }, b.rows.length ? null : 'No department-months for the current filters.')
      .off('click').on('click', function (p) {
        var r = p.data.row;
        state.filters.departments = [r.department];
        state.filters.month = r.month;
        renderAll();
      });

    document.getElementById('tag-budget-table').textContent = num0(b.rows.length) + ' rows · ' + periodLabel(f);
    renderTable('tbl-budget', budgetColumns(), b.rows, { defaultSort: { key: 'variance_cents', dir: 'desc' } });
  }

  function budgetColumns() {
    return [
      { key: 'department', label: 'Department' },
      { key: 'cost_center', label: 'Cost center' },
      { key: 'month', label: 'Month', render: function (r) { return esc(MONTH_SHORT[r.month]); } },
      { key: 'budget_cents', label: 'Budget', num: true, render: function (r) { return r.budget_cents === null ? 'No budget' : usd2(r.budget_cents); } },
      { key: 'actual_cents', label: 'Actual', num: true, render: function (r) { return usd2(r.actual_cents); } },
      { key: 'variance_cents', label: 'Variance', num: true, render: function (r) { return varianceCell(r.variance_cents); } },
      { key: 'variance_pct', label: 'Variance %', num: true, render: function (r) { return variancePctCell(r.variance_pct); } },
      { key: 'budget_status', label: 'Status', render: function (r) {
        var st = BUDGET_STATUS[r.budget_status];
        var kind = r.budget_status !== 'budgeted' ? st[1] : r.variance_cents > 0 ? 'over' : 'under';
        return statusChip(r.budget_status === 'budgeted' ? (r.variance_cents > 0 ? 'Over budget' : 'Within budget') : st[0], kind);
      } },
      { key: 'has_no_servers', label: 'Servers', sortValue: function (r) { return r.has_no_servers ? 1 : 0; },
        render: function (r) { return r.has_no_servers ? statusChip('No servers', 'flag') : 'Yes'; } }
    ];
  }

  // ---------------------------------------------------------------- utilization
  var CLASS_COLOR = { low_utilization: COLORS.amber, normal: COLORS.navy, insufficient_data: COLORS.gray };

  function renderUtilization() {
    var f = state.filters;
    var u = model.serversSummary(f);
    var low = u.by_class.low_utilization;
    var fixed = fixedPeriodLabel(f);
    renderKpis('utilization-kpis', [
      { label: 'Servers in scope', value: num0(u.servers), sub: num0(u.critical) + ' flagged critical', period: fixed, fixed: f.month !== M.ALL },
      { label: 'Low-utilization servers', value: num0(low.servers), sub: num0(u.low_production) + ' production · ' + num0(u.low_critical) + ' critical', period: fixed, fixed: f.month !== M.ALL },
      { label: 'Low-utilization spend', value: usd0(low.cost_cents), sub: share1(u.low_share) + ' of server spend in scope', period: fixed, fixed: f.month !== M.ALL },
      { label: 'Insufficient data', value: num0(u.by_class.insufficient_data.servers), sub: 'Below 168 observed hours or 80 % coverage', period: fixed, fixed: f.month !== M.ALL },
      { label: 'No activity', value: num0(u.by_class.no_activity.servers), sub: 'Never ran in the period (no metrics)', period: fixed, fixed: f.month !== M.ALL },
      { label: 'Server spend in scope', value: usd0(u.total_cents), sub: 'Sum of per-server 90-day cost', period: fixed, fixed: f.month !== M.ALL }
    ]);

    var emptyMsg = u.servers === 0 ? 'No servers in the current selection.' : null;
    function histOption(h, unit, color, note) {
      return {
        tooltip: { formatter: function (p) { var b = h[p.dataIndex]; return b.from + '–' + b.to + unit + '<br>' + b.count + ' servers' + note; } },
        grid: { left: 8, right: 8, top: 16, bottom: 8, containLabel: true },
        xAxis: axis({ type: 'category', data: h.map(function (b) { return b.from + '–' + b.to; }), name: unit, nameLocation: 'end', nameTextStyle: { color: COLORS.text3, fontSize: 11 } ,
          axisLabel: { color: COLORS.text3, fontSize: 10, interval: 0, rotate: narrow() ? 45 : 0 } }),
        yAxis: axis({ type: 'value', minInterval: 1 }),
        series: [{ type: 'bar', barCategoryGap: '12%', data: h.map(function (b) { return b.count; }), itemStyle: { color: color } }]
      };
    }
    var note = u.without_metrics ? ' (' + u.without_metrics + ' servers without metrics excluded)' : '';
    setChart('ch-cpu', histOption(u.cpu_histogram, '%', COLORS.navy, note), emptyMsg || (u.with_metrics ? null : 'No servers with observed metrics.'));
    setChart('ch-mem', histOption(u.mem_histogram, '%', COLORS.steel, note), emptyMsg || (u.with_metrics ? null : 'No servers with observed metrics.'));

    var points = u.rows.filter(function (s) { return s.cpu_avg_pct !== null; });
    var classes = ['normal', 'low_utilization', 'insufficient_data'];
    setChart('ch-scatter', {
      legend: { top: 0, right: 0, itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 12 } },
      tooltip: { formatter: function (p) {
        var s = p.data.s;
        return '<b>' + esc(s.hostname) + '</b> (#' + s.server_id + ')<br>' + esc(s.department) + ' · ' + ENV_LABEL[s.environment] +
          (s.is_critical ? ' · critical' : '') + '<br>Avg CPU ' + pct1(s.cpu_avg_pct) + ' · Avg memory ' + pct1(s.mem_avg_pct) +
          '<br>90-day cost ' + usd2(s.cost_cents) + '<br>' + CLASS_LABEL[s.utilization_class];
      } },
      grid: { left: 8, right: 16, top: 32, bottom: 24, containLabel: true },
      xAxis: axis({ type: 'value', min: 0, max: 100, name: 'Average CPU %', nameLocation: 'middle', nameGap: 26, nameTextStyle: { color: COLORS.text3, fontSize: 11 } }),
      yAxis: axis({ type: 'value', name: '90-day cost', nameTextStyle: { color: COLORS.text3, fontSize: 11, align: 'left' }, axisLabel: { color: COLORS.text3, fontSize: 11, formatter: compactUsd } }),
      series: classes.map(function (c) {
        return {
          name: CLASS_LABEL[c], type: 'scatter', itemStyle: { color: CLASS_COLOR[c], opacity: 0.8 },
          data: points.filter(function (s) { return s.utilization_class === c; }).map(function (s) {
            var selected = state.server === s.server_id;
            return { value: [s.cpu_avg_pct, s.cost_cents / 100], s: s,
              symbol: s.is_critical ? 'diamond' : 'circle', symbolSize: selected ? 16 : s.is_critical ? 10 : 7,
              itemStyle: selected ? { borderColor: COLORS.text, borderWidth: 2, opacity: 1 } : undefined };
          })
        };
      })
    }, emptyMsg || (points.length ? null : 'No servers with observed metrics.'))
      .off('click').on('click', function (p) { selectServer(p.data.s.server_id); });

    var cov = u.coverage_histogram;
    setChart('ch-coverage', {
      tooltip: { formatter: function (p) { var b = cov[p.dataIndex]; return Math.round(b.from * 100) + '–' + Math.round(b.to * 100) + '% coverage<br>' + b.count + ' servers'; } },
      grid: { left: 8, right: 16, top: 16, bottom: 8, containLabel: true },
      xAxis: axis({ type: 'value', minInterval: 1 }),
      yAxis: axis({ type: 'category', inverse: true, data: cov.map(function (b) { return Math.round(b.from * 100) + '–' + Math.round(b.to * 100) + '%'; }) }),
      series: [{ type: 'bar', barCategoryGap: '18%',
        data: cov.map(function (b) { return { value: b.count, itemStyle: { color: b.from >= 0.8 ? COLORS.navy : COLORS.gray } }; }),
        label: { show: true, position: 'right', fontSize: 11, color: COLORS.text2 } }]
    }, emptyMsg || (cov.some(function (b) { return b.count; }) ? null : 'No servers with running time.'));

    var top = u.rows.filter(function (s) { return s.utilization_class === 'low_utilization'; })
      .sort(function (a, b) { return b.cost_cents - a.cost_cents; }).slice(0, 12);
    setChart('ch-lowutil', {
      tooltip: { formatter: function (p) {
        var s = top[p.dataIndex];
        return '<b>' + esc(s.hostname) + '</b><br>' + esc(s.department) + ' · ' + ENV_LABEL[s.environment] + (s.is_critical ? ' · critical' : '') +
          '<br>90-day cost ' + usd2(s.cost_cents) + '<br>Avg CPU ' + pct1(s.cpu_avg_pct) + ' · p95 ' + pct1(s.cpu_p95_pct) + ' · memory ' + pct1(s.mem_avg_pct);
      } },
      grid: { left: 8, right: 56, top: 8, bottom: 8, containLabel: true },
      xAxis: axis({ type: 'value', axisLabel: { color: COLORS.text3, fontSize: 11, formatter: compactUsd } }),
      yAxis: { type: 'category', inverse: true, data: top.map(function (s) { return s.hostname + (s.is_critical ? ' ◆' : ''); }),
        axisLabel: { color: COLORS.text, fontSize: 11 }, axisLine: { show: false }, axisTick: { show: false } },
      series: [{ type: 'bar', barMaxWidth: 16, itemStyle: { color: COLORS.amber },
        data: top.map(function (s) { return s.cost_cents / 100; }),
        label: { show: true, position: 'right', fontSize: 11, color: COLORS.text2, formatter: function (p) { return compactUsd(p.value); } } }]
    }, emptyMsg || (top.length ? null : 'No low-utilization servers in the current selection.'))
      .off('click').on('click', function (p) { selectServer(top[p.dataIndex].server_id); });

    renderChips();
    renderServerTable(u.rows);
    renderServerDetail();
  }

  function renderChips() {
    var options = [['all', 'All'], ['low_utilization', 'Low utilization'], ['normal', 'Normal'], ['insufficient_data', 'Insufficient data'], ['no_activity', 'No activity']];
    var host = document.getElementById('class-chips');
    host.innerHTML = options.map(function (o) {
      return '<button type="button" class="chip" data-class="' + o[0] + '" aria-pressed="' + (state.utilClass === o[0]) + '">' + o[1] + '</button>';
    }).join('') + '<button type="button" class="chip" data-critical="1" aria-pressed="' + state.criticalOnly + '">Critical only</button>';
    host.querySelectorAll('[data-class]').forEach(function (b) {
      b.addEventListener('click', function () { state.utilClass = b.getAttribute('data-class'); renderUtilization(); });
    });
    host.querySelector('[data-critical]').addEventListener('click', function () { state.criticalOnly = !state.criticalOnly; renderUtilization(); });
  }

  function serverTableRows(rows) {
    return rows.filter(function (s) {
      return (state.utilClass === 'all' || s.utilization_class === state.utilClass) && (!state.criticalOnly || s.is_critical);
    });
  }

  function serverColumns() {
    return [
      { key: 'server_id', label: 'ID', num: true },
      { key: 'hostname', label: 'Hostname' },
      { key: 'department', label: 'Department' },
      { key: 'environment', label: 'Environment', render: function (s) { return ENV_LABEL[s.environment]; } },
      { key: 'region', label: 'Region' },
      { key: 'instance_type', label: 'Type' },
      { key: 'is_critical', label: 'Critical', sortValue: function (s) { return s.is_critical ? 1 : 0; },
        render: function (s) { return s.is_critical ? statusChip('Critical', 'critical') : 'No'; } },
      { key: 'utilization_class', label: 'Class', render: function (s) {
        return statusChip(CLASS_LABEL[s.utilization_class], s.utilization_class === 'low_utilization' ? 'low' : '');
      } },
      { key: 'uptime_hours', label: 'Running h', num: true, render: function (s) { return num1(s.uptime_hours); } },
      { key: 'observed_running_hours', label: 'Observed h', num: true, render: function (s) { return num1(s.observed_running_hours); } },
      { key: 'metric_coverage', label: 'Coverage', num: true, render: function (s) { return share1(s.metric_coverage); } },
      { key: 'cpu_avg_pct', label: 'CPU avg', num: true, render: function (s) { return pct1(s.cpu_avg_pct); } },
      { key: 'cpu_p95_pct', label: 'CPU p95', num: true, render: function (s) { return pct1(s.cpu_p95_pct); } },
      { key: 'mem_avg_pct', label: 'Memory avg', num: true, render: function (s) { return pct1(s.mem_avg_pct); } },
      { key: 'cost_cents', label: '90-day cost', num: true, render: function (s) { return usd2(s.cost_cents); } }
    ];
  }

  function renderServerTable(rows) {
    var shown = serverTableRows(rows);
    renderTable('tbl-servers', serverColumns(), shown, {
      defaultSort: { key: 'cost_cents', dir: 'desc' },
      rowKey: function (s) { return s.server_id; }, selected: state.server,
      onRowClick: function (s) { selectServer(s.server_id); },
      emptyText: 'No servers match the current filters and class.'
    });
  }

  function selectServer(id) {
    state.server = id;
    if (state.view !== 'utilization') { location.hash = 'utilization'; return; }
    renderUtilization();
    var card = document.getElementById('server-detail-card');
    if (narrow()) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderServerDetail() {
    var host = document.getElementById('server-detail');
    var d = state.server !== null ? model.serverDetail(state.server) : null;
    if (!d) {
      host.innerHTML = '<p class="placeholder">Select a server in the chart, the table or the search box to see its indicators.</p>';
      return;
    }
    var s = d.server;
    var item = function (label, value) { return '<div class="detail-item"><dt>' + esc(label) + '</dt><dd>' + value + '</dd></div>'; };
    var notObserved = function (v, fmt) { return v === null ? '<span title="No metrics were observed">Not observed</span>' : fmt(v); };
    var html = '<div class="detail-title"><h3>' + esc(s.hostname) + '</h3><span class="status">#' + s.server_id + '</span>' +
      statusChip(CLASS_LABEL[s.utilization_class], s.utilization_class === 'low_utilization' ? 'low' : '') +
      (s.is_critical ? statusChip('Critical', 'critical') : '') + '</div>' +
      '<dl class="detail-grid">' +
      item('Department', esc(s.department)) + item('Environment', ENV_LABEL[s.environment]) +
      item('Region', esc(s.region)) + item('Instance type', esc(s.instance_type)) +
      item('90-day cost', usd2(s.cost_cents)) + item('Running hours', num1(s.uptime_hours)) +
      item('Observed running hours', num1(s.observed_running_hours)) + item('Metric coverage', notObserved(s.metric_coverage, share1)) +
      item('Average CPU', notObserved(s.cpu_avg_pct, pct1)) + item('CPU p95 (hourly)', notObserved(s.cpu_p95_pct, pct1)) +
      item('Average memory', notObserved(s.mem_avg_pct, pct1)) + item('Hour bins (active / observed)', num0(s.active_hour_bins) + ' / ' + num0(s.observed_hour_bins)) +
      '</dl><p class="detail-section">Running time by month</p>' +
      '<div class="table-wrap"><table><thead><tr><th scope="col" class="plain">Month</th><th scope="col" class="num plain">Running hours</th><th scope="col" class="num plain">Share of month</th></tr></thead><tbody>' +
      d.monthly_uptime.map(function (m) {
        return '<tr><td>' + MONTH_SHORT[m.month] + '</td><td class="num">' + num1(m.uptime_hours) + '</td><td class="num">' + share1(m.uptime_share_of_month) + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<p class="detail-section">Off-hours scenario</p>' +
      (d.offhours
        ? '<p>Eligible. Running time in the proposed shutdown window: ' + num1(d.offhours.shutdown_window_hours) + ' h. Potential savings ' +
          usd2(d.offhours.potential_savings_cents) + ' of ' + usd2(d.offhours.eligible_cost_cents) + ' eligible cost (potential, not realized).</p>'
        : '<p>Not eligible: the scenario covers development, non-critical servers only.</p>');
    host.innerHTML = html;
  }

  // ---------------------------------------------------------------- simulator
  function excludedList() { return Object.keys(state.simExcluded).map(Number); }

  function renderSimulator() {
    var f = state.filters;
    var sim = model.simulator(f, excludedList(), state.simPct);
    document.getElementById('sim-pct').value = String(sim.pct);
    document.getElementById('sim-pct-out').textContent = sim.pct + ' %';
    document.getElementById('sim-count').textContent = '(' + sim.selected_servers + ' of ' + sim.eligible_servers + ' selected)';

    var term = state.simSearch.trim().toLowerCase();
    var list = sim.eligible.filter(function (o) { return !term || o.hostname.toLowerCase().indexOf(term) >= 0 || String(o.server_id) === term; })
      .sort(function (a, b) { return b.potential_savings_cents - a.potential_savings_cents; });
    var listHost = document.getElementById('sim-list');
    listHost.innerHTML = list.length ? list.map(function (o) {
      return '<label><input type="checkbox" data-id="' + o.server_id + '"' + (state.simExcluded[o.server_id] ? '' : ' checked') + '>' +
        '<span class="host" title="' + esc(o.department) + '">' + esc(o.hostname) + '</span><span class="amt">' + usd2(o.potential_savings_cents) + '</span></label>';
    }).join('') : '<p class="empty">' + (sim.eligible_servers ? 'No eligible server matches the search.' : 'No eligible servers for the current filters. The scenario covers development, non-critical servers.') + '</p>';
    listHost.querySelectorAll('input[data-id]').forEach(function (cb) {
      cb.addEventListener('change', function () {
        var id = cb.getAttribute('data-id');
        if (cb.checked) delete state.simExcluded[id]; else state.simExcluded[id] = true;
        renderSimulator();
      });
    });

    var reduction = sim.savings_share_of_scope;
    renderKpis('simulator-kpis', [
      { label: 'Selected eligible servers', value: num0(sim.selected_servers) + ' / ' + num0(sim.eligible_servers),
        sub: 'Eligible cost ' + usd0(sim.eligible_cost_cents), period: '90 days', fixed: true },
      { label: 'Potential savings at 100 %', value: usd0(sim.potential_savings_cents),
        sub: 'Scenario upper bound · not realized', period: '90 days', fixed: true },
      { label: 'Hypothetical savings at ' + sim.pct + ' %', value: usd0(sim.hypothetical_savings_cents), tone: sim.hypothetical_savings_cents > 0 ? 'good' : '',
        sub: 'Linear implementation assumption', period: '90 days', fixed: true },
      { label: 'Compute spend in scope', value: usd0(sim.resulting_scope_spend_cents),
        sub: 'Current ' + usd0(sim.scope_spend_cents) + (reduction !== null ? ' · −' + share1(reduction) : ''), period: '90 days · after hypothetical savings', fixed: true }
    ]);

    var emptyMsg = sim.eligible_servers === 0
      ? 'No eligible servers for the current filters. The scenario covers development, non-critical servers.' : null;
    setChart('ch-sim-compare', {
      legend: { top: 0, right: 0, itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 12 } },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: function (v) { return usd2(Math.round(v * 100)); } },
      grid: { left: 8, right: 70, top: 32, bottom: 8, containLabel: true },
      xAxis: axis({ type: 'value', axisLabel: { color: COLORS.text3, fontSize: 11, formatter: compactUsd } }),
      yAxis: { type: 'category', inverse: true, data: ['Eligible cost of selection', 'Compute spend in scope'],
        axisLabel: { color: COLORS.text, fontSize: 12, width: narrow() ? 90 : 160, overflow: 'break' }, axisLine: { show: false }, axisTick: { show: false } },
      series: [
        { name: 'Current', type: 'bar', barGap: '15%', barMaxWidth: 22, itemStyle: { color: COLORS.steelLight },
          data: [sim.eligible_cost_cents / 100, sim.scope_spend_cents / 100],
          label: { show: true, position: 'right', fontSize: 11, color: COLORS.text2, formatter: function (p) { return compactUsd(p.value); } } },
        { name: 'Hypothetical (' + sim.pct + ' %)', type: 'bar', barMaxWidth: 22, itemStyle: { color: COLORS.navy },
          data: [sim.resulting_eligible_cost_cents / 100, sim.resulting_scope_spend_cents / 100],
          label: { show: true, position: 'right', fontSize: 11, color: COLORS.text2, formatter: function (p) { return compactUsd(p.value); } } }
      ]
    }, emptyMsg);

    var deps = sim.by_department;
    setChart('ch-sim-dept', {
      tooltip: { formatter: function (p) {
        var d = deps[p.dataIndex];
        return esc(d.department) + '<br>' + d.servers + ' selected servers<br>Potential (100 %): ' + usd2(d.potential_savings_cents) +
          '<br>Hypothetical (' + sim.pct + ' %): ' + usd2(d.hypothetical_savings_cents);
      } },
      grid: { left: 8, right: 64, top: 8, bottom: 8, containLabel: true },
      xAxis: axis({ type: 'value', axisLabel: { color: COLORS.text3, fontSize: 11, formatter: compactUsd } }),
      yAxis: { type: 'category', inverse: true, data: deps.map(function (d) { return d.department; }),
        axisLabel: { color: COLORS.text, fontSize: 12, width: narrow() ? 100 : 160, overflow: 'truncate' }, axisLine: { show: false }, axisTick: { show: false } },
      series: [{ type: 'bar', barMaxWidth: 18, itemStyle: { color: COLORS.good },
        data: deps.map(function (d) { return d.hypothetical_savings_cents / 100; }),
        label: { show: true, position: 'right', fontSize: 11, color: COLORS.text2, formatter: function (p) { return compactUsd(p.value); } } }]
    }, emptyMsg || (deps.length ? null : 'No servers selected.'));

    document.getElementById('sim-overlap').textContent = sim.overlap_low_utilization.servers
      ? sim.overlap_low_utilization.servers + ' of the selected servers are also classified as low utilization; their ' +
        usd0(sim.overlap_low_utilization.potential_savings_cents) + ' of potential off-hours savings are counted once, here only.'
      : '';
    document.getElementById('tag-sim-table').textContent = num0(sim.selected_servers) + ' servers · ' + sim.pct + ' % implementation';
    renderTable('tbl-sim', simColumns(sim.pct), sim.selected, {
      defaultSort: { key: 'potential_savings_cents', dir: 'desc' },
      rowKey: function (o) { return o.server_id; },
      onRowClick: function (o) { selectServer(o.server_id); },
      emptyText: emptyMsg || 'No servers selected.'
    });
  }

  function simColumns(pct) {
    return [
      { key: 'server_id', label: 'ID', num: true },
      { key: 'hostname', label: 'Hostname' },
      { key: 'department', label: 'Department' },
      { key: 'region', label: 'Region' },
      { key: 'instance_type', label: 'Type' },
      { key: 'shutdown_window_hours', label: 'Hours in shutdown window', num: true, render: function (o) { return num1(o.shutdown_window_hours); } },
      { key: 'eligible_cost_cents', label: 'Eligible cost', num: true, render: function (o) { return usd2(o.eligible_cost_cents); } },
      { key: 'potential_savings_cents', label: 'Potential (100 %)', num: true, render: function (o) { return usd2(o.potential_savings_cents); } },
      { key: 'hypothetical_savings_cents', label: 'Hypothetical (' + pct + ' %)', num: true, render: function (o) { return usd2(o.hypothetical_savings_cents); } },
      { key: 'utilization_class', label: 'Also low utilization', sortValue: function (o) { return o.utilization_class === 'low_utilization' ? 1 : 0; },
        render: function (o) { return o.utilization_class === 'low_utilization' ? statusChip('Yes', 'low') : 'No'; } }
    ];
  }

  // ---------------------------------------------------------------- export
  function exportCsv() {
    var f = state.filters;
    var columns, rows, name;
    if (state.view === 'overview') {
      name = 'spend_filtered';
      rows = model.spendSummary(f).rows;
      columns = [{ key: 'month', label: 'month' }, { key: 'department', label: 'department' }, { key: 'cost_center', label: 'cost_center' },
        { key: 'region', label: 'region' }, { key: 'environment', label: 'environment' }, { key: 'active_servers', label: 'active_servers' },
        { key: 'billed_hours', label: 'billed_hours' }, { key: 'cost_cents', label: 'compute_cost_usd', cents: true }];
    } else if (state.view === 'budget') {
      name = 'budget_vs_actual_filtered';
      rows = model.budgetSummary(f).rows;
      columns = [{ key: 'department', label: 'department' }, { key: 'cost_center', label: 'cost_center' }, { key: 'month', label: 'month' },
        { key: 'budget_cents', label: 'budget_usd', cents: true }, { key: 'actual_cents', label: 'actual_usd', cents: true },
        { key: 'budget_status', label: 'budget_status' }, { key: 'variance_cents', label: 'variance_usd', cents: true },
        { key: 'variance_pct', label: 'variance_pct' }, { key: 'has_no_servers', label: 'has_no_servers' }];
    } else if (state.view === 'utilization') {
      name = 'servers_filtered';
      rows = serverTableRows(model.serversSummary(f).rows);
      columns = ['server_id', 'hostname', 'department', 'environment', 'is_critical', 'instance_type', 'region', 'active_hour_bins',
        'observed_hour_bins', 'running_seconds', 'observed_seconds', 'uptime_hours', 'observed_running_hours', 'metric_coverage',
        'cpu_avg_pct', 'cpu_p95_pct', 'mem_avg_pct'].map(function (k) { return { key: k, label: k }; })
        .concat([{ key: 'cost_cents', label: 'compute_cost_usd', cents: true }, { key: 'utilization_class', label: 'utilization_class' }]);
    } else {
      var sim = model.simulator(f, excludedList(), state.simPct);
      name = 'offhours_simulation_' + sim.pct + 'pct';
      rows = sim.selected;
      columns = [{ key: 'server_id', label: 'server_id' }, { key: 'hostname', label: 'hostname' }, { key: 'department', label: 'department' },
        { key: 'region', label: 'region' }, { key: 'instance_type', label: 'instance_type' }, { key: 'shutdown_window_hours', label: 'shutdown_window_hours' },
        { key: 'eligible_cost_cents', label: 'eligible_cost_usd', cents: true }, { key: 'potential_savings_cents', label: 'potential_savings_usd_at_100pct', cents: true },
        { key: 'hypothetical_savings_cents', label: 'hypothetical_savings_usd_at_' + sim.pct + 'pct', cents: true },
        { key: 'utilization_class', label: 'utilization_class' }];
    }
    var blob = new Blob(['﻿' + M.toCsv(columns, rows)], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'cloud-cost-dashboard_' + name + '_simulated.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
    window.__lastExport = { name: a.download, rows: rows.length };
  }

  // ---------------------------------------------------------------- routing
  var RENDER = { overview: renderOverview, budget: renderBudget, utilization: renderUtilization, simulator: renderSimulator };

  function renderAll(keepPanels) {
    if (keepPanels !== true) closeAllPanels();
    syncFilterControls();
    RENDER[state.view]();
  }

  function setView(view) {
    if (!RENDER[view]) view = 'overview';
    state.view = view;
    document.querySelectorAll('.tabs button').forEach(function (b) {
      var on = b.getAttribute('data-view') === view;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    document.querySelectorAll('.view').forEach(function (v) { v.hidden = v.id !== 'view-' + view; });
    renderAll();
    Object.keys(charts).forEach(function (id) { charts[id].resize(); });
  }

  function init(data) {
    model = M.createModel(data);
    window.__dashboard = { model: model, state: state, renderAll: renderAll, exportCsv: exportCsv };
    document.getElementById('loading').hidden = true;

    buildMulti('departments', model.departments);
    buildMulti('regions', model.regions);
    var month = document.getElementById('f-month');
    month.innerHTML = '<option value="all">All months</option>' + model.months.map(function (m) {
      return '<option value="' + m + '">' + MONTH_LONG[m] + '</option>';
    }).join('');
    month.addEventListener('change', function () { state.filters.month = month.value; renderAll(); });
    var env = document.getElementById('f-environment');
    env.addEventListener('change', function () { state.filters.environment = env.value; renderAll(); });
    document.getElementById('btn-reset').addEventListener('click', function () {
      state.filters = M.emptyFilters();
      state.utilClass = 'all';
      state.criticalOnly = false;
      state.simExcluded = {};
      state.simSearch = '';
      document.getElementById('sim-search').value = '';
      renderAll();
    });
    document.getElementById('btn-export').addEventListener('click', exportCsv);
    document.addEventListener('click', closeAllPanels);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeAllPanels(); });

    document.querySelectorAll('.tabs button').forEach(function (b) {
      b.addEventListener('click', function () { location.hash = b.getAttribute('data-view'); });
    });
    window.addEventListener('hashchange', function () { setView(location.hash.slice(1)); });

    var pct = document.getElementById('sim-pct');
    pct.addEventListener('input', function () { state.simPct = Number(pct.value); renderSimulator(); });
    document.getElementById('sim-search').addEventListener('input', function (e) { state.simSearch = e.target.value; renderSimulator(); });
    document.getElementById('sim-all').addEventListener('click', function () {
      model.simulator(state.filters, [], 0).eligible.forEach(function (o) { delete state.simExcluded[o.server_id]; });
      renderSimulator();
    });
    document.getElementById('sim-none').addEventListener('click', function () {
      model.simulator(state.filters, [], 0).eligible.forEach(function (o) { state.simExcluded[o.server_id] = true; });
      renderSimulator();
    });

    var options = document.getElementById('server-options');
    options.innerHTML = data.servers.map(function (s) {
      return '<option value="' + esc(s.hostname) + ' #' + s.server_id + '"></option>';
    }).join('');
    document.getElementById('server-search').addEventListener('change', function (e) {
      var m = /#(\d+)\s*$/.exec(e.target.value) || /^(\d+)$/.exec(e.target.value.trim());
      var byHost = data.servers.filter(function (s) { return s.hostname === e.target.value.trim(); })[0];
      var id = m ? Number(m[1]) : byHost ? byHost.server_id : null;
      if (id !== null && model.serverDetail(id)) selectServer(id);
    });

    document.getElementById('source-hashes').innerHTML = '<strong>Source files (SHA-256).</strong> ' +
      Object.keys(data.meta.sources).map(function (k) {
        return '<code>' + esc(k) + '</code> ' + data.meta.sources[k].rows + ' rows, ' + esc(data.meta.sources[k].sha256.slice(0, 12)) + '…';
      }).join('; ');

    var resizeTimer = null;
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { if (model) renderAll(); }, 200);
    });

    setView(location.hash.slice(1) || 'overview');
  }

  function start() {
    if (!window.echarts) {
      document.getElementById('loading').textContent = 'The charting library could not be loaded. Check the network connection and reload.';
      return;
    }
    fetch('data/dashboard-data.json', { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(init)
      .catch(function (err) {
        document.getElementById('loading').textContent = 'The data file could not be loaded (' + err.message + ').';
      });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
