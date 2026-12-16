import { Label, LabelGroup } from '@patternfly/react-core';
import { ICON_RESULT_MAP } from '../constants';

// Display order, result status (as stored in results.result) and label title
const STATUS_LABELS = [
  ['passed', 'Passed'],
  ['failed', 'Failed'],
  ['error', 'Error'],
  ['skipped', 'Skipped'],
  ['xfailed', 'Xfailed'],
  ['xpassed', 'Xpassed'],
];

const getStatusCounts = (summary) => {
  const counts = {
    passed: 0,
    failed: 0,
    error: 0,
    skipped: 0,
    xfailed: 0,
    xpassed: 0,
  };
  if (summary?.tests) {
    counts.passed = summary.tests;
  }
  if (summary?.failures) {
    counts.passed -= summary.failures;
    counts.failed = summary.failures;
  }
  if (summary?.errors) {
    counts.passed -= summary.errors;
    counts.error = summary.errors;
  }
  if (summary?.skips) {
    counts.passed -= summary.skips;
    counts.skipped = summary.skips;
  }
  if (summary?.xfailures) {
    counts.xfailed = summary.xfailures;
  }
  if (summary?.xpasses) {
    counts.passed -= summary.xpasses;
    counts.xpassed = summary.xpasses;
  }
  if (summary?.passes) {
    counts.passed = summary.passes;
  }
  return counts;
};

// onStatusClick(status) makes each count clickable; activeStatus highlights
// the selected one (filled) while the rest are outlined.
const RunSummary = ({ summary, onStatusClick, activeStatus }) => {
  if (!summary) {
    return null;
  }
  const counts = getStatusCounts(summary);
  return (
    <LabelGroup aria-label="Result Counts">
      {STATUS_LABELS.filter(([status]) => counts[status] > 0).map(
        ([status, title]) => (
          <Label
            key={status}
            icon={ICON_RESULT_MAP[status]}
            title={title}
            {...(onStatusClick
              ? {
                  variant: activeStatus === status ? 'filled' : 'outline',
                  onClick: () => onStatusClick(status),
                }
              : { variant: 'filled' })}
          >
            {counts[status]}
          </Label>
        ),
      )}
    </LabelGroup>
  );
};

export default RunSummary;
