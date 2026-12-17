/* 6417 原型 - 渲染逻辑（二）：输出①~④ / 配置 / 需求清单 */

/* ==================== 输出① 實際月度執行 ==================== */
var actualFilter = { cat: '', month: '', state: '', model: '' };

function renderActual() {
  var list = ACTUAL_ROWS.filter(function (r) {
    if (actualFilter.cat && r.cat !== actualFilter.cat) return false;
    if (actualFilter.month && String(r.month) !== actualFilter.month) return false;
    if (actualFilter.state === 'matched' && !r.budgetNo) return false;
    if (actualFilter.state === 'unmatched' && r.budgetNo) return false;
    if (actualFilter.model && modelOf(r) !== actualFilter.model) return false;
    return true;
  });

  var html = '';
  list.forEach(function (r) {
    var idx = ACTUAL_ROWS.indexOf(r);
    var matched = !!r.budgetNo;
    html += '<tr>' +
      '<td><span class="tag ' + (r.cat === '領用' ? 'blue' : 'amber') + '">' + r.cat + '</span></td>' +
      '<td class="num">' + r.year + '</td>' +
      '<td class="num">' + r.month + ' 月</td>' +
      '<td class="mono">' + r.pcode + '</td>' +
      '<td title="' + r.pname + '">' + (r.pname.length > 26 ? r.pname.slice(0, 26) + '…' : r.pname) + '</td>' +
      '<td class="mono">' + r.dept + '</td>' +
      '<td>' + r.mg + ' / ' + r.mt + '</td>' +
      '<td>' + r.cust + '</td>' +
      '<td><span class="tag gray">' + r.cg + '</span></td>' +
      '<td class="num">' + fmt.n(r.price, 2) + '</td>' +
      '<td class="num ' + fmt.cls(r.qty) + '">' + r.qty + '</td>' +
      '<td class="num ' + fmt.cls(r.amt) + '">' + fmt.money2(r.amt) + '</td>' +
      '<td>' + (matched ? '<span class="code">' + r.budgetNo + '</span>' : '<span class="tag red">未匹配</span>') + '</td>' +
      '<td class="small muted">' + r.updBy + '</td>' +
      '<td class="small muted">' + r.updAt + '</td>' +
      '<td>' + (matched
        ? '<button class="btn sm" onclick="openMatchModal(' + idx + ')">修改</button>'
        : '<button class="btn sm primary" onclick="openMatchModal(' + idx + ')">指定</button>') + '</td>' +
      '</tr>';
  });
  document.getElementById('actualBody').innerHTML = html;

  var m = list.filter(function (r) { return r.budgetNo; }).length;
  document.getElementById('actualSum').innerHTML = '共 <strong>' + list.length + '</strong> 行 · 已匹配 <strong style="color:var(--ok)">' + m + '</strong> · 未匹配 <strong style="color:var(--bad)">' + (list.length - m) + '</strong>';
}

/* ==================== 输出② 預算月度及逐月推估 ====================
 * 与 Excel 一致：一行 = 一个预算行；右侧按版本分组并列，
 * 版本 N 的列组 = N月…12月數量 + 專案是否取消 + 推估人及日期，
 * 当月版本在最左且可编辑，历史版本只读、默认折叠（点击展开）。
 * ============================================================ */
var EST_COLLAPSE = {};   // true=折叠 false=展开；默认历史折叠、当月展开

/* 某行在某版本的该月推估值：当月取 estCur，上一版取 estPrev，更早按预算基准扰动 */
function estValOf(r, v) {
  if (v === REPORT.month) return (r.estCur === undefined || r.estCur === null) ? r.bQty : r.estCur;
  if (v === REPORT.month - 1) return (r.estPrev === undefined || r.estPrev === null) ? r.bQty : r.estPrev;
  return Math.round(r.bQty * (1 + (v - REPORT.month) * 0.04));
}

function estByOf(v) {
  if (v === REPORT.month) return 'admin · ' + REPORT.year + '/' + v;
  var rec = EST_MATRIX[v - 1];
  return rec ? (rec.by + ' · ' + rec.savedAt.slice(5, 10)) : '—';
}

function estCollapsed(v) {
  if (EST_COLLAPSE[v] === undefined) return v !== REPORT.month;
  return EST_COLLAPSE[v];
}

function toggleEstVer(v) {
  EST_COLLAPSE[v] = !estCollapsed(v);
  renderEstimate();
}

function renderEstimate() {
  var N = REPORT.month;
  var vers = [];
  for (var v = N; v >= 1; v--) vers.push(v);   // 当月版本在最左

  /* 左侧 15 列，与 Excel「預算月度及逐月推估」完全一致 */
  var LEFT = ['預算編號', '年度', '月份', '類別', '預算部門代碼', '預算負責人',
    'Material_Group', 'Matrial_Type', 'CUST', 'Category', 'ProjectCode', 'ProjectName',
    '單價(CNY)', '預算數量', '預算金額'];

  var h1 = '<tr>';
  LEFT.forEach(function (t, i) {
    var num = (i >= 12);
    h1 += '<th rowspan="2"' + (num ? ' class="num"' : '') + '>' + t + '</th>';
  });
  var h2 = '<tr>';
  vers.forEach(function (vv) {
    var collapsed = estCollapsed(vv);
    var span = collapsed ? 1 : (12 - vv + 1 + 2);
    h1 += '<th colspan="' + span + '" class="est-ver' + (vv === N ? ' cur' : '') + '">' +
      '<a onclick="toggleEstVer(' + vv + ')" title="点击展开 / 收起该版本">' +
      vv + 'th 推估@' + REPORT.year + '/' + vv + (collapsed ? ' ▸' : ' ▾') + '</a></th>';
    if (collapsed) {
      h2 += '<th class="num">推估數量 / 推估人</th>';
    } else {
      for (var mm = vv; mm <= 12; mm++) h2 += '<th class="num">' + mm + '月數量</th>';
      h2 += '<th>專案是否取消</th><th>推估人及日期</th>';
    }
  });
  h1 += '</tr>';
  h2 += '</tr>';

  var body = '';
  var editCells = 0, editQty = 0, editAmt = 0;

  /* 一行 = 預算編號 + 月份（与 Excel 一致） */
  EST_ROWS.forEach(function (r) {
    body += '<tr>' +
      '<td class="sticky-col"><span class="code">' + r.no + '</span></td>' +
      '<td class="num">' + REPORT.year + '</td>' +
      '<td class="num"><strong>' + r.month + '</strong></td>' +
      '<td><span class="tag ' + (r.cat === '領用' ? 'blue' : 'amber') + '">' + r.cat + '</span></td>' +
      '<td class="mono">' + r.dept + '</td>' +
      '<td>' + r.owner + '</td>' +
      '<td>' + r.mg + '</td>' +
      '<td>' + r.mt + '</td>' +
      '<td class="mono">' + r.cust + '</td>' +
      '<td>' + r.cg + '</td>' +
      '<td class="mono">' + r.pcode + '</td>' +
      '<td title="' + r.pname + '">' + (r.pname.length > 22 ? r.pname.slice(0, 22) + '…' : r.pname) + '</td>' +
      '<td class="num">' + fmt.n(r.price, 2) + '</td>' +
      '<td class="num">' + r.bQty + '</td>' +
      '<td class="num">' + fmt.money2(r.bQty * r.price) + '</td>';

    vers.forEach(function (vv) {
      var collapsed = estCollapsed(vv);
      var covered = (vv <= r.month);   // 版本 vv 只涵盖 vv–12 月

      if (collapsed) {
        if (!covered) {
          body += '<td class="num muted">—</td>';
        } else {
          var v0 = estValOf(r, vv);
          body += '<td class="num">' + v0 + '<div class="small muted">' + estByOf(vv) + '</div></td>';
        }
        return;
      }

      for (var m = vv; m <= 12; m++) {
        if (m !== r.month) {
          body += '<td class="num muted"></td>';   // 只有该行所属月份的格子有值
        } else if (vv === N) {
          var cur = estValOf(r, vv);
          editCells++; editQty += cur; editAmt += cur * r.price;
          body += '<td class="num est-edit"><input class="cell-input" type="number" step="1" value="' + cur +
            '" onchange="onEstChange(\'' + r.no + '\',' + m + ',this.value)"></td>';
        } else {
          body += '<td class="num muted">' + estValOf(r, vv) + '</td>';
        }
      }
      if (vv === N) {
        body += '<td><select onchange="onEstCancel(\'' + r.no + '\',this.value)">' +
          '<option value=""' + (!r.cancel ? ' selected' : '') + '>N</option>' +
          '<option value="Y"' + (r.cancel === 'Y' ? ' selected' : '') + '>Y</option></select></td>';
      } else {
        body += '<td class="muted">' + (r.cancel === 'Y' ? 'Y' : 'N') + '</td>';
      }
      body += '<td class="small muted">' + estByOf(vv) + '</td>';
    });
    body += '</tr>';
  });

  document.getElementById('estTable').innerHTML =
    '<thead>' + h1 + h2 + '</thead><tbody>' + body + '</tbody>';

  renderEstVersions();

  var tagEl = document.getElementById('estCurTag');
  if (tagEl) tagEl.textContent = '第 ' + N + ' 次推估 · ' + N + '–12 月可填';

  document.getElementById('estSum').innerHTML =
    '共 <strong>' + EST_ROWS.length + '</strong> 行（一行 = 預算編號 + 月份）· 并列 <strong>' + vers.length + '</strong> 个版本（' + N +
    'th 在最左）· 当月可填 <strong>' + editCells + '</strong> 格 · 推估数量 <strong>' + editQty +
    '</strong> · 推估金额 <strong>' + fmt.money(editAmt) + '</strong>';
}

