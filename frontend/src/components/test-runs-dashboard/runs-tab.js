import { use, useCallback, useEffect, useMemo, useState } from 'react';

import { Content } from '@patternfly/react-core';
import { TableVariant } from '@patternfly/react-table';

import { HttpClient } from '../../utilities/http';
import { Settings } from '../../pages/settings';
import { filtersToAPIParams } from '../../utilities';
import FilterTable from '../filtering/filtered-table-card';
import usePagination from '../hooks/use-pagination';
import { FilterContext } from '../contexts/filter-context';
import { buildRunRow, columns, useRunExpansion } from './run-rows';

const TestRunsList = ({ fields, projectId, onSelectResult }) => {
  const { activeFilters, updateFilters, clearFilters } = use(FilterContext);

  // Page/pageSize are seeded from the URL but not written back: writing
  // search params drops the #runs hash that drives the view's tabs.
  const {
    page,
    setPage,
    onSetPage,
    pageSize,
    setPageSize,
    onSetPageSize,
    totalItems,
    setTotalItems,
  } = usePagination({ setParams: false });

  const [runs, setRuns] = useState([]);
  const [fetching, setFetching] = useState(true);
  const [isError, setIsError] = useState(false);

  useEffect(() => {
    if (!activeFilters) return;
    // A superseded request must not overwrite the rows of the current filters
    let ignore = false;
    const fetchData = async () => {
      setFetching(true);
      setIsError(false);
      try {
        const response = await HttpClient.get([Settings.serverUrl, 'run'], {
          estimate: true,
          page: Number(page),
          pageSize: Number(pageSize),
          filter: filtersToAPIParams(activeFilters),
        });
        const data = await HttpClient.handleResponse(response);
        if (ignore) return;
        setRuns(data.runs || []);
        setPage(data.pagination.page);
        setPageSize(data.pagination.pageSize);
        setTotalItems(data.pagination.totalItems);
      } catch (error) {
        if (ignore) return;
        console.error('Error fetching run data:', error);
        setRuns([]);
        setIsError(true);
      }
      setFetching(false);
    };

    const debouncer = setTimeout(() => {
      fetchData();
    }, 150);
    return () => {
      ignore = true;
      clearTimeout(debouncer);
    };
  }, [activeFilters, page, pageSize, setPage, setPageSize, setTotalItems]);

  const { expanded, expandedRowIds, onStatusClick, onCollapse } =
    useRunExpansion(runs);

  // exact match so the btree column indexes apply
  const onFieldClick = useCallback(
    (field, value) => updateFilters({ field, operator: 'eq', value }),
    [updateFilters],
  );

  const rows = useMemo(
    () =>
      runs.map((run) =>
        buildRunRow({
          run,
          fields,
          projectId,
          expandedStatus: expanded[run.id],
          onStatusClick,
          onFieldClick,
          onSelectResult,
        }),
      ),
    [
      runs,
      fields,
      projectId,
      expanded,
      onStatusClick,
      onFieldClick,
      onSelectResult,
    ],
  );

  return (
    <FilterTable
      expandable
      expandedRowIds={expandedRowIds}
      onCollapse={onCollapse}
      fetching={fetching}
      isError={isError}
      variant={TableVariant.compact}
      columns={columns(fields)}
      rows={rows}
      page={page}
      pageSize={pageSize}
      totalItems={totalItems}
      onSetPage={onSetPage}
      onSetPageSize={onSetPageSize}
      onClearFilters={clearFilters}
      footerChildren={
        <Content className="disclaimer" component="h4">
          * Note: for performance reasons, the total number of items is an
          approximation. Use the API with &lsquo;estimate=false&rsquo; if you
          need an accurate count.
        </Content>
      }
    />
  );
};

export default TestRunsList;
