# -*- coding: utf-8 -*-
"""
Budget6417 视图层 — 领退预算管理系统

包含：
  1. 页面函数视图（登录检查 + render 模板）
  2. DRF ViewSet（CRUD + 自定义 action）
  3. Excel 上传解析函数
  4. 比对口径 / 费用比较聚合函数
"""
import logging
import json
import os
import re
import hashlib
from decimal import Decimal
from datetime import datetime, date

from django.shortcuts import render, redirect
from django.http import HttpResponse, JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.db.models import Sum, Q, F, Max, Count
from django.utils import timezone

from rest_framework import viewsets, status
from rest_framework.response import Response
from rest_framework.decorators import action
from rest_framework.permissions import AllowAny, BasePermission

from openpyxl import load_workbook

from .models import (
    Budget, BudgetOut, ActualRow, EstimateVersion, EstimateRow,
    MatRule, CustAlias, CustBU, Machine, MachinePhase,
    PhaseChangeLog, CodeSeq, OwnerMap, ConfigLog, CategoryOption,
    CompareNote,
)
from .serializers import (
    BudgetSerializer, BudgetOutSerializer, ActualRowSerializer,
    EstimateVersionSerializer, EstimateRowSerializer,
    MatRuleSerializer, CustAliasSerializer, CustBUSerializer,
    MachineSerializer, MachinePhaseSerializer, PhaseChangeLogSerializer,
    CodeSeqSerializer, OwnerMapSerializer, ConfigLogSerializer,
    CategoryOptionSerializer,
)
from .utils import (
    mg_of, generate_budget_no, preview_next_no, recover_seq,
    alloc_seqs, used_seqs,
    match_owner_account, time_compare, qty_compare, summary_enum,
    owner_display, format_owner_accounts,
)

logger = logging.getLogger(__name__)


# ======================================================================
# 统一入口：/Budget6417 → dashboard（el-tabs 切所有功能）
# ======================================================================
def _has_role(request, names):
    """当前登录用户是否拥有指定角色之一

    优先用 session 里的 user_id 查，查不到（或未写入）时用 account 兜底，
    角色名按不区分大小写匹配，避免 'Admin' / 'admin' 之类的差异导致误判。
    """
    uid = request.session.get('user_id')
    account = (request.session.get('account') or '').strip()
    if not uid and not account:
        return False
    try:
        from app01.models import UserInfo
        users = UserInfo.objects.all()
        if uid and account:
            users = users.filter(Q(id=uid) | Q(account=account))
        elif uid:
            users = users.filter(id=uid)
        else:
            users = users.filter(account=account)

        cond = Q()
        for n in names:
            cond |= Q(role__name__iexact=n)
        return users.filter(cond).exists()
    except Exception:
        logger.exception('_has_role fail')
        return False


def _is_admin(request):
    """仅 admin 角色（清空数据等高危操作）"""
    return _has_role(request, ('admin',))


def _can_manage_budget(request):
    """可维护年度预算 / 月度明细的角色：admin 或 DQA_C38_Budget6417_admin"""
    return _has_role(request, ('admin', 'DQA_C38_Budget6417_admin'))


def _parse_owner_accounts(raw):
    """解析预算行 owners（JSON 账号数组）→ set(账号)"""
    try:
        arr = json.loads(raw or '[]')
        if isinstance(arr, list):
            return set(str(x).strip() for x in arr if str(x).strip())
    except (TypeError, ValueError):
        pass
    return set()


def _budget_map(year=None):
    """有效编号 → 预算行（预算内 N + 预算外 T/W/E 全含）

    T / W / E 存在 BudgetOut 表，只查 Budget 会把它们误判为「已作废」。
    BudgetOut 与 Budget 的 owner / owners / mg / mt / cust / cg / pcode / pname / price 字段同名，可混用。
    """
    bq = Budget.objects.filter(deleted=False)
    oq = BudgetOut.objects.all()
    if year:
        bq, oq = bq.filter(year=year), oq.filter(year=year)
    m = {b.no: b for b in bq}
    m.update({o.no: o for o in oq})
    return m


def _valid_budget_nos(year=None):
    """有效编号集合（前端「已匹配 / 未匹配」判定用）"""
    return set(_budget_map(year).keys())


class ConfigAdminPermission(BasePermission):
    """配置相关接口：仅 admin / DQA_C38_Budget6417_admin 角色可访问"""

    def has_permission(self, request, view):
        if not request.session.get('is_login', None):
            return False
        return _can_manage_budget(request)


class ConfigAdminWritePermission(ConfigAdminPermission):
    """读取放开（预算 / 比对页的下拉数据源），写入仍限管理员角色"""

    def has_permission(self, request, view):
        if request.method in ('GET', 'HEAD', 'OPTIONS'):
            return bool(request.session.get('is_login', None))
        return super().has_permission(request, view)


class BudgetReadAllWriteAdmin(BasePermission):
    """预算内（N）：所有登录用户可读；新增 / 修改 / 删除 / Excel 上传仅管理员角色"""

    def has_permission(self, request, view):
        if not request.session.get('is_login', None):
            return False
        if request.method in ('GET', 'HEAD', 'OPTIONS'):
            return True
        return _can_manage_budget(request)


class BudgetOutPermission(BasePermission):
    """预算外（T/W/E）：读对所有登录用户开放

    - 新增单条（POST create）：所有登录用户，但只生成 T 编号（专案推估登记）
    - 修改 / 删除：登录用户放行，对象级判定在 ViewSet 的 `_can_touch` 里
      （管理员可改任意记录，普通用户只能改/删自己新增的）
    - Excel 上传：仅 admin 或 DQA_C38_Budget6417_admin
    """

    def has_permission(self, request, view):
        if not request.session.get('is_login', None):
            return False
        if request.method in ('GET', 'HEAD', 'OPTIONS'):
            return True
        if getattr(view, 'action', '') == 'upload':
            return _can_manage_budget(request)
        return True


def index(request):
    if not request.session.get('is_login', None):
        return redirect('/login/')
    return render(request, 'Budget6417/dashboard.html', {
        'is_admin': _is_admin(request),
        'can_manage': _can_manage_budget(request),
        'account': (request.session.get('account') or ''),
    })


# ======================================================================
# 配置数据上传导入 API：前端 el-upload 调用
# POST /Budget6417/api/config/import/   （multipart/form-data, field=file）
# ======================================================================
@csrf_exempt
def filter_options(request):
    """筛选下拉选项：取自当年已有数据的去重值（只用于筛选，不新增数据）

    GET /Budget6417/api/filter-options/?year=2026
    """
    if not request.session.get('is_login', None):
        return JsonResponse({'error': '未登录'}, status=401)
    try:
        year = int(request.GET.get('year') or timezone.now().year)
    except (TypeError, ValueError):
        year = timezone.now().year

    def _uniq(values, limit=1000):
        s = set(str(v).strip() for v in values if v and str(v).strip())
        return sorted(s)[:limit]

    budget_rows = list(Budget.objects.filter(year=year, deleted=False)
                       .values('no', 'pcode', 'dept', 'cust', 'cg', 'cat'))
    budget_rows += list(BudgetOut.objects.filter(year=year)
                        .values('no', 'pcode', 'dept', 'cust', 'cg', 'cat'))
    acts = list(ActualRow.objects.filter(year=year)
                .values('order', 'cost_ctr', 'pca'))

    est_pcode = [r['pcode'] for r in budget_rows]
    est_dept = [r['dept'] for r in budget_rows]
    est_cust = [r['cust'] for r in budget_rows]
    est_cg = [r['cg'] for r in budget_rows]
    act_pcode = [a['order'] for a in acts]
    act_cust = [a['pca'] for a in acts]

    return JsonResponse({
        'year': year,
        # 月度推估：编号字段来自预算内 + 预算外
        'estimate': {
            'pcode': _uniq(est_pcode), 'dept': _uniq(est_dept),
            'cust': _uniq(est_cust), 'category': _uniq(est_cg),
        },
        # 實際月度執行：明细侧字段
        'exec': {
            'pcode': _uniq(act_pcode),
            'dept': _uniq(a['cost_ctr'] for a in acts),
            'cust': _uniq(act_cust),
        },
        # 执行比对表：编号取预算侧；项目 / 客户并入未挂接明细，避免漏选
        'compare': {
            'budget_no': _uniq(r['no'] for r in budget_rows),
            'pcode': _uniq(est_pcode + act_pcode),
            'cust': _uniq(est_cust + act_cust),
            'type': _uniq(r['cat'] for r in budget_rows) or ['領用', '退還'],
        },
    }, json_dumps_params={'ensure_ascii': False})


def year_options(request):
    """年度下拉选项：只返回库里真实存在数据的年份（年度预算 / 预算外 / 月度明细 / 推估）

    GET /Budget6417/api/year-options/
    —— 前端年份下拉改为可输入（allow-create），此接口只负责给出「有数据」的推荐项。
    """
    if not request.session.get('is_login', None):
        return JsonResponse({'error': '未登录'}, status=401)

    years = set()
    for qs in (
        Budget.objects.filter(deleted=False).values_list('year', flat=True).distinct(),
        BudgetOut.objects.values_list('year', flat=True).distinct(),
        ActualRow.objects.values_list('year', flat=True).distinct(),
        EstimateVersion.objects.values_list('year', flat=True).distinct(),
    ):
        for y in qs:
            if y:
                years.add(int(y))
    years.add(timezone.now().year)

    # 详细分布，便于前端提示「哪些年有数据」
    detail = {}
    for t, label in ((Budget, 'budget'), (BudgetOut, 'budget_out'),
                     (ActualRow, 'actual'), (EstimateVersion, 'estimate')):
        qs = t.objects.filter(deleted=False) if t is Budget else t.objects.all()
        qs = qs.values_list('year', flat=True).distinct()
        detail[label] = sorted(set(int(y) for y in qs if y))

    return JsonResponse({
        'years': sorted(years, reverse=True),
        'current': timezone.now().year,
        'detail': detail,
    }, json_dumps_params={'ensure_ascii': False})


def config_import(request):
    if not request.session.get('is_login', None):
        return JsonResponse({'ok': False, 'error': '未登录'}, status=401)
    if not _can_manage_budget(request):
        return JsonResponse({'ok': False, 'error': '仅管理员可导入配置'}, status=403)

    if request.method != 'POST':
        return JsonResponse({'ok': False, 'error': '仅支持 POST 上传'}, status=405)

    upload = request.FILES.get('file')
    if not upload:
        return JsonResponse({'ok': False, 'error': '未收到文件（表单字段名须为 file）'}, status=400)

    try:
        from .config_io import import_config
        report = import_config(upload)
        # 规则变更留痕：只影响后续上传的明细，已落库的 MT/MG 不会被回改
        for s in (report.get('sheets') or []):
            name = str(s.get('sheet') or '')
            if '物料' in name and (s.get('imported') or s.get('updated')):
                _log_config_change(
                    request, 'MatRule', 'Excel 批量导入：' + name,
                    {'imported': {'old': None, 'new': s.get('imported')},
                     'updated': {'old': None, 'new': s.get('updated')}},
                    timezone.now().year)
        return JsonResponse({'ok': report['ok'], 'report': report}, json_dumps_params={'ensure_ascii': False})
    except Exception as e:
        logger.exception('配置导入失败')
        return JsonResponse({'ok': False, 'error': str(e)}, status=500)


# ======================================================================
# 下载配置导入模板（动态生成，含表头说明 + 示例数据）
# GET /Budget6417/api/config/template/
# ======================================================================
CONFIG_TEMPLATE_FILES = {
    'cust-alias': 'Budget6417客户别名.xlsx',
    'cust-bu': 'Budget6417客户部信息.xlsx',
    'mat-rule': 'Budget6417物料分类规则.xlsx',
}


def config_template_download(request, kind):
    """配置模板下载：直接下发 static/src/modelfiles 下维护的三份 Excel

    GET /Budget6417/api/config/template/<cust-alias|cust-bu|mat-rule>/
    """
    if not request.session.get('is_login', None):
        return redirect('/login/')
    if not _can_manage_budget(request):
        return redirect('/Budget6417/')
    name = CONFIG_TEMPLATE_FILES.get(kind)
    if not name:
        return JsonResponse({'error': '未知的模板类型：%s' % kind}, status=404)
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    path = os.path.join(root, 'static', 'src', 'modelfiles', name)
    if not os.path.exists(path):
        return JsonResponse({'error': '模板文件不存在：%s' % name}, status=404)
    from django.http import FileResponse
    return FileResponse(open(path, 'rb'), as_attachment=True, filename=name)


# ======================================================================
# 下载「預算明細」上传模板（直接返回 static/src/modelfiles/預算明細.xlsx）
# GET /Budget6417/api/budget/upload/template/
# ======================================================================
def budget_template_download(request):
    if not request.session.get('is_login', None):
        return redirect('/login/')

    from django.conf import settings
    from django.http import FileResponse

    template_path = os.path.join(
        settings.BASE_DIR, 'static', 'src', 'modelfiles', '預算明細.xlsx'
    )
    if not os.path.exists(template_path):
        return JsonResponse(
            {'error': '模板文件不存在：static/src/modelfiles/預算明細.xlsx'},
            status=404
        )

    return FileResponse(
        open(template_path, 'rb'),
        as_attachment=True,
        filename='預算明細.xlsx',
        content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )


# ======================================================================
# 下载「Actual 月度明细」上传模板（static/src/modelfiles/6417明細-實際.xlsx）
# GET /Budget6417/api/actual/upload/template/
# ======================================================================
def actual_template_download(request):
    if not request.session.get('is_login', None):
        return redirect('/login/')

    from django.conf import settings
    from django.http import FileResponse

    filename = '6417明細-實際.xlsx'
    template_path = os.path.join(settings.BASE_DIR, 'static', 'src', 'modelfiles', filename)
    if not os.path.exists(template_path):
        return JsonResponse({'error': '模板文件不存在：static/src/modelfiles/' + filename}, status=404)

    return FileResponse(
        open(template_path, 'rb'),
        as_attachment=True,
        filename=filename,
        content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )


# ======================================================================
# 配置数据就绪检查（对应原型「数据就绪检查」表）
# GET /Budget6417/api/config/readiness/?year=2026
# ======================================================================
def code_rule_overview(request):
    """预算编码规则（只读展示）

    GET /Budget6417/api/code-rule/?year=2026

    规则定义来自 utils 里的生成逻辑（固定），此处只返回说明文字；
    流水使用情况实时从 Budget / BudgetOut 统计，不读 CodeSeq 表
    （CodeSeq 只在 Excel 上传时更新，手工新增的编号不会写入，会滞后）。
    """
    if not request.session.get('is_login', None):
        return JsonResponse({'error': '未登录'}, status=401)
    if not _can_manage_budget(request):
        return JsonResponse({'error': '仅管理员可查看配置'}, status=403)

    rules = [
        {'prefix': 'N', 'name': '预算内', 'format': 'N-{年度}-{部门代码}-{3位流水}',
         'example': 'N-2026-KMU0BQAAA0-001', 'source': '年度预算页新增 / Excel 上传',
         'pool': 'Budget 表，独立流水池', 'recycle': '作废时编号改为 D{id}-原编号，释放流水'},
        {'prefix': 'T', 'name': '预算外专案推估登记', 'format': 'T-{年度}-{部门代码}-{3位流水}',
         'example': 'T-2026-KMU0BQAAA0-001', 'source': '① 年度预算页「+ 新增预算外专案」/ Excel 上传',
         'pool': 'BudgetOut 表，与 W / E 互不占用', 'recycle': '物理删除即释放'},
        {'prefix': 'W', 'name': '预算外（執行頁生成）', 'format': 'W-{年度}-{部门代码}-{3位流水}',
         'example': 'W-2026-KMU0BQAAA0-001', 'source': '④ 實際月度執行「选择预算外」自动生成',
         'pool': 'BudgetOut 表，与 T / E 互不占用', 'recycle': '物理删除即释放'},
        {'prefix': 'E', 'name': '推估编号（无预算专案）', 'format': 'E-{年度}-{部门代码}-{3位流水}',
         'example': 'E-2026-KMU0BQAAA0-001', 'source': '③ 月度推估「+ 新增推估编号」',
         'pool': 'BudgetOut 表，与 T / W 互不占用', 'recycle': '物理删除即释放'},
    ]

    seq_re = re.compile(r'-(\d+)$')
    buckets = {}
    for b in Budget.objects.filter(deleted=False).values('year', 'dept', 'no'):
        m = seq_re.search(str(b['no'] or ''))
        if m:
            buckets.setdefault(('N', b['year'], b['dept'] or ''), []).append(int(m.group(1)))
    for o in BudgetOut.objects.values('year', 'dept', 'no'):
        no = str(o['no'] or '')
        prefix = no[:1]
        if prefix not in ('T', 'W', 'E'):
            continue
        m = seq_re.search(no)
        if m:
            buckets.setdefault((prefix, o['year'], o['dept'] or ''), []).append(int(m.group(1)))

    rows = []
    for (prefix, y, dept), seqs in buckets.items():
        try:
            nxt = preview_next_no(prefix, y, dept) if dept else ''
        except Exception:
            nxt = ''
        rows.append({
            'prefix': prefix, 'year': y, 'dept': dept,
            'count': len(seqs), 'max_seq': max(seqs),
            'free_hint': sorted(set(range(1, max(seqs) + 1)) - set(seqs))[:5],
            'next_no': nxt,
        })
    rows.sort(key=lambda r: (r['prefix'], -int(r['year']), r['dept']))

    return JsonResponse({'rules': rules, 'rows': rows, 'count': len(rows)},
                        json_dumps_params={'ensure_ascii': False})