/* 推估版本列表：当月在最上，点击 = 展开 / 收起该版本列组 */
function renderEstVersions() {
  var N = REPORT.month;
  var h = '<div class="hist-list">';
  for (var i = N; i >= 1; i--) {
    var cur = (i === N);
    h += '<div class="hist-item' + (cur ? ' cur' : '') + '" onclick="toggleEstVer(' + i + ')">' +
      '<span>' + (cur ? '<strong>' : '') + i + 'th 推估 @ ' + REPORT.year + '/' + i + (cur ? '</strong>' : '') +
      ' <span class="meter">' + i + '–12 月</span></span>' +
      '<span class="tag ' + (cur ? 'green' : 'gray') + '">' +
      (estCollapsed(i) ? '已折叠 ▸' : '已展开 ▾') + '</span></div>';
  }
  h += '</div>';
  document.getElementById('estVersions').innerHTML = h;
  document.getElementById('estVerSum').innerHTML = '当前为第 <strong>' + N + '</strong> 次推估 · 历史版本 <strong>' + (N - 1) +
    '</strong> 个 · 点击任意版本可展开 / 收起它的列组';
}

/* 表格内填写推估：no = 预算编码，m = 月份 */
function onEstChange(no, m, v) {
  if (m < REPORT.month) return;   // 已过月份由实际数取代，不允许多版本补写
  var row = null;
  EST_ROWS.forEach(function (r) { if (r.no === no && r.month === m) row = r; });
  if (!row) return;
  var nv = parseFloat(v);
  if (isNaN(nv)) nv = 0;
  row.estCur = nv;
  row.saved = false;
  row.dirty = true;
  renderEstimate();
}

/* 当月版本的專案是否取消：不自动归零（Q3） */
function onEstCancel(no, val) {
  EST_ROWS.forEach(function (r) {
    if (r.no === no) { r.cancel = val; r.dirty = true; r.saved = false; }
  });
  renderEstimate();
}

/* 切换当前报表月份：演示 7 月 / 11 月两种推估范围 */
function onReportMonthChange(v) {
  REPORT.month = parseInt(v, 10);
  renderEstimate();
  renderCompare();
  renderCost();
  renderDashboard();
}

/* 保存推估 → 生成新版本快照（演示） */
function saveEstimate() {
  var dirty = EST_ROWS.filter(function (r) { return r.dirty; });
  if (!dirty.length) { alert('没有需要保存的修改。'); return; }
  dirty.forEach(function (r) { r.saved = true; r.dirty = false; r.estPrev = r.estCur; });
  renderEstimate();
  alert('已保存第 ' + REPORT.month + ' 次推估（' + dirty.length + ' 行）。\n' +
    '保存后生成只读快照，历史版本数变为 ' + REPORT.month + ' 个。\n' +
    '正式版：仅预算负责人与管理员可填，且未填完不可关账。');
}

/* ==================== 输出③ 預算執行比對表 ==================== */
var compareFilter = { cat: '', sum: '', model: '', onlyDiff: false };

function short(s, n) {
  n = n || 24;
  return s && s.length > n ? s.slice(0, n) + '…' : (s || '');
}

/* 初步结论：图片三列枚举的真实分布 + 关键发现 */
function renderCompareConclusion() {
  var s = COMPARE_STATS;
  var bar = function (label, obj, total, keys) {
    var h = '<div class="stat-line"><span class="sl-name">' + label + '</span>';
    keys.forEach(function (k) {
      var v = obj[k.k] || 0;
      h += '<span class="sl-item"><i class="dot ' + k.c + '"></i>' + k.t +
        ' <b>' + v + '</b><span class="muted">(' + (total ? (v / total * 100).toFixed(0) : 0) + '%)</span></span>';
    });
    h += '<span class="sl-item"><i class="dot gray"></i>空 <b>' + (obj.blank || 0) + '</b></span></div>';
    return h;
  };

  var h = '<div class="stat-block">' +
    bar('對比_時間', s.time, s.rows, [
      { k: 'A', t: 'A. 月份一致', c: 'green' },
      { k: 'B', t: 'B. 時間提前 xx 月', c: 'amber' },
      { k: 'C', t: 'C. 時間延後 xx 月', c: 'red' }
    ]) +
    bar('對比_數量', s.qty, s.rows, [
      { k: 'A', t: 'A. 數量一致', c: 'green' },
      { k: 'B', t: 'B. 有預算未執行 xx 數量', c: 'amber' },
      { k: 'C', t: 'C. 預算外增加領用/退還 xx 數量', c: 'red' },
      { k: 'D', t: 'D. 增加/減少 領用、退還 xx 數量', c: 'amber' }
    ]) +
    bar('對比_匯總說明', s.sum, s.rows, [
      { k: 'A', t: 'A. 全年未執行', c: 'amber' },
      { k: 'B', t: 'B. 預算外增加', c: 'red' },
      { k: 'C', t: 'C. 時間與數量一致，單價差異', c: 'green' },
      { k: 'D', t: 'D. 推遲或提前 xx 月', c: 'amber' }
    ]) +
    '<div class="small muted mt8">共 ' + s.rows + ' 行 · CUST 为空 ' + s.custBlank + ' 行 · 審核狀態已填 ' + s.reviewFilled + ' 行 · 取消標記已填 ' + s.cancelFilled + ' 行</div>' +
    '</div>';

  h += '<div class="kpi-grid mt14">' +
    '<div class="kpi"><div class="label">預算金額</div><div class="value">' + fmt.wan(s.budgetAmt) + '<span class="unit">万元</span></div><div class="foot">' + s.rows + ' 行合计</div></div>' +
    '<div class="kpi"><div class="label">實際金額</div><div class="value neg">' + fmt.wan(s.actualAmt) + '<span class="unit">万元</span></div><div class="foot">执行率 ' + (s.actualAmt / s.budgetAmt * 100).toFixed(1) + '%</div></div>' +
    '<div class="kpi"><div class="label">推估金額</div><div class="value neg">' + fmt.wan(s.estAmt) + '<span class="unit">万元</span></div><div class="foot">剩余月份推估</div></div>' +
    '<div class="kpi"><div class="label">量差金額</div><div class="value neg">' + fmt.wan(s.qtyVarAmt) + '<span class="unit">万元</span></div><div class="foot">数量变化影响</div></div>' +
    '<div class="kpi"><div class="label">價差金額</div><div class="value">' + fmt.wan(s.priceVarAmt) + '<span class="unit">万元</span></div><div class="foot">单价变化影响</div></div>' +
    '</div>';

  h += '<div class="note warn mt14 mb0"><span class="ni">!</span><div><strong>量差远比价差大：</strong>量差金额 ' + fmt.wan(s.qtyVarAmt) + ' 万元，价差金额 +' + fmt.wan(s.priceVarAmt) + ' 万元。差异根源是「没执行 / 少执行」，不是「买贵了」。只看金额差异会把问题误判成价格问题。</div></div>';

  document.getElementById('cmpConclusion').innerHTML = h;

  var ch = '';
  s.conclusion.forEach(function (c) {
    ch += '<div class="note ' + c.lv + '"><span class="ni">' + (c.lv === 'ok' ? '✓' : '!') + '</span><div><strong>' + c.t + '</strong><br>' + c.d + '</div></div>';
  });
  document.getElementById('cmpFindings').innerHTML = ch;
}

