import { use, useState } from 'react';

import {
  Button,
  FormHelperText,
  HelperText,
  HelperTextItem,
  TextInput,
  Toolbar,
  ToolbarContent,
  ToolbarGroup,
  ToolbarItem,
} from '@patternfly/react-core';

import { FilterContext } from '../contexts/filter-context';
import ActiveFilters from '../filtering/active-filters';
import { filtersToAPIParams, parseAPIFilterString } from '../../utilities';
import { fieldLabel } from './fields';

const MIN_FAILURES_FIELD = 'summary.failures';
const QUICK_OPERATOR = 'regex';
const MIN_FAILURES_OPERATOR = 'gte';
const HIDE = ['project_id'];

const draftValue = (value) => String(value ?? '').trim();

const FilterBarInputs = ({
  fields,
  activeFilters,
  replaceFilters,
  updateFilters,
}) => {
  // Inputs only own filters with their own operator; e.g. `component!backend`
  // or an exact match from a table cell is not a quick regex filter.
  const isQuickFilter = (f) =>
    (fields.includes(f.field) && f.operator === QUICK_OPERATOR) ||
    (f.field === MIN_FAILURES_FIELD && f.operator === MIN_FAILURES_OPERATOR);

  const findValue = (field, operator) =>
    draftValue(
      activeFilters?.find((f) => f.field === field && f.operator === operator)
        ?.value,
    );

  const [drafts, setDrafts] = useState(() =>
    Object.fromEntries(
      fields.map((field) => [field, findValue(field, QUICK_OPERATOR)]),
    ),
  );
  const [minFailures, setMinFailures] = useState(() =>
    findValue(MIN_FAILURES_FIELD, MIN_FAILURES_OPERATOR),
  );
  const [expression, setExpression] = useState('');
  const [expressionError, setExpressionError] = useState(false);

  const onApply = () => {
    const quick = fields
      .map((field) => ({
        field,
        operator: QUICK_OPERATOR,
        value: draftValue(drafts[field]),
      }))
      .filter((f) => f.value);
    const minFailuresValue = draftValue(minFailures);
    if (minFailuresValue) {
      quick.push({
        field: MIN_FAILURES_FIELD,
        operator: MIN_FAILURES_OPERATOR,
        value: minFailuresValue,
      });
    }
    // One filter per field: a filled input replaces whatever that field had,
    // other filters survive unless they are quick filters (cleared inputs).
    const replaced = new Set(quick.map((f) => f.field));
    const kept = (activeFilters || []).filter(
      (f) =>
        f.field !== 'project_id' && !isQuickFilter(f) && !replaced.has(f.field),
    );
    replaceFilters([...kept, ...quick], { hash: '#runs' });
  };

  const onReset = () => replaceFilters([], { hash: '#home' });

  const onAddExpression = () => {
    const parsed = parseAPIFilterString(expression);
    if (!parsed) {
      setExpressionError(true);
      return;
    }
    setExpressionError(false);
    updateFilters(parsed);
  };

  const onEnter = (handler) => (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      handler();
    }
  };

  return (
    <Toolbar ouiaId="triage-filter-bar">
      <ToolbarContent>
        <ToolbarGroup>
          {fields.map((field) => (
            <ToolbarItem key={field}>
              <TextInput
                type="text"
                aria-label={`${fieldLabel(field)} regex filter`}
                placeholder={`${fieldLabel(field)} (regex)`}
                value={drafts[field] ?? ''}
                onChange={(_, value) =>
                  setDrafts((prev) => ({ ...prev, [field]: value }))
                }
                onKeyDown={onEnter(onApply)}
                ouiaId={`triage-filter-${field}`}
              />
            </ToolbarItem>
          ))}
          <ToolbarItem>
            <TextInput
              type="number"
              min={0}
              aria-label="Min failures"
              placeholder="Min failures"
              value={minFailures}
              onChange={(_, value) => setMinFailures(value)}
              onKeyDown={onEnter(onApply)}
              ouiaId="triage-filter-min-failures"
            />
          </ToolbarItem>
          <ToolbarItem>
            <Button
              variant="primary"
              onClick={onApply}
              ouiaId="triage-filter-apply"
            >
              Apply
            </Button>
          </ToolbarItem>
          <ToolbarItem>
            <Button
              variant="secondary"
              onClick={onReset}
              ouiaId="triage-filter-reset"
            >
              Reset
            </Button>
          </ToolbarItem>
        </ToolbarGroup>
        <ToolbarGroup>
          <ToolbarItem>
            <TextInput
              type="text"
              aria-label="Add expression"
              placeholder="Add expression"
              value={expression}
              validated={expressionError ? 'error' : 'default'}
              onChange={(_, value) => {
                setExpression(value);
                setExpressionError(false);
              }}
              onKeyDown={onEnter(onAddExpression)}
              ouiaId="triage-filter-expression"
            />
            {expressionError && (
              <FormHelperText>
                <HelperText>
                  <HelperTextItem variant="error">
                    Use {'{field}{operator}{value}'}
                  </HelperTextItem>
                </HelperText>
              </FormHelperText>
            )}
          </ToolbarItem>
          <ToolbarItem>
            <Button
              variant="secondary"
              onClick={onAddExpression}
              ouiaId="triage-filter-expression-add"
            >
              Add
            </Button>
          </ToolbarItem>
        </ToolbarGroup>
      </ToolbarContent>
    </Toolbar>
  );
};

const TriageFilterBar = ({ fields }) => {
  const { activeFilters, replaceFilters, updateFilters, onRemoveFilter } =
    use(FilterContext);

  // Remount the inputs when filters change elsewhere (bookmark selection,
  // removed chips) so their drafts reseed from the active filters.
  const filtersKey = filtersToAPIParams(
    (activeFilters || []).filter((f) => f.field !== 'project_id'),
  ).join('&');

  return (
    <>
      <FilterBarInputs
        key={filtersKey}
        fields={fields}
        activeFilters={activeFilters}
        replaceFilters={replaceFilters}
        updateFilters={updateFilters}
      />
      <ActiveFilters
        activeFilters={activeFilters}
        onRemoveFilter={onRemoveFilter}
        hideFilters={HIDE}
      />
    </>
  );
};

export default TriageFilterBar;
