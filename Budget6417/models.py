# -*- coding: utf-8 -*-
"""
Budget6417 数据模型（领退预算管理系统）

核心实体：
  1. Budget         - 年度预算行（预算内，每年12个月数量 + 单价 → 自动算金额）
  2. BudgetOut      - 预算外行（实际有发生但预算明细无对应行）
  3. ActualRow      - 实际月度明细（SAP 凭证，每月上传）
  4. CompareRow     - 预算执行比对（Budget + ActualRow 聚合后产出）
  5. EstimateRow    - 月度推估（Budget 的逐月人工推估，按版本留存）

配置实体（管理员维护）：
  6. MatRule        - 物料分类规则（22条，优先级匹配 MT → MG）
  7. CustAlias      - 客户别名映射（预算侧 CUST ↔ 明细侧 PCA）
  8. CustBU         - 客户 BU 对应（用于费用比较）
  9. Machine        - 机种主档（从机种 API 同步）
 10. MachinePhase   - 机种 Phase 时间（机种 + Phase → 月份，可自动迁移）
 11. CodeSeq        - 预算编码流水（年度 + 部门 独立自增，可回收）
 12. OwnerMap       - 负责人英文名→账号 映射（Excel 上传时自动匹配用）
 13. ConfigLog      - 配置变更历史（历年快照，按 year 维度保留）
"""
from django.db import models
import json


class Budget(models.Model):
    """年度预算行（预算内）"""
    YESNO = (('領用', '領用'), ('退還', '退還'))
    CAT_LIST = (
        ('NPI', 'NPI'), ('INV', 'INV'), ('OSR', 'OSR'), ('SW SUS', 'SW SUS'),
        ('A(EVT)', 'A（EVT）'), ('B(FVT)', 'B（FVT）'), ('C(SIT)', 'C（SIT）'),
    )

    # 编码字段（保存时由系统生成）
    no = models.CharField('預算編號', max_length=40, unique=True, db_index=True)
    scope = models.CharField('预算类型', max_length=4, choices=(('N', '预算内'), ('W', '预算外')), default='N')
    year = models.IntegerField('年度', db_index=True)

    # 基础字段（与 Excel「預算明細」一致）
    cat = models.CharField('類別', max_length=8, choices=YESNO)
    dept = models.CharField('預算部門代碼', max_length=30, db_index=True)
    owner = models.CharField('預算負責人', max_length=100, help_text='显示串，如 Bruce_Mei、Lilith_Yao')
    owners = models.TextField('負責人賬號列表', blank=True, default='[]', help_text='JSON 数组，如 ["bruce.mei","lilith.yao"]')
    mg = models.CharField('Material_Group', max_length=6)
    mt = models.CharField('Matrial_Type', max_length=40, db_index=True)
    cust = models.CharField('CUST', max_length=20, db_index=True)
    cg = models.CharField('Category', max_length=10, choices=CAT_LIST)
    pcode = models.CharField('ProjectCode', max_length=30, db_index=True)
    pname = models.CharField('ProjectName', max_length=200, blank=True)
    price = models.DecimalField('單價(CNY)', max_digits=14, decimal_places=4)

    # 12 个月数量（金额 = 单价 × 数量，不用存）
    jan_qty = models.DecimalField('Jan 數量', max_digits=12, decimal_places=2, default=0)
    feb_qty = models.DecimalField('Feb 數量', max_digits=12, decimal_places=2, default=0)
    mar_qty = models.DecimalField('Mar 數量', max_digits=12, decimal_places=2, default=0)
    apr_qty = models.DecimalField('Apr 數量', max_digits=12, decimal_places=2, default=0)
    may_qty = models.DecimalField('May 數量', max_digits=12, decimal_places=2, default=0)
    jun_qty = models.DecimalField('Jun 數量', max_digits=12, decimal_places=2, default=0)
    jul_qty = models.DecimalField('Jul 數量', max_digits=12, decimal_places=2, default=0)
    aug_qty = models.DecimalField('Aug 數量', max_digits=12, decimal_places=2, default=0)
    sep_qty = models.DecimalField('Sep 數量', max_digits=12, decimal_places=2, default=0)
    oct_qty = models.DecimalField('Oct 數量', max_digits=12, decimal_places=2, default=0)
    nov_qty = models.DecimalField('Nov 數量', max_digits=12, decimal_places=2, default=0)
    dec_qty = models.DecimalField('Dec 數量', max_digits=12, decimal_places=2, default=0)

    note = models.CharField('更正记录', max_length=500, blank=True, default='')
    model = models.CharField('机种', max_length=120, blank=True, db_index=True)
    phase = models.CharField('Phase', max_length=20, blank=True)

    created_at = models.DateTimeField('创建时间', auto_now_add=True)
    updated_at = models.DateTimeField('更新时间', auto_now=True)
    deleted = models.BooleanField('已删除（可回收流水）', default=False)

    class Meta:
        verbose_name = '年度预算'
        verbose_name_plural = verbose_name
        ordering = ['no']

    def qty_list(self):
        return [float(self.jan_qty or 0), float(self.feb_qty or 0), float(self.mar_qty or 0),
                float(self.apr_qty or 0), float(self.may_qty or 0), float(self.jun_qty or 0),
                float(self.jul_qty or 0), float(self.aug_qty or 0), float(self.sep_qty or 0),
                float(self.oct_qty or 0), float(self.nov_qty or 0), float(self.dec_qty or 0)]

    def total_qty(self):
        return sum(self.qty_list())

    def owners_array(self):
        try:
            return json.loads(self.owners or '[]')
        except Exception:
            return []

    def toJSON(self):
        d = {}
        for f in self._meta.fields:
            d[f.name] = getattr(self, f.name)
        d['m'] = self.qty_list()
        d['totalQty'] = self.total_qty()
        return json.dumps(d, default=str, ensure_ascii=False)


