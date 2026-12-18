# -*- coding: utf-8 -*-
"""
Budget6417 Django Admin 注册
"""
from django.contrib import admin
from .models import (
    Budget, BudgetOut, ActualRow, EstimateVersion, EstimateRow,
    MatRule, CustAlias, CustBU, Machine, MachinePhase,
    PhaseChangeLog, CodeSeq, OwnerMap, ConfigLog, CategoryOption,
    CompareNote,
)


@admin.register(Budget)
class BudgetAdmin(admin.ModelAdmin):
    list_display = ('no', 'scope', 'year', 'cat', 'dept', 'owner', 'mg', 'mt',
                    'cust', 'pcode', 'price', 'model', 'created_at')
    list_filter = ('year', 'scope', 'cat', 'dept', 'cust', 'mt', 'mg')
    search_fields = ('no', 'pcode', 'owner', 'model', 'pname')
    readonly_fields = ('no', 'created_at', 'updated_at')
    list_per_page = 500


@admin.register(BudgetOut)
class BudgetOutAdmin(BudgetAdmin):
    list_display = ('no', 'year', 'cat', 'dept', 'owner', 'mg', 'mt',
                    'cust', 'pcode', 'price', 'note', 'created_at')
    list_filter = ('year', 'cat', 'dept', 'cust', 'mt', 'mg')  # BudgetOut 没有 scope
    readonly_fields = ('no', 'created_at', 'updated_at')
    list_per_page = 500


@admin.register(ActualRow)
class ActualRowAdmin(admin.ModelAdmin):
    list_display = ('mat_doc', 'line', 'post_date', 'year', 'month', 'gl_acct',
                    'order', 'cost_ctr', 'pca', 'mg', 'mt', 'qty', 'amount_cny',
                    'budget_no', 'owner_assign')
    list_filter = ('year', 'month', 'gl_acct', 'cost_ctr', 'pca', 'mg', 'mt')
    search_fields = ('mat_doc', 'order', 'budget_no', 'material_desc')
    list_per_page = 500


@admin.register(EstimateVersion)
class EstimateVersionAdmin(admin.ModelAdmin):
    list_display = ('year', 'version', 'month', 'owner', 'created_at')
    list_filter = ('year', 'month')


@admin.register(EstimateRow)
class EstimateRowAdmin(admin.ModelAdmin):
    list_display = ('version', 'budget_no', 'month', 'est_qty', 'cancelled')
    list_per_page = 500


@admin.register(MatRule)
class MatRuleAdmin(admin.ModelAdmin):
    list_display = ('priority', 'obj', 'how', 'val', 'mt', 'mg', 'since_year')
    list_filter = ('obj', 'since_year')
    ordering = ['priority']
    list_per_page = 500


@admin.register(CustAlias)
class CustAliasAdmin(admin.ModelAdmin):
    list_display = ('budget_cust', 'actual_pca', 'std_cust', 'site', 'since_year')
    list_filter = ('since_year', 'site')
    list_per_page = 500


@admin.register(CustBU)
class CustBUAdmin(admin.ModelAdmin):
    list_display = ('customer', 'std_customer', 'bu', 'since_year')
    list_filter = ('bu', 'since_year')
    list_per_page = 500


@admin.register(Machine)
class MachineAdmin(admin.ModelAdmin):
    list_display = ('pcode', 'model', 'cust', 'owner', 'api_synced_at')
    search_fields = ('pcode', 'model')
    list_per_page = 500


@admin.register(MachinePhase)
class MachinePhaseAdmin(admin.ModelAdmin):
    list_display = ('machine', 'phase', 'month', 'qty')


@admin.register(PhaseChangeLog)
class PhaseChangeLogAdmin(admin.ModelAdmin):
    list_display = ('machine', 'phase', 'from_month', 'to_month', 'affected_qty', 'action', 'done', 'changed_at')
    list_filter = ('action', 'done')


@admin.register(CodeSeq)
class CodeSeqAdmin(admin.ModelAdmin):
    list_display = ('year', 'dept', 'used')


@admin.register(OwnerMap)
class OwnerMapAdmin(admin.ModelAdmin):
    list_display = ('username', 'account')


@admin.register(ConfigLog)
class ConfigLogAdmin(admin.ModelAdmin):
    list_display = ('config_type', 'target', 'operator', 'since_year', 'created_at')
    list_filter = ('config_type', 'since_year')


@admin.register(CategoryOption)
class CategoryOptionAdmin(admin.ModelAdmin):
    list_display = ('code', 'name', 'sort', 'active', 'updated_at')
    list_editable = ('name', 'sort', 'active')
    search_fields = ('code', 'name')


@admin.register(CompareNote)
class CompareNoteAdmin(admin.ModelAdmin):
    """执行比对表的人工列（差异原因 / 原因说明 / 改进措施 / 取消标记）"""
    list_display = ('budget_no', 'month', 'cat', 'dept', 'mg', 'mt', 'cust', 'pcode',
                    'diff_reason', 'updated_by', 'updated_at')
    list_filter = ('year', 'month', 'cat', 'cancelled')
    search_fields = ('budget_no', 'pcode', 'dept', 'cust', 'diff_reason',
                     'reason_note', 'improvement', 'updated_by', 'row_key')
    readonly_fields = ('row_key', 'created_at', 'updated_at')
    list_per_page = 500
