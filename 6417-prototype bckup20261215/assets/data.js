/* 6417 领退预算管理系统 - 原型演示数据（v3 · Q&A 已答复版）
 *
 * 输入①  年度预算      ← 首年 Excel 上传 / 之后手动录入（机种下拉来自 API）
 * 输入②  月度明细      ← 每月上传，整月替换
 * 输出①  實際月度執行  ← 明细聚合
 * 输出②  預算月度及逐月推估 ← 预算展开 + 人工按版本填报
 * 输出③  預算執行比對表
 * 输出④  費用比較
 *
 * 口径全部依据 QA.xlsx 的「比对口径」「物料分类规则」「客户别名映射」三张 sheet
 */

var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/* ============================================================
 * 预算编码规则（用户新增需求）
 * 格式：<内/外><年度>-<部门代码>-<3 位流水>
 *   预算内 = N，预算外 = W
 *   流水按 年度 + 部门 独立自增，保证唯一
 * ============================================================ */
var CODE_RULE = {
  template: '{scope}-{year}-{dept}-{seq}',
  example: 'N-2026-KMU0BQAAB0-001',
  scopeIn: 'N',
  scopeOut: 'W',
  seqLen: 3,
  note: '第 1 段即内外标识（N=预算内 / W=预算外），不含无业务含义的占位前缀；流水按「年度 + 部门」独立自增',
  /* 3 个候选方案，供评审选择；当前采用 A */
  options: [
    { k: 'A', t: 'N-2026-KMU0BQAAB0-001', on: true,
      d: '当前采用。第 1 段即内外标识，最短、一眼区分内外，无冗余前缀' },
    { k: 'B', t: '6417-N-2026-KMU0BQAAB0-001', on: false,
      d: '备选。以 G/L 科目组 6417 作前缀，有业务含义（领退费用），便于与其他系统编码区分，代价是多 5 个字符' },
    { k: 'C', t: '2026-N-KMU0BQAAB0-001', on: false,
      d: '备选。年度前置，便于按年度排序与分区归档；缺点是内外标识不再位于首位' }
  ]
};

/* ============================================================
 * 部门与厂区（从 DDIS PersonalInfo.Departments 同步）
 * 字段对应：Department_Code / Customer / Plants / Manager / CHU / BU / KE / Companys / parent
 * ============================================================ */
var DEPT_SYNC = [
  { code: 'KMU0BQAAA0', company: 'KMU', site: 'KS', chu: 'RD', bu: 'DQA', ke: 'NB1', customer: 'C38NB',  manager: 'Bruce_Mei',  parent: 'KMU0BQA', synced: '2026-12-14 08:00' },
  { code: 'KMU0BQAAB0', company: 'KMU', site: 'KS', chu: 'RD', bu: 'DQA', ke: 'NB2', customer: 'C38NB',  manager: 'Annie_Pan',  parent: 'KMU0BQA', synced: '2026-12-14 08:00' },
  { code: 'KMU0BQAAC0', company: 'KMU', site: 'KS', chu: 'RD', bu: 'DQA', ke: 'AIO', customer: 'C38AIO', manager: 'Bruce_Shen', parent: 'KMU0BQA', synced: '2026-12-14 08:00' },
  { code: 'KMU0BQABA0', company: 'KMU', site: 'CD', chu: 'RD', bu: 'DQA', ke: 'T9X', customer: 'T89',    manager: 'Kesee_Du',   parent: 'KMU0BQB', synced: '2026-12-14 08:00' },
  { code: 'KMU0BQABB0', company: 'KMU', site: 'KS', chu: 'RD', bu: 'DQA', ke: 'A08', customer: 'A08',    manager: 'Annie_Pan',  parent: 'KMU0BQB', synced: '2026-12-14 08:00' },
  { code: 'KMU0BQABC0', company: 'KMU', site: 'KS', chu: 'RD', bu: 'DQA', ke: 'SW',  customer: 'C38NB',  manager: 'Kesee_Du',   parent: 'KMU0BQB', synced: '2026-12-14 08:00' }
];

/* ============================================================
 * 账号池（来源：app01.UserInfo）
 * 预算负责人从这里多选，显示格式「英文名（账号）」
 * Excel 上传只有英文名，需按 username 自动匹配到 account
 * ============================================================ */
var USERS = [
  { account: 'bruce.mei',    en: 'Bruce_Mei',    cn: '梅兆榮', dept: 'KMU0BQAAA0' },
  { account: 'melody.wang',  en: 'Melody_Wang',  cn: '王淑芬', dept: 'KMU0BQAAA0' },
  { account: 'lilith.yao',   en: 'Lilith_Yao',   cn: '姚欣怡', dept: 'KMU0BQAAA0' },
  { account: 'kesee.du',     en: 'Kesee_Du',     cn: '杜凱西', dept: 'KMU0BQABC0' },
  { account: 'annie.pan',    en: 'Annie_Pan',    cn: '潘安妮', dept: 'KMU0BQAAB0' },
  { account: 'howard.lin',   en: 'Howard_Lin',   cn: '林浩德', dept: 'KMU0BQABA0' },
  { account: 'grace.zhou',   en: 'Grace_Zhou',   cn: '周雅琪', dept: 'KMU0BQABB0' },
  { account: 'leo.chang',    en: 'Leo_Chang',    cn: '張立歐', dept: 'KMU0BQAAC0' },
  { account: 'ivy.chen',     en: 'Ivy_Chen',     cn: '陳怡君', dept: 'KMU0BQABC0' },
  { account: 'sam.huang',    en: 'Sam_Huang',    cn: '黃士銘', dept: 'KMU0BQAAA0' }
];

/* ============================================================
 * 机种与 Phase（从机种 API 同步）
 * 预算行的发生月份由「机种 + Phase」的时间决定，不手填
 * ============================================================ */
var MACHINES = [
  { model: 'C5 Gen12 14" Intel NovaLake', pcode: 'INRLLCN4IQ', cust: 'C38NB', owner: 'Bruce_Mei',
    phases: [ { phase: 'EVT', month: 4, qty: 20 }, { phase: 'DVT', month: 7, qty: 60 }, { phase: 'PVT', month: 9, qty: 124 }, { phase: 'MP', month: 11, qty: 206 } ] },
  { model: 'C5 Gen12 14" AMD Medusa', pcode: 'INRLLCM4IQ', cust: 'C38NB', owner: 'Bruce_Mei',
    phases: [ { phase: 'EVT', month: 4, qty: 15 }, { phase: 'DVT', month: 7, qty: 40 }, { phase: 'PVT', month: 9, qty: 77 }, { phase: 'MP', month: 11, qty: 134 } ] },
  { model: 'C5 Gen12 16" Intel NovaLake', pcode: 'INRLLCN6IQ', cust: 'C38NB', owner: 'Bruce_Mei',
    phases: [ { phase: 'EVT', month: 4, qty: 12 }, { phase: 'DVT', month: 7, qty: 35 }, { phase: 'PVT', month: 9, qty: 68 }, { phase: 'MP', month: 11, qty: 117 } ] },
  { model: 'C5 Gen12 16" AMD Medusa', pcode: 'INRLLCM6IQ', cust: 'C38NB', owner: 'Bruce_Mei',
    phases: [ { phase: 'EVT', month: 4, qty: 10 }, { phase: 'DVT', month: 7, qty: 25 }, { phase: 'PVT', month: 9, qty: 48 }, { phase: 'MP', month: 11, qty: 85 } ] },
  { model: 'Y5s Gen11 15.3" Intel PTH-H + NV GN22 BD2', pcode: 'INRLLY1000', cust: 'C38NB', owner: 'Lilith_Yao',
    phases: [ { phase: 'MP', month: 4, qty: 66 } ] },
  { model: 'S5XIP 14" Intel PTL-H', pcode: 'INRLLS5I00', cust: 'C38NB', owner: 'Melody_Wang',
    phases: [ { phase: 'EVT', month: 12, qty: 0 } ] },
  { model: 'Horizon PRO2 QC Glymur', pcode: 'INRMYHP200', cust: 'C38NB', owner: 'Kesee_Du',
    phases: [ { phase: 'EVT', month: 5, qty: -8 }, { phase: 'MP', month: 4, qty: 120 }, { phase: 'MP2', month: 7, qty: -42 } ] },
  { model: 'AIO 390 24" FHD Intel Raptor Lake', pcode: 'IIRJOC1000', cust: 'C38AIO', owner: 'Bruce_Shen',
    phases: [ { phase: 'MP', month: 11, qty: 7 } ] },
  { model: 'T89 NB Refresh common', pcode: 'INRMLY1000', cust: 'T89', owner: 'Kesee_Du',
    phases: [ { phase: 'MP', month: 4, qty: -60 }, { phase: 'MP2', month: 11, qty: -42 } ] },
  { model: 'for C38 AIO common expense', pcode: 'IIRG000000', cust: 'C38AIO', owner: 'Annie_Pan',
    phases: [ { phase: 'MP', month: 4, qty: 43 } ] }
];

