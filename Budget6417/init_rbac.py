# -*- coding: utf-8 -*-
"""
Budget6417 RBAC 权限初始化脚本（精简版）

设计思路：
  RBAC 中间件用正则匹配 Permission.url，所以用一条 '/Budget6417' 即可覆盖
  所有 /Budget6417/xxx/ 的页面请求和 API 请求。

运行方式：
  python manage.py shell -c "exec(open('Budget6417/init_rbac.py', encoding='utf-8').read())"

RBAC 模型（见 app01/models.py）：
  Menu:      title + parent (自引用)
  Permission: Menu_title (unique) + url (unique) + menu (FK to Menu)
  Role:      name + perms (M2M Permission)

当前结构：
  DepartmentManage
    └── 领退预算管理系统6417 (Menu)
          └── Permission.url = '/Budget6417'  ← 正则匹配所有 Budget6417 请求
"""
import os
django = None


def init_budget6417_rbac():
    import os
    import django
    os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'Reliability_Row_data.settings')
    django.setup()

    from app01.models import Menu, Permission, Role

    # 1. 确保根菜单挂在 DepartmentManage 下（无二级子菜单）
    dm, _ = Menu.objects.get_or_create(title='DepartmentManage')
    root, _ = Menu.objects.update_or_create(
        title='领退预算管理系统6417',
        defaults={'parent': dm}
    )

    # 2. 清理多余的二级子菜单和旧 Permission（如果存在）
    sub_ids = list(Menu.objects.filter(parent=root).values_list('id', flat=True))
    if sub_ids:
        Permission.objects.filter(menu_id__in=sub_ids).delete()
        Menu.objects.filter(parent=root).delete()

    # 3. 只保留 1 条 Permission，url='/Budget6417' 正则覆盖全部请求
    perm, _ = Permission.objects.update_or_create(
        url='/Budget6417',
        defaults={
            'Menu_title': '领退预算管理系统6417',
            'menu': root,
        }
    )

    # 4. 加到 admin Role (id=1) —— 主管理员角色
    try:
        admin_role = Role.objects.get(id=1)
        admin_role.perms.add(perm)
        print('[Role] admin (id=1) 已关联 Permission.url=/Budget6417')
    except Role.DoesNotExist:
        # 回退：按 name 找
        admin_role = Role.objects.filter(name='admin').first()
        if admin_role:
            admin_role.perms.add(perm)
            print('[Role] admin 已关联 Permission.url=/Budget6417')
        else:
            print('[WARN] admin Role 不存在，请手动分配 Permission.url=/Budget6417')

    print('[OK] Budget6417 RBAC 初始化完成。请登出重登后验证。')


# 允许两种运行方式：
#  A) 直接执行 python Budget6417/init_rbac.py
#  B) exec(open(...).read()) 通过 manage.py shell
if django is None:
    init_budget6417_rbac()