function renderCompare() {
  var list = COMPARE_ROWS.filter(function (r) {
    if (compareFilter.cat && r.cat !== compareFilter.cat) return false;
    if (compareFilter.sum && r.sEnum !== compareFilter.sum) return false;
    if (compareFilter.model && modelOf(r) !== compareFilter.model) return false;
    if (compareFilter.onlyDiff) {
      var cc = calcCompare(r);
      if (Math.abs(cc.dQty) < 0.001 && Math.abs(cc.dAmt) < 0.5) return false;
    }
    return true;
  });

  var html = '';
  list.forEach(function (r) {
    var ri = COMPARE_ROWS.indexOf(r);
    var c = calcCompare(r);
    var tc = timeCompare(r);
    var qc = qtyCompare(r);
    var sc = summaryText(r);
    var isExtra = r.no.indexOf('W-') === 0;
    html += '<tr>' +
      '<td><span class="code">' + r.no + '</span>' +
        (r.origNo ? '<div class="small muted mono">原 ' + r.origNo + '</div>' : '') + '</td>' +
      '<td class="num">' + r.year + '</td>' +
      '<td class="num">' + r.month + '</td>' +
      '<td>' + (r.cat ? '<span class="tag ' + (r.cat === '領用' ? 'blue' : 'amber') + '">' + r.cat + '</span>' : '—') + '</td>' +
      '<td class="mono">' + r.dept + '</td>' +
      '<td>' + r.owner + '</td>' +
      '<td class="mono">' + r.mg + '</td>' +
      '<td>' + r.mt + '</td>' +
      '<td>' + (r.cust ? r.cust : '<span class="tag red">空</span>') + '</td>' +
      '<td><span class="tag gray">' + r.cg + '</span></td>' +
      '<td class="mono">' + r.pcode + '</td>' +
      '<td title="' + r.pname + '">' + short(r.pname) + '</td>' +
      '<td class="num">' + fmt.n(r.price, 2) + '</td>' +
      '<td class="num">' + r.bQty + '</td>' +
      '<td class="num">' + fmt.money(r.bAmt) + '</td>' +
      '<td class="num">' + r.aQty + '</td>' +
      '<td class="num ' + fmt.cls(r.aAmt) + '">' + fmt.money(r.aAmt) + '</td>' +
      '<td class="num ' + fmt.cls(c.dQty) + '"><strong>' + (c.dQty > 0 ? '+' : '') + c.dQty + '</strong></td>' +
      '<td class="num ' + fmt.cls(c.dAmt) + '">' + fmt.money(c.dAmt) + '</td>' +
      '<td class="num">' + (c.rate === null ? '—' : fmt.pct(c.rate)) + '</td>' +
      '<td class="num">' + (r.bFirst === null ? '—' : r.bFirst) + '</td>' +
      '<td class="num">' + (r.aFirst === null ? '—' : r.aFirst) + '</td>' +
      '<td>' + (tc.t ? '<span class="tag ' + tc.c + '">' + tc.t + '</span>' : '<span class="muted">—</span>') + '</td>' +
      '<td>' + (qc.t ? '<span class="tag ' + qc.c + '">' + qc.t + '</span>' : '<span class="muted">—</span>') + '</td>' +
      '<td><span class="tag ' + sc.c + '">' + sc.t + '</span></td>' +
      '<td>' + (r.reason ? r.reason : '<span class="tag red">待填写</span>') + '</td>' +
      '<td>' + (r.detail ? r.detail : '<span class="tag red">待填写</span>') + '</td>' +
      '<td>' + (r.action ? r.action : '<span class="tag red">待填写</span>') + '</td>' +
      '<td class="small muted">' + (r.updBy || '—') + '</td>' +
      '<td class="num">' + r.estQty + '</td>' +
      '<td class="num">' + fmt.money(r.estAmt) + '</td>' +
      '<td class="num">' + (c.aPrice === null ? '—' : fmt.n(c.aPrice, 2)) + '</td>' +
      '<td class="num ' + fmt.cls(c.qtyVar) + '">' + (c.qtyVar === null ? '—' : fmt.money(c.qtyVar)) + '</td>' +
      '<td class="num ' + fmt.cls(c.priceVar) + '">' + (c.priceVar === null ? '—' : fmt.money(c.priceVar)) + '</td>' +
      '<td>' + (r.review ? '<span class="tag blue">' + r.review + '</span>' : '<span class="muted">—</span>') + '</td>' +
      '<td>' + (r.cancel === 'Y' ? '<span class="tag red">已取消</span>' : '<span class="muted">—</span>') + '</td>' +
      '<td><button class="btn sm' + (r.reason ? '' : ' primary') + '" onclick="openReasonModal(' + ri + ')">' +
        (r.reason ? '修改' : '填写') + '</button></td>' +
      '</tr>';
  });
  document.getElementById('compareBody').innerHTML = html;

  var unfilled = COMPARE_ROWS.filter(function (r) { return !r.reason; }).length;
  document.getElementById('compareSum').innerHTML = '样例 <strong>' + list.length + '</strong> / 共 ' + COMPARE_STATS.rows + ' 行 · 差异原因未填 <strong style="color:var(--bad)">' + unfilled + '/' + COMPARE_ROWS.length + '</strong>';

  /* 比对口径：来自 QA.xlsx「比对口径」sheet 12 项，系统固化 */
  var mh = '';
  COMPARE_METRICS.forEach(function (m) {
    mh += '<tr><td class="num">' + m.seq + '</td>' +
      '<td><strong>' + m.name + '</strong></td>' +
      '<td class="small">' + m.rule + '</td>' +
      '<td class="small muted">' + m.note + '</td>' +
      '<td><span class="tag gray">' + m.exec + '</span></td></tr>';
  });
  document.getElementById('metricBody').innerHTML = mh;

  renderCompareConclusion();
}
/* ==================== 输出④ 費用比較 ====================
 * 列结构对照源表 20 列：总 / 領用 / 退還 三组 × (预算·推估·实际·推估−预算·实际−预算)
 * ============================================================ */