def config_readiness(request):
    if not request.session.get('is_login', None):
        return JsonResponse({'error': '未登录'}, status=401)
    if not _can_manage_budget(request):
        return JsonResponse({'error': '仅管理员可查看配置就绪检查'}, status=403)

    from .models import MatRule, CustAlias, CustBU, Machine, MachinePhase

    year = request.GET.get('year') or timezone.now().year
    try:
        year = int(year)
    except (TypeError, ValueError):
        year = timezone.now().year

    items = []

    # ① 部门主档（看 PersonalInfo.Departments 的当年主档，而不是看年度预算里已用到的部门）
    from PersonalInfo.models import Departments
    master_cnt = Departments.objects.filter(Year=str(year)).count()
    used_depts = set(Budget.objects.filter(year=year, deleted=False)
                     .values_list('dept', flat=True).distinct())
    if master_cnt:
        dept_status = 'ok'
        dept_fix = 'PersonalInfo.Departments 已有 %d 条 %d 年度部门记录' % (master_cnt, year)
    elif used_depts:
        dept_status = 'warn'
        dept_fix = ('PersonalInfo.Departments 缺 %d 年度主档（预算中已用到 %d 个部门，'
                    '下拉将回退到最近年度主档）' % (year, len(used_depts)))
    else:
        dept_status = 'block'
        dept_fix = '需先在 PersonalInfo 维护 %d 年度部门信息（当前 0 条）' % year
    items.append({
        'key': 'dept', 'name': '%d 年度部门主档' % year, 'src': 'DDIS Departments（PersonalInfo）',
        'year': year, 'status': dept_status,
        'impact': '预算编码第 3 段取不到值，<strong>无法生成编码</strong>；按部门归集的预算 / 比对 / 费用比较全部为空',
        'scope': '编码生成 + 全部统计',
        'fix': dept_fix,
    })

    # ② 物料分类规则
    mat_cnt = MatRule.objects.count()
    items.append({
        'key': 'mat', 'name': '物料分类规则', 'src': '本系统配置',
        'year': year, 'status': 'ok' if mat_cnt >= 22 else ('warn' if mat_cnt else 'block'),
        'impact': '决定 Matrial_Type / Material_Group',
        'scope': '输出①③④',
        'fix': '—' if mat_cnt >= 22 else '需录入 22 条规则，当前 %d 条' % mat_cnt,
    })

    # ③ 客户别名映射
    alias_cnt = CustAlias.objects.count()
    items.append({
        'key': 'alias', 'name': '客户别名映射', 'src': '本系统配置',
        'year': year, 'status': 'ok' if alias_cnt else 'warn',
        'impact': '明细侧客户名与预算侧 CUST 不一致时归不到客户',
        'scope': '按客户归集',
        'fix': '—' if alias_cnt else '尚未维护任何别名映射',
    })

    # ④ 客户 BU 对应
    bu_cnt = CustBU.objects.count()
    items.append({
        'key': 'bu', 'name': '客户 BU 对应', 'src': '本系统配置',
        'year': year, 'status': 'ok' if bu_cnt else 'warn',
        'impact': '无对应客户的 BU 段永远为 0',
        'scope': 'BU 汇总',
        'fix': '—' if bu_cnt else '尚未维护客户 BU 对应',
    })

    # ⑤ 机种与 Phase 时间
    m_cnt = Machine.objects.count()
    mp_cnt = MachinePhase.objects.count()
    items.append({
        'key': 'machine', 'name': '机种与 Phase 时间', 'src': '机种 API（第二期）',
        'year': year, 'status': 'ok' if (m_cnt and mp_cnt) else 'warn',
        'impact': '第一期手填，不阻断',
        'scope': '预算发生月份',
        'fix': '—' if (m_cnt and mp_cnt) else '机种 %d 条 / Phase %d 条' % (m_cnt, mp_cnt),
    })

    bad = len([i for i in items if i['status'] != 'ok'])
    return JsonResponse(
        {'year': year, 'items': items, 'total': len(items), 'bad': bad},
        json_dumps_params={'ensure_ascii': False})


# ======================================================================
# 预算部门代码下拉数据源：PersonalInfo.Departments 按年度取当年主档
# GET /Budget6417/api/config/departments/?year=2026
# ======================================================================
def config_departments(request):
    if not request.session.get('is_login', None):
        return JsonResponse({'error': '未登录'}, status=401)

    from PersonalInfo.models import Departments

    year = str(request.GET.get('year') or timezone.now().year)
    years = list(Departments.objects.values_list('Year', flat=True)
                 .distinct().order_by('-Year'))

    def _rows(y):
        out = []
        for d in Departments.objects.filter(Year=y).order_by('Department_Code').values(
                'Department_Code', 'CHU', 'BU', 'KE', 'Customer', 'Plants', 'Manager'):
            out.append({
                'code': d['Department_Code'],
                'chu': d['CHU'] or '',
                'bu': d['BU'] or '',
                'ke': d['KE'] or '',
                'customer': d['Customer'] or '',
                'plant': d['Plants'] or '',
                'manager': d['Manager'] or '',
            })
        return out

    results = _rows(year)
    source_year = year
    fallback = False

    # 当年主档未维护时，回退到最近的「记录数足够」的年度，避免完全无法录入。
    # 不用「最近年度」是因为历史年度可能存在只录了几条的残缺主档。
    if not results:
        from django.db.models import Count
        for row in Departments.objects.values('Year').annotate(c=Count('id')).order_by('-Year'):
            if row['Year'] == year or row['c'] < 10:
                continue
            alt = _rows(row['Year'])
            if alt:
                results, source_year, fallback = alt, row['Year'], True
                break

    return JsonResponse(
        {
            'year': year, 'source_year': source_year, 'fallback': fallback,
            'available_years': years, 'count': len(results), 'results': results,
        },
        json_dumps_params={'ensure_ascii': False})


# ======================================================================
# 表单下拉数据源（部门 = PersonalInfo 主档；客户 = 预算/配置已用 CUST）
# GET /Budget6417/api/config/options/?year=2026
# ======================================================================
def config_options(request):
    if not request.session.get('is_login', None):
        return JsonResponse({'error': '未登录'}, status=401)

    from .models import CustBU

    payload = json.loads(config_departments(request).content.decode('utf-8'))

    # 客户清单：预算 / 预算外 / 客户BU 配置里已出现过的 CUST 去重
    custs = set()
    for qs, field in ((Budget.objects.filter(deleted=False), 'cust'),
                      (BudgetOut.objects.all(), 'cust'),
                      (CustBU.objects.all(), 'customer')):
        for c in qs.values_list(field, flat=True).distinct():
            if c:
                custs.add(str(c).strip())

    payload['custs'] = sorted(custs)

    # Category 类别（可在配置页维护）
    from .models import CategoryOption
    payload['categories'] = list(
        CategoryOption.objects.filter(active=True).order_by('sort', 'code')
        .values('code', 'name', 'sort'))

    payload['projects'] = []          # ProjectName 待 HC 系统 API 接入
    payload['projects_note'] = 'ProjectName 待 HC 系统 API 接入，当前为手工输入'

    # 负责人穿梭框数据源：app01.UserInfo（英文名 username + 工号 account）
    from app01.models import UserInfo
    users = []
    for u in UserInfo.objects.exclude(account='').order_by('username').values(
            'username', 'account', 'CNname'):
        users.append({
            'username': u['username'] or u['account'],
            'account': u['account'],
            'cnname': u['CNname'] or '',
        })
    payload['users'] = users
    payload['user_count'] = len(users)

    return JsonResponse(payload, json_dumps_params={'ensure_ascii': False})


# ======================================================================
# 公共辅助
# ======================================================================

def _login_check(request):
    """返回 (是否通过, redirect响应)"""
    if not request.session.get('is_login', None):
        return False, redirect('/login/')
    return True, None


def _year_context(request):
    """生成页面通用 context：当前 year + 可用年份列表"""
    now_year = request.GET.get('year', None)
    try:
        now_year = int(now_year) if now_year else timezone.now().year
    except (TypeError, ValueError):
        now_year = timezone.now().year
    years = list(range(now_year - 3, now_year + 4))
    return now_year, years


def _session_operator(request):
    """当前操作人：优先姓名，其次账号"""
    if request is None:
        return 'system'
    return (request.session.get('user_name')
            or request.session.get('account') or 'unknown')


def _log_config_change(request, config_type, target, changed, since_year=None):
    """写配置变更历史（失败不影响主流程）

    changed: dict，形如 {字段: {'old': .., 'new': ..}}
    用于追溯「谁在什么时候把哪条规则改成了什么」，
    规则变更本身只影响后续上传的数据，已落库的 MT/MG 不会被回改。
    """
    try:
        ConfigLog.objects.create(
            config_type=config_type,
            target=str(target)[:200],
            changed=json.dumps(changed, ensure_ascii=False, default=str)[:4000],
            operator=_session_operator(request)[:50],
            since_year=int(since_year or timezone.now().year),
        )
    except Exception:
        logger.exception('ConfigLog 写入失败')


def _diff_fields(obj, before):
    """对比字段前后值，返回 {字段: {old, new}}（跳过自增/自动时间戳）"""
    diff = {}
    for f in obj._meta.fields:
        if f.auto_created or f.name == 'id':
            continue
        if getattr(f, 'auto_now', False) or getattr(f, 'auto_now_add', False):
            continue
        old = before.get(f.name)
        new = getattr(obj, f.name)
        if old != new:
            diff[f.name] = {'old': old, 'new': new}
    return diff


def _get_matrule_list():
    """按优先级取全部物料规则"""
    return list(MatRule.objects.order_by('priority').values(
        'priority', 'obj', 'how', 'val', 'mt', 'mg', 'since_year'
    ))


def _match_mt_from_rule(row_dict, matrule_list):
    """
    按规则优先级匹配 MT：
      row_dict: 一行 ActualRow 原始字段 dict
      matrule_list: MatRule 列表
    匹配方式：包含 / 等于 / 正则 / 前缀
    兜底规则：匹配取值标记为「未命中」的规则不参与正常匹配，
             只在没有任何规则命中时把 MT 归为它的取值（如 Other / MG=F）
    """
    fallback_mt = ''
    for rule in matrule_list:
        obj = rule['obj']
        how = rule['how']
        val = rule['val'] or ''
        mt = rule['mt']

        if val.strip() in ('未命中', '兜底'):
            fallback_mt = mt
            continue

        # 取匹配对象的值
        src = str(row_dict.get(obj, '') or '')

        # 关键词可用「或」/「|」分隔多个候选（如「ADAP 或 ADP」「W/L 或 WLAN」），命中任一即可；
        # 注意不能按 '/' 拆分，否则「OLED/B」会被拆成「B」误命中大量描述
        tokens = [t.strip() for t in re.split(r'或|\|', val) if t.strip()]

        try:
            if how == '包含':
                src_u = src.upper()
                if any(t.upper() in src_u for t in tokens):
                    return mt
            elif how == '等于':
                src_u = src.strip().upper()
                if any(src_u == t.upper() for t in tokens):
                    return mt
            elif how == '正则':
                if re.search(val, src, re.I):
                    return mt
            elif how == '前缀':
                src_u = src.upper()
                if any(src_u.startswith(t.upper()) for t in tokens):
                    return mt
        except Exception as e:
            logger.warning('MatRule 匹配异常 priority=%s: %s', rule['priority'], e)
            continue
    return fallback_mt


# ======================================================================
# 一、页面函数视图
# ======================================================================

def budget_page(request):
    """页面入口：年度预算（预算内）"""
    ok, resp = _login_check(request)
    if not ok:
        return resp
    year, years = _year_context(request)
    context = {
        'current_year': year,
        'years': years,
        'page_title': '年度预算（預算內）',
    }
    return render(request, 'Budget6417/budget.html', context)


def budget_upload(request):
    """Excel 上传（首年建账）"""
    ok, resp = _login_check(request)
    if not ok:
        return resp
    year, years = _year_context(request)
    context = {
        'current_year': year,
        'years': years,
        'page_title': '預算明細 Excel 上傳',
    }
    return render(request, 'Budget6417/budget_upload.html', context)


def actual_page(request):
    """页面入口：实际月度执行"""
    ok, resp = _login_check(request)
    if not ok:
        return resp
    year, years = _year_context(request)
    context = {
        'current_year': year,
        'years': years,
        'page_title': '實際月度執行',
    }
    return render(request, 'Budget6417/actual.html', context)


def actual_upload(request):
    """月度明细 Excel 上传（每月）"""
    ok, resp = _login_check(request)
    if not ok:
        return resp
    year, years = _year_context(request)
    context = {
        'current_year': year,
        'years': years,
        'page_title': '月度明細 Excel 上傳',
    }
    return render(request, 'Budget6417/actual_upload.html', context)


