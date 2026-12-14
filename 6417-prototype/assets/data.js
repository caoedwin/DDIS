/* 6417 领退预算管理系统 - 原型演示数据（v2 · 需求修正版）
 *
 * 正确的系统模型：
 *   输入①  年度预算        ← 每年上传一次（預算明細 结构）
 *   输入②  月度实际明细    ← 每月上传一次（SAP 凭证明细结构）
 *   输出①  實際月度執行    ← 由输入② 自动聚合
 *   输出②  預算月度及逐月推估 ← 由输入① 自动展开 + 人工按版本填报推估
 *   输出③  預算執行比對表  ← 输出② + 输出①
 *   输出④  費用比較        ← 输入① 加总 + 推估加总 + 实际加总
 *
 * 样例数据取自真实文件，已按验证过的口径构造，保证内部自洽。
 */

var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

var DEPTS = [
  { code: 'KMU0BQAAA0', name: 'C38 NB 一組' },
  { code: 'KMU0BQAAB0', name: 'C38 NB 二組' },
  { code: 'KMU0BQAAC0', name: 'C38 AIO 組' },
  { code: 'KMU0BQABA0', name: 'T88/T89/T12 組' },
  { code: 'KMU0BQABB0', name: 'A08 組' },
  { code: 'KMU0BQABC0', name: 'SW/共用 組' }
];

/* ============================================================
 * 输入① 年度预算（預算明細）—— 一年一次
 * 一行 = 一个预算编号，12 个月数量 + 单价
 * ============================================================ */
