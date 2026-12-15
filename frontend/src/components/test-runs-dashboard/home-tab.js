import { useEffect, useMemo, useState } from 'react';

import {
  Alert,
  EmptyState,
  EmptyStateBody,
  Spinner,
} from '@patternfly/react-core';
import { TableVariant } from '@patternfly/react-table';

import { HttpClient } from '../../utilities/http';
import { Settings } from '../../pages/settings';
import FilterTable from '../filtering/filtered-table-card';
import { buildRunRow, columns, useRunExpansion } from './run-rows';

const DEFAULT_HOME_DAYS = 30;

const TestRunsHome = ({
  view,
  projectId,
  fields,
  reloadKey,
  onSelectResult,
}) => {
  const days = Number(view.params?.home_days) || DEFAULT_HOME_DAYS;
  const [data, setData] = useState();
  const [isError, setIsError] = useState(false);

  useEffect(() => {
    let ignore = false;
    const fetchHome = async () => {
      setIsError(false);
      try {
        const response = await HttpClient.get(
          [Settings.serverUrl, 'run-bookmark', 'home'],
          { view_id: view.id, project_id: projectId, days },
        );
        const json = await HttpClient.handleResponse(response);
        if (!ignore) setData(json);
      } catch (error) {
        console.error('Error fetching bookmark home:', error);
        if (!ignore) {
          setData({ days, items: [] });
          setIsError(true);
        }
      }
    };
    if (view?.id && projectId) {
      fetchHome();
    }
    return () => {
      ignore = true;
    };
  }, [view?.id, projectId, days, reloadKey]);

  // One row per run, labelled with every bookmark whose latest run it is
  const { runs, names, missing } = useMemo(() => {
    const byRun = new Map();
    const missingNames = [];
    for (const { bookmark, run } of data?.items || []) {
      if (!run) {
        missingNames.push(bookmark.name);
        continue;
      }
      const entry = byRun.get(run.id) || { run, names: [] };
      entry.names.push(bookmark.name);
      byRun.set(run.id, entry);
    }
    const entries = [...byRun.values()].sort(
      (a, b) =>
        new Date(b.run.start_time || 0) - new Date(a.run.start_time || 0),
    );
    return {
      runs: entries.map((e) => e.run),
      names: Object.fromEntries(entries.map((e) => [e.run.id, e.names])),
      missing: missingNames,
    };
  }, [data]);

  const { expanded, expandedRowIds, onStatusClick, onCollapse } =
    useRunExpansion(runs);

  const rows = useMemo(
    () =>
      runs.map((run) =>
        buildRunRow({
          run,
          fields,
          projectId,
          expandedStatus: expanded[run.id],
          onStatusClick,
          onSelectResult,
          leadingCell: names[run.id].join(', '),
        }),
      ),
    [runs, names, fields, projectId, expanded, onStatusClick, onSelectResult],
  );

  if (!data) {
    return <Spinner size="lg" aria-label="Loading Home" />;
  }

  if (!isError && data.items.length === 0) {
    return (
      <EmptyState
        titleText="No bookmarks on Home"
        headingLevel="h3"
        data-ouia-component-id="test-runs-home-empty"
      >
        <EmptyStateBody>
          No bookmarks on Home: save a filtered view and enable Show on Home
        </EmptyStateBody>
      </EmptyState>
    );
  }

  return (
    <div data-ouia-component-id="test-runs-home">
      {missing.length > 0 && (
        <Alert
          isInline
          variant="info"
          title={`No run in the last ${data.days ?? days} days for: ${missing.join(', ')}`}
          ouiaId="test-runs-home-missing"
          className="pf-v6-u-mb-md"
        />
      )}
      <FilterTable
        expandable
        expandedRowIds={expandedRowIds}
        onCollapse={onCollapse}
        isError={isError}
        variant={TableVariant.compact}
        columns={columns(fields, 'Bookmarks')}
        rows={rows}
        page={1}
        pageSize={rows.length || 1}
        totalItems={rows.length}
      />
    </div>
  );
};

export default TestRunsHome;