class BudgetOut(models.Model):
    """预算外登记（结构同 Budget，但走不同流水池，保存后仍可编辑）"""
    no = models.CharField('預算編號', max_length=40, unique=True, db_index=True)
    year = models.IntegerField('年度', db_index=True)

    cat = models.CharField('類別', max_length=8, choices=(('領用', '領用'), ('退還', '退還')))
    dept = models.CharField('預算部門代碼', max_length=30, db_index=True)
    owner = models.CharField('預算負責人', max_length=100)
    owners = models.TextField('負責人賬號列表', blank=True, default='[]')
    mg = models.CharField('Material_Group', max_length=6)
    mt = models.CharField('Matrial_Type', max_length=40, db_index=True)
    cust = models.CharField('CUST', max_length=20, db_index=True)
    cg = models.CharField('Category', max_length=10, choices=Budget.CAT_LIST)
    pcode = models.CharField('ProjectCode', max_length=30, db_index=True)
    pname = models.CharField('ProjectName', max_length=200, blank=True)
    price = models.DecimalField('單價(CNY)', max_digits=14, decimal_places=4)

    jan_qty = models.DecimalField('Jan 數量', max_digits=12, decimal_places=2, default=0)
    feb_qty = models.DecimalField('Feb 數量', max_digits=12, decimal_places=2, default=0)
    mar_qty = models.DecimalField('Mar 數量', max_digits=12, decimal_places=2, default=0)
    apr_qty = models.DecimalField('Apr 數量', max_digits=12, decimal_places=2, default=0)
    may_qty = models.DecimalField('May 數量', max_digits=12, decimal_places=2, default=0)
    jun_qty = models.DecimalField('Jun 數量', max_digits=12, decimal_places=2, default=0)
    jul_qty = models.DecimalField('Jul 數量', max_digits=12, decimal_places=2, default=0)
    aug_qty = models.DecimalField('Aug 數量', max_digits=12, decimal_places=2, default=0)
    sep_qty = models.DecimalField('Sep 數量', max_digits=12, decimal_places=2, default=0)
    oct_qty = models.DecimalField('Oct 數量', max_digits=12, decimal_places=2, default=0)
    nov_qty = models.DecimalField('Nov 數量', max_digits=12, decimal_places=2, default=0)
    dec_qty = models.DecimalField('Dec 數量', max_digits=12, decimal_places=2, default=0)

    note = models.CharField('登记原因', max_length=500, blank=True, default='预算明细无对应行')

    created_by = models.CharField('创建人账号', max_length=50, blank=True, default='', db_index=True,
                                  help_text='普通用户只能编辑/删除自己新增的记录')
    created_at = models.DateTimeField('创建时间', auto_now_add=True)
    updated_at = models.DateTimeField('更新时间', auto_now=True)

    class Meta:
        verbose_name = '预算外专案推估登记（T/W/E）'
        verbose_name_plural = verbose_name


