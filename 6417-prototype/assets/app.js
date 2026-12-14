/* 6417 原型 - 渲染逻辑（一）：工具 / 导航 / 概览 / 输入① / 输入② */
var fmt = {
  n: function (v, d) {
    if (v === null || v === undefined || v === '') return '—';
    var n = Number(v);
    if (isNaN(n)) return v;
    return n.toLocaleString('en-US', { minimumFractionDigits: d === undefined ? 0 : d, maximumFractionDigits: d === undefined ? 0 : d });
  },
  money: function (v) {
    if (v === null || v === undefined || v === '') return '—';
    var n = Number(v);
    if (Math.abs(n) < 0.005) return '0';
    return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  },
  money2: function (v) {
    if (v === null || v === undefined || v === '') return '—';
    var n = Number(v);
    if (Math.abs(n) < 0.005) return '0.00';
    return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  },
  pct: function (v) {
    if (v === null || v === undefined || v === '' || !isFinite(v)) return '—';
    return (v * 100).toFixed(1) + '%';
  },
  cls: function (v) { return Number(v) < 0 ? 'neg' : ''; },
  wan: function (v) {
    if (v === null || v === undefined || v === '') return '—';
    return (Number(v) / 10000).toFixed(1);
  }
};

function calcBudget(r) {
  var totalQty = r.m.reduce(function (a, b) { return a + (b || 0); }, 0);
  return { totalQty: totalQty, totalAmt: totalQty * r.price };
}

function calcCompare(r) {
  var dQty = (r.aQty || 0) - (r.bQty || 0);
  var dAmt = (r.aAmt || 0) - (r.bAmt || 0);
  var rate = (r.bQty && r.bQty !== 0) ? (r.aQty || 0) / r.bQty : null;
  var aPrice = (r.aQty && r.aQty !== 0) ? (r.aAmt || 0) / r.aQty : null;
  var qtyVar = (aPrice !== null) ? dQty * r.price : null;
  var priceVar = (aPrice !== null) ? (r.aQty || 0) * (aPrice - r.price) : null;
  return { dQty: dQty, dAmt: dAmt, rate: rate, aPrice: aPrice, qtyVar: qtyVar, priceVar: priceVar };
}

/* 口径对齐原 Excel */
function timeCompare(bFirst, aFirst) {
  if (bFirst === null || bFirst === undefined) return { t: '—', c: 'gray' };
  if (aFirst === null || aFirst === undefined) return { t: '无实际发生', c: 'gray' };
  var d = aFirst - bFirst;
  if (d === 0) return { t: 'A. 月份一致', c: 'green' };
  if (d < 0) return { t: '提前 ' + (-d) + ' 月', c: 'amber' };
  return { t: '延后 ' + d + ' 月', c: 'red' };
}

function qtyCompare(r) {
  var b = r.bQty || 0, a = r.aQty || 0;
  if (b === 0 && a === 0) return { t: '无预算无实际', c: 'gray' };
  if (b === 0 && a !== 0) return { t: 'E. 預算外增加 ' + Math.abs(a), c: 'red' };
  if (b !== 0 && a === 0) return { t: 'B. 有預算未執行 ' + Math.abs(b), c: 'amber' };
  if (b === a) return { t: 'A. 數量一致', c: 'green' };
  return { t: 'D. 增加/減少 領用、退還 ' + Math.abs(a - b), c: 'amber' };
}

function summaryText(r) {
  var b = r.bQty || 0, a = r.aQty || 0;
  if (b !== 0 && a === 0) return { t: 'A. 全年未執行', c: 'amber' };
  if (b === 0 && a !== 0) return { t: 'B. 預算外增加', c: 'red' };
  var c = calcCompare(r);
  if (c.qtyVar === null || c.priceVar === null) return { t: '—', c: 'gray' };
  if (Math.abs(c.priceVar) > Math.abs(c.qtyVar)) return { t: 'C. 時間與數量一致，單價差異', c: 'amber' };
  if (Math.abs(c.qtyVar) > 0.5) return { t: 'D. 數量差異', c: 'amber' };
  return { t: 'E. 完全一致', c: 'green' };
}

