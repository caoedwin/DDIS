/* 6417 原型 - 渲染逻辑（一）：工具 / 导航 / 概览 / 输入① / 输入② / 机种同步 */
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
  var dQty = (r.dQty !== undefined && r.dQty !== null) ? r.dQty : ((r.aQty || 0) - (r.bQty || 0));
  var dAmt = (r.dAmt !== undefined && r.dAmt !== null) ? r.dAmt : ((r.aAmt || 0) - (r.bAmt || 0));
  var rate = (r.bQty && r.bQty !== 0) ? (r.aQty || 0) / r.bQty : null;
  var aPrice = (r.aQty && r.aQty !== 0) ? (r.aAmt || 0) / r.aQty : null;
  var qtyVar = r.qtyVar === null ? dQty * r.price : r.qtyVar;
  var priceVar = r.priceVar === null ? ((aPrice !== null) ? (r.aQty || 0) * (aPrice - r.price) : null) : r.priceVar;
  return { dQty: dQty, dAmt: dAmt, rate: rate, aPrice: aPrice, qtyVar: qtyVar, priceVar: priceVar };
}

/* ==== 枚举：对比_时间（参考图 A/B/C） ==== */
function timeCompare(r) {
  if (r.bFirst === null || r.bFirst === undefined) return { t: '', c: 'gray' };
  if (r.aFirst === null || r.aFirst === undefined) return { t: '', c: 'gray' };
  var d = r.aFirst - r.bFirst;
  if (d === 0) return { t: 'A. 月份一致', c: 'green' };
  if (d < 0) return { t: 'B. 時間提前 ' + (-d) + ' 月', c: 'amber' };
  return { t: 'C. 時間延後 ' + d + ' 月', c: 'red' };
}

/* ==== 枚举：对比_数量（参考图 A/B/C/D） ==== */
function qtyCompare(r) {
  var b = r.bQty || 0, a = r.aQty || 0;
  if (b === 0 && a === 0) return { t: '', c: 'gray' };
  if (b === 0 && a !== 0) return { t: 'C. 預算外增加領用/退還 ' + Math.abs(a), c: 'red' };
  if (b !== 0 && a === 0) return { t: 'B. 有預算未執行 ' + Math.abs(b), c: 'amber' };
  if (b === a) return { t: 'A. 數量一致', c: 'green' };
  return { t: 'D. 增加/減少 領用、退還 ' + Math.abs(a - b), c: 'amber' };
}

/* ==== 枚举：对比_汇总说明（参考图 A/B/C/D，优先级从上到下） ==== */
function summaryText(r) {
  var b = r.bQty || 0, a = r.aQty || 0;
  if (b !== 0 && a === 0) return { t: 'A. 全年未執行', c: 'amber' };
  if (b === 0 && a !== 0) return { t: 'B. 預算外增加', c: 'red' };
  if (r.bFirst !== null && r.bFirst !== undefined && r.aFirst !== null && r.aFirst !== undefined && r.bFirst !== r.aFirst) {
    var d = r.aFirst - r.bFirst;
    return { t: 'D. ' + (d > 0 ? '推遲 ' : '提前 ') + Math.abs(d) + ' 月', c: 'amber' };
  }
  if (b === a) return { t: 'C. 時間與數量一致，單價差異', c: 'green' };
  return { t: 'C. 時間一致，數量差異', c: 'amber' };
}

/* ==================== 页面切换 ==================== */
var PAGE_META = {
  dashboard: { title: '概览', crumb: '首页 / 概览' },
  budget:    { title: '输入① 年度预算', crumb: '数据输入 / 年度预算（首年 Excel，之后手动录入）' },
  detail:    { title: '输入② 月度实际明细', crumb: '数据输入 / 月度明细（每月一次，整月替换）' },
  actual:    { title: '输出① 實際月度執行', crumb: '系统产出 / 實際月度執行' },
  estimate:  { title: '输出② 預算月度及逐月推估', crumb: '系统产出 / 預算月度及逐月推估' },
  compare:   { title: '输出③ 預算執行比對表', crumb: '系统产出 / 預算執行比對表' },
  cost:      { title: '输出④ 費用比較', crumb: '系统产出 / 費用比較' },
  machines:  { title: '机种与 Phase 同步', crumb: '基础数据 / 机种 API 同步' },
  config:    { title: '配置', crumb: '配置 / 编码规则 · 物料分类 · 客户别名 · 部门厂区' },
  req:       { title: '需求确认清单', crumb: '需求评审 / 已答复与待确认' }
};