class ActualRow(models.Model):
    """实际月度明细（SAP 凭证，字段与 Excel 22 列完全一致）"""
    NO_LIST = (
        ('6417T', '6417T 領用'), ('6417RC', '6417RC 退還'),
    )

    # 去重键：Mat.Doc + Line
    mat_doc = models.CharField('Mat.Doc', max_length=30, db_index=True)
    line = models.CharField('Line', max_length=10)

    plnt = models.CharField('Plnt', max_length=10, blank=True)
    new_plnt = models.CharField('新Plnt', max_length=10, blank=True)
    mvt = models.CharField('Mvt', max_length=10, blank=True)
    post_date = models.DateField('Post date', db_index=True)
    location = models.CharField('Location', max_length=10, db_index=True)
    material = models.CharField('Material', max_length=30, blank=True)
    qty = models.DecimalField('Qty', max_digits=14, decimal_places=4)
    gl_acct = models.CharField('G/L Acct', max_length=10, choices=NO_LIST, db_index=True)
    order = models.CharField('Order (ProjectCode)', max_length=30, db_index=True)
    header_text = models.CharField('Header text', max_length=200, blank=True)
    item_text = models.CharField('Item text', max_length=200, blank=True)
    cost_ctr = models.CharField('Cost Ctr (部门代码)', max_length=30, db_index=True)
    reference = models.CharField('Reference', max_length=50, blank=True)
    material_desc = models.CharField('Material Description', max_length=200, blank=True)
    standard = models.CharField('Standard', max_length=50, blank=True)
    zbw2 = models.CharField('ZBW2', max_length=20, blank=True)
    amount_usd = models.DecimalField('Amount(USD)', max_digits=14, decimal_places=2, default=0)
    amount_cny = models.DecimalField('Amount(CNY)', max_digits=14, decimal_places=2, default=0, db_index=True)
    pca = models.CharField('PCA (明细侧客户)', max_length=20, db_index=True)
    fee_attr = models.CharField('費用屬性', max_length=50, blank=True)

    # 系统派生字段
    year = models.IntegerField('年度', db_index=True)
    month = models.IntegerField('月份', db_index=True)
    cat = models.CharField('類別', max_length=8, choices=(('領用', '領用'), ('退還', '退還')))
    mg = models.CharField('Material_Group', max_length=6, db_index=True)
    mt = models.CharField('Matrial_Type', max_length=40, db_index=True)

    # 负责人挂接（每月由负责人手动填写，用于比对）
    budget_no = models.CharField('對應預算編號', max_length=40, blank=True, db_index=True,
                                 help_text='由预算负责人每月手动挂接')
    owner_assign = models.CharField('挂接人', max_length=50, blank=True)
    assign_at = models.DateTimeField('挂接时间', null=True, blank=True)

    created_at = models.DateTimeField('创建时间', auto_now_add=True)

    class Meta:
        verbose_name = '实际月度明细'
        verbose_name_plural = verbose_name
        unique_together = [('mat_doc', 'line')]

    @property
    def unit_price(self):
        """实际单价 = 加权平均（金额 / 数量）"""
        if not self.qty:
            return 0
        return float(self.amount_cny) / float(self.qty)


