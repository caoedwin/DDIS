# -*- coding: utf-8 -*-
"""
Budget6417 DRF 序列化器
"""
from rest_framework import serializers
from .models import (
    Budget, BudgetOut, ActualRow, EstimateVersion, EstimateRow,
    MatRule, CustAlias, CustBU, Machine, MachinePhase,
    PhaseChangeLog, CodeSeq, OwnerMap, ConfigLog, CategoryOption,
)
from .utils import owner_display


class BudgetSerializer(serializers.ModelSerializer):
    """owner_display：负责人统一显示为「英文名（账号）」，由 owners 账号数组换算"""

    owner_display = serializers.SerializerMethodField()

    class Meta:
        model = Budget
        fields = '__all__'
        read_only_fields = ('no', 'mg', 'created_at', 'updated_at')

    def get_owner_display(self, obj):
        return owner_display(obj.owners, obj.owner)


class BudgetOutSerializer(serializers.ModelSerializer):
    owner_display = serializers.SerializerMethodField()

    class Meta:
        model = BudgetOut
        fields = '__all__'
        read_only_fields = ('no', 'mg', 'created_by', 'created_at', 'updated_at')

    def get_owner_display(self, obj):
        return owner_display(obj.owners, obj.owner)


class ActualRowSerializer(serializers.ModelSerializer):
    class Meta:
        model = ActualRow
        fields = '__all__'
        read_only_fields = ('mg', 'created_at')


class EstimateVersionSerializer(serializers.ModelSerializer):
    class Meta:
        model = EstimateVersion
        fields = '__all__'
        read_only_fields = ('created_at',)


class EstimateRowSerializer(serializers.ModelSerializer):
    class Meta:
        model = EstimateRow
        fields = '__all__'
        read_only_fields = ('created_at',)


class MatRuleSerializer(serializers.ModelSerializer):
    class Meta:
        model = MatRule
        fields = '__all__'
        read_only_fields = ('mg', 'created_at', 'updated_at')


class CustAliasSerializer(serializers.ModelSerializer):
    class Meta:
        model = CustAlias
        fields = '__all__'


class CategoryOptionSerializer(serializers.ModelSerializer):
    class Meta:
        model = CategoryOption
        fields = '__all__'


class CustBUSerializer(serializers.ModelSerializer):
    class Meta:
        model = CustBU
        fields = '__all__'


class MachineSerializer(serializers.ModelSerializer):
    class Meta:
        model = Machine
        fields = '__all__'


class MachinePhaseSerializer(serializers.ModelSerializer):
    class Meta:
        model = MachinePhase
        fields = '__all__'


class PhaseChangeLogSerializer(serializers.ModelSerializer):
    class Meta:
        model = PhaseChangeLog
        fields = '__all__'


class CodeSeqSerializer(serializers.ModelSerializer):
    class Meta:
        model = CodeSeq
        fields = '__all__'


class OwnerMapSerializer(serializers.ModelSerializer):
    class Meta:
        model = OwnerMap
        fields = '__all__'


class ConfigLogSerializer(serializers.ModelSerializer):
    class Meta:
        model = ConfigLog
        fields = '__all__'
