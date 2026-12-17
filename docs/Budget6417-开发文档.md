# 领退预算管理系统6417 — 开发文档

> App 名称：`Budget6417`  
> 菜单名称：**领退预算管理系统6417**  
> 菜单注册：需 RBAC 权限（初始化脚本见 `Budget6417/init_rbac.py`）  
> 技术栈：Django 2.1.7 / DRF 3.11.0 / Vue 2.6.10 / Element UI 2.12.0 / MySQL

---

## 一、部署步骤

```powershell
# 1. 激活 Python 环境（确保 Django 2.1.7 已安装）
pip install -r requirements.txt

# 2. 生成并执行数据库迁移
python manage.py makemigrations Budget6417
python manage.py migrate

# 3. 初始化 RBAC 菜单与权限（往 app01 的 Menu / Permission / Role 表写入）
python manage.py shell < Budget6417/init_rbac.py

# 4. 重启 IIS 应用池 / 开发服务器
python manage.py runserver 0.0.0.0:8000
# 或 IIS：回收 Reliability_Row_data 应用池
```

部署后，**管理员**登出重登即可在 DDIS 主菜单看到「领退预算管理系统6417」一级菜单及其 7 个子菜单。

---

## 二、目录结构

```
Reliability_Row_data/
├── Budget6417/                    # ★ 新建 app
│   ├── __init__.py
│   ├── apps.py                    # AppConfig: 领退预算管理系统6417
│   ├── admin.py                   # Django Admin 注册 13 个模型
│   ├── models.py                  # 13 个数据模型
│   ├── serializers.py             # 13 个 DRF Serializer
│   ├── utils.py                   # 编码生成器 / MG 自动带出 / 负责人匹配 / 比对口径
│   ├── views.py                   # 9 个函数视图 + 15 个 DRF ViewSet + Excel 解析 + 比对聚合
│   ├── urls.py                    # 9 个页面路由 + 15 个 API 路由（DefaultRouter）
│   ├── forms.py                   # (可选)
│   ├── init_rbac.py               # RBAC 菜单/权限初始化脚本
│   └── migrations/
│       └── 0001_initial.py        # 手动 migration（运行 makemigrations 后以自动生成的为准）
├── templates/
│   └── Budget6417/                # ★ 新建模板目录
│       ├── budget.html            # 输入① 年度预算（双层表头 + 穿梭框）
│       ├── budget_upload.html     # Excel 上传 + 负责人匹配演示
│       ├── actual.html            # 输入② / 输出① 月度明细（22 列）
│       ├── estimate.html          # 输出② 月度推估（版本倒序列组）
│       ├── compare.html           # 输出③ 执行比对表（36 列 + 枚举 tag）
│       ├── cost.html              # 输出④ 费用比较
│       └── config.html            # 配置管理（7 个内部 tab）
└── Reliability_Row_data/
    ├── settings.py                # INSTALLED_APPS 已加 'Budget6417'
    └── urls.py                    # 已加 path('Budget6417/', include(...))
```

---

## 三、数据库模型（13 个）

### 业务实体

| 模型 | 说明 | 核心字段 |
|------|------|---------|
| **Budget** | 年度预算行（预算内） | no(唯一编码) / scope(N) / year / cat(領用/退還) / dept / owner / owners(JSON 数组) / mg / mt / cust / cg / pcode / pname / price + jan_qty..dec_qty ×12 + deleted(软删) |
| **BudgetOut** | 预算外登记 | 结构同 Budget，scope 固定 W，无 deleted 软删（可真删），note 默认「预算明细无对应行」 |
| **ActualRow** | 实际月度明细（SAP 凭证） | mat_doc+line(去重键) + 22 列 SAP 字段 + 派生 year/month/cat/mg/mt + budget_no(挂接) |
| **EstimateVersion** | 推估版本 | year + version + month + owner |
| **EstimateRow** | 推估明细 | version(FK) + budget_no + month + est_qty + cancelled(Y/N) |

### 配置实体

| 模型 | 说明 | 核心字段 |
|------|------|---------|
| **MatRule** | 物料分类规则 | priority(唯一) / obj / how / val / mt / **mg(只读，自动)** / since_year |
| **CustAlias** | 客户别名映射 | budget_cust / actual_pca / std_cust / site / since_year |
| **CustBU** | 客户 BU 对应 | customer / bu / since_year |
| **Machine** | 机种主档 | pcode(唯一) / model / cust / owner |
| **MachinePhase** | 机种 Phase 时间 | machine(FK) + phase + month + qty |
| **PhaseChangeLog** | Phase 变更日志 | machine(FK) + phase + from_month + to_month + affected_qty + done |
| **CodeSeq** | 编码流水 | year + dept + used（year+dept 唯一） |
| **OwnerMap** | 负责人英文名 → 账号 | username(唯一) / account |
| **ConfigLog** | 配置变更历史 | config_type / target / changed(JSON) / operator / since_year |