/* ==================== 页面切换 ==================== */
var PAGE_META = {
  dashboard: { title: '概览', crumb: '首页 / 概览' },
  budget:    { title: '输入① 年度预算', crumb: '数据输入 / 年度预算（每年一次）' },
  detail:    { title: '输入② 月度实际明细', crumb: '数据输入 / 月度明细（每月一次）' },
  actual:    { title: '输出① 實際月度執行', crumb: '系统产出 / 實際月度執行' },
  estimate:  { title: '输出② 預算月度及逐月推估', crumb: '系统产出 / 預算月度及逐月推估' },
  compare:   { title: '输出③ 預算執行比對表', crumb: '系统产出 / 預算執行比對表' },
  cost:      { title: '输出④ 費用比較', crumb: '系统产出 / 費用比較' },
  rules:     { title: '配置 · 物料分类与客户别名', crumb: '配置 / 主数据规则' },
  req:       { title: '需求确认清单', crumb: '需求评审 / 待确认事项' }
};

function goto(pageId) {
  var pages = document.querySelectorAll('.page');
  for (var i = 0; i < pages.length; i++) pages[i].classList.remove('active');
  var target = document.getElementById('page-' + pageId);
  if (target) target.classList.add('active');

  var links = document.querySelectorAll('.topnav a');
  for (var j = 0; j < links.length; j++) {
    links[j].classList.toggle('active', links[j].getAttribute('data-page') === pageId);
  }
  var meta = PAGE_META[pageId] || {};
  var t = document.getElementById('pageTitle');
  var c = document.getElementById('pageCrumb');
  if (t) t.textContent = meta.title || '';
  if (c) c.textContent = meta.crumb || '';
  window.scrollTo(0, 0);
}

