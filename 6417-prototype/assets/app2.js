/* 6417 原型 - 渲染逻辑（二）：输出①~④ / 配置 / 需求清单 */

/* ==================== 输出① 實際月度執行 ==================== */
var actualFilter = { cat: '', month: '', state: '' };

function renderActual() {
  var list = ACTUAL_ROWS.filter(function (r) {
    if (actualFilter.cat && r.cat !== actualFilter.cat) return false;
    if (actualFilter.month && String(r.month) !== actualFilter.month) return false;
    if (actualFilter.state === 'matched' && !r.budgetNo) return false;
    if (actualFilter.state === 'unmatched' && r.budgetNo) return false;
    return true;
  });

  var html = '';
  list.forEach(function (r) {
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
      '<td>' + (matched ? '<span class="mono">' + r.budgetNo + '</span>' : '<span class="tag red">未匹配</span>') + '</td>' +
      '<td class="small muted">' + r.updBy + '</td>' +
      '<td class="small muted">' + r.updAt + '</td>' +
      '<td>' + (matched
        ? '<button class="btn sm" onclick="alert(\'原型演示：修改对应预算编号\')">修改</button>'
        : '<button class="btn sm primary" onclick="alert(\'原型演示：手动指定对应预算编号\')">指定</button>') + '</td>' +
      '</tr>';
  });
  document.getElementById('actualBody').innerHTML = html;

  var m = list.filter(function (r) { return r.budgetNo; }).length;
  document.getElementById('actualSum').innerHTML = '共 <strong>' + list.length + '</strong> 行 · 已匹配 <strong style="color:var(--ok)">' + m + '</strong> · 未匹配 <strong style="color:var(--bad)">' + (list.length - m) + '</strong>';
}

/* ==================== 输出② 預算月度及逐月推估 ==================== */
function renderEstimate() {
  var html = '';
  EST_ROWS.forEach(function (r) {
    var cur = r.est['8th'];
    var prev = r.est['7th'];
    var diff = cur - prev;
    var estAmt = cur * r.price;
    html += '<tr>' +
      '<td><span class="mono">' + r.no + '</span></td>' +
      '<td class="num">' + r.year + '</td>' +
      '<td class="num">' + r.month + ' 月</td>' +
      '<td><span class="tag ' + (r.cat === '領用' ? 'blue' : 'amber') + '">' + r.cat + '</span></td>' +
      '<td class="mono">' + r.dept + '</td>' +
      '<td>' + r.owner + '</td>' +
      '<td>' + r.mg + ' / ' + r.mt + '</td>' +
      '<td class="mono">' + r.pcode + '</td>' +
      '<td class="num">' + fmt.n(r.price, 2) + '</td>' +
      '<td class="num">' + r.bQty + '</td>' +
      '<td class="num">' + fmt.money(r.bAmt) + '</td>' +
      '<td class="num muted">' + prev + '</td>' +
      '<td class="num" style="color:var(--accent);font-weight:700">' + cur + '</td>' +
      '<td class="num ' + fmt.cls(diff) + '">' + (diff > 0 ? '+' : '') + diff + '</td>' +
      '<td class="num">' + fmt.money(estAmt) + '</td>' +
      '<td>' + (r.cancel === 'Y' ? '<span class="tag red">已取消</span>' : '<span class="tag green">进行中</span>') + '</td>' +
      '<td><button class="btn sm" onclick="alert(\'原型演示：填报推估数量\')">填报</button></td>' +
      '</tr>';
  });
  document.getElementById('estBody').innerHTML = html;

  var vh = '';
  EST_VERSIONS.forEach(function (v) {
    vh += '<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--rule);font-size:12.5px">' +
      '<span>' + (v.current ? '<strong>' : '') + v.v + ' 推估 @ ' + v.at + (v.current ? ' ★</strong>' : '') +
      ' <span class="meter">' + v.from + '–12 月</span></span>' +
      '<span>' + (v.current ? '<span class="tag green">当前·可编辑</span>' : '<span class="tag gray">只读快照</span>') + '</span></div>';
  });
  document.getElementById('estVersions').innerHTML = vh;

  document.getElementById('estSum').innerHTML = '预算展开 <strong>' + EST_ROWS.length + '</strong> 行（全量 ' + FACTS.budgetExpandRows + ' 行）· 推估版本 <strong>' + EST_VERSIONS.length + '</strong> 个 · 当前为 <strong>8th @ 2026/12</strong>';
}