### 关键唯一约束
- `Budget.no` / `BudgetOut.no` — 编码全局唯一
- `ActualRow(mat_doc, line)` — SAP 去重键
- `CodeSeq(year, dept)` — 流水按年度+部门独立
- `EstimateVersion(year, version)` — 每年版本序号唯一
- `MatRule.priority` — 优先级唯一（匹配顺序）
- `OwnerMap.username` — 英文名唯一映射

---

## 四、API 契约

### 4.1 统一前缀
```
/api/     → 15 个 DRF ViewSet（CRUD + 自定义 action）
/page/    → 9 个函数视图（Django 模板渲染）
```
完整前缀：`/Budget6417/api/...` / `/Budget6417/page/...`

### 4.2 核心 API 列表

| 方法 | URL | 说明 |
|------|-----|------|
| GET / POST | `/api/budget/` | 年度预算列表 / 新增（POST 时自动生成 N 编码 + mg） |
| GET / PUT / DELETE | `/api/budget/<no>/` | 详情 / 修改（编码不变，mg 自动更新）/ 软删 |
| POST | `/api/budget/upload/` | Excel 批量上传（openpyxl 解析 `預算明細` sheet） |
| GET / POST | `/api/budget-out/` | 预算外列表 / 登记（scope 固定 W） |
| GET / POST | `/api/actual/` | 实际明细列表 / 新增（自动算 mg） |
| POST | `/api/actual/upload/` | 月度明细 Excel 上传（22 列 SAP 明细，去重 mat_doc+line） |
| POST | `/api/actual/<id>/assign/` | 负责人挂接预算编号（request body: `{budget_no, owner}`） |
| GET / POST | `/api/estimate-version/` | 推估版本列表 / 新增 |
| GET / POST | `/api/estimate-row/` | 推估明细列表 / 新增 |
| GET / PUT / DELETE | `/api/mat-rule/<id>/` | 物料规则（create/update 自动 mg） |
| GET / POST | `/api/cust-alias/` | 客户别名 |
| GET / POST | `/api/cust-bu/` | 客户 BU |
| GET / POST | `/api/machine/` | 机种主档 |
| GET | `/api/compare/` | **只读** 比对表（从 Budget + ActualRow 聚合） |
| GET | `/api/cost/` | **只读** 费用比较 |
| GET | `/api/config-log/` | **只读** 配置变更历史 |

### 4.3 Excel 上传契约

**年度预算 Excel**（`預算明細` sheet）：
| 列序 | 列名 | 必填 | 说明 |
|------|------|------|------|
| A | 預算編號 | × | 空，系统生成 |
| B | 類別 | ✓ | 領用 / 退還 |
| C | 預算部門代碼 | ✓ | 来自 DDIS Departments |
| D | 預算負責人 | ✓ | 英文名，系统自动匹配账号 |
| E | Material_Group | × | 空，系统自动算 |
| F | Matrial_Type | ✓ | 按物料分类规则匹配 |
| G | CUST | ✓ | |
| H | Category | ✓ | NPI / INV / OSR / SW SUS |
| I | ProjectCode | ✓ | |
| J | ProjectName | | |
| K | 單價(CNY) | ✓ | |
| L-W | Jan…Dec 數量 | | 合计为 0 时会拦截 |
| X | 總數量 | × | 跳过，系统算 |
| Y-AJ | Jan…Dec 金額 | × | 跳过，系统算 |
| AK | 更正記錄 | | |

**月度明细 Excel**（22 列，一字不差）：
`Plnt · 新Plnt · Mvt · Post date · Location · Material · Qty · G/L Acct · Order · Header text · Item text · Cost Ctr · Reference · Material Description · Standard · ZBW2 · Amount(USD) · Amount(CNY) · PCA · Mat.Doc · Line · 費用屬性`

- G/L Acct = 6417T → 領用；6417RC → 退還
- 派生 mg/mt：按 Location + Material Description 匹配 MatRule 优先级
- 去重键：Mat.Doc + Line

---

## 五、字段映射与比对口径

### 5.1 比对口径（按 QA.xlsx sheet「比对口径」12 项）

