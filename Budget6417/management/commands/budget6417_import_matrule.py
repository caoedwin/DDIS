# -*- coding: utf-8 -*-
"""一键导入「物料分类规则」并按新规则回填月度明细的 Matrial_Type / Material_Group

服务器上直接用（无需手工录入）：

  # ① 只导入规则（用设计方案文件即可，会自动找「物料分类规则」工作表、自动定位表头）
  python manage.py budget6417_import_matrule "D:/path/领退预算管理系统_设计方案_20261207.xlsx"

  # ② 导入规则后顺手回填全部月度明细的 mg / mt
  python manage.py budget6417_import_matrule "D:/path/xxx.xlsx" --rebuild-actual

  # ③ 只想看看会导入什么，不写库
  python manage.py budget6417_import_matrule "D:/path/xxx.xlsx" --dry-run

解析规则与「配置 → 导入配置」共用 Budget6417.matrule_io，两条入口行为一致。
"""
import os

from openpyxl import load_workbook
from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone

from Budget6417 import matrule_io
from Budget6417.models import ActualRow
from Budget6417.utils import mg_of


class Command(BaseCommand):
    help = '导入「物料分类规则」Excel（可回填月度明细的 mg/mt）'

    def add_arguments(self, parser):
        parser.add_argument('xlsx', help='Excel 文件路径（设计方案文件或规则表均可）')
        parser.add_argument('--sheet', default='', help='工作表名（默认自动找含「物料分类规则」的表）')
        parser.add_argument('--year', type=int, default=0, help='缺省生效年度，默认当年')
        parser.add_argument('--rebuild-actual', action='store_true', help='导入后回填全部月度明细的 mg/mt')
        parser.add_argument('--dry-run', action='store_true', help='只解析预览，不写数据库')

    # ------------------------------------------------------------------
    def handle(self, *args, **options):
        path = options['xlsx']
        if not os.path.exists(path):
            raise CommandError('文件不存在：' + path)
        year = options['year'] or timezone.now().year

        wb = load_workbook(path, data_only=True, read_only=True)
        sheet_name = self._pick_sheet(wb, options['sheet'])
        rows = list(wb[sheet_name].iter_rows(values_only=True))
        wb.close()

        header_idx, col_map = matrule_io.locate_header(rows)
        if header_idx is None:
            raise CommandError('找不到表头行（需包含「优先级」列）：' + sheet_name)

        self.stdout.write('工作表：%s；表头行：第 %d 行；识别列：%s' % (
            sheet_name, header_idx + 1, ', '.join(sorted(col_map.keys()))))

        parsed = matrule_io.parse_rows(
            rows[header_idx + 1:], col_map, year,
            warn=lambda m: self.stdout.write(self.style.WARNING('  ' + m)))
        if not parsed:
            raise CommandError('没有解析到任何规则，请检查表头与数据')

        self.stdout.write('解析到 %d 条规则：' % len(parsed))
        for r in parsed:
            self.stdout.write('  P%-3s %-22s %-4s %-28s -> %-14s MG=%s' % (
                r['priority'], r['obj'], r['how'], r['val'][:28], r['mt'], r['mg'] or '(自动)'))

        if options['dry_run']:
            self.stdout.write(self.style.WARNING('dry-run：未写入数据库'))
            return

        created, updated = matrule_io.upsert_matrules(parsed)
        self.stdout.write(self.style.SUCCESS(
            'MatRule 导入完成：新增 %d 条，更新 %d 条' % (created, updated)))

        if options['rebuild_actual']:
            self._rebuild_actual()

    # ------------------------------------------------------------------
    def _pick_sheet(self, wb, sheet):
        if sheet:
            if sheet not in wb.sheetnames:
                raise CommandError('工作表不存在：%s（可选：%s）' % (sheet, ', '.join(wb.sheetnames)))
            return sheet
        for name in wb.sheetnames:
            if '物料分类规则' in name or '物料分類規則' in name or 'MatRule' in name:
                return name
        # 名字对不上时按表头判断
        for name in wb.sheetnames:
            rows = []
            for i, row in enumerate(wb[name].iter_rows(values_only=True)):
                rows.append(row)
                if i >= matrule_io.HEADER_SCAN:
                    break
            if matrule_io.looks_like_matrule(rows):
                return name
        return wb.sheetnames[0]

    def _rebuild_actual(self):
        """按当前规则回填全部月度明细的 Matrial_Type / Material_Group（按命中结果分组批量 update）"""
        from Budget6417.views import _match_mt_from_rule, _get_matrule_list
        rules = _get_matrule_list()
        if not rules:
            self.stdout.write(self.style.WARNING('没有规则，跳过回填'))
            return

        total = 0
        buckets = {}   # (mt, mg) -> [id, ...]
        qs = ActualRow.objects.all().only(
            'id', 'location', 'material_desc', 'material', 'item_text', 'mt', 'mg')
        for a in qs.iterator(chunk_size=2000):
            total += 1
            mt = _match_mt_from_rule({
                'Location': a.location,
                'Material Description': a.material_desc,
                'Material': a.material,
                'Item text': a.item_text,
            }, rules)
            if not mt:
                continue
            new_mg = mg_of(mt)
            if a.mt == mt and a.mg == new_mg:
                continue
            buckets.setdefault((mt, new_mg), []).append(a.id)

        updated = 0
        for (mt, mg), ids in buckets.items():
            for i in range(0, len(ids), 500):
                chunk = ids[i:i + 500]
                updated += ActualRow.objects.filter(id__in=chunk).update(mt=mt, mg=mg)

        self.stdout.write(self.style.SUCCESS(
            '月度明细回填完成：共 %d 条，更新 %d 条（未命中规则的保持原值）' % (total, updated)))
