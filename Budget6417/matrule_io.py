# -*- coding: utf-8 -*-
"""物料分类规则解析 / 导入

配置页 Excel 上传（config_io）与 manage 命令 budget6417_import_matrule 共用。
 - 自动定位表头行（不要求在第 1 行）
 - 兼容列名差异：匹配内容 / 匹配取值、Material_Group 与 Matrial_Type 顺序颠倒
 - 兼容中文匹配对象：物料描述 → Material Description、物料编码 → Material
 - 缺「生效年度」列时用当年
"""
import logging

from django.utils import timezone

from .models import MatRule
from .utils import mg_of

logger = logging.getLogger(__name__)

OBJ_MAP = {
    'location': 'Location', '位置': 'Location', '库位': 'Location', '庫位': 'Location',
    'material description': 'Material Description', '物料描述': 'Material Description',
    '物料說明': 'Material Description', '物料说明': 'Material Description',
    'material': 'Material', '物料编码': 'Material', '物料編碼': 'Material',
    '物料号': 'Material', '物料號': 'Material', '物料': 'Material',
    'item text': 'Item text', '项目文字': 'Item text', '項目文字': 'Item text',
}

HOW_MAP = {
    '包含': '包含', 'contains': '包含',
    '等于': '等于', '等於': '等于', 'equals': '等于',
    '前缀': '前缀', '前綴': '前缀', 'prefix': '前缀',
    '正则': '正则', '正則': '正则', 'regex': '正则',
}

HEADER_ALIASES = {
    'priority': ('优先级', '優先級', 'priority'),
    'obj': ('匹配对象', '匹配對象', '对象', '對象', 'obj'),
    'how': ('匹配方式', 'how'),
    'val': ('匹配内容', '匹配取值', '匹配值', '关键词', '關鍵詞', 'val'),
    'mt': ('Matrial_Type', 'Material_Type', 'MT', '类型', '類型'),
    'mg': ('Material_Group', 'MG', '物料组', '物料組'),
    'example': ('示例 / 说明', '示例/说明', '示例', '说明', '說明', 'example'),
    'since_year': ('生效年度', '年度', 'since_year'),
}

HEADER_SCAN = 30


def locate_header(rows):
    """扫描前 30 行找「优先级」表头行，返回 (行下标, {字段: 列下标})"""
    for i, row in enumerate(rows[:HEADER_SCAN]):
        if not row:
            continue
        names = {}
        for idx, c in enumerate(row):
            if c is None:
                continue
            names[str(c).strip()] = idx
        if not any(a in names for a in HEADER_ALIASES['priority']):
            continue
        col_map = {}
        for field, aliases in HEADER_ALIASES.items():
            for a in aliases:
                if a in names:
                    col_map[field] = names[a]
                    break
        return i, col_map
    return None, {}


def looks_like_matrule(rows):
    """是否像物料分类规则表：能定位表头，且含匹配对象 + 匹配内容列"""
    idx, col_map = locate_header(rows)
    return idx is not None and 'obj' in col_map and 'val' in col_map


def parse_rows(rows, col_map, default_year, warn=None):
    """把数据行解析成规则 dict 列表；warn(msg) 用于回报被跳过的行"""
    def get(row, field):
        idx = col_map.get(field)
        if idx is None or idx >= len(row):
            return None
        return row[idx]

    out = []
    for row in rows:
        if not row or all(c is None for c in row):
            continue
        try:
            priority = int(float(get(row, 'priority')))
        except (TypeError, ValueError):
            continue

        obj_raw = str(get(row, 'obj') or '').strip()
        how_raw = str(get(row, 'how') or '').strip()
        val = str(get(row, 'val') or '').strip()
        mt = str(get(row, 'mt') or '').strip()

        # 兜底规则（文件里写作：匹配对象=兜底、匹配内容=未命中）：
        # 不参与正常匹配，仅在没有任何规则命中时把 MT 归为兜底值。
        # 为了通过字段 choices 校验，存成 obj=Material Description / how=正则 / val=未命中。
        is_fallback = ('兜底' in obj_raw) or ('兜底' in val) or (val == '未命中')
        if is_fallback:
            if not mt:
                if warn:
                    warn('跳过 P%s：兜底规则缺少 Matrial_Type' % priority)
                continue
            obj, how, val = 'Material Description', '正则', '未命中'
        else:
            obj = OBJ_MAP.get(obj_raw.lower(), OBJ_MAP.get(obj_raw, ''))
            if not obj:
                if warn:
                    warn('跳过 P%s：无法识别匹配对象「%s」' % (priority, obj_raw))
                continue

            how = HOW_MAP.get(how_raw.lower(), HOW_MAP.get(how_raw, ''))
            if not how:
                if warn:
                    warn('跳过 P%s：无法识别匹配方式「%s」' % (priority, how_raw))
                continue

            if not val or not mt:
                if warn:
                    warn('跳过 P%s：匹配内容或 Matrial_Type 为空' % priority)
                continue

        mg = str(get(row, 'mg') or '').strip()
        try:
            since_year = int(float(get(row, 'since_year')))
        except (TypeError, ValueError):
            since_year = default_year

        out.append({
            'priority': priority, 'obj': obj, 'how': how, 'val': val[:200],
            'mt': mt[:40], 'mg': (mg or mg_of(mt))[:6],
            'example': str(get(row, 'example') or '').strip()[:200],
            'since_year': since_year,
        })
    return out


def upsert_matrules(parsed):
    """按优先级写入（有则更新、无则新增），返回 (新增数, 更新数)"""
    created = updated = 0
    for r in parsed:
        obj, is_created = MatRule.objects.update_or_create(
            priority=r['priority'],
            defaults={
                'obj': r['obj'], 'how': r['how'], 'val': r['val'],
                'mt': r['mt'], 'mg': r['mg'] or mg_of(r['mt']),
                'example': r['example'], 'since_year': r['since_year'],
            })
        if is_created:
            created += 1
        else:
            updated += 1
    return created, updated


def parse_workbook_sheet(ws=None, default_year=None, warn=None, rows=None):
    """从 worksheet（或已读取的行）解析规则，返回 (规则列表, 列映射)"""
    if rows is None:
        rows = list(ws.iter_rows(values_only=True))
    idx, col_map = locate_header(rows)
    if idx is None:
        return [], {}
    parsed = parse_rows(rows[idx + 1:], col_map, default_year or timezone.now().year, warn=warn)
    return parsed, col_map