| 序号 | 字段 | 规则 |
|------|------|------|
| 1 | 匹配键 | cat + year + month + ProjectCode + dept + MG + MT + CUST |
| 2 | 差异1 数量 | actual_qty − budget_qty |
| 3 | 差异1 金额 | actual_amount − budget_amount |
| 4 | 执行率 | actual_qty / budget_qty × 100%（budget_qty=0 时判预算外） |
| 5 | 预算首月 | 预算行第一个有数量的月份 |
| 6 | 执行首月 | 实际聚合第一个有数量的月份 |
| 7 | **對比_時間** | A 月份一致 / B 提前 / C 延後 |
| 8 | **對比_數量** | A 數量一致 / B 有預算未執行 / C 預算外增加 / D 增減 |
| 9 | **對比_匯總說明** | **优先级**：A 全年未執行 → B 預算外增加 → C 單價差異 → D 推遲/提前 N 月 → E 數量差異 → F 完全一致 |
| 10 | 量差 | actual_qty − budget_qty |
| 11 | 价差 | (actual_amount / actual_qty − budget_amount / budget_qty) × actual_qty |
| 12 | 推估取值 | 当报表月 = N：actual 取 1~(N-1)，estimate 取 N~12 |

### 5.2 MG ↔ MT 唯一映射（21 组，实测固定）

| MG | MT |
|----|----|
| U | Unit |
| P | MB / I/O Board |
| C | Memory / SSD / Adapter / Battery / WLAN / Stylus |
| F | LCD / TP / Antenna / Connector / Headset / Packaging / Cable / Keyboard / Speaker / Camera / Mouse / Other |

**MG 由 MT 唯一决定，不会手输。** 系统创建/更新 Budget、BudgetOut、ActualRow 时自动调用 `utils.mg_of(mt)` 回填。

### 5.3 预算编码规则

```
scope  year  dept_code  seq
N  -  2026  -  KMU0BQAAB0  -  001     预算内
W  -  2026  -  KMU0BQAAB0  -  001     预算外
```

- **取号时机**：保存成功那一刻才分配流水，打开弹窗/校验失败/取消都不占号
- **流水独立**：按「年度 + 部门」独立自增（`CodeSeq(year, dept)`）
- **可回收**：软删后流水号标记可回收，下次新增优先补最小空号（简化版暂按 MAX+1）
- **部门主档未维护时**：编码生成器会阻断并报错，不静默降级为其他年份

---

## 六、RBAC 权限清单

### 6.1 菜单树

```
领退预算管理系统6417 (一级菜单 / Budget6417/page/budget/)
├── 输入① 年度预算           Budget6417/page/budget/
├── 预算外登记                Budget6417/api/budget-out/
├── 输入② 月度明细           Budget6417/page/actual/
├── 输出② 月度推估           Budget6417/page/estimate/
├── 输出③ 执行比对表         Budget6417/page/compare/
├── 输出④ 费用比较           Budget6417/page/cost/
└── 配置                     Budget6417/page/config/
```

### 6.2 三角色默认权限

| 功能 | 管理员 | 预算负责人 | 预算查看者 |
|------|:-:|:-:|:-:|
| 查看所有页面 | ✓ | ✓ | 仅 compare/cost |
| 新增/编辑/删除预算 | ✓ | ✓ | — |
| Excel 上传年度预算 | ✓ | ✓ | — |
| Excel 上传月度明细 | ✓ | ✓ | — |
| 挂接预算编号 | ✓ | ✓ | — |
| 新增预算外登记 | ✓ | ✓ | — |
| 填写差异原因 | ✓ | ✓ | — |
| 新增推估版本 | ✓ | ✓ | — |
| 查看配置 | ✓ | 只读 | — |
| 物料分类规则维护 | ✓ | — | — |
| 客户别名/ BU 维护 | ✓ | — | — |
| 负责人映射维护 | ✓ | — | — |
| 机种主档维护 | ✓ | — | — |

### 6.3 初始化

```bash
python manage.py shell < Budget6417/init_rbac.py
```

脚本会：
1. 往 `app01.Menu` 表写入 1 个一级菜单 + 7 个二级菜单
2. 往 `app01.Permission` 表写入约 35 条 URL 权限（API 路由已唯一，直接按 url 写入）
3. 把所有权限关联到「管理员」角色
4. 把页面查看 + 上传 + 挂接 + 推估权限关联到「预算负责人」角色
5. 把 compare/cost 只读权限关联到「预算查看者」角色

初始化后，管理员登出重登即可在 DDIS 菜单看到新模块。其他角色到 Django Admin / Role 管理里勾选即可。

---

## 七、原型与正式系统的关系

原型代码在 `6417-prototype/` 目录（纯静态 HTML + JS，零依赖），用途：

