# Budget6417 模块说明（6417 领退预算管理系统）

> 本文档描述 Budget6417 应用的**全部页面、数据来源、计算口径、运行逻辑、接口、权限与当前配置数据现状**。
> 数据统计基准：**2026 年度，2026-12-17 实测**（数据会随上传/录入变化，数字仅供对照，不代表写死配置）。

---

## 1. 模块定位与目录

6417 系统用于「领料 / 退料」预算的**编制 → 执行 → 推估 → 比对 → 费用汇总**闭环，共 7 个功能页（统一在一个 dashboard 用 el-tabs 切换），RBAC 只注册 **1 个菜单 + 1 条权限（前缀 `/Budget6417`）**。

```
Budget6417/
├── __init__.py
├── admin.py                 # Django Admin 注册
├── apps.py
├── models.py                # 16 张表（见第 3 节）
├── views.py                 # 页面 + 全部 API（约 2.6k 行）
├── urls.py                  # 路由（根入口 + DRF Router + 少量独立 API）
├── serializers.py           # DRF 序列化器
├── utils.py                 # 编码规则 / MG 映射 / 负责人名匹配
├── config_schema.py         # 配置导入 schema（6 类 Excel）
├── config_io.py             # 配置模板生成 + Excel 宽松解析导入
├── matrule_io.py            # 物料分类规则 Excel 解析
├── migrations/              # 迁移（含 CategoryOption 预设值、CompareNote 建表）
└── Budget6417.md            # 本文档
```

前端模板（`templates/Budget6417/`）：

| 文件 | 说明 |
|---|---|
| `dashboard.html` | **唯一入口页**，包含 ①~⑥ + ⚙ 配置 全部 tab（Vue2 + Element UI 2.12） |
| `budget.html` / `budget_upload.html` | 年度预算独立页（保留，入口以 dashboard 为主） |
| `actual.html` | 月度明细独立页 |
| `estimate.html` | 月度推估独立页 |
| `compare.html` | 执行比对表独立页 |
| `cost.html` | 费用比较独立页 |
| `config.html` | 配置独立页 |

---

## 2. 页面清单与数据来源

| # | 页面 / Tab | 路由 | 主要数据来源 | 写操作 |
|---|---|---|---|---|
| ① | 年度预算（预算内 N + 预算外专案推估登记 T + 预算外 W） | `/Budget6417/` tab=budget | `Budget`、`BudgetOut`、`CategoryOption`、`PersonalInfo.Departments`、`app01.UserInfo`、`Machine` | **仅 admin / DQA_C38_Budget6417_admin**：新增/编辑/删除/Excel 上传；其他用户仅见「无权限」提示 |
| ② | 月度明细 | tab=actual | `ActualRow` | Excel 上传、清空当年数据（admin） |
| ③ | 月度推估 | tab=estimate | `Budget`/`BudgetOut`（N + T/W/E）、`EstimateVersion`、`EstimateRow` | 添加/删除推估组；**专案推估登记（T，弹窗）：所有用户可查看与新增，仅创建人或管理员可改删** |
| ④ | 實際月度執行 | tab=exec | `ActualRow`（聚合）、`Budget`/`BudgetOut`（校验与负责人） | 挂接 `對應預算編號`、一键生成预算外 W 编号 |
| ⑤ | 执行比对表 | tab=compare | `Budget`、`BudgetOut`、`ActualRow`、`EstimateRow`、`Machine`、`MatRule`、`CompareNote` | 保存差异原因等人工列 |
| ⑥ | 费用比较 | tab=cost（PCRD3 / APRD2 / APDQA 子 tab，**APDQA = PCRD3 + APRD2 加总**） | `Budget`/`BudgetOut`、`ActualRow`、`EstimateRow`、`CustBU` | 只读 |
| ⚙ | 配置 | tab=config（**仅管理员角色可见**） | `CodeSeq`、`MatRule`、`CustAlias`、`CustBU`、`Machine`、`MachinePhase`、`CategoryOption`、`Departments`、`ConfigLog` | CRUD + Excel 导入 + 提交机种同步 |

### 2.1 页面运行逻辑要点

**① 年度预算**（页内三张表）
- ① 预算内（N）、② 预算外专案推估登记（T）、③ 预算外（W，實際月度執行自动生成，只读），W 与 T 分开显示，不再混在一张表。
- **权限**：**仅** `admin` / `DQA_C38_Budget6417_admin` 可访问（tab 内容对其他人隐藏，显示「无权限」提示，且不发数据请求）。其他用户请到 ③ 月度推估页登记预算外专案。
- 编号由系统生成：`N-` 预算内、`T-` 预算外专案、`W-` 執行頁生成、`E-` 推估编号；金额 = 数量 × 单价（不落库）。
- `GET /api/budget-out/?prefix=T|W|E` 按前缀分表取数。
- 一行 = 一条预算（`Budget` 预算内 / `BudgetOut` 预算外），12 个月数量 + 单价，金额 = 单价 × 数量（不存库）。
- 保存时**自动生成预算编号**（见 4.1），**自动带出 Material_Group**（`mg_of(MT)`）。
- 预算是**预算内 / 预算外完全独立**的两个表与编号池；预算外保存后仍可编辑，编辑时编号不变。
- 负责人用穿梭框从 `app01.UserInfo` 选（显示「英文名（中文名）- 工号」），存 `owners` = 账号 JSON 数组，`owner` = 显示串。
- **负责人在库里一律存账号（工号），前端统一显示为「英文名（工号）」**：由 `utils.owner_display()` 按 `owners` 账号数组查 `app01.UserInfo.username` 换算（映射缓存 60 秒）。序列化器 `BudgetSerializer` / `BudgetOutSerializer` 直接输出 `owner_display` 字段，③ 看板输出 `owner_display`、④ 聚合输出 `budget_owner`（显示串）、⑤ 比对输出 `owners_display`；英文名缺失或与账号相同时只显示账号，多个负责人用 `、` 连接。
- CUST 下拉取自「现有预算 + 客户 BU 配置」去重结果，可手输新值；Category 取自 `CategoryOption`；ProjectName 一期手输（待 HC API）。
- 新增/编辑弹窗 `append-to-body` + 延迟渲染表单，避免主表格重排卡顿。

