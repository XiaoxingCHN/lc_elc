import { ApiError, ERROR_CODES } from './jsonrpc.js';
import { parseItemKey } from './codes.js';

export function positiveQuantity(value, field = 'quantity') {
  const number = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  if (!Number.isFinite(number) || number <= 0) {
    throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '数量必须是大于 0 的数字。', {
      fields: { [field]: 'positive_required' },
    });
  }
  return number;
}

export function positiveId(value, field) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '「' + field + '」必须是正整数。', {
      fields: { [field]: 'positive_integer_required' },
    });
  }
  return number;
}

export function optionalPositiveId(value, field) {
  if (value === null || value === undefined || value === '' || value === false) return null;
  return positiveId(value, field);
}

export function requiredText(value, field, maxLength = 500) {
  const text = String(value ?? '').trim();
  if (!text) {
    throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '「' + field + '」不能为空。', {
      fields: { [field]: 'required' },
    });
  }
  if (text.length > maxLength) {
    throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '「' + field + '」不能超过 ' + maxLength + ' 个字符。', {
      fields: { [field]: 'too_long' },
    });
  }
  return text;
}

export function optionalText(value, field, maxLength = 500) {
  const text = String(value ?? '').trim();
  if (text.length > maxLength) {
    throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '「' + field + '」不能超过 ' + maxLength + ' 个字符。', {
      fields: { [field]: 'too_long' },
    });
  }
  return text;
}

export function requireItemKey(value) {
  const parsed = parseItemKey(value);
  if (!parsed.key) {
    throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '物料编号无效：需要 C 编号（如 C123）或 lab:<id>。', {
      fields: { item_key: 'invalid' },
    });
  }
  return parsed.key;
}

/**
 * 项目用料行校验。`item_key` 必须是 C 编号或本地档案；数量按单套用量 > 0。
 * 只透传统一契约里的可选字段，不透传未知字段，避免把界面状态带上服务端。
 */
export function validateRequisitionRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '用料明细不能为空。', {
      fields: { rows: 'required' },
    });
  }
  if (rows.length > 2000) {
    throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '一次最多提交 2000 条用料明细。', {
      fields: { rows: 'too_many' },
    });
  }
  return rows.map((raw, index) => {
    if (!raw || typeof raw !== 'object') {
      throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '用料明细第 ' + (index + 1) + ' 行格式无效。', {
        fields: { rows: 'invalid' },
      });
    }
    const itemKey = requireItemKey(raw.item_key);
    const qtyValue = raw.qty_per_set !== undefined ? raw.qty_per_set : raw.quantity_per_set;
    const qty = positiveQuantity(qtyValue, 'rows[' + index + '].qty_per_set');
    const output = { item_key: itemKey, qty_per_set: qty };
    const catalogCode = optionalText(raw.catalog_code, 'catalog_code', 64);
    if (catalogCode) output.catalog_code = catalogCode;
    const templateId = optionalPositiveId(raw.product_template_id, 'product_template_id');
    if (templateId) output.product_template_id = templateId;
    const texts = [
      ['name', 200],
      ['mpn', 200],
      ['package', 100],
      ['designators', 500],
      ['substitute_note', 500],
    ];
    for (const [field, max] of texts) {
      const value = optionalText(raw[field], field, max);
      if (value) output[field] = value;
    }
    const sourceRow = Number(raw.source_row);
    if (Number.isInteger(sourceRow) && sourceRow > 0) output.source_row = sourceRow;
    return output;
  });
}

export function validateIssueLines(lines) {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '领用明细不能为空。', {
      fields: { lines: 'required' },
    });
  }
  if (lines.length > 100) {
    throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '一次领用最多 100 条明细。', {
      fields: { lines: 'too_many' },
    });
  }
  const seen = new Set();
  return lines.map((line, index) => {
    const bagId = positiveId(line && line.bag_id, 'lines[' + index + '].bag_id');
    if (seen.has(bagId)) {
      throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '同一袋不能在一次领用中重复出现，请合并数量。', {
        fields: { lines: 'duplicate_bag' },
      });
    }
    seen.add(bagId);
    return { bag_id: bagId, quantity: positiveQuantity(line && line.quantity, 'lines[' + index + '].quantity') };
  });
}