class EstimateVersion(models.Model):
    """推估版本（记录每次保存的版本快照）"""
    year = models.IntegerField('年度', db_index=True)
    version = models.IntegerField('第 N 次推估', db_index=True)
    month = models.IntegerField('报表月份')
    owner = models.CharField('推估人', max_length=50)
    created_at = models.DateTimeField('保存时间', auto_now_add=True)

    class Meta:
        verbose_name = '推估版本'
        verbose_name_plural = verbose_name
        unique_together = [('year', 'version')]


class EstimateRow(models.Model):
    """推估明细行（版本 + 预算行 + 12 个月推估数量 + 取消标记）"""
    version = models.ForeignKey(EstimateVersion, on_delete=models.CASCADE, related_name='rows')
    budget_no = models.CharField('預算編號', max_length=40, db_index=True)
    month = models.IntegerField('预算月份', help_text='该行对应的预算月份（1-12）')

    est_qty = models.DecimalField('本次推估数量', max_digits=12, decimal_places=2, default=0)
    cancelled = models.CharField('專案是否取消', max_length=2, choices=(('Y', '是'), ('N', '否')), default='N')

    # 每条推估数据各自记录填写人 / 填写时间（不是版本级）
    owner = models.CharField('推估人', max_length=50, blank=True, default='')
    updated_at = models.DateTimeField('填写时间', null=True, blank=True)

    created_at = models.DateTimeField('创建时间', auto_now_add=True)

    class Meta:
        verbose_name = '推估明细'
        verbose_name_plural = verbose_name
        index_together = [('version', 'budget_no')]


# ============== 配置实体 ==============

class MatRule(models.Model):
    """物料分类规则（优先级匹配 → MT → 自动带 MG）"""
    priority = models.IntegerField('优先级', unique=True, help_text='数字小的优先匹配')
    obj = models.CharField('匹配对象', max_length=30,
                           choices=(('Location', 'Location'), ('Material Description', 'Material Description'),
                                    ('Material', 'Material'), ('Item text', 'Item text')))
    how = models.CharField('匹配方式', max_length=10,
                           choices=(('包含', '包含'), ('等于', '等于'), ('正则', '正则'), ('前缀', '前缀')))
    val = models.CharField('匹配取值', max_length=200, help_text='匹配到的值（正则/关键词）')
    mt = models.CharField('Matrial_Type', max_length=40, help_text='匹配后归为哪个类型')
    mg = models.CharField('Material_Group', max_length=6, help_text='由 mt 唯一决定，不手输')
    example = models.CharField('示例', max_length=200, blank=True, default='')
    since_year = models.IntegerField('生效年度', help_text='规则从哪一年开始生效，用于历年快照')

    created_at = models.DateTimeField('创建时间', auto_now_add=True)
    updated_at = models.DateTimeField('更新时间', auto_now=True)

    class Meta:
        verbose_name = '物料分类规则'
        verbose_name_plural = verbose_name
        ordering = ['priority']

    def save(self, *args, **kwargs):
        # MG 由 MT 自动带出，保证唯一映射
        from .utils import mg_of
        self.mg = mg_of(self.mt) or self.mg
        super().save(*args, **kwargs)


class CustAlias(models.Model):
    """客户别名映射：预算侧 CUST ↔ 明细侧 PCA"""
    budget_cust = models.CharField('预算侧 CUST', max_length=20, db_index=True)
    actual_pca = models.CharField('明细侧 PCA', max_length=20, db_index=True)
    std_cust = models.CharField('标准客户码', max_length=20, blank=True, help_text='统一口径')
    site = models.CharField('厂区', max_length=10, blank=True, help_text='KS / CD')
    note = models.CharField('说明', max_length=200, blank=True, default='')
    since_year = models.IntegerField('生效年度', db_index=True)

    created_at = models.DateTimeField('创建时间', auto_now_add=True)
    updated_at = models.DateTimeField('更新时间', auto_now=True)

    class Meta:
        verbose_name = '客户别名映射'
        verbose_name_plural = verbose_name
        unique_together = [('actual_pca', 'since_year')]