/* ==================== 概览 ==================== */
function renderDashboard() {
  var kpis = [
    { label: '年度预算总额', value: fmt.wan(FACTS.budgetTotal), unit: '万元', foot: FACTS.budgetRows + ' 个预算编号 · ' + FACTS.budgetProjects + ' 个项目', cls: '' },
    { label: '月度明细（4–11月）', value: fmt.n(FACTS.detailRows), unit: '行', foot: FACTS.detailMonths + ' 个月 · ' + FACTS.detailOrders + ' 个项目 · 凭证行级', cls: '' },
    { label: '实际净额', value: fmt.wan(FACTS.detailNetAmt), unit: '万元', foot: '領用 ' + fmt.wan(FACTS.detailUsage) + ' / 退還 ' + fmt.wan(FACTS.detailReturn) + ' 万', cls: '' },
    { label: '实际月度执行行数', value: fmt.n(FACTS.actualAggRows), unit: '行', foot: '由明细自动聚合，' + FACTS.actualAggGroups + ' 个业务组', cls: '' },
    { label: '對應預算編號 已匹配', value: FACTS.actualMatched, unit: '/ 1218', foot: '需预算负责人每月手工填写', cls: 'neg' },
    { label: '比对表差异原因已填', value: FACTS.compareReasonFilled, unit: '/ 1271', foot: '人工字段从未使用', cls: 'neg' }
  ];
  var html = '';
  for (var i = 0; i < kpis.length; i++) {
    var k = kpis[i];
    html += '<div class="kpi"><div class="label">' + k.label + '</div>' +
      '<div class="value ' + k.cls + '">' + k.value + '<span class="unit">' + k.unit + '</span></div>' +
      '<div class="foot">' + k.foot + '</div></div>';
  }
  document.getElementById('dashKpi').innerHTML = html;

  // 数据流图（用纯 HTML 排版）
  var flow = [
    { t: '输入①', n: '年度预算', d: '預算明細结构', v: '263 个预算编号', freq: '每年 1 次', c: 'blue' },
    { t: '输入②', n: '月度实际明细', d: 'SAP 凭证明细', v: '13,203 行 / 8 个月', freq: '每月 1 次', c: 'blue' }
  ];
  var outs = [
    { t: '输出①', n: '實際月度執行', d: '输入② 聚合', v: '1,218 行', c: 'green' },
    { t: '输出②', n: '預算月度及逐月推估', d: '输入① 展开 + 人工推估', v: '240 行预算 + 推估版本', c: 'green' },
    { t: '输出③', n: '預算執行比對表', d: '输出② + 输出①', v: '1,271 行', c: 'green' },
    { t: '输出④', n: '費用比較', d: '预算 + 推估 + 实际 加总', v: '74 行（客户×部门）', c: 'green' }
  ];
  var fh = '<div class="flow">';
  fh += '<div class="flow-col"><div class="flow-h">数据输入</div>';
  flow.forEach(function (x) {
    fh += '<div class="flow-card in"><div class="fr"><span class="tag ' + x.c + '">' + x.t + '</span><span class="freq">' + x.freq + '</span></div>' +
      '<strong>' + x.n + '</strong><div class="small muted">' + x.d + '</div><div class="fv">' + x.v + '</div></div>';
  });
  fh += '</div><div class="flow-arrow">→</div><div class="flow-col"><div class="flow-h">系统产出</div>';
  outs.forEach(function (x) {
    fh += '<div class="flow-card out"><div class="fr"><span class="tag ' + x.c + '">' + x.t + '</span></div>' +
      '<strong>' + x.n + '</strong><div class="small muted">' + x.d + '</div><div class="fv">' + x.v + '</div></div>';
  });
  fh += '</div></div>';
  document.getElementById('dashFlow').innerHTML = fh;

  // 客户别汇总
  var byCust = {};
  COST_COMPARE.forEach(function (r) {
    if (!byCust[r.cust]) byCust[r.cust] = { b: 0, e: 0, a: 0 };
    byCust[r.cust].b += r.b; byCust[r.cust].e += r.e; byCust[r.cust].a += r.a;
  });
  var rows = '';
  Object.keys(byCust).forEach(function (c) {
    var o = byCust[c];
    var full = o.a + o.e;
    var dev = o.b !== 0 ? (full - o.b) / Math.abs(o.b) : null;
    rows += '<tr><td><strong>' + c + '</strong></td>' +
      '<td class="num">' + fmt.money(o.b) + '</td>' +
      '<td class="num">' + fmt.money(o.a) + '</td>' +
      '<td class="num">' + fmt.money(o.e) + '</td>' +
      '<td class="num">' + fmt.money(full) + '</td>' +
      '<td>' + (dev === null ? '<span class="tag gray">无预算</span>' :
        '<span class="tag ' + (Math.abs(dev) > 0.3 ? 'red' : Math.abs(dev) > 0.1 ? 'amber' : 'green') + '">' + (dev * 100).toFixed(0) + '%</span>') + '</td></tr>';
  });
  document.getElementById('dashCustBody').innerHTML = rows;

  // 关键发现
  var risks = [
    { lv: 'ok', t: '输入② → 输出① 的聚合逻辑已完全验证', d: '用 8 个维度（類別+年+月+ProjectCode+部門+MG+MT+CUST）聚合 13,203 行明细，得到 1,218 行，总金额 4,792,591.25、按月、按类别与原表 100% 吻合。' },
    { lv: 'bad', t: '對應預算編號 0/1218 已填', d: '这一列靠预算负责人每月手工填。它是输出③④ 的唯一关联键，不填则比对与费用比较无法产出。需要确认由谁填、何时填、未填是否阻断。' },
    { lv: 'bad', t: '实际数据的 ProjectName 全为空', d: '1218 行的 ProjectName 全是空的，因为明细只有 Order（项目编码）。需系统按 ProjectCode 从年度预算自动带出。' },
    { lv: 'warn', t: '物料分类 21 种需靠规则判定', d: 'TUM1 恒为 Unit；TUM2 需按 Material Description 关键词判 20 种类型。规则表见「配置」页，需确认由谁维护、误判如何纠正。' },
    { lv: 'warn', t: '现有工作簿内各 sheet 互相对不上', d: '推估表 275 行的预算展开列与预算明细展开（240 行）仅 1 行一致；費用比較预算合计 1,041 万 vs 预算明细 710 万。说明这些 sheet 是不同版本预算的快照，不能当验收基准。' }
  ];
  var rh = '';
  risks.forEach(function (r) {
    rh += '<div class="note ' + r.lv + '"><span class="ni">' + (r.lv === 'ok' ? '✓' : '!') + '</span><div><strong>' + r.t + '</strong><br>' + r.d + '</div></div>';
  });
  document.getElementById('dashRisk').innerHTML = rh;
}

/* ==================== 输入① 年度预算 ==================== */
var budgetFilter = { cust: '', cat: '', dept: '', cg: '', kw: '' };

