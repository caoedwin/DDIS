# -*- coding: utf-8 -*-
"""内置 Category 默认值（幂等）：A(EVT) / B(FVT) / C(SIT) / INV / OSR

生产环境只需执行 migrate 即自动写入，随后可在「配置 → Category 类别」页维护。
"""
from django.db import migrations

SEED = [
    ('A(EVT)', 'EVT 工程验证', 1),
    ('B(FVT)', 'FVT 功能验证', 2),
    ('C(SIT)', 'SIT 系统整合测试', 3),
    ('INV', 'Investigation 调查', 4),
    ('OSR', 'OSR', 5),
]


def forwards(apps, schema_editor):
    CategoryOption = apps.get_model('Budget6417', 'CategoryOption')
    for code, name, sort in SEED:
        CategoryOption.objects.get_or_create(
            code=code, defaults={'name': name, 'sort': sort, 'active': True})


def backwards(apps, schema_editor):
    CategoryOption = apps.get_model('Budget6417', 'CategoryOption')
    CategoryOption.objects.filter(code__in=[c for c, _, _ in SEED]).delete()


class Migration(migrations.Migration):

    dependencies = [
        ('Budget6417', '0002_categoryoption'),
    ]

    operations = [
        migrations.RunPython(forwards, backwards),
    ]
