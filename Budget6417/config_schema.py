# -*- coding: utf-8 -*-
"""
Budget6417 配置数据导入/导出的共享 Schema 定义。

被以下命令和视图共用：
  - management/commands/budget6417_config_template.py  生成 Excel 模板
  - management/commands/budget6417_import_config.py   从 Excel 导入
  - management/commands/budget6417_export_config.py   导出当前配置到 Excel
  - views.py 中的 config_import API（前端 el-upload 上传）

每个配置表定义：
  sheet_name : Excel 中的工作表名（中文，用户友好）
  model      : 对应的 Django Model
  columns    : [(中文表头, model字段名, 必填, choices或None, 帮助说明), ...]
  unique     : update_or_create 时用作 lookup 的字段列表
  fk_map     : { 字段名: (FK模型类, 该模型的查找字段, Excel里填的值) }  ← 用于解析外键
  examples   : 模板里的示例行（list[dict]，key 为 model 字段名）
"""
from decimal import Decimal

# MatRule 的 choices（与 models.py 保持一致）
MATRULE_OBJ_CHOICES = ['Location', 'Material Description', 'Material', 'Item text']
MATRULE_HOW_CHOICES = ['包含', '等于', '正则', '前缀']
CUSTBU_BU_CHOICES = ['PCRD3', 'APRD2', 'APDQA']
PHASE_CHOICES = ['EVT', 'DVT', 'PVT', 'MP']


