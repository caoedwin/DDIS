# -*- coding: utf-8 -*-
"""
生成 Budget6417 配置数据导入模板 Excel。

用法：
  python manage.py budget6417_config_template                  # 默认输出到 Budget6417/fixtures/config_template.xlsx
  python manage.py budget6417_config_template --file my.xlsx   # 自定义路径
"""
import os
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = '生成 Budget6417 配置数据导入模板 Excel'

    def add_arguments(self, parser):
        parser.add_argument('--file', type=str, default='',
                            help='输出文件路径（默认 Budget6417/fixtures/budget6417_config_template.xlsx）')

    def handle(self, *args, **options):
        from Budget6417.config_io import generate_template
        from django.conf import settings

        output = options['file']
        if not output:
            fixtures_dir = os.path.join(settings.BASE_DIR, 'Budget6417', 'fixtures')
            if not os.path.exists(fixtures_dir):
                os.makedirs(fixtures_dir)
            output = os.path.join(fixtures_dir, 'budget6417_config_template.xlsx')

        abs_path = os.path.abspath(output)
        generate_template(abs_path)
        self.stdout.write(self.style.SUCCESS('模板已生成: %s' % abs_path))
        self.stdout.write('共 %d 张配置表（含使用说明 sheet）。请编辑后用 budget6417_import_config 导入。' % 6)
