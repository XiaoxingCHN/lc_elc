# -*- coding: utf-8 -*-
"""V5 扫码/工作台契约的纯规则（不依赖 Odoo，可离线单测）。

这里只放跨模型复用、且不触碰数据库的判定：

* 快捷领用未传 project/project_id 时落到 ``个人领用``，显式空字符串不能绕过；
* 快捷领用未传 borrower_id 时默认当前登录账号（显式 False/空值仍交给
  服务端 ``lab_check_borrower`` 拒绝）；
* 实物袋作废原因校验；
* 解析结果与工作台统一字段的构造。
"""

DEFAULT_PERSONAL_PROJECT = '个人领用'
MAX_VOID_REASON_LEN = 500

DEFAULT_TODO_LIMIT = 10
MAX_TODO_LIMIT = 50

RESOLVE_ISSUES_DEFAULT_LIMIT = 20
RESOLVE_ISSUES_MAX_LIMIT = 100
RESOLVE_BAGS_DEFAULT_LIMIT = 20
RESOLVE_BAGS_MAX_LIMIT = 50


class V5RuleError(ValueError):
    """纯逻辑校验失败；模型层统一转换为 LabApiError。"""

    def __init__(self, field, message, reason='invalid'):
        super().__init__(message)
        self.field = field
        self.message = message
        self.reason = reason

    def fields(self):
        return {self.field: self.reason}


def resolve_issue_project(params):
    """解析领用项目：返回 ``(project_id, project_text)``。

    * 明确传了有效 project_id -> 由模型校验并读取项目名称；
    * 只传 project 文本且非空 -> 使用该文本；
    * 两者都未传 / 为 None -> 服务端记入「个人领用」；
    * 显式空白 project 或空字符串 project_id -> 拒绝，不能借此绕过项目语义。
    """
    params = params if isinstance(params, dict) else {}
    project_id = params.get('project_id')
    if ('project_id' in params and isinstance(project_id, str)
            and not project_id.strip()):
        raise V5RuleError(
            'project_id',
            '项目 ID 不能是空字符串；不选择项目时请省略 project 与 project_id',
            'blank',
        )
    if project_id not in (None, False, 0, ''):
        return project_id, None

    if 'project' in params and params.get('project') is not None:
        raw = params.get('project')
        if not isinstance(raw, str):
            raise V5RuleError('project', '项目名称必须是文本', 'invalid')
        text = raw.strip()
        if not text:
            raise V5RuleError(
                'project',
                '项目名称不能为空字符串；不选择项目时请省略该字段（将记为「个人领用」）',
                'blank',
            )
        return None, text
    return None, DEFAULT_PERSONAL_PROJECT


def resolve_issue_borrower(params, current_uid):
    """返回领用人参数：仅当键缺失或值为 None 时默认当前登录账号。

    显式 False / '' 不在这里吞掉，仍交由 ``lab_check_borrower`` 返回明确校验错误。
    """
    params = params if isinstance(params, dict) else {}
    if 'borrower_id' not in params or params.get('borrower_id') is None:
        return current_uid
    return params.get('borrower_id')


def validate_void_reason(value):
    if not isinstance(value, str):
        raise V5RuleError('reason', '作废必须填写原因', 'required')
    text = value.strip()
    if not text:
        raise V5RuleError('reason', '作废必须填写原因', 'required')
    if len(text) > MAX_VOID_REASON_LEN:
        raise V5RuleError(
            'reason',
            '作废原因最多 %d 个字符（收到 %d）' % (MAX_VOID_REASON_LEN, len(text)),
            'too_long',
        )
    return text


def capability_reason(code, message):
    if not code:
        return None
    return {'code': str(code), 'message': str(message or '')}


def build_capabilities(can_view, can_issue, can_return,
                       can_issue_for_others=False, can_manage_bag=False):
    return {
        'can_view': bool(can_view),
        'can_issue': bool(can_issue),
        'can_return': bool(can_return),
        'can_issue_for_others': bool(can_issue_for_others),
        'can_manage_bag': bool(can_manage_bag),
    }


def build_capability_reasons(issue_reason=None, return_reason=None):
    return {
        'issue': issue_reason,
        'return': return_reason,
    }


def build_next_action(code=None, label=None, target=None, deep_link=None,
                      enabled=True, reason=None):
    return {
        'code': code,
        'label': label,
        'target': target,
        'deep_link': deep_link,
        'enabled': bool(enabled),
        'reason': reason,
    }


def build_todo_item(entity_type, entity_id, title, status, status_label,
                    blocked_reason, owner_id, owner_name, next_action,
                    capabilities, metadata=None):
    return {
        'entity_type': entity_type,
        'entity_id': int(entity_id),
        'title': title or '',
        'status': status,
        'status_label': status_label or '',
        'blocked_reason': blocked_reason,
        'owner': ({'id': int(owner_id), 'name': owner_name or ''}
                  if owner_id else None),
        'next_action': next_action,
        'capabilities': capabilities,
        'metadata': metadata or {},
    }


def build_todo_group(domain, code, title, count, items, has_more, next_cursor):
    return {
        'domain': domain,
        'code': code,
        'title': title,
        'count': int(count or 0),
        'items': list(items or []),
        'has_more': bool(has_more),
        'next_cursor': str(next_cursor) if (has_more and next_cursor is not None) else None,
    }