**② 月度明细**
- 数据来自 SAP 导出 Excel（22 列），去重键 `Mat.Doc + Line`；**只新增不覆盖**（重复跳过）。
- 派生字段：`year/month ← Post date`、`cat ← G/L Acct`（6417T=領用 / 6417RC=退還）、`mg/mt ← MatRule` 匹配 `Location / Material Description / Material / Item text`。
- 日期格式自动判定：先扫整批数据，哪一侧出现 >12 即为该口径，两侧都没出现按 SAP 的 `MM/DD/YYYY`。
- 默认展示**当年全部月份**，服务端分页（默认 200 条/页，20~1000）。
- 「清空当年数据」仅 `admin` 角色可用，按 `year` 删除。

**③ 月度推估**
- **一行 = 一个编号**（预算内 `N` ＋ 预算外 `T`/`W` ＋ 推估编号 `E`），展开行显示该编号的**推估组**（月份 / 数量 / 是否取消 / 推估人 / 推估日期）。
- **只显示最新一次推估**（`version` 最大的版本）；历史版本仅保存在库中、页面不展示。
- 「添加」= 一组推估：**月份 + 数量 + 專案是否取消**，编辑时按需多次添加（如 11 月 10 台、12 月 10 台 = 两组）；推估人 / 推估日期**自动取登录账号与保存时间**，无需手填。
- 同一编号同一月份重复添加 = 覆盖该组；删除按 `EstimateRow.id`。
- 「+ 新增推估编号」已移除（生成 `E` 编号的前端入口与弹窗一并删除），无预算专案统一走「② 专案推估登记（T）」；后端 `POST /api/budget-out/create-estimate-no/` 接口保留、暂无前端调用方。
- 权限：`admin` / `DQA_C38_Budget6417_admin`，或该编号（同 ProjectCode）的负责人。
- **筛选**：年度（服务端）＋ 月份 / ProjectCode / 預算部門代碼 / CUST / Category（本地组合筛选，实时生效）；月份筛选命中条件 = 该月有预算数量**或**该月有推估组。控件均为**可输入下拉**，选项取自当年已用数据的去重值（`GET /api/filter-options/`）。
- **年度下拉**：全站 6 处年份选择（① 上传年度、③ 月度推估、④ 實際月度執行、⑤ 执行比对表、⑥ 费用比较、⚙ 配置查看年度）统一由 `GET /api/year-options/` 提供选项——只列**库里真实存在数据的年份**（合并 `Budget` / `BudgetOut` / `ActualRow` / `EstimateVersion` 的 distinct year，并保证含当年），且控件为 `filterable allow-create`，可**直接输入任意年份**（不再使用写死的 2023~2029 固定区间）。
- **② 预算外专案推估登记（T）**（顶部工具栏按钮打开**弹窗**，不占用主页面布局；替代原先在 ① 年度预算页的入口）
  - 弹窗（`estimate_outVisible`，宽度 92%）只展示 T 编号列表，字段与年度预算②一致：預算編號 / 類別 / 預算部門代碼 / MT / MG / CUST / Category / ProjectCode / ProjectName / 單價 / 12 月数量 / 總數量 / 總金額 / 登記人。
  - 「+ 新增专案推估登记」打开与年度预算页**同一个完整弹窗**（`budget_editDialogVisible`，`budget_isOut=true`），叠在 T 列表弹窗之上，保存后自动生成 `T-{年}-{部门}-{流水}` 并刷新列表。
  - **编辑 / 删除权限**：管理员可改任意记录；普通用户**只能改 / 删 `created_by` 等于自己账号的记录**（后端 `BudgetOutViewSet._can_touch` 校验，越权返回 403）。`created_by` 由后端在创建时从 session 写入（迁移 `0007_budgetout_created_by`）。
  - 由系統生成的 `W` 记录 `created_by` 为空，普通用户不可改，仅管理员可维护。

**④ 實際月度執行**
- 聚合口径：`year + month + cat + order(ProjectCode) + cost_ctr + mg + mt + pca(PCA)`，输出 数量合计 / 金额合计 / 明细行数 / 更新时间。
- 这是**全系统唯一的人工挂接动作**：下拉选预算编号 → `update` 该分组下**全部明细行**的 `budget_no / owner_assign / assign_at`。
- **「對應預算編號」下拉的范围 = 当年全部有效编号**，三路合并后按编号排序，选项标签带前缀类型：预算内 `N`（`GET /api/budget/?year=`）＋ 预算外专案推估登记 `T`（`GET /api/budget-out/?year=`）＋ 预算外 `W`（同接口，含历史遗留的 `E`，如有）。此前只取预算内 `N`，导致本页自动生成的 `W` 编号无法再被选中挂接，已修正。
- **下拉里找不到对应编号时**，点「选择预算外（自动生成 W 编号）」：系统按「年份 + 實際部門代碼」生成 `W-{年}-{部门}-{流水}`，写入 `BudgetOut`（12 月数量留空、单价取该组实际加权单价、Category / ProjectName / 负责人按 ProjectCode 反查），并立即挂接该分组明细。
- 已挂接判定：该分组所有明细的 `budget_no` **唯一**才算已挂接；出现多个编号时显示为空（冲突），更新人取组内 `owner_assign`，更新时间取 `Max(assign_at)`。
- 权限：`admin` / `DQA_C38_Budget6417_admin`，或该专案（按预算编号、回退 ProjectCode）的预算负责人。
- 默认显示当年全部月份，并在标题下展示各月行数。
- **筛选**：ProjectCode / CUST / 部門代碼 为三个独立**可输入下拉**，可单独或任意组合（对应 `pcode` / `cust` / `dept` 参数，均为模糊匹配）；选项取自当年明细的去重值（`GET /api/filter-options/`）。
- 页面另有可展开的「聚合字段与月度明细 22 列表头对应关系」说明（见 2.2）。