function renderCost() {
  var groups = {};
  var order = [];
  COST_ROWS.forEach(function (r) {
    if (!groups[r.cust]) { groups[r.cust] = []; order.push(r.cust); }
    groups[r.cust].push(r);
  });

  var cell = function (b, e, a) {
    var full = a + e;
    return '<td class="num">' + fmt.money(b) + '</td>' +
      '<td class="num">' + fmt.money(e) + '</td>' +
      '<td class="num">' + fmt.money(a) + '</td>' +
      '<td class="num ' + fmt.cls(e - b) + '">' + fmt.money(e - b) + '</td>' +
      '<td class="num ' + fmt.cls(a - b) + '">' + fmt.money(a - b) + '</td>';
  };

  var html = '';
  order.forEach(function (cust) {
    var rows = groups[cust];
    var trows = rows.filter(function (r) { return r.dept === 'Total'; });
    var drows = rows.filter(function (r) { return r.dept !== 'Total'; });

    trows.forEach(function (t) {
      html += '<tr class="total-row"><td><strong>' + cust + '</strong></td><td>Total</td>' +
        cell(t.b, t.e, t.a) + '<td></td>' + cell(t.ub, t.ue, t.ua) + '<td></td>' + cell(t.rb, t.re, t.ra) + '</tr>';
    });
    drows.forEach(function (r) {
      html += '<tr><td></td><td><span class="mono">' + r.dept + '</span></td>' +
        cell(r.b, r.e, r.a) + '<td></td>' + cell(r.ub, r.ue, r.ua) + '<td></td>' + cell(r.rb, r.re, r.ra) + '</tr>';
    });
  });

  var T = COST_TOTAL;
  html += '<tr class="total-row" style="background:#e8f0fd"><td><strong>合計</strong></td><td>（源表合计行）</td>' +
    cell(T.b, T.e, T.a) + '<td></td>' + cell(T.ub, T.ue, T.ua) + '<td></td>' + cell(T.rb, T.re, T.ra) + '</tr>';

  document.getElementById('costBody').innerHTML = html;

  var dsum = 0;
  COST_ROWS.forEach(function (r) { if (r.dept !== 'Total') dsum += r.b; });
  document.getElementById('costSum').innerHTML = '源表合計 預算 <strong>' + fmt.money(T.b) + '</strong> · 推估 <strong>' + fmt.money(T.e) + '</strong> · 实际 <strong>' + fmt.money(T.a) +
    '</strong> ｜ 部门明细归集 預算 <strong style="color:var(--warn)">' + fmt.money(dsum) + '</strong>（差额 ' + fmt.money(dsum - T.b) + '）';

  /* BU 段 */
  var bh = '';
  COST_BU.forEach(function (b) {
    var d = b.ta + b.te - b.tb;
    bh += '<tr class="total-row"><td><strong>' + b.bu + '</strong></td><td class="small muted">' + b.note + '</td>' +
      '<td class="num">' + fmt.money(b.tb) + '</td><td class="num">' + fmt.money(b.ta) + '</td>' +
      '<td class="num">' + fmt.money(b.te) + '</td><td class="num ' + fmt.cls(d) + '"><strong>' + fmt.money(d) + '</strong></td>' +
      '<td class="num">' + fmt.money(b.ub) + '</td><td class="num">' + fmt.money(b.ue) + '</td>' +
      '<td class="num">' + fmt.money(b.rb) + '</td><td class="num">' + fmt.money(b.re) + '</td></tr>';
  });
  var gt = { tb: 0, ta: 0, te: 0 };
  COST_BU.forEach(function (b) { gt.tb += b.tb; gt.ta += b.ta; gt.te += b.te; });
  bh += '<tr class="total-row" style="background:#e8f0fd"><td><strong>BU 合計</strong></td><td class="small muted">仅含已映射客户</td>' +
    '<td class="num">' + fmt.money(gt.tb) + '</td><td class="num">' + fmt.money(gt.ta) + '</td>' +
    '<td class="num">' + fmt.money(gt.te) + '</td><td class="num ' + fmt.cls(gt.ta + gt.te - gt.tb) + '"><strong>' + fmt.money(gt.ta + gt.te - gt.tb) + '</strong></td>' +
    '<td colspan="4"></td></tr>';
  document.getElementById('costBuBody').innerHTML = bh;

  var nh = '';
  COST_NOTES.forEach(function (n) {
    nh += '<div class="note ' + n.lv + '"><span class="ni">' + (n.lv === 'ok' ? '✓' : '!') + '</span><div><strong>' + n.t + '</strong><br>' + n.d + '</div></div>';
  });
  document.getElementById('costNotes').innerHTML = nh;
}

/* ==================== 配置：内部 tab 切换 ==================== */
var CFG_TABS = ['code', 'mat', 'alias', 'bu', 'machine', 'dept'];

function switchCfg(id) {
  for (var i = 0; i < CFG_TABS.length; i++) {
    var x = CFG_TABS[i];
    var pane = document.getElementById('cfg-' + x);
    if (pane) pane.style.display = (x === id ? 'block' : 'none');
    var tab = document.getElementById('cfgtab-' + x);
    if (tab) tab.classList.toggle('on', x === id);
  }
}

function renderConfig() {
  renderCodeCfg();
  renderMatRules();
  renderCustAlias();
  renderBU();
  renderDeptSync();
  renderDeptYears();
  renderCfgHistory();
  renderReadiness();
  switchCfg('code');
}

/* ---- 配置：客户 BU 对应（可手动维护） ---- */
function renderBU() {
  var h = '', shown = 0;
  BU_MAP.forEach(function (r) {
    var since = r.since || 2025;
    if (since > CFG_YEAR) return;
    shown++;
    h += '<tr>' +
      '<td class="num">' + r.seq + '</td>' +
      '<td class="mono"><strong>' + r.cust + '</strong></td>' +
      '<td class="mono">' + r.std + '</td>' +
      '<td><span class="tag blue">' + r.bu + '</span></td>' +
      '<td><span class="tag gray">' + since + ' 起</span></td>' +
      '<td class="small muted">' + r.note + '</td>' +
      '<td><button class="btn sm" onclick="openBuModal(' + r.seq + ')">编辑</button></td></tr>';
  });
  document.getElementById('buBody').innerHTML = h;

  var uh = '';
  BU_UNMAPPED.forEach(function (b) {
    uh += '<span class="tag red">' + b + '</span> ';
  });
  document.getElementById('buSum').innerHTML = '当前查看 <strong>' + CFG_YEAR + '</strong> 年度生效的 <strong>' + shown + '</strong> / ' + BU_MAP.length +
    ' 条 · 费用比较按 BU 汇总时使用' + (BU_UNMAPPED.length ? ' · 源表出现但未映射的 BU：' + uh : '');
}

/* ---- 数据就绪检查 ---- */
function renderReadiness() {
  var h = '';
  var bad = 0;
  READINESS.forEach(function (r) {
    if (r.status !== 'ok') bad++;
    var st = r.status === 'ok' ? '<span class="tag green">已就绪</span>'
      : (r.status === 'block' ? '<span class="tag red">阻断</span>' : '<span class="tag amber">部分缺失</span>');
    h += '<tr>' +
      '<td><strong>' + r.name + '</strong><div class="small muted mono">' + r.src + '</div></td>' +
      '<td class="num">' + r.year + '</td>' +
      '<td>' + st + '</td>' +
      '<td class="small">' + r.impact + '</td>' +
      '<td class="small muted">' + r.scope + '</td>' +
      '<td class="small muted">' + r.fix + '</td></tr>';
  });
  var html = '<div class="table-wrap" style="max-height:none"><table>' +
    '<thead><tr><th>配置项</th><th class="num">年度</th><th>状态</th><th>未维护时的影响</th><th>影响范围</th><th>处理方式</th></tr></thead>' +
    '<tbody>' + h + '</tbody></table></div>' +
    '<div class="note ' + (bad ? 'warn' : 'ok') + ' mb0 mt14"><span class="ni">' + (bad ? '!' : '✓') + '</span><div>' +
    '共 <strong>' + READINESS.length + '</strong> 项前置条件，其中 <strong>' + bad + '</strong> 项未完全就绪。' +
    '<strong>阻断级</strong>未就绪时，系统禁止生成预算编码并给出明确错误码，不做静默降级。</div></div>';

  ['readyBody', 'readyBody2'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.innerHTML = html;
  });

  var badge = document.getElementById('readyBadge');
  if (badge) {
    badge.className = 'tag ' + (bad ? 'red' : 'green');
    badge.textContent = bad ? (bad + ' 项未就绪') : '全部就绪';
  }
}

/* ---- 部门主档年度状态 ---- */
function renderDeptYears() {
  var h = '';
  DEPT_YEARS.forEach(function (r) {
    var st = r.status === 'ok' ? '<span class="tag green">已维护</span>'
      : (r.status === 'missing' ? '<span class="tag red">未维护</span>' : '<span class="tag amber">不完整</span>');
    h += '<tr>' +
      '<td class="num"><strong>' + r.year + '</strong></td>' +
      '<td class="num">' + (r.count || 0) + '</td>' +
      '<td class="small muted">' + r.synced + '</td>' +
      '<td>' + st + '</td>' +
      '<td class="small muted">' + (r.note || '—') + '</td></tr>';
  });
  document.getElementById('deptYearBody').innerHTML = h;
  document.getElementById('deptYearSum').innerHTML = '部门信息<strong>每年 1 月上传</strong>。预算编码第 3 段取的是「<strong>预算年度</strong>」那一年的部门代码，所以 1 月新年度预算录入前必须先确认当年主档已维护。';
}