/* Phase 时间变更记录（API 回传后自动迁移月份） */
var PHASE_CHANGES = [
  { at: '2026-12-10 09:12', model: 'C5 Gen12 14" AMD Medusa', phase: 'PVT', from: 3, to: 5, qty: 20, affected: 1, action: '20 台已自动从 3 月迁移到 5 月', done: true },
  { at: '2026-12-08 16:40', model: 'C5 Gen12 16" Intel NovaLake', phase: 'DVT', from: 6, to: 7, qty: 35, affected: 1, action: '35 台已自动从 6 月迁移到 7 月', done: true },
  { at: '2026-12-05 11:05', model: 'T89 NB Refresh common', phase: 'MP2', from: 10, to: 11, qty: -42, affected: 1, action: '退還 −42 台已自动从 10 月迁移到 11 月', done: true },
  { at: '2026-12-14 08:00', model: '全机种', phase: '—', from: null, to: null, qty: null, affected: 10, action: '每日 08:00 全量同步，无变更', done: true }
];

/* ============================================================
 * 输入① 年度预算（預算明細）
 * 编码由系统生成；月份由「机种 + Phase」决定
 * ============================================================ */
var BUDGET_ROWS = [
  { no: 'N-2026-KMU0BQAAA0-001', cat: '領用', dept: 'KMU0BQAAA0', owner: 'Melody_Wang', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', model: 'S5XIP 14" Intel PTL-H', phase: 'EVT', pcode: 'INRLLS5I00', pname: 'S5XIP 14" Intel PTL-H', price: 4200, m: [0,0,0,0,0,0,0,0,0,0,0,1], note: '' },
  { no: 'N-2026-KMU0BQAAA0-002', cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', model: 'C5 Gen12 14" Intel NovaLake', phase: 'PVT/MP', pcode: 'INRLLCN4IQ', pname: 'C5 Gen12 14" Intel NovaLake PCR Refresh', price: 4200, m: [0,0,0,0,0,0,0,0,124,0,206,0], note: '' },
  { no: 'N-2026-KMU0BQAAA0-003', cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', model: 'C5 Gen12 14" AMD Medusa', phase: 'PVT/MP', pcode: 'INRLLCM4IQ', pname: 'C5 Gen12 14" AMD Medusa PCR Refresh', price: 4200, m: [0,0,0,0,20,0,0,0,77,0,134,0], note: 'PVT 3月→5月' },
  { no: 'N-2026-KMU0BQAAA0-004', cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', model: 'C5 Gen12 16" Intel NovaLake', phase: 'PVT/MP', pcode: 'INRLLCN6IQ', pname: 'C5 Gen12 16" Intel NovaLake PCR Refresh', price: 4200, m: [0,0,0,0,0,0,0,0,68,0,117,0], note: 'DVT 6月→7月' },
  { no: 'N-2026-KMU0BQAAA0-005', cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', model: 'C5 Gen12 16" AMD Medusa', phase: 'PVT/MP', pcode: 'INRLLCM6IQ', pname: 'C5 Gen12 16" AMD Medusa PCR Refresh', price: 4200, m: [0,0,0,0,0,0,0,0,48,0,85,0], note: '' },
  { no: 'N-2026-KMU0BQAAA0-006', cat: '領用', dept: 'KMU0BQAAA0', owner: 'Lilith_Yao', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', model: 'Y5s Gen11 15.3" Intel PTH-H + NV GN22 BD2', phase: 'MP', pcode: 'INRLLY1000', pname: 'Y5s Gen11 15.3" Intel PTH-H + NV GN22 BD2', price: 8039.85, m: [0,0,0,66,0,0,0,0,0,0,0,0], note: '' },
  { no: 'N-2026-KMU0BQABB0-001', cat: '領用', dept: 'KMU0BQABB0', owner: 'Annie_Pan', mg: 'U', mt: 'Unit', cust: 'C38AIO', cg: 'SW SUS', model: 'for C38 AIO common expense', phase: 'MP', pcode: 'IIRG000000', pname: 'for C38 AIO common expense', price: 4556.2919, m: [0,0,0,43,0,0,0,0,0,0,0,0], note: '' },
  { no: 'N-2026-KMU0BQABC0-001', cat: '領用', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', model: 'Horizon PRO2 QC Glymur', phase: 'MP', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 5600, m: [0,0,0,120,0,0,0,0,0,0,0,0], note: '' },
  { no: 'N-2026-KMU0BQABC0-002', cat: '退還', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'P', mt: 'MB', cust: 'C38NB', cg: 'NPI', model: 'Horizon PRO2 QC Glymur', phase: 'EVT', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 2800, m: [0,0,0,0,-8,0,0,0,0,0,0,0], note: '' },
  { no: 'N-2026-KMU0BQABC0-003', cat: '退還', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', model: 'Horizon PRO2 QC Glymur', phase: 'MP2', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 5600, m: [0,0,0,0,0,0,-42,0,0,0,0,0], note: '' },
  { no: 'N-2026-KMU0BQAAC0-001', cat: '領用', dept: 'KMU0BQAAC0', owner: 'Bruce_Shen', mg: 'U', mt: 'Unit', cust: 'C38AIO', cg: 'OSR', model: 'AIO 390 24" FHD Intel Raptor Lake', phase: 'MP', pcode: 'IIRJOC1000', pname: 'AIO 390 24" FHD Intel Raptor Lake', price: 4083.03, m: [0,0,0,0,0,0,0,0,0,0,7,0], note: '' },
  { no: 'N-2026-KMU0BQABA0-001', cat: '退還', dept: 'KMU0BQABA0', owner: 'Kesee_Du', mg: 'U', mt: 'Unit', cust: 'T89', cg: 'INV', model: 'T89 NB Refresh common', phase: 'MP/MP2', pcode: 'INRMLY1000', pname: 'T89 NB Refresh common', price: 6800, m: [0,0,0,-60,0,0,0,0,0,0,-42,0], note: 'MP2 10月→11月' }
];

/* 预算外登记（编码同样由系统生成，W 段） */
var BUDGET_OUT_ROWS = [
  { no: 'W-2026-KMU0BQABC0-001', cat: '領用', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'C', mt: 'Battery',
    cust: 'C38NB', cg: 'NPI', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 310.7115,
    m: [0,0,0,6,0,0,0,0,0,0,0,0], note: '预算明细无此料件行' },
  { no: 'W-2026-KMU0BQABC0-002', cat: '領用', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'C', mt: 'SSD',
    cust: 'C38NB', cg: 'NPI', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 1242.8397,
    m: [0,0,0,0,64,0,0,0,0,0,0,0], note: '预算明细无此料件行' }
];

/* ============================================================
 * 物料分类规则（依据 QA.xlsx「物料分类规则」sheet，22 条）
 * ============================================================ */
var MAT_RULES = [
  { pri: 1,  obj: 'Location', how: '等于', val: 'TUM1',              mg: 'U', mt: 'Unit',      ex: '整机机台' },
  { pri: 2,  obj: '物料描述', how: '前缀', val: 'PCBA MB',           mg: 'P', mt: 'MB',        ex: '主板' },
  { pri: 3,  obj: '物料编码', how: '前缀', val: '3K',                mg: 'P', mt: 'MB',        ex: '3K 开头主板' },
  { pri: 4,  obj: '物料编码', how: '前缀', val: '3S',                mg: 'P', mt: 'I/O Board', ex: 'SMT 小板' },
  { pri: 5,  obj: '物料描述', how: '包含', val: 'OLED/B 或 LCD',      mg: 'F', mt: 'LCD',       ex: '显示屏' },
  { pri: 6,  obj: '物料描述', how: '包含', val: 'DDR',               mg: 'C', mt: 'Memory',    ex: '内存条' },
  { pri: 7,  obj: '物料描述', how: '包含', val: 'SSD',               mg: 'C', mt: 'SSD',       ex: '固态硬盘' },
  { pri: 8,  obj: '物料描述', how: '包含', val: 'BATT',              mg: 'C', mt: 'Battery',   ex: '电池' },
  { pri: 9,  obj: '物料描述', how: '包含', val: 'ADAP 或 ADP',       mg: 'C', mt: 'Adapter',   ex: '电源适配器' },
  { pri: 10, obj: '物料描述', how: '包含', val: 'W/L 或 WLAN',       mg: 'C', mt: 'WLAN',      ex: '无线网卡' },
  { pri: 11, obj: '物料描述', how: '包含', val: 'KB',                mg: 'F', mt: 'Keyboard',  ex: '键盘' },
  { pri: 12, obj: '物料描述', how: '包含', val: 'SPK 或 SPEAKER',    mg: 'F', mt: 'Speaker',   ex: '喇叭' },
  { pri: 13, obj: '物料描述', how: '包含', val: 'CAMERA',            mg: 'F', mt: 'Camera',    ex: '摄像头' },
  { pri: 14, obj: '物料描述', how: '包含', val: 'MOUSE',             mg: 'F', mt: 'Mouse',     ex: '鼠标' },
  { pri: 15, obj: '物料描述', how: '包含', val: 'CLICK',             mg: 'F', mt: 'TP',        ex: '触控板' },
  { pri: 16, obj: '物料描述', how: '包含', val: 'ANTENNA',           mg: 'F', mt: 'Antenna',   ex: '天线' },
  { pri: 17, obj: '物料描述', how: '包含', val: 'CONN',              mg: 'F', mt: 'Connector', ex: '连接器' },
  { pri: 18, obj: '物料描述', how: '包含', val: 'HEADSET',           mg: 'F', mt: 'Headset',   ex: '耳机' },
  { pri: 19, obj: '物料描述', how: '包含', val: 'DIGI',              mg: 'C', mt: 'Stylus',    ex: '触控笔' },
  { pri: 20, obj: '物料描述', how: '包含', val: 'CARRY',             mg: 'F', mt: 'Packaging', ex: '包材' },
  { pri: 21, obj: '物料编码', how: '前缀', val: 'NB',                mg: 'F', mt: 'Cable',     ex: '排线' },
  { pri: 22, obj: '兜底',    how: '—',    val: '未命中',            mg: 'F', mt: 'Other',     ex: '需人工复核并补规则' }
];

/* ============================================================
 * 客户别名映射（依据 QA.xlsx「客户别名映射」sheet）
 * 未登记的编码在导入时报错并阻断
 * ============================================================ */
var CUST_ALIAS = [
  { seq: 1, budget: 'T89',    actual: 'T89NB',   std: 'T89',    site: 'KS', note: '一一对应' },
  { seq: 2, budget: 'T88',    actual: 'T88AIO',  std: 'T88',    site: 'KS', note: '一一对应' },
  { seq: 3, budget: 'A08',    actual: 'A08NB',   std: 'A08',    site: 'KS', note: '一一对应' },
  { seq: 4, budget: 'T12',    actual: 'T12NB',   std: 'T12',    site: 'CD', note: '一一对应' },
  { seq: 5, budget: 'C38NB',  actual: 'C38NB',   std: 'C38NB',  site: 'KS', note: '两侧写法相同' },
  { seq: 6, budget: 'C38AIO', actual: 'C38AIO',  std: 'C38AIO', site: 'KS', note: '两侧写法相同' },
  { seq: 7, budget: '待补登',  actual: 'T99WS',   std: 'T99WS',  site: 'KS', since: 2026, note: '预算侧待补登（QA-Q4），当前无实际数据' }
];

/* ============================================================
 * Material_Group 由 Matrial_Type 唯一决定（实测固定 21 组，无例外）
 * 任何页面都不手输 Material_Group，一律由本表自动带出
 * ============================================================ */
var MG_BY_MT = {
  'Unit': 'U',
  'MB': 'P', 'I/O Board': 'P',
  'SSD': 'C', 'Memory': 'C', 'Adapter': 'C', 'Battery': 'C', 'WLAN': 'C', 'Stylus': 'C',
  'LCD': 'F', 'Keyboard': 'F', 'Speaker': 'F', 'Camera': 'F', 'Mouse': 'F', 'TP': 'F',
  'Antenna': 'F', 'Connector': 'F', 'Headset': 'F', 'Packaging': 'F', 'Cable': 'F', 'Other': 'F'
};

function mgOf(mt) {
  return MG_BY_MT[mt] || '';
}

/* 机种：行上没存 model 时，按 ProjectCode 从机种主档反查 */
function modelOf(r) {
  if (!r) return '';
  if (r.model) return r.model;
  var hit = (typeof MACHINES !== 'undefined' ? MACHINES : []).filter(function (m) {
    return m.pcode === r.pcode;
  })[0];
  return hit ? hit.model : '';
}

/* ============================================================
 * 客户 BU 对应（依据 202604-11 v05 Raw DataN.xlsx「BU」sheet）
 * 可手动维护；费用比较按 BU 汇总时使用
 * ============================================================ */
var BU_MAP = [
  { seq: 1,  cust: 'C38NB',  std: 'C38NB',  bu: 'PCRD3', note: '整机客户' },
  { seq: 2,  cust: 'C38AIO', std: 'C38AIO', bu: 'PCRD3', note: '整机客户' },
  { seq: 3,  cust: 'T88AIO', std: 'T88',    bu: 'PCRD3', note: '经客户别名归一到 T88' },
  { seq: 4,  cust: 'T88WS',  std: 'T88',    bu: 'PCRD3', note: '经客户别名归一到 T88' },
  { seq: 5,  cust: 'T99WS',  std: 'T99WS',  bu: 'PCRD3', since: 2026, note: '预算侧待补登（Q4）' },
  { seq: 6,  cust: 'ABONB',  std: 'ABO',    bu: 'APRD2', note: '—' },
  { seq: 7,  cust: 'T99NB',  std: 'T99',    bu: 'APRD2', note: '—' },
  { seq: 8,  cust: 'T12NB',  std: 'T12',    bu: 'APRD2', note: '厂区 CD' },
  { seq: 9,  cust: 'A08NB',  std: 'A08',    bu: 'APRD2', note: '—' },
  { seq: 10, cust: 'T88NB',  std: 'T88',    bu: 'APRD2', note: '厂区 CD' },
  { seq: 11, cust: 'T89NB',  std: 'T89',    bu: 'APRD2', note: '厂区 CD' }
];

/* BU sheet 未给出映射、但费用比较里出现的 BU 段 */
var BU_UNMAPPED = ['APDQA'];

/* ============================================================
 * 比对口径（依据 QA.xlsx「比对口径」sheet，12 项）
 * ============================================================ */
var COMPARE_METRICS = [
  { seq: 1,  name: '匹配键',     rule: '项目编码 + 客户 + 部门 + 月份 + 物料组 + 物料类型', note: '必须带物料类别，否则同月整机与主板会被混算，单价失真', exec: '自动' },
  { seq: 2,  name: '差异1数量',  rule: '实际数量 − 预算数量', note: '退还记为负数参与计算', exec: '自动' },
  { seq: 3,  name: '差异1金额',  rule: '实际金额 − 预算金额', note: '—', exec: '自动' },
  { seq: 4,  name: '执行率',     rule: '实际数量 ÷ 预算数量', note: '预算数量为 0 时不计算，避免除零', exec: '自动' },
  { seq: 5,  name: '预算首月',   rule: '该预算编码全年最早有预算数量的月份', note: '按预算编码汇总，不按明细行', exec: '自动' },
  { seq: 6,  name: '执行首月',   rule: '该预算编码全年最早有实际发生的月份', note: '无发生则为空', exec: '自动' },
  { seq: 7,  name: '对比_时间',  rule: '执行首月 − 预算首月 → 取「对比_时间」枚举 A/B/C', note: '无实际发生时留空', exec: '自动' },
  { seq: 8,  name: '对比_数量',  rule: '预算与实际数量比较 → 取「对比_数量」枚举 A/B/C/D', note: '退还按负数参与比较', exec: '自动' },
  { seq: 9,  name: '对比_汇总说明', rule: '按优先级取「对比_汇总说明」枚举 A/B/C/D', note: 'A 全年未执行 → B 预算外增加 → C 时间与数量一致单价差异 → D 推迟或提前 N 月', exec: '自动' },
  { seq: 10, name: '量差金额',   rule: '（实际数量 − 预算数量）× 预算单价', note: '衡量数量变化的影响', exec: '自动' },
  { seq: 11, name: '价差金额',   rule: '实际数量 ×（实际加权单价 − 预算单价）', note: '实际加权单价 = 实际金额 ÷ 实际数量', exec: '自动' },
  { seq: 12, name: '推估取值',   rule: '已填推估的按推估数量；未填的默认按预算数量发生', note: '推估与预算分列，不合并', exec: '自动' }
];

/* ============================================================
 * 三列枚举（依据比对结论参考图，共 A/B/C/D 四类）
 * ============================================================ */
var ENUM_TIME = [
  { k: 'A', t: 'A. 月份一致', note: '执行首月 = 预算首月' },
  { k: 'B', t: 'B. 時間提前 xx 月', note: '执行首月早于预算首月' },
  { k: 'C', t: 'C. 時間延後 xx 月', note: '执行首月晚于预算首月' }
];
var ENUM_QTY = [
  { k: 'A', t: 'A. 數量一致', note: '实际数量 = 预算数量' },
  { k: 'B', t: 'B. 有預算未執行 xx 數量', note: '预算非 0，实际为 0' },
  { k: 'C', t: 'C. 預算外增加領用/退還 xx 數量', note: '预算为 0，实际非 0' },
  { k: 'D', t: 'D. 增加/減少 領用、退還 xx 數量', note: '两侧都有数但数量不等' }
];
var ENUM_SUM = [
  { k: 'A', t: 'A. 全年未執行', note: '最高优先：预算非 0 且实际为 0' },
  { k: 'B', t: 'B. 預算外增加', note: '预算为 0 而有实际发生' },
  { k: 'C', t: 'C. 時間與數量一致，單價差異', note: '首月一致且余额差异来自单价' },
  { k: 'D', t: 'D. 推遲或提前 xx 月', note: '首月不一致时给时间偏差月数' }
];

/* ============================================================
 * 输入② 月度明细
 * ============================================================ */
var DETAIL_ROWS = [
  { date: '04/01/2026', loc: 'TUM2', mat: 'PK0550020Q0', qty: 24, gl: '6417T', order: 'INRKLCIF00', cc: 'KMU0BQAAB0', desc: 'DDR5 MODU MTC4C10163S1SC56BH1 8G B S', cny: 4871.96, pca: 'C38NB', doc: '4940198769', line: 2, mvt: 311 },
  { date: '04/01/2026', loc: 'TUM1', mat: 'LLY1001000E', qty: -1, gl: '6417RC', order: 'INRLLY1000', cc: 'KMU0BQAAA0', desc: 'C38 U748 X4 16G 1T OLED 30 SIT2', cny: -10540.99, pca: 'C38NB', doc: '4940199122', line: 2, mvt: 312 },
  { date: '04/15/2026', loc: 'TUM1', mat: 'LLY1001000P', qty: 66, gl: '6417T', order: 'INRLLY1000', cc: 'KMU0BQAAA0', desc: 'C38 U748 X2 32G 512G OLED 30 INV1', cny: 699063.66, pca: 'C38NB', doc: '4940199301', line: 2, mvt: 311 },
  { date: '04/18/2026', loc: 'TUM2', mat: 'ADP0650US', qty: 12, gl: '6417T', order: 'INRLLCN4IQ', cc: 'KMU0BQAAA0', desc: 'AC ADAP CHICONY W065RP53P 65W US C38', cny: 671.04, pca: 'C38NB', doc: '4940199410', line: 2, mvt: 311 },
  { date: '04/22/2026', loc: 'TUM1', mat: 'MYHP200QC1', qty: 116, gl: '6417T', order: 'INRMYHP200', cc: 'KMU0BQABC0', desc: 'Horizon PRO2 QC Glymur', cny: 1397945.86, pca: 'C38NB', doc: '4940199501', line: 2, mvt: 311 },
  { date: '04/25/2026', loc: 'TUM2', mat: 'BATT7000C38', qty: 6, gl: '6417T', order: 'INRMYHP200', cc: 'KMU0BQABC0', desc: 'BATT LI 4C 70WH C38 HPP', cny: 1864.27, pca: 'C38NB', doc: '4940199502', line: 2, mvt: 311 },
  { date: '05/12/2026', loc: 'TUM2', mat: 'SSD256GEM4', qty: 64, gl: '6417T', order: 'INRMYHP200', cc: 'KMU0BQABC0', desc: 'SSD_M 256G N4SP44 HFS256GEM4X182N C38', cny: 79541.74, pca: 'C38NB', doc: '4940201130', line: 2, mvt: 311 },
  { date: '05/28/2026', loc: 'TUM1', mat: 'LCM4PVT020', qty: 20, gl: '6417T', order: 'INRLLCM4IQ', cc: 'KMU0BQAAA0', desc: 'C5 Gen12 14" AMD Medusa PVT SKU2', cny: 84000, pca: 'C38NB', doc: '4940201502', line: 2, mvt: 311 },
  { date: '09/05/2026', loc: 'TUM1', mat: 'LCN4X4MP06', qty: 124, gl: '6417T', order: 'INRLLCN4IQ', cc: 'KMU0BQAAA0', desc: 'C5 Gen12 14" Intel NovaLake PVT SKU6', cny: 520800, pca: 'C38NB', doc: '4941022341', line: 2, mvt: 311 },
  { date: '11/08/2026', loc: 'TUM1', mat: 'LCN4X4MP07', qty: 206, gl: '6417T', order: 'INRLLCN4IQ', cc: 'KMU0BQAAA0', desc: 'C5 Gen12 14" Intel NovaLake MP SKU7', cny: 865200, pca: 'C38NB', doc: '4941338872', line: 2, mvt: 311 },
  { date: '11/20/2026', loc: 'TUM1', mat: 'LCN4X4MP06', qty: -198, gl: '6417RC', order: 'INRLLCN4IQ', cc: 'KMU0BQAAA0', desc: 'C5 Gen12 14" Intel NovaLake MP SKU6', cny: -831600, pca: 'C38NB', doc: '4941340015', line: 2, mvt: 312 },
  { date: '11/15/2026', loc: 'TUM1', mat: 'JOC1000OSR', qty: 7, gl: '6417T', order: 'IIRJOC1000', cc: 'KMU0BQAAC0', desc: 'AIO 390 24" FHD Intel Raptor Lake', cny: 28581.21, pca: 'C38AIO', doc: '4941350120', line: 2, mvt: 311 },
  { date: '11/25/2026', loc: 'TUM1', mat: 'MLY1000INV', qty: -42, gl: '6417RC', order: 'INRMLY1000', cc: 'KMU0BQABA0', desc: 'T89 NB Refresh common', cny: -285600, pca: 'T89NB', doc: '4941351980', line: 2, mvt: 312 }
];

/* 补齐 SAP 导出的 22 列字段（Plnt / 新Plnt / Header text / Item text / Reference /
 * Standard / ZBW2 / Amount(USD) / 費用屬性），样例数据按已有字段推导 */
var USD_RATE = 7.18;
DETAIL_ROWS.forEach(function (r, i) {
  r.plnt = '6417';
  r.newPlnt = '6417';
  r.htext = (r.gl === '6417T' ? '領用' : '退還') + ' ' + (r.cc || '');
  r.itext = r.desc;
  r.ref = r.doc ? ('PO' + r.doc.slice(-6)) : '';
  r.std = String(4200 + (i % 5) * 300);
  r.zbw2 = r.loc === 'TUM1' ? 'ZBW2-U' : 'ZBW2-C';
  r.usd = Math.round(r.cny / USD_RATE * 100) / 100;
  r.attr = r.gl === '6417T' ? '領用' : '退還';
});

/* ============================================================
 * 输出① 實際月度執行
 * ============================================================ */
var ACTUAL_ROWS = [
  { cat: '領用', year: 2026, month: 4, pcode: 'INRLLY1000', pname: 'Y5s Gen11 15.3" Intel PTH-H + NV GN22 BD2', dept: 'KMU0BQAAA0', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', price: 10591.8736, qty: 66, amt: 699063.66, budgetNo: 'N-2026-KMU0BQAAA0-006', updBy: 'Lilith_Yao', updAt: '2026-05-03' },
  { cat: '退還', year: 2026, month: 4, pcode: 'INRLLY1000', pname: 'Y5s Gen11 15.3" Intel PTH-H + NV GN22 BD2', dept: 'KMU0BQAAA0', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', price: 10540.9912, qty: -7, amt: -73786.94, budgetNo: 'N-2026-KMU0BQAAA0-006', updBy: 'Lilith_Yao', updAt: '2026-05-03' },
  { cat: '領用', year: 2026, month: 4, pcode: 'INRLLCN4IQ', pname: 'C5 Gen12 14" Intel NovaLake PCR Refresh', dept: 'KMU0BQAAA0', mg: 'C', mt: 'Adapter', cust: 'C38NB', cg: 'NPI', price: 55.92, qty: 12, amt: 671.04, budgetNo: '', updBy: 'Bruce_Mei', updAt: '2026-05-02' },
  { cat: '領用', year: 2026, month: 4, pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', dept: 'KMU0BQABC0', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', price: 12051.2574, qty: 116, amt: 1397945.86, budgetNo: 'N-2026-KMU0BQABC0-001', updBy: 'Kesee_Du', updAt: '2026-05-06' },
  { cat: '領用', year: 2026, month: 4, pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', dept: 'KMU0BQABC0', mg: 'C', mt: 'Battery', cust: 'C38NB', cg: 'NPI', price: 310.7115, qty: 6, amt: 1864.27, budgetNo: 'W-2026-KMU0BQABC0-001', updBy: 'Kesee_Du', updAt: '2026-05-06' },
  { cat: '領用', year: 2026, month: 5, pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', dept: 'KMU0BQABC0', mg: 'C', mt: 'SSD', cust: 'C38NB', cg: 'NPI', price: 1242.8397, qty: 64, amt: 79541.74, budgetNo: '', updBy: 'Kesee_Du', updAt: '2026-06-04' },
  { cat: '領用', year: 2026, month: 5, pcode: 'INRLLCM4IQ', pname: 'C5 Gen12 14" AMD Medusa PCR Refresh', dept: 'KMU0BQAAA0', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', price: 4200, qty: 20, amt: 84000, budgetNo: 'N-2026-KMU0BQAAA0-003', updBy: 'Bruce_Mei', updAt: '2026-06-03' },
  { cat: '領用', year: 2026, month: 9, pcode: 'INRLLCN4IQ', pname: 'C5 Gen12 14" Intel NovaLake PCR Refresh', dept: 'KMU0BQAAA0', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', price: 4200, qty: 124, amt: 520800, budgetNo: 'N-2026-KMU0BQAAA0-002', updBy: 'Bruce_Mei', updAt: '2026-10-02' },
  { cat: '領用', year: 2026, month: 11, pcode: 'INRLLCN4IQ', pname: 'C5 Gen12 14" Intel NovaLake PCR Refresh', dept: 'KMU0BQAAA0', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', price: 4200, qty: 206, amt: 865200, budgetNo: 'N-2026-KMU0BQAAA0-002', updBy: 'Bruce_Mei', updAt: '2026-12-02' },
  { cat: '退還', year: 2026, month: 11, pcode: 'INRLLCN4IQ', pname: 'C5 Gen12 14" Intel NovaLake PCR Refresh', dept: 'KMU0BQAAA0', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', price: 4200, qty: -198, amt: -831600, budgetNo: '', updBy: 'Bruce_Mei', updAt: '2026-12-02' },
  { cat: '領用', year: 2026, month: 11, pcode: 'IIRJOC1000', pname: 'AIO 390 24" FHD Intel Raptor Lake', dept: 'KMU0BQAAC0', mg: 'U', mt: 'Unit', cust: 'C38AIO', cg: 'OSR', price: 4083.03, qty: 7, amt: 28581.21, budgetNo: 'N-2026-KMU0BQAAC0-001', updBy: 'Bruce_Shen', updAt: '2026-12-03' },
  { cat: '退還', year: 2026, month: 11, pcode: 'INRMLY1000', pname: 'T89 NB Refresh common', dept: 'KMU0BQABA0', mg: 'U', mt: 'Unit', cust: 'T89NB', cg: 'INV', price: 6800, qty: -42, amt: -285600, budgetNo: 'N-2026-KMU0BQABA0-001', updBy: 'Kesee_Du', updAt: '2026-12-03' }
];

/* ============================================================
 * 输出② 預算月度及逐月推估
 * ============================================================ */
/* 当前报表月份 —— 决定推估版本号与可填月份区间
 * 规则：当前月 = 第 N 次推估，只填 N～12 月，前面有 N−1 个历史版本
 * 例：11 月 → 第 11 次推估，填 11–12 月，历史 1–10 共 10 版
 *     7 月  → 第 7 次推估，填 7–12 月，历史 1–6 共 6 版
 */
var REPORT = { year: 2026, month: 11 };

var EST_ROWS = [
  { no: 'N-2026-KMU0BQAAA0-002', month: 9,  cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCN4IQ', pname: 'C5 Gen12 14" Intel NovaLake PCR Refresh', price: 4200, bQty: 124, estPrev: 128, estCur: 124, saved: false, cancel: '' },
  { no: 'N-2026-KMU0BQAAA0-002', month: 11, cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCN4IQ', pname: 'C5 Gen12 14" Intel NovaLake PCR Refresh', price: 4200, bQty: 206, estPrev: 200, estCur: 203, saved: false, cancel: '' },
  { no: 'N-2026-KMU0BQAAA0-003', month: 5,  cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCM4IQ', pname: 'C5 Gen12 14" AMD Medusa PCR Refresh', price: 4200, bQty: 20,  estPrev: 20, estCur: 20, saved: false, cancel: '' },
  { no: 'N-2026-KMU0BQAAA0-003', month: 9,  cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCM4IQ', pname: 'C5 Gen12 14" AMD Medusa PCR Refresh', price: 4200, bQty: 77,  estPrev: 90, estCur: 84, saved: false, cancel: '' },
  { no: 'N-2026-KMU0BQAAA0-003', month: 11, cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCM4IQ', pname: 'C5 Gen12 14" AMD Medusa PCR Refresh', price: 4200, bQty: 134, estPrev: 116, estCur: 133, saved: false, cancel: '' },
  { no: 'N-2026-KMU0BQAAA0-004', month: 9,  cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCN6IQ', pname: 'C5 Gen12 16" Intel NovaLake PCR Refresh', price: 4200, bQty: 68,  estPrev: 72, estCur: 70, saved: false, cancel: '' },
  { no: 'N-2026-KMU0BQAAA0-005', month: 11, cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCM6IQ', pname: 'C5 Gen12 16" AMD Medusa PCR Refresh', price: 4200, bQty: 85,  estPrev: 90, estCur: 85, saved: false, cancel: '' },
  { no: 'N-2026-KMU0BQAAA0-006', month: 4,  cat: '領用', dept: 'KMU0BQAAA0', owner: 'Lilith_Yao', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLY1000', pname: 'Y5s Gen11 15.3" Intel PTH-H + NV GN22 BD2', price: 8039.85, bQty: 66, estPrev: 66, estCur: 66, saved: false, cancel: '' },
  { no: 'N-2026-KMU0BQABB0-001', month: 4,  cat: '領用', dept: 'KMU0BQABB0', owner: 'Annie_Pan', mg: 'U', mt: 'Unit', cust: 'C38AIO', cg: 'SW SUS', pcode: 'IIRG000000', pname: 'for C38 AIO common expense', price: 4556.2919, bQty: 43, estPrev: 30, estCur: 30, saved: false, cancel: '' },
  { no: 'N-2026-KMU0BQABC0-001', month: 4,  cat: '領用', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 5600, bQty: 120, estPrev: 120, estCur: 116, saved: false, cancel: '' },
  { no: 'N-2026-KMU0BQABC0-002', month: 5,  cat: '退還', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'P', mt: 'MB', cust: 'C38NB', cg: 'NPI', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 2800, bQty: -8, estPrev: -8, estCur: -8, saved: false, cancel: '' },
  { no: 'N-2026-KMU0BQABC0-003', month: 7,  cat: '退還', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 5600, bQty: -42, estPrev: -42, estCur: -42, saved: false, cancel: '' },
  { no: 'N-2026-KMU0BQAAC0-001', month: 11, cat: '領用', dept: 'KMU0BQAAC0', owner: 'Bruce_Shen', mg: 'U', mt: 'Unit', cust: 'C38AIO', cg: 'OSR', pcode: 'IIRJOC1000', pname: 'AIO 390 24" FHD Intel Raptor Lake', price: 4083.03, bQty: 7, estPrev: 7, estCur: 7, saved: false, cancel: '' },
  { no: 'N-2026-KMU0BQABA0-001', month: 4,  cat: '退還', dept: 'KMU0BQABA0', owner: 'Kesee_Du', mg: 'U', mt: 'Unit', cust: 'T89', cg: 'INV', pcode: 'INRMLY1000', pname: 'T89 NB Refresh common', price: 6800, bQty: -60, estPrev: -60, estCur: -55, saved: false, cancel: '' },
  { no: 'N-2026-KMU0BQABA0-001', month: 11, cat: '退還', dept: 'KMU0BQABA0', owner: 'Kesee_Du', mg: 'U', mt: 'Unit', cust: 'T89', cg: 'INV', pcode: 'INRMLY1000', pname: 'T89 NB Refresh common', price: 6800, bQty: -42, estPrev: -42, estCur: -42, saved: false, cancel: '' }
];

/* ============================================================
 * 输出③ 預算執行比對表（字段对照 202604-11 v05 源表 36 列）
 * 样例 7 行为源表真实数据；origNo 为迁移前原编码（Q10 建议保留）
 * 注意：源表 CUST 列 275 行全部为空，客户归属需靠部门↔客户推导
 * ============================================================ */
var COMPARE_ROWS = [
  { origNo: 'B2026-0131', no: 'N-2026-KMU0BQABC0-001', year: 2026, month: 4, cat: '領用', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'U', mt: 'Unit', cust: '', cg: 'NPI', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 5600, bQty: 120, bAmt: 672000, aQty: 116, aAmt: 1397945.861818, dQty: -4, dAmt: 725945.861818, rate: 0.9666667, bFirst: 4, aFirst: 4, tEnum: 'A. 月份一致', qEnum: 'D. 增加/減少 領用、退還 4', sEnum: 'C. 時間與數量一致，單價差異', estQty: 120, estAmt: 672000, aPrice: 12051.257429, qtyVar: -22400, priceVar: 748345.861818, reason: '', detail: '', action: '', updBy: '', review: '', cancel: '' },
  { origNo: 'B2026-0279', no: 'N-2026-KMU0BQABC0-002', year: 2026, month: 5, cat: '退還', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'P', mt: 'MB', cust: '', cg: 'NPI', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 2800, bQty: -8, bAmt: -22400, aQty: 0, aAmt: 0, dQty: 8, dAmt: 22400, rate: 0, bFirst: 5, aFirst: null, tEnum: '', qEnum: 'B. 有預算未執行 8', sEnum: 'A. 全年未執行', estQty: -8, estAmt: -22400, aPrice: null, qtyVar: 22400, priceVar: null, reason: '', detail: '', action: '', updBy: '', review: '', cancel: '' },
  { origNo: 'B2026-0280', no: 'N-2026-KMU0BQABC0-003', year: 2026, month: 7, cat: '退還', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'U', mt: 'Unit', cust: '', cg: 'NPI', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 5600, bQty: -42, bAmt: -235200, aQty: 38, aAmt: 400908.403056, dQty: 80, dAmt: 636108.403056, rate: -0.9047619, bFirst: 7, aFirst: 7, tEnum: 'A. 月份一致', qEnum: 'D. 增加/減少 領用、退還 80', sEnum: 'C. 時間與數量一致，單價差異', estQty: -42, estAmt: -235200, aPrice: 10550.221133, qtyVar: 448000, priceVar: 188108.403056, reason: '', detail: '', action: '', updBy: '', review: '', cancel: '' },
  { origNo: 'B2026-0218', no: 'N-2026-KMU0BQABA0-001', year: 2026, month: 4, cat: '退還', dept: 'KMU0BQABA0', owner: 'Kelly_Zhou', mg: 'U', mt: 'Unit', cust: '', cg: 'NPI', pcode: 'INRKLCA400', pname: 'C5 GenXI 14" Hawk point', price: 4200, bQty: -12, bAmt: -50400, aQty: 0, aAmt: 0, dQty: 12, dAmt: 50400, rate: 0, bFirst: 4, aFirst: 5, tEnum: 'C. 時間延後 1 月', qEnum: 'D. 增加/減少 領用、退還 36', sEnum: 'D. 推遲或提前 1 月', estQty: -12, estAmt: -50400, aPrice: null, qtyVar: 50400, priceVar: null, reason: '', detail: '', action: '', updBy: '', review: '', cancel: '' },
  { origNo: 'B2026-0219', no: 'N-2026-KMU0BQABA0-002', year: 2026, month: 4, cat: '退還', dept: 'KMU0BQABA0', owner: 'Kelly_Zhou', mg: 'U', mt: 'Unit', cust: '', cg: 'NPI', pcode: 'INRKLCA500', pname: 'C5 GenXI 15" Hawk point', price: 4200, bQty: -24, bAmt: -100800, aQty: 0, aAmt: 0, dQty: 24, dAmt: 100800, rate: 0, bFirst: 4, aFirst: 5, tEnum: 'C. 時間延後 1 月', qEnum: 'D. 增加/減少 領用、退還 36', sEnum: 'D. 推遲或提前 1 月', estQty: -24, estAmt: -100800, aPrice: null, qtyVar: 100800, priceVar: null, reason: '', detail: '', action: '', updBy: '', review: '', cancel: '' },
  { origNo: 'B2026-0055', no: 'N-2026-KMU0BQAAC0-001', year: 2026, month: 11, cat: '領用', dept: 'KMU0BQAAC0', owner: 'Bruce_Shen', mg: 'U', mt: 'Unit', cust: '', cg: 'OSR', pcode: 'IIRJOC1000', pname: 'AIO 390 24" FHD Intel Raptor Lake', price: 4083.03, bQty: 7, bAmt: 28581.21, aQty: 7, aAmt: 12215.99, dQty: 0, dAmt: -16365.22, rate: 1, bFirst: 11, aFirst: 11, tEnum: 'A. 月份一致', qEnum: 'A. 數量一致', sEnum: 'C. 時間與數量一致，單價差異', estQty: 7, estAmt: 28581.21, aPrice: 1745.140985, qtyVar: 0, priceVar: -16365.223105, reason: '', detail: '', action: '', updBy: '', review: '', cancel: '' },
  { origNo: 'B2026-0056', no: 'N-2026-KMU0BQAAC0-002', year: 2026, month: 11, cat: '領用', dept: 'KMU0BQAAC0', owner: 'Bruce_Shen', mg: 'U', mt: 'Unit', cust: '', cg: 'OSR', pcode: 'IIRJOC7000', pname: 'AIO 390 27" FHD Intel Raptor Lake', price: 4451.37, bQty: 4, bAmt: 17805.48, aQty: 4, aAmt: 8738.6, dQty: 0, dAmt: -9066.88, rate: 1, bFirst: 11, aFirst: 11, tEnum: 'A. 月份一致', qEnum: 'A. 數量一致', sEnum: 'C. 時間與數量一致，單價差異', estQty: 4, estAmt: 17805.48, aPrice: 2184.650055, qtyVar: 0, priceVar: -9066.87978, reason: '', detail: '', action: '', updBy: '', review: '', cancel: '' }
];

/* 比对表真实统计（源表 275 行全量） */
var COMPARE_STATS = {
  rows: 275,
  budgetAmt: 7391607.15,
  actualAmt: 626423.81,
  estAmt: -1753966.62,
  qtyVarAmt: -7898459.09,
  priceVarAmt: 1133275.75,
  time: { A: 42, B: 0, C: 5, blank: 228 },
  qty: { A: 19, B: 150, C: 0, D: 28, blank: 78 },
  sum: { A: 150, B: 0, C: 42, D: 5, blank: 78 },
  reasonFilled: 0, detailFilled: 0, actionFilled: 0, reviewFilled: 52, cancelFilled: 0,
  custBlank: 275,
  conclusion: [
    { lv: 'bad', t: '「全年未執行」占 150 / 275 行（55%）', d: '实际金额合计仅 626,423.81，预算 7,391,607.15 —— 已执行不足 9%。说明 4–11 月实际数据未完整并入，或大量预算行本年不会发生，这两种含义完全不同，需业务方确认。' },
    { lv: 'bad', t: '差異原因 / 原因說明 / 改進措施 三列全空（0 / 275）', d: '比對表的核心价值是解释差异，但目前一行未填。審核狀態也只有 52 行有值。系统上线必须把这三列做成必填，否则报表只是数字堆。' },
    { lv: 'warn', t: '時間一致的仅 42 行，延後 5 行，其餘 228 行无执行首月', d: '时间维度几乎无法比较：有预算未执行的行（150）根本没有实际发生，时间对比留空；78 行预算与实际都为 0，属空行，建议在报表中默认隐藏。' },
    { lv: 'warn', t: '數量列的 xx 数是「预算编码全年口径」，不是本行数量', d: '如 B2026-0218 本行差异 12，但对比_数量显示 36。需在报表图例中说明，否则读者会误判。' },
    { lv: 'bad', t: 'CUST 列 275 行全部为空', d: '比对表无法直接按客户归集，费用比较只能靠「部门 ↔ 客户别」推导。这会导致 Total 行与部门明细不一致（见费用比较页）。' },
    { lv: 'warn', t: '量差金额 −7,898,459 远大于价差金额 1,133,276', d: '差异主要来自数量（未执行），不是单价。若只看金额差异会误判为价格问题，需分列呈现。' }
  ]
};

/* ============================================================
 * 输出④ 費用比較（对照 202604-11 v05「費用比較」sheet 20 列）
 * 每行 9 个数字：总 / 領用 / 退還 三组 × 预算·推估·实际
 * 源表结构：每个客户一行 Total + 若干部门行；末尾「合計」行
 * ============================================================ */
var COST_ROWS = [
  { cust: 'A08',    dept: 'Total',      b: 0,        e: 0,        a: 0, ub: 0,       ue: 0,       ua: 0, rb: 0,        re: 0,        ra: 0 },
  { cust: 'C38AIO', dept: 'Total',      b: 0,        e: 0,        a: 0, ub: 0,       ue: 0,       ua: 0, rb: 0,        re: 0,        ra: 0 },
  { cust: 'C38AIO', dept: 'KMU0BQAAC0', b: -1248247, e: -1247397, a: 0, ub: 0,       ue: 0,       ua: 0, rb: -1248247, re: -1247397, ra: 0 },
  { cust: 'C38AIO', dept: 'KMU0BQABB0', b: -33239,   e: -30682,   a: 0, ub: 0,       ue: 0,       ua: 0, rb: -33239,   re: -30682,   ra: 0 },
  { cust: 'C38NB',  dept: 'Total',      b: -207200,  e: -207200,  a: 0, ub: 0,       ue: 0,       ua: 0, rb: -207200,  re: -207200,  ra: 0 },
  { cust: 'C38NB',  dept: 'KMU0BQAAB0', b: 100800,   e: 58800,    a: 0, ub: 1348200, ue: 1268400, ua: 0, rb: -1247400, re: -1209600, ra: 0 },
  { cust: 'T12',    dept: 'Total',      b: 0,        e: 0,        a: 0, ub: 0,       ue: 0,       ua: 0, rb: 0,        re: 0,        ra: 0 },
  { cust: 'T88',    dept: 'Total',      b: 0,        e: 0,        a: 0, ub: 0,       ue: 0,       ua: 0, rb: 0,        re: 0,        ra: 0 },
  { cust: 'T88',    dept: 'KMU0BQABA0', b: -88088,   e: -88088,   a: 0, ub: 0,       ue: 0,       ua: 0, rb: -88088,   re: -88088,   ra: 0 },
  { cust: 'T89',    dept: 'Total',      b: 0,        e: 0,        a: 0, ub: 0,       ue: 0,       ua: 0, rb: 0,        re: 0,        ra: 0 },
  { cust: 'T89',    dept: 'KMU0BQABA0', b: -201600,  e: -239400,  a: 0, ub: 285600,  ue: 260400,  ua: 0, rb: -487200,  re: -499800,  ra: 0 },
  { cust: 'T99WS',  dept: 'Total',      b: 0,        e: 0,        a: 0, ub: 0,       ue: 0,       ua: 0, rb: 0,        re: 0,        ra: 0 }
];

/* 源表「合計」行（真实值） */
var COST_TOTAL = { b: -1677574, e: -1753967, a: 0, ub: 1633800, ue: 1528800, ua: 0, rb: -3311374, re: -3282767, ra: 0 };

/* 按 BU 汇总（客户 → BU_MAP 归集；差異 D = 實際 B + 推估 C − 預算 A） */
var COST_BU = [
  { bu: 'PCRD3', tb: -1180686, ta: 0, te: -1219279, ub: 1348200, ua: 0, ue: 1268400, rb: -2528886, ra: 0, re: -2487679, note: 'C38NB + C38AIO + T99WS' },
  { bu: 'APRD2', tb: -289688,  ta: 0, te: -327488,  ub: 285600,  ua: 0, ue: 260400,  rb: -575288,  ra: 0, re: -587888,  note: 'A08 + T12 + T88 + T89' },
  { bu: 'APDQA', tb: 0,        ta: 0, te: 0,        ub: 0,       ua: 0, ue: 0,       rb: 0,        ra: 0, re: 0,        note: 'BU sheet 未给出该 BU 的客户映射' }
];

var COST_NOTES = [
  { lv: 'bad', t: '实际金额全为 0', d: '总 / 領用 / 退還 三个口径的实际金额都是 0，说明 4–11 月实际数据未并入本版报表。若按此发布，会得出「全年几乎没花钱」的错误结论。' },
  { lv: 'bad', t: '客户 Total 行与部门明细不一致', d: 'C38AIO 的 Total 是 0，但明细 KMU0BQAAC0 −1,248,247 + KMU0BQABB0 −33,239；C38NB 的 Total −207,200 也不等于明细 KMU0BQAAB0 的 +100,800。根因是比对表 CUST 列全空，客户归集丢失。' },
  { lv: 'warn', t: '源表「合計」−1,677,574 与部门明细归集 −1,470,374 差 −207,200', d: '差额正好等于 C38NB 的 Total 行，说明合计口径把 Total 行与明细行混用。建议统一为「只汇总部门明细行」，Total 行由系统算，不允许手填。' },
  { lv: 'warn', t: '两个 BU 都是推估比预算更负，即预计超支', d: 'PCRD3 预算 −1,180,686 → 推估 −1,219,279（超 −38,593）；APRD2 预算 −289,688 → 推估 −327,488（超 −37,800）。分项看是退還增加（−2,528,886 → −2,487,679 略减）而領用减少（1,348,200 → 1,268,400），净额仍走坏。' },
  { lv: 'warn', t: 'APDQA 在源表 BU 段出现，但 BU sheet 未给出对应客户', d: '源表 BU 段有 PCRD3 / APRD2 / APDQA 三组，BU sheet 只覆盖 PCRD3 与 APRD2 共 11 个客户。需补 APDQA 的客户清单，否则该段永远为 0。' }
];

/* ============================================================
 * 实测事实（202604-11 v05 Raw DataN.xlsx）
 * ============================================================ */
/* ============================================================
 * 部门主档年度维护状态（DDIS PersonalInfo.Departments）
 * 部门信息每年 1 月上传；当年未上传会直接影响预算编码生成
 * ============================================================ */
var DEPT_YEARS = [
  { year: 2024, count: 58, synced: '2024-01-12', status: 'ok',      note: '' },
  { year: 2025, count: 61, synced: '2025-01-09', status: 'ok',      note: '' },
  { year: 2026, count: 6,  synced: '2026-01-08', status: 'partial', note: '样例仅 6 个部门，正式应有完整清单' },
  { year: 2027, count: 0,  synced: '—',          status: 'missing', note: '尚未维护：1 月上传前，2027 年预算编码无法生成' }
];

/* ============================================================
 * 数据就绪检查：编码 / 统计所依赖的配置是否已维护
 * ============================================================ */
var READINESS = [
  { k: 'dept2027', name: '2027 年度部门主档', src: 'DDIS Departments', year: 2027, status: 'block',
    impact: '预算编码第 3 段取不到值，<strong>无法生成编码</strong>；按部门归集的预算 / 比对 / 费用比较全部为空',
    scope: '编码生成 + 全部统计', fix: 'PersonalInfo 上传 2027 年度部门信息后，到「配置 · 部门与厂区」立即同步' },
  { k: 'dept2026', name: '2026 年度部门主档', src: 'DDIS Departments', year: 2026, status: 'warn',
    impact: '当前仅 6 个部门（样例），部门不全时历史预算行的部门代码会失效',
    scope: '按部门归集', fix: '核对 2026 年度部门清单完整性' },
  { k: 'mat', name: '物料分类规则', src: '本系统配置', year: 2026, status: 'ok',
    impact: '决定 Matrial_Type / Material_Group', scope: '输出①③④', fix: '—' },
  { k: 'alias', name: '客户别名映射', src: '本系统配置', year: 2026, status: 'warn',
    impact: 'T99WS 预算侧仍为「待补登」，明细若有 T99WS 发生额会归不到客户',
    scope: '按客户归集', fix: '补齐 T99WS 的预算侧 CUST（Q4）' },
  { k: 'bu', name: '客户 BU 对应', src: '本系统配置', year: 2026, status: 'warn',
    impact: 'APDQA 无对应客户，费用比较 BU 段该组永远为 0',
    scope: 'BU 汇总', fix: '补 APDQA 客户清单（Q18）' },
  { k: 'machine', name: '机种与 Phase 时间', src: '机种 API（第二期）', year: 2026, status: 'ok',
    impact: '第一期手填，不阻断', scope: '预算发生月份', fix: '—' }
];

/* 配置变更历史：配置项一律带年度与生效区间，避免改动影响往年 */
var CFG_HISTORY = [
  { at: '2026-01-10 09:12', item: '部门与厂区',   target: '2026 年度',        change: '同步 6 个部门（新增）',              by: 'admin' },
  { at: '2026-01-15 14:03', item: '客户别名映射', target: 'T88WS → T88',      change: '新增映射',                          by: 'admin' },
  { at: '2026-02-02 10:41', item: '物料分类规则', target: '优先级 7',         change: 'TUM2-ADP → Adapter',                by: 'admin' },
  { at: '2026-03-18 16:20', item: '客户 BU 对应', target: 'T99WS',            change: '新增 → PCRD3',                      by: 'admin' },
  { at: '2026-12-03 11:05', item: '预算编码规则', target: '全年度',           change: '去掉 EX- 前缀，改为 N-/W- 开头',    by: 'admin' }
];

/* 配置生效年度：since 为空视为历史既有；改为某年则从该年起生效 */
var CFG_YEAR = 2026;

/* ============================================================
 * 推估版本矩阵：当年所有版本并列显示，当月版本在最左
 * 版本 V_N 只含 N–12 月推估值；N 之前的月份由实际取代，显示「—」
 * ============================================================ */
var EST_METRIC = 'qty';        // qty = 数量 / amt = 金额
var EST_FOCUS = null;          // 版本列表点击后高亮的列
var EST_PRICE_AVG = 8500;      // 演示用平均单价
var EST_BASE_QTY = [0, 40, 55, 70, 90, 110, 130, 150, 170, 190, 210, 230, 250];
var EST_MATRIX = [];
(function () {
  for (var v = 1; v <= 12; v++) {
    var vals = {};
    for (var m = v; m <= 12; m++) {
      vals[m] = Math.round(EST_BASE_QTY[m] * (1 + (12 - v) * 0.015));
    }
    EST_MATRIX.push({
      ver: v,
      savedAt: '2026-' + (v < 10 ? '0' + v : v) + '-28 17:00',
      by: 'admin',
      values: vals
    });
  }
})();

/* ============================================================
 * 预算编码取号与回收：保证连续、不跳号
 * used = 已占用号段；recycled = 已作废且从未被引用、可复用的号
 * ============================================================ */
var CODE_SEQ = [
  { year: 2026, dept: 'KMU0BQAAB0', used: ['001', '002', '003', '004', '005'], recycled: ['003'],
    note: '003 单据已作废，且未被任何推估 / 比对 / 实际执行引用 → 回收复用' },
  { year: 2026, dept: 'KMU0BQAAA0', used: ['001', '002'], recycled: [], note: '' },
  { year: 2026, dept: 'KMU0BQABC0', used: ['001', '002', '003'], recycled: [], note: '' }
];

/* 取号：优先回收池最小号，否则 MAX+1；只在保存成功时占用 */
function nextSeq(year, dept) {
  var rec = null;
  CODE_SEQ.forEach(function (r) { if (r.year === year && r.dept === dept) rec = r; });
  if (!rec) return '001';
  if (rec.recycled && rec.recycled.length) return rec.recycled.slice().sort()[0];
  var max = 0;
  rec.used.forEach(function (s) { var n = parseInt(s, 10); if (n > max) max = n; });
  return ('00' + (max + 1)).slice(-3);
}

var FACTS = {
  budgetRows: 263,
  budgetTotal: 7101285.09,
  budgetProjects: 122,
  detailRows: 13203,
  detailOrders: 142,
  detailMonths: 8,
  detailNetAmt: 4792591.25,
  detailUsage: 53884747.45,
  detailReturn: -49092156.20,
  detailTUM1: 11635,
  detailTUM2: 1568,
  actualAggRows: 1225,
  actualMatched: 0,
  estVersions: 8,
  budgetExpandRows: 240,
  compareRows: 275,
  compareReasonFilled: 0,
  costRows: 177,
  budgetAmt: 7391607.15,
  actualAmt: 626423.81,
  estAmt: -1753966.62
};

/* ============================================================
 * 需求确认清单（Q1–Q9 已答复，标记为已确认；Q10–Q12 待确认）
 * ============================================================ */
var REQ_ITEMS = [
  { id: 'Q1', pri: 'done', tag: '流程', title: '「對應預算編號」填写责任与关账约束',
    fact: '预算负责人填写；当月内均可填；<strong>必须填完才能关账</strong>。',
    ask: '', answer: '预算负责人 / 当月可填 / 未填不可关账' },
  { id: 'Q2', pri: 'done', tag: '规则', title: '物料分类规则',
    fact: '依「物料分类规则」sheet，共 <strong>22 条</strong>，按优先级匹配命中即停。同时需要<strong>仅管理员可见的维护页面</strong>。',
    ask: '', answer: '22 条规则已录入，见「配置」页；需管理员权限维护页' },
  { id: 'Q3', pri: 'done', tag: '流程', title: '逐月推估填写与版本',
    fact: '预算负责人填写；当月内均可填；<strong>取消标记不自动归零</strong>，后续月份仍可能有数据。',
    ask: '', answer: '预算负责人 / 当月可填 / 取消不归零' },
  { id: 'Q4', pri: 'done', tag: '数据', title: '客户 T99WS 处理',
    fact: '预算侧需<strong>补登 T99WS 预算</strong>；目前无实际数据，后续会有。',
    ask: '', answer: '预算侧补登，已列入待办' },
  { id: 'Q5', pri: 'done', tag: '逻辑', title: '料件是否纳入比对',
    fact: '预算里<strong>也会编物料</strong>，只是本期数据没有；料件与整机<strong>一起比对</strong>。',
    ask: '', answer: '一起比对（匹配键含物料组+类型）' },
  { id: 'Q6', pri: 'done', tag: '口径', title: '費用比較的月份边界',
    fact: '报表月份为 N 时，實際 = 1～(N−1) 月累计，推估 = N～12 月合计。<strong>不会有当月数据</strong>，当月实际下个月才能获取。',
    ask: '', answer: '實際 1~(N-1)；推估 N~12；无当月' },
  { id: 'Q7', pri: 'done', tag: '口径', title: '财年定义',
    fact: '按<strong>自然年 1–12 月</strong>；明细只给 4 月是举例，1–3 月会分别上传。',
    ask: '', answer: '自然年 1-12 月' },
  { id: 'Q8', pri: 'done', tag: '验收', title: '验收基准',
    fact: '以「<strong>预算明细 + 月度明细两份输入重新算出的结果</strong>」为准。',
    ask: '', answer: '以两份输入重算结果为准' },
  { id: 'Q9', pri: 'done', tag: '数据', title: '月度明细重复上传',
    fact: '<strong>整月替换</strong>。',
    ask: '', answer: '整月替换' },
  { id: 'Q15', pri: 'done', tag: '范围', title: '机种输入的阶段划分',
    fact: '<strong>第一期</strong>：机种 / Phase / 发生月份 / 数量全部<strong>手动输入</strong>，不做下拉。<strong>第二期</strong>：机种改为机种 API 下拉（不可手写），同步机种时间，Phase 时间变更自动迁移月份。',
    ask: '', answer: '第一期手填；机种 API 下拉排第二期' },
  { id: 'Q16', pri: 'done', tag: '规则', title: '预算内外是否需要人工选择',
    fact: '需要。手动录入预算时须先选<strong>预算类型（预算内 / 预算外）</strong>，据此决定编码第 3 段取 <span class="code">N</span> 或 <span class="code">W</span>；预算外行同时进入预算外登记。',
    ask: '', answer: '弹窗内选预算类型，编码随之生成' },
  { id: 'Q17', pri: 'done', tag: '基础', title: '客户 BU 对应关系',
    fact: '依据 Raw Data「BU」sheet，客户别 → BU 共 11 条（PCRD3 / APRD2）。需<strong>可手动维护</strong>，并用于费用比较的 BU 汇总。',
    ask: '', answer: '已建「配置 · 客户 BU 对应」维护页' },
  { id: 'Q10', pri: 'p1', tag: '待确认', title: '一码多名与预算编码迁移',
    fact: '原表 3 个 ProjectCode 存在多个名称（INRJLVI600 / INRLLS7Q00 / INRJLG5000）。另外编码格式将从 <code>B2026-0001</code> 改为 <code>N-2026-KMU0BQAAA0-001</code>，历史 263 条需批量迁移。',
    ask: '请确认：① 一码多名以哪条为准？是否需要系统强制一码一名？② 历史预算编码迁移时，是否需要保留旧编码供追溯（建议加一列「原编码」）？' },
  { id: 'Q11', pri: 'l1', tag: '待确认', title: '部门与客户别的对应关系是否唯一',
    fact: 'DDIS <code>PersonalInfo.Departments</code> 的 <code>Customer</code> 是单值字段，但一个部门可能服务多个客户（如 KMU0BQABC0 既有 C38NB 也有 C38AIO 的发生额）。另外 <code>Plants</code>（厂区）需确认取值口径（KS / CD / 其他）。',
    ask: '请确认：① 一个部门是否可能对应多个客户？若会，是拆成子部门还是在预算行上直接选客户？② 厂区取值是 KS / CD 两种还是更多？③ 部门数据同步频率与由谁维护？' },
  { id: 'Q12', pri: 'l1', tag: '待确认', title: '机种 API 接口规格与 Phase 映射',
    fact: '<strong>（第二期）</strong>需求明确：机种下拉来自其他机种 API，不可手写；Phase 时间变更要自动更新本系统月份。但接口规格、Phase 名称集合、以及"一个预算行对应多个 Phase"（如 PVT+MP）时的月份拆分规则尚未确定。',
    ask: '请确认：① 机种 API 的地址、鉴权方式、返回字段与调用频率？② Phase 名称固定为 EVT / DVT / PVT / MP 吗？③ 一个预算行涉及多个 Phase 时，是每个 Phase 一行预算，还是一行内按 Phase 拆分数量？' },
  { id: 'Q13', pri: 'l2', tag: '待确认', title: '预算外编码的「外」标识与审批流',
    fact: '新编码格式 <code>&lt;内/外&gt;-&lt;年度&gt;-&lt;部门代码&gt;-&lt;3位流水&gt;</code>，示例为 <code>N-2026-KMU0BQAAB0-001</code>，即预算内为 N。<strong>预算外的标识字母尚未明确</strong>（原型暂用 W）。',
    ask: '请确认：① 预算外标识用 <code>W</code> 还是其他字母？② 预算外登记是否需要审批流（DQA 登记 + 部门主管确认）？③ 预算外编码生成后，实际单据未挂接是否阻断关账（原规则 sheet 有此要求）？' },
  { id: 'Q14', pri: 'l2', tag: '待确认', title: 'BEXM001 导出是否属本期',
    fact: '之前提供的 6417-BEXM001_Upload-1208.xlsx（Year / Plan Version / 部門代碼 / 科目 / Internal Order / 12 月金额）结构与预算明细不同，本次需求未提及。',
    ask: '请确认 BEXM001 导出属于本期还是后续阶段？若属本期，需提供 Internal Order ↔ ProjectCode 映射表。' },
  { id: 'Q18', pri: 'l1', tag: '待确认', title: 'BU 段的 APDQA 缺客户清单，且实际金额全为 0',
    fact: '源表費用比較的 BU 段有 PCRD3 / APRD2 / APDQA，但「BU」sheet 只映射了 PCRD3 与 APRD2（11 个客户）。另外本版 4–11 月实际金额三个口径全为 0。',
    ask: '请确认：① APDQA 包含哪些客户？② 实际金额为 0 是数据未并入，还是本期确实无实际发生？③ 比对表 CUST 列能否补上（现 275 行全空），否则客户归集只能靠部门推导。' }
];
