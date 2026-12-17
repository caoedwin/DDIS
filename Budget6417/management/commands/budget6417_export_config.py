# -*- coding: utf-8 -*-
"""
导出当前 Budget6417 配置数据到 Excel（备份用）。

用法：
  python manage.py budget6417_export_config --file backup.xlsx
"""
import os
import sys
from datetime import datetime
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = '导出当前 Budget6417 配置数据到 Excel（备份）'

    def add_arguments(self, parser):
        parser.add_argument('--file', type=str, default='', help='输出文件路径（默认带时间戳）')

    def handle(self, *args, **options):
        from Budget6417.config_io import export_config

        output = options['file']
        if not output:
            output = 'budget6417_config_backup_%s.xlsx' % datetime.now().strftime('%Y%m%d_%H%M%S')

        abs_path = os.path.abspath(output)
        path, total = export_config(abs_path)
        self.stdout.write(self.style.SUCCESS('已导出 %d 条配置到: %s' % (total, path)))
