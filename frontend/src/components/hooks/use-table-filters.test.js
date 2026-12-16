import { act, renderHook } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import useTableFilters from './use-table-filters';
import { IbutsuContext } from '../contexts/ibutsu-context';

const PROJECT_ID = '550e8400-e29b-41d4-a716-446655440000';

const renderFilters = (initialEntry, props = {}) => {
  const locationRef = { current: null };
  const wrapper = ({ children }) => (
    <MemoryRouter initialEntries={[initialEntry]}>
      <IbutsuContext value={{ primaryObject: { id: PROJECT_ID } }}>
        <Routes>
          <Route path="/project/:project_id/*" element={children} />
        </Routes>
      </IbutsuContext>
    </MemoryRouter>
  );
  const hook = renderHook(
    () => {
      locationRef.current = useLocation();
      return useTableFilters(props);
    },
    { wrapper },
  );
  return { ...hook, locationRef };
};

describe('useTableFilters', () => {
  it('updates the URL when editing an existing filter without hideFilters', () => {
    const { result, locationRef } = renderFilters(
      `/project/${PROJECT_ID}/runs?env=stage#runs`,
    );

    act(() => {
      result.current.updateFilters({
        field: 'env',
        operator: 'eq',
        value: 'prod',
      });
    });

    const search = new URLSearchParams(locationRef.current.search);
    expect(search.get('env')).toContain('prod');
    expect(search.get('env')).not.toContain('stage');
    expect(locationRef.current.hash).toBe('#runs');
    expect(result.current.activeFilters).toContainEqual({
      field: 'env',
      operator: 'eq',
      value: 'prod',
    });
  });

  it('replaceFilters keeps project_id and writes search and hash once', () => {
    const { result, locationRef } = renderFilters(
      `/project/${PROJECT_ID}/view/x?env=stage#home`,
    );

    act(() => {
      result.current.replaceFilters(
        [
          { field: 'component', operator: 'regex', value: '^ui' },
          { field: 'summary.failures', operator: 'gte', value: '1' },
          { field: 'project_id', operator: 'eq', value: 'ignored' },
        ],
        { hash: '#runs' },
      );
    });

    expect(result.current.activeFilters).toEqual([
      { field: 'component', operator: 'regex', value: '^ui' },
      { field: 'summary.failures', operator: 'gte', value: '1' },
      { field: 'project_id', operator: 'eq', value: PROJECT_ID },
    ]);
    const search = new URLSearchParams(locationRef.current.search);
    expect([...search.keys()]).toEqual(['component', 'summary.failures']);
    expect(search.get('component')).toContain('^ui');
    expect(search.has('env')).toBe(false);
    expect(search.has('project_id')).toBe(false);
    expect(locationRef.current.hash).toBe('#runs');
  });

  it('replaceFilters keeps the current hash when none is given', () => {
    const { result, locationRef } = renderFilters(
      `/project/${PROJECT_ID}/view/x#home`,
    );

    act(() => {
      result.current.replaceFilters([]);
    });

    expect(locationRef.current.search).toBe('');
    expect(locationRef.current.hash).toBe('#home');
    expect(result.current.activeFilters).toEqual([
      { field: 'project_id', operator: 'eq', value: PROJECT_ID },
    ]);
  });
});