| 原型 | 正式系统 |
|------|---------|
| `assets/data.js` 演示数据 | `Budget6417/models.py` + migration |
| `assets/app.js` `app2.js` 前端逻辑 | `templates/Budget6417/*.html` Vue 2 模板 |
| 穿梭框手动实现 | Element UI `<el-transfer>` 组件 |
| Mock encodeBudgetNo() | `utils.generate_budget_no()` + `CodeSeq` 表 |
| Mock mg_of() | `utils.mg_of(mt)` + MatRule 优先级匹配 |
| Mock build_compare_rows() | `views.CompareViewSet` 聚合查询 |
| `Budget6417/init_rbac.py` | RBAC 菜单/权限初始化脚本 |

---

## 八、开发注意事项

1. **Django 版本**：锁定 2.1.7，`django.urls.path` 可用但 `re_path` 才对应旧 `url` 用法；模板 `{% load staticfiles %}` 已废弃（Django 2.0+ 用 `{% load static %}`），但 DDIS 其他模块仍用 `staticfiles`，保持一致。
2. **CSRF**：API POST 需要 CSRF Token，前端 Axios 默认带（base.html 里已配置）。
3. **Session 认证**：每个 view function 开头检查 `request.session.get('is_login', None)`，未登录 `redirect('/login/')`。与 DDIS 现有写法一致。
4. **RBAC**：登录时 `service/init_permission.py` 把 `Permission.url` 列表写入 session，`middleware/checkper.RbacMiddleware` 拦截请求路径做正则匹配。新 URL 必须先写入 Permission 表才能被放行。
5. **SAFE_URL 白名单**：`settings.SAFE_URL` 是权限白名单（正则），里面的 URL 不需要登录就能访问。Budget6417 的 API 不建议加入白名单，保持权限保护。
6. **部门主档同步**：`PersonalInfo.Departments` 按年份存储（`Year` 字段），Budget6417 的部门下拉/编码生成会查询对应年份的 Departments。部门未维护时编码生成器阻断并报错。
7. **openpyxl**：`requirements.txt` 里已锁 `openpyxl==3.0.0`。Excel 解析统一用 `read_only=True` 模式，避免大文件内存问题。
8. **负责人匹配**：Excel 上传时负责人只有英文名，用 `utils.match_owner_account()` 忽略大小写/空格/下划线/点号，并识别姓名顺序差异（`Bruce_Mei` ↔ `Mei.Bruce`）。匹配不到的行列入待处理清单，必须人工指定账号后才能导入。
9. **Material_Group 自动带**：所有 ViewSet 的 `create()` / `update()` 都会强制 `obj.mg = mg_of(obj.mt) or obj.mg`，防止前端误填。MatRule 优先级唯一（priority），匹配按 priority 升序。

---

## 九、测试 Checklist

- [ ] `python manage.py check` 0 issues
- [ ] `python manage.py makemigrations Budget6417` 生成 migration
- [ ] `python manage.py migrate` 成功执行
- [ ] `python manage.py shell < Budget6417/init_rbac.py` 菜单/权限写入成功
- [ ] 管理员登出重登 → DDIS 菜单出现「领退预算管理系统6417」
- [ ] 访问 `/Budget6417/page/budget/` 正常渲染模板
- [ ] 新增预算 → 编码 `N-2026-KMU0BQAAB0-001` 自动生成，MG 自动带出
- [ ] 新增预算外 → 编码 `W-2026-KMU0BQAAC0-001`
- [ ] 编辑预算 → 编码不变，MG 随 MT 更新
- [ ] Excel 上传年度预算 → 负责人英文名自动匹配账号
- [ ] Excel 上传月度明细 → 22 列正确解析，去重 mat_doc+line
- [ ] 挂接预算编号 → ActualRow.budget_no 更新
- [ ] 比对表 `/Budget6417/api/compare/` 返回聚合结果，枚举 A~F 正确
- [ ] 配置页物料规则 → MT 下拉后 MG 自动只读显示
- [ ] 非管理员访问 `/Budget6417/page/config/` → 被 RBAC 拦截返回 NoPerm.html
- [ ] Phase 变更 → PhaseChangeLog 记录，预算月份自动迁移

---

## 十、后续扩展（第二期）

1. **机种 API 接入**：`MachineViewSet.sync_api()` 对接机种 API，Phase 时间变更自动触发预算月份迁移
2. **负责人跨部门**：一个负责人账号属于多个部门时，穿梭框按部门分组显示
3. **推估历史快照**：当前 EstimateRow 按版本留存，但聚合查询需关联完整 Budget 快照（否则历史版本的预算行被改过就对不上）—— 可加 `BudgetSnapshot` 模型在保存推估时拍快照
4. **月度关账**：每月实际明细上传完成后，锁定当月预算编号挂接、禁止编辑已关账的预算行
5. **导出 BEXM001**：Q14 待确认是否属本期，若需则加 `views.ExportBEXM001`
6. **部署到 IIS**：用 `wfastcgi` 指向新的 `.wsgi` 文件，回收应用池
