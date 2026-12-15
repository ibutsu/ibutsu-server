import { useCallback, useEffect, useState } from 'react';

import {
  Alert,
  Button,
  Pagination,
  PaginationVariant,
  Spinner,
} from '@patternfly/react-core';
import {
  Table,
  TableVariant,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
} from '@patternfly/react-table';

import { HttpClient } from '../../utilities/http';
import { Settings } from '../../pages/settings';
const DEFAULT_PAGE_SIZE = 25;

// Local pagination: usePagination would seed page/pageSize from the URL,
// which belongs to the surrounding runs table.
const RunResultsExpansion = ({ run, status, projectId, onSelectResult }) => {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [totalItems, setTotalItems] = useState(0);
  const [results, setResults] = useState([]);
  const [fetching, setFetching] = useState(true);
  const [isError, setIsError] = useState(false);

  const onSetPage = useCallback((_, newPage) => setPage(newPage), []);
  const onSetPageSize = useCallback((_, newPageSize, newPage) => {
    setPageSize(newPageSize);
    setPage(newPage);
  }, []);

  useEffect(() => {
    let ignore = false;
    const fetchResults = async () => {
      setFetching(true);
      setIsError(false);
      try {
        const response = await HttpClient.get([Settings.serverUrl, 'result'], {
          filter: [
            `run_id=${run.id}`,
            `result=${status}`,
            `project_id=${projectId}`,
          ],
          page,
          pageSize,
        });
        const data = await HttpClient.handleResponse(response);
        if (!ignore) {
          setResults(data.results || []);
          setTotalItems(data.pagination?.totalItems ?? 0);
        }
      } catch (error) {
        console.error('Error fetching run results:', error);
        if (!ignore) {
          setResults([]);
          setIsError(true);
        }
      }
      if (!ignore) {
        setFetching(false);
      }
    };
    fetchResults();
    return () => {
      ignore = true;
    };
  }, [run.id, status, projectId, page, pageSize]);

  if (isError) {
    return (
      <Alert
        isInline
        variant="danger"
        title="Error loading results"
        ouiaId="run-results-expansion-error"
      />
    );
  }
  if (fetching) {
    return <Spinner size="md" aria-label="Loading results" />;
  }

  return (
    <div data-ouia-component-id="run-results-expansion">
      <Table
        variant={TableVariant.compact}
        aria-label={`${status} results`}
        ouiaId="run-results-expansion-table"
      >
        <Thead>
          <Tr>
            <Th>Test</Th>
            <Th>Duration</Th>
          </Tr>
        </Thead>
        <Tbody>
          {results.map((result) => (
            <Tr key={result.id}>
              <Td>
                <Button
                  variant="link"
                  isInline
                  onClick={() => onSelectResult(result)}
                  ouiaId={`run-result-${result.id}`}
                >
                  {result.test_id}
                </Button>
              </Td>
              <Td>{Math.ceil(result.duration) + 's'}</Td>
            </Tr>
          ))}
        </Tbody>
      </Table>
      {totalItems > pageSize && (
        <Pagination
          isCompact
          variant={PaginationVariant.bottom}
          itemCount={totalItems}
          page={page}
          perPage={pageSize}
          onSetPage={onSetPage}
          onPerPageSelect={onSetPageSize}
          ouiaId="run-results-expansion-pagination"
        />
      )}
    </div>
  );
};

export default RunResultsExpansion;