function renderBudget() {
  var list = BUDGET_ROWS.filter(function (r) {
    if (budgetFilter.cust && r.cust !== budgetFilter.cust) return false;
    if (budgetFilter.cat && r.cat !== budgetFilter.cat) return false;
    if (budgetFilter.dept && r.dept !== budgetFilter.dept) return false;
    if (budgetFilter.cg && r.cg !== budgetFilter.cg) return false;
    if (budgetFilter.kw) {
      var k = budgetFilter.kw.toLowerCase();
      if ((r.no + r.pcode + r.pname + r.owner).toLowerCase().indexOf(k) < 0) return false;
    }
    return true;
  });

  var html = '';
  list.forEach(function (r) {
    var c = calcBudget(r);
    var nz = r.m.map(function (v, i) { return v ? MONTHS[i] + ':' + v : ''; }).filter(Boolean).join('  ');
    html += '<tr>' +
      '<td><span class="mono">' + r.no + '</span></td>' +
      '<td><span class="tag ' + (r.cat === '領用' ? 'blue' : 'amber') + '">' + r.cat + '</span></td>' +
      '<td class="mono">' + r.dept + '</td>' +
      '<td>' + r.owner + '</td>' +
      '<td>' + r.mg + ' / ' + r.mt + '</td>' +
      '<td>' + r.cust + '</td>' +
      '<td><span class="tag gray">' + r.cg + '</span></td>' +
      '<td class="mono">' + r.pcode + '</td>' +
      '<td title="' + r.pname + '">' + (r.pname.length > 24 ? r.pname.slice(0, 24) + '…' : r.pname) + '</td>' +
      '<td class="num">' + fmt.n(r.price, 2) + '</td>' +
      '<td class="num">' + c.totalQty + '</td>' +
      '<td class="num ' + fmt.cls(c.totalAmt) + '">' + fmt.money(c.totalAmt) + '</td>' +
      '<td class="small muted" style="max-width:190px;overflow:hidden;text-overflow:ellipsis" title="' + nz + '">' + (nz || '全年 0') + '</td>' +
      '<td>' + (r.note ? '<span class="tag amber">' + r.note + '</span>' : '—') + '</td>' +
      '<td><button class="btn sm" onclick="alert(\'原型演示：编辑预算行 ' + r.no + '\')">编辑</button></td>' +
      '</tr>';
  });
  document.getElementById('budgetBody').innerHTML = html || '<tr><td colspan="15" class="center muted" style="padding:30px">无匹配数据</td></tr>';

  var tb = 0, tq = 0;
  list.forEach(function (r) { var c = calcBudget(r); tb += c.totalAmt; tq += c.totalQty; });
  document.getElementById('budgetSum').innerHTML = '共 <strong>' + list.length + '</strong> 行 · 总数量 <strong>' + tq + '</strong> · 总金额 <strong>' + fmt.money2(tb) + '</strong> CNY';
}

/* ==================== 输入② 月度实际明细 ==================== */
function renderDetail() {
  var html = '';
  DETAIL_ROWS.forEach(function (r) {
    var isReturn = r.gl === '6417RC';
    html += '<tr>' +
      '<td class="mono">' + r.date + '</td>' +
      '<td><span class="tag ' + (isReturn ? 'amber' : 'blue') + '">' + r.gl + '</span></td>' +
      '<td class="num">' + r.qty + '</td>' +
      '<td class="num ' + fmt.cls(r.cny) + '">' + fmt.money2(r.cny) + '</td>' +
      '<td class="mono">' + r.loc + '</td>' +
      '<td class="mono">' + r.mat + '</td>' +
      '<td title="' + r.desc + '">' + (r.desc.length > 30 ? r.desc.slice(0, 30) + '…' : r.desc) + '</td>' +
      '<td class="mono">' + r.order + '</td>' +
      '<td class="mono">' + r.cc + '</td>' +
      '<td class="mono">' + r.pca + '</td>' +
      '<td class="mono small">' + r.doc + '</td>' +
      '<td class="num small">' + r.line + '</td>' +
      '<td><span class="tag gray">' + r.mvt + '</span></td>' +
      '</tr>';
  });
  document.getElementById('detailBody').innerHTML = html;
  document.getElementById('detailSum').innerHTML = '样例展示 13 行，真实文件共 <strong>' + fmt.n(FACTS.detailRows) + '</strong> 行 / 8 个月 · 领用 7,010 行 · 退还 6,193 行';
}
