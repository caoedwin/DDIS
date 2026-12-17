# -*- coding: utf-8 -*-
"""比对说明表：执行比对表的人工列（差异原因 / 原因说明 / 改进措施 / 审核状态 / 取消标记）落库

数据库需执行：python manage.py migrate Budget6417
"""
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('Budget6417', '0004_estimaterow_owner'),
    ]

    operations = [
        migrations.CreateModel(
            name='CompareNote',
            fields=[
                ('id', models.AutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('row_key', models.CharField(db_index=True, max_length=64, unique=True, verbose_name='行标识')),
                ('year', models.IntegerField(db_index=True, verbose_name='年度')),
                ('budget_no', models.CharField(blank=True, db_index=True, default='', max_length=40, verbose_name='預算編號')),
                ('month', models.IntegerField(verbose_name='月份')),
                ('cat', models.CharField(blank=True, default='', max_length=8, verbose_name='類別')),
                ('dept', models.CharField(blank=True, default='', max_length=30, verbose_name='部門代碼')),
                ('mg', models.CharField(blank=True, default='', max_length=6, verbose_name='Material_Group')),
                ('mt', models.CharField(blank=True, default='', max_length=40, verbose_name='Matrial_Type')),
                ('cust', models.CharField(blank=True, default='', max_length=20, verbose_name='CUST')),
                ('pcode', models.CharField(blank=True, default='', max_length=30, verbose_name='ProjectCode')),
                ('diff_reason', models.CharField(blank=True, default='', max_length=200, verbose_name='差異原因')),
                ('reason_note', models.TextField(blank=True, default='', verbose_name='原因說明')),
                ('improvement', models.TextField(blank=True, default='', verbose_name='改進措施')),
                ('audit_status', models.CharField(blank=True, choices=[('未审核', '未审核'), ('审核中', '审核中'), ('已通过', '已通过'), ('已驳回', '已驳回')], default='', max_length=20, verbose_name='審核狀態')),
                ('cancelled', models.BooleanField(default=False, verbose_name='取消標記')),
                ('updated_by', models.CharField(blank=True, default='', max_length=50, verbose_name='更新人')),
                ('created_at', models.DateTimeField(auto_now_add=True, verbose_name='创建时间')),
                ('updated_at', models.DateTimeField(auto_now=True, verbose_name='更新时间')),
            ],
            options={
                'verbose_name': '比对说明',
                'verbose_name_plural': '比对说明',
                'ordering': ['-updated_at'],
            },
        ),
    ]
