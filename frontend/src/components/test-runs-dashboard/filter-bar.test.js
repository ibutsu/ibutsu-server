import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

import TriageFilterBar from './filter-bar';
import { FilterContext } from '../contexts/filter-context';

vi.mock('../filtering/active-filters', () => ({
  default: function ActiveFilters() {
    return <div data-ouia-component-id="active-filters" />;
  },
}));

const PROJECT_FILTER = {
  field: 'project_id',
  operator: 'eq',
  value: '550e8400-e29b-41d4-a716-446655440000',
};

const renderBar = (activeFilters) => {
  const ctx = {
    activeFilters,
    replaceFilters: vi.fn(),
    updateFilters: vi.fn(),
    onRemoveFilter: vi.fn(),
  };
  render(
    <MemoryRouter>
      <FilterContext value={ctx}>
        <TriageFilterBar fields={['component', 'env']} />
      </FilterContext>
    </MemoryRouter>,
  );
  return ctx;
};

const input = (ouiaId) =>
  document.querySelector(`[data-ouia-component-id="${ouiaId}"]`);

describe('TriageFilterBar', () => {
  it('seeds inputs from active filters', () => {
    renderBar([
      PROJECT_FILTER,
      { field: 'component', operator: 'regex', value: '^ui' },
      // not a regex filter, so it is not what the env input edits
      { field: 'env', operator: 'eq', value: 'prod' },
      { field: 'summary.failures', operator: 'gte', value: '2' },
    ]);
    expect(input('triage-filter-component')).toHaveValue('^ui');
    expect(input('triage-filter-env')).toHaveValue('');
    expect(input('triage-filter-min-failures')).toHaveValue(2);
  });

  it('Apply replaces quick filters in one call and keeps others', async () => {
    const ctx = renderBar([
      PROJECT_FILTER,
      { field: 'component', operator: 'regex', value: 'old' },
      { field: 'source', operator: 'eq', value: 'jenkins' },
    ]);

    fireEvent.change(input('triage-filter-component'), {
      target: { value: '' },
    });
    fireEvent.change(input('triage-filter-env'), {
      target: { value: 'stage' },
    });
    fireEvent.change(input('triage-filter-min-failures'), {
      target: { value: '1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(ctx.replaceFilters).toHaveBeenCalledTimes(1);
    expect(ctx.replaceFilters).toHaveBeenCalledWith(
      [
        { field: 'source', operator: 'eq', value: 'jenkins' },
        { field: 'env', operator: 'regex', value: 'stage' },
        { field: 'summary.failures', operator: 'gte', value: '1' },
      ],
      { hash: '#runs' },
    );
  });

  it.each([
    [
      'keeps a negated quick field when another input changes',
      [{ field: 'component', operator: 'ne', value: 'backend' }],
      { 'min-failures': '1' },
      [
        { field: 'component', operator: 'ne', value: 'backend' },
        { field: 'summary.failures', operator: 'gte', value: '1' },
      ],
    ],
    [
      'keeps an exact match from a table cell',
      [{ field: 'env', operator: 'eq', value: 'prod' }],
      { component: 'ui' },
      [
        { field: 'env', operator: 'eq', value: 'prod' },
        { field: 'component', operator: 'regex', value: 'ui' },
      ],
    ],
    [
      'keeps a non-gte failures filter',
      [{ field: 'summary.failures', operator: 'lt', value: '3' }],
      { env: 'stage' },
      [
        { field: 'summary.failures', operator: 'lt', value: '3' },
        { field: 'env', operator: 'regex', value: 'stage' },
      ],
    ],
    [
      'replaces a field filter when its input is filled',
      [{ field: 'component', operator: 'ne', value: 'backend' }],
      { component: 'ui' },
      [{ field: 'component', operator: 'regex', value: 'ui' }],
    ],
    [
      'stringifies numeric filter values',
      [
        { field: 'env', operator: 'regex', value: 5 },
        { field: 'summary.failures', operator: 'gte', value: 2 },
      ],
      {},
      [
        { field: 'env', operator: 'regex', value: '5' },
        { field: 'summary.failures', operator: 'gte', value: '2' },
      ],
    ],
  ])('Apply %s', (_, activeFilters, edits, expected) => {
    const ctx = renderBar([PROJECT_FILTER, ...activeFilters]);

    Object.entries(edits).forEach(([key, value]) => {
      fireEvent.change(input(`triage-filter-${key}`), { target: { value } });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(ctx.replaceFilters).toHaveBeenCalledWith(expected, {
      hash: '#runs',
    });
  });

  it('Enter in a quick input applies', async () => {
    const ctx = renderBar([PROJECT_FILTER]);

    fireEvent.change(input('triage-filter-component'), {
      target: { value: 'ui' },
    });
    fireEvent.keyDown(input('triage-filter-component'), { key: 'Enter' });

    expect(ctx.replaceFilters).toHaveBeenCalledWith(
      [{ field: 'component', operator: 'regex', value: 'ui' }],
      { hash: '#runs' },
    );
  });

  it('Reset clears filters and returns Home', async () => {
    const ctx = renderBar([PROJECT_FILTER]);

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));

    expect(ctx.replaceFilters).toHaveBeenCalledWith([], { hash: '#home' });
  });

  it.each([
    [
      'metadata.sha=abc',
      { field: 'metadata.sha', operator: 'eq', value: 'abc' },
    ],
    [
      'summary.failures)3',
      { field: 'summary.failures', operator: 'gte', value: '3' },
    ],
  ])('adds expression %s', async (expression, expected) => {
    const ctx = renderBar([PROJECT_FILTER]);

    fireEvent.change(input('triage-filter-expression'), {
      target: { value: expression },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    expect(ctx.updateFilters).toHaveBeenCalledWith(expected);
  });

  it('shows an error for an invalid expression', async () => {
    const ctx = renderBar([PROJECT_FILTER]);

    fireEvent.change(input('triage-filter-expression'), {
      target: { value: 'nonsense' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    expect(
      screen.getByText('Use {field}{operator}{value}'),
    ).toBeInTheDocument();
    expect(ctx.updateFilters).not.toHaveBeenCalled();
  });
});