/* ---- 配置变更历史 ---- */
function renderCfgHistory() {
  var h = '';
  CFG_HISTORY.forEach(function (r) {
    h += '<tr><td class="small muted">' + r.at + '</td>' +
      '<td>' + r.item + '</td>' +
      '<td class="mono">' + r.target + '</td>' +
      '<td class="small">' + r.change + '</td>' +
      '<td class="small muted">' + r.by + '</td></tr>';
  });
  document.getElementById('cfgHistBody').innerHTML = h;
}

/* 切换配置查看年度：历史年度只读取当年快照，改动不影响往年 */
function switchCfgYear(y) {
  CFG_YEAR = parseInt(y, 10);
  renderMatRules();
  renderCustAlias();
  renderBU();
  var el = document.getElementById('cfgYearNote');
  if (el) {
    el.innerHTML = CFG_YEAR < 2026
      ? '当前查看 <strong>' + CFG_YEAR + '</strong> 年度：只显示该年度已生效的配置，<strong>2026 年新增的配置不会出现</strong>（避免改动污染往年数据）。'
      : '当前查看 <strong>' + CFG_YEAR + '</strong> 年度：显示全部已生效配置。修改保存后仅对 <strong>' + CFG_YEAR + ' 年及以后</strong>生效，历史年度快照不变。';
  }
}

/* ---- 配置① 预算编码规则 ---- */
function renderCodeCfg() {
  var segs = [
    { s: CODE_RULE.scopeIn + ' / ' + CODE_RULE.scopeOut, d: '第 1 段 · 内 / 外', n: 'N = 预算内；W = 预算外。放首位，一眼区分，无需额外标识' },
    { s: '2026', d: '第 2 段 · 年度', n: '4 位自然年。同时决定去哪个年度的部门主档取部门代码（关键）' },
    { s: 'KMU0BQAAB0', d: '第 3 段 · 部门代码', n: '取自 DDIS Departments，<strong>必须命中该预算年度的主档</strong>' },
    { s: '001', d: '第 4 段 · ' + CODE_RULE.seqLen + ' 位流水', n: '按「年度 + 部门」独立自增；预算内外共用同一流水池' }
  ];
  var h = '<div class="code-example">' + CODE_RULE.example + '</div>' +
    '<div class="small muted" style="margin:8px 0 16px">模板：<span class="code">' + CODE_RULE.template + '</span> · ' + CODE_RULE.note + '</div>' +
    '<div class="table-wrap" style="max-height:none"><table>' +
    '<thead><tr><th>编码段</th><th>含义</th><th>规则说明</th></tr></thead><tbody>';
  segs.forEach(function (s) {
    h += '<tr><td><span class="code">' + s.s + '</span></td><td>' + s.d + '</td><td class="small muted">' + s.n + '</td></tr>';
  });
  h += '</tbody></table></div>';

  /* 候选方案（EX 已去掉，以下 3 种供评审选择） */
  h += '<div class="sub-title mt14">编码方案候选（当前采用 A）</div>' +
    '<div class="table-wrap" style="max-height:none"><table>' +
    '<thead><tr><th>方案</th><th>示例</th><th>说明</th><th>状态</th></tr></thead><tbody>';
  CODE_RULE.options.forEach(function (o) {
    h += '<tr><td class="num"><strong>' + o.k + '</strong></td>' +
      '<td><span class="code">' + o.t + '</span></td>' +
      '<td class="small muted">' + o.d + '</td>' +
      '<td>' + (o.on ? '<span class="tag green">采用</span>' : '<span class="tag gray">备选</span>') + '</td></tr>';
  });
  h += '</tbody></table></div>';

  h += '<div class="sub-title mt14">取号规则：保证连续、不跳号</div>' +
    '<div class="table-wrap" style="max-height:none"><table>' +
    '<thead><tr><th>年度</th><th>部门代码</th><th>已占用号段</th><th>可回收池</th><th>下一号</th><th>说明</th></tr></thead><tbody>';
  CODE_SEQ.forEach(function (r) {
    h += '<tr><td class="num">' + r.year + '</td>' +
      '<td class="mono">' + r.dept + '</td>' +
      '<td class="mono">' + r.used.join(', ') + '</td>' +
      '<td>' + (r.recycled.length
        ? '<span class="tag green">' + r.recycled.join(', ') + '</span>'
        : '<span class="muted">空</span>') + '</td>' +
      '<td><span class="code">' + nextSeq(r.year, r.dept) + '</span></td>' +
      '<td class="small muted">' + (r.note || '—') + '</td></tr>';
  });
  h += '</tbody></table></div>' +
    '<div class="note ok mb0 mt14"><span class="ni">✓</span><div>' +
    '<strong>不跳号靠三件事，而不是靠重排：</strong><br>' +
    '① <strong>取号只在保存成功那一刻发生</strong>：打开弹窗、校验失败、取消、并发冲突都不占号，号段不会因操作中断而空洞。<br>' +
    '② <strong>作废可回收，但有前提</strong>：该编码从未被推估 / 比对 / 实际执行引用时，回到「可回收池」，下次新增优先补最小的空号（上表 003 即此例）。<br>' +
    '③ <strong>已被引用的编码永久保留</strong>：一旦进入任何下游单据就锁定，跳号代表一笔真实发生过的业务，<strong>不重排、不改号</strong>，否则历史报表会对不上。<br>' +
    '<strong>不建议的做法：</strong>定期把号段整体重排——会破坏可追溯性，与 Q10 的「原编码」追溯需求冲突。</div></div>';

  h += '<div class="note warn mb0 mt14"><span class="ni">!</span><div>' +
    '<strong>唯一性保证：</strong>保存时在事务内锁住「年度 + 部门」取号（优先回收池，否则 MAX+1），重启不改号；同一 <span class="code">机种 + Phase + 部门</span> 重复新增时提示已存在。<br>' +
    '<strong>前置依赖：</strong>生成编码前必须先确认该<strong>预算年度</strong>的部门主档已维护，否则第 3 段取不到值 —— 见「数据就绪检查」。<br>' +
    '<strong>历史迁移：</strong>原 <span class="code">B2026-0001</span> 格式共 263 条，切换时批量生成新码，建议保留「原编码」列供追溯（见 Q10）。</div></div>';
  document.getElementById('codeBody').innerHTML = h;
}

/* ---- 配置② 物料分类规则（22 条，管理员维护） ---- */
function renderMatRules() {
  var h = '', shown = 0;
  MAT_RULES.forEach(function (r) {
    var since = r.since || 2025;
    if (since > CFG_YEAR) return;   // 该规则在当前查看年度尚未生效
    shown++;
    h += '<tr><td class="num">' + r.pri + '</td>' +
      '<td class="mono">' + r.obj + '</td>' +
      '<td>' + r.how + '</td>' +
      '<td><span class="code">' + r.val + '</span></td>' +
      '<td><strong>' + r.mt + '</strong></td>' +
      '<td><span class="tag blue">' + r.mg + '</span></td>' +
      '<td class="small muted">' + r.ex + '</td>' +
      '<td><span class="tag gray">' + since + ' 起</span></td>' +
      '<td><button class="btn sm" onclick="openMatModal(' + r.pri + ')">编辑</button></td></tr>';
  });
  document.getElementById('matBody').innerHTML = h;
  document.getElementById('matSum').innerHTML = '当前查看 <strong>' + CFG_YEAR + '</strong> 年度生效的 <strong>' + shown + '</strong> / ' + MAT_RULES.length +
    ' 条 · 按优先级从上到下匹配，<strong>命中即停</strong> · Material_Group 由 Matrial_Type 自动带出（实测固定 21 组，无例外）';
}