#### 2.2 聚合维度与月度明细 22 列的对应关系

聚合对象是 `ActualRow` 的每一行，8 个维度中**有 2 个是派生字段**：

| 聚合维度 | 来自哪一列 | 取值方式 |
|---|---|---|
| 年度 / 月份 | `Post date` | 从过账日期拆出 `year` / `month` |
| 類別 | `G/L Acct` | `6417T` → 領用、`6417RC` → 退還 |
| ProjectCode | `Order` | 直接取（字段 `order`） |
| 實際部門代碼 | `Cost Ctr` | 直接取（字段 `cost_ctr`） |
| CUST | `PCA` | 直接取（字段 `pca`） |
| Matrial_Type | **派生** | 按 `MatRule` 匹配 `Location` / `Material Description` / `Material` / `Item text` |
| Material_Group | **派生** | 由 `Matrial_Type` 经 `mg_of()` 唯一映射，不手输 |

22 列中其余列的去向：

| 用途 | 列 |
|---|---|
| 度量（聚合求和） | `Qty`、`Amount(CNY)`；`Amount(USD)` 只存库不参与聚合 |
| 去重键 | `Mat.Doc` + `Line`（唯一约束），同时用于统计「明细行数」 |
| 规则匹配输入（不直接展示） | `Location`、`Material`、`Material Description`、`Item text` |
| 明细属性（不参与聚合） | `Plnt`、`新Plnt`、`Mvt`、`Header text`、`Reference`、`Standard`、`ZBW2`、`費用屬性` |

因此该页一行 = 「8 个维度取值完全相同的明细行」归为一组，输出 数量合计 / 金额合计(CNY) / 明细行数 / 更新时间；本页行数（聚合组数）远小于明细条数。任一维度变化（跨月过账、部门不同，或物料规则改动导致 MT 变化）都会让同一批明细落到另一组，进而影响已挂接编号的识别。

**⑤ 执行比对表**（详见第 5 节口径）
- 不落库，实时聚合；两类行：预算行（编号+月份）、未挂接行（月份+类别+部门+MG+MT+CUST+ProjectCode）。
- 人工列（差异原因 / 原因说明 / 改进措施 / 更新人）存 `CompareNote`，用 `row_key` 定位。**差异原因为自由文本输入**（不再用固定下拉）；「取消标记」字段仍在库中保留历史值，但已从「填写差异原因」弹窗移除，不再由页面修改。
- **預算負責人列显示「英文名（账号）」**（后端 `owners_display`，按 `app01.UserInfo.username` 映射；英文名与账号相同时只显示账号）。
- **筛选**：年度 / 月份 / 預算編號 / ProjectCode / CUST / 類別 / 机种 / 對比_匯總說明 / 只看有差异，均可组合（`year`、`month`、`budget_no`、`pcode`、`cust`、`type`、`machine`、`summary_desc`、`only_diff`）；其中預算編號 / ProjectCode / CUST / 類別为**可输入下拉**，选项取自当年已用数据去重值（`GET /api/filter-options/`）。
- 本地分页（默认 100 行/页），后端只投递必要字段。

**⑥ 费用比较**
- 主表：按 `BU + 客户 + 部门 + 月份` 汇总预算金额、实际金额、推估金额、差異、执行率；BU 来自 `CustBU.customer`（明细侧用 `PCA` 匹配），预算侧 `CUST` 先经 `CustAlias` 换算成明细侧 PCA。
- **BU 月度比较**（按 Excel「費用比較1」口径，页面 PCRD3 / APRD2 / APDQA 三个 tab）：
  - 上表 = BU 月度 4 项指标：`預算(A)` / `實際(B)` / `推估(C)` / `差異(D=B+C−A)`，12 个月一列；
  - 下表 = 按「客戶 + 部門代碼」展开的 12 个月明细（客戶合計行 + 各部門代碼行），可切换口径 `預算` / `實際/推估` / `差異`；
  - **推估只填「该月尚无实际发生」的月份**，已发生实际月份的推估置 0；
  - **当月列名在两张表中都高亮**（主色文字 + 半透明蓝底 + 下划线）；
  - **APDQA tab = PCRD3 + APRD2 的加总**（不单独维护 APDQA 客户；`CustBU.bu` 即便配了 APDQA 也不参与加总）。
- 接口：`GET /api/cost/?year=`（明细）、`GET /api/cost/?year=&bu=`（按客户汇总）、`GET /api/cost/bu-monthly/?year=&bu=`（BU 月度，对应費用比較1）。

**⚙ 配置**（8 个子 tab，**仅 `admin` / `DQA_C38_Budget6417_admin` 可打开**）
1. 预算编码规则（**只读**：上半 = N/T/W/E 四类规则定义，下半 = 各「前缀 + 年度 + 部门」的已用条数 / 最大流水 / 可回收空号 / 下一个编号。数据由 `GET /api/code-rule/` 实时统计 `Budget` + `BudgetOut`，不读 `CodeSeq` 表——该表只在 Excel 上传时更新，手工新增的编号不会进表）
2. 物料分类规则（`MatRule`，22 条，优先级匹配 MT → MG；支持 Excel 导入）
3. 客户别名映射（`CustAlias`，预算侧 CUST ↔ 明细侧 PCA）
4. 客户 BU 对应（`CustBU`）
5. 机种同步（`Machine` / `MachinePhase`，一期为空，待机种 API）
6. Category 类别（`CategoryOption`，可停用，停用不影响历史）
7. 部门与厂区（只读，来自 `PersonalInfo.Departments`）
8. 配置变更历史（`ConfigLog`，只读）

