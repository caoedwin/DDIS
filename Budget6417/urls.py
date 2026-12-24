# -*- coding: utf-8 -*-
"""
Budget6417 URL 路由
"""
from django.urls import path, include
from rest_framework.routers import DefaultRouter
from . import views

app_name = 'Budget6417'

router = DefaultRouter()
router.register(r'budget', views.BudgetViewSet)
router.register(r'budget-out', views.BudgetOutViewSet)
router.register(r'actual', views.ActualRowViewSet)
router.register(r'estimate-version', views.EstimateVersionViewSet)
router.register(r'estimate-row', views.EstimateRowViewSet)
router.register(r'mat-rule', views.MatRuleViewSet)
router.register(r'cust-alias', views.CustAliasViewSet)
router.register(r'cust-bu', views.CustBUViewSet)
router.register(r'category-option', views.CategoryOptionViewSet)
router.register(r'owner-map', views.OwnerMapViewSet)
router.register(r'machine', views.MachineViewSet)
router.register(r'machine-phase', views.MachinePhaseViewSet)
router.register(r'phase-change', views.PhaseChangeLogViewSet)
router.register(r'compare', views.CompareViewSet, basename='compare')
router.register(r'cost', views.CostViewSet, basename='cost')
router.register(r'config-log', views.ConfigLogViewSet, basename='config-log')

urlpatterns = [
    # 根入口：/Budget6417 → dashboard（RBAC 菜单点击时使用）
    path('', views.index, name='index'),
    # 配置数据一键导入（前端 el-upload 上传 Excel）
    path('api/config/import/', views.config_import, name='config_import'),
    # 下载配置导入模板
    path('api/config/template/<str:kind>/', views.config_template_download, name='config_template'),
    # 配置数据就绪检查（原型「数据就绪检查」）
    path('api/config/readiness/', views.config_readiness, name='config_readiness'),
    # 预算部门 / 客户下拉（部门取 PersonalInfo 当年主档，客户取已用 CUST）
    path('api/config/options/', views.config_options, name='config_options'),
    # 筛选下拉选项（取自当年已有数据的去重值）
    path('api/filter-options/', views.filter_options, name='filter_options'),
    # 年份下拉选项（只返回库里已有数据的年份）
    path('api/year-options/', views.year_options, name='year_options'),
    # 预算编码规则（只读：规则定义 + 流水使用情况）
    path('api/code-rule/', views.code_rule_overview, name='code_rule_overview'),
    # 比对说明保存（差異原因 / 原因說明 / 改進措施 / 審核狀態 / 取消標記）
    path('api/compare-note/save/', views.compare_note_save, name='compare_note_save'),
    # 页面入口
    path('page/budget/',        views.budget_page,       name='budget_page'),
    path('page/budget/upload/', views.budget_upload,     name='budget_upload'),
    # 下载「預算明細」上传模板（static/src/modelfiles/預算明細.xlsx）
    path('api/budget/upload/template/', views.budget_template_download, name='budget_template'),
    path('page/actual/',        views.actual_page,       name='actual_page'),
    path('page/actual/upload/', views.actual_upload,     name='actual_upload'),
    # 下载「6417明細-實際」上传模板（static/src/modelfiles/6417明細-實際.xlsx）
    path('api/actual/upload/template/', views.actual_template_download, name='actual_template'),
    path('page/actual/assign/', views.assign_budget_no,  name='actual_assign'),
    path('page/estimate/',      views.estimate_page,     name='estimate_page'),
    path('page/compare/',       views.compare_page,      name='compare_page'),
    path('page/cost/',          views.cost_page,         name='cost_page'),
    path('page/config/',        views.config_page,       name='config_page'),
    # API
    path('api/', include(router.urls)),
]