class CustBU(models.Model):
    """客户 BU 对应（用于费用比较 BU 汇总）"""
    customer = models.CharField('客户别', max_length=20, db_index=True)
    std_customer = models.CharField('标准客户码', max_length=20, blank=True)
    bu = models.CharField('BU', max_length=20, db_index=True,
                          choices=(('PCRD3', 'PCRD3'), ('APRD2', 'APRD2'), ('APDQA', 'APDQA')))
    note = models.CharField('说明', max_length=200, blank=True, default='')
    since_year = models.IntegerField('生效年度', db_index=True)

    created_at = models.DateTimeField('创建时间', auto_now_add=True)
    updated_at = models.DateTimeField('更新时间', auto_now=True)

    class Meta:
        verbose_name = '客户 BU 对应'
        verbose_name_plural = verbose_name
        unique_together = [('customer', 'bu', 'since_year')]


class CategoryOption(models.Model):
    """Category 类别选项（可在配置页维护）

    预算行的 Category 只能从这里选择，默认内置：
    A(EVT) / B(FVT) / C(SIT) / INV / OSR
    """
    code = models.CharField('Category 值', max_length=30, unique=True, db_index=True)
    name = models.CharField('说明', max_length=100, blank=True)
    sort = models.IntegerField('排序', default=0)
    active = models.BooleanField('启用', default=True)

    created_at = models.DateTimeField('创建时间', auto_now_add=True)
    updated_at = models.DateTimeField('更新时间', auto_now=True)

    class Meta:
        verbose_name = 'Category 类别'
        verbose_name_plural = verbose_name
        ordering = ('sort', 'code')

    def __str__(self):
        return self.code


class Machine(models.Model):
    """机种主档（从机种 API 同步）"""
    pcode = models.CharField('ProjectCode', max_length=30, unique=True, db_index=True)
    model = models.CharField('机种名称', max_length=200, db_index=True)
    cust = models.CharField('客户别', max_length=20, blank=True)
    owner = models.CharField('负责人', max_length=50, blank=True)
    api_synced_at = models.DateTimeField('API 同步时间', null=True, blank=True)

    created_at = models.DateTimeField('创建时间', auto_now_add=True)
    updated_at = models.DateTimeField('更新时间', auto_now=True)

    class Meta:
        verbose_name = '机种主档'
        verbose_name_plural = verbose_name


class MachinePhase(models.Model):
    """机种 Phase 时间（Phase 时间变更时自动迁移预算月份）"""
    machine = models.ForeignKey(Machine, on_delete=models.CASCADE, related_name='phases')
    phase = models.CharField('Phase', max_length=20, help_text='EVT / DVT / PVT / MP')
    month = models.IntegerField('Phase 发生月份', help_text='1-12')
    qty = models.DecimalField('Phase 数量', max_digits=12, decimal_places=2, default=0)

    class Meta:
        verbose_name = '机种 Phase'
        verbose_name_plural = verbose_name
        unique_together = [('machine', 'phase')]


class PhaseChangeLog(models.Model):
    """Phase 变更记录（时间迁移的审计日志）"""
    machine = models.ForeignKey(Machine, on_delete=models.CASCADE)
    phase = models.CharField('Phase', max_length=20)
    from_month = models.IntegerField('原月份')
    to_month = models.IntegerField('新月份')
    affected_qty = models.DecimalField('影响数量', max_digits=12, decimal_places=2, default=0)
    affected_budget_no = models.CharField('影响的预算编号', max_length=40, blank=True)
    action = models.CharField('动作', max_length=20, choices=(
        ('auto_migrate', '自动迁移'), ('manual', '手动调整')
    ))
    done = models.BooleanField('已执行', default=False)
    changed_at = models.DateTimeField('变更时间', auto_now_add=True)

    class Meta:
        verbose_name = 'Phase 变更记录'
        verbose_name_plural = verbose_name
        ordering = ['-changed_at']