/* ---- 配置③ 客户别名映射 ---- */
function renderCustAlias() {
  var h = '', shown = 0;
  CUST_ALIAS.forEach(function (r) {
    var since = r.since || 2025;
    if (since > CFG_YEAR) return;
    shown++;
    var miss = r.budget === '待补登';
    h += '<tr>' +
      '<td class="num">' + r.seq + '</td>' +
      '<td class="mono"><strong>' + r.budget + '</strong></td>' +
      '<td class="mono">' + r.actual + '</td>' +
      '<td class="mono">' + r.std + '</td>' +
      '<td><span class="tag gray">' + r.site + '</span></td>' +
      '<td><span class="tag gray">' + since + ' 起</span></td>' +
      '<td class="small muted">' + r.note + '</td>' +
      '<td>' + (miss
        ? '<button class="btn sm primary" onclick="openAliasModal(' + r.seq + ')">补登</button>'
        : '<button class="btn sm" onclick="openAliasModal(' + r.seq + ')">编辑</button>') + '</td></tr>';
  });
  document.getElementById('aliasBody').innerHTML = h;
  document.getElementById('aliasSum').innerHTML = '当前查看 <strong>' + CFG_YEAR + '</strong> 年度生效的 <strong>' + shown + '</strong> / ' + CUST_ALIAS.length +
    ' 条 · 未登记的明细 PCA 在导入时<strong>报错并阻断</strong>，不静默丢弃';
}

/* ---- 配置④ 部门与厂区（DDIS 同步） ---- */
function renderDeptSync() {
  var h = '';
  DEPT_SYNC.forEach(function (r) {
    h += '<tr>' +
      '<td class="mono"><strong>' + r.code + '</strong></td>' +
      '<td class="mono">' + r.company + '</td>' +
      '<td><span class="tag blue">' + r.site + '</span></td>' +
      '<td class="mono">' + r.chu + '</td>' +
      '<td class="mono">' + r.bu + '</td>' +
      '<td class="mono">' + r.ke + '</td>' +
      '<td class="mono">' + r.customer + '</td>' +
      '<td>' + r.manager + '</td>' +
      '<td class="mono">' + r.parent + '</td>' +
      '<td class="small muted">' + r.synced + '</td></tr>';
  });
  document.getElementById('deptBody').innerHTML = h;
  document.getElementById('deptSum').innerHTML = '来源 <span class="code">PersonalInfo.Departments</span> · 共 <strong>' + DEPT_SYNC.length + '</strong> 个部门 · 含 <strong>厂区（Plants）</strong> 与 <strong>客户别（Customer）</strong>';
}

/* ==================== 通用表单弹窗 ====================
 * 当前以「管理员」身份示例；正式版权限为 预算负责人 + 管理员
 * ==================================================== */
var _formCb = null;

function openForm(cfg) {
  _formCb = cfg.onSave || null;
  document.getElementById('formTitle').textContent = cfg.title || '编辑';
  document.getElementById('formNote').innerHTML = cfg.note || '';

  var h = '<div class="form-grid">';
  (cfg.fields || []).forEach(function (f) {
    h += '<div class="field' + (f.full ? ' full' : '') + '"><label>' + f.label + (f.req ? ' <span class="req-star">*</span>' : '') + '</label>';
    if (f.type === 'select') {
      var opts = (f.options || []).map(function (o) {
        var val = (o !== null && typeof o === 'object') ? o.v : o;
        var txt = (o !== null && typeof o === 'object') ? o.t : (o === '' ? '（空）' : o);
        return '<option value="' + val + '"' + (String(f.value) === String(val) ? ' selected' : '') + '>' + txt + '</option>';
      }).join('');
      h += '<select id="fm_' + f.id + '">' + opts + '</select>';
    } else if (f.type === 'textarea') {
      h += '<textarea id="fm_' + f.id + '" rows="2" placeholder="' + (f.ph || '') + '">' + (f.value || '') + '</textarea>';
    } else {
      h += '<input id="fm_' + f.id + '"' + (f.type === 'number' ? ' type="number"' : '') +
        ' placeholder="' + (f.ph || '') + '" value="' + (f.value === undefined || f.value === null ? '' : f.value) + '"' +
        (f.readonly ? ' class="ro" readonly' : '') + '>';
    }
    if (f.hint) h += '<div class="small muted mt8">' + f.hint + '</div>';
    h += '</div>';
  });
  h += '</div>';

  document.getElementById('formBody').innerHTML = h;
  document.getElementById('formModal').classList.add('show');
}

function getFormVal(id) {
  var el = document.getElementById('fm_' + id);
  return el ? String(el.value).trim() : '';
}

function closeForm() {
  _formCb = null;
  document.getElementById('formModal').classList.remove('show');
}

function submitForm() {
  if (!_formCb) { closeForm(); return; }
  var cb = _formCb;
  if (cb() === false) return;   // 校验未通过则不关闭
  closeForm();
}

/* ---- 实际月度执行：填写「对应预算编号」 ---- */
function openMatchModal(idx) {
  var r = ACTUAL_ROWS[idx];
  if (!r) return;

  var same = [], other = [];
  BUDGET_ROWS.forEach(function (b) {
    var item = { v: b.no, t: b.no + ' · ' + b.mg + '/' + b.mt + ' · ' + b.dept + (b.cat === '退還' ? ' · 退还' : '') };
    if (b.pcode === r.pcode) same.push(item); else other.push(item);
  });
  var opts = [{ v: '', t: '（清空 / 未匹配）' }].concat(same).concat(other);

  openForm({
    title: '填写对应预算编号',
    note: '<strong>权限：预算负责人 + 管理员</strong>（当前以管理员示例）。这一列是输出②③④ 的唯一关联键，当月内均可填，<strong>未填完不可关账</strong>。',
    fields: [
      { id: 'info', label: '待挂接行', type: 'text', readonly: true, full: true,
        value: r.cat + ' · ' + r.year + '/' + r.month + ' 月 · ' + r.pcode + ' · ' + r.cust + ' · ' + r.dept + ' · ' + r.mg + '/' + r.mt + ' · 数量 ' + r.qty + ' · 金额 ' + fmt.money2(r.amt) },
      { id: 'budgetNo', label: '对应预算编号', type: 'select', value: r.budgetNo, options: opts, full: true, req: true,
        hint: '同项目编码（' + r.pcode + '）的预算行排在列表最前，共 ' + same.length + ' 条' },
      { id: 'updBy', label: '更新人', type: 'text', value: 'admin（示例 · 管理员）', readonly: true }
    ],
    onSave: function () {
      r.budgetNo = getFormVal('budgetNo');
      r.updBy = 'admin';
      r.updAt = REPORT.year + '-12-15';
      renderActual();
      return true;
    }
  });
}

/* ---- 比对表：填写差异原因 / 原因说明 / 改进措施 ---- */
function openReasonModal(idx) {
  var r = COMPARE_ROWS[idx];
  if (!r) return;
  var sc = summaryText(r);

  openForm({
    title: '填写比对差异原因',
    note: '<strong>权限：预算负责人 + 管理员</strong>（当前以管理员示例）。系统只负责算差异，这三列是人工唯一需要填的内容，<strong>不填不可提交审核</strong>。',
    fields: [
      { id: 'info', label: '比对行', type: 'text', readonly: true, full: true,
        value: r.no + ' · ' + r.month + ' 月 · ' + r.cat + ' · 差异数量 ' + r.dQty + ' · 差异金额 ' + fmt.money2(r.dAmt) + ' · ' + sc.t },
      { id: 'reason', label: '差异原因', type: 'select', full: true, req: true, value: r.reason,
        options: ['', 'A. 时间延后 / 提前', 'B. 需求取消 / 未执行', 'C. 料件替换', 'D. 单价变动', 'E. 预算外领用', 'F. 数据错误（待更正）'] },
      { id: 'detail', label: '原因说明', type: 'textarea', full: true, value: r.detail,
        ph: '例如：该批次 PVT 由 4 月延后至 5 月，料件尚未领出' },
      { id: 'action', label: '改进 / 调整措施', type: 'textarea', full: true, value: r.action,
        ph: '例如：后续月份预算数量同步下调 12 台' },
      { id: 'review', label: '审核状态', type: 'select', value: r.review, options: ['', '待审核', '已审核', '已驳回'] }
    ],
    onSave: function () {
      if (!getFormVal('reason')) { alert('请选择差异原因'); return false; }
      r.reason = getFormVal('reason');
      r.detail = getFormVal('detail');
      r.action = getFormVal('action');
      r.review = getFormVal('review');
      r.updBy = 'admin';
      renderCompare();
      return true;
    }
  });
}

