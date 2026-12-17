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
var budgetFilter = { cust: '', cat: '', dept: '', cg: '', kw: '' };

function renderBudget() {
  var list = BUDGET_ROWS.filter(function (r) {
    if (budgetFilter.cust && r.cust !== budgetFilter.cust) return false;
    if (budgetFilter.cat && r.cat !== budgetFilter.cat) return false;
    if (budgetFilter.dept && r.dept !== budgetFilter.dept) return false;
    if (budgetFilter.cg && r.cg !== budgetFilter.cg) return false;
    if (budgetFilter.kw) {
      var k = budgetFilter.kw.toLowerCase();
      if ((r.no + r.pcode + r.pname + r.owner + r.model).toLowerCase().indexOf(k) < 0) return false;
    }
    return true;
  });

  var html = '';
  list.forEach(function (r) {
    var cb = calcBudget(r);
    var nz = r.m.map(function (v, i) { return v ? MONTHS[i] + ':' + v : ''; }).filter(Boolean).join('  ');
    html += '<tr>' +
      '<td><span class="code">' + r.no + '</span></td>' +
      '<td><span class="tag ' + (r.cat === '領用' ? 'blue' : 'amber') + '">' + r.cat + '</span></td>' +
      '<td class="mono">' + r.dept + '</td>' +
      '<td>' + r.owner + '</td>' +
      '<td title="' + r.model + '">' + (r.model.length > 20 ? r.model.slice(0, 20) + '…' : r.model) + '</td>' +
      '<td><span class="tag gray">' + r.phase + '</span></td>' +
      '<td>' + r.mg + ' / ' + r.mt + '</td>' +
      '<td>' + r.cust + '</td>' +
      '<td class="mono">' + r.pcode + '</td>' +
      '<td class="num">' + fmt.n(r.price, 2) + '</td>' +
      '<td class="num">' + cb.totalQty + '</td>' +
      '<td class="num ' + fmt.cls(cb.totalAmt) + '">' + fmt.money(cb.totalAmt) + '</td>' +
      '<td class="small muted" style="max-width:180px;overflow:hidden;text-overflow:ellipsis" title="' + nz + '">' + (nz || '全年 0') + '</td>' +
      '<td>' + (r.note ? '<span class="tag amber">' + r.note + '</span>' : '—') + '</td>' +
      '<td><button class="btn sm" onclick="openBudgetModal(\'' + r.no + '\')">编辑</button></td>' +
      '</tr>';
  });
  document.getElementById('budgetBody').innerHTML = html || '<tr><td colspan="15" class="center muted" style="padding:30px">无匹配数据</td></tr>';

  var tb = 0, tq = 0;
  list.forEach(function (r) { var cb = calcBudget(r); tb += cb.totalAmt; tq += cb.totalQty; });
  document.getElementById('budgetSum').innerHTML = '共 <strong>' + list.length + '</strong> 行 · 总数量 <strong>' + tq + '</strong> · 总金额 <strong>' + fmt.money2(tb) + '</strong> CNY';

  var oh = '';
  BUDGET_OUT_ROWS.forEach(function (r) {
    oh += '<tr><td><span class="code">' + r.no + '</span></td>' +
      '<td class="mono">' + r.pcode + '</td><td>' + r.pname + '</td><td>' + r.cust + '</td>' +
      '<td class="mono">' + r.dept + '</td><td>' + r.owner + '</td>' +
      '<td class="num">' + r.month + ' 月</td><td>' + r.mg + ' / ' + r.mt + '</td>' +
      '<td class="small muted">' + r.why + '</td>' +
      '<td>' + (r.state === '已生效' ? '<span class="tag green">已生效</span>' : '<span class="tag amber">待主管确认</span>') + '</td></tr>';
  });
  document.getElementById('budgetOutBody').innerHTML = oh;
}

/* ==================== 输入② 月度明细 ==================== */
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
      '</tr>';
  });
  document.getElementById('detailBody').innerHTML = html;
  document.getElementById('detailSum').innerHTML = '样例 13 行，真实文件 <strong>' + fmt.n(FACTS.detailRows) + '</strong> 行 / 8 个月';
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
var modalMode = 'add';