配置页还包含：**数据就绪检查**（5 项，`ok / warn / block`）、**配置模板下载**（三个独立按钮：物料分类规则 / 客户别名映射 / 客户 BU 对应，直接下发 `static/src/modelfiles/` 下维护的原文件）、**Excel 一键导入**（幂等；sheet 名不规范时按表头识别）。

---

## 3. 数据模型（16 张表）

```mermaid
erDiagram
    Budget ||--o{ ActualRow : "budget_no 挂接"
    BudgetOut ||--o{ ActualRow : "budget_no 挂接(预算外)"
    EstimateVersion ||--o{ EstimateRow : "version"
    Budget ||--o{ EstimateRow : "budget_no"
    Machine ||--o{ MachinePhase : "machine"
    CompareNote }o..|| Budget : "row_key(MD5) 弱关联"
    CustBU }o..o{ Budget : "cust → BU"
    CustAlias }o..o{ ActualRow : "pca ↔ cust"
    MatRule }o..o{ ActualRow : "派生 mg/mt"
```

| 表 | 说明 | 关键字段 / 约束 |
|---|---|---|
| `Budget` | 年度预算（预算内） | `no` 唯一；`year/dept/cust/pcode/mt` 索引；12 个月 `*_qty`；`owners` JSON；`deleted` 逻辑删除 |
| `BudgetOut` | 预算外专案推估登记（T/W/E 同表） | 表名 `Budget6417_budgetout`；同结构于 `Budget`；`no` 前缀 `T-`（专案推估登记）/ `W-`（執行頁生成）/ `E-`（推估编号）区分；`created_by` 记创建人工号；物理删除。Admin 中显示名「预算外专案推估登记（T/W/E）」，列表带「编号类型」列 |
| `ActualRow` | 实际月度明细（SAP 凭证） | `unique_together(mat_doc, line)`；派生 `year/month/cat/mg/mt`；挂接列 `budget_no/owner_assign/assign_at` |
| `EstimateVersion` | 推估版本 | `unique(year, version)`；`month` 报表月；`owner` |
| `EstimateRow` | 推估明细 | `(version, budget_no, month)` 定位；`est_qty`、`cancelled`、行级 `owner/updated_at` |
| `MatRule` | 物料分类规则 | `priority` 唯一；`obj/how/val → mt`；`mg = mg_of(mt)` |
| `CustAlias` | 客户别名映射 | `unique(actual_pca, since_year)` |
| `CustBU` | 客户 BU | `unique(customer, bu, since_year)` |
| `CategoryOption` | Category 选项 | `code` 唯一；`active` 停用 |
| `Machine` | 机种主档 | `pcode` 唯一（一期为空） |
| `MachinePhase` | 机种 Phase 月份 | `unique(machine, phase)` |
| `PhaseChangeLog` | Phase 变更审计 | 只读 |
| `CodeSeq` | 编码流水 | `unique(year, dept)` |
| `OwnerMap` | 负责人英文名→账号 | `username` 唯一（当前为空） |
| `CompareNote` | 比对说明 | `row_key` 唯一；人工列 + `updated_by/updated_at` |
| `ConfigLog` | 配置变更历史 | 只读 |

---

## 4. 核心业务规则

### 4.1 预算编码规则

格式：`<N|T|W|E>-<年度>-<部门代码>-<3 位流水>`，例：`N-2026-KMU0BQAAA0-001`、`T-2026-DXKBAQAAB0-002`。

**四类编号，各自独立流水池**（同一年度同一部门内互不占用，取号都从 001 开始）：

| 前缀 | 含义 | 存储 | 生成方式 |
|---|---|---|---|
| `N` | 预算内（年度预算） | `Budget` | 年度预算页新增 / Excel 上传 |
| `T` | 预算外专案推估登记 | `BudgetOut` | 「② 预算外专案推估登记」新增 / Excel 上传 |
| `W` | 预算外（執行頁生成） | `BudgetOut` | 「④ 實際月度執行」点「选择预算外」自动生成 |
| `E` | 推估编号（无预算专案） | `BudgetOut` | 后端接口 `POST /api/budget-out/create-estimate-no/`（前端入口已移除） |

1. 按「年度 + 部门」独立取号，**N / T / W / E 四类各自独立流水池**（`used_seqs` 按编号前缀过滤，互不占用）。
2. 优先复用被删除释放的**最小空号**，不足时 `MAX+1` 递补 → 流水号始终连续，不留空洞。
3. 删除即释放编号（仅 `N`）：逻辑删除时把原编号归档为 `D{id}-{原编号}`，腾出唯一约束（只改这一个字段，不重排其它记录）。
4. **作废时下游引用同步改号**（`_sync_budget_refs`）：`EstimateRow` / `ActualRow` 的 `budget_no` 一并改成 `D` 号，`CompareNote` 同时重算 `row_key`。因此
   - 下游永远指向一条**真实存在的预算**（无孤儿）；
   - 新预算复用同一流水时编号字符串是 `N-2026-…-001` 而旧引用是 `D{id}-N-2026-…-001`，**不会串数据**；
   - 流水 `001` 被释放，编号**保持连续**。
5. **预算外删除前先解绑**：`BudgetOutViewSet.destroy` 会先把引用它的明细 / 推估 `budget_no` 置空，再物理删除，避免编号回收后串到新记录。
6. `freed_seqs` 另有安全网：归档编号若其原编号仍出现在 `ActualRow / EstimateRow` 中（历史脏数据），该流水**不回收**。
7. 只在保存成功那一刻占号；`preview-no` 仅预览。
8. 编号在 `update` 中被锁定（`obj.no = instance.no`），编辑预算不会改号；唯一会改号的动作是「作废」。
9. **「已匹配 / 已挂接」只认有效预算编号**：有效编号 = `Budget` 未作废的 `N` ＋ `BudgetOut` 全部 `T`/`W`/`E`（`_budget_map`）。指向 D 号（或已不存在编号）的明细在 ② 月度明细、④ 實際月度執行 的统计与 `match_status` 筛选中都算**未匹配**，需负责人重新挂接；④ 页行内仍显示 D 号并标「已作廢」标签，项目名称 / Category / 负责人从作废预算回退补齐，原负责人（`owners`）保留重挂权限。

