# -*- coding: utf-8 -*-
"""
Budget6417 业务工具函数
- 编码生成器：<N/W>-<年度>-<部门代码>-<3位流水>，按年度+部门独立自增，删除可回收
- Material_Group 自动带出：Matrial_Type 唯一决定 MG
- 负责人英文名 → 账号 匹配（忽略大小写/空格/下划线/点号，识别顺序差异）
"""
import re
import json
from decimal import Decimal

from django.utils import timezone


# ============== Matrial_Type → Material_Group 唯一映射（21 组，实测固定） ==============
MG_BY_MT = {
    # U 类：Unit
    'Unit': 'U',
    # P 类：主板/小板
    'MB': 'P', 'I/O Board': 'P', 'IO Board': 'P',
    # C 类：存储/电池/网络/手写笔
    'Memory': 'C', 'SSD': 'C', 'Adapter': 'C', 'Battery': 'C',
    'WLAN': 'C', 'Stylus': 'C',
    # F 类：面板/显示/光学/结构/耗材
    'LCD': 'F', 'TP': 'F', 'Antenna': 'F', 'Connector': 'F',
    'Headset': 'F', 'Packaging': 'F', 'Cable': 'F',
    'Keyboard': 'F', 'Speaker': 'F', 'Camera': 'F', 'Mouse': 'F',
    'Other': 'F',
}


def mg_of(mt):
    """Matrial_Type → Material_Group，未匹配返回空串"""
    if not mt:
        return ''
    return MG_BY_MT.get(mt.strip(), '')


# ============== 预算编码生成器 ==============
# 规则：<N/W>-<年度>-<部门>-<3位流水>
# 取号规则：
#   1. 按「年度 + 部门」独立取号，**预算内(N) 与 预算外(W) 各自独立流水池**
#   2. 优先回收池最小号，否则 MAX+1
#   3. 作废可回收，但前提是该编码从未被推估/比对/实际执行引用
#   4. 已被引用的编码永久保留，不重排、不改号
#   5. 只在保存成功那一刻占号

_SEQ_TAIL_RE = re.compile(r'-(\d+)$')
_ARCHIVE_RE = re.compile(r'^D\d+-(.+)$')   # D{id}-{原编号}


def used_seqs(scope, year, dept):
    """已占用的流水号集合。

    四类编号各自独立流水池，互不占用：
      N = 预算内（Budget 表）
      T = 预算外专案推估登记（BudgetOut 表）
      W = 實際月度執行自动生成的预算外编号（BudgetOut 表）
      E = 推估编号（BudgetOut 表）
    T / W / E 同表，靠编号前缀区分。
    """
    from .models import Budget, BudgetOut
    if scope == 'N':
        qs = Budget.objects.filter(year=year, dept=dept, deleted=False)
    else:
        qs = BudgetOut.objects.filter(year=year, dept=dept)      # 预算外为物理删除

    used = set()
    prefix = scope + '-'
    for no in qs.values_list('no', flat=True):
        no = str(no or '')
        if not no.startswith(prefix):
            continue
        m = _SEQ_TAIL_RE.search(no)
        if m:
            try:
                used.add(int(m.group(1)))
            except ValueError:
                continue
    return used


def freed_seqs(scope, year, dept):
    """可回收池：已作废、且**未被下游引用**的流水号。

    删除时编号被归档为 D{id}-{原编号}，这里还原原编号；
    若该原编号已出现在 ActualRow / EstimateRow 中，则永久保留，不回收。
    """
    from .models import Budget, ActualRow, EstimateRow

    if scope != 'N':
        return set()   # 预算外 / 推估编号为物理删除，无归档记录可回收

    archived = {}   # 流水号 -> 原编号
    for no in Budget.objects.filter(
            year=year, dept=dept, deleted=True, no__startswith='D').values_list('no', flat=True):
        no = str(no or '')
        m = _SEQ_TAIL_RE.search(no)
        a = _ARCHIVE_RE.match(no)
        if not m or not a:
            continue
        try:
            archived[int(m.group(1))] = a.group(1)
        except ValueError:
            continue

    if not archived:
        return set()

    orig_nos = set(v for v in archived.values() if v)
    referenced = set()
    if orig_nos:
        referenced.update(ActualRow.objects.filter(
            budget_no__in=orig_nos).values_list('budget_no', flat=True))
        referenced.update(EstimateRow.objects.filter(
            budget_no__in=orig_nos).values_list('budget_no', flat=True))

    return set(s for s, orig in archived.items() if orig not in referenced)


def alloc_seqs(scope, year, dept, count):
    """一次分配 count 个可用流水号（预算内 / 预算外各自独立池）：
       ① 优先回收池最小号
       ② 不够再从 MAX+1 往后递补
       绝不修改任何已有记录。"""
    if count <= 0:
        return []
    used = used_seqs(scope, year, dept)
    out = []

    for s in sorted(freed_seqs(scope, year, dept)):
        if len(out) >= count:
            break
        if s not in used:
            out.append(s)

    nxt = (max(used) if used else 0) + 1
    while len(out) < count:
        if nxt not in used:
            out.append(nxt)
        nxt += 1
    return out