function openBudgetModal(no) {
  modalMode = no ? 'edit' : 'add';
  document.getElementById('modalTitle').textContent = no ? ('编辑预算 ' + no) : '新增预算';

  if (no) {
    var r = BUDGET_ROWS.filter(function (x) { return x.no === no; })[0];
    document.getElementById('mmScope').value = (no.indexOf('W-') === 0) ? 'W' : 'N';
    document.getElementById('mmModel').value = r ? r.model : '';
    document.getElementById('mmPhase').value = r ? r.phase : '';
    document.getElementById('mmQty').value = r ? calcBudget(r).totalQty : '';
    document.getElementById('mmPcode').value = r ? r.pcode : '';
    document.getElementById('mmCust').value = r ? r.cust : '';
    document.getElementById('mmOwner').value = r ? r.owner : '';
    document.getElementById('mmDept').value = r ? r.dept : '';
    document.getElementById('mmCat').value = r ? r.cat : '領用';
    document.getElementById('mmMt').value = r ? r.mt : 'Unit';
    document.getElementById('mmPrice').value = r ? r.price : '';
  } else {
    document.getElementById('mmScope').value = 'N';
    document.getElementById('mmModel').value = '';
    document.getElementById('mmPhase').value = '';
    document.getElementById('mmMonth').value = '';
    document.getElementById('mmQty').value = '';
    document.getElementById('mmPcode').value = '';
    document.getElementById('mmCust').value = '';
    document.getElementById('mmOwner').value = '';
    document.getElementById('mmDept').value = '';
    document.getElementById('mmCat').value = '領用';
    document.getElementById('mmMt').value = 'Unit';
    document.getElementById('mmPrice').value = '';
  }

  if (!no) document.getElementById('mmMonth').value = '';
  onMtChange();
  updateCodePreview(no || '');
  document.getElementById('budgetModal').classList.add('show');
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
  openBudgetModal();
  document.getElementById('modalTitle').textContent = '新增预算外登记';
  document.getElementById('mmScope').value = 'W';
  updateCodePreview('');
  var hint = document.getElementById('mmScopeHint');
  if (hint) {
    hint.innerHTML = '预算外：编码段为 <span class="code">W</span>，保存后同时进入「预算外登记」，在比对表中归入「預算外增加」。是否需要审批流见需求确认 Q13。';
  }
}

/* 预算类型 / 部门 → 实时预览编码（流水由系统在保存时分配） */
function updateCodePreview(existingNo) {
  var scope = document.getElementById('mmScope').value;
  var dept = document.getElementById('mmDept').value;
  var box = document.getElementById('mmCode');
  if (existingNo) { box.value = existingNo; }
  else {
    box.value = scope + '-2026-' + (dept || '<部门代码>') + '-' +
      (dept ? nextSeq(2026, dept) : '001');
  }

  var hint = document.getElementById('mmScopeHint');
  if (hint) {
    hint.innerHTML = scope === 'W'
      ? '预算外：编码段为 <span class="code">W</span>，保存后同时进入「预算外登记」，在比对表中归入「預算外增加」。'
      : '预算内：编码段为 <span class="code">N</span>，须与年度预算明细逐行对应。';
  }
}

function saveBudgetModal() {
  var scope = document.getElementById('mmScope').value;
  var dept = document.getElementById('mmDept').value;
  if (!dept) { alert('请先选择预算部门'); return; }
  if (!document.getElementById('mmModel').value) { alert('请填写机种'); return; }
  var label = scope === 'W' ? '预算外' : '预算内';
  alert('原型演示：保存' + label + '预算\n\n' +
    '预算编码：' + scope + '-2026-' + dept + '-<系统取下一个流水>\n' +
    '流水规则：按「年度 + 部门」独立自增，删除不回收\n\n' +
    '第一期：机种 / Phase / 月份 / 数量 均为手动输入。\n' +
    '第二期：机种改由 API 下拉，Phase 时间变更时自动迁移月份。');
  closeBudgetModal();
}