### 4.2 派生字段：MG（Material_Group）

`mg_of(mt)` 由 `utils.MG_BY_MT` 唯一决定：

| MG | MT |
|---|---|
| U | Unit |
| P | MB、I/O Board |
| C | Memory、SSD、Adapter、Battery、WLAN、Stylus |
| F | LCD、TP、Antenna、Connector、Headset、Packaging、Cable、Keyboard、Speaker、Camera、Mouse、Other |

`mt` 来源：预算行取 Excel 的 Matrial_Type；明细行由 `MatRule` 匹配派生（见 4.3）。

### 4.3 物料分类规则（MatRule）

- `priority` 数字小的先匹配，命中即停；`obj` 可选 Location / Material Description / Material / Item text；`how` 支持 等于 / 前缀 / 包含 / 正则。
- **多关键词**：`val` 可用「或」或 `|` 分隔（如 `ADAP 或 ADP`、`W/L 或 WLAN`、`SPK 或 SPEAKER`），命中任一即匹配；不能按 `/` 拆分（否则 `OLED/B` 会被拆成 `B` 误命中）。`包含/等于/前缀` 不区分大小写，`正则` 带 `re.I`。
- 兜底：`priority = 22`（正则「未命中」）→ `MT = Other / MG = F`。
- **风险提示（页面已提示）**：MG/MT 是派生值且参与「實際月度執行」聚合维度，规则变更后历史明细重新归类会导致同组出现两个预算编号、或原挂接看起来消失。建议规则只增不删、年度导入前调整。
- **历史数据**：修改规则不会自动重算已入库明细，需按需回填（2026-12 曾用一次性脚本按新规则重算 `mt` 为空的行，共 529 行：Adapter 308 / Other 154 / WLAN 35 / Speaker 24 / LCD 8）。

### 4.4 实际明细上传

- 表头自动定位（扫描前 30 行找 `Post date`），列按表头名映射，找不到时回退固定下标。
- 去重：`mat_doc + line` 已存在则**跳过**（不覆盖）。
- 日期：支持 Excel 日期类型与字符串；斜杠格式先整批判定 `MM/DD` 还是 `DD/MM`。

### 4.5 挂接的存储方式（重要）

- 明细行持有 `budget_no / owner_assign / assign_at` 三列，聚合页只是「视图」，**不另建挂接表**。
- 挂接时把该分组下**所有明细行**一起写入；比对表、推估、费用比较读的都是明细上的 `budget_no`，因此天然一致。
- 冲突（同组多个编号）时页面显示为空，需重新挂接确认。

---

## 5. 比对口径（输出③ 执行比对表）

### 5.1 行的生成

1. **预算行**：一行 = `預算編號 + 月份`，取「预算有数量的月份」∪「该编号实际发生月份」；预算首月 / 执行首月按编号全年取最早有数量月份。
2. **未挂接行**：一行 = `月份 + 類別 + 部門 + MG + MT + CUST + ProjectCode`，条件为明细 `budget_no` 为空或编号在预算表找不到；预算侧为 0，标记 `is_extra = True`；按 ProjectCode 回填 ProjectName / Category / 负责人 / 单价，机种按机种主档、MG 按规则补齐。

### 5.2 列算法

```
预算数量 / 金额      = 该月预算数量、该月数量 × 预算单价
实际数量 / 金额      = 同编号同月的 ActualRow.qty / amount_cny 求和
差異1數量           = 实际数量 − 预算数量
差異1金額           = 实际金额 − 预算数量 × 预算单价
执行率              = 实际数量 ÷ 预算数量
推估數量 / 金額      = EstimateRow(编号, 月份) 最新版本值，未填默认 = 预算数量
实际单价（加权）      = 实际金额 ÷ 实际数量
量差                = (实际数量 − 预算数量) × 预算单价
價差                = 实际数量 × (实际单价 − 预算单价)
```

**关于 `實際單價(加權) / 量差 / 價差`（客户「比对口径」sheet 未定义，为系统自定口径）**

1. **實際單價（加權）不是明细行单价的平均**，而是把「该预算编号 + 该月份」下所有 `ActualRow` 的 `amount_cny` 与 `qty` 分别求和后再相除：`Σ金额 ÷ Σ数量`（`views.build_compare_rows` 中 `a_price = aa / aq`）。
   - **汇总范围**：同一年度、同一 `ActualRow.budget_no`、同一 `month` 的**全部明细行**；不再按 `MG / MT / CUST / ProjectCode` 二次拆分，整月所有明细混在一起算一个均价。
   - **计算顺序**：先各自加总，最后才相除，因此**数量大的明细行权重大**。
   - 举例：某编号某月有 明细① 数量 10 / 金额 1,000（单价 100）、明细② 数量 90 / 金额 18,000（单价 200）→ `Σ数量 100`、`Σ金额 19,000` → 加权单价 **190**；若错按行单价简单平均会得 150。
   - 退還类（6417RC）数量为负、金额为负，相除仍是正单价；数量合计为 0 时留空。
   - 真实样例 `N-2026-KMU0BQAAA0-024` 4 月：明细 `4941016589/2` 数量 −18、金额 −11,185.61（单价 621.4228）＋ 明细 `4941017701/2` 数量 −8、金额 −4,971.38（单价 621.4225）→ Σ数量 −26、Σ金额 −16,156.99 → 加权单价 **621.4227**。
