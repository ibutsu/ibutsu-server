export const DEFAULT_FIELDS = ['component', 'env', 'source'];

// Run fields shown as columns / quick filters, from the view's `fields` param
export const getViewFields = (params) => {
  const fields = params?.fields;
  if (Array.isArray(fields) && fields.length > 0) {
    return fields;
  }
  if (typeof fields === 'string') {
    const parsed = fields
      .split(/[\n,]/)
      .map((f) => f.trim())
      .filter(Boolean);
    if (parsed.length > 0) {
      return parsed;
    }
  }
  return DEFAULT_FIELDS;
};

export const getRunFieldValue = (run, field) => {
  if (field.startsWith('metadata.')) {
    return field
      .slice('metadata.'.length)
      .split('.')
      .reduce((obj, key) => obj?.[key], run?.metadata);
  }
  return run?.[field];
};

export const fieldLabel = (field) => field.replace(/^metadata\./, '');

// Results statuses in the order used when expanding a row via its chevron
export const EXPAND_STATUS_ORDER = [
  'failed',
  'error',
  'xfailed',
  'xpassed',
  'passed',
  'skipped',
];