/* ==================== 输出③ 預算執行比對表 ==================== */
var compareFilter = { cat: '', state: '', onlyDiff: false };

function renderCompare() {
  var list = COMPARE_ROWS.filter(function (r) {
    if (compareFilter.cat && r.cat !== compareFilter.cat) return false;
    if (compareFilter.state === 'unfilled' && r.state !== '待填写') return false;
    if (compareFilter.state === 'filled' && r.state !== '已填写') return false;
    if (compareFilter.onlyDiff) {
      var cc = calcCompare(r);
      if (Math.abs(cc.dQty) < 0.001 && Math.abs(cc.dAmt) < 0.5) return false;
    }
    return true;
  });

  var html = '';
  list.forEach(function (r) {
    var c = calcCompare(r);
    var tc = timeCompare(r.bFirst, r.aFirst);
    var qc = qtyCompare(r);
    var sc = summaryText(r);
    var isExtra = String(r.no).indexOf('預算外') === 0;
    html += '<tr>' +
      '<td>' + (isExtra ? '<span class="tag red">' + r.no + '</span>' : '<span class="mono">' + r.no + '</span>') + '</td>' +
      '<td class="num">' + r.month + '</td>' +
      '<td>' + (r.cat ? '<span class="tag ' + (r.cat === '領用' ? 'blue' : 'amber') + '">' + r.cat + '</span>' : '—') + '</td>' +
      '<td class="mono">' + r.dept + '</td>' +
      '<td>' + r.owner + '</td>' +
      '<td>' + r.mg + ' / ' + r.mt + '</td>' +
      '<td>' + r.cust + '</td>' +
      '<td class="mono">' + r.pcode + '</td>' +
      '<td class="num">' + fmt.n(r.price, 2) + '</td>' +
      '<td class="num">' + r.bQty + '</td>' +
      '<td class="num">' + fmt.money(r.bAmt) + '</td>' +
      '<td class="num">' + r.aQty + '</td>' +
      '<td class="num">' + fmt.money(r.aAmt) + '</td>' +
      '<td class="num ' + fmt.cls(c.dQty) + '"><strong>' + (c.dQty > 0 ? '+' : '') + c.dQty + '</strong></td>' +
      '<td class="num ' + fmt.cls(c.dAmt) + '">' + fmt.money(c.dAmt) + '</td>' +
      '<td class="num">' + (c.rate === null ? '—' : fmt.pct(c.rate)) + '</td>' +
      '<td class="num">' + (c.aPrice === null ? '—' : fmt.n(c.aPrice, 2)) + '</td>' +
      '<td class="num">' + (r.bFirst === null ? '—' : r.bFirst) + '</td>' +
      '<td class="num">' + (r.aFirst === null ? '—' : r.aFirst) + '</td>' +
      '<td><span class="tag ' + tc.c + '">' + tc.t + '</span></td>' +
      '<td><span class="tag ' + qc.c + '">' + qc.t + '</span></td>' +
      '<td><span class="tag ' + sc.c + '">' + sc.t + '</span></td>' +
      '<td class="num">' + (c.qtyVar === null ? '—' : fmt.money(c.qtyVar)) + '</td>' +
      '<td class="num">' + (c.priceVar === null ? '—' : fmt.money(c.priceVar)) + '</td>' +
      '<td class="num">' + r.estQty + '</td>' +
      '<td>' + (r.reason ? '<span class="tag green">已填写</span>' : '<span class="tag red">待填写</span>') + '</td>' +
      '<td><button class="btn sm" onclick="alert(\'原型演示：填写差异原因 / 原因说明 / 改进措施\')">填写</button></td>' +
      '</tr>';
  });
  document.getElementById('compareBody').innerHTML = html;

  var unfilled = COMPARE_ROWS.filter(function (r) { return r.state === '待填写'; }).length;
  document.getElementById('compareSum').innerHTML = '样例 <strong>' + COMPARE_ROWS.length + '</strong> 行（实际 ' + FACTS.compareRows + ' 行）· 待填差异原因 <strong style="color:var(--bad)">' + unfilled + '</strong>';
}