2. **量差**用**预算单价**做价尺，衡量"数量差异折算成钱"：`(实际数量 − 预算数量) × 预算单价`。与预算单价一致的部分全部归到量差。
3. **價差**只对"实际买贵/买便宜了多少"计价：`实际数量 × (实际加权单价 − 预算单价)`。
4. **三者恒等**：`差異1金額 = 量差 + 價差`（代数上恒成立：`aq·ap − bq·p = (aq−bq)·p + aq·(ap−p)`），可用来交叉自检。
5. **空值规则**：实际数量为 0 时「實際單價(加權)」「價差」留空（无价可比）；预算单价为 0 时「價差」留空、「量差」= 0，此时 `差異1金額` 等于实际金额全额（典型是**未挂接行且同 ProjectCode 找不到预算行**）。

**2026 实测**（`build_compare_rows` 直算，1,494 行）：有实际数量 1,252 行、无实际 242 行；其中 505 行因预算单价为 0（未挂接且无同 ProjectCode 预算）导致「價差」为空。样例 `N-2026-KMU0BQAAA0-024` 4 月（退還）：预算数量 0 / 预算单价 2,100；实际数量 −26 / 实际金额 −16,156.99 → 加权单价 621.4227，量差 −54,600.00，價差 +38,443.01，差異1金額 −16,156.99。

### 5.3 三列枚举（只允许以下取值）

| 列 | 取值规则 |
|---|---|
| `對比_時間` | 首月相同 → **A. 月份一致**；实际首月更早 → **B. 時間提前 N 月**；更晚 → **C. 時間延後 N 月**；任一侧无数量 → 空 |
| `對比_數量` | 都为 0 → 空；仅预算有 → **B. 有預算未執行 N**；仅实际有 → **C. 預算外增加領用/退還 N**；相等 → **A. 數量一致**；不等 → **D. 增加/減少 領用、退還 N** |
| `對比_匯總說明` | 有预算无执行 → **A. 全年未執行**；无预算有执行 → **B. 預算外增加**；首月不一致 → **D. 推遲(提前) N 月**；其余 → **C. 時間與數量一致，單價差異** |

### 5.4 人工列

`差異原因 / 原因說明 / 改進措施` 存 `CompareNote`（差異原因為自由文本，`取消標記` 保留历史值、页面不再编辑），主键 `row_key` = MD5(年度+预算编号+月份+类别+部门+MG+MT+CUST+ProjectCode)。保存接口 `POST /api/compare-note/save/`，`updated_by` 取登录账号，`updated_at` 自动维护；**不做审核流程**（`audit_status` 字段已于 0006 迁移删除）。

---

## 6. 接口清单

路由前缀：`/Budget6417`

### 6.1 页面

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/` | dashboard（全部 tab） |
| GET | `/page/budget/`、`/page/budget/upload/` | 年度预算 / 上传 |
| GET | `/page/actual/`、`/page/actual/upload/`、`/page/actual/assign/` | 月度明细 / 上传 / 挂接 |
| GET | `/page/estimate/`、`/page/compare/`、`/page/cost/`、`/page/config/` | 推估 / 比对 / 费用 / 配置 |

### 6.2 DRF Router（`/api/`）

| 资源 | 端点 | 额外 action |
|---|---|---|
| 预算 | `/api/budget/` | `GET preview-no`、`POST upload` |
| 预算外 | `/api/budget-out/` | `POST upload` |
| 月度明细 | `/api/actual/` | `POST upload`、`POST assign`、`GET year-count`、`POST clear-year`（admin）、`GET exec`、`POST exec-assign` |
| 推估版本 | `/api/estimate-version/` | `POST generate`、`GET matrix`、`POST save-cell` |
| 推估明细 | `/api/estimate-row/` | — |
| 配置 | `/api/mat-rule/`、`/api/cust-alias/`、`/api/cust-bu/`、`/api/category-option/`、`/api/owner-map/` | — |
| 机种 | `/api/machine/`（`GET sync_api`）、`/api/machine-phase/`、`/api/phase-change/` | — |
| 比对 | `/api/compare/` | 只读聚合 |
| 费用 | `/api/cost/`（`?bu=` 按客户汇总）、`/api/cost/bu-monthly/`（BU 月度，費用比較1 口径） | 只读聚合 |
| 配置变更 | `/api/config-log/` | 只读 |

### 6.3 独立 API

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/config/import/` | 配置 Excel 一键导入（幂等） |
| GET | `/api/config/template/<kind>/` | 下载配置导入模板，`kind` = `mat-rule`（物料分类规则）/ `cust-alias`（客户别名映射）/ `cust-bu`（客户 BU 对应），直接下发 `static/src/modelfiles/Budget6417物料分类规则.xlsx`、`Budget6417客户别名.xlsx`、`Budget6417客户部信息.xlsx` |
| GET | `/api/config/readiness/` | 配置就绪检查（5 项） |
| GET | `/api/config/options/` | 部门 / 客户 / Category / 负责人账号下拉 |
| POST | `/api/compare-note/save/` | 保存比对说明人工列 |
| GET | `/api/budget/upload/template/` | 下载 `static/src/modelfiles/預算明細.xlsx` |
| GET | `/api/actual/upload/template/` | 下载 `static/src/modelfiles/6417明細-實際.xlsx` |

---

## 7. 权限