class CodeSeq(models.Model):
    """预算编码流水（年度 + 部门 独立自增；删除可回收）"""
    year = models.IntegerField('年度', db_index=True)
    dept = models.CharField('部门代码', max_length=30, db_index=True)
    used = models.IntegerField('已用最大流水', default=0, help_text='保存成功时更新')
    # 可选：保留已删除的流水号作为可回收池（简化版暂时不用，按 MAX+1 取号）

    class Meta:
        verbose_name = '编码流水'
        verbose_name_plural = verbose_name
        unique_together = [('year', 'dept')]


class OwnerMap(models.Model):
    """负责人英文名 → app01.UserInfo.account 映射（Excel 上传时自动匹配用）"""
    username = models.CharField('英文名', max_length=64, unique=True, db_index=True)
    account = models.CharField('账号', max_length=64, db_index=True)

    class Meta:
        verbose_name = '负责人映射'
        verbose_name_plural = verbose_name


class CompareNote(models.Model):
    """比对说明（执行比对表的人工列：差异原因 / 原因说明 / 改进措施 / 取消标记）

    比对表本身由系统实时聚合（不落库），人工填写部分单独存本表，
    用 row_key（年度+预算编号+月份+类别+部门+MG+MT+CUST+ProjectCode 的 MD5）唯一定位一行。
    """

    row_key = models.CharField('行标识', max_length=64, unique=True, db_index=True)
    year = models.IntegerField('年度', db_index=True)
    budget_no = models.CharField('預算編號', max_length=40, blank=True, default='', db_index=True)
    month = models.IntegerField('月份')
    cat = models.CharField('類別', max_length=8, blank=True, default='')
    dept = models.CharField('部門代碼', max_length=30, blank=True, default='')
    mg = models.CharField('Material_Group', max_length=6, blank=True, default='')
    mt = models.CharField('Matrial_Type', max_length=40, blank=True, default='')
    cust = models.CharField('CUST', max_length=20, blank=True, default='')
    pcode = models.CharField('ProjectCode', max_length=30, blank=True, default='')

    diff_reason = models.CharField('差異原因', max_length=200, blank=True, default='')
    reason_note = models.TextField('原因說明', blank=True, default='')
    improvement = models.TextField('改進措施', blank=True, default='')
    cancelled = models.BooleanField('取消標記', default=False)

    updated_by = models.CharField('更新人', max_length=50, blank=True, default='')
    created_at = models.DateTimeField('创建时间', auto_now_add=True)
    updated_at = models.DateTimeField('更新时间', auto_now=True)

    class Meta:
        verbose_name = '比对说明'
        verbose_name_plural = verbose_name
        ordering = ['-updated_at']

    def __str__(self):
        return '%s / %s月' % (self.budget_no or '(未挂接)', self.month)


class ConfigLog(models.Model):
    """配置变更历史（历年快照，按 year 维度保留）"""
    config_type = models.CharField('配置类型', max_length=30,
                                   choices=(('MatRule', '物料分类规则'), ('CustAlias', '客户别名'),
                                            ('CustBU', '客户 BU'), ('CodeRule', '编码规则')))
    target = models.CharField('对象', max_length=200, help_text='被变更的具体记录标识')
    changed = models.TextField('变更内容', help_text='JSON：{field: {old, new}}')
    operator = models.CharField('操作人', max_length=50)
    since_year = models.IntegerField('影响年度', db_index=True)
    created_at = models.DateTimeField('变更时间', auto_now_add=True)

    class Meta:
        verbose_name = '配置变更历史'
        verbose_name_plural = verbose_name
        ordering = ['-created_at']
