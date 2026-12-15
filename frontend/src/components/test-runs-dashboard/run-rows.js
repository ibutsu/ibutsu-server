import { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router';

import { Button } from '@patternfly/react-core';

import RunSummary from '../run-summary';
import RunResultsExpansion from './run-results-expansion';
import { EXPAND_STATUS_ORDER, fieldLabel, getRunFieldValue } from './fields';

export const columns = (fields, leadingTitle) => [
  ...(leadingTitle ? [leadingTitle] : []),
  'Started',
  ...fields.map(fieldLabel),
  'Duration',
  'Total',
  'Results',
];

const renderFieldCell = (field, value, onFieldClick) => {
  if (value === null || value === undefined || value === '') {
    return '—';
  }
  if (typeof value === 'string' || typeof value === 'number') {
    return onFieldClick ? (
      <Button
        key={field}
        variant="link"
        isInline
        onClick={() => onFieldClick(field, value)}
        ouiaId={`run-field-${field}`}
      >
        {value}
      </Button>
    ) : (
      String(value)
    );
  }
  return JSON.stringify(value);
};

export const buildRunRow = ({
  run,
  fields,
  projectId,
  expandedStatus,
  onStatusClick,
  onFieldClick,
  onSelectResult,
  leadingCell,
}) => {
  const cells = [
    ...(leadingCell !== undefined ? [leadingCell] : []),
    <span key="started">
      {new Date(run.start_time || run.created).toLocaleString()}{' '}
      <Link to={`/project/${projectId}/runs/${run.id}#summary`}>
        {run.id.slice(0, 8)}
      </Link>
    </span>,
    ...fields.map((field) =>
      renderFieldCell(field, getRunFieldValue(run, field), onFieldClick),
    ),
    Math.ceil(run.duration) + 's',
    run.summary?.tests ?? 0,
    <RunSummary
      key="results"
      summary={run.summary}
      onStatusClick={(status) => onStatusClick(run, status)}
      activeStatus={expandedStatus}
    />,
  ];
  return {
    id: run.id,
    cells,
    expandedContent: expandedStatus ? (
      <RunResultsExpansion
        key={expandedStatus}
        run={run}
        status={expandedStatus}
        projectId={projectId}
        onSelectResult={onSelectResult}
      />
    ) : null,
  };
};

const STATUS_COUNT = {
  failed: (s) => s?.failures,
  error: (s) => s?.errors,
  xfailed: (s) => s?.xfailures,
  xpassed: (s) => s?.xpasses,
  skipped: (s) => s?.skips,
  passed: (s) =>
    s?.passes ??
    (s?.tests ?? 0) -
      (s?.failures ?? 0) -
      (s?.errors ?? 0) -
      (s?.skips ?? 0) -
      (s?.xpasses ?? 0),
};

// Expansion state for a runs table: { [runId]: status }
export const useRunExpansion = (runs) => {
  const [expanded, setExpanded] = useState({});

  const onStatusClick = useCallback((run, status) => {
    setExpanded((prev) => {
      const next = { ...prev };
      if (prev[run.id] === status) {
        delete next[run.id];
      } else {
        next[run.id] = status;
      }
      return next;
    });
  }, []);

  const onCollapse = useCallback(
    (_event, rowIndex, isExpanding) => {
      const run = runs[rowIndex];
      if (!run) return;
      setExpanded((prev) => {
        const next = { ...prev };
        if (isExpanding) {
          const status = EXPAND_STATUS_ORDER.find(
            (s) => STATUS_COUNT[s](run.summary) > 0,
          );
          if (status) next[run.id] = status;
        } else {
          delete next[run.id];
        }
        return next;
      });
    },
    [runs],
  );

  const expandedRowIds = useMemo(() => Object.keys(expanded), [expanded]);

  return { expanded, expandedRowIds, onStatusClick, onCollapse };
};
