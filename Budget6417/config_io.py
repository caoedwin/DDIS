# -*- coding: utf-8 -*-
"""
Budget6417 配置数据 Excel 导入/导出核心函数。
被 management commands 和 views.py 上传 API 共用。
"""
import os
from datetime import datetime
from decimal import Decimal, InvalidOperation

try:
    from openpyxl import Workbook, load_workbook
    from openpyxl.styles import Font, PatternFill, Alignment
    from openpyxl.utils import get_column_letter
except ImportError:
    Workbook = None

from .config_schema import (
    CONFIG_SHEETS, get_model_class, sheet_by_name, col_headers, header_to_field,
)


# ============== 生成 Excel 模板 ==============
def generate_template(output_path):
    """
    生成带表头 + 示例行的配置模板 Excel。
    返回生成的文件路径。
    """
    if Workbook is None:
        raise RuntimeError('openpyxl 未安装，请执行 pip install openpyxl')

    wb = Workbook()
    # 删除默认 sheet
    default = wb.active
    wb.remove(default)

    header_font = Font(bold=True, color='FFFFFF')
    header_fill = PatternFill(start_color='4472C4', end_color='4472C4', fill_type='solid')
    help_font = Font(italic=True, color='808080', size=9)
    center = Alignment(horizontal='center', vertical='center')

    for schema in CONFIG_SHEETS:
        ws = wb.create_sheet(title=schema['sheet_name'][:31])  # Excel sheet 名最长 31 字符

        headers = col_headers(schema)
        # 第 1 行：表头
        for col_idx, h in enumerate(headers, 1):
            cell = ws.cell(row=1, column=col_idx, value=h)
            cell.font = header_font
            cell.fill = header_fill
            cell.alignment = center

        # 第 2 行：必填标记 + 帮助说明
        for col_idx, col_def in enumerate(schema['columns'], 1):
            _header, _field, required, choices, help_text = col_def
            mark = '*必填' if required else '可选'
            choices_text = ''
            if choices:
                choices_text = '（' + '/'.join(choices) + '）'
            ws.cell(row=2, column=col_idx, value=mark + choices_text + (' ' + help_text if help_text else '')).font = help_font

        # 第 3 行起：示例数据
        row_num = 3
        for ex in schema.get('examples', []):
            for col_idx, col_def in enumerate(schema['columns'], 1):
                field = col_def[1]
                ws.cell(row=row_num, column=col_idx, value=ex.get(field, ''))
            row_num += 1

        # 冻结表头 + 自动列宽
        ws.freeze_panes = 'A2'
        for col_idx, _ in enumerate(headers, 1):
            max_len = len(str(headers[col_idx - 1]))
            for r in range(1, row_num):
                val = ws.cell(row=r, column=col_idx).value
                if val is not None:
                    max_len = max(max_len, min(len(str(val)) + 2, 40))
            ws.column_dimensions[get_column_letter(col_idx)].width = max_len + 2

    # 加一个说明 sheet
    intro = wb.create_sheet(title='使用说明', index=0)
    intro.cell(row=1, column=1, value='Budget6417 配置数据导入模板').font = Font(bold=True, size=14)
    intro_lines = [
        '',
        '【如何使用】',
        '1. 每个工作表对应一张配置表，第 1 行是列名，第 2 行是说明，第 3 行起是示例数据。',
        '2. 把示例数据替换成你的真实数据；可以直接在示例行后面追加更多行。',
        '3. 标 *必填 的列必须填写；带（选项/选项）的列只能填括号里的值。',
        '4. Material_Group 列可留空，系统会根据 Matrial_Type 自动带出。',
        '5. MachinePhase 表的 ProjectCode 必须先在 Machine 表中存在。',
        '',
        '【导入方式（开发/生产通用）】',
        '  命令行：  python manage.py budget6417_import_config --file "C:\\path\\config.xlsx"',
        '  前端上传：配置页 → 「导入配置」按钮 → 选择文件 → 上传',
        '',
        '【导出备份】',
        '  python manage.py budget6417_export_config --file "backup.xlsx"',
        '',
        '【幂等说明】',
        '  重复导入不会产生重复数据，系统按每张表的唯一键做「有则更新、无则新增」。',
        '  例如 MatRule 按「优先级」匹配，CustAlias 按「明细侧PCA + 生效年度」匹配。',
    ]
    for i, line in enumerate(intro_lines, 2):
        intro.cell(row=i, column=1, value=line)
    intro.column_dimensions['A'].width = 80

    wb.save(output_path)
    return output_path


