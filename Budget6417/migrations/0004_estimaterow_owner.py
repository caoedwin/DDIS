# -*- coding: utf-8 -*-
"""推估明细按行记录推估人与填写时间

数据库需执行：python manage.py migrate Budget6417
"""
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('Budget6417', '0003_seed_categoryoption'),
    ]

    operations = [
        migrations.AddField(
            model_name='estimaterow',
            name='owner',
            field=models.CharField(blank=True, default='', max_length=50, verbose_name='推估人'),
        ),
        migrations.AddField(
            model_name='estimaterow',
            name='updated_at',
            field=models.DateTimeField(blank=True, null=True, verbose_name='填写时间'),
        ),
    ]