@csrf_exempt
def assign_budget_no(request):
    """负责人挂接预算编号"""
    ok, resp = _login_check(request)
    if not ok:
        return resp

    if request.method == 'POST':
        try:
            data = json.loads(request.body.decode('utf-8'))
            ids = data.get('ids', [])
            budget_no = data.get('budget_no', '').strip()
            username = data.get('username', '')

            if not ids or not budget_no:
                return Response({'error': '參數不全'}, status=status.HTTP_400_BAD_REQUEST)

            now = timezone.now()
            ActualRow.objects.filter(id__in=ids).update(
                budget_no=budget_no,
                owner_assign=username,
                assign_at=now,
            )
            return Response({'ok': True, 'updated': len(ids)})
        except Exception as e:
            logger.exception('assign_budget_no fail')
            return Response({'error': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    year, years = _year_context(request)
    context = {
        'current_year': year,
        'years': years,
        'page_title': '預算編號掛接',
    }
    return render(request, 'Budget6417/actual_assign.html', context)


def estimate_page(request):
    """输出②：月度推估"""
    ok, resp = _login_check(request)
    if not ok:
        return resp
    year, years = _year_context(request)
    context = {
        'current_year': year,
        'years': years,
        'page_title': '月度推估',
    }
    return render(request, 'Budget6417/estimate.html', context)


def compare_page(request):
    """输出③：执行比对表"""
    ok, resp = _login_check(request)
    if not ok:
        return resp
    year, years = _year_context(request)
    context = {
        'current_year': year,
        'years': years,
        'page_title': '執行比對表',
    }
    return render(request, 'Budget6417/compare.html', context)


def cost_page(request):
    """输出④：费用比较"""
    ok, resp = _login_check(request)
    if not ok:
        return resp
    year, years = _year_context(request)
    context = {
        'current_year': year,
        'years': years,
        'page_title': '費用比較',
    }
    return render(request, 'Budget6417/cost.html', context)


def config_page(request):
    """配置页（仅 admin / DQA_C38_Budget6417_admin 可打开）"""
    ok, resp = _login_check(request)
    if not ok:
        return resp
    if not _can_manage_budget(request):
        return redirect('/Budget6417/')
    year, years = _year_context(request)
    context = {
        'current_year': year,
        'years': years,
        'page_title': '配置中心',
    }
    return render(request, 'Budget6417/config.html', context)


# ======================================================================
# 二、DRF ViewSet
# ======================================================================

class BudgetViewSet(viewsets.ModelViewSet):
    """年度预算 CRUD（预算内）— 所有登录用户只读，写入仅管理员"""
    queryset = Budget.objects.filter(deleted=False).order_by('no')
    serializer_class = BudgetSerializer
    permission_classes = [BudgetReadAllWriteAdmin]

    def get_queryset(self):
        """支持按 年度 / 類別 / 部门 / 客户 / Category / 关键词 过滤（下拉选预算编号、列表搜索共用）"""
        qs = Budget.objects.filter(deleted=False).order_by('no')
        p = self.request.query_params

        year = (p.get('year') or '').strip()
        if year.isdigit():
            qs = qs.filter(year=int(year))
        cat = (p.get('type') or p.get('cat') or '').strip()
        if cat:
            qs = qs.filter(cat=cat)
        dept = (p.get('dept') or '').strip()
        if dept:
            qs = qs.filter(dept__icontains=dept)
        cust = (p.get('cust') or '').strip()
        if cust:
            qs = qs.filter(cust__icontains=cust)
        category = (p.get('category') or p.get('cg') or '').strip()
        if category:
            qs = qs.filter(cg__icontains=category)
        kw = (p.get('keyword') or '').strip()
        if kw:
            qs = qs.filter(Q(no__icontains=kw) | Q(pcode__icontains=kw) |
                           Q(pname__icontains=kw) | Q(model__icontains=kw))
        machine = (p.get('machine') or '').strip()
        if machine:
            qs = qs.filter(model__icontains=machine)
        return qs

    def create(self, request, *args, **kwargs):
        """自动生成编码 + 自动带 mg"""
        try:
            serializer = self.get_serializer(data=request.data)
            serializer.is_valid(raise_exception=True)
            obj = serializer.save(scope='N')
            # 自动生成编码（基于 year + dept）
            year = request.data.get('year') or obj.year
            dept = request.data.get('dept') or obj.dept
            obj.no = generate_budget_no('N', year, dept)
            # 自动带 mg
            obj.mg = mg_of(obj.mt) or obj.mg
            obj.scope = 'N'
            obj.save()
            headers = self.get_success_headers(serializer.data)
            return Response(BudgetSerializer(obj).data,
                            status=status.HTTP_201_CREATED, headers=headers)
        except Exception as e:
            logger.exception('BudgetViewSet.create fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    def update(self, request, *args, **kwargs):
        """允许修改所有字段，但编码不变；更新时重新带 mg"""
        try:
            partial = kwargs.pop('partial', False)
            instance = self.get_object()
            serializer = self.get_serializer(instance, data=request.data, partial=partial)
            serializer.is_valid(raise_exception=True)
            obj = serializer.save()
            # 确保 no 不变
            obj.no = instance.no
            # 自动带 mg
            obj.mg = mg_of(obj.mt) or obj.mg
            obj.save()
            if getattr(obj, '_prefetched_objects_cache', None):
                obj._prefetched_objects_cache = {}
            return Response(BudgetSerializer(obj).data)
        except Exception as e:
            logger.exception('BudgetViewSet.update fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    def destroy(self, request, *args, **kwargs):
        """逻辑删除：改号为 D{id}-{原编号} 释放流水，并同步下游引用（防孤儿 / 防串号）"""
        try:
            instance = self.get_object()
            old_no = instance.no
            instance.deleted = True
            if not old_no.startswith('D'):
                # 归档为 D{id}-{原编号}，长度上限 40；原编号得以回收给后续数据使用
                instance.no = ('D{}-{}'.format(instance.id, old_no))[:40]
            instance.save(update_fields=['deleted', 'no'])
            # 推估行 / 实际挂接 / 比对说明 一并改号，否则会变成指向不存在编号的孤儿，
            # 且流水被新预算复用后会把旧数据串到新预算上
            synced = _sync_budget_refs(old_no, instance.no)
            return Response({'ok': True, 'new_no': instance.no, 'synced_rows': synced})
        except Exception as e:
            logger.exception('BudgetViewSet.destroy fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=False, methods=['get'], url_path='preview-no')
    def preview_no(self, request):
        """预览下一个预算编号（新增弹窗展示用；真正取号发生在 save 时）"""
        try:
            year = int(request.query_params.get('year') or timezone.now().year)
        except (TypeError, ValueError):
            year = timezone.now().year
        dept = (request.query_params.get('dept') or '').strip()
        if not dept:
            return Response({'next_no': '', 'hint': '填写預算部門代碼后自动生成'})
        try:
            return Response({'next_no': preview_next_no('N', year, dept)})
        except Exception as e:
            logger.exception('preview_no fail')
            return Response({'next_no': '', 'error': str(e)})

    @action(detail=False, methods=['post'], url_path='upload')
    def upload(self, request):
        """Excel 批量上传（year 可选，缺省取当年）"""
        try:
            file_obj = request.FILES.get('file') or request.data.get('file')
            year = request.data.get('year') or request.POST.get('year')
            if not file_obj:
                return Response({'error': '缺少 file 參數'}, status=status.HTTP_400_BAD_REQUEST)
            if not year:
                year = timezone.now().year
            year = int(year)
            budget_list = parse_budget_excel(file_obj, year)
            if not budget_list:
                return Response({'ok': True, 'created': 0, 'next_preview': ''})

            # 编号策略（三条铁律）：
            #   ① 绝不修改已有记录的编号
            #   ② 删除即释放编号（逻辑删除的记录先归档为 D{id}-{原号}，腾出 unique 约束）
            #   ③ 新数据优先复用被释放的最小空号，不足时向后递补
            groups = {}
            for b in budget_list:
                groups.setdefault(b.dept, []).append(b)

            for dept, items in groups.items():
                for dead in Budget.objects.filter(
                        year=year, dept=dept, deleted=True).exclude(no__startswith='D'):
                    dead.no = ('D{}-{}'.format(dead.id, dead.no))[:40]
                    dead.save(update_fields=['no'])

                seqs = alloc_seqs('N', year, dept, len(items))
                for b, s in zip(items, seqs):
                    b.no = 'N-{}-{}-{:03d}'.format(year, dept, s)
                    b.scope = 'N'
                    b.mg = mg_of(b.mt) or b.mg

            created = Budget.objects.bulk_create(budget_list, batch_size=500)

            # 同步流水表（仅用于展示，取号本身不依赖它）
            for dept, items in groups.items():
                CodeSeq.objects.update_or_create(
                    year=year, dept=dept,
                    defaults={'used': max(used_seqs('N', year, dept) or {0})})

            return Response({
                'ok': True,
                'created': len(created),
                'next_preview': preview_next_no('N', year, budget_list[-1].dept),
            })
        except Exception as e:
            logger.exception('BudgetViewSet.upload fail')
            return Response({'error': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


class BudgetOutViewSet(viewsets.ModelViewSet):
    """预算外 CRUD：T（专案推估登记）/ W（執行頁生成）/ E（推估编号）同表不同前缀"""
    queryset = BudgetOut.objects.all().order_by('-created_at')
    serializer_class = BudgetOutSerializer
    permission_classes = [BudgetOutPermission]

    def get_queryset(self):
        """?prefix=T|W|E 按编号前缀分表显示，?year= 按年度过滤"""
        qs = BudgetOut.objects.all().order_by('-created_at')
        p = self.request.query_params
        prefix = (p.get('prefix') or '').strip().upper()
        if prefix in ('T', 'W', 'E'):
            qs = qs.filter(no__startswith=prefix + '-')
        year = (p.get('year') or '').strip()
        if year.isdigit():
            qs = qs.filter(year=int(year))
        return qs

    def create(self, request, *args, **kwargs):
        try:
            serializer = self.get_serializer(data=request.data)
            serializer.is_valid(raise_exception=True)
            obj = serializer.save()
            year = request.data.get('year') or obj.year
            dept = request.data.get('dept') or obj.dept
            obj.no = generate_budget_no('T', year, dept)
            obj.mg = mg_of(obj.mt) or obj.mg
            obj.created_by = (request.session.get('account') or '')[:50]
            obj.save()
            headers = self.get_success_headers(serializer.data)
            return Response(BudgetOutSerializer(obj).data,
                            status=status.HTTP_201_CREATED, headers=headers)
        except Exception as e:
            logger.exception('BudgetOutViewSet.create fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    def update(self, request, *args, **kwargs):
        try:
            partial = kwargs.pop('partial', False)
            instance = self.get_object()
            if not self._can_touch(request, instance):
                return Response({'error': '只能修改自己新增的专案推估登记'}, status=status.HTTP_403_FORBIDDEN)
            serializer = self.get_serializer(instance, data=request.data, partial=partial)
            serializer.is_valid(raise_exception=True)
            obj = serializer.save()
            obj.no = instance.no
            obj.mg = mg_of(obj.mt) or obj.mg
            obj.created_by = instance.created_by
            obj.save()
            return Response(BudgetOutSerializer(obj).data)
        except Exception as e:
            logger.exception('BudgetOutViewSet.update fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    def destroy(self, request, *args, **kwargs):
        """物理删除预算外：编号会被回收，先解除下游引用，避免串到新记录"""
        try:
            instance = self.get_object()
            if not self._can_touch(request, instance):
                return Response({'error': '只能删除自己新增的专案推估登记'}, status=status.HTTP_403_FORBIDDEN)
            detached = _sync_budget_refs(instance.no, '')
            instance.delete()
            return Response({'ok': True, 'detached_rows': detached})
        except Exception as e:
            logger.exception('BudgetOutViewSet.destroy fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    @staticmethod
    def _can_touch(request, instance):
        """管理员可改任意预算外；普通用户只能改自己新增的（W 由系统生成，仅管理员可改）"""
        if _can_manage_budget(request):
            return True
        acc = (request.session.get('account') or '').strip()
        if not acc or not instance.created_by:
            return False
        return instance.created_by == acc

    @action(detail=False, methods=['post'], url_path='upload')
    def upload(self, request):
        """Excel 批量上传（预算外，year 可选，缺省取当年）"""
        try:
            file_obj = request.FILES.get('file') or request.data.get('file')
            year = request.data.get('year') or request.POST.get('year')
            if not file_obj:
                return Response({'error': '缺少 file 參數'}, status=status.HTTP_400_BAD_REQUEST)
            if not year:
                year = timezone.now().year
            year = int(year)
            # 预算外也用预算 Excel 解析
            budget_list = parse_budget_excel(file_obj, year)
            out_list = []
            for b in budget_list:
                out = BudgetOut(
                    year=b.year, cat=b.cat, dept=b.dept, owner=b.owner,
                    owners=b.owners, mg=b.mg, mt=b.mt, cust=b.cust, cg=b.cg,
                    pcode=b.pcode, pname=b.pname, price=b.price,
                    jan_qty=b.jan_qty, feb_qty=b.feb_qty, mar_qty=b.mar_qty,
                    apr_qty=b.apr_qty, may_qty=b.may_qty, jun_qty=b.jun_qty,
                    jul_qty=b.jul_qty, aug_qty=b.aug_qty, sep_qty=b.sep_qty,
                    oct_qty=b.oct_qty, nov_qty=b.nov_qty, dec_qty=b.dec_qty,
                    note=b.note or '预算明细无对应行',
                )
                out_list.append(out)

            # 编号策略同预算内：不改已有编号；删除（物理删除）留下的空号优先复用
            groups = {}
            for o in out_list:
                groups.setdefault(o.dept, []).append(o)

            for dept, items in groups.items():
                seqs = alloc_seqs('T', year, dept, len(items))
                for o, s in zip(items, seqs):
                    o.no = 'T-{}-{}-{:03d}'.format(year, dept, s)
                    o.mg = mg_of(o.mt) or o.mg

            created = BudgetOut.objects.bulk_create(out_list, batch_size=500)

            # 同步流水表（仅用于展示，取号本身不依赖它）
            for dept in groups:
                CodeSeq.objects.update_or_create(
                    year=year, dept=dept,
                    defaults={'used': max(used_seqs('T', year, dept) or {0})})

            return Response({'ok': True, 'created': len(created)})
        except Exception as e:
            logger.exception('BudgetOutViewSet.upload fail')
            return Response({'error': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


    @action(detail=False, methods=['post'], url_path='create-estimate-no')
    def create_estimate_no(self, request):
        """月度推估：新增「推估编号」（E）—— 既无预算、但预计会发生的专案

        POST /api/budget-out/create-estimate-no/
          year / dept / pcode / cust / mt / price / pname / cg / cat / qtys[12]
        编号 = E-{年度}-{部门}-{流水}，与 T / W 各自独立取号。
        """
        try:
            data = request.data or {}
            year = int(data.get('year') or timezone.now().year)
            dept = (data.get('dept') or '').strip()
            if not dept:
                return Response({'error': '缺少预算部门代码'}, status=status.HTTP_400_BAD_REQUEST)
            if not _can_manage_budget(request):
                return Response({'error': '仅管理员可新增推估编号'}, status=status.HTTP_403_FORBIDDEN)

            my_account = (request.session.get('account') or '').strip()
            my_name = request.session.get('user_name') or my_account or ''
            mt = (data.get('mt') or '').strip()
            qtys = data.get('qtys') or {}

            def _month_qty(i):
                """兼容 {1:..12:..} 对象与 [0..11] 数组两种传法"""
                if isinstance(qtys, dict):
                    return _safe_num(qtys.get(str(i)) or qtys.get(i))
                if isinstance(qtys, (list, tuple)) and 0 <= i - 1 < len(qtys):
                    return _safe_num(qtys[i - 1])
                return 0

            vals = {}
            for i, f in enumerate(MONTH_QTY_FIELDS, start=1):
                vals[f] = _month_qty(i)

            obj = BudgetOut.objects.create(
                no=generate_budget_no('E', year, dept), year=year,
                cat=(data.get('cat') or '領用').strip(), dept=dept,
                owner=my_name, owners=json.dumps([my_account] if my_account else []),
                mg=mg_of(mt) or (data.get('mg') or ''), mt=mt,
                cust=(data.get('cust') or '').strip(), cg=(data.get('cg') or '').strip(),
                pcode=(data.get('pcode') or '').strip(), pname=(data.get('pname') or '').strip(),
                price=Decimal(str(_safe_num(data.get('price')))),
                note='月度推估新增（无预算专案）', **vals)
            return Response({'ok': True, 'id': obj.id, 'no': obj.no,
                             'budget_no': obj.no})
        except Exception as e:
            logger.exception('BudgetOutViewSet.create_estimate_no fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)


class ActualRowViewSet(viewsets.ModelViewSet):
    """实际明细 CRUD + upload() + assign_budget_no()"""
    queryset = ActualRow.objects.all().order_by('-post_date')
    serializer_class = ActualRowSerializer
    permission_classes = [AllowAny]

    def list(self, request, *args, **kwargs):
        """月度明细分页查询

        默认不限定月份（展示年度内全部月份），避免一进页面只看当前月导致「没有数据」；
        支持 page / page_size 分页（默认每页 200）。
        """

        def _int(name):
            try:
                return int(request.query_params.get(name))
            except (TypeError, ValueError):
                return None

        qs = ActualRow.objects.all().order_by('-post_date', '-id')

        year, month = _int('year'), _int('month')
        post_month = (request.query_params.get('post_month') or '').strip()
        if post_month:
            parts = post_month.split('-')
            if len(parts) >= 2:
                try:
                    year, month = int(parts[0]), int(parts[1])
                except ValueError:
                    year, month = None, None

        # 未指定年度时默认当前年度，但不默认月份（各月数据一起显示）
        if year is None and month is None:
            year = timezone.now().year

        if year:
            qs = qs.filter(year=year)
        if month:
            qs = qs.filter(month=month)

        for field in ('gl_acct', 'location'):
            v = (request.query_params.get(field) or '').strip()
            if v:
                qs = qs.filter(**{field + '__icontains': v})

        status = (request.query_params.get('match_status') or '').strip()
        if status in ('matched', 'unmatched'):
            # 只认有效预算编号（预算内 N + 预算外 T/W/E）：指向已作废 D 号的明细算「未匹配」
            valid_nos = _valid_budget_nos()
            if status == 'matched':
                qs = qs.filter(budget_no__in=valid_nos)
            else:
                qs = qs.exclude(budget_no__in=valid_nos)

        kw = (request.query_params.get('keyword') or '').strip()
        if kw:
            qs = qs.filter(
                Q(material__icontains=kw) | Q(order__icontains=kw) |
                Q(pca__icontains=kw) | Q(mat_doc__icontains=kw) |
                Q(material_desc__icontains=kw) | Q(header_text__icontains=kw))

        total = qs.count()
        page_size = _int('page_size') or 200
        page_size = min(max(page_size, 20), 1000)
        page = _int('page') or 1
        if page < 1:
            page = 1
        start = (page - 1) * page_size
        rows = qs[start:start + page_size]

        # 已有数据的月份清单，供前端快速切换
        months = [{'year': y, 'month': m} for y, m in
                  ActualRow.objects.values_list('year', 'month').distinct()
                  .order_by('-year', '-month')[:36]]

        return Response({
            'count': total,
            'page': page,
            'page_size': page_size,
            'pages': (total + page_size - 1) // page_size,
            'year': year,
            'month': month,
            'months': months,
            'results': ActualRowSerializer(rows, many=True).data,
        })

    def create(self, request, *args, **kwargs):
        try:
            serializer = self.get_serializer(data=request.data)
            serializer.is_valid(raise_exception=True)
            obj = serializer.save()
            obj.mg = mg_of(obj.mt) or obj.mg
            obj.save()
            return Response(ActualRowSerializer(obj).data, status=status.HTTP_201_CREATED)
        except Exception as e:
            logger.exception('ActualRowViewSet.create fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    def update(self, request, *args, **kwargs):
        try:
            partial = kwargs.pop('partial', False)
            instance = self.get_object()
            serializer = self.get_serializer(instance, data=request.data, partial=partial)
            serializer.is_valid(raise_exception=True)
            obj = serializer.save()
            obj.mg = mg_of(obj.mt) or obj.mg
            obj.save()
            return Response(ActualRowSerializer(obj).data)
        except Exception as e:
            logger.exception('ActualRowViewSet.update fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=False, methods=['post'], url_path='upload')
    def upload(self, request):
        """月度明细 Excel 上传"""
        try:
            file_obj = request.FILES.get('file') or request.data.get('file')
            if not file_obj:
                return Response({'error': '缺少 file 參數'}, status=status.HTTP_400_BAD_REQUEST)
            actual_list = parse_actual_excel(file_obj)
            if not actual_list:
                return Response({'ok': True, 'parsed': 0, 'created': 0, 'skipped': 0})

            # 去重：跳过已存在的 (mat_doc + line)
            existing_keys = set(
                ActualRow.objects.values_list('mat_doc', 'line')
            )
            new_rows = []
            skipped = 0
            seen_local = set()
            for row in actual_list:
                key = (row.mat_doc, row.line)
                if key in existing_keys or key in seen_local:
                    skipped += 1
                    continue
                seen_local.add(key)
                new_rows.append(row)

            created = ActualRow.objects.bulk_create(new_rows, batch_size=1000)
            return Response({
                'ok': True,
                'parsed': len(actual_list),
                'created': len(created),
                'skipped': skipped,
            })
        except Exception as e:
            logger.exception('ActualRowViewSet.upload fail')
            return Response({'error': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=False, methods=['post'], url_path='assign')
    def assign_budget_no(self, request):
        """负责人挂接预算编号（批量）"""
        try:
            data = json.loads(request.body.decode('utf-8'))
            ids = data.get('ids', [])
            budget_no = (data.get('budget_no') or '').strip()
            username = data.get('username', '')
            if not ids or not budget_no:
                return Response({'error': '參數不全'}, status=status.HTTP_400_BAD_REQUEST)
            ActualRow.objects.filter(id__in=ids).update(
                budget_no=budget_no,
                owner_assign=username,
                assign_at=timezone.now(),
            )
            return Response({'ok': True, 'updated': len(ids)})
        except Exception as e:
            logger.exception('ActualRowViewSet.assign fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=False, methods=['get'], url_path='year-count')
    def year_count(self, request):
        """统计某一 Post date 年度的月度明细条数（清空前的二次确认用）"""
        try:
            year = int(request.query_params.get('year') or timezone.now().year)
        except (TypeError, ValueError):
            year = timezone.now().year
        qs = ActualRow.objects.filter(post_date__year=year)
        months = [{'month': m, 'count': c} for m, c in
                  qs.values_list('month').annotate(c=Count('id')).order_by('month')]
        return Response({'year': year, 'count': qs.count(), 'months': months})

    @action(detail=False, methods=['post'], url_path='clear-year')
    def clear_year(self, request):
        """一键清空某个 Post date 年度的月度明细（仅 admin 角色）"""
        if not _is_admin(request):
            return Response({'error': '仅 admin 角色可执行清空操作'}, status=status.HTTP_403_FORBIDDEN)
        try:
            year = int(request.data.get('year') or timezone.now().year)
        except (TypeError, ValueError):
            year = timezone.now().year
        qs = ActualRow.objects.filter(post_date__year=year)
        count = qs.count()
        if not count:
            return Response({'ok': True, 'year': year, 'deleted': 0})
        # 连带清掉该年度明细上的预算挂接关系（挂在明细行自身的字段，随行删除即可）
        qs.delete()
        logger.warning('清空 %d 年度月度明细 %d 条，操作人：%s(%s)',
                       year, count, request.session.get('user_name'), request.session.get('account'))
        return Response({'ok': True, 'year': year, 'deleted': count})

    # ==================================================================
    # 输出① 實際月度執行：由月度明细聚合，负责人只在此挂接预算编号
    # ==================================================================
    EXEC_GROUP_FIELDS = ['year', 'month', 'cat', 'order', 'cost_ctr', 'mg', 'mt', 'pca']

    def _exec_queryset(self, request):
        """按月/类别/匹配状态/关键词过滤实际明细"""
        def _int(name, default=None):
            try:
                return int(request.query_params.get(name))
            except (TypeError, ValueError):
                return default

        year = _int('year') or timezone.now().year
        qs = ActualRow.objects.filter(year=year)
        month = _int('month')
        if month:
            qs = qs.filter(month=month)
        cat = (request.query_params.get('cat') or '').strip()
        if cat:
            qs = qs.filter(cat=cat)
        status = (request.query_params.get('match_status') or '').strip()
        if status in ('matched', 'unmatched'):
            # 只认有效预算编号（预算内 N + 预算外 T/W/E）：指向已作废 D 号的明细算「未挂接」
            valid_nos = _valid_budget_nos(year)
            if status == 'matched':
                qs = qs.filter(budget_no__in=valid_nos)
            else:
                qs = qs.exclude(budget_no__in=valid_nos)
        # ProjectCode / CUST / 部门可分别筛选，也可任意组合
        pcode = (request.query_params.get('pcode') or '').strip()
        if pcode:
            qs = qs.filter(order__icontains=pcode)
        cust = (request.query_params.get('cust') or '').strip()
        if cust:
            qs = qs.filter(pca__icontains=cust)
        dept = (request.query_params.get('dept') or '').strip()
        if dept:
            qs = qs.filter(cost_ctr__icontains=dept)
        kw = (request.query_params.get('keyword') or '').strip()
        if kw:
            qs = qs.filter(Q(order__icontains=kw) | Q(pca__icontains=kw) |
                           Q(cost_ctr__icontains=kw))
        return year, qs

    @action(detail=False, methods=['get'], url_path='exec')
    def exec_rows(self, request):
        """输出① 實際月度執行：按 類別+年度+月份+ProjectCode+實際部門+MG+MT+CUST 聚合

        單價 = 實際金額 ÷ 實際數量（加权平均）；「對應預算編號」是本页唯一的人工动作。
        """
        fields = self.EXEC_GROUP_FIELDS
        year, qs = self._exec_queryset(request)

        agg = (qs.values(*fields)
                 .annotate(qty=Sum('qty'), amount=Sum('amount_cny'),
                           cnt=Count('id'), last_assign=Max('assign_at'))
                 .order_by('month', 'order', 'cost_ctr'))

        # 分组内已挂接的预算编号（唯一时才视为已匹配）
        assigned = {}
        assign_owner = {}      # 该分组最近一次挂接的「更新人」（实际操作账号）
        for r in qs.exclude(budget_no='').values(*(fields + ['budget_no', 'owner_assign'])).distinct():
            key = tuple(r[f] or '' for f in fields)
            assigned.setdefault(key, set()).add(r['budget_no'])
            if r['owner_assign']:
                assign_owner[key] = r['owner_assign']

        budgets = _budget_map(year)      # 预算内 N + 预算外 T/W/E，否则 T/W/E 会被误判为已作废
        # 已作废预算（D 号）仍被明细引用：保留其名称 / Category / 负责人，
        # 让行内可追溯，且原负责人仍能重新挂接到有效预算
        stale_map = {b.no: b for b in Budget.objects.filter(year=year, deleted=True)}
        # 实际明细里没有 ProjectName / Category，按 ProjectCode 回年度预算取（不依赖是否已挂接）
        pname_by_pcode, cg_by_pcode, owner_by_pcode = {}, {}, {}
        owners_by_pcode = {}   # ProjectCode -> set(负责人账号)，用于「负责人为空时反查」
        for b in budgets.values():
            if not b.pcode:
                continue
            if b.pname and b.pcode not in pname_by_pcode:
                pname_by_pcode[b.pcode] = b.pname
            if b.cg and b.pcode not in cg_by_pcode:
                cg_by_pcode[b.pcode] = b.cg
            if b.owner and b.pcode not in owner_by_pcode:
                owner_by_pcode[b.pcode] = b.owner
            accs = _parse_owner_accounts(b.owners)
            if accs:
                owners_by_pcode.setdefault(b.pcode, set()).update(accs)

        # 编辑权限：负责人（owners 含当前账号）或管理员角色
        my_account = (request.session.get('account') or '').strip()
        is_manager = _can_manage_budget(request)

        rows = []
        for r in agg:
            key = tuple(r[f] or '' for f in fields)
            nos = sorted(assigned.get(key) or [])
            bno_raw = nos[0] if len(nos) == 1 else ''
            b = budgets.get(bno_raw)
            # 指向已作废预算（D 号）或无效编号时：行内保留编号便于追溯，但视为「未挂接」
            bno_stale = bool(bno_raw and b is None)
            bno = bno_raw if b is not None else ''
            qty = float(r['qty'] or 0)
            amount = float(r['amount'] or 0)

            # 可编辑判定：管理员角色 或 该专案的负责人（挂接预算的 owners 优先，为空则按 ProjectCode 反查）
            sb = stale_map.get(bno_raw) if bno_stale else None
            allowed = set()
            if b is not None:
                allowed |= _parse_owner_accounts(b.owners)
            if sb is not None:
                allowed |= _parse_owner_accounts(sb.owners)
            allowed |= owners_by_pcode.get(r['order'] or '', set())
            can_edit = bool(is_manager or (my_account and my_account in allowed))

            # 專案負責人统一显示「英文名（工号）」：账号取预算行 owners，未挂接时按 ProjectCode 反查
            if b is not None:
                owner_disp = owner_display(b.owners, b.owner)
            elif sb is not None:
                owner_disp = owner_display(sb.owners, sb.owner)
            else:
                owner_disp = (format_owner_accounts(owners_by_pcode.get(r['order'] or '', set()))
                              or owner_by_pcode.get(r['order'] or '', ''))

            rows.append({
                'key': '|'.join(str(x) for x in key),
                'cat': r['cat'] or '',
                'year': r['year'],
                'month': r['month'],
                'pcode': r['order'] or '',
                'pname': (b.pname if b and b.pname
                          else (sb.pname if sb and sb.pname
                                else pname_by_pcode.get(r['order'] or '', ''))),
                'dept': r['cost_ctr'] or '',
                'mg': r['mg'] or '',
                'mt': r['mt'] or '',
                'cust': r['pca'] or '',
                'category': (b.cg if b and b.cg
                             else (sb.cg if sb and sb.cg
                                   else cg_by_pcode.get(r['order'] or '', ''))),
                'price': round(amount / qty, 4) if qty else 0,
                'qty': qty,
                'amount': round(amount, 2),
                'detail_rows': r['cnt'],
                'budget_no': bno_raw,
                'budget_no_stale': bno_stale,
                'budget_nos': nos,
                # 專案負責人（英文名（工號））+ 更新人（实际操作账号，自动记录）
                'budget_owner': owner_disp,
                'owner': assign_owner.get(key, ''),
                'can_edit': can_edit,
                'assign_at': r['last_assign'].strftime('%Y-%m-%d %H:%M') if r['last_assign'] else '',
            })

        # 「已挂接」只认有效预算编号；指向已作废 D 号的算未挂接，需负责人重挂
        matched = len([x for x in rows if x['budget_no'] and not x['budget_no_stale']])
        # 各月份行数：让页面直接看出「所有月份都在」，不是只查了某一个月
        month_counts = {}
        for x in rows:
            month_counts[x['month']] = month_counts.get(x['month'], 0) + 1
        return Response({
            'year': year, 'count': len(rows),
            'matched': matched, 'unmatched': len(rows) - matched,
            'is_manager': is_manager,
            'my_account': my_account,
            'editable': len([x for x in rows if x['can_edit']]),
            'month_counts': [{'month': m, 'count': c} for m, c in sorted(month_counts.items())],
            'results': rows,
        })

    @action(detail=False, methods=['post'], url_path='exec-assign')
    def exec_assign(self, request):
        """聚合行挂接预算编号：把该分组下所有明细行的 budget_no 一起更新（预算编号传空 = 取消挂接）"""
        try:
            data = request.data or {}
            year = int(data.get('year') or timezone.now().year)
            month = int(data.get('month') or 0)
            if not month:
                return Response({'error': '缺少月份'}, status=status.HTTP_400_BAD_REQUEST)

            budget_no = (data.get('budget_no') or '').strip()
            if budget_no and budget_no not in _valid_budget_nos(year):
                return Response({'error': '预算编号不存在：' + budget_no}, status=status.HTTP_400_BAD_REQUEST)

            cond = {
                'year': year, 'month': month,
                'cat': (data.get('cat') or '').strip(),
                'order': (data.get('pcode') or '').strip(),
                'cost_ctr': (data.get('dept') or '').strip(),
                'mg': (data.get('mg') or '').strip(),
                'mt': (data.get('mt') or '').strip(),
                'pca': (data.get('cust') or '').strip(),
            }
            qs = ActualRow.objects.filter(**cond)
            if not qs.exists():
                return Response({'error': '找不到对应的月度明细行'}, status=status.HTTP_404_NOT_FOUND)

            # 权限：管理员角色，或该专案的负责人（负责人为空时按 ProjectCode 反查当年预算）
            if not _can_manage_budget(request):
                my_account = (request.session.get('account') or '').strip()
                allowed = set()
                bno_now = qs.exclude(budget_no='').values_list('budget_no', flat=True).first()
                bmap = _budget_map(year)
                cands = [bmap[bno_now]] if (bno_now and bno_now in bmap) else \
                        [b for b in bmap.values() if (b.pcode or '') == cond['order']]
                for b in cands:
                    allowed |= _parse_owner_accounts(b.owners)
                if not allowed:
                    return Response({'error': '该专案的预算未维护负责人，仅管理员可挂接'},
                                    status=status.HTTP_403_FORBIDDEN)
                if my_account not in allowed:
                    return Response({'error': '仅专案负责人或管理员可修改對應預算編號'},
                                    status=status.HTTP_403_FORBIDDEN)

            updated = qs.update(
                budget_no=budget_no,
                owner_assign=request.session.get('user_name') or request.session.get('account') or '',
                assign_at=timezone.now() if budget_no else None,
            )
            return Response({'ok': True, 'updated': updated, 'budget_no': budget_no})
        except Exception as e:
            logger.exception('ActualRowViewSet.exec_assign fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)


    @action(detail=False, methods=['post'], url_path='exec-create-out')
    def exec_create_out(self, request):
        """實際月度執行：没有对应预算编号时，一键生成预算外编号（W）并挂接

        POST /api/actual/exec-create-out/
          year / month / cat / pcode / dept / mg / mt / cust

        编号 = W-{年度}-{部门}-{流水}，与「预算外专案推估登记」（T）各自独立取号；
        记录创建在 BudgetOut 表，12 个月数量留空（后续可在登记页补录），
        单价取该聚合组的实际加权单价，Category / ProjectName / 负责人按 ProjectCode 从当年预算反查。
        """
        try:
            data = request.data or {}
            year = int(data.get('year') or timezone.now().year)
            month = int(data.get('month') or 0)
            dept = (data.get('dept') or '').strip()
            if not month:
                return Response({'error': '缺少月份'}, status=status.HTTP_400_BAD_REQUEST)
            if not dept:
                return Response({'error': '缺少實際部門代碼，无法生成编号'}, status=status.HTTP_400_BAD_REQUEST)

            cond = {
                'year': year, 'month': month,
                'cat': (data.get('cat') or '').strip(),
                'order': (data.get('pcode') or '').strip(),
                'cost_ctr': dept,
                'mg': (data.get('mg') or '').strip(),
                'mt': (data.get('mt') or '').strip(),
                'pca': (data.get('cust') or '').strip(),
            }
            qs = ActualRow.objects.filter(**cond)
            if not qs.exists():
                return Response({'error': '找不到对应的月度明细行'}, status=status.HTTP_404_NOT_FOUND)

            # 权限与挂接一致：管理员角色，或该专案负责人
            my_account = (request.session.get('account') or '').strip()
            my_name = request.session.get('user_name') or my_account or ''
            if not _can_manage_budget(request):
                allowed = set()
                for b in Budget.objects.filter(year=year, pcode=cond['order'], deleted=False):
                    allowed |= _parse_owner_accounts(b.owners)
                for b in BudgetOut.objects.filter(year=year, pcode=cond['order']):
                    allowed |= _parse_owner_accounts(b.owners)
                if not allowed:
                    return Response({'error': '该专案的预算未维护负责人，仅管理员可新增预算外'},
                                    status=status.HTTP_403_FORBIDDEN)
                if my_account not in allowed:
                    return Response({'error': '仅专案负责人或管理员可新增预算外'},
                                    status=status.HTTP_403_FORBIDDEN)

            # 已有有效编号时不再重复生成
            now_no = (qs.exclude(budget_no='').values_list('budget_no', flat=True).first() or '').strip()
            if now_no and (Budget.objects.filter(no=now_no, deleted=False).exists()
                           or BudgetOut.objects.filter(no=now_no).exists()):
                return Response({'error': '该分组已挂接有效预算编号：' + now_no},
                                status=status.HTTP_400_BAD_REQUEST)

            amt = qs.aggregate(q=Sum('qty'), a=Sum('amount_cny'))
            qty = float(amt['q'] or 0)
            amount = float(amt['a'] or 0)
            price = round(amount / qty, 4) if qty else 0

            pname, cg = '', ''
            ref = Budget.objects.filter(year=year, pcode=cond['order'], deleted=False).first()
            if ref is None:
                ref = BudgetOut.objects.filter(year=year, pcode=cond['order']).first()
            if ref is not None:
                pname, cg = ref.pname or '', ref.cg or ''

            no = generate_budget_no('W', year, dept)
            BudgetOut.objects.create(
                no=no, year=year,
                cat=cond['cat'] or '領用', dept=dept,
                owner=my_name, owners=json.dumps([my_account] if my_account else []),
                mg=cond['mg'] or mg_of(cond['mt']) or '', mt=cond['mt'] or '',
                cust=cond['pca'] or '', cg=cg, pcode=cond['order'] or '',
                pname=pname, price=price,
                note='實際月度執行自动生成（明细无对应预算编号）',
            )

            updated = qs.update(budget_no=no, owner_assign=my_name, assign_at=timezone.now())
            return Response({'ok': True, 'budget_no': no, 'updated': updated, 'price': price})
        except Exception as e:
            logger.exception('ActualRowViewSet.exec_create_out fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)


def _safe_num(v, default=0):
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def _parse_month_param(raw):
    """解析 '2026-12' / '2026' → (2026, 12) / (2026, None)"""
    raw = (raw or '').strip()
    if not raw:
        return None, None
    parts = raw.split('-')
    try:
        year = int(parts[0])
    except (TypeError, ValueError):
        return None, None
    month = None
    if len(parts) > 1:
        try:
            month = int(parts[1])
        except (TypeError, ValueError):
            month = None
    return year, month


MONTH_QTY_FIELDS = ('jan_qty', 'feb_qty', 'mar_qty', 'apr_qty', 'may_qty', 'jun_qty',
                    'jul_qty', 'aug_qty', 'sep_qty', 'oct_qty', 'nov_qty', 'dec_qty')


class EstimateVersionViewSet(viewsets.ModelViewSet):
    """推估版本 CRUD（list 支持 ?month=YYYY-MM 过滤）"""
    queryset = EstimateVersion.objects.all().order_by('-created_at')
    serializer_class = EstimateVersionSerializer
    permission_classes = [AllowAny]

    def get_queryset(self):
        qs = super().get_queryset()
        year, month = _parse_month_param(self.request.query_params.get('month'))
        if year:
            qs = qs.filter(year=year)
        if month:
            qs = qs.filter(month=month)
        return qs

    @action(detail=False, methods=['post'], url_path='generate')
    def generate(self, request):
        """按当年预算生成推估版本 + 推估明细行

        POST /api/estimate-version/generate/
          month   : 'YYYY-MM'（报表月份，缺省当月）
          owner   : 推估人（缺省取登录账号）
          rebuild : true 时清空该版本已有行并重新生成
        """
        try:
            data = request.data or {}
            year, month = _parse_month_param(data.get('month'))
            today = timezone.now()
            year = year or today.year
            month = month or today.month
            owner = (data.get('owner') or request.session.get('user_name')
                     or request.session.get('account') or '')
            rebuild = str(data.get('rebuild') or '').lower() in ('1', 'true', 'yes')

            ver = EstimateVersion.objects.filter(year=year, month=month).order_by('-version').first()
            if ver is None:
                nxt = (EstimateVersion.objects.filter(year=year).aggregate(m=Max('version'))['m'] or 0) + 1
                ver = EstimateVersion.objects.create(year=year, version=nxt, month=month, owner=owner)

            existing = ver.rows.count()
            if existing and not rebuild:
                return Response({'ok': True, 'version': ver.version, 'created': 0,
                                 'existing': existing,
                                 'message': '该月份已有推估版本（%d 条），未重新生成' % existing})
            if rebuild:
                ver.rows.all().delete()

            rows = []
            for b in Budget.objects.filter(year=year, deleted=False).only('no', *MONTH_QTY_FIELDS):
                for i, f in enumerate(MONTH_QTY_FIELDS, start=1):
                    qty = getattr(b, f) or 0
                    if qty:
                        rows.append(EstimateRow(version=ver, budget_no=b.no, month=i, est_qty=qty))
            EstimateRow.objects.bulk_create(rows, batch_size=1000)

            return Response({'ok': True, 'version': ver.version, 'created': len(rows),
                             'year': year, 'month': month})
        except Exception as e:
            logger.exception('EstimateVersionViewSet.generate fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)


    @action(detail=False, methods=['get'], url_path='matrix')
    def matrix(self, request):
        """推估矩阵：预算行 × 各版本 12 个月数量（前端动态版本列的数据源）

        GET /api/estimate-version/matrix/?month=YYYY-MM
        """
        try:
            year, month = _parse_month_param(request.query_params.get('month'))
            today = timezone.now()
            year = year or today.year
            month = month or today.month

            # 按月自动补齐版本（无需人工点「生成」）：
            # 当年 1 月 ~ 当前月，每个月一个版本（版本号尽量等于月份，如 12th 推估@2026/12）；
            # 每个版本的覆盖范围 = 该月起 ~ 12 月，初值取当年预算对应月份数量。
            if year == today.year:
                existing_months = set(
                    EstimateVersion.objects.filter(year=year).values_list('month', flat=True))
                year_max = EstimateVersion.objects.filter(year=year).aggregate(m=Max('version'))['m'] or 0
                budget_rows_init = list(
                    Budget.objects.filter(year=year, deleted=False).only('no', *MONTH_QTY_FIELDS))
                # 预算外也纳入推估范围
                budget_rows_init += list(
                    BudgetOut.objects.filter(year=year).only('no', *MONTH_QTY_FIELDS))
                for m in range(1, month + 1):
                    if m in existing_months:
                        continue
                    ver_no = m
                    if EstimateVersion.objects.filter(year=year, version=ver_no).exists():
                        year_max += 1
                        ver_no = year_max
                    v = EstimateVersion.objects.create(year=year, version=ver_no, month=m, owner='system')
                    init_rows = []
                    for b in budget_rows_init:
                        for i in range(m, 13):
                            qty = getattr(b, MONTH_QTY_FIELDS[i - 1]) or 0
                            if qty:
                                init_rows.append(EstimateRow(
                                    version=v, budget_no=b.no, month=i, est_qty=qty))
                    EstimateRow.objects.bulk_create(init_rows, batch_size=1000)

            versions = list(EstimateVersion.objects.filter(year=year).order_by('month', 'version'))
            cur = None
            for v in versions:
                if v.month == month:
                    cur = v          # 有序递增，最后一个即该月最新版本

            # 各版本涉及的预算月份（前端版本列组展开后逐月显示）
            vmon = {}
            if versions:
                for row in EstimateRow.objects.filter(version__in=versions).values(
                        'version__version', 'month').distinct():
                    vmon.setdefault(row['version__version'], set()).add(row['month'])

            ver_meta = [{
                'version_no': v.version, 'year': v.year, 'month': v.month,
                'owner': v.owner, 'estimator': v.owner, 'remark': '',
                'label': '%dth 推估@%d/%d' % (v.month, v.year, v.month),
                'months': list(range(v.month, 13)),
                'created_at': v.created_at.strftime('%Y-%m-%d %H:%M') if v.created_at else '',
                'is_current': bool(cur and v.id == cur.id),
            } for v in versions]

            # 推估单元格：{(预算编号, 预算月份, 版本号): {'qty_11': .., 'cancelled': .., 'estimator': ..}}
            # 一行 = 预算编号 + 有预算数量的月份，因此单元格也按「预算月份」定位
            cells = {}
            # 行级推估人（owner/updated_at）是后加的字段：未执行迁移时自动降级为版本级
            base_qs = EstimateRow.objects.filter(version__in=versions)
            has_row_owner = True
            try:
                cell_rows = list(base_qs.values(
                    'budget_no', 'month', 'est_qty', 'cancelled', 'owner', 'updated_at',
                    'version__version', 'version__owner', 'version__created_at'))
            except Exception:
                has_row_owner = False
                cell_rows = list(base_qs.values(
                    'budget_no', 'month', 'est_qty', 'cancelled',
                    'version__version', 'version__owner', 'version__created_at'))
                logger.warning('EstimateRow.owner 字段不存在，请执行 migrate Budget6417')

            for r in cell_rows:
                d = {
                    'qty_%d' % r['month']: float(r['est_qty'] or 0),
                    'months': [r['month']],
                    'total_qty': float(r['est_qty'] or 0),
                    'cancelled': (r['cancelled'] == 'Y'),
                    # 行级推估人优先；旧数据（无 owner）回退到版本推估人
                    'estimator': ((r.get('owner') if has_row_owner else '')
                                  or r['version__owner'] or ''),
                }
                if has_row_owner and r.get('updated_at'):
                    d['created_at'] = r['updated_at'].strftime('%Y-%m-%d %H:%M')
                else:
                    d['created_at'] = (r['version__created_at'].strftime('%Y-%m-%d')
                                       if r['version__created_at'] else '')
                cells[(r['budget_no'], r['month'], r['version__version'])] = d

            # 行 = 预算编号 + 有预算数量的月份（同一预算编号会出现多行）
            # 可编辑判定与「實際月度執行」一致：管理员角色 或 该专案负责人
            my_account = (request.session.get('account') or '').strip()
            is_manager = _can_manage_budget(request)
            owners_by_pcode = {}
            # 推估范围 = 预算内 + 预算外
            budget_rows = list(Budget.objects.filter(year=year, deleted=False).order_by('no'))
            budget_rows += list(BudgetOut.objects.filter(year=year).order_by('no'))
            for b in budget_rows:
                accs = _parse_owner_accounts(b.owners)
                if accs and b.pcode:
                    owners_by_pcode.setdefault(b.pcode, set()).update(accs)

            out = []
            for b in budget_rows:
                price = float(b.price or 0)
                allowed = _parse_owner_accounts(b.owners) | owners_by_pcode.get(b.pcode or '', set())
                is_out = isinstance(b, BudgetOut)
                for i, f in enumerate(MONTH_QTY_FIELDS, start=1):
                    qty = float(getattr(b, f) or 0)
                    if not qty:
                        continue      # 没有预算数量的月份不出行
                    per = {}
                    for v in versions:
                        if i < v.month:
                            continue      # 版本只涵盖本版本月份 ~ 12 月
                        d = cells.get((b.no, i, v.version))
                        if d:
                            per[v.version] = d
                    out.append({
                        'budget_no': b.no, 'year': b.year, 'month': i,
                        'scope': 'W' if is_out else 'N',
                        'type': (b.cat or '') + ('（预算外）' if is_out else ''),
                        'dept_code': b.dept or '', 'owners': b.owner or '',
                        'material_group': b.mg or '', 'material_type': b.mt or '',
                        'cust': b.cust or '', 'category': b.cg or '',
                        'project_code': b.pcode or '', 'project_name': b.pname or '',
                        'unit_price': price,
                        'budget_qty': qty,
                        'budget_amount': round(qty * price, 2),
                        'can_edit': bool(is_manager or (my_account and my_account in allowed)),
                        'versions': per,
                    })
            return Response({'ok': True, 'year': year, 'month': month,
                             'versions': ver_meta, 'rows': out, 'count': len(out)})
        except Exception as e:
            logger.exception('estimate matrix fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=False, methods=['post'], url_path='save-cell')
    def save_cell(self, request):
        """保存单个推估单元格（版本 + 预算编号 + 预算月份 唯一定位）"""
        try:
            data = request.data or {}
            year, month = _parse_month_param(data.get('month'))
            today = timezone.now()
            year = year or today.year
            month = month or today.month
            ver_no = int(data.get('version_no') or 0)
            budget_no = (data.get('budget_no') or '').strip()
            bmonth = int(data.get('budget_month') or 0)
            if not ver_no or not budget_no or not (1 <= bmonth <= 12):
                return Response({'error': '参数不全（version_no / budget_no / budget_month）'},
                                status=status.HTTP_400_BAD_REQUEST)

            ver = EstimateVersion.objects.filter(year=year, month=month, version=ver_no).first()
            if ver is None:
                return Response({'error': '推估版本不存在'}, status=status.HTTP_404_NOT_FOUND)

            # 权限与「實際月度執行」一致：管理员角色 或 该专案负责人
            my_account = (request.session.get('account') or '').strip()
            if not _can_manage_budget(request):
                allowed = set()
                b = Budget.objects.filter(year=year, no=budget_no, deleted=False).first()
                if b is None:
                    b = BudgetOut.objects.filter(year=year, no=budget_no).first()
                if b is not None:
                    allowed |= _parse_owner_accounts(b.owners)
                    if b.pcode:
                        for bb in Budget.objects.filter(year=year, pcode=b.pcode, deleted=False):
                            allowed |= _parse_owner_accounts(bb.owners)
                        for bb in BudgetOut.objects.filter(year=year, pcode=b.pcode):
                            allowed |= _parse_owner_accounts(bb.owners)
                if not allowed:
                    return Response({'error': '该专案预算未维护负责人，仅管理员可填写推估'},
                                    status=status.HTTP_403_FORBIDDEN)
                if my_account not in allowed:
                    return Response({'error': '仅专案负责人或管理员可填写推估'},
                                    status=status.HTTP_403_FORBIDDEN)

            defaults = {'est_qty': _safe_num(data.get('qty'))}
            if 'cancelled' in data:
                defaults['cancelled'] = 'Y' if data.get('cancelled') else 'N'
            # 行级推估人（未迁移时自动降级，只存数量）
            row_defaults = dict(defaults)
            row_defaults['owner'] = request.session.get('user_name') or my_account or ''
            row_defaults['updated_at'] = timezone.now()
            try:
                EstimateRow.objects.update_or_create(
                    version=ver, budget_no=budget_no, month=bmonth, defaults=row_defaults)
            except Exception:
                logger.warning('EstimateRow.owner 字段不存在，请执行 migrate Budget6417')
                EstimateRow.objects.update_or_create(
                    version=ver, budget_no=budget_no, month=bmonth, defaults=defaults)

            # 版本级推估人同步为最后填写人（便于版本列表展示）
            ver.owner = request.session.get('user_name') or my_account or ver.owner
            ver.save(update_fields=['owner'])
            return Response({'ok': True, 'owner': row_defaults['owner']})
        except Exception as e:
            logger.exception('estimate save_cell fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)


    # ------------------------------------------------------------------
    # 推估看板：编号 × 推估组（只展示最新一次推估，历史版本只保存不显示）
    # ------------------------------------------------------------------
    def _latest_version(self, year, owner=''):
        """当年最新推估版本（version 最大），不存在则创建"""
        ver = EstimateVersion.objects.filter(year=year).order_by('-version').first()
        if ver is None:
            ver = EstimateVersion.objects.create(year=year, version=1,
                                                 month=timezone.now().month,
                                                 owner=owner or 'system')
        return ver

    def _row_can_edit(self, request, year, budget_no):
        """推估权限：管理员角色 或 该编号（同 ProjectCode）的负责人"""
        if _can_manage_budget(request):
            return True
        my_account = (request.session.get('account') or '').strip()
        if not my_account:
            return False
        allowed = set()
        b = Budget.objects.filter(year=year, no=budget_no, deleted=False).first()
        if b is None:
            b = BudgetOut.objects.filter(year=year, no=budget_no).first()
        if b is None:
            return False
        allowed |= _parse_owner_accounts(b.owners)
        if b.pcode:
            for bb in Budget.objects.filter(year=year, pcode=b.pcode, deleted=False):
                allowed |= _parse_owner_accounts(bb.owners)
            for bb in BudgetOut.objects.filter(year=year, pcode=b.pcode):
                allowed |= _parse_owner_accounts(bb.owners)
        return my_account in allowed

    @action(detail=False, methods=['get'], url_path='board')
    def board(self, request):
        """月度推估看板

        GET /api/estimate-version/board/?year=2026

        一行 = 一个编号（预算内 N + 预算外 T/W + 推估编号 E），
        每行带 12 个月预算数量 + 最新版本的推估组（月份 / 数量 / 是否取消 / 推估人 / 日期）。
        """
        try:
            year = int(request.query_params.get('year') or timezone.now().year)
            ver = EstimateVersion.objects.filter(year=year).order_by('-version').first()

            my_account = (request.session.get('account') or '').strip()
            is_manager = _can_manage_budget(request)

            budget_rows = list(Budget.objects.filter(year=year, deleted=False).order_by('no'))
            budget_rows += list(BudgetOut.objects.filter(year=year).order_by('no'))

            est_by_no = {}
            if ver is not None:
                for e in EstimateRow.objects.filter(version=ver).order_by('month'):
                    est_by_no.setdefault(e.budget_no, []).append({
                        'id': e.id, 'month': e.month, 'qty': float(e.est_qty or 0),
                        'cancelled': e.cancelled == 'Y',
                        'owner': e.owner or '',
                        'date': e.updated_at.strftime('%Y-%m-%d %H:%M') if e.updated_at else '',
                    })

            owners_by_pcode = {}
            for b in budget_rows:
                accs = _parse_owner_accounts(b.owners)
                if accs and b.pcode:
                    owners_by_pcode.setdefault(b.pcode, set()).update(accs)

            KIND = {'T': '預算外專案推估登記', 'W': '預算外（執行頁生成）',
                    'E': '推估編號', 'N': '預算內'}
            rows = []
            for b in budget_rows:
                is_out = isinstance(b, BudgetOut)
                prefix = str(b.no or '')[:1] or 'N'
                price = float(b.price or 0)
                months, total_qty = [], 0.0
                for i, f in enumerate(MONTH_QTY_FIELDS, start=1):
                    q = float(getattr(b, f) or 0)
                    if q:
                        months.append({'month': i, 'qty': q, 'amount': round(q * price, 2)})
                        total_qty += q
                allowed = _parse_owner_accounts(b.owners) | owners_by_pcode.get(b.pcode or '', set())
                ests = est_by_no.get(b.no, [])
                rows.append({
                    'budget_no': b.no, 'year': b.year,
                    'scope': prefix if is_out else 'N',
                    'kind': KIND.get(prefix, '預算內'),
                    'type': b.cat or '',
                    'dept_code': b.dept or '', 'owner': b.owner or '',
                    'owner_display': owner_display(b.owners, b.owner),
                    'owners': b.owners or '[]',
                    'material_group': b.mg or '', 'material_type': b.mt or '',
                    'cust': b.cust or '', 'category': b.cg or '',
                    'project_code': b.pcode or '', 'project_name': b.pname or '',
                    'unit_price': price,
                    'budget_months': months,
                    'budget_qty': round(total_qty, 4),
                    'budget_amount': round(total_qty * price, 2),
                    'estimates': ests,
                    'estimate_qty': round(sum(x['qty'] for x in ests), 4),
                    'can_edit': bool(is_manager or (my_account and my_account in allowed)),
                })

            return Response({
                'ok': True, 'year': year,
                'version': ({'version_no': ver.version, 'month': ver.month,
                             'owner': ver.owner,
                             'created_at': ver.created_at.strftime('%Y-%m-%d %H:%M')}
                            if ver is not None else None),
                'rows': rows, 'count': len(rows),
            })
        except Exception as e:
            logger.exception('estimate board fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=False, methods=['post'], url_path='add-row')
    def add_row(self, request):
        """为某编号追加一组推估（月份 + 数量 + 是否取消），推估人 / 日期自动带入

        POST /api/estimate-version/add-row/
          year / budget_no / month / qty / cancelled
        同一编号同一月份重复添加 = 覆盖该组数量。
        """
        try:
            data = request.data or {}
            year = int(data.get('year') or timezone.now().year)
            budget_no = (data.get('budget_no') or '').strip()
            month = int(data.get('month') or 0)
            if not budget_no:
                return Response({'error': '缺少预算编号'}, status=status.HTTP_400_BAD_REQUEST)
            if not (1 <= month <= 12):
                return Response({'error': '月份须在 1-12 之间'}, status=status.HTTP_400_BAD_REQUEST)
            if not self._row_can_edit(request, year, budget_no):
                return Response({'error': '仅专案负责人或管理员可填写推估'},
                                status=status.HTTP_403_FORBIDDEN)

            my_name = (request.session.get('user_name')
                       or request.session.get('account') or '')
            ver = self._latest_version(year, my_name)
            obj, created = EstimateRow.objects.update_or_create(
                version=ver, budget_no=budget_no, month=month,
                defaults={'est_qty': _safe_num(data.get('qty')),
                          'cancelled': 'Y' if data.get('cancelled') else 'N',
                          'owner': my_name, 'updated_at': timezone.now()})
            if my_name:
                ver.owner = my_name
                ver.save(update_fields=['owner'])
            return Response({'ok': True, 'id': obj.id, 'created': created,
                             'version_no': ver.version, 'month': month,
                             'qty': float(obj.est_qty or 0),
                             'cancelled': obj.cancelled == 'Y',
                             'owner': obj.owner or '',
                             'date': obj.updated_at.strftime('%Y-%m-%d %H:%M') if obj.updated_at else ''})
        except Exception as e:
            logger.exception('estimate add_row fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=False, methods=['post'], url_path='delete-row')
    def delete_row(self, request):
        """删除一组推估（按 EstimateRow.id）"""
        try:
            data = request.data or {}
            rid = int(data.get('id') or 0)
            obj = EstimateRow.objects.filter(id=rid).select_related('version').first()
            if obj is None:
                return Response({'error': '推估记录不存在'}, status=status.HTTP_404_NOT_FOUND)
            if not self._row_can_edit(request, obj.version.year, obj.budget_no):
                return Response({'error': '仅专案负责人或管理员可删除推估'},
                                status=status.HTTP_403_FORBIDDEN)
            obj.delete()
            return Response({'ok': True})
        except Exception as e:
            logger.exception('estimate delete_row fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)


class EstimateRowViewSet(viewsets.ModelViewSet):
    """推估明细 CRUD（list 支持 ?month=YYYY-MM / ?version=ID 过滤）"""
    queryset = EstimateRow.objects.all().order_by('-created_at')
    serializer_class = EstimateRowSerializer
    permission_classes = [AllowAny]

    def get_queryset(self):
        qs = super().get_queryset().select_related('version')
        p = self.request.query_params
        year, month = _parse_month_param(p.get('month'))
        if year:
            qs = qs.filter(version__year=year)
        if month:
            qs = qs.filter(version__month=month)
        vid = (p.get('version') or '').strip()
        if vid:
            qs = qs.filter(version_id=vid)
        return qs.order_by('budget_no', 'month')


class MatRuleViewSet(viewsets.ModelViewSet):
    """物料分类规则 CRUD — save() 时强制 mg = mg_of(mt)（model 层已处理）"""
    queryset = MatRule.objects.all().order_by('priority')
    serializer_class = MatRuleSerializer
    permission_classes = [ConfigAdminPermission]

    def create(self, request, *args, **kwargs):
        try:
            serializer = self.get_serializer(data=request.data)
            serializer.is_valid(raise_exception=True)
            obj = serializer.save()
            obj.mg = mg_of(obj.mt) or obj.mg
            obj.save()
            _log_config_change(request, 'MatRule',
                               '#%s %s / %s' % (obj.id, obj.obj, obj.val),
                               {'created': {'old': None, 'new': {
                                   'priority': obj.priority, 'obj': obj.obj, 'how': obj.how,
                                   'val': obj.val, 'mt': obj.mt, 'mg': obj.mg,
                                   'since_year': obj.since_year}}},
                               obj.since_year)
            return Response(MatRuleSerializer(obj).data, status=status.HTTP_201_CREATED)
        except Exception as e:
            logger.exception('MatRuleViewSet.create fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    def update(self, request, *args, **kwargs):
        try:
            partial = kwargs.pop('partial', False)
            instance = self.get_object()
            before = {f.name: getattr(instance, f.name) for f in instance._meta.fields}
            serializer = self.get_serializer(instance, data=request.data, partial=partial)
            serializer.is_valid(raise_exception=True)
            obj = serializer.save()
            obj.mg = mg_of(obj.mt) or obj.mg
            obj.save()
            diff = _diff_fields(obj, before)
            if diff:
                _log_config_change(request, 'MatRule',
                                   '#%s %s / %s' % (obj.id, obj.obj, obj.val),
                                   diff, obj.since_year)
            return Response(MatRuleSerializer(obj).data)
        except Exception as e:
            logger.exception('MatRuleViewSet.update fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    def destroy(self, request, *args, **kwargs):
        """删除规则并留痕（规则变更只影响后续上传，不回调已落库的 MT/MG）"""
        try:
            instance = self.get_object()
            target = '#%s %s / %s' % (instance.id, instance.obj, instance.val)
            snap = {'priority': instance.priority, 'obj': instance.obj, 'how': instance.how,
                    'val': instance.val, 'mt': instance.mt, 'mg': instance.mg,
                    'since_year': instance.since_year}
            since_year = instance.since_year
            instance.delete()
            _log_config_change(request, 'MatRule', target,
                               {'deleted': {'old': snap, 'new': None}}, since_year)
            return Response(status=status.HTTP_204_NO_CONTENT)
        except Exception as e:
            logger.exception('MatRuleViewSet.destroy fail')
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)


class CustAliasViewSet(viewsets.ModelViewSet):
    """客户别名 CRUD — 读取放开（预算 / 推估弹窗的客户下拉数据源），写入限管理员"""
    queryset = CustAlias.objects.all().order_by('-since_year')
    serializer_class = CustAliasSerializer
    permission_classes = [ConfigAdminWritePermission]


class CategoryOptionViewSet(viewsets.ModelViewSet):
    """Category 类别维护 CRUD — 读取放开（推估弹窗下拉数据源），写入限管理员"""
    queryset = CategoryOption.objects.all().order_by('sort', 'code')
    serializer_class = CategoryOptionSerializer
    permission_classes = [ConfigAdminWritePermission]


class CustBUViewSet(viewsets.ModelViewSet):
    """客户 BU 对应 CRUD"""
    queryset = CustBU.objects.all().order_by('bu', 'customer')
    serializer_class = CustBUSerializer
    permission_classes = [ConfigAdminPermission]


class OwnerMapViewSet(viewsets.ModelViewSet):
    """负责人映射 CRUD

    list 行为：OwnerMap 表为空时自动回退到 app01.UserInfo，
    供前端负责人穿梭框使用（避免为穿梭框单独新增 URL / Permission）。
    """
    queryset = OwnerMap.objects.all().order_by('username')
    serializer_class = OwnerMapSerializer
    permission_classes = [ConfigAdminWritePermission]

    def list(self, request, *args, **kwargs):
        if OwnerMap.objects.exists():
            return super().list(request, *args, **kwargs)

        from app01.models import UserInfo
        data = []
        for u in UserInfo.objects.exclude(account='').order_by('username').values(
                'username', 'account', 'CNname'):
            data.append({
                'id': u['account'],
                'username': u['username'] or u['account'],
                'owner': u['username'] or u['account'],
                'account': u['account'],
                'cnname': u['CNname'] or '',
            })
        return Response({'count': len(data), 'results': data})


class MachineViewSet(viewsets.ModelViewSet):
    """机种主档 CRUD"""
    queryset = Machine.objects.all().order_by('-updated_at')
    serializer_class = MachineSerializer
    permission_classes = [ConfigAdminWritePermission]

    @action(detail=False, methods=['get'], url_path='sync_api')
    def sync_api(self, request):
        """占位：从机种 API 同步"""
        return Response({'ok': True, 'msg': 'sync_api 占位，待接入机种 API'})


class MachinePhaseViewSet(viewsets.ModelViewSet):
    """机种 Phase CRUD"""
    queryset = MachinePhase.objects.all().order_by('month')
    serializer_class = MachinePhaseSerializer
    permission_classes = [ConfigAdminPermission]


class PhaseChangeLogViewSet(viewsets.ReadOnlyModelViewSet):
    """Phase 变更记录（只读）"""
    queryset = PhaseChangeLog.objects.all().order_by('-changed_at')
    serializer_class = PhaseChangeLogSerializer
    permission_classes = [AllowAny]


class CompareViewSet(viewsets.ReadOnlyModelViewSet):
    """只读：从 Budget + ActualRow 聚合产出比对数据"""
    serializer_class = BudgetSerializer
    permission_classes = [AllowAny]

    def get_queryset(self):
        return Budget.objects.filter(deleted=False).order_by('no')

    def list(self, request, *args, **kwargs):
        try:
            p = request.query_params
            year = int(p.get('year') or timezone.now().year)
            scope = (p.get('scope') or '').strip()

            budget_qs = list(Budget.objects.filter(year=year, deleted=False))
            out_qs = list(BudgetOut.objects.filter(year=year))
            if scope == 'N':
                out_qs = []
            elif scope in ('W', 'T', 'E'):
                # 预算外全部收起：T（登记）/ W（执行页生成）/ E（推估编号）同表不同前缀
                budget_qs = []
                if scope != 'W':
                    out_qs = [o for o in out_qs if str(o.no or '').startswith(scope + '-')]
            budgets = budget_qs + out_qs

            actuals = ActualRow.objects.filter(year=year).values(
                'budget_no', 'month', 'cat', 'cost_ctr', 'mg', 'mt', 'pca',
                'order', 'qty', 'amount_cny')
            month = (p.get('month') or '').strip()
            if month.isdigit():
                actuals = actuals.filter(month=int(month))

            # 推估取当年全部版本，同一单元格后版本覆盖前版本
            # 只取 3 个必要字段：EstimateRow.owner 未迁移时也不会导致整页 500
            estimates = (EstimateRow.objects.filter(version__year=year)
                         .order_by('version__version')
                         .values('budget_no', 'month', 'est_qty'))

            rows = build_compare_rows(budgets, actuals, estimates, year=year)

            # 机种：预算行未维护机种时，按 ProjectCode 从机种主档补齐
            machine_map = {m['pcode']: m['model'] for m in Machine.objects.values('pcode', 'model')}
            # Material_Group：预算行为空时按 Matrial_Type 从物料分类规则补齐
            mt_mg = {}
            for m in MatRule.objects.values('mt', 'mg'):
                if m['mt'] and m['mg']:
                    mt_mg.setdefault(m['mt'], m['mg'])
            for r in rows:
                if not r['model'] and r['project_code']:
                    r['model'] = machine_map.get(r['project_code'], '')
                if not r['material_group'] and r['material_type']:
                    r['material_group'] = mg_of(r['material_type']) or mt_mg.get(r['material_type'], '')

            # 人工列：从比对说明表回填（差异原因 / 原因说明 / 改进措施 / 取消标记 / 更新人）
            notes = {n.row_key: n for n in CompareNote.objects.filter(year=year)}
            for r in rows:
                n = notes.get(r['row_key'])
                if not n:
                    continue
                r['id'] = n.id
                r['diff_reason'] = n.diff_reason
                r['reason_note'] = n.reason_note
                r['improvement'] = n.improvement
                r['cancelled'] = n.cancelled
                r['updated_by'] = n.updated_by

            # 预算负责人显示：英文名（账号）
            try:
                from app01.models import UserInfo
                name_by_acc = {}
                for u in UserInfo.objects.values('account', 'username'):
                    if u['account']:
                        name_by_acc[u['account']] = u['username'] or u['account']
            except Exception:
                logger.warning('UserInfo 读取失败，负责人回退显示账号')
                name_by_acc = {}
            for r in rows:
                accs = _parse_owner_accounts(r.get('owners'))
                if accs:
                    parts = []
                    for a in sorted(accs):
                        n = name_by_acc.get(a) or ''
                        # 英文名与账号相同时不重复显示
                        parts.append('%s（%s）' % (n, a) if n and n != a else a)
                    r['owners_display'] = '、'.join(parts)
                else:
                    r['owners_display'] = r.get('owner') or ''

            # ===== 条件过滤（预算编号 / 类别 / 项目 / 客户 / 机种 / 汇总说明 / 只看有差异）=====
            cat = (p.get('type') or p.get('cat') or '').strip()
            if cat:
                rows = [r for r in rows if r['type'] == cat]

            bno_kw = (p.get('budget_no') or '').strip()
            if bno_kw:
                rows = [r for r in rows if bno_kw.lower() in (r['budget_no'] or '').lower()]

            pcode_kw = (p.get('pcode') or '').strip()
            if pcode_kw:
                rows = [r for r in rows if pcode_kw.lower() in (r['project_code'] or '').lower()]

            cust_kw = (p.get('cust') or '').strip()
            if cust_kw:
                rows = [r for r in rows if cust_kw.lower() in (r['cust'] or '').lower()]

            machine = (p.get('machine') or '').strip()
            if machine:
                rows = [r for r in rows
                        if machine in (r['model'] or '') or machine in (r['project_code'] or '')]

            summary_kw = (p.get('summary_desc') or '').strip()
            if summary_kw:
                rows = [r for r in rows
                        if summary_kw in (r['summary_text'] or '')
                        or summary_kw == (r['summary_enum'] or '')]

            if str(p.get('only_diff') or '').lower() in ('1', 'true', 'yes'):
                rows = [r for r in rows
                        if abs(r['diff_qty'] or 0) > 1e-9 or abs(r['diff_amount'] or 0) > 0.004]

            return Response({'ok': True, 'year': year, 'rows': rows, 'count': len(rows)})
        except Exception as e:
            logger.exception('CompareViewSet.list fail')
            return Response({'error': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@csrf_exempt
def compare_note_save(request):
    """保存比对说明（差異原因 / 原因說明 / 改進措施 / 取消標記）

    POST /Budget6417/api/compare-note/save/
    body: {row_key, year, budget_no, month, type, dept_code, material_group,
           material_type, cust, project_code, diff_reason, reason_note,
           improvement, cancelled}
    """
    if not request.session.get('is_login', None):
        return JsonResponse({'ok': False, 'error': '未登录'}, status=401)
    if request.method != 'POST':
        return JsonResponse({'ok': False, 'error': '仅支持 POST'}, status=405)
    try:
        data = json.loads(request.body.decode('utf-8') or '{}')
        row_key = (data.get('row_key') or '').strip()
        if not row_key:
            return JsonResponse({'ok': False, 'error': '缺少 row_key'}, status=400)
        try:
            year = int(data.get('year') or timezone.now().year)
            month = int(data.get('month') or 0)
        except (TypeError, ValueError):
            return JsonResponse({'ok': False, 'error': '年度/月份不合法'}, status=400)
        if month < 0 or month > 12:
            return JsonResponse({'ok': False, 'error': '月份不合法'}, status=400)

        defaults = {
            'year': year,
            'budget_no': (data.get('budget_no') or '').strip()[:40],
            'month': month,
            'cat': (data.get('type') or '').strip()[:8],
            'dept': (data.get('dept_code') or '').strip()[:30],
            'mg': (data.get('material_group') or '').strip()[:6],
            'mt': (data.get('material_type') or '').strip()[:40],
            'cust': (data.get('cust') or '').strip()[:20],
            'pcode': (data.get('project_code') or '').strip()[:30],
            'diff_reason': (data.get('diff_reason') or '').strip()[:200],
            'reason_note': data.get('reason_note') or '',
            'improvement': data.get('improvement') or '',
            'cancelled': bool(data.get('cancelled')),
            'updated_by': request.session.get('user_name') or request.session.get('account') or '',
        }
        obj, created = CompareNote.objects.update_or_create(row_key=row_key, defaults=defaults)
        return JsonResponse({'ok': True, 'id': obj.id, 'created': created,
                             'updated_by': obj.updated_by})
    except Exception as e:
        logger.exception('compare_note_save fail')
        return JsonResponse({'ok': False, 'error': str(e)}, status=500)


class CostViewSet(viewsets.ReadOnlyModelViewSet):
    """只读：费用比较"""
    queryset = Budget.objects.filter(deleted=False).order_by('no')
    serializer_class = BudgetSerializer
    permission_classes = [AllowAny]

    def list(self, request, *args, **kwargs):
        """费用比较

        GET /api/cost/?year=2026           → 明细级（BU + 客户 + 部门 + 月份）
        GET /api/cost/?year=2026&bu=PCRD3  → 该 BU 下按客户汇总（预算 / 实际 / 差异 / 执行率）
        """
        try:
            year = int(request.query_params.get('year', timezone.now().year))
            bu = (request.query_params.get('bu') or '').strip()

            budgets = list(Budget.objects.filter(year=year, deleted=False))
            budgets += list(BudgetOut.objects.filter(year=year))   # 预算外同样纳入

            act_args = {'year': year}
            month = request.query_params.get('month', None)
            if month:
                act_args['month'] = int(month)
            actuals = ActualRow.objects.filter(**act_args).values(
                'pca', 'cost_ctr', 'month', 'qty', 'amount_cny', 'budget_no')
            estimates = (EstimateRow.objects.filter(version__year=year)
                         .order_by('version__version')
                         .values('budget_no', 'month', 'est_qty'))
            cust_bu_list = list(CustBU.objects.filter(since_year__lte=year).values())
            alias_list = list(CustAlias.objects.filter(since_year__lte=year).values())

            rows = build_cost_compare(budgets, actuals, estimates, cust_bu_list, alias_list)

            # BU 汇总：该 BU 下按客户汇总
            if bu:
                agg = {}
                for r in rows:
                    if r['bu'] != bu:
                        continue
                    slot = agg.setdefault(r['cust'], {'cust': r['cust'],
                                                      'budget_amount': 0.0,
                                                      'actual_amount': 0.0,
                                                      'estimate_amount': 0.0})
                    slot['budget_amount'] += r['budget_amount']
                    slot['actual_amount'] += r['actual_amount']
                    slot['estimate_amount'] += r['est_amount']
                out = []
                for c, s in agg.items():
                    s['budget_amount'] = round(s['budget_amount'], 2)
                    s['actual_amount'] = round(s['actual_amount'], 2)
                    s['estimate_amount'] = round(s['estimate_amount'], 2)
                    s['diff_amount'] = round(s['actual_amount'] - s['budget_amount'], 2)
                    s['execution_rate'] = (round(s['actual_amount'] / s['budget_amount'], 4)
                                           if s['budget_amount'] else 0)
                    out.append(s)
                out.sort(key=lambda x: -x['budget_amount'])
                return Response({'ok': True, 'year': year, 'bu': bu, 'rows': out})

            return Response({'ok': True, 'year': year, 'rows': rows})
        except Exception as e:
            logger.exception('CostViewSet.list fail')
            return Response({'error': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=False, methods=['get'], url_path='bu-monthly')
    def bu_monthly(self, request):
        """BU 月度费用比较（对应 Excel「費用比較1」布局）

        GET /api/cost/bu-monthly/?year=2026&bu=PCRD3

        返回：
          months  : [1..12]
          summary : 預算(A) / 實際(B) / 推估(C) / 差異(D=B+C-A)，各 12 个月金额
          rows    : BU 下按「客戶 + 部門」展开，每行 12 个月的 budget / actual / estimate / combined / diff
                    （客戶合计行的 dept 为空；推估只填「该月尚无实际发生」的月份）
        """
        try:
            year = int(request.query_params.get('year') or timezone.now().year)
            bu = (request.query_params.get('bu') or '').strip()

            budgets = list(Budget.objects.filter(year=year, deleted=False))
            budgets += list(BudgetOut.objects.filter(year=year))
            actuals = ActualRow.objects.filter(year=year).values(
                'pca', 'cost_ctr', 'month', 'qty', 'amount_cny', 'budget_no')
            estimates = (EstimateRow.objects.filter(version__year=year)
                         .order_by('version__version')
                         .values('budget_no', 'month', 'est_qty'))
            cust_bu_list = list(CustBU.objects.filter(since_year__lte=year).values())
            alias_list = list(CustAlias.objects.filter(since_year__lte=year).values())

            rows = build_cost_compare(budgets, actuals, estimates, cust_bu_list, alias_list)
            if bu:
                # APDQA = PCRD3 + APRD2 的加总（用户口径）
                want = ('PCRD3', 'APRD2') if bu == 'APDQA' else (bu,)
                rows = [r for r in rows if r['bu'] in want]

            # 标准客户 → 明细侧 PCA（附件里客户用 C38AIO / A08NB 这种写法）
            pca_by_std = {}
            for al in alias_list:
                std = al.get('std_cust') or al.get('budget_cust') or ''
                if std and al.get('actual_pca'):
                    pca_by_std.setdefault(std, al['actual_pca'])

            def _blank():
                return {'budget': [0.0] * 12, 'actual': [0.0] * 12,
                        'estimate': [0.0] * 12, 'has_actual': [False] * 12}

            cells = {}

            def _cell(cust, dept):
                key = (cust, dept)
                if key not in cells:
                    d = _blank()
                    d['cust'] = cust
                    d['dept'] = dept
                    cells[key] = d
                return cells[key]

            for r in rows:
                idx = int(r['month'] or 0) - 1
                if idx < 0 or idx > 11:
                    continue
                cust = pca_by_std.get(r['cust'], r['cust'])
                dept = r.get('dept') or ''
                for c in (_cell(cust, dept), _cell(cust, '')):
                    c['budget'][idx] += r['budget_amount']
                    c['actual'][idx] += r['actual_amount']
                    c['estimate'][idx] += r['est_amount']
                    if r.get('has_actual'):
                        c['has_actual'][idx] = True

            # 汇总：只取「客戶合计行」避免重复累加
            total = _blank()
            for (cust, dept), c in cells.items():
                if dept:
                    continue
                for i in range(12):
                    total['budget'][i] += c['budget'][i]
                    total['actual'][i] += c['actual'][i]
                    if c['has_actual'][i]:
                        total['has_actual'][i] = True
                    else:
                        total['estimate'][i] += c['estimate'][i]

            def _finish(c):
                """实际已发生的月份不再显示推估；combined = 实际在则取实际，否则取推估"""
                est, combined, diff = [], [], []
                for i in range(12):
                    if c['has_actual'][i]:
                        est.append(0.0)
                        combined.append(round(c['actual'][i], 2))
                    else:
                        est.append(round(c['estimate'][i], 2))
                        combined.append(round(c['estimate'][i], 2))
                    diff.append(round(c['actual'][i] + est[i] - c['budget'][i], 2))
                return {
                    'cust': c.get('cust', ''), 'dept': c.get('dept', ''),
                    'level': 1 if not c.get('dept') else 2,
                    'budget': [round(x, 2) for x in c['budget']],
                    'actual': [round(x, 2) for x in c['actual']],
                    'estimate': est,
                    'combined': combined,
                    'diff': diff,
                }

            detail = []
            order = {}
            for i, cb in enumerate(cust_bu_list):
                if cb.get('bu') == bu:
                    order[cb.get('customer')] = i
            for (cust, dept), c in cells.items():
                detail.append((order.get(cust, 999), cust, 1 if not dept else 2, dept, _finish(c)))
            detail.sort(key=lambda x: (x[0], x[1], x[2], x[3]))

            summary = _finish(total)
            return Response({
                'ok': True, 'year': year, 'bu': bu,
                'months': list(range(1, 13)),
                'summary': [
                    {'key': 'budget', 'label': '預算(A)', 'values': summary['budget']},
                    {'key': 'actual', 'label': '實際(B)', 'values': summary['actual']},
                    {'key': 'estimate', 'label': '推估(C)', 'values': summary['estimate']},
                    {'key': 'diff', 'label': '差異(D=B+C-A)', 'values': summary['diff']},
                ],
                'rows': [x[4] for x in detail],
            })
        except Exception as e:
            logger.exception('CostViewSet.bu_monthly fail')
            return Response({'error': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


class ConfigLogViewSet(viewsets.ReadOnlyModelViewSet):
    """只读：配置历史"""
    queryset = ConfigLog.objects.all().order_by('-created_at')
    serializer_class = ConfigLogSerializer
    permission_classes = [AllowAny]


# ======================================================================
# 三、Excel 上传解析函数
# ======================================================================

def _cell_str(val):
    if val is None:
        return ''
    if isinstance(val, datetime):
        return val.strftime('%Y-%m-%d')
    if isinstance(val, date):
        return val.strftime('%Y-%m-%d')
    if isinstance(val, Decimal):
        return float(val)
    return str(val).strip()


def _cell_num(val, default=0):
    if val is None or val == '':
        return default
    try:
        return float(val)
    except (ValueError, TypeError):
        return default


def _locate_header(rows, key_headers, max_scan=30):
    """
    自动定位表头行：扫描前 max_scan 行，返回第一个同时包含所有 key_headers 的行。
    返回 (表头行下标, {表头名: 列下标})；找不到返回 (None, {})。
    """
    for i, row in enumerate(rows[:max_scan]):
        if not row:
            continue
        cells = set()
        for c in row:
            if c is None:
                continue
            name = str(c).strip()
            if name:
                cells.add(name)
        if all(k in cells for k in key_headers):
            mapping = {}
            for idx, c in enumerate(row):
                if c is None:
                    continue
                name = str(c).strip()
                if name and name not in mapping:
                    mapping[name] = idx
            return i, mapping
    return None, {}


def _pick(row, hmap, names):
    """按候选表头名取单元格值；找不到返回 None"""
    for n in names:
        idx = hmap.get(n)
        if idx is not None and idx < len(row):
            return row[idx]
    return None


# 预算明细表的列名候选（兼容简繁体/不同写法）
BUDGET_COL_ALIASES = {
    'no': ('預算編號', '预算编号', '預算編號(系統)', '单号'),
    'cat': ('類別', '类别'),
    'dept': ('預算部門代碼', '预算部门代码', '部門代碼', '部门代码'),
    'owner': ('預算負責人', '预算负责人', '負責人', '负责人'),
    'mg': ('Material_Group', 'Material Group', 'MG'),
    'mt': ('Matrial_Type', 'Material_Type', 'Material Type', 'MT'),
    'cust': ('CUST', 'Cust', '客户', '客戶'),
    'cg': ('Category', 'Category ', 'CG'),
    'pcode': ('ProjectCode', 'Project Code', 'PCode', '機種代號'),
    'pname': ('ProjectName', 'Project Name', '機種名稱'),
    'price': ('單價(CNY)', '單價（CNY）', '单价(CNY)', '單價', '单价'),
    'note': ('更正記錄', '更正记录', '備註', '备注'),
}

# 12 个月份的列名候选（数量列）
MONTH_QTY_ALIASES = [
    ('Jan', 'Jan數量', '1月', '一月'),
    ('Feb', 'Feb數量', '2月', '二月'),
    ('Mar', 'Mar數量', '3月', '三月'),
    ('Apr', 'Apr數量', '4月', '四月'),
    ('May', 'May數量', '5月', '五月'),
    ('Jun', 'Jun數量', '6月', '六月'),
    ('Jul', 'Jul數量', '7月', '七月'),
    ('Aug', 'Aug數量', '8月', '八月'),
    ('Sep', 'Sep數量', '9月', '九月'),
    ('Oct', 'Oct數量', '10月', '十月'),
    ('Nov', 'Nov數量', '11月', '十一月'),
    ('Dec', 'Dec數量', '12月', '十二月'),
]


def parse_budget_excel(file_obj, year):
    """
    解析「預算明細」Excel。

    表头行自动定位：扫描前 30 行，找同时含「預算編號」「類別」的行。
    列也按表头名定位（不依赖固定列顺序），因此表头在第几行、
    前面有几行标题/说明都不影响。

    返回 [Budget(...), ...]
    """
    wb = load_workbook(file_obj, data_only=True, read_only=True)
    ws = wb.active
    rows = list(ws.iter_rows(values_only=True))
    wb.close()

    h_idx, hmap = _locate_header(rows, ['預算編號', '類別', '預算部門代碼'])
    if h_idx is None:
        # 放宽：只要含「預算編號」即认为是表头行
        h_idx, hmap = _locate_header(rows, ['預算編號'])
    if h_idx is None:
        raise ValueError('未找到表头行：Excel 中需要包含「預算編號」「類別」「預算部門代碼」等表头')

    # 确认关键列都存在
    missing = []
    for key in ('cat', 'dept', 'pcode'):
        if not any(a in hmap for a in BUDGET_COL_ALIASES[key]):
            missing.append(BUDGET_COL_ALIASES[key][0])
    if missing:
        raise ValueError('表头缺少必要列：%s' % '、'.join(missing))

    # 预加载用户列表：负责人英文名 → 工号（account）匹配用
    from app01.models import UserInfo
    user_list = list(UserInfo.objects.exclude(account='').values('username', 'account'))

    def _match_owners(owner_text):
        """英文名匹配工号，支持 'A、B' 多人；返回 JSON 数组字符串"""
        if not owner_text:
            return '[]'
        # 先整体匹配（可识别 'Melody Wang' 这类含空格的单人名）
        acc = match_owner_account(owner_text, user_list)
        if acc:
            return json.dumps([acc], ensure_ascii=False)
        # 整体匹配失败再按分隔符拆开逐个匹配
        accounts = []
        for name in re.split(r'[、,;/]+', owner_text):
            name = name.strip()
            if not name:
                continue
            a = match_owner_account(name, user_list)
            if a and a not in accounts:
                accounts.append(a)
        return json.dumps(accounts, ensure_ascii=False)

    budget_list = []
    for row in rows[h_idx + 1:]:
        if not row or all(c is None for c in row):
            continue

        cat = _cell_str(_pick(row, hmap, BUDGET_COL_ALIASES['cat']))
        dept = _cell_str(_pick(row, hmap, BUDGET_COL_ALIASES['dept']))
        pcode = _cell_str(_pick(row, hmap, BUDGET_COL_ALIASES['pcode']))

        # 必填三项缺失则视为无效行（表尾统计行、空模板行等）
        if not cat or not dept or not pcode:
            continue

        owner = _cell_str(_pick(row, hmap, BUDGET_COL_ALIASES['owner']))
        mt = _cell_str(_pick(row, hmap, BUDGET_COL_ALIASES['mt']))
        cust = _cell_str(_pick(row, hmap, BUDGET_COL_ALIASES['cust']))
        cg = _cell_str(_pick(row, hmap, BUDGET_COL_ALIASES['cg']))
        pname = _cell_str(_pick(row, hmap, BUDGET_COL_ALIASES['pname']))
        price = Decimal(str(_cell_num(_pick(row, hmap, BUDGET_COL_ALIASES['price']))))
        note = _cell_str(_pick(row, hmap, BUDGET_COL_ALIASES['note']))

        qty_list = [
            Decimal(str(_cell_num(_pick(row, hmap, aliases))))
            for aliases in MONTH_QTY_ALIASES
        ]

        budget_list.append(Budget(
            scope='N',
            year=year,
            cat=cat,
            dept=dept,
            owner=owner,
            owners=_match_owners(owner),
            mg=mg_of(mt),
            mt=mt,
            cust=cust,
            cg=cg,
            pcode=pcode,
            pname=pname,
            price=price,
            jan_qty=qty_list[0], feb_qty=qty_list[1], mar_qty=qty_list[2],
            apr_qty=qty_list[3], may_qty=qty_list[4], jun_qty=qty_list[5],
            jul_qty=qty_list[6], aug_qty=qty_list[7], sep_qty=qty_list[8],
            oct_qty=qty_list[9], nov_qty=qty_list[10], dec_qty=qty_list[11],
            note=note,
        ))
    return budget_list


def parse_actual_excel(file_obj):
    """
    解析月度明细 sheet（22 列，按源 Excel 顺序）：
      0 Plnt / 1 新Plnt / 2 Mvt / 3 Post date / 4 Location / 5 Material
      / 6 Qty / 7 G/L Acct(6417T=領用,6417RC=退還) / 8 Order / 9 Header text
      / 10 Item text / 11 Cost Ctr / 12 Reference / 13 Material Description
      / 14 Standard / 15 ZBW2 / 16 Amount(USD) / 17 Amount(CNY)
      / 18 PCA / 19 Mat.Doc / 20 Line / 21 費用屬性
    派生字段：year/month from Post date, cat from G/L Acct
              mg/mt from Location + Material Description（按 MatRule 匹配）
    """
    wb = load_workbook(file_obj, data_only=True, read_only=True)
    ws = wb.active
    rows = list(ws.iter_rows(values_only=True))
    wb.close()

    # 自动定位表头行（含 Post date 的行），列按表头名映射
    h_idx, hmap = _locate_header(rows, ['Post date'], max_scan=30)
    if h_idx is None:
        h_idx, hmap = _locate_header(rows, ['Post Date'], max_scan=30)

    # 列名候选（表头找不到时回退到固定下标）
    ACTUAL_ALIASES = {
        'plnt': ('Plnt', 'PLNT', 'Plant', '工廠'),
        'new_plnt': ('新Plnt', '新PLNT', 'New Plnt', 'NewPlant'),
        'mvt': ('Mvt', 'MVT', 'Movement'),
        'post_date': ('Post date', 'Post Date', 'POST_DATE', '過帳日期', '过账日期'),
        'location': ('Location', 'LOCATION', '庫位', '库位'),
        'material': ('Material', 'MATERIAL', '物料'),
        'qty': ('Qty', 'QTY', 'Quantity', '數量', '数量'),
        'gl_acct': ('G/L Acct', 'G/L Acct.', 'GL Acct', 'G/L帳戶', 'G/L科目'),
        'order': ('Order', 'ORDER', '訂單', '订单'),
        'header_text': ('Header text', 'Header Text', '抬頭文字', '抬头文本'),
        'item_text': ('Item text', 'Item Text', '項目文字', '项目文本'),
        'cost_ctr': ('Cost Ctr', 'Cost Ctr.', 'Cost Center', '成本中心'),
        'reference': ('Reference', 'REFERENCE', '參考', '参考'),
        'material_desc': ('Material Description', 'Material Desc', '物料說明', '物料描述'),
        'standard': ('Standard', 'STANDARD'),
        'zbw2': ('ZBW2', 'ZBW 2'),
        'amount_usd': ('Amount(USD)', 'Amount (USD)', 'USD', '金額(USD)'),
        'amount_cny': ('Amount(CNY)', 'Amount (CNY)', 'CNY', '金額(CNY)'),
        'pca': ('PCA', 'PCA碼'),
        'mat_doc': ('Mat.Doc', 'Mat. Doc', 'MatDoc', '物料憑證', '物料凭证'),
        'line': ('Line', 'LINE', '行'),
        'fee_attr': ('費用屬性', '费用属性', 'Fee Attribute'),
    }
    # 固定下标回退表
    FALLBACK_IDX = {
        'plnt': 0, 'new_plnt': 1, 'mvt': 2, 'post_date': 3, 'location': 4,
        'material': 5, 'qty': 6, 'gl_acct': 7, 'order': 8, 'header_text': 9,
        'item_text': 10, 'cost_ctr': 11, 'reference': 12, 'material_desc': 13,
        'standard': 14, 'zbw2': 15, 'amount_usd': 16, 'amount_cny': 17,
        'pca': 18, 'mat_doc': 19, 'line': 20, 'fee_attr': 21,
    }

    def cell(row, key):
        """按表头名取值；找不到表头则回退固定下标"""
        names = ACTUAL_ALIASES[key]
        if hmap:
            for n in names:
                idx = hmap.get(n)
                if idx is not None:
                    return row[idx] if idx < len(row) else None
        idx = FALLBACK_IDX[key]
        return row[idx] if idx < len(row) else None

    start = (h_idx + 1) if h_idx is not None else 0
    data_rows = rows[start:]

    # 斜杠日期（如 04/13/2026）存在两种约定：月/日(美式) 与 日/月(欧式)。
    # 单行无法判定（04/05/2026 两边都合法），因此先扫描整批数据：
    # 哪一段出现过 >12 就证明全表是哪个口径；两种都没出现时按 SAP 导出的 MM/DD/YYYY 处理。
    slashed = re.compile(r'^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$')
    day_first_hits = month_first_hits = 0
    for r in data_rows:
        v = cell(r, 'post_date')
        if not isinstance(v, str):
            continue
        m = slashed.match(v.strip())
        if not m:
            continue
        a, b = int(m.group(1)), int(m.group(2))
        if a > 12:
            day_first_hits += 1
        elif b > 12:
            month_first_hits += 1
    day_first = day_first_hits > month_first_hits

    def parse_post_date(val):
        """解析 Post date：支持 Excel 日期类型与字符串（年在前无歧义格式优先）"""
        if isinstance(val, datetime):
            return val.date()
        if isinstance(val, date):
            return val
        if not isinstance(val, str):
            return None
        s = val.strip()
        for fmt in ('%Y-%m-%d', '%Y/%m/%d', '%Y.%m.%d', '%Y%m%d'):
            try:
                return datetime.strptime(s[:10], fmt).date()
            except (ValueError, TypeError):
                continue
        m = slashed.match(s)
        if m:
            a, b, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
            first, second = (a, b) if day_first else (b, a)   # (日, 月)
            try:
                return date(y, second, first)
            except ValueError:
                try:
                    return date(y, first, second)
                except ValueError:
                    return None
        return None

    matrule_list = _get_matrule_list()
    actual_list = []
    for row in data_rows:
        if not row or all(c is None for c in row):
            continue

        post_date_val = parse_post_date(cell(row, 'post_date'))
        if post_date_val is None:
            continue

        year = post_date_val.year
        month = post_date_val.month

        gl_acct = _cell_str(cell(row, 'gl_acct'))
        if 'RC' in gl_acct.upper():
            cat = '退還'
        elif 'T' in gl_acct.upper():
            cat = '領用'
        else:
            cat = ''

        location = _cell_str(cell(row, 'location'))
        material_desc = _cell_str(cell(row, 'material_desc'))
        material = _cell_str(cell(row, 'material'))
        item_text = _cell_str(cell(row, 'item_text'))

        # 匹配 MT
        row_dict = {
            'Location': location,
            'Material Description': material_desc,
            'Material': material,
            'Item text': item_text,
        }
        mt = _match_mt_from_rule(row_dict, matrule_list)
        mg = mg_of(mt)

        mat_doc = _cell_str(cell(row, 'mat_doc'))
        line = _cell_str(cell(row, 'line'))

        if not mat_doc:
            continue

        actual_list.append(ActualRow(
            mat_doc=mat_doc, line=line,
            plnt=_cell_str(cell(row, 'plnt')),
            new_plnt=_cell_str(cell(row, 'new_plnt')),
            mvt=_cell_str(cell(row, 'mvt')),
            post_date=post_date_val,
            location=location,
            material=material,
            qty=Decimal(str(_cell_num(cell(row, 'qty')))),
            gl_acct=gl_acct,
            order=_cell_str(cell(row, 'order')),
            header_text=_cell_str(cell(row, 'header_text')),
            item_text=item_text,
            cost_ctr=_cell_str(cell(row, 'cost_ctr')),
            reference=_cell_str(cell(row, 'reference')),
            material_desc=material_desc,
            standard=_cell_str(cell(row, 'standard')),
            zbw2=_cell_str(cell(row, 'zbw2')),
            amount_usd=Decimal(str(_cell_num(cell(row, 'amount_usd')))),
            amount_cny=Decimal(str(_cell_num(cell(row, 'amount_cny')))),
            pca=_cell_str(cell(row, 'pca')),
            fee_attr=_cell_str(cell(row, 'fee_attr')),
            year=year,
            month=month,
            cat=cat,
            mg=mg,
            mt=mt,
        ))
    return actual_list


# ======================================================================
# 四、比对口径 / 费用比较 聚合函数
# ======================================================================

def _enum_time_compare(b_first, a_first):
    """對比_時間 枚举：A 月份一致 / B 時間提前 N 月 / C 時間延後 N 月"""
    if not b_first or not a_first:
        return '', ''
    d = a_first - b_first
    if d == 0:
        return 'A', 'A. 月份一致'
    if d < 0:
        return 'B', 'B. 時間提前 %d 月' % (-d)
    return 'C', 'C. 時間延後 %d 月' % d


def _enum_qty_compare(bq, aq):
    """對比_數量 枚举：A 數量一致 / B 有預算未執行 / C 預算外增加 / D 增加減少"""
    if not bq and not aq:
        return '', ''
    if not bq and aq:
        return 'C', 'C. 預算外增加領用/退還 %s' % _qty_text(abs(aq))
    if bq and not aq:
        return 'B', 'B. 有預算未執行 %s' % _qty_text(abs(bq))
    if bq == aq:
        return 'A', 'A. 數量一致'
    return 'D', 'D. 增加/減少 領用、退還 %s' % _qty_text(abs(aq - bq))


def _enum_summary(bq, aq, b_first, a_first):
    """對比_匯總說明 枚举（只允许这 4 个取值）：
    A 全年未執行 → B 預算外增加 → D 推遲或提前 N 月 → C 時間與數量一致，單價差異
    """
    if bq and not aq:
        return 'A', 'A. 全年未執行'
    if not bq and aq:
        return 'B', 'B. 預算外增加'
    if b_first and a_first and b_first != a_first:
        d = a_first - b_first
        return 'D', 'D. %s %d 月' % ('推遲' if d > 0 else '提前', abs(d))
    return 'C', 'C. 時間與數量一致，單價差異'


def _qty_text(v):
    """数量展示：整数不带小数点"""
    v = round(float(v or 0), 4)
    return str(int(v)) if abs(v - int(v)) < 1e-9 else str(v)


def _budget_qty_map(b):
    """预算行 → {month: qty}（数量为 0 的月份不保留）"""
    out = {}
    for i, f in enumerate(MONTH_QTY_FIELDS, start=1):
        v = float(getattr(b, f) or 0)
        if v:
            out[i] = v
    return out


def _fv(obj, key, default=''):
    """同时兼容模型实例与 .values() 字典取值（实际明细用 values 查询，省去 1.3 万次模型实例化）"""
    if isinstance(obj, dict):
        return obj.get(key, default)
    return getattr(obj, key, default)


def compare_row_key(year, budget_no, month, cat, dept, mg, mt, cust, pcode):
    """比对行唯一标识（年度+预算编号+月份+类别+部门+MG+MT+CUST+ProjectCode 的 MD5）

    比对表不落库，人工填写内容（差异原因等）靠这个 key 定位到 CompareNote。
    """
    raw = '|'.join('' if x is None else str(x).strip() for x in
                   (year, budget_no, month, cat, dept, mg, mt, cust, pcode))
    return hashlib.md5(raw.encode('utf-8')).hexdigest()


def _sync_budget_refs(old_no, new_no):
    """预算编号变更 / 作废时同步下游引用，避免孤儿与串号

    - 预算内作废：编号改为 `D{id}-{原编号}` 并释放流水，下游一并改成新编号
      → 新预算复用同一流水时字符串不同，不会命中旧推估 / 旧挂接
    - 预算外删除：编号会被回收，下游置空解除关联，避免串到新记录
    """
    if not old_no or old_no == new_no:
        return 0
    n_actual = ActualRow.objects.filter(budget_no=old_no).update(budget_no=new_no)
    n_est = EstimateRow.objects.filter(budget_no=old_no).update(budget_no=new_no)
    for note in CompareNote.objects.filter(budget_no=old_no):
        new_key = compare_row_key(note.year, new_no, note.month, note.cat, note.dept,
                                  note.mg, note.mt, note.cust, note.pcode)
        try:
            note.budget_no = new_no
            note.row_key = new_key
            note.save(update_fields=['budget_no', 'row_key'])
        except Exception as e:
            logger.warning('CompareNote 同步失败 id=%s: %s', note.id, e)
    return n_actual + n_est


def build_compare_rows(budget_qs, actual_qs, estimate_qs=None, year=None):
    """
    输出③ 執行比對表：一行 = 預算編號 + 月份

    口径严格按「比对口径」sheet：
      差异1数量/金额 = 实际 − 预算；执行率 = 实际数量 ÷ 预算数量；
      预算首月 / 执行首月按「预算编号」全年口径取最早有数量的月份；
      量差 = (实际数量 − 预算数量) × 预算单价；
      价差 = 实际数量 × (实际加权单价 − 预算单价)；
      推估未填时默认按预算数量发生。
    未挂接预算编号的实际明细按 月份+類別+部門+MG+MT+CUST+ProjectCode 单独成行。
    """
    year = year or timezone.now().year

    # ===== 预算侧（预算内 + 预算外，结构一致） =====
    budget_map = {}
    for b in budget_qs:
        is_out = b.__class__.__name__ == 'BudgetOut'
        rec = {
            'no': b.no,
            'cat': b.cat or '',
            'dept': b.dept or '',
            'owner': getattr(b, 'owner', '') or '',
            'owners': getattr(b, 'owners', '[]') or '[]',
            'mg': b.mg or mg_of(b.mt or '') or '',
            'mt': b.mt or '',
            'cust': b.cust or '',
            'cg': b.cg or '',
            'pcode': b.pcode or '',
            'pname': b.pname or '',
            'price': float(b.price or 0),
            'model': getattr(b, 'model', '') or '',
            'qty': _budget_qty_map(b),
            'is_out': is_out,
        }
        rec['b_first'] = min(rec['qty']) if rec['qty'] else None
        budget_map[b.no] = rec

    # ProjectCode 兜底：未挂接的实际行按项目编码取预算的名称/Category/单价，避免整行空白
    by_pcode = {}
    for rec in budget_map.values():
        if rec['pcode']:
            by_pcode.setdefault(rec['pcode'], []).append(rec)

    def _fallback(pcode, dept, mg, mt):
        cands = by_pcode.get(pcode) or []
        for c in cands:
            if c['dept'] == dept and c['mg'] == mg and c['mt'] == mt:
                return c
        for c in cands:
            if c['dept'] == dept:
                return c
        return cands[0] if cands else None

    # ===== 实际侧 =====
    actual_map = {}        # (预算编号, 月份) → 汇总
    extra_map = {}         # (月份, 类别, 部门, MG, MT, CUST, ProjectCode) → 汇总
    actual_months = {}     # 预算编号 → {月份}
    for a in actual_qs:
        bno = (_fv(a, 'budget_no', '') or '').strip()
        month_no = _fv(a, 'month', 0)
        qty = float(_fv(a, 'qty', 0) or 0)
        amt = float(_fv(a, 'amount_cny', 0) or 0)
        if bno and bno in budget_map:
            slot = actual_map.setdefault((bno, month_no), {'qty': 0.0, 'amount': 0.0})
            actual_months.setdefault(bno, set()).add(month_no)
        else:
            key = (month_no, _fv(a, 'cat', '') or '', _fv(a, 'cost_ctr', '') or '',
                   _fv(a, 'mg', '') or '', _fv(a, 'mt', '') or '',
                   _fv(a, 'pca', '') or '', _fv(a, 'order', '') or '')
            slot = extra_map.setdefault(key, {'qty': 0.0, 'amount': 0.0})
        slot['qty'] += qty
        slot['amount'] += amt

    a_first_map = {bno: min(ms) for bno, ms in actual_months.items()}

    # ===== 推估（未填默认按预算数量，口径第 12 项）=====
    # 只取必要字段（values），避免 EstimateRow.owner 字段未迁移时整页报错
    est_map = {}
    for r in (estimate_qs or []):
        if isinstance(r, dict):
            est_map[(r['budget_no'], r['month'])] = float(r['est_qty'] or 0)
        else:
            est_map[(r.budget_no, r.month)] = float(r.est_qty or 0)

    rows = []

    def _emit(rec, month, act, extra_fields=None):
        bq = rec['qty'].get(month, 0.0) if rec else 0.0
        price = rec['price'] if rec else (extra_fields or {}).get('price', 0.0)
        bno = rec['no'] if rec else ''
        b_first = rec['b_first'] if rec else None
        aq = act['qty'] if act else 0.0
        aa = act['amount'] if act else 0.0
        a_first = a_first_map.get(bno) if bno else (month if aq else None)
        a_price = (aa / aq) if aq else None
        quantity = est_map.get((bno, month), bq) if bno else 0.0

        diff_qty = aq - bq
        diff_amount = aa - bq * price
        qty_var = diff_qty * price
        price_var = (aq * (a_price - price)) if (a_price is not None and price) else None
        rate = (aq / bq) if bq else None

        t_code, t_text = _enum_time_compare(b_first, a_first)
        q_code, q_text = _enum_qty_compare(bq, aq)
        s_code, s_text = _enum_summary(bq, aq, b_first, a_first)

        row = {
            'budget_no': bno,
            'year': year,
            'month': month,
            'type': (rec['cat'] if rec else (extra_fields or {}).get('cat', '')),
            'dept_code': (rec['dept'] if rec else (extra_fields or {}).get('dept', '')),
            'owners': (rec['owners'] if rec else (extra_fields or {}).get('owners', '[]')),
            'owner': (rec['owner'] if rec else (extra_fields or {}).get('owner', '')),
            'material_group': (rec['mg'] if rec else (extra_fields or {}).get('mg', '')),
            'material_type': (rec['mt'] if rec else (extra_fields or {}).get('mt', '')),
            'cust': (rec['cust'] if rec else (extra_fields or {}).get('cust', '')),
            'category': (rec['cg'] if rec else (extra_fields or {}).get('cg', '')),
            'project_code': (rec['pcode'] if rec else (extra_fields or {}).get('pcode', '')),
            'project_name': (rec['pname'] if rec else (extra_fields or {}).get('pname', '')),
            'model': (rec['model'] if rec else (extra_fields or {}).get('model', '')),
            'unit_price': round(price, 4),
            'budget_qty': round(bq, 4),
            'budget_amount': round(bq * price, 2),
            'actual_qty': round(aq, 4),
            'actual_amount': round(aa, 2),
            'diff_qty': round(diff_qty, 4),
            'diff_amount': round(diff_amount, 2),
            'execution_rate': (round(rate, 4) if rate is not None else None),
            'budget_first_month': b_first,
            'actual_first_month': a_first,
            'time_compare': t_code,
            'time_compare_text': t_text,
            'qty_compare': q_code,
            'qty_compare_text': q_text,
            'summary_enum': s_code,
            'summary_text': s_text,
            'estimate_qty': round(quantity, 4),
            'estimate_amount': round(quantity * price, 2),
            'actual_unit_price': (round(a_price, 4) if a_price is not None else None),
            'qty_variance': round(qty_var, 2),
            'price_variance': (round(price_var, 2) if price_var is not None else None),
            'is_extra': bool(rec is None or rec['is_out']),
            # 人工列（差异原因 / 原因说明 / 改进措施 / 取消标记 / 更新人）→ 由 CompareNote 提供
            'id': None,
            'diff_reason': '',
            'reason_note': '',
            'improvement': '',
            'updated_by': '',
            'cancelled': False,
        }
        row['row_key'] = compare_row_key(
            year, row['budget_no'], row['month'], row['type'], row['dept_code'],
            row['material_group'], row['material_type'], row['cust'], row['project_code'])
        rows.append(row)

    # 1) 预算行：预算有数量的月份 + 该预算编号有实际发生的月份（防止实际发生但预算为 0 的月份漏行）
    for rec in budget_map.values():
        months = set(rec['qty']) | actual_months.get(rec['no'], set())
        for month in sorted(months):
            _emit(rec, month, actual_map.get((rec['no'], month)))

    # 2) 未挂接 / 预算外实际：按维度单独成行
    for (month, cat, dept, mg, mt, cust, pcode), act in extra_map.items():
        fb = _fallback(pcode, dept, mg, mt)
        extra_fields = {
            'cat': cat, 'dept': dept, 'mg': mg, 'mt': mt, 'cust': cust, 'pcode': pcode,
            'cg': fb['cg'] if fb else '',
            'pname': fb['pname'] if fb else '',
            'owners': fb['owners'] if fb else '[]',
            'owner': fb['owner'] if fb else '',
            'model': fb['model'] if fb else '',
            'price': fb['price'] if fb else 0.0,
        }
        _emit(None, month, act, extra_fields)

    # 排序：预算编号 → 月份（空编号的行排在最后）
    rows.sort(key=lambda r: (r['budget_no'] == '', r['budget_no'], r['month']))
    return rows


def build_cost_compare(budget_qs, actual_qs, estimate_qs, cust_bu_list, cust_alias_list=None):
    """
    输出④：费用比较（按 BU / 客户 / 部门 / 月份 汇总）

    cust_bu_list    : CustBU（customer → BU）
    cust_alias_list : CustAlias（预算侧 CUST ↔ 明细侧 PCA），用于把两侧客户统一成同一口径，
                      否则预算的 CUST（如 T88）与明细的 PCA（如 T88AIO）永远落在不同行。
    """
    try:
        rows = []
        # BU 映射（按明细侧客户/ PCA 建）
        bu_map = {}
        for cb in cust_bu_list:
            if hasattr(cb, 'customer'):
                bu_map[cb.customer] = cb.bu
            elif isinstance(cb, dict):
                bu_map[cb.get('customer', '')] = cb.get('bu', '')

        # 客户标准化：明细侧 PCA、预算侧 CUST → 统一标准客户码
        std_by_pca, std_by_cust, pca_by_cust = {}, {}, {}
        for al in (cust_alias_list or []):
            if hasattr(al, 'actual_pca'):
                pca, bcust, std = al.actual_pca, al.budget_cust, (al.std_cust or al.budget_cust)
            else:
                pca, bcust, std = al.get('actual_pca', ''), al.get('budget_cust', ''), (
                        al.get('std_cust') or al.get('budget_cust', ''))
            if pca:
                std_by_pca[pca] = std or pca
            if bcust:
                std_by_cust[bcust] = std or bcust
                if pca:
                    pca_by_cust[bcust] = pca

        def bu_of(cust, is_actual):
            """客户 → BU：明细侧直接查；预算侧先按别名换成明细侧客户（PCA）再查"""
            if is_actual and cust in bu_map:
                return bu_map[cust]
            pca = pca_by_cust.get(cust)
            if pca and pca in bu_map:
                return bu_map[pca]
            return bu_map.get(cust, '未分类')

        def new_slot():
            return {'budget_qty': 0.0, 'budget_amount': 0.0,
                    'actual_qty': 0.0, 'actual_amount': 0.0,
                    'est_qty': 0.0, 'est_amount': 0.0,
                    'has_actual': False}

        agg = {}

        month_qty_fields = [
            'jan_qty', 'feb_qty', 'mar_qty', 'apr_qty', 'may_qty', 'jun_qty',
            'jul_qty', 'aug_qty', 'sep_qty', 'oct_qty', 'nov_qty', 'dec_qty',
        ]
        # 预算编号 → (BU, 标准客户, 部门, 单价)：推估按编号回填到同一分组
        info_by_no = {}

        for b in budget_qs:
            std = std_by_cust.get(b.cust, b.cust)
            bu = bu_of(b.cust, False)
            price = float(b.price or 0)
            info_by_no[b.no] = (bu, std, b.dept or '', price)
            for mi, fld in enumerate(month_qty_fields, start=1):
                qty = float(getattr(b, fld) or 0)
                if qty == 0:
                    continue
                key = (bu, std, b.dept, mi)
                slot = agg.setdefault(key, new_slot())
                slot['budget_qty'] += qty
                slot['budget_amount'] += qty * price

        # 实际：PCA → 标准客户；未配置 BU 时回退到所挂预算编号所属客户
        for a in actual_qs:
            pca = _fv(a, 'pca', '') or ''
            std = std_by_pca.get(pca, pca)
            bu = bu_of(pca, True)
            if bu == '未分类':
                bno = (_fv(a, 'budget_no', '') or '').strip()
                if bno and bno in info_by_no:
                    bu = info_by_no[bno][0]
                    std = info_by_no[bno][1] or std
            key = (bu, std, _fv(a, 'cost_ctr', '') or '', _fv(a, 'month', 0))
            slot = agg.setdefault(key, new_slot())
            slot['actual_qty'] += float(_fv(a, 'qty', 0) or 0)
            slot['actual_amount'] += float(_fv(a, 'amount_cny', 0) or 0)
            slot['has_actual'] = True

        # 推估：同一 (预算编号, 月份) 只取最新版本（按 version 升序写入，后者覆盖），
        # 否则 12 个版本会被重复累加，金额虚高十几倍
        est_cells = {}
        for r in (estimate_qs or []):
            bno = r['budget_no'] if isinstance(r, dict) else r.budget_no
            month = r['month'] if isinstance(r, dict) else r.month
            qty = float((r['est_qty'] if isinstance(r, dict) else r.est_qty) or 0)
            est_cells[(bno, month)] = qty
        for (bno, month), qty in est_cells.items():
            info = info_by_no.get(bno)
            if not info:
                continue
            bu, std, dept, price = info
            slot = agg.setdefault((bu, std, dept, month), new_slot())
            slot['est_qty'] += qty
            slot['est_amount'] += qty * price

        for (bu, cust, dept, month), vals in agg.items():
            vals['bu'] = bu
            vals['cust'] = cust
            vals['dept'] = dept
            vals['month'] = month
            vals['diff_amount'] = round(vals['actual_amount'] - vals['budget_amount'], 2)
            vals['execution_rate'] = round(
                vals['actual_amount'] / vals['budget_amount'], 4
            ) if vals['budget_amount'] else 0
            for k in ('budget_qty', 'actual_qty', 'est_qty'):
                vals[k] = round(vals[k], 4)
            for k in ('budget_amount', 'actual_amount', 'est_amount'):
                vals[k] = round(vals[k], 2)
            # 前端列名对齐：推估列读 estimate_qty / estimate_amount
            vals['estimate_qty'] = vals['est_qty']
            vals['estimate_amount'] = vals['est_amount']
            rows.append(vals)

        rows.sort(key=lambda r: (r['bu'], r['dept'], r['month']))
        return rows
    except Exception as e:
        logger.exception('build_cost_compare fail')
        raise