# ============== 从 Excel 导入配置 ==============
def _to_int(val):
    if val is None or val == '':
        return None
    try:
        return int(val)
    except (ValueError, TypeError):
        try:
            return int(float(val))
        except (ValueError, TypeError):
            raise ValueError('不是合法整数: %r' % val)


def _to_decimal(val):
    if val is None or val == '':
        return Decimal('0')
    try:
        return Decimal(str(val))
    except (InvalidOperation, ValueError, TypeError):
        raise ValueError('不是合法数字: %r' % val)


def import_config(file_source):
    """
    从 Excel 文件导入配置数据。

    file_source: 文件路径字符串 或 类文件对象（UploadedFile / BytesIO）
    返回 report dict：
      {
        'total_sheets': N,
        'sheets': [
          {'sheet': name, 'imported': N, 'updated': N, 'skipped': N, 'errors': [str,...]},
          ...
        ],
        'ok': bool,
      }
    """
    if Workbook is None:
        raise RuntimeError('openpyxl 未安装')

    wb = load_workbook(file_source, data_only=True, read_only=True)

    report = {'total_sheets': 0, 'sheets': [], 'skipped': [], 'ok': True}

    for ws in wb.worksheets:
        sheet_name = ws.title
        schema = sheet_by_name(sheet_name)

        # 工作表名对不上时，按「表头内容」再识别一次物料分类规则
        # （客户文件常见叫 Sheet1 / 物料分类规则，且表头不在第 1 行）
        if not schema and _is_matrule_sheet(ws):
            sheet_report = _import_matrule_sheet(ws)
            report['total_sheets'] += 1
            report['sheets'].append(sheet_report)
            if sheet_report['errors'] or not (sheet_report['imported'] + sheet_report['updated']):
                report['ok'] = False
            continue

        if not schema:
            # 客户别名 / 客户BU：客户给的文件 sheet 名不固定，按表头识别
            sheet_report = _import_cust_sheet(ws)
            if sheet_report:
                report['total_sheets'] += 1
                report['sheets'].append(sheet_report)
                if sheet_report['errors'] or not (sheet_report['imported'] + sheet_report['updated']):
                    report['ok'] = False
                continue

        if not schema:
            # 跳过「使用说明」等非配置 sheet
            report['skipped'].append(sheet_name)
            continue
        report['total_sheets'] += 1

        sheet_report = _import_sheet(ws, schema)
        report['sheets'].append(sheet_report)
        if sheet_report['errors']:
            report['ok'] = False

    # 一张配置表都没识别到：必须明确告知，否则用户会误以为导入成功
    if report['total_sheets'] == 0:
        report['ok'] = False
        report['message'] = '未识别到任何配置表：工作表名需包含配置表名（如物料分类规则），或表头需包含「优先级 / 匹配对象 / 匹配内容」'

    return report


def _read_rows(ws, limit=None):
    """读取工作表行（limit 用于只看表头区，避免大表全量载入）"""
    rows = []
    for i, row in enumerate(ws.iter_rows(values_only=True)):
        rows.append(row)
        if limit and i + 1 >= limit:
            break
    return rows


def _is_matrule_sheet(ws):
    """按表头判断是否为物料分类规则表（客户文件常叫 Sheet1 / 物料分类规则）"""
    try:
        from . import matrule_io
        return matrule_io.looks_like_matrule(_read_rows(ws, 40))
    except Exception:
        logger.exception('_is_matrule_sheet fail')
        return False


def _import_matrule_sheet(ws):
    """导入物料分类规则（表头自适应、列名/中文值兼容），返回统一结构的报告"""
    from . import matrule_io

    warnings = []
    sheet_report = {
        'sheet': ws.title, 'imported': 0, 'updated': 0, 'skipped': 0,
        'errors': [], 'warnings': warnings,
    }
    try:
        rows = _read_rows(ws)
        parsed, _ = matrule_io.parse_workbook_sheet(rows=rows, warn=warnings.append)
        if not parsed:
            sheet_report['errors'].append(
                '未解析到任何规则，请检查表头是否为：优先级 / 匹配对象 / 匹配方式 / 匹配内容 / Matrial_Type')
            return sheet_report
        created, updated = matrule_io.upsert_matrules(parsed)
        sheet_report['imported'] = created
        sheet_report['updated'] = updated
    except Exception as e:
        logger.exception('导入物料分类规则失败')
        sheet_report['errors'].append(str(e))
    return sheet_report