/* 内部评审页不对外展示，直接访问时回落到年度预算 */
var HIDDEN_PAGES = ['dashboard', 'req'];

function goto(pageId) {
  if (HIDDEN_PAGES.indexOf(pageId) >= 0) pageId = 'budget';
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
    { label: '比对表 预算金额', value: fmt.wan(FACTS.budgetAmt), unit: '万元', foot: FACTS.compareRows + ' 行 · 源自 ' + FACTS.budgetRows + ' 个预算编码', cls: '' },
    { label: '比对表 实际金额', value: fmt.wan(FACTS.actualAmt), unit: '万元', foot: '明细 ' + fmt.n(FACTS.detailRows) + ' 行聚合', cls: 'neg' },
    { label: '比对表 推估金额', value: fmt.wan(FACTS.estAmt), unit: '万元', foot: '剩余月份推估加总', cls: 'neg' },
    { label: '全年未执行', value: COMPARE_STATS.sum.A, unit: '/ ' + COMPARE_STATS.rows + ' 行', foot: '占 55%，实际执行不足 9%', cls: 'wn' },
    { label: '差异原因已填', value: COMPARE_STATS.reasonFilled, unit: '/ ' + COMPARE_STATS.rows, foot: '差异原因 / 原因说明 / 改进措施 三列全空', cls: 'neg' },
    { label: 'CUST 为空的比对行', value: COMPARE_STATS.custBlank, unit: '/ ' + COMPARE_STATS.rows, foot: '客户归属只能靠部门推导', cls: 'neg' }
  ];
  var html = '';
  for (var i = 0; i < kpis.length; i++) {
    var k = kpis[i];
    html += '<div class="kpi"><div class="label">' + k.label + '</div>' +
      '<div class="value ' + k.cls + '">' + k.value + '<span class="unit">' + k.unit + '</span></div>' +
      '<div class="foot">' + k.foot + '</div></div>';
  }
  document.getElementById('dashKpi').innerHTML = html;

  var flowIn = [
    { t: '输入①', n: '年度预算', d: '首年 Excel 上传 / 之后手动录入', v: '263 个预算编号', freq: '每年 1 次', c: 'blue' },
    { t: '基础', n: '机种与 Phase', d: '机种 API 同步（不可手写）', v: '10 个机种 · 24 个 Phase', freq: '每日同步', c: 'amber' },
    { t: '基础', n: '部门与客户', d: 'DDIS PersonalInfo.Departments', v: '6 个部门 · 含厂区', freq: '按需同步', c: 'amber' },
    { t: '输入②', n: '月度实际明细', d: 'SAP 凭证 · 整月替换', v: '13,203 行 / 8 个月', freq: '每月 1 次', c: 'blue' }
  ];
  var outs = [
    { t: '输出①', n: '實際月度執行', d: '输入② 聚合 + 人工挂预算编号', v: '1,218 行', c: 'green' },
    { t: '输出②', n: '預算月度及逐月推估', d: '输入① 展开 + 人工推估版本', v: '240 行 + 版本', c: 'green' },
    { t: '输出③', n: '預算執行比對表', d: '输出② + 输出①', v: '1,271 行', c: 'green' },
    { t: '输出④', n: '費用比較', d: '预算 + 推估 + 实际 加总', v: '74 行（客户×部门）', c: 'green' }
  ];
  var fh = '<div class="flow"><div class="flow-col"><div class="flow-h">数据来源</div>';
  flowIn.forEach(function (x) {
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

  var byCust = {};
  COST_ROWS.forEach(function (r) {
    if (r.dept === 'Total') return;
    if (!byCust[r.cust]) byCust[r.cust] = { b: 0, e: 0, a: 0 };
    byCust[r.cust].b += r.b; byCust[r.cust].e += r.e; byCust[r.cust].a += r.a;
  });
  var rows = '';
  Object.keys(byCust).forEach(function (c) {
    var o = byCust[c], full = o.a + o.e;
    var dev = o.b !== 0 ? (full - o.b) / Math.abs(o.b) : null;
    rows += '<tr><td><strong>' + c + '</strong></td>' +
      '<td class="num">' + fmt.money(o.b) + '</td><td class="num">' + fmt.money(o.a) + '</td>' +
      '<td class="num">' + fmt.money(o.e) + '</td><td class="num">' + fmt.money(full) + '</td>' +
      '<td>' + (dev === null ? '<span class="tag gray">无预算</span>' :
        '<span class="tag ' + (Math.abs(dev) > 0.3 ? 'red' : Math.abs(dev) > 0.1 ? 'amber' : 'green') + '">' + (dev * 100).toFixed(0) + '%</span>') + '</td></tr>';
  });
  document.getElementById('dashCustBody').innerHTML = rows;

  var risks = [
    { lv: 'ok', t: '输入② → 输出① 的聚合逻辑已验证', d: '13,203 行明细按 8 维度聚合得 1,218 行，总金额 4,792,591.25、按月、按类别与原表 100% 吻合。' },
    { lv: 'ok', t: 'Q1–Q9 已由业务方答复', d: '预算负责人填写与关账约束、22 条物料规则、推估不自动归零、T99WS 预算侧补登、料件一起比对、月份边界、自然年、验收基准、整月替换 — 均已在原型中落实。' },
    { lv: 'bad', t: '预算编码格式变更，历史数据需迁移', d: '由 B2026-0001 改为 N-2026-KMU0BQAAA0-001，263 条历史编码需批量生成新码。建议保留「原编码」列供追溯。' },
    { lv: 'warn', t: '机种 API 规格待定', d: '机种下拉不可手写、Phase 时间变更要自动迁移月份。但接口地址、鉴权、Phase 名称集合、以及一行预算对应多个 Phase 的拆分规则尚未确定（Q12）。' },
    { lv: 'warn', t: '部门与客户的对应是否唯一待确认', d: 'DDIS Departments.Customer 是单值字段，但 KMU0BQABC0 同时有 C38NB 与 C38AIO 的发生额（Q11）。' }
  ];
  var rh = '';
  risks.forEach(function (r) {
    rh += '<div class="note ' + r.lv + '"><span class="ni">' + (r.lv === 'ok' ? '✓' : '!') + '</span><div><strong>' + r.t + '</strong><br>' + r.d + '</div></div>';
  });
  document.getElementById('dashRisk').innerHTML = rh;
}

/* ==================== 输入① 年度预算 ==================== */
var budgetFilter = { cust: '', cat: '', dept: '', cg: '', model: '', kw: '' };

function renderBudget() {
  var list = BUDGET_ROWS.filter(function (r) {
    if (budgetFilter.cust && r.cust !== budgetFilter.cust) return false;
    if (budgetFilter.cat && r.cat !== budgetFilter.cat) return false;
    if (budgetFilter.dept && r.dept !== budgetFilter.dept) return false;
    if (budgetFilter.cg && r.cg !== budgetFilter.cg) return false;
    if (budgetFilter.model && modelOf(r) !== budgetFilter.model) return false;
    if (budgetFilter.kw) {
      var k = budgetFilter.kw.toLowerCase();
      if ((r.no + r.pcode + r.pname + r.owner + modelOf(r)).toLowerCase().indexOf(k) < 0) return false;
    }
    return true;
  });

  /* 月份表头：Jan…Dec 一组数量 + 一组金额（预算内 / 预算外共用） */
  document.getElementById('budgetMonthHead').innerHTML = budgetMonthHeadHtml();
  document.getElementById('budgetOutMonthHead').innerHTML = budgetMonthHeadHtml();

  var html = '';
  list.forEach(function (r) { html += budgetRowHtml(r, true); });
  document.getElementById('budgetBody').innerHTML = html ||
    '<tr><td colspan="38" class="center muted" style="padding:30px">无匹配数据</td></tr>';

  var tb = 0, tq = 0;
  list.forEach(function (r) { var cb = calcBudget(r); tb += cb.totalAmt; tq += cb.totalQty; });
  document.getElementById('budgetSum').innerHTML = '共 <strong>' + list.length + '</strong> 行 · 总数量 <strong>' + tq + '</strong> · 总金额 <strong>' + fmt.money2(tb) + '</strong> CNY';

  /* 预算外：列结构与预算内完全一致，同样可编辑 */
  var oh = '';
  BUDGET_OUT_ROWS.forEach(function (r) { oh += budgetRowHtml(r, true); });
  document.getElementById('budgetOutBody').innerHTML = oh ||
    '<tr><td colspan="38" class="center muted" style="padding:26px">暂无预算外登记</td></tr>';
}

/* 月份表头单元格：仅 12 数量 + 12 金额（總數量已在第一行用 rowspan 占位，此处不可重复） */
function budgetMonthHeadHtml() {
  var mh = '';
  MONTHS.forEach(function (mm) { mh += '<th class="num grp-qty">' + mm + '</th>'; });
  MONTHS.forEach(function (mm) { mh += '<th class="num grp-amt">' + mm + '</th>'; });
  return mh;
}

/* 单行渲染：预算内 allowEdit = true（带编辑按钮），预算外 false（只读、无编辑） */
function budgetRowHtml(r, allowEdit) {
  var cb = calcBudget(r);
  var h = '<tr>' +
    '<td class="sticky-col"><span class="code">' + r.no + '</span></td>' +
    '<td><span class="tag ' + (r.cat === '領用' ? 'blue' : 'amber') + '">' + r.cat + '</span></td>' +
    '<td class="mono">' + r.dept + '</td>' +
    '<td>' + r.owner + '</td>' +
    '<td><span class="tag blue">' + r.mg + '</span></td>' +
    '<td>' + r.mt + '</td>' +
    '<td class="mono">' + r.cust + '</td>' +
    '<td>' + r.cg + '</td>' +
    '<td class="mono">' + r.pcode + '</td>' +
    '<td title="' + r.pname + '">' + (r.pname.length > 26 ? r.pname.slice(0, 26) + '…' : r.pname) + '</td>' +
    '<td class="num">' + fmt.n(r.price, 2) + '</td>';

  r.m.forEach(function (q) {
    h += '<td class="num' + (q ? '' : ' muted') + '">' + (q || 0) + '</td>';
  });
  h += '<td class="num grp-total"><strong>' + cb.totalQty + '</strong></td>';
  r.m.forEach(function (q) {
    h += '<td class="num' + (q ? '' : ' muted') + '">' + (q ? fmt.money2(q * r.price) : '0.00') + '</td>';
  });

  h += '<td>' + (r.note ? '<span class="tag amber">' + r.note + '</span>' : '—') + '</td>';
  if (allowEdit) {
    h += '<td class="sticky-right"><button class="btn sm" onclick="openBudgetModal(\'' + r.no + '\')">编辑</button></td>';
  }
  return h + '</tr>';
}

/* ==================== 输入② 月度明细 ==================== */
function renderDetail() {
  var html = '';
  DETAIL_ROWS.forEach(function (r) {
    var isReturn = r.gl === '6417RC';
    html += '<tr>' +
      '<td class="mono">' + r.plnt + '</td>' +
      '<td class="mono">' + r.newPlnt + '</td>' +
      '<td class="num">' + r.mvt + '</td>' +
      '<td class="mono">' + r.date + '</td>' +
      '<td class="mono">' + r.loc + '</td>' +
      '<td class="mono">' + r.mat + '</td>' +
      '<td class="num">' + r.qty + '</td>' +
      '<td><span class="tag ' + (isReturn ? 'amber' : 'blue') + '">' + r.gl + '</span></td>' +
      '<td class="mono">' + r.order + '</td>' +
      '<td class="small">' + r.htext + '</td>' +
      '<td class="small muted" title="' + r.itext + '">' + (r.itext.length > 26 ? r.itext.slice(0, 26) + '…' : r.itext) + '</td>' +
      '<td class="mono">' + r.cc + '</td>' +
      '<td class="mono small">' + r.ref + '</td>' +
      '<td title="' + r.desc + '">' + (r.desc.length > 30 ? r.desc.slice(0, 30) + '…' : r.desc) + '</td>' +
      '<td class="mono">' + r.std + '</td>' +
      '<td class="mono small">' + r.zbw2 + '</td>' +
      '<td class="num muted">' + fmt.money2(r.usd) + '</td>' +
      '<td class="num ' + fmt.cls(r.cny) + '">' + fmt.money2(r.cny) + '</td>' +
      '<td class="mono">' + r.pca + '</td>' +
      '<td class="mono small">' + r.doc + '</td>' +
      '<td class="num small">' + r.line + '</td>' +
      '<td><span class="tag ' + (isReturn ? 'amber' : 'blue') + '">' + r.attr + '</span></td>' +
      '</tr>';
  });
  document.getElementById('detailBody').innerHTML = html;
  document.getElementById('detailSum').innerHTML = '样例 <strong>' + DETAIL_ROWS.length + '</strong> 行 / <strong>22</strong> 列（SAP 原样）· 真实文件 <strong>' + fmt.n(FACTS.detailRows) + '</strong> 行 / 8 个月';
}

/* ==================== 机种与 Phase 同步 ==================== */
function renderMachines() {
  var html = '';
  MACHINES.forEach(function (m) {
    var phs = m.phases.map(function (p) {
      return '<span class="phase-chip">' + p.phase + ' <b>' + p.month + '月</b> · ' + p.qty + '台</span>';
    }).join(' ');
    var total = m.phases.reduce(function (a, p) { return a + p.qty; }, 0);
    html += '<tr>' +
      '<td><strong>' + m.model + '</strong></td>' +
      '<td class="mono">' + m.pcode + '</td>' +
      '<td>' + m.cust + '</td>' +
      '<td>' + m.owner + '</td>' +
      '<td>' + phs + '</td>' +
      '<td class="num">' + total + '</td>' +
      '<td><span class="tag green">已同步</span></td>' +
      '</tr>';
  });
  document.getElementById('machineBody').innerHTML = html;

  var ch = '';
  PHASE_CHANGES.forEach(function (c) {
    var mv = (c.from && c.to) ? ('<span class="tag amber">' + c.from + ' 月 → ' + c.to + ' 月</span>') : '<span class="tag gray">无变更</span>';
    ch += '<tr><td class="small mono">' + c.at + '</td>' +
      '<td>' + c.model + '</td><td>' + c.phase + '</td>' +
      '<td>' + mv + '</td>' +
      '<td class="num">' + (c.qty === null ? '—' : c.qty) + '</td>' +
      '<td class="num">' + c.affected + '</td>' +
      '<td class="small">' + (c.done ? '<span class="tag green">✓</span> ' : '') + c.action + '</td></tr>';
  });
  document.getElementById('phaseChangeBody').innerHTML = ch;
}

/* ==================== 新增/编辑预算弹窗 ====================
 * 第一期：机种 / Phase / 月份 / 数量 全部手动输入（不做机种下拉）
 * 第二期：机种改为机种 API 下拉，并同步 Phase 时间（月份、数量只读）
 * ============================================================ */
/* ============================================================
 * 预算负责人：账号池穿梭框（多选）
 * 显示格式「英文名（账号）」；Excel 只有英文名时按英文名匹配账号
 * ============================================================ */
var tfPicked = [];   // 已选 account 列表

function userByAccount(acc) {
  return USERS.filter(function (u) { return u.account === acc; })[0];
}
function userLabel(u) { return u.en + '（' + u.account + '）'; }

/* 按英文名匹配账号：忽略大小写、空格、下划线、点 */
function normName(s) {
  return String(s || '').toLowerCase().replace(/[\s_\.\-]/g, '');
}
function matchOwnerAccount(name) {
  var n = normName(name);
  if (!n) return null;
  var hit = USERS.filter(function (u) { return normName(u.en) === n; })[0];
  if (hit) return hit.account;
  /* 退化：允许部分匹配（如 «Mei.Bruce» 与 «Bruce_Mei» 这类顺序差异） */
  var parts = n.split('').sort().join('');
  var fuzzy = USERS.filter(function (u) { return normName(u.en).split('').sort().join('') === parts; })[0];
  return fuzzy ? fuzzy.account : null;
}

/* 负责人字段的存储：owners = [account...]，owner = 显示串 */
function ownersDisplay(list) {
  return (list || []).map(function (acc) {
    var u = userByAccount(acc);
    return u ? u.en : acc;
  }).join('、');
}

function setPickedOwners(accList) {
  tfPicked = (accList || []).filter(function (a) { return userByAccount(a); });
  renderTf();
}

function renderTf() {
  var kw = normName(document.getElementById('tfSearch').value);
  var left = USERS.filter(function (u) {
    if (tfPicked.indexOf(u.account) >= 0) return false;
    if (!kw) return true;
    return normName(u.en).indexOf(kw) >= 0 ||
      normName(u.account).indexOf(kw) >= 0 ||
      normName(u.cn).indexOf(kw) >= 0;
  });
  var lh = left.length ? left.map(function (u) {
    return '<div class="tf-item" onclick="tfPick(\'' + u.account + '\')">' +
      '<span>' + u.en + '</span><span class="acc">' + u.account + '</span></div>';
  }).join('') : '<div class="tf-empty">无匹配账号</div>';
  document.getElementById('tfLeft').innerHTML = lh;

  var rh = tfPicked.length ? tfPicked.map(function (acc) {
    var u = userByAccount(acc);
    return '<div class="tf-item on" onclick="tfUnpick(\'' + acc + '\')">' +
      '<span>' + u.en + '</span><span class="acc">' + acc + '</span></div>';
  }).join('') : '<div class="tf-empty">尚未选择</div>';
  document.getElementById('tfRight').innerHTML = rh;

  document.getElementById('tfLeftN').textContent = left.length;
  document.getElementById('tfRightN').textContent = tfPicked.length;
}

function tfPick(acc) {
  if (tfPicked.indexOf(acc) < 0) tfPicked.push(acc);
  renderTf();
}
function tfUnpick(acc) {
  tfPicked = tfPicked.filter(function (a) { return a !== acc; });
  renderTf();
}
function tfMove(dir) {
  /* 点击式已直接移动，此处保留按钮以兼容习惯操作：把左侧第一个加入 / 移除最后一个 */
  if (dir === 'right') {
    var first = document.getElementById('tfLeft').querySelector('.tf-item');
    if (first) first.click();
  } else {
    var last = document.getElementById('tfRight').querySelector('.tf-item');
    if (last) last.click();
  }
}
function tfClear() { tfPicked = []; renderTf(); }

/* ============================================================
 * Excel 上传负责人自动匹配（Excel 只有英文名）
 * ============================================================ */
var UPLOAD_OWNER_CASES = ['Bruce_Mei', 'Mei.Bruce', 'Mei. Bruce', 'Lilith_Yao', 'Unknown_Person'];

function simulateOwnerMatch() {
  var ok = [], miss = [];
  UPLOAD_OWNER_CASES.forEach(function (n) {
    var acc = matchOwnerAccount(n);
    if (acc) ok.push(n + ' → ' + userLabel(userByAccount(acc)));
    else miss.push(n);
  });
  alert('Excel 负责人自动匹配（按英文名 → 账号）\n\n' +
    '成功 ' + ok.length + ' 笔：\n' + ok.join('\n') +
    (miss.length ? '\n\n失败 ' + miss.length + ' 笔（需人工指定账号后才能导入）：\n' + miss.join('\n') : '') +
    '\n\n规则：忽略大小写 / 空格 / 下划线 / 点号，并可识别姓名顺序差异。');
}

var modalMode = 'add';
var editingNo = '';
var mmScopeVal = 'N';     // 预算类型由入口决定，弹窗内不可改

/* 弹窗里的 12 个月数量格：金额 = 单价 × 该月数量，只读 */
var mmQty = [];

function renderMmMonths() {
  var h = '<div class="mm-grid"><div class="mm-hd">月份</div><div class="mm-hd">數量</div><div class="mm-hd">金額(CNY)</div>';
  MONTHS.forEach(function (m, i) {
    h += '<div class="mm-lb">' + m + '</div>' +
      '<div><input class="cell-input" type="number" step="1" id="mmQ' + i + '" value="' + (mmQty[i] || 0) +
      '" oninput="onMmQtyChange(' + i + ', this.value)"></div>' +
      '<div class="mm-amt" id="mmA' + i + '">0.00</div>';
  });
  h += '</div>';
  document.getElementById('mmMonths').innerHTML = h;
  recalcMmAmounts();
}

function onMmQtyChange(i, v) {
  var n = parseFloat(v);
  mmQty[i] = isNaN(n) ? 0 : n;
  recalcMmAmounts();
}

function recalcMmAmounts() {
  var price = parseFloat(document.getElementById('mmPrice').value) || 0;
  var tq = 0, ta = 0;
  mmQty.forEach(function (q, i) {
    var amt = (q || 0) * price;
    tq += (q || 0);
    ta += amt;
    var cell = document.getElementById('mmA' + i);
    if (cell) cell.textContent = fmt.money2(amt);
  });
  document.getElementById('mmQtyTotal').textContent = tq;
  document.getElementById('mmAmtTotal').textContent = fmt.money2(ta);
}

/* 已有行的负责人反解为账号：优先 owners 数组，否则按英文名匹配 */
function ownersOfRow(r) {
  if (!r) return [];
  if (r.owners && r.owners.length) return r.owners;
  return String(r.owner || '').split(/[、,;；]/).map(function (s) {
    return matchOwnerAccount(s.trim());
  }).filter(function (x) { return !!x; });
}

function openBudgetModal(no, scope) {
  modalMode = no ? 'edit' : 'add';
  editingNo = no || '';
  document.getElementById('modalTitle').textContent = no
    ? ('编辑预算 ' + no)
    : (scope === 'W' ? '新增预算外' : '新增预算内');

  var r = no ? (BUDGET_ROWS.filter(function (x) { return x.no === no; })[0] ||
                BUDGET_OUT_ROWS.filter(function (x) { return x.no === no; })[0]) : null;
  setMmScope(no ? ((no.indexOf('W-') === 0) ? 'W' : 'N') : (scope || 'N'));

  document.getElementById('mmDept').value = r ? r.dept : '';
  document.getElementById('tfSearch').value = '';
  setPickedOwners(r ? (r.owners && r.owners.length ? r.owners : ownersOfRow(r)) : []);
  document.getElementById('mmCat').value = r ? r.cat : '領用';
  document.getElementById('mmMt').value = r ? r.mt : 'Unit';
  document.getElementById('mmCust').value = r ? r.cust : '';
  document.getElementById('mmCg').value = r ? r.cg : 'NPI';
  document.getElementById('mmPcode').value = r ? r.pcode : '';
  document.getElementById('mmPname').value = r ? r.pname : '';
  document.getElementById('mmPrice').value = r ? r.price : '';

  mmQty = [];
  for (var i = 0; i < 12; i++) mmQty.push(r ? (r.m[i] || 0) : 0);
  renderMmMonths();

  onMtChange();
  updateCodePreview(no || '');
  document.getElementById('budgetModal').classList.add('show');
}

/* 预算类型：由入口按钮决定，弹窗内只显示不可改 */
function setMmScope(scope) {
  mmScopeVal = scope;
  document.getElementById('mmScopeText').value =
    scope === 'W' ? '预算外（编码首段 W）' : '预算内（编码首段 N）';
  var hint = document.getElementById('mmScopeHint');
  if (hint) {
    hint.innerHTML = scope === 'W'
      ? '从「+ 新增预算外」进入。编码段为 <span class="code">W</span>，登记后进入「预算外登记」，在比对表归入「預算外增加」；<strong>登记后仍可编辑</strong>，但编码不变。'
      : '从「+ 新增预算」进入。编码段为 <span class="code">N</span>，须与年度预算明细逐行对应，可在表格中编辑。';
  }
}

/* Matrial_Type → Material_Group 自动带出（不手输） */
function onMtChange() {
  var mt = document.getElementById('mmMt').value;
  var mg = mgOf(mt);
  document.getElementById('mmMg').value = mg ? (mg + '（由 ' + mt + ' 带出）') : '该物料类型未在分类规则中定义';
}

function closeBudgetModal() {
  document.getElementById('budgetModal').classList.remove('show');
}

/* 新增预算外登记：复用预算弹窗，预算类型预设为 W */
function addBudgetOut() {
  openBudgetModal(null, 'W');
}

/* 预算类型 / 部门 → 实时预览编码（流水由系统在保存时分配） */
function updateCodePreview(existingNo) {
  var scope = mmScopeVal;
  var dept = document.getElementById('mmDept').value;
  var box = document.getElementById('mmCode');
  if (existingNo) { box.value = existingNo; }
  else {
    box.value = scope + '-2026-' + (dept || '<部门代码>') + '-' +
      (dept ? nextSeq(2026, dept) : '001');
  }
}

function saveBudgetModal() {
  var scope = mmScopeVal;
  var dept = document.getElementById('mmDept').value;
  var owner = ownersDisplay(tfPicked);
  var cust = document.getElementById('mmCust').value;
  var pcode = document.getElementById('mmPcode').value.trim();
  var price = parseFloat(document.getElementById('mmPrice').value);
  var mt = document.getElementById('mmMt').value;
  var mg = mgOf(mt);

  if (!dept) { alert('请选择預算部門代碼'); return; }
  if (!tfPicked.length) { alert('请在穿梭框中选择至少一位預算負責人'); return; }
  if (!cust) { alert('请选择 CUST'); return; }
  if (!pcode) { alert('请填写 ProjectCode'); return; }
  if (!mt || !mg) { alert('Matrial_Type「' + mt + '」没有对应的 Material_Group，请先在物料分类规则里补登'); return; }
  if (isNaN(price) || price <= 0) { alert('请填写大于 0 的單價(CNY)'); return; }

  var tq = mmQty.reduce(function (a, x) { return a + (x || 0); }, 0);
  if (!tq) { alert('12 个月的數量全为 0，请至少填写一个月份'); return; }

  if (modalMode === 'edit') {
    var row = BUDGET_ROWS.filter(function (x) { return x.no === editingNo; })[0] ||
              BUDGET_OUT_ROWS.filter(function (x) { return x.no === editingNo; })[0];
    if (row) {
      row.dept = dept;
      row.owners = tfPicked.slice();
      row.owner = ownersDisplay(tfPicked);
      row.cat = document.getElementById('mmCat').value;
      row.mt = mt; row.mg = mg; row.cust = cust;
      row.cg = document.getElementById('mmCg').value;
      row.pcode = pcode;
      row.pname = document.getElementById('mmPname').value.trim() || pcode;
      row.price = price;
      row.m = mmQty.slice();
      renderBudget();
      alert('已保存 ' + editingNo + '\n\n單價 ' + fmt.money2(price) + ' × 各月數量 → 總數量 ' + tq +
        ' · 總金額 ' + document.getElementById('mmAmtTotal').textContent + ' CNY');
    }
    closeBudgetModal();
    return;
  }

  var newNo = scope + '-2026-' + dept + '-' + nextSeq(2026, dept);
  var cat = document.getElementById('mmCat').value;

  var newRow = {
    no: newNo, cat: cat, dept: dept,
    owners: tfPicked.slice(), owner: ownersDisplay(tfPicked),
    mg: mg, mt: mt, cust: cust, cg: document.getElementById('mmCg').value,
    model: document.getElementById('mmPname').value.trim() || pcode, phase: 'MP',
    pcode: pcode, pname: document.getElementById('mmPname').value.trim() || pcode,
    price: price, m: mmQty.slice(), note: ''
  };

  if (scope === 'W') {
    /* 预算外：只进登记表，登记后不可编辑 */
    newRow.note = '预算明细无对应行';
    BUDGET_OUT_ROWS.push(newRow);
  } else {
    BUDGET_ROWS.push(newRow);
  }
  CODE_SEQ.forEach(function (s) {
    if (s.year === 2026 && s.dept === dept) s.used.push(newNo.split('-').pop());
  });
  renderBudget();
  alert('已新增' + (scope === 'W' ? '预算外 ' : '') + '"' + newNo + '"\n\n總數量 ' + tq + ' · 總金額 ' +
    document.getElementById('mmAmtTotal').textContent + ' CNY' +
    (scope === 'W' ? '\n\n预算外登记可通过「编辑」修改。' : ''));
  closeBudgetModal();
}

