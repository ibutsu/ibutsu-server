import {
  DEFAULT_FIELDS,
  fieldLabel,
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