def _import_cust_sheet(ws):
    """导入客户别名映射 / 客户 BU 对应（表头自适应）；不是这两类表时返回 None"""
    from . import cust_io

    rows = _read_rows(ws)
    kind, header_idx, col_map = cust_io.detect(rows)
    if not kind:
        return None

    warnings = []
    sheet_report = {
        'sheet': ws.title + ('（客户别名）' if kind == 'alias' else '（客户BU）'),
        'imported': 0, 'updated': 0, 'skipped': 0,
        'errors': [], 'warnings': warnings,
    }
    try:
        parsed = cust_io.parse(kind, rows[header_idx + 1:], col_map, warn=warnings.append)
        if not parsed:
            sheet_report['errors'].append('未解析到数据行，请检查表头是否为：预算侧编码 / 实际侧编码（或 客戶 / BU）')
            return sheet_report
        created, updated = cust_io.upsert(kind, parsed)
        sheet_report['imported'] = created
        sheet_report['updated'] = updated
    except Exception as e:
        logger.exception('导入客户配置失败')
        sheet_report['errors'].append(str(e))
    return sheet_report


def _import_sheet(ws, schema):
    """导入单个 worksheet，返回该 sheet 的报告"""
    model = get_model_class(schema['model'])
    h2f = header_to_field(schema)
    col_defs = schema['columns']
    # field -> (required, choices)
    field_meta = {c[1]: (c[2], c[3]) for c in col_defs}

    # 读取表头（第 1 行）
    rows = ws.iter_rows(values_only=True)
    try:
        header_row = next(rows)
    except StopIteration:
        return {'sheet': schema['sheet_name'], 'imported': 0, 'updated': 0, 'skipped': 0, 'errors': ['空表']}

    # 构建 header → column index
    col_idx_map = {}
    for idx, h in enumerate(header_row):
        if h is not None and str(h).strip() in h2f:
            col_idx_map[h2f[str(h).strip()]] = idx

    imported = 0
    updated = 0
    skipped = 0
    errors = []

    for row_num, row in enumerate(rows, start=2):
        # 跳过说明行（第 2 行是帮助说明，不以数据开头）—— 但说明行可能也像数据
        # 简单判断：如果「必填字段」都为空，跳过
        row_dict = {}
        for field, idx in col_idx_map.items():
            val = row[idx] if idx < len(row) else None
            if val is not None:
                val = str(val).strip()
                if val == '':
                    val = None
            row_dict[field] = val

        # 全空行跳过
        if all(v is None for v in row_dict.values()):
            continue

        # 跳过第 2 行帮助说明（匹配 *必填 字样）
        if any(v and '*必填' in str(v) for v in row_dict.values()):
            continue

        try:
            created, obj = _upsert_row(model, schema, row_dict, field_meta, row_num)
            if created:
                imported += 1
            else:
                updated += 1
        except Exception as e:
            errors.append('第 %d 行: %s' % (row_num, str(e)))
            skipped += 1

    return {
        'sheet': schema['sheet_name'],
        'imported': imported,
        'updated': updated,
        'skipped': skipped,
        'errors': errors,
    }