| 操作 | 要求 |
|---|---|
| 页面访问 | 登录（`session.is_login`）+ RBAC `/Budget6417` 前缀权限 |
| 年度预算维护 / 月度明细上传 | `admin` 或 `DQA_C38_Budget6417_admin`（前端 tab ①② 也按此隐藏） |
| 實際月度執行 挂接预算编号 | 管理员角色，或该专案预算负责人（`owners` 账号） |
| 月度推估 填写 | 管理员角色，或该专案预算负责人（未维护负责人则仅管理员） |
| 清空当年明细 | 仅 `admin` |
| **配置页 / 配置导入 / 模板下载 / 就绪检查** | **仅 `admin` / `DQA_C38_Budget6417_admin`**：`config_page` 无权限时 302 回 dashboard，`config_import`、`config_readiness` 返回 403，前端「⚙ 配置」tab 用 `v-if="canManage"` 隐藏 |
| 配置 CRUD（材质规则 / 客户别名 / 客户 BU / Category / 机种 Phase） | `ConfigAdminPermission`（读写都要管理员角色） |
| 机种主档 `Machine` / 负责人映射 `OwnerMap` | `ConfigAdminWritePermission`：GET 放开（预算页机种筛选、负责人穿梭框需要读），写操作限管理员 |
| 比对说明保存 | 登录用户（后端未做角色细分，依赖 RBAC 前缀权限） |

---

## 8. 当前配置与数据现状（2026 年度）

| 表 | 记录数 | 说明 |
|---|---|---|
| `Budget`（预算内） | **264** | 全部 2026 年，`deleted=False` |
| `BudgetOut`（预算外） | **1** | `W-2026-DXKBAQAAB0-002` |
| `ActualRow`（月度明细） | **13,203** | 4~11 月；領用 7,010 / 退還 6,193 |
| `EstimateVersion` | **12** | 2026 年 1~12 月各一版（version 1 为 12 月，其余 2~12 对应 1~11 月） |
| `EstimateRow` | **2,143** | 推估单元格 |
| `MatRule` | **22** | 见 8.2 |
| `CustAlias` | **4** | T89/T88/A08/T12 |
| `CustBU` | **11** | 见 8.3 |
| `CategoryOption` | **5** | A(EVT) / B(FVT) / C(SIT) / INV / OSR，全部启用 |
| `Machine` / `MachinePhase` | **0 / 0** | 机种 API 二期接入，一期手输 |
| `OwnerMap` | **0** | 负责人匹配改为运行时查 `app01.UserInfo` |
| `CompareNote` | **0** | 尚未有人填写比对说明 |
| `ConfigLog` / `PhaseChangeLog` | **0 / 0** | — |
| `CodeSeq` | **6** | 编码流水（展示用） |

### 8.1 数据规模与金额

- 预算编号合计 **265**（264 + 1），其中**有预算数量的 178 个**，按「编号+月份」展开 = **242 行**（月度推估行数）。
- 月度明细 13,203 条；**已挂接预算编号的仅 2 条**（其余 13,201 条为未挂接）。
- 执行比对表当前 **1,448 行** = 预算行 243 + 未挂接行 1,205。
- 预算内金额合计 **¥7,101,865.09**（264 行，单价 × 12 个月数量）；实际金额合计 **¥4,792,589.65**（13,203 条明细数量合计 1,976）。
- 预算部门 7 个：`DXKBAQAAB0`、`KMU0BQAAA0`、`KMU0BQAAB0`、`KMU0BQAAC0`、`KMU0BQABA0`、`KMU0BQABB0`、`KMU0BQABC0`。
- 预算 CUST 6 个：`A08 / C38AIO / C38NB / T12 / T88 / T89`；明细 PCA 7 个（多 `T88AIO / T99WS`）；ProjectCode 122 个。
- 预算实际使用的 Category 值：`NPI / INV / OSR / SW SUS`；模型允许值（`Budget.CAT_LIST`，`BudgetOut.cg` 共用）= `NPI / INV / OSR / SW SUS / A(EVT) / B(FVT) / C(SIT)`，已覆盖前端下拉 `CategoryOption` 的全部 code。

### 8.2 物料分类规则（22 条，全部 `since_year = 2026`）

**规则变更只影响未来数据，不回改已存在数据**（已确认的实现事实）：

| 环节 | 行为 |
|---|---|
| 明细上传（`ActualRow`） | 按规则匹配一次 `mt`，`mg = mg_of(mt)`，**落库存字段** |
| 重复上传同一 `mat_doc + line` | **直接跳过**（计入 `skipped`），不会用新规则覆盖旧行的 `mt/mg` |
| 查询 / 比对 / 费用比较 / 推估 | 一律读已存储的 `mt/mg`，不实时重算 |
| 预算侧 | `Matrial_Type` 来自 Excel 预算明细，`Material_Group` 由代码固定映射 `MG_BY_MT` 得出，与规则表无关 |
| 比对表 MG 空值 | 预算行 MG 为空时按当前规则补齐（实时，属展示层；这是唯一会随规则变化的地方） |

**变更留痕（`ConfigLog`）**：规则的新增 / 修改 / 删除（页面接口与 Django Admin）都会写一条记录，含操作人、时间、变更前后值（`{"字段": {"old":…, "new":…}}`）；Excel 批量导入记一条汇总（导入 / 更新条数）。可在 Admin「配置变更历史」查看。

**已知限制**：规则表按 `obj` 唯一、不保留历年多版本，`since_year` 目前仅作标记；因此**补录历史年度明细时仍用当前规则**。已落库数据不受影响。

| 优先级 | 匹配对象 | 方式 | 取值 | MT | MG |
|---|---|---|---|---|---|
| 1 | Location | 等于 | TUM1 | Unit | U |
| 2 | Material Description | 前缀 | PCBA MB | MB | P |
| 3 | Material | 前缀 | 3K | MB | P |
| 4 | Material | 前缀 | 3S | I/O Board | P |
| 5 | Material Description | 包含 | OLED/B 或 LCD | LCD | F |
| 6 | Material Description | 包含 | DDR | Memory | C |
| 7 | Material Description | 包含 | SSD | SSD | C |
| 8 | Material Description | 包含 | BATT | Battery | C |
| 9 | Material Description | 包含 | ADAP 或 ADP | Adapter | C |
| 10 | Material Description | 包含 | W/L 或 WLAN | WLAN | C |
| 11 | Material Description | 包含 | KB | Keyboard | F |
| 12 | Material Description | 包含 | SPK 或 SPEAKER | Speaker | F |
| 13 | Material Description | 包含 | CAMERA | Camera | F |
| 14 | Material Description | 包含 | MOUSE | Mouse | F |
| 15 | Material Description | 包含 | CLICK | TP | F |
| 16 | Material Description | 包含 | ANTENNA | Antenna | F |
| 17 | Material Description | 包含 | CONN | Connector | F |
| 18 | Material Description | 包含 | HEADSET | Headset | F |
| 19 | Material Description | 包含 | DIGI | Stylus | C |
| 20 | Material Description | 包含 | CARRY | Packaging | F |
| 21 | Material | 前缀 | NB | Cable | F |
| 22 | Material Description | 正则 | 未命中（兜底） | Other | F |

