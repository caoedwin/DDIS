# -*- coding: utf-8 -*-
"""客户别名映射 / 客户 BU 对应的宽松解析导入

兼容客户实际提供的文件格式（sheet 名不限、可带标题行、前置空列、列名口径不同）：
  客户别名：序号 / 预算侧编码 / 实际侧编码 / 标准客户编码 / 说明
  客户 BU ：客戶 / BU
缺「生效年度」列时用当年。
"""
from django.utils import timezone

from .models import CustAlias, CustBU

HEADER_SCAN = 40

ALIAS_COLS = {
    'budget_cust': ('预算侧CUST', '预算侧编码', '预算侧客户', 'budget_cust'),
    'actual_pca': ('明细侧PCA', '实际侧编码', '实际侧PCA', '实际侧客户', 'actual_pca'),
    'std_cust': ('标准客户码', '标准客户编码', 'std_cust'),
    'site': ('厂区', 'site'),
    'note': ('说明', 'note'),
    'since_year': ('生效年度', '年度', 'since_year'),
}

BU_COLS = {
    'customer': ('客户别', '客戶', '客户', 'customer'),
    'std_customer': ('标准客户码', '标准客户编码', 'std_customer'),
    'bu': ('BU', 'bu', '客户BU'),
    'note': ('说明', 'note'),
    'since_year': ('生效年度', '年度', 'since_year'),
}


def _locate(rows, cols, required):
    """扫描表头行：该行必须同时命中 required 里的所有列"""
    for i, row in enumerate(rows[:HEADER_SCAN]):
        if not row:
            continue
        names = {str(c).strip(): idx for idx, c in enumerate(row) if c is not None}
        col_map = {}
        for field, aliases in cols.items():
            for a in aliases:
                if a in names:
                    col_map[field] = names[a]
                    break
        if all(f in col_map for f in required):
            return i, col_map
    return None, {}


def detect(rows):
    """识别工作表类型

    返回 (kind, 表头行下标, 列映射)，kind 为 'alias' / 'bu'；识别不到返回 (None, None, {})
    """
    idx, col_map = _locate(rows, ALIAS_COLS, ('budget_cust', 'actual_pca'))
    if idx is not None:
        return 'alias', idx, col_map
    idx, col_map = _locate(rows, BU_COLS, ('customer', 'bu'))
    if idx is not None:
        return 'bu', idx, col_map
    return None, None, {}


def parse(kind, rows, col_map, default_year=None, warn=None):
    """把数据行解析为 dict 列表"""
    default_year = default_year or timezone.now().year

    def get(row, field):
        idx = col_map.get(field)
        if idx is None or idx >= len(row):
            return ''
        v = row[idx]
        return '' if v is None else str(v).strip()

    def year_of(row):
        try:
            return int(float(get(row, 'since_year')))
        except (TypeError, ValueError):
            return default_year

    out = []
    for row in rows:
        if not row or all(c is None for c in row):
            continue

        if kind == 'alias':
            budget_cust, actual_pca = get(row, 'budget_cust'), get(row, 'actual_pca')
            if not budget_cust or not actual_pca:
                if warn:
                    warn('跳过一行：预算侧编码或实际侧编码为空')
                continue
            out.append({
                'budget_cust': budget_cust[:20], 'actual_pca': actual_pca[:20],
                'std_cust': get(row, 'std_cust')[:20], 'site': get(row, 'site')[:10],
                'note': get(row, 'note')[:200], 'since_year': year_of(row),
            })
        else:
            customer, bu = get(row, 'customer'), get(row, 'bu')
            if not customer or not bu:
                if warn:
                    warn('跳过一行：客户别或 BU 为空')
                continue
            out.append({
                'customer': customer[:20], 'std_customer': get(row, 'std_customer')[:20],
                'bu': bu[:20], 'note': get(row, 'note')[:200], 'since_year': year_of(row),
            })
    return out


def upsert(kind, parsed):
    """写入（按唯一键更新或新增），返回 (新增数, 更新数)"""
    created = updated = 0
    for r in parsed:
        if kind == 'alias':
            _, is_created = CustAlias.objects.update_or_create(
                actual_pca=r['actual_pca'], since_year=r['since_year'],
                defaults={'budget_cust': r['budget_cust'], 'std_cust': r['std_cust'],
                          'site': r['site'], 'note': r['note']})
        else:
            _, is_created = CustBU.objects.update_or_create(
                customer=r['customer'], bu=r['bu'], since_year=r['since_year'],
                defaults={'std_customer': r['std_customer'], 'note': r['note']})
        if is_created:
            created += 1
        else:
            updated += 1
    return created, updated