def _upsert_row(model, schema, row_dict, field_meta, row_num):
    """解析单行数据并 update_or_create"""
    unique_fields = schema['unique']
    fk_map = schema['fk_map']

    # 外键列在 Excel 里用的是 excel_field（如 pcode），model 字段是 fk_field（如 machine）
    # 收集所有 fk 输入列名，普通字段循环时跳过它们
    fk_excel_fields = set()
    for fk_field, (fk_model_name, fk_lookup_field, excel_field) in fk_map.items():
        fk_excel_fields.add(excel_field)

    # 构造用于 lookup 的 kwargs 和 defaults
    defaults = {}
    lookup = {}

    # 1. 先解析外键字段
    resolved_fk = {}
    for fk_field, (fk_model_name, fk_lookup_field, excel_field) in fk_map.items():
        fk_model = get_model_class(fk_model_name)
        fk_val = row_dict.get(excel_field)
        if fk_val is None:
            raise ValueError('%s 不能为空' % excel_field)
        try:
            fk_obj = fk_model.objects.get(**{fk_lookup_field: fk_val})
        except fk_model.DoesNotExist:
            raise ValueError('找不到 %s=%s 对应的记录，请先在 %s 表中添加' % (fk_lookup_field, fk_val, fk_model_name))
        except fk_model.MultipleObjectsReturned:
            raise ValueError('%s=%s 对应多条记录' % (fk_lookup_field, fk_val))
        resolved_fk[fk_field] = fk_obj

    # 2. 解析普通字段（跳过外键输入列，外键已在上面解析）
    for col_def in schema['columns']:
        header, field, required, choices, help_text = col_def
        if field in fk_excel_fields:
            continue
        val = row_dict.get(field)
        if val is None:
            if required:
                raise ValueError('%s 必填' % header)
            continue

        # choices 校验
        if choices and val not in choices:
            raise ValueError('%s 只能填 %s，当前值「%s」' % (header, '/'.join(choices), val))

        # 类型转换
        field_obj = model._meta.get_field(field)
        try:
            from django.db import models as dj_models
            if isinstance(field_obj, dj_models.IntegerField):
                val = _to_int(val)
                if val is None:
                    raise ValueError('%s 必填' % header)
            elif isinstance(field_obj, dj_models.DecimalField):
                val = _to_decimal(val)
        except ValueError:
            raise
        except Exception:
            pass  # 其他类型保持字符串

        defaults[field] = val

    # 3. 组装 lookup（unique 字段）
    for uf in unique_fields:
        if uf in resolved_fk:
            lookup[uf] = resolved_fk[uf]
        elif uf in defaults:
            lookup[uf] = defaults[uf]
        elif uf in row_dict:
            # 可能是 fk 的 excel 列名没进 defaults（如 machine 不在 defaults 里，unique 用 machine）
            # 已经在 resolved_fk 里处理过
            pass

    # 4. defaults 合并外键
    for fk_field, fk_obj in resolved_fk.items():
        defaults[fk_field] = fk_obj

    # 5. update_or_create
    obj, created = model.objects.update_or_create(defaults=defaults, **lookup)
    return created, obj


# ============== 导出当前配置到 Excel（备份） ==============
def export_config(output_path):
    """把当前数据库中的配置数据导出到 Excel（不含示例，含表头说明）"""
    if Workbook is None:
        raise RuntimeError('openpyxl 未安装')

    wb = Workbook()
    default = wb.active
    wb.remove(default)

    header_font = Font(bold=True, color='FFFFFF')
    header_fill = PatternFill(start_color='4472C4', end_color='4472C4', fill_type='solid')
    center = Alignment(horizontal='center', vertical='center')

    total = 0
    for schema in CONFIG_SHEETS:
        model = get_model_class(schema['model'])
        ws = wb.create_sheet(title=schema['sheet_name'][:31])
        headers = col_headers(schema)
        h2f = header_to_field(schema)
        fk_map = schema['fk_map']

        for col_idx, h in enumerate(headers, 1):
            cell = ws.cell(row=1, column=col_idx, value=h)
            cell.font = header_font
            cell.fill = header_fill
            cell.alignment = center

        row_num = 2
        qs = model.objects.all().order_by('id')
        for obj in qs:
            for col_idx, col_def in enumerate(schema['columns'], 1):
                field = col_def[1]
                if field in fk_map:
                    fk_model_name, fk_lookup_field, excel_field = fk_map[field]
                    fk_obj = getattr(obj, field)
                    val = getattr(fk_obj, fk_lookup_field) if fk_obj else ''
                else:
                    val = getattr(obj, field, '')
                    if val is None:
                        val = ''
                ws.cell(row=row_num, column=col_idx, value=val)
            row_num += 1
            total += 1

        ws.freeze_panes = 'A2'
        for col_idx in range(1, len(headers) + 1):
            ws.column_dimensions[get_column_letter(col_idx)].width = 18

    wb.save(output_path)
    return output_path, total