def generate_budget_no(scope, year, dept):
    """生成单个预算编码（优先回收池最小号，否则 MAX+1）"""
    seq = alloc_seqs(scope, year, dept, 1)[0]
    return '{}-{}-{}-{:03d}'.format(scope, year, dept, seq)


def preview_next_no(scope, year, dept):
    """仅预览下一个编码，不占号；规则与实际分配完全一致"""
    seq = alloc_seqs(scope, year, dept, 1)[0]
    return '{}-{}-{}-{:03d}'.format(scope, year, dept, seq)


def recover_seq(year, dept):
    """已废弃：取号改为扫描实际编号，删除即自动释放空号，无需手工回收。"""
    return None


# ============== 负责人英文名 → 账号 匹配 ==============

def norm_owner_name(s):
    """忽略大小写/空格/下划线/点号"""
    return re.sub(r'[\s_\.\-]', '', str(s or '').lower())


def match_owner_account(username, user_info_list):
    """
    按英文名匹配账号：
      username: Excel 里的英文名，如 'Bruce_Mei' / 'Mei.Bruce' / 'Mei. Bruce'
      user_info_list: app01.UserInfo 的 username + account 列表
    匹配不到返回 None
    """
    target = norm_owner_name(username)
    if not target:
        return None

    # 精确匹配
    for u in user_info_list:
        if norm_owner_name(u.get('username', '')) == target:
            return u.get('account') or u.get('username')

    # 退化：字母排序后匹配（识别 Bruce_Mei ↔ Mei.Bruce 这类顺序差异）
    sorted_target = sorted(target)
    for u in user_info_list:
        if sorted(norm_owner_name(u.get('username', ''))) == sorted_target:
            return u.get('account') or u.get('username')

    return None


# ============== 预算负责人显示：「英文名（账号/工号）」 ==============

_USER_NAME_CACHE = {'at': None, 'map': {}}


def account_name_map():
    """账号（工号） → 英文名 映射，取自 app01.UserInfo.username；缓存 60 秒避免逐行查库"""
    now = timezone.now()
    at = _USER_NAME_CACHE['at']
    if at is not None and (now - at).total_seconds() < 60:
        return _USER_NAME_CACHE['map']
    m = {}
    try:
        from app01.models import UserInfo
        for u in UserInfo.objects.exclude(account='').values('account', 'username'):
            acc = (u['account'] or '').strip()
            if acc:
                m[acc] = (u['username'] or '').strip() or acc
    except Exception:
        m = {}
    _USER_NAME_CACHE['at'] = now
    _USER_NAME_CACHE['map'] = m
    return m


def format_owner_accounts(accs):
    """账号集合 → 「英文名（工号）」，多个用 、 连接；英文名缺失或与账号相同时只显示账号"""
    accs = sorted(set(str(a).strip() for a in (accs or []) if str(a).strip()))
    if not accs:
        return ''
    nm = account_name_map()
    parts = []
    for a in accs:
        n = nm.get(a) or ''
        parts.append('{}（{}）'.format(n, a) if n and n != a else a)
    return '、'.join(parts)


def owner_display(owners_raw, fallback=''):
    """预算行负责人显示：优先 owners（账号 JSON 数组）→「英文名（工号）」，为空时回退 owner 串"""
    accs = []
    try:
        arr = json.loads(owners_raw or '[]')
        if isinstance(arr, list):
            accs = arr
    except (TypeError, ValueError):
        pass
    if accs:
        return format_owner_accounts(accs)
    return fallback or ''


# ============== 比对口径：自动生成枚举值 ==============

def time_compare(budget_month, actual_month):
    """0=月份一致 / 负=提前N月 / 正=延后N月"""
    if not actual_month:
        return None
    delta = actual_month - budget_month
    return delta


def qty_compare(budget_qty, actual_qty, has_budget, is_extra):
    """
    A 数量一致 / B 有预算未执行 / C 预算外增加 / D 增减 / E 预算外增加
    """
    if is_extra:
        return 'C'  # 预算外增加
    if not has_budget:
        return 'E'  # 无预算行
    if actual_qty == 0:
        return 'B'  # 有预算未执行
    if actual_qty == budget_qty:
        return 'A'  # 数量一致
    return 'D'  # 增减


def summary_enum(budget_qty, actual_qty, price_diff_qty, price_diff_amount,
                 time_delta, is_extra, has_budget):
    """
    汇总说明优先级（按 QA.xlsx「比对口径」sheet 第 9 项）：
      A 全年未执行 → B 预算外增加 → C 单价差异 → D 推迟/提前 → E 数量差异 → F 完全一致
    """
    if has_budget and actual_qty == 0 and budget_qty > 0:
        return 'A', '全年未执行'
    if is_extra:
        return 'B', '预算外增加'
    if abs(float(price_diff_amount or 0)) > abs(float(price_diff_qty or 0)):
        return 'C', '单价差异（|价差| > |量差|）'
    if time_delta and time_delta != 0:
        label = '推遲' if time_delta > 0 else '提前'
        return 'D', '{} {} 月'.format(label, abs(time_delta))
    if actual_qty != budget_qty:
        return 'E', '数量差异'
    return 'F', '完全一致'