/* ==================== 输出④ 費用比較 ==================== */
function renderCost() {
  var groups = {};
  COST_COMPARE.forEach(function (r) {
    if (!groups[r.cust]) groups[r.cust] = [];
    groups[r.cust].push(r);
  });

  var html = '';
  var gT = { b: 0, e: 0, a: 0 };
  Object.keys(groups).forEach(function (cust) {
    var rows = groups[cust];
    var t = { b: 0, e: 0, a: 0 };
    rows.forEach(function (r) { t.b += r.b; t.e += r.e; t.a += r.a; });
    gT.b += t.b; gT.e += t.e; gT.a += t.a;
    var full = t.a + t.e;

    html += '<tr class="total-row"><td><strong>' + cust + '</strong></td><td>Total</td>' +
      '<td class="num">' + fmt.money(t.b) + '</td><td class="num">' + fmt.money(t.e) + '</td>' +
      '<td class="num">' + fmt.money(t.a) + '</td><td class="num">' + fmt.money(full) + '</td>' +
      '<td class="num ' + fmt.cls(full - t.b) + '">' + fmt.money(full - t.b) + '</td>' +
      '<td class="num">' + (t.b !== 0 ? fmt.pct(full / t.b) : '—') + '</td></tr>';

    rows.forEach(function (r) {
      var name = (DEPTS.filter(function (x) { return x.code === r.dept; })[0] || {}).name || '';
      var f = r.a + r.e;
      html += '<tr><td></td>' +
        '<td><span class="mono">' + r.dept + '</span> <span class="small muted">' + name + '</span></td>' +
        '<td class="num">' + fmt.money(r.b) + '</td>' +
        '<td class="num">' + fmt.money(r.e) + '</td>' +
        '<td class="num">' + fmt.money(r.a) + '</td>' +
        '<td class="num">' + fmt.money(f) + '</td>' +
        '<td class="num ' + fmt.cls(f - r.b) + '">' + fmt.money(f - r.b) + '</td>' +
        '<td class="num">' + (r.b !== 0 ? fmt.pct(f / r.b) : '—') + '</td></tr>';
    });
  });

  html += '<tr class="total-row" style="background:#e8f0fd"><td><strong>合計</strong></td><td></td>' +
    '<td class="num">' + fmt.money(gT.b) + '</td><td class="num">' + fmt.money(gT.e) + '</td>' +
    '<td class="num">' + fmt.money(gT.a) + '</td><td class="num">' + fmt.money(gT.a + gT.e) + '</td>' +
    '<td class="num ' + fmt.cls(gT.a + gT.e - gT.b) + '">' + fmt.money(gT.a + gT.e - gT.b) + '</td>' +
    '<td class="num">' + fmt.pct((gT.a + gT.e) / gT.b) + '</td></tr>';

  document.getElementById('costBody').innerHTML = html;
  document.getElementById('costSum').innerHTML = '预算 <strong>' + fmt.money2(gT.b) + '</strong> · 推估 <strong>' + fmt.money2(gT.e) + '</strong> · 实际 <strong>' + fmt.money2(gT.a) + '</strong> · 全年推估 <strong>' + fmt.money2(gT.a + gT.e) + '</strong> CNY';
}