/* ---- 配置：物料分类规则 ---- */
function openMatModal(pri) {
  var r = null;
  MAT_RULES.forEach(function (x) { if (String(x.pri) === String(pri)) r = x; });
  if (!r) return;

  openForm({
    title: '编辑物料分类规则（优先级 ' + r.pri + '）',
    note: '<strong>仅管理员可维护</strong>。规则按优先级从上到下匹配，<strong>命中即停</strong>。<strong>Material_Group 不由人选择</strong>：系统按 Matrial_Type 唯一映射自动带出（实测 21 组，无例外），预算录入与配置页都不可手输。',
    fields: [
      { id: 'pri', label: '优先级', type: 'number', value: r.pri, req: true },
      { id: 'obj', label: '匹配对象', type: 'select', value: r.obj, options: ['Location', 'Material', 'Material Description'] },
      { id: 'how', label: '匹配方式', type: 'select', value: r.how, options: ['等于', '前缀', '包含', '正则'] },
      { id: 'val', label: '取值', type: 'text', value: r.val, req: true },
      { id: 'mt', label: 'Matrial_Type', type: 'text', value: r.mt, req: true },
      { id: 'mg', label: 'Material_Group（自动带出）', type: 'text', readonly: true,
        value: mgOf(r.mt) || r.mg, hint: '由 Matrial_Type 唯一决定，任何页面都不手输' },
      { id: 'ex', label: '示例', type: 'text', value: r.ex, full: true }
    ],
    onSave: function () {
      var mt = getFormVal('mt');
      if (!mt) { alert('Matrial_Type 不能为空'); return false; }
      var mg = mgOf(mt);
      if (!mg) { alert('Matrial_Type「' + mt + '」还没有对应的 Material_Group，请先在分类规则里补登映射'); return false; }
      r.pri = getFormVal('pri');
      r.obj = getFormVal('obj');
      r.how = getFormVal('how');
      r.val = getFormVal('val');
      r.mt = mt;
      r.mg = mg;
      r.ex = getFormVal('ex');
      renderMatRules();
      return true;
    }
  });
}

/* ---- 配置：客户别名映射 ---- */
function openAliasModal(seq) {
  var r = null;
  CUST_ALIAS.forEach(function (x) { if (String(x.seq) === String(seq)) r = x; });
  if (!r) return;

  openForm({
    title: '编辑客户别名映射（#' + r.seq + '）',
    note: '<strong>仅管理员可维护</strong>。明细侧 PCA 与预算侧 CUST 必须一一对齐，否则输出③④ 按客户汇总会漏数。',
    fields: [
      { id: 'budget', label: '预算侧 CUST', type: 'text', value: r.budget, req: true },
      { id: 'actual', label: '明细侧 PCA', type: 'text', value: r.actual, req: true },
      { id: 'std', label: '标准 CUST', type: 'text', value: r.std, req: true },
      { id: 'site', label: '厂区', type: 'select', value: r.site, options: ['KS', 'CD', 'KS/CD'] },
      { id: 'note', label: '说明', type: 'text', value: r.note, full: true }
    ],
    onSave: function () {
      if (!getFormVal('actual') || !getFormVal('budget')) { alert('预算侧 CUST 与明细侧 PCA 均为必填'); return false; }
      r.budget = getFormVal('budget');
      r.actual = getFormVal('actual');
      r.std = getFormVal('std');
      r.site = getFormVal('site');
      r.note = getFormVal('note');
      renderCustAlias();
      return true;
    }
  });
}

/* ---- 配置：客户 BU 对应 ---- */
function openBuModal(seq) {
  var r = null;
  BU_MAP.forEach(function (x) { if (String(x.seq) === String(seq)) r = x; });
  if (!r) return;

  openForm({
    title: '编辑客户 BU 对应（#' + r.seq + '）',
    note: '<strong>仅管理员可维护</strong>。费用比较的 BU 汇总依赖此映射；未映射的客户不会进入任何 BU 段。',
    fields: [
      { id: 'cust', label: '客户别', type: 'text', value: r.cust, req: true },
      { id: 'std', label: '标准客户码', type: 'text', value: r.std, req: true, hint: '需与「客户别名映射」的标准 CUST 一致' },
      { id: 'bu', label: 'BU', type: 'select', value: r.bu, options: ['PCRD3', 'APRD2', 'APDQA'] },
      { id: 'note', label: '说明', type: 'text', value: r.note, full: true }
    ],
    onSave: function () {
      if (!getFormVal('cust') || !getFormVal('std')) { alert('客户别与标准客户码均为必填'); return false; }
      r.cust = getFormVal('cust');
      r.std = getFormVal('std');
      r.bu = getFormVal('bu');
      r.note = getFormVal('note');
      renderBU();
      return true;
    }
  });
}

/* ==================== 需求确认清单 ==================== */
function renderReq() {
  var done = REQ_ITEMS.filter(function (q) { return q.pri === 'done'; });
  var pend = REQ_ITEMS.filter(function (q) { return q.pri !== 'done'; });

  var dh = '';
  done.forEach(function (q) {
    dh += '<tr><td class="mono">' + q.id + '</td>' +
      '<td><span class="tag gray">' + q.tag + '</span></td>' +
      '<td><strong>' + q.title + '</strong></td>' +
      '<td class="small">' + q.fact + '</td>' +
      '<td class="small"><span class="tag green">已落实</span> ' + (q.answer || '') + '</td></tr>';
  });
  document.getElementById('reqDone').innerHTML = dh;

  var ph = '';
  pend.forEach(function (q) {
    var lv = q.pri === 'p0' ? '<span class="tag red">阻塞</span>' : q.pri === 'p1' ? '<span class="tag amber">重要</span>' : '<span class="tag blue">一般</span>';
    ph += '<div class="req-item ' + (q.pri === 'p2' ? 'p2' : q.pri) + '">' +
      '<h4>' + q.id + ' · ' + q.title + ' ' + lv + '<span class="tag gray">' + q.tag + '</span></h4>' +
      '<p><strong>现状：</strong>' + q.fact + '</p>' +
      '<div class="q"><b>待确认 →</b> ' + q.ask + '</div></div>';
  });
  document.getElementById('reqList').innerHTML = ph;

  document.getElementById('reqSum').innerHTML =
    '共 <strong>' + REQ_ITEMS.length + '</strong> 项 · 已答复并落实 <strong style="color:var(--ok)">' + done.length +
    '</strong> · 待确认 <strong style="color:var(--warn)">' + pend.length + '</strong>';
}

/* 机种筛选项：从机种主档 + 预算/实际/比对行里的机种汇总去重 */
function fillModelOptions() {
  var set = {};
  MACHINES.forEach(function (m) { set[m.model] = 1; });
  [BUDGET_ROWS, BUDGET_OUT_ROWS, ACTUAL_ROWS, COMPARE_ROWS, EST_ROWS].forEach(function (list) {
    (list || []).forEach(function (r) { var m = modelOf(r); if (m) set[m] = 1; });
  });
  var opts = Object.keys(set).sort().map(function (m) {
    return '<option>' + m + '</option>';
  }).join('');
  ['fModel', 'aModel', 'cModel'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.innerHTML = '<option value="">全部</option>' + opts;
  });
}

