# -*- coding: utf-8 -*-
"""
从 Excel 一键导入 Budget6417 配置数据（开发/生产通用）。

用法：
  python manage.py budget6417_import_config --file "C:\\path\\to\\config.xlsx"

特性：
  - 幂等：重复运行不产生重复数据（按每张表唯一键 update_or_create）
  - 容错：某行出错会跳过该行继续导入其他行，最后列出所有错误
  - 支持 6 张配置表：MatRule / CustAlias / CustBU / Machine / MachinePhase / OwnerMap
"""
import os
import sys
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = '从 Excel 导入 Budget6417 配置数据'

    def add_arguments(self, parser):
        parser.add_argument('--file', type=str, required=True, help='Excel 文件路径（.xlsx）')

    def handle(self, *args, **options):
        from Budget6417.config_io import import_config

        file_path = options['file']
        if not os.path.exists(file_path):
            self.stderr.write(self.style.ERROR('文件不存在: %s' % file_path))
            sys.exit(1)

        self.stdout.write('正在读取: %s' % os.path.abspath(file_path))

        report = import_config(file_path)

        self.stdout.write('')
        self.stdout.write(self.style.MIGRATE_HEADING('=== 导入结果 ==='))
        total_imported = 0
        total_updated = 0
        total_errors = 0
        for s in report['sheets']:
            status = 'OK' if not s['errors'] else 'WARN'
            self.stdout.write(
                '  [%-4s] %s  新增=%d  更新=%d  跳过=%d'
                % (status, s['sheet'], s['imported'], s['updated'], s['skipped'])
            )
            for err in s['errors']:
                self.stdout.write('         ' + self.style.WARNING(err))
            total_imported += s['imported']
            total_updated += s['updated']
            total_errors += len(s['errors'])

        self.stdout.write('')
        self.stdout.write(
            '汇总: 处理 %d 张表, 新增 %d 条, 更新 %d 条, 错误 %d 条'
            % (report['total_sheets'], total_imported, total_updated, total_errors)
        )

        if total_errors:
            self.stdout.write(self.style.WARNING('部分行导入失败，请检查上方错误信息后修正 Excel 重新导入（幂等，不会重复）。'))
            sys.exit(1)
        else:
            self.stdout.write(self.style.SUCCESS('全部导入成功！'))