/* ==================== 配置 ==================== */
function renderRules() {
  var mh = '';
  MAT_RULES.forEach(function (r) {
    mh += '<tr><td class="num">' + r.pri + '</td><td class="mono">' + r.cond + '</td>' +
      '<td><strong>' + r.type + '</strong></td>' +
      '<td><span class="tag blue">' + (MG_OF_TYPE[r.type] || '?') + '</span></td>' +
      '<td class="small muted">' + r.ex + '</td>' +
      '<td class="num">' + fmt.n(r.hit) + '</td></tr>';
  });
  document.getElementById('matBody').innerHTML = mh;

  var az = '';
  CUST_ALIAS.forEach(function (r) {
    az += '<tr><td class="mono">' + r.actual + '</td><td class="mono"><strong>' + r.budget + '</strong></td>' +
      '<td>' + (r.ok ? '<span class="tag green">已登记</span>' : '<span class="tag red">未登记</span>') + '</td>' +
      '<td>' + (r.ok ? '<button class="btn sm" onclick="alert(\'原型演示：编辑别名\')">编辑</button>'
        : '<button class="btn sm primary" onclick="alert(\'原型演示：新增别名映射\')">补充</button>') + '</td></tr>';
  });
  document.getElementById('aliasBody').innerHTML = az;
}

/* ==================== 需求确认清单 ==================== */
function renderReq() {
  var html = '';
  REQ_ITEMS.forEach(function (q) {
    var lv = q.pri === 'p0' ? '<span class="tag red">阻塞</span>' : q.pri === 'p1' ? '<span class="tag amber">重要</span>' : '<span class="tag blue">一般</span>';
    html += '<div class="req-item ' + q.pri + '">' +
      '<h4>' + q.id + ' · ' + q.title + ' ' + lv + '<span class="tag gray">' + q.tag + '</span></h4>' +
      '<p><strong>现状：</strong>' + q.fact + '</p>' +
      '<div class="q"><b>待确认 →</b> ' + q.ask + '</div></div>';
  });
  document.getElementById('reqList').innerHTML = html;

  var c = { p0: 0, p1: 0, p2: 0 };
  REQ_ITEMS.forEach(function (q) { c[q.pri]++; });
  document.getElementById('reqSum').innerHTML =
    '共 <strong>' + REQ_ITEMS.length + '</strong> 项 · 阻塞 <strong style="color:var(--bad)">' + c.p0 + '</strong> · 重要 <strong style="color:var(--warn)">' + c.p1 + '</strong> · 一般 <strong style="color:var(--accent)">' + c.p2 + '</strong>';
}

/* ==================== 筛选与初始化 ==================== */
function filterBudget() {
  budgetFilter.cust = document.getElementById('fCust').value;
  budgetFilter.cat = document.getElementById('fCat').value;
  budgetFilter.dept = document.getElementById('fDept').value;
  budgetFilter.cg = document.getElementById('fCg').value;
  budgetFilter.kw = document.getElementById('fKw').value;
  renderBudget();
}
function resetBudget() {
  ['fCust', 'fCat', 'fDept', 'fCg', 'fKw'].forEach(function (id) { document.getElementById(id).value = ''; });
  budgetFilter = { cust: '', cat: '', dept: '', cg: '', kw: '' };
  renderBudget();
}
function filterActual() {
  actualFilter.cat = document.getElementById('aCat').value;
  actualFilter.month = document.getElementById('aMonth').value;
  actualFilter.state = document.getElementById('aState').value;
  renderActual();
}
function filterCompare() {
  compareFilter.cat = document.getElementById('cCat').value;
  compareFilter.state = document.getElementById('cState').value;
  compareFilter.onlyDiff = document.getElementById('cDiff').checked;
  renderCompare();
}

function boot() {
  renderDashboard();
  renderBudget();
  renderDetail();
  renderActual();
  renderEstimate();
  renderCompare();
  renderCost();
  renderRules();
  renderReq();

  var links = document.querySelectorAll('.topnav a');
  for (var i = 0; i < links.length; i++) {
    links[i].addEventListener('click', function (e) {
      e.preventDefault();
      goto(this.getAttribute('data-page'));
    });
  }
  document.getElementById('btnPrint').addEventListener('click', function () { window.print(); });
  goto('dashboard');
}

document.addEventListener('DOMContentLoaded', boot);
