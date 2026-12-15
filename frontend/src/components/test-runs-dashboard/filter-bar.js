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
const HIDE = ['project_id'];

const FilterBarInputs = ({
  fields,
  activeFilters,
  replaceFilters,
  updateFilters,
}) => {
  const findValue = (field) =>
    activeFilters?.find((f) => f.field === field)?.value ?? '';

  const [drafts, setDrafts] = useState(() =>
    Object.fromEntries(fields.map((field) => [field, findValue(field)])),
  );
  const [minFailures, setMinFailures] = useState(() =>
    findValue(MIN_FAILURES_FIELD),
  );
  const [expression, setExpression] = useState('');
  const [expressionError, setExpressionError] = useState(false);

  const onApply = () => {
    const quickFields = [...fields, MIN_FAILURES_FIELD];
    const kept = (activeFilters || []).filter(
      (f) => f.field !== 'project_id' && !quickFields.includes(f.field),
    );
    const quick = fields
      .filter((field) => drafts[field]?.trim())
      .map((field) => ({
        field,
        operator: 'regex',
        value: drafts[field].trim(),
      }));
    const minFailuresValue = String(minFailures).trim();
    replaceFilters(
      [
        ...kept,
        ...quick,
        ...(minFailuresValue
          ? [
              {
                field: MIN_FAILURES_FIELD,
                operator: 'gte',
                value: minFailuresValue,
              },
            ]
          : []),
      ],
      { hash: '#runs' },
    );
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