# ============== 每张配置表的 Schema 定义 ==============
CONFIG_SHEETS = [
    # 1. 物料分类规则
    {
        'sheet_name': 'MatRule-物料分类规则',
        'model': 'MatRule',
        'columns': [
            ('优先级', 'priority', True, None, '数字小的优先匹配，全局唯一'),
            ('匹配对象', 'obj', True, MATRULE_OBJ_CHOICES, 'Location / Material Description / Material / Item text'),
            ('匹配方式', 'how', True, MATRULE_HOW_CHOICES, '包含 / 等于 / 正则 / 前缀'),
            ('匹配取值', 'val', True, None, '关键词或正则表达式'),
            ('Matrial_Type', 'mt', True, None, '匹配后归为哪个类型'),
            ('Material_Group', 'mg', False, None, '由 mt 自动带出，可留空不填'),
            ('示例', 'example', False, None, '可选，用于人工核对'),
            ('生效年度', 'since_year', True, None, '规则从哪一年开始生效'),
        ],
        'unique': ['priority'],
        'fk_map': {},
        'examples': [
            {'priority': 1, 'obj': 'Material', 'how': '包含', 'val': 'UNIT', 'mt': 'Unit', 'since_year': 2026, 'example': 'XX UNIT'},
            {'priority': 2, 'obj': 'Material Description', 'how': '包含', 'val': 'MB', 'mt': 'MB', 'since_year': 2026, 'example': 'System Board'},
            {'priority': 3, 'obj': 'Material', 'how': '前缀', 'val': 'LCD', 'mt': 'LCD', 'since_year': 2026, 'example': 'LCD Panel'},
        ],
    },

    # 2. 客户别名映射
    {
        'sheet_name': 'CustAlias-客户别名',
        'model': 'CustAlias',
        'columns': [
            ('预算侧CUST', 'budget_cust', True, None, '预算表中的客户名称'),
            ('明细侧PCA', 'actual_pca', True, None, 'SAP 凭证明细里的 PCA 客户码'),
            ('标准客户码', 'std_cust', False, None, '统一口径，可选'),
            ('厂区', 'site', False, None, 'KS / CD，可选'),
            ('说明', 'note', False, None, '可选'),
            ('生效年度', 'since_year', True, None, '从哪一年开始生效'),
        ],
        'unique': ['actual_pca', 'since_year'],
        'fk_map': {},
        'examples': [
            {'budget_cust': 'Lenovo', 'actual_pca': 'PCA-LNV', 'std_cust': 'LNV', 'site': 'KS', 'since_year': 2026, 'note': '联想'},
            {'budget_cust': 'Acer', 'actual_pca': 'PCA-ACR', 'std_cust': 'ACR', 'site': 'CD', 'since_year': 2026, 'note': '宏碁'},
        ],
    },

    # 3. 客户 BU 对应
    {
        'sheet_name': 'CustBU-客户BU',
        'model': 'CustBU',
        'columns': [
            ('客户别', 'customer', True, None, '客户名称或客户码'),
            ('标准客户码', 'std_customer', False, None, '可选'),
            ('BU', 'bu', True, CUSTBU_BU_CHOICES, 'PCRD3 / APRD2 / APDQA'),
            ('说明', 'note', False, None, '可选'),
            ('生效年度', 'since_year', True, None, '从哪一年开始生效'),
        ],
        'unique': ['customer', 'bu', 'since_year'],
        'fk_map': {},
        'examples': [
            {'customer': 'Lenovo', 'std_customer': 'LNV', 'bu': 'PCRD3', 'since_year': 2026, 'note': ''},
            {'customer': 'Acer', 'std_customer': 'ACR', 'bu': 'APRD2', 'since_year': 2026, 'note': ''},
        ],
    },

    # 4. 机种主档
    {
        'sheet_name': 'Machine-机种主档',
        'model': 'Machine',
        'columns': [
            ('ProjectCode', 'pcode', True, None, '机种代号，全局唯一'),
            ('机种名称', 'model', True, None, '机种型号名称'),
            ('客户别', 'cust', False, None, '可选'),
            ('负责人', 'owner', False, None, '可选'),
        ],
        'unique': ['pcode'],
        'fk_map': {},
        'examples': [
            {'pcode': 'PKR380', 'model': 'ThinkPad X1 Carbon', 'cust': 'Lenovo', 'owner': 'Alice'},
            {'pcode': 'PKA120', 'model': 'Swift 5', 'cust': 'Acer', 'owner': 'Bob'},
        ],
    },

    # 5. 机种 Phase
    {
        'sheet_name': 'MachinePhase-机种Phase',
        'model': 'MachinePhase',
        'columns': [
            ('ProjectCode', 'pcode', True, None, '对应 Machine 主档的 pcode'),
            ('Phase', 'phase', True, PHASE_CHOICES, 'EVT / DVT / PVT / MP'),
            ('月份', 'month', True, None, '1-12'),
            ('数量', 'qty', False, None, '默认 0'),
        ],
        'unique': ['machine', 'phase'],
        # pcode 是 Excel 列，但 model 字段是 machine(FK)；通过 fk_map 解析
        'fk_map': {'machine': ('Machine', 'pcode', 'pcode')},
        'examples': [
            {'pcode': 'PKR380', 'phase': 'EVT', 'month': 3, 'qty': 50},
            {'pcode': 'PKR380', 'phase': 'DVT', 'month': 6, 'qty': 200},
            {'pcode': 'PKA120', 'phase': 'MP', 'month': 1, 'qty': 5000},
        ],
    },

    # 6. 负责人映射
    {
        'sheet_name': 'OwnerMap-负责人映射',
        'model': 'OwnerMap',
        'columns': [
            ('英文名', 'username', True, None, 'Excel 里的英文名，全局唯一'),
            ('账号', 'account', True, None, '对应系统账号（DDIS 登录账号）'),
        ],
        'unique': ['username'],
        'fk_map': {},
        'examples': [
            {'username': 'Bruce Mei', 'account': 'C1010S3'},
            {'username': 'Alice Wong', 'account': 'C1010A1'},
        ],
    },
]


def get_model_class(model_name):
    """根据字符串模型名返回 Django Model 类"""
    from . import models
    return getattr(models, model_name)


def sheet_by_name(name):
    """按 sheet_name 精确或模糊匹配返回 schema"""
    for s in CONFIG_SHEETS:
        if s['sheet_name'] == name:
            return s
    # 模糊匹配：忽略大小写和前后的英文/中文分隔
    for s in CONFIG_SHEETS:
        clean = s['sheet_name'].replace(' ', '').lower()
        if clean == name.replace(' ', '').lower():
            return s
    return None


def col_headers(schema):
    """返回该 sheet 的中文表头列表（用于生成模板/导出）"""
    return [c[0] for c in schema['columns']]


def header_to_field(schema):
    """返回 {中文表头: model字段名} 映射（用于导入时按表头取列）"""
    return {c[0]: c[1] for c in schema['columns']}
