import {
  DEFAULT_FIELDS,
  DEFAULT_HOME_DAYS,
  MAX_HOME_DAYS,
  fieldLabel,
  getHomeDays,
  getRunFieldValue,
  getViewFields,
} from './fields';

describe('getViewFields', () => {
  it.each([
    [
      'array',
      { fields: ['component', 'metadata.sha'] },
      ['component', 'metadata.sha'],
    ],
    [
      'newline string',
      { fields: 'component\n env \n\n' },
      ['component', 'env'],
    ],
    [
      'comma string',
      { fields: 'source, metadata.sha' },
      ['source', 'metadata.sha'],
    ],
    ['empty array', { fields: [] }, DEFAULT_FIELDS],
    ['blank string', { fields: ' \n ' }, DEFAULT_FIELDS],
    ['missing param', {}, DEFAULT_FIELDS],
    ['missing params', undefined, DEFAULT_FIELDS],
  ])('handles %s', (_, params, expected) => {
    expect(getViewFields(params)).toEqual(expected);
  });
});

describe('getHomeDays', () => {
  it.each([
    ['missing params', undefined, DEFAULT_HOME_DAYS],
    ['missing param', {}, DEFAULT_HOME_DAYS],
    ['integer', { home_days: 7 }, 7],
    ['numeric string', { home_days: '14' }, 14],
    ['fraction', { home_days: 7.9 }, 7],
    ['upper bound', { home_days: MAX_HOME_DAYS }, MAX_HOME_DAYS],
    ['above the API maximum', { home_days: 400 }, MAX_HOME_DAYS],
    ['zero', { home_days: 0 }, DEFAULT_HOME_DAYS],
    ['negative', { home_days: -5 }, DEFAULT_HOME_DAYS],
    ['non-numeric', { home_days: 'week' }, DEFAULT_HOME_DAYS],
  ])('handles %s', (_, params, expected) => {
    expect(getHomeDays(params)).toBe(expected);
  });
});

describe('getRunFieldValue', () => {
  const run = { component: 'ui', metadata: { git: { sha: 'abc' } } };

  it.each([
    ['component', 'ui'],
    ['metadata.git.sha', 'abc'],
    ['metadata.missing.path', undefined],
    ['env', undefined],
  ])('reads %s', (field, expected) => {
    expect(getRunFieldValue(run, field)).toEqual(expected);
  });

  it('strips the metadata prefix for labels', () => {
    expect(fieldLabel('metadata.git.sha')).toBe('git.sha');
    expect(fieldLabel('component')).toBe('component');
  });
});