### 8.3 客户别名映射（4 条）

| 预算侧 CUST | 明细侧 PCA | 标准客户 | 生效年度 |
|---|---|---|---|
| T89 | T89NB | T89 | 2026 |
| T88 | T88AIO | T88 | 2026 |
| A08 | A08NB | A08 | 2026 |
| T12 | T12NB | T12 | 2026 |

### 8.4 客户 BU 对应（11 条）

| 客户 | BU | | 客户 | BU |
|---|---|---|---|---|
| A08NB | APRD2 | | T88NB | APRD2 |
| ABONB | APRD2 | | T88WS | PCRD3 |
| C38AIO | PCRD3 | | T89NB | APRD2 |
| C38NB | PCRD3 | | T99NB | APRD2 |
| T12NB | APRD2 | | T99WS | PCRD3 |
| T88AIO | PCRD3 | | | |

---

## 9. 配置导入与就绪检查

### 9.1 配置 Excel 导入（`/api/config/import/`）

支持 6 类配置，**单 sheet 或多 sheet 均可**，按唯一键 `update_or_create`（幂等）：

| sheet 名 | 模型 | 唯一键 |
|---|---|---|
| `MatRule-物料分类规则` | `MatRule` | `priority` |
| `CustAlias-客户别名` | `CustAlias` | `actual_pca + since_year` |
| `CustBU-客户BU` | `CustBU` | `customer + bu + since_year` |
| `Machine-机种主档` | `Machine` | `pcode` |
| `MachinePhase-机种Phase` | `MachinePhase` | `machine + phase` |
| `OwnerMap-负责人映射` | `OwnerMap` | `username` |

宽松解析：sheet 名不匹配时按表头自动识别（物料分类规则、客户别名、客户 BU），自动定位表头、兼容列名差异、自动转换中文枚举；未识别到有效数据会明确报错，不再「假成功」。

### 9.2 数据就绪检查（5 项）

| 项 | 来源 | 状态判定 | 阻断范围 |
|---|---|---|---|
| 年度部门主档 | DDIS `PersonalInfo.Departments`（筛 `Year=<当年>`） | 主档有记录 = ok；主档为空但预算里已用到部门 = warn；两者皆无 = block | 编码第 3 段、全部按部门统计 |
| 物料分类规则 | 本系统 | ≥22 ok / 有但不足 warn / 0 block | 输出 ①③④ |
| 客户别名映射 | 本系统 | 有 ok / 无 warn | 按客户归集 |
| 客户 BU 对应 | 本系统 | 有 ok / 无 warn | BU 汇总 |
| 机种与 Phase | 机种 API（二期） | 都有 ok / 否则 warn（不阻断） | 预算发生月份 |

---

## 10. 已知限制与待办

1. **预算编号挂接率极低**：13,203 条明细仅 2 条已挂接，因此比对表 1,205 行显示为「未挂接」，推估对比、執行率等大面积为 0 / 空。
2. **机种未接入**：`Machine`、`MachinePhase` 为空，机种在预算页仍为手输；Phase 变更自动迁移尚未生效。
3. **ProjectName** 待 HC 系统 API，一期手输。
4. **Category 选项已与模型对齐**：`CategoryOption`（前端下拉来源）为 `A(EVT)/B(FVT)/C(SIT)/INV/OSR`，模型允许值（`Budget.CAT_LIST`，`Budget`/`BudgetOut` 共用）为 `NPI/INV/OSR/SW SUS/A(EVT)/B(FVT)/C(SIT)`，下拉中的全部 code 均可保存；`NPI/SW SUS` 仍只能手输或走 Excel 上传（未加入 `CategoryOption`）。
5. **MG/MT 规则变更风险**：派生字段参与聚合维度，规则变更后历史明细可能重新归类，导致同组出现两个预算编号（页面已加提示，未做冻结字段/版本化）。
6. **比对说明尚无数据**：`CompareNote` 为 0，差异原因 / 原因说明 / 改进措施等列需人工填写后才有内容（无审核环节）。
7. **更新人/更新时间非权威记录**：来自明细行的 `owner_assign / assign_at`，同组历史不一致时取到的值不确定；无变更审计流水。
8. **旧独立页**：`budget.html / actual.html / estimate.html / compare.html / cost.html / config.html` 仍保留路由，功能以 `dashboard.html` 为准，两边改动需同步。

---

## 11. 运维备注

- 迁移：`python manage.py migrate Budget6417`（含 `0004_estimaterow_owner`、`0005_comparenote`、Category 预设值写入）。
- 上传模板文件：`static/src/modelfiles/預算明細.xlsx`、`static/src/modelfiles/6417明細-實際.xlsx`。
- 前端 Vue 2.6 + Element UI 2.12，无构建步骤；表格全局行号由 `base.html` 的 CSS counter 提供（比对表自带「行號」列时用 `.no-auto-rowno` 关闭自动序号）。
- 性能：实际明细聚合改用 `.values()` 取 10 个字段，比对表接口约 0.35s（13,203 条明细）；前端比对表本地分页 100 行/页，避免一次性渲染 1,448 行 × 37 列。