/* ==================== 筛选与初始化 ==================== */
function filterBudget() {
  budgetFilter.cust = document.getElementById('fCust').value;
  budgetFilter.cat = document.getElementById('fCat').value;
  budgetFilter.dept = document.getElementById('fDept').value;
  budgetFilter.cg = document.getElementById('fCg').value;
  budgetFilter.model = document.getElementById('fModel').value;
  budgetFilter.kw = document.getElementById('fKw').value;
  renderBudget();
}
function resetBudget() {
  ['fCust', 'fCat', 'fDept', 'fCg', 'fModel', 'fKw'].forEach(function (id) { document.getElementById(id).value = ''; });
  budgetFilter = { cust: '', cat: '', dept: '', cg: '', model: '', kw: '' };
  renderBudget();
}
function filterActual() {
  actualFilter.cat = document.getElementById('aCat').value;
  actualFilter.month = document.getElementById('aMonth').value;
  actualFilter.state = document.getElementById('aState').value;
  actualFilter.model = document.getElementById('aModel').value;
  renderActual();
}
function filterCompare() {
  compareFilter.cat = document.getElementById('cCat').value;
  compareFilter.sum = document.getElementById('cSum').value;
  compareFilter.model = document.getElementById('cModel').value;
  compareFilter.onlyDiff = document.getElementById('cDiff').checked;
  renderCompare();
}

/* ==================== 新增类操作（管理员示例） ==================== */

/* 新增物料分类规则 */
function addMatRule() {
  var maxPri = 0;
  MAT_RULES.forEach(function (r) {
    var p = parseInt(r.pri, 10) || 0;
    if (p > maxPri) maxPri = p;
  });

  openForm({
    title: '新增物料分类规则',
    note: '<strong>仅管理员可维护</strong>。优先级数字越小越先匹配，<strong>命中即停</strong>。Material_Group 不需要填，保存时按 Matrial_Type 自动判定。',
    fields: [
      { id: 'pri', label: '优先级', type: 'number', value: maxPri + 1, req: true, hint: '当前最大为 ' + maxPri + '，新规则默认排最后' },
      { id: 'obj', label: '匹配对象', type: 'select', value: 'Material Description', options: ['Location', 'Material', 'Material Description'] },
      { id: 'how', label: '匹配方式', type: 'select', value: '包含', options: ['等于', '前缀', '包含', '正则'] },
      { id: 'val', label: '取值', type: 'text', value: '', req: true, ph: '例如 TUM2-ADP 或 ADAPTER' },
      { id: 'mt', label: 'Matrial_Type', type: 'text', value: '', req: true, ph: '例如 Adapter', hint: '需为已定义的类型，否则无法判定 Material_Group' },
      { id: 'mg', label: 'Material_Group（自动带出）', type: 'text', readonly: true, value: '', hint: '保存时由 Matrial_Type 自动判定' },
      { id: 'ex', label: '示例', type: 'text', value: '', full: true, ph: '例如 TUM2-ADP-001 → Adapter / C' }
    ],
    onSave: function () {
      var val = getFormVal('val');
      var mt = getFormVal('mt');
      if (!val) { alert('请填写匹配取值'); return false; }
      if (!mt) { alert('请填写 Matrial_Type'); return false; }
      var mg = mgOf(mt);
      if (!mg) { alert('Matrial_Type「' + mt + '」还没有对应的 Material_Group，请先在分类规则里补登该类型的映射'); return false; }

      var pri = parseInt(getFormVal('pri'), 10) || (maxPri + 1);
      var dup = null;
      MAT_RULES.forEach(function (x) { if (String(x.pri) === String(pri)) dup = x; });

      MAT_RULES.push({
        pri: pri,
        obj: getFormVal('obj'),
        how: getFormVal('how'),
        val: val,
        mt: mt,
        mg: mg,
        ex: getFormVal('ex') || '—',
        since: CFG_YEAR
      });
      MAT_RULES.sort(function (a, b) { return (parseInt(a.pri, 10) || 0) - (parseInt(b.pri, 10) || 0); });
      renderMatRules();

      if (dup) alert('优先级 ' + pri + ' 已存在，两条规则会按顺序叠加，建议改成唯一的优先级');
      return true;
    }
  });
}

/* 新增客户别名映射 */
function addCustAlias() {
  var maxSeq = 0;
  CUST_ALIAS.forEach(function (r) { if ((parseInt(r.seq, 10) || 0) > maxSeq) maxSeq = parseInt(r.seq, 10); });

  openForm({
    title: '新增客户别名映射',
    note: '<strong>仅管理员可维护</strong>。明细侧 PCA 与预算侧 CUST 必须成对出现，否则按客户汇总会漏数。',
    fields: [
      { id: 'budget', label: '预算侧 CUST', type: 'text', value: '', req: true, ph: '例如 T88' },
      { id: 'actual', label: '明细侧 PCA', type: 'text', value: '', req: true, ph: '例如 T88NB' },
      { id: 'std', label: '标准 CUST', type: 'text', value: '', req: true, ph: '例如 T88' },
      { id: 'site', label: '厂区', type: 'select', value: 'KS', options: ['KS', 'CD', 'KS/CD'] },
      { id: 'note', label: '说明', type: 'text', value: '', full: true, ph: '例如 T88NB 与 T88 为同一客户的不同厂区写法' }
    ],
    onSave: function () {
      var budget = getFormVal('budget'), actual = getFormVal('actual'), std = getFormVal('std');
      if (!budget || !actual) { alert('预算侧 CUST 与明细侧 PCA 均为必填'); return false; }
      var dup = CUST_ALIAS.filter(function (x) { return x.actual === actual; })[0];
      if (dup) { alert('明细侧 PCA「' + actual + '」已存在映射（#' + dup.seq + '），请直接编辑那一条'); return false; }

      CUST_ALIAS.push({
        seq: maxSeq + 1, budget: budget, actual: actual, std: std || actual,
        site: getFormVal('site'), note: getFormVal('note'), since: CFG_YEAR
      });
      renderCustAlias();
      return true;
    }
  });
}

/* 新增客户 BU 对应 */
function addBuMap() {
  var maxSeq = 0;
  BU_MAP.forEach(function (r) { if ((parseInt(r.seq, 10) || 0) > maxSeq) maxSeq = parseInt(r.seq, 10); });

  openForm({
    title: '新增客户 BU 对应',
    note: '<strong>仅管理员可维护</strong>。标准客户码需与「客户别名映射」的标准 CUST 一致，否则 BU 汇总归不到客户。',
    fields: [
      { id: 'cust', label: '客户别', type: 'text', value: '', req: true, ph: '例如 T12NB' },
      { id: 'std', label: '标准客户码', type: 'text', value: '', req: true, ph: '例如 T12' },
      { id: 'bu', label: 'BU', type: 'select', value: 'APRD2', options: ['PCRD3', 'APRD2', 'APDQA'] },
      { id: 'note', label: '说明', type: 'text', value: '', full: true, ph: '例如 厂区 CD' }
    ],
    onSave: function () {
      var cust = getFormVal('cust'), std = getFormVal('std');
      if (!cust || !std) { alert('客户别与标准客户码均为必填'); return false; }
      var dup = BU_MAP.filter(function (x) { return x.cust === cust; })[0];
      if (dup) { alert('客户别「' + cust + '」已存在（#' + dup.seq + ' → ' + dup.bu + '），请直接编辑那一条'); return false; }

      BU_MAP.push({
        seq: maxSeq + 1, cust: cust, std: std,
        bu: getFormVal('bu'), note: getFormVal('note'), since: CFG_YEAR
      });

      var ki = BU_UNMAPPED.indexOf(cust);
      if (ki >= 0) BU_UNMAPPED.splice(ki, 1);
      var kb = BU_UNMAPPED.indexOf(getFormVal('bu'));
      if (kb >= 0) BU_UNMAPPED.splice(kb, 1);

      renderBU();
      return true;
    }
  });
}

function boot() {
  fillModelOptions();
  renderDashboard();
  renderBudget();
  renderDetail();
  renderMachines();
  renderActual();
  renderEstimate();
  renderCompare();
  renderCost();
  renderConfig();
  renderReq();

  var links = document.querySelectorAll('.topnav a');
  for (var i = 0; i < links.length; i++) {
    links[i].addEventListener('click', function (e) {
      e.preventDefault();
      goto(this.getAttribute('data-page'));
    });
  }
  document.getElementById('btnPrint').addEventListener('click', function () { window.print(); });
  goto('budget');
}

document.addEventListener('DOMContentLoaded', boot);