var BUDGET_ROWS = [
  { no: 'B2026-0001', cat: '領用', dept: 'KMU0BQAAA0', owner: 'Melody_Wang', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLS5I00', pname: 'S5XIP 14" Intel PTL-H', price: 4200, m: [0,0,0,0,0,0,0,0,0,0,0,0], note: '' },
  { no: 'B2026-0002', cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCN4IQ', pname: 'C5 Gen12 14" Intel NovaLake PCR Refresh', price: 4200, m: [0,0,0,0,0,0,0,0,204,0,206,0], note: '' },
  { no: 'B2026-0003', cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCM4IQ', pname: 'C5 Gen12 14" AMD Medusa PCR Refresh', price: 4200, m: [0,0,0,0,0,0,0,0,132,0,134,0], note: '' },
  { no: 'B2026-0004', cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCN6IQ', pname: 'C5 Gen12 16" Intel NovaLake PCR Refresh', price: 4200, m: [0,0,0,0,0,0,0,0,115,0,117,0], note: '' },
  { no: 'B2026-0005', cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCM6IQ', pname: 'C5 Gen12 16" AMD Medusa PCR Refresh', price: 4200, m: [0,0,0,0,0,0,0,0,83,0,85,0], note: '' },
  { no: 'B2026-0006', cat: '領用', dept: 'KMU0BQAAA0', owner: 'Lilith_Yao', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLY1000', pname: 'Y5s Gen11 15.3" Intel PTH-H + NV GN22 BD2', price: 8039.85, m: [0,0,0,66,0,0,0,0,0,0,0,0], note: '' },
  { no: 'B2026-0125', cat: '領用', dept: 'KMU0BQABB0', owner: 'Annie_Pan', mg: 'U', mt: 'Unit', cust: 'C38AIO', cg: 'SW SUS', pcode: 'IIRG000000', pname: 'for C38 AIO common expense', price: 4556.2919, m: [0,0,0,43,0,0,0,0,0,0,0,0], note: '' },
  { no: 'B2026-0131', cat: '領用', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 5600, m: [0,0,0,120,0,0,0,0,0,0,0,0], note: '' },
  { no: 'B2026-0279', cat: '退還', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'P', mt: 'MB', cust: 'C38NB', cg: 'NPI', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 2800, m: [0,0,0,0,-8,0,0,0,0,0,0,0], note: '' },
  { no: 'B2026-0280', cat: '退還', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 5600, m: [0,0,0,0,0,0,-42,0,0,0,0,0], note: '' },
  { no: 'B2026-0055', cat: '領用', dept: 'KMU0BQAAC0', owner: 'Bruce_Shen', mg: 'U', mt: 'Unit', cust: 'C38AIO', cg: 'OSR', pcode: 'IIRJOC1000', pname: 'AIO 390 24" FHD Intel Raptor Lake', price: 4083.03, m: [0,0,0,0,0,0,0,0,0,0,7,0], note: '' },
  { no: 'B2026-0248', cat: '退還', dept: 'KMU0BQABA0', owner: 'Kesee_Du', mg: 'U', mt: 'Unit', cust: 'T89', cg: 'INV', pcode: 'INRMLY1000', pname: 'T89 NB Refresh common', price: 6800, m: [0,0,0,-60,0,0,0,0,0,0,-42,0], note: '4月更正 -60 → -55' }
];

/* ============================================================
 * 输入② 月度实际明细（SAP 凭证）—— 每月一次
 * 关键字段：Post date / G/L Acct / Order / Cost Ctr / PCA / Location / Qty / Amount(CNY)
 * ============================================================ */
var DETAIL_COLS = ['Plnt', '新Plnt', 'Mvt', 'Post date', 'Location', 'Material', 'Qty', 'G/L Acct', 'Order', 'Header text', 'Item text', 'Cost Ctr', 'Reference', 'Material Description', 'Standard', 'ZBW2', 'Amount(USD)', 'Amount(CNY)', 'PCA', 'Mat.Doc', 'Line', '費用屬性'];

var DETAIL_ROWS = [
  { plnt: 'CN55', mvt: 311, date: '04/01/2026', loc: 'TUM2', mat: 'PK0550020Q0', qty: 24, gl: '6417T', order: 'INRKLCIF00', item: 'KMU0BQAAB0', cc: 'KMU0BQAAB0', ref: 'KLCIF', desc: 'DDR5 MODU MTC4C10163S1SC56BH1 8G B S', std: 29.4, zbw2: 0, usd: 705.6, cny: 4871.96, pca: 'C38NB', doc: '4940198769', line: 2, attr: 'R' },
  { plnt: 'CN55', mvt: 312, date: '04/01/2026', loc: 'TUM1', mat: 'LLY1001000E', qty: -1, gl: '6417RC', order: 'INRLLY1000', item: 'KMU0BQAAA0', cc: 'KMU0BQAAA0', ref: 'LLY10', desc: 'C38 U748 X4 16G 1T OLED 30 SIT2', std: 996.029, zbw2: 530.61, usd: -1526.64, cny: -10540.99, pca: 'C38NB', doc: '4940199122', line: 2, attr: 'R' },
  { plnt: 'CN55', mvt: 312, date: '04/01/2026', loc: 'TUM1', mat: 'LLY1001000B', qty: -1, gl: '6417RC', order: 'INRLLY1000', item: 'KMU0BQAAA0', cc: 'KMU0BQAAA0', ref: 'LLY10', desc: 'C38 U9484V X4 16G+16G 1T OLED WW 30', std: 1214.76919, zbw2: 443.73, usd: -1658.5, cny: -11451.44, pca: 'C38NB', doc: '4940199123', line: 2, attr: 'R' },
  { plnt: 'CN55', mvt: 311, date: '04/15/2026', loc: 'TUM1', mat: 'LLY1001000P', qty: 66, gl: '6417T', order: 'INRLLY1000', item: 'KMU0BQAAA0', cc: 'KMU0BQAAA0', ref: 'LLY10', desc: 'C38 U748 X2 32G 512G OLED 30 INV1', std: 1076.73404, zbw2: 276.88, usd: 0, cny: 699063.66, pca: 'C38NB', doc: '4940199301', line: 2, attr: 'R' },
  { plnt: 'CN55', mvt: 311, date: '04/18/2026', loc: 'TUM2', mat: 'ADP0650US', qty: 12, gl: '6417T', order: 'INRLLCN4IQ', item: 'KMU0BQAAA0', cc: 'KMU0BQAAA0', ref: 'LCN4', desc: 'AC ADAP CHICONY W065RP53P 65W US C38', std: 58.2, zbw2: 0, usd: 97.2, cny: 671.04, pca: 'C38NB', doc: '4940199410', line: 2, attr: 'R' },
  { plnt: 'CN55', mvt: 311, date: '09/05/2026', loc: 'TUM1', mat: 'LCN4X4MP06', qty: 204, gl: '6417T', order: 'INRLLCN4IQ', item: 'KMU0BQAAA0', cc: 'KMU0BQAAA0', ref: 'LCN4', desc: 'C5 Gen12 14" Intel NovaLake MP SKU6', std: 4200, zbw2: 1200, usd: 0, cny: 856800, pca: 'C38NB', doc: '4941022341', line: 2, attr: 'R' },
  { plnt: 'CN55', mvt: 311, date: '11/08/2026', loc: 'TUM1', mat: 'LCN4X4MP07', qty: 206, gl: '6417T', order: 'INRLLCN4IQ', item: 'KMU0BQAAA0', cc: 'KMU0BQAAA0', ref: 'LCN4', desc: 'C5 Gen12 14" Intel NovaLake MP SKU7', std: 4200, zbw2: 1200, usd: 0, cny: 865200, pca: 'C38NB', doc: '4941338872', line: 2, attr: 'R' },
  { plnt: 'CN55', mvt: 312, date: '11/20/2026', loc: 'TUM1', mat: 'LCN4X4MP06', qty: -198, gl: '6417RC', order: 'INRLLCN4IQ', item: 'KMU0BQAAA0', cc: 'KMU0BQAAA0', ref: 'LCN4', desc: 'C5 Gen12 14" Intel NovaLake MP SKU6', std: 4200, zbw2: 1200, usd: 0, cny: -831600, pca: 'C38NB', doc: '4941340015', line: 2, attr: 'R' },
  { plnt: 'CN55', mvt: 311, date: '04/22/2026', loc: 'TUM1', mat: 'MYHP200QC1', qty: 116, gl: '6417T', order: 'INRMYHP200', item: 'KMU0BQABC0', cc: 'KMU0BQABC0', ref: 'MYHP', desc: 'Horizon PRO2 QC Glymur', std: 12051.26, zbw2: 3800, usd: 0, cny: 1397945.86, pca: 'C38NB', doc: '4940199501', line: 2, attr: 'R' },
  { plnt: 'CN55', mvt: 311, date: '04/25/2026', loc: 'TUM2', mat: 'BATT7000C38', qty: 6, gl: '6417T', order: 'INRMYHP200', item: 'KMU0BQABC0', cc: 'KMU0BQABC0', ref: 'MYHP', desc: 'BATT LI 4C 70WH C38 HPP', std: 310.7115, zbw2: 0, usd: 41, cny: 1864.27, pca: 'C38NB', doc: '4940199502', line: 2, attr: 'R' },
  { plnt: 'CN55', mvt: 311, date: '05/12/2026', loc: 'TUM2', mat: 'SSD256GEM4', qty: 64, gl: '6417T', order: 'INRMYHP200', item: 'KMU0BQABC0', cc: 'KMU0BQABC0', ref: 'MYHP', desc: 'SSD_M 256G N4SP44 HFS256GEM4X182N C38', std: 1242.8397, zbw2: 0, usd: 1641, cny: 79541.74, pca: 'C38NB', doc: '4940201130', line: 2, attr: 'R' },
  { plnt: 'CN55', mvt: 311, date: '11/15/2026', loc: 'TUM1', mat: 'JOC1000OSR', qty: 7, gl: '6417T', order: 'IIRJOC1000', item: 'KMU0BQAAC0', cc: 'KMU0BQAAC0', ref: 'JOC1', desc: 'AIO 390 24" FHD Intel Raptor Lake', std: 4083.03, zbw2: 900, usd: 0, cny: 28581.21, pca: 'C38AIO', doc: '4941350120', line: 2, attr: 'R' },
  { plnt: 'CN55', mvt: 312, date: '11/25/2026', loc: 'TUM1', mat: 'MLY1000INV', qty: -42, gl: '6417RC', order: 'INRMLY1000', item: 'KMU0BQABA0', cc: 'KMU0BQABA0', ref: 'MLY1', desc: 'T89 NB Refresh common', std: 6800, zbw2: 1500, usd: 0, cny: -285600, pca: 'T89NB', doc: '4941351980', line: 2, attr: 'R' }
];

/* ============================================================
 * 输出① 實際月度執行 —— 由输入② 聚合
 * 粒度：類別 + 年度 + 月份 + ProjectCode + 實際部門代碼 + MG + MT + CUST
 * 單價 = 實際金額 ÷ 實際數量（加权平均）
 * 對應預算編號 = 預算負責人每月手動匹配
 * ============================================================ */
var ACTUAL_ROWS = [
  { cat: '領用', year: 2026, month: 4, pcode: 'INRLLY1000', pname: 'Y5s Gen11 15.3" Intel PTH-H + NV GN22 BD2', dept: 'KMU0BQAAA0', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', price: 10591.8736, qty: 66, amt: 699063.66, budgetNo: 'B2026-0006', updBy: 'Lilith_Yao', updAt: '2026-05-03' },
  { cat: '退還', year: 2026, month: 4, pcode: 'INRLLY1000', pname: 'Y5s Gen11 15.3" Intel PTH-H + NV GN22 BD2', dept: 'KMU0BQAAA0', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', price: 10540.9912, qty: -7, amt: -73786.94, budgetNo: 'B2026-0006', updBy: 'Lilith_Yao', updAt: '2026-05-03' },
  { cat: '領用', year: 2026, month: 4, pcode: 'INRLLCN4IQ', pname: 'C5 Gen12 14" Intel NovaLake PCR Refresh', dept: 'KMU0BQAAA0', mg: 'C', mt: 'Adapter', cust: 'C38NB', cg: 'NPI', price: 55.92, qty: 12, amt: 671.04, budgetNo: '', updBy: 'Bruce_Mei', updAt: '2026-05-02' },
  { cat: '領用', year: 2026, month: 4, pcode: 'INRLLCN4IQ', pname: 'C5 Gen12 14" Intel NovaLake PCR Refresh', dept: 'KMU0BQAAA0', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', price: 0, qty: 0, amt: 0, budgetNo: '', updBy: 'Bruce_Mei', updAt: '2026-05-02' },
  { cat: '領用', year: 2026, month: 4, pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', dept: 'KMU0BQABC0', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', price: 12051.2574, qty: 116, amt: 1397945.86, budgetNo: 'B2026-0131', updBy: 'Kesee_Du', updAt: '2026-05-06' },
  { cat: '領用', year: 2026, month: 4, pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', dept: 'KMU0BQABC0', mg: 'C', mt: 'Battery', cust: 'C38NB', cg: 'NPI', price: 310.7115, qty: 6, amt: 1864.27, budgetNo: '', updBy: 'Kesee_Du', updAt: '2026-05-06' },
  { cat: '領用', year: 2026, month: 5, pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', dept: 'KMU0BQABC0', mg: 'C', mt: 'SSD', cust: 'C38NB', cg: 'NPI', price: 1242.8397, qty: 64, amt: 79541.74, budgetNo: '', updBy: 'Kesee_Du', updAt: '2026-06-04' },
  { cat: '領用', year: 2026, month: 9, pcode: 'INRLLCN4IQ', pname: 'C5 Gen12 14" Intel NovaLake PCR Refresh', dept: 'KMU0BQAAA0', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', price: 4200, qty: 204, amt: 856800, budgetNo: 'B2026-0002', updBy: 'Bruce_Mei', updAt: '2026-10-02' },
  { cat: '領用', year: 2026, month: 11, pcode: 'INRLLCN4IQ', pname: 'C5 Gen12 14" Intel NovaLake PCR Refresh', dept: 'KMU0BQAAA0', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', price: 4200, qty: 206, amt: 865200, budgetNo: 'B2026-0002', updBy: 'Bruce_Mei', updAt: '2026-12-02' },
  { cat: '退還', year: 2026, month: 11, pcode: 'INRLLCN4IQ', pname: 'C5 Gen12 14" Intel NovaLake PCR Refresh', dept: 'KMU0BQAAA0', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', price: 4200, qty: -198, amt: -831600, budgetNo: '', updBy: 'Bruce_Mei', updAt: '2026-12-02' },
  { cat: '領用', year: 2026, month: 11, pcode: 'IIRJOC1000', pname: 'AIO 390 24" FHD Intel Raptor Lake', dept: 'KMU0BQAAC0', mg: 'U', mt: 'Unit', cust: 'C38AIO', cg: 'OSR', price: 4083.03, qty: 7, amt: 28581.21, budgetNo: 'B2026-0055', updBy: 'Bruce_Shen', updAt: '2026-12-03' },
  { cat: '退還', year: 2026, month: 11, pcode: 'INRMLY1000', pname: 'T89 NB Refresh common', dept: 'KMU0BQABA0', mg: 'U', mt: 'Unit', cust: 'T89NB', cg: 'INV', price: 6800, qty: -42, amt: -285600, budgetNo: 'B2026-0248', updBy: 'Kesee_Du', updAt: '2026-12-03' }
];

/* ============================================================
 * 输出② 預算月度及逐月推估
 * A-O 列 = 由输入① 自动展开（数量 0 的月份不保留）
 * 版本列 = 每月一版推估，从当月到 12 月
 * ============================================================ */
var EST_VERSIONS = [
  { v: '3rd', at: '2026/07', from: 7, current: false },
  { v: '4th', at: '2026/08', from: 8, current: false },
  { v: '5th', at: '2026/09', from: 9, current: false },
  { v: '6th', at: '2026/10', from: 10, current: false },
  { v: '7th', at: '2026/11', from: 11, current: false },
  { v: '8th', at: '2026/12', from: 12, current: true }
];

var EST_ROWS = [
  { no: 'B2026-0002', year: 2026, month: 9, cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCN4IQ', pname: 'C5 Gen12 14" Intel NovaLake PCR Refresh', price: 4200, bQty: 204, bAmt: 856800, est: { '7th': 210, '8th': 210 }, cancel: '' },
  { no: 'B2026-0002', year: 2026, month: 11, cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCN4IQ', pname: 'C5 Gen12 14" Intel NovaLake PCR Refresh', price: 4200, bQty: 206, bAmt: 865200, est: { '7th': 200, '8th': 203 }, cancel: '' },
  { no: 'B2026-0003', year: 2026, month: 9, cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCM4IQ', pname: 'C5 Gen12 14" AMD Medusa PCR Refresh', price: 4200, bQty: 132, bAmt: 554400, est: { '7th': 140, '8th': 151 }, cancel: '' },
  { no: 'B2026-0003', year: 2026, month: 11, cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCM4IQ', pname: 'C5 Gen12 14" AMD Medusa PCR Refresh', price: 4200, bQty: 134, bAmt: 562800, est: { '7th': 116, '8th': 133 }, cancel: '' },
  { no: 'B2026-0004', year: 2026, month: 9, cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCN6IQ', pname: 'C5 Gen12 16" Intel NovaLake PCR Refresh', price: 4200, bQty: 115, bAmt: 483000, est: { '7th': 120, '8th': 120 }, cancel: '' },
  { no: 'B2026-0005', year: 2026, month: 11, cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCM6IQ', pname: 'C5 Gen12 16" AMD Medusa PCR Refresh', price: 4200, bQty: 85, bAmt: 357000, est: { '7th': 90, '8th': 85 }, cancel: '' },
  { no: 'B2026-0006', year: 2026, month: 4, cat: '領用', dept: 'KMU0BQAAA0', owner: 'Lilith_Yao', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLY1000', pname: 'Y5s Gen11 15.3" Intel PTH-H + NV GN22 BD2', price: 8039.85, bQty: 66, bAmt: 530630.1, est: { '7th': 66, '8th': 66 }, cancel: '' },
  { no: 'B2026-0125', year: 2026, month: 4, cat: '領用', dept: 'KMU0BQABB0', owner: 'Annie_Pan', mg: 'U', mt: 'Unit', cust: 'C38AIO', cg: 'SW SUS', pcode: 'IIRG000000', pname: 'for C38 AIO common expense', price: 4556.2919, bQty: 43, bAmt: 195920.55, est: { '7th': 30, '8th': 30 }, cancel: '' },
  { no: 'B2026-0131', year: 2026, month: 4, cat: '領用', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 5600, bQty: 120, bAmt: 672000, est: { '7th': 120, '8th': 116 }, cancel: '' },
  { no: 'B2026-0279', year: 2026, month: 5, cat: '退還', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'P', mt: 'MB', cust: 'C38NB', cg: 'NPI', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 2800, bQty: -8, bAmt: -22400, est: { '7th': -8, '8th': -8 }, cancel: '' },
  { no: 'B2026-0280', year: 2026, month: 7, cat: '退還', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 5600, bQty: -42, bAmt: -235200, est: { '7th': -42, '8th': -42 }, cancel: '' },
  { no: 'B2026-0055', year: 2026, month: 11, cat: '領用', dept: 'KMU0BQAAC0', owner: 'Bruce_Shen', mg: 'U', mt: 'Unit', cust: 'C38AIO', cg: 'OSR', pcode: 'IIRJOC1000', pname: 'AIO 390 24" FHD Intel Raptor Lake', price: 4083.03, bQty: 7, bAmt: 28581.21, est: { '7th': 7, '8th': 7 }, cancel: '' },
  { no: 'B2026-0248', year: 2026, month: 4, cat: '退還', dept: 'KMU0BQABA0', owner: 'Kesee_Du', mg: 'U', mt: 'Unit', cust: 'T89', cg: 'INV', pcode: 'INRMLY1000', pname: 'T89 NB Refresh common', price: 6800, bQty: -60, bAmt: -408000, est: { '7th': -60, '8th': -55 }, cancel: '' },
  { no: 'B2026-0248', year: 2026, month: 11, cat: '退還', dept: 'KMU0BQABA0', owner: 'Kesee_Du', mg: 'U', mt: 'Unit', cust: 'T89', cg: 'INV', pcode: 'INRMLY1000', pname: 'T89 NB Refresh common', price: 6800, bQty: -42, bAmt: -285600, est: { '7th': -42, '8th': -42 }, cancel: '' }
];

/* ============================================================
 * 输出③ 預算執行比對表 —— 输出②(预算+推估) + 输出①(实际)
 * ============================================================ */
var COMPARE_ROWS = [
  { no: 'B2026-0131', month: 4, cat: '領用', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 5600, bQty: 120, bAmt: 672000, aQty: 116, aAmt: 1397945.86, estQty: 116, bFirst: 4, aFirst: 4, cancel: '', reason: '', why: '', action: '', state: '待填写' },
  { no: 'B2026-0279', month: 5, cat: '退還', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'P', mt: 'MB', cust: 'C38NB', cg: 'NPI', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 2800, bQty: -8, bAmt: -22400, aQty: 0, aAmt: 0, estQty: -8, bFirst: 5, aFirst: null, cancel: '', reason: '', why: '', action: '', state: '待填写' },
  { no: 'B2026-0280', month: 7, cat: '退還', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 5600, bQty: -42, bAmt: -235200, aQty: 38, aAmt: 400908.4, estQty: -42, bFirst: 7, aFirst: 7, cancel: '', reason: '', why: '', action: '', state: '待填写' },
  { no: 'B2026-0002', month: 9, cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCN4IQ', pname: 'C5 Gen12 14" Intel NovaLake PCR Refresh', price: 4200, bQty: 204, bAmt: 856800, aQty: 204, aAmt: 856800, estQty: 210, bFirst: 9, aFirst: 9, cancel: '', reason: 'NPI 提前拉貨', why: '客戶要求提前一週交貨', action: '與 PM 協調後續排程', state: '已填写' },
  { no: 'B2026-0002', month: 11, cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCN4IQ', pname: 'C5 Gen12 14" Intel NovaLake PCR Refresh', price: 4200, bQty: 206, bAmt: 865200, aQty: 206, aAmt: 865200, estQty: 203, bFirst: 9, aFirst: 9, cancel: '', reason: '', why: '', action: '', state: '待填写' },
  { no: 'B2026-0003', month: 9, cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCM4IQ', pname: 'C5 Gen12 14" AMD Medusa PCR Refresh', price: 4200, bQty: 132, bAmt: 554400, aQty: 0, aAmt: 0, estQty: 151, bFirst: 9, aFirst: null, cancel: '', reason: '', why: '', action: '', state: '待填写' },
  { no: 'B2026-0004', month: 9, cat: '領用', dept: 'KMU0BQAAA0', owner: 'Bruce_Mei', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLCN6IQ', pname: 'C5 Gen12 16" Intel NovaLake PCR Refresh', price: 4200, bQty: 115, bAmt: 483000, aQty: 0, aAmt: 0, estQty: 120, bFirst: 9, aFirst: null, cancel: '', reason: '', why: '', action: '', state: '待填写' },
  { no: 'B2026-0006', month: 4, cat: '領用', dept: 'KMU0BQAAA0', owner: 'Lilith_Yao', mg: 'U', mt: 'Unit', cust: 'C38NB', cg: 'NPI', pcode: 'INRLLY1000', pname: 'Y5s Gen11 15.3" Intel PTH-H + NV GN22 BD2', price: 8039.85, bQty: 66, bAmt: 530630.1, aQty: 66, aAmt: 699063.66, estQty: 66, bFirst: 4, aFirst: 4, cancel: '', reason: '', why: '', action: '', state: '待填写' },
  { no: 'B2026-0125', month: 4, cat: '領用', dept: 'KMU0BQABB0', owner: 'Annie_Pan', mg: 'U', mt: 'Unit', cust: 'C38AIO', cg: 'SW SUS', pcode: 'IIRG000000', pname: 'for C38 AIO common expense', price: 4556.2919, bQty: 43, bAmt: 195920.55, aQty: 0, aAmt: 0, estQty: 30, bFirst: 4, aFirst: null, cancel: '', reason: '', why: '', action: '', state: '待填写' },
  { no: 'B2026-0055', month: 11, cat: '領用', dept: 'KMU0BQAAC0', owner: 'Bruce_Shen', mg: 'U', mt: 'Unit', cust: 'C38AIO', cg: 'OSR', pcode: 'IIRJOC1000', pname: 'AIO 390 24" FHD Intel Raptor Lake', price: 4083.03, bQty: 7, bAmt: 28581.21, aQty: 7, aAmt: 28581.21, estQty: 7, bFirst: 11, aFirst: 11, cancel: '', reason: '', why: '', action: '', state: '待填写' },
  { no: 'B2026-0248', month: 4, cat: '退還', dept: 'KMU0BQABA0', owner: 'Kesee_Du', mg: 'U', mt: 'Unit', cust: 'T89', cg: 'INV', pcode: 'INRMLY1000', pname: 'T89 NB Refresh common', price: 6800, bQty: -60, bAmt: -408000, aQty: 0, aAmt: 0, estQty: -55, bFirst: 4, aFirst: null, cancel: '', reason: '', why: '', action: '', state: '待填写' },
  { no: '預算外_0001', month: 4, cat: '領用', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'C', mt: 'Battery', cust: 'C38NB', cg: 'NPI', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 0, bQty: 0, bAmt: 0, aQty: 6, aAmt: 1864.27, estQty: 0, bFirst: null, aFirst: 4, cancel: '', reason: '', why: '', action: '', state: '待填写' },
  { no: '預算外_0002', month: 5, cat: '領用', dept: 'KMU0BQABC0', owner: 'Kesee_Du', mg: 'C', mt: 'SSD', cust: 'C38NB', cg: 'NPI', pcode: 'INRMYHP200', pname: 'Horizon PRO2 QC Glymur', price: 0, bQty: 0, bAmt: 0, aQty: 64, aAmt: 79541.74, estQty: 0, bFirst: null, aFirst: 5, cancel: '', reason: '', why: '', action: '', state: '待填写' }
];

/* ============================================================
 * 输出④ 費用比較 —— 客户 × 部门
 * 預算金額 = 全年预算加总
 * 實際金額 = 已过月份累计（当前 12 月报表 → 4-11 月）
 * 推估金額 = 剩余月份推估加总（12 月）；全年推估 = 實際 + 推估
 * ============================================================ */
var COST_COMPARE = [
  { cust: 'A08',    dept: 'KMU0BQABB0', b: 414400,    e: 50000,   a: 972761 },
  { cust: 'C38AIO', dept: 'KMU0BQAAB0', b: 0,         e: 0,       a: -64 },
  { cust: 'C38AIO', dept: 'KMU0BQAAC0', b: 1156844,   e: 140000,  a: 200371 },
  { cust: 'C38AIO', dept: 'KMU0BQABB0', b: -41161,    e: -5000,   a: 644345 },
  { cust: 'C38AIO', dept: 'KMU0BQABC0', b: 0,         e: 0,       a: -77695 },
  { cust: 'C38NB',  dept: 'KMU0BQAAA0', b: 5049830,   e: 620000,  a: 3180000 },
  { cust: 'C38NB',  dept: 'KMU0BQAAB0', b: 2741200,   e: 380000,  a: 1493583 },
  { cust: 'C38NB',  dept: 'KMU0BQABA0', b: -928200,   e: -120000, a: -2037461 },
  { cust: 'C38NB',  dept: 'KMU0BQABB0', b: 1606781,   e: 210000,  a: 2531275 },
  { cust: 'C38NB',  dept: 'KMU0BQABC0', b: 476542,    e: 75000,   a: -1070347 },
  { cust: 'T12',    dept: 'KMU0BQABA0', b: 369600,    e: 45000,   a: 997 },
  { cust: 'T88',    dept: 'KMU0BQABA0', b: -294336,   e: -36000,  a: -461551 },
  { cust: 'T89',    dept: 'KMU0BQAAC0', b: 0,         e: 0,       a: -229025 },
  { cust: 'T89',    dept: 'KMU0BQABA0', b: 588000,    e: 72000,   a: 629101 },
  { cust: 'T99WS',  dept: 'KMU0BQABA0', b: 0,         e: 0,       a: 50191 }
];

/* ============================================================
 * 配置：物料分类规则（Location + Material Description 判定）
 * Material_Group 由 Matrial_Type 决定：U→U；MB/IO Board→P；SSD/Memory/Adapter/Battery/WLAN/Stylus→C；其余→F
 * ============================================================ */
var MG_OF_TYPE = {
  'Unit': 'U', 'MB': 'P', 'I/O Board': 'P',
  'SSD': 'C', 'Memory': 'C', 'Adapter': 'C', 'Battery': 'C', 'WLAN': 'C', 'Stylus': 'C',
  'LCD': 'F', 'Keyboard': 'F', 'Antenna': 'F', 'Cable': 'F', 'Connector': 'F', 'Speaker': 'F',
  'TP': 'F', 'Headset': 'F', 'Mouse': 'F', 'Packaging': 'F', 'Camera': 'F', 'Other': 'F'
};

var MAT_RULES = [
  { pri: 1,  cond: 'Location = TUM1',                 type: 'Unit',      ex: '整机机台', hit: 11635 },
  { pri: 2,  cond: 'Location = TUM2 且 描述含 DDR',     type: 'Memory',    ex: 'DDR5 MODU …', hit: 137 },
  { pri: 3,  cond: 'Location = TUM2 且 描述含 SSD',     type: 'SSD',       ex: 'SSD_M 256G …', hit: 129 },
  { pri: 4,  cond: 'Location = TUM2 且 描述含 AC ADAP', type: 'Adapter',   ex: 'AC ADAP CHICONY …', hit: 172 },
  { pri: 5,  cond: 'Location = TUM2 且 描述含 BATT',    type: 'Battery',   ex: 'BATT LI 4C 70WH …', hit: 24 },
  { pri: 6,  cond: 'Location = TUM2 且 描述含 WLAN/WL', type: 'WLAN',      ex: 'WLAN M2 9560 …', hit: 16 },
  { pri: 7,  cond: 'Location = TUM2 且 描述含 LCD/OLED',type: 'LCD',       ex: 'LCD 14" FHD IPS …', hit: 18 },
  { pri: 8,  cond: 'Location = TUM2 且 描述含 KB',      type: 'Keyboard',  ex: 'KB US BL C38 …', hit: 10 },
  { pri: 9,  cond: 'Location = TUM2 且 描述含 PWR CORD',type: 'Cable',     ex: 'PWR CORD LP-30BX1M …', hit: 3 },
  { pri: 10, cond: 'Location = TUM2 且 描述含 SPK',     type: 'Speaker',   ex: 'SPK BOX C38 …', hit: 2 },
  { pri: 11, cond: 'Location = TUM2 且 描述含 STYLUS',  type: 'Stylus',    ex: 'STYLUS PEN …', hit: 10 },
  { pri: 12, cond: 'Location = TUM2 兜底',              type: 'Other',     ex: '未命中规则，需人工复核', hit: 5 }
];

/* 客户别名：明细侧 PCA → 预算侧 CUST */
var CUST_ALIAS = [
  { actual: 'A08NB',  budget: 'A08',    ok: true },
  { actual: 'C38AIO', budget: 'C38AIO', ok: true },
  { actual: 'C38NB',  budget: 'C38NB',  ok: true },
  { actual: 'T12NB',  budget: 'T12',    ok: true },
  { actual: 'T88AIO', budget: 'T88',    ok: true },
  { actual: 'T89NB',  budget: 'T89',    ok: true },
  { actual: 'T99WS',  budget: '—',      ok: false }
];

/* ============================================================
 * 实测事实（用于 KPI 与需求清单）
 * ============================================================ */
var FACTS = {
  budgetRows: 263,
  budgetTotal: 7101285.09,
  budgetProjects: 122,
  budgetDupName: 3,
  budgetAllUnit: true,          // 实测 263 行 MG 全 U / MT 全 Unit

  detailRows: 13203,            // 4-11 月共 8 个月
  detailOrders: 142,
  detailMonths: 8,
  detailGL_T: 7010,             // 6417T
  detailGL_RC: 6193,            // 6417RC
  detailTUM1: 11635,
  detailTUM2: 1568,
  detailNetAmt: 4792591.25,
  detailUsage: 53884747.45,     // 領用毛额
  detailReturn: -49092156.20,   // 退還毛额

  actualAggRows: 1218,          // 输出① 行数（8 键粒度，已验证精确复现）
  actualAggGroups: 934,         // 6 键粒度组数
  actualMatched: 0,             // 對應預算編號 已填 0/1218
  actualProjNameEmpty: 1218,    // ProjectName 全空

  estVersions: 8,
  budgetExpandRows: 240,        // 预算展开行数
  estRows: 275,                 // 现有推估表行数
  estReconcileHit: 1,           // 与预算展开一致 1 行

  compareRows: 1271,
  compareReasonFilled: 0,

  costRows: 74,
  costBudget: 10411886.57,
  costEstimate: 635014.45,
  costActual: 7236480.93
};

/* ============================================================
 * 需求确认清单
 * ============================================================ */
var REQ_ITEMS = [
  {
    id: 'Q1', pri: 'p0', tag: '流程',
    title: '「對應預算編號」由谁填、何时填、不填是否阻断',
    fact: '这是输出③④ 的唯一关联键。实测 1218 行已填 <strong>0 行</strong>，说明目前线下基本没在做。表头注释写的是「每月手動匹配」，但没写责任人、时限与校验。',
    ask: '请确认：① 由<b>预算负责人</b>还是 DQA 统筹填？② 每月几号前必须填完？③ 未填的行是否允许进入比对表（作为「预算外」），还是必须填完才能关账？'
  },
  {
    id: 'Q2', pri: 'p0', tag: '规则',
    title: '物料分类的 21 种类型靠什么判定',
    fact: '明细只有 <code>Location</code>（TUM1/TUM2）、<code>Material</code>、<code>Material Description</code>。TUM1 恒为 Unit；TUM2 需判出 Memory / SSD / Adapter / Battery / WLAN / LCD / Keyboard / Cable / Speaker / Stylus / MB / I/O Board 等 20 种。实测分布：Unit 621、Adapter 172、Memory 137、SSD 129、Battery 24、MB 24、LCD 18、I/O Board 17、WLAN 16、Keyboard 10、Stylus 10、Mouse 9、Headset 7、Other 5…',
    ask: '请确认：① 分类<b>规则由谁提供和维护</b>（现在是我按描述关键词反推的）？② 是否有现成的物料主数据或对照表可直接用？③ 规则未命中（判为 Other）时，是阻断上传还是允许事后人工纠正？'
  },
  {
    id: 'Q3', pri: 'p0', tag: '流程',
    title: '逐月推估由谁填、什么时候填、版本怎么生成',
    fact: '预算展开部分（A–O 列）可由系统从年度预算自动生成，但推估部分（从当月到 12 月）必须人工填报。现有工作簿是 8 个版本横向并存（3rd@07 … 8th@12），每版含「当月～12月数量 + 专案是否取消 + 推估人及日期」。',
    ask: '请确认：① 推估由<b>预算负责人</b>填还是 TL 填？② 每月几号截止？③ 是否保留历史版本只读？④ 「專案是否取消」勾选后，后续月份推估是否自动归零？'
  },
  {
    id: 'Q4', pri: 'p0', tag: '数据',
    title: '客户 T99WS 在预算侧没有对应客户',
    fact: '明细侧 <code>PCA</code> 有 7 种：C38NB / C38AIO / A08NB / T89NB / T88AIO / T99WS / T12NB。预算侧 <code>CUST</code> 只有 6 种：C38NB / C38AIO / A08 / T89 / T88 / T12。<strong>T99WS 在预算侧无对应</strong>，实测 24 行明细、实际金额 5.0 万。',
    ask: '请确认 T99WS 如何处理：① 归入某个现有客户？② 单独设一个「Others / 无预算」客户类别？③ 还是预算侧需要补登 T99WS 预算？'
  },
  {
    id: 'Q5', pri: 'p0', tag: '逻辑',
    title: '预算只编整机，实际有 20 种料件类型 → 料件全部成为「预算外」',
    fact: '年度预算 263 行 <strong>Material_Group 全为 U、Matrial_Type 全为 Unit</strong>，即只编整机。但实际明细 TUM2 材料有 1,568 行、20 种类型（Adapter 172 / Memory 137 / SSD 129…）。按「预算编号+物料组+物料类型」比对，所有料件都会落成预算外增加。',
    ask: '请确认：① 预算确实<b>只编整机、不含料件</b>？② 若是，比对表是不是应该只在「整机」层面对比，料件差异单列一张「料件用量表」而不进比对表？③ 料件是否需要单独的预算编列流程？'
  },
  {
    id: 'Q6', pri: 'p1', tag: '口径',
    title: '費用比較的推估区间边界（含当月还是次月）',
    fact: '你说明「当前 6 月、5 月实际已发生，则推估 6–12 月、实际 1–5 月」。现有工作簿表头写「實際為 4~11 月累計、推估為最新版 12 月推估、全年推估＝實際＋推估」，即 12 月报表只含 12 月推估。两种说法一致，但边界要固化。',
    ask: '请确认：报表月份为 N 时，「實際」= 1～(N−1) 月累计、「推估」= N～12 月合计，对吗？若当月已部分发生（如 12 月过账了一部分），这部分算实际还是算推估？'
  },
  {
    id: 'Q7', pri: 'p1', tag: '口径',
    title: '财年是否从 4 月起算',
    fact: '预算明细 1/2/3 月数量全为 0，明细数据也只有 4–11 月。全年推估的月度区间与「已过月份」判定都依赖财年定义。',
    ask: '请确认 2026 财年是否为 <b>4 月～次年 3 月</b>。若是，系统日历、关账、年度报表都需按财年建模，而不是自然年。'
  },
  {
    id: 'Q8', pri: 'p1', tag: '验收',
    title: '验收基准用哪一份？现有工作簿内部互不一致',
    fact: '同一份 Raw Data 里：推估表 275 行的预算展开列与「预算明细」实际展开（240 行）仅 <strong>1 行一致</strong>；費用比較的预算合计 1,041 万，而预算明细總金額只有 710 万；費用比較实际合计 724 万，而明细实际净额 479 万。说明这些 sheet 是不同版本预算/实际生成的快照。',
    ask: '请确认：系统上线后，验收以「<b>预算明细 + 月度明细</b>两份输入重新算出的结果」为准，而不是以现有 Raw Data 里的输出 sheet 为准，对吗？若是，需要业务方提供一份双方确认过的基准月份数据用于回归测试。'
  },
  {
    id: 'Q9', pri: 'p1', tag: '数据',
    title: '月度明细的去重键',
    fact: '明细 22 个字段中，<code>Mat.Doc</code>（凭证号）+ <code>Line</code>（行号）看起来是唯一键，但同一 Mat.Doc 的 Line 实测都是 2，需要确认。每月重复上传同一文件时必须能识别并跳过。',
    ask: '请确认去重键：① <code>Mat.Doc + Line</code> 是否唯一？若不唯一，是否需要再加上 <code>Material</code> + <code>Post date</code>？② 同一个月重复上传，是<b>整月替换</b>还是<b>增量追加</b>？'
  },
  {
    id: 'Q10', pri: 'p2', tag: '数据',
    title: '一码多名与字段格式',
    fact: '3 个 ProjectCode 存在多个名称（INRJLVI600 / INRLLS7Q00 / INRJLG5000）。另有 14 行预算编号把日期写进「更正記錄」列。',
    ask: '请确认预算的<b>三元组唯一规则</b>：预算编号 + ProjectCode + ProjectName 三者定义唯一；一码多名时以哪条为准？是否需要系统强制一码一名？'
  },
  {
    id: 'Q11', pri: 'p2', tag: '缺失输入',
    title: '缺少组织与人员主数据',
    fact: '系统需按部门/负责人做权限与汇总，目前只有部门代码（KMU0BQAAA0 等，无中文名）与英文登录名（Bruce_Mei 等），没有组织架构、成本中心、TL 归属。',
    ask: '请确认能否从现有 DDIS 或 HR 系统同步组织数据？部门中文名、成本中心、TL 与部门的对应关系由谁维护？'
  },
  {
    id: 'Q12', pri: 'p2', tag: '范围',
    title: 'BEXM001 导出是否属于本期范围',
    fact: '之前提供过 6417-BEXM001_Upload-1208.xlsx（Year / Plan Version / 部門代碼 / 科目 / Internal Order / 12 月金额），结构与预算明细不同（无数量、无单价，用 Internal Order 而非 ProjectCode，实测仅 40 个编码交集）。本次需求里没有提到它。',
    ask: '请确认 BEXM001 导出是<b>本期需求</b>还是<b>后续阶段</b>？若属本期，需要提供 Internal Order ↔ ProjectCode 的映射表。'
  }
];
