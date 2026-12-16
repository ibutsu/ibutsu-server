import { use, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  Button,
  Card,
  CardBody,
  Flex,
  FlexItem,
  PageSection,
  Pagination,
  Spinner,
  Switch,
  Title,
  Tooltip,
} from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { toast } from 'react-toastify';

import { HttpClient } from '../utilities/http';
import { Settings } from './settings';
import { getDarkTheme } from '../utilities';
import { IbutsuContext } from '../components/contexts/ibutsu-context';
import ToastWrapper from '../components/toast-wrapper';
import NewWidgetWizard from '../components/modals/new-widget-wizard';
import EditWidgetModal from '../components/modals/edit-widget-modal';
import DeleteModal from '../components/modals/delete-modal';
import usePagination from '../components/hooks/use-pagination';

const GLOBAL_TOOLTIP = 'Global views are managed through the API';

const showError = (title, error) => {
  toast(ToastWrapper, {
    data: { type: 'danger', title, message: error?.message || String(error) },
    type: 'error',
    theme: getDarkTheme() ? 'dark' : 'light',
  });
};

const withGlobalTooltip = (isGlobal, element) =>
  isGlobal ? <Tooltip content={GLOBAL_TOOLTIP}>{element}</Tooltip> : element;

const ViewManagement = () => {
  const { project_id } = useParams();
  const { refreshViews } = use(IbutsuContext);
  const [views, setViews] = useState([]);
  const [viewTypes, setViewTypes] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editView, setEditView] = useState();
  const [deleteView, setDeleteView] = useState();
  const {
    page,
    setPage,
    onSetPage,
    pageSize,
    onSetPageSize,
    totalItems,
    setTotalItems,
  } = usePagination({ setParams: false });

  // Switching project starts over on page 1 behind the spinner
  const [loadedProjectId, setLoadedProjectId] = useState(project_id);
  if (loadedProjectId !== project_id) {
    setLoadedProjectId(project_id);
    setPage(1);
    setIsLoading(true);
  }

  useEffect(() => {
    // A superseded request (older reload or previous project) must not
    // overwrite the current list
    let ignore = false;
    const fetchViews = async () => {
      try {
        const response = await HttpClient.get(
          [Settings.serverUrl, 'widget-config'],
          {
            filter: ['type=view', `project_id=${project_id}`],
            page,
            pageSize,
          },
        );
        const data = await HttpClient.handleResponse(response);
        if (ignore) return;
        const total = data.pagination?.totalItems ?? 0;
        const lastPage = Math.max(1, Math.ceil(total / pageSize));
        if (page > lastPage) {
          // e.g. the only view on the last page was deleted
          setPage(lastPage);
          return;
        }
        setViews(data.widgets || []);
        setTotalItems(total);
      } catch (error) {
        if (ignore) return;
        showError('Error loading views', error);
      }
      setIsLoading(false);
    };
    fetchViews();
    return () => {
      ignore = true;
    };
  }, [project_id, page, pageSize, reloadKey, setPage, setTotalItems]);

  useEffect(() => {
    const fetchTypes = async () => {
      try {
        const response = await HttpClient.get(
          [Settings.serverUrl, 'widget', 'types'],
          { type: 'view' },
        );
        const data = await HttpClient.handleResponse(response);
        setViewTypes(data.types || []);
      } catch (error) {
        showError('Error loading view types', error);
      }
    };
    fetchTypes();
  }, []);

  const typeTitles = useMemo(
    () => Object.fromEntries(viewTypes.map((t) => [t.id, t.title])),
    [viewTypes],
  );

  const onMutated = useCallback(() => {
    setReloadKey((k) => k + 1);
    refreshViews?.();
  }, [refreshViews]);

  // Resolves to whether the request succeeded
  const mutate = useCallback(
    async (request, errorTitle) => {
      try {
        const response = await request();
        await HttpClient.handleResponse(response);
      } catch (error) {
        showError(errorTitle, error);
        return false;
      }
      onMutated();
      return true;
    },
    [onMutated],
  );

  const onToggleNavigable = useCallback(
    (view, checked) =>
      mutate(
        () =>
          HttpClient.put(
            [Settings.serverUrl, 'widget-config', view.id],
            {},
            { navigable: checked },
          ),
        'Error updating view',
      ),
    [mutate],
  );

  // The modals stay open with their inputs until the save succeeds
  const onAddSave = useCallback(
    async (newView) => {
      const saved = await mutate(
        () =>
          HttpClient.post([Settings.serverUrl, 'widget-config'], {
            ...newView,
            project: project_id,
            navigable: true,
          }),
        'Error adding view',
      );
      if (saved) setIsAddOpen(false);
      return saved;
    },
    [mutate, project_id],
  );

  const onEditSave = useCallback(
    async (updated) => {
      const saved = await mutate(
        () =>
          HttpClient.put(
            [Settings.serverUrl, 'widget-config', editView.id],
            {},
            {
              ...updated,
              navigable: editView.navigable,
              project: project_id,
            },
          ),
        'Error updating view',
      );
      if (saved) setEditView();
      return saved;
    },
    [editView, mutate, project_id],
  );

  return (
    <PageSection>
      <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }}>
        <FlexItem>
          <Title headingLevel="h1">Manage Views</Title>
        </FlexItem>
        <FlexItem>
          <Button
            variant="primary"
            onClick={() => setIsAddOpen(true)}
            ouiaId="add-view-button"
          >
            Add view
          </Button>
        </FlexItem>
      </Flex>
      <Card>
        <CardBody>
          {isLoading ? (
            <Spinner aria-label="Loading views" />
          ) : (
            <Table
              aria-label="Views"
              variant="compact"
              ouiaId="view-management-table"
            >
              <Thead>
                <Tr>
                  <Th>Title</Th>
                  <Th>Type</Th>
                  <Th>Scope</Th>
                  <Th>In sidebar</Th>
                  <Th>Weight</Th>
                  <Th screenReaderText="Actions" />
                </Tr>
              </Thead>
              <Tbody>
                {views.map((view) => {
                  const isGlobal = !view.project_id;
                  return (
                    <Tr key={view.id} ouiaId={`view-row-${view.id}`}>
                      <Td dataLabel="Title">
                        <Link to={`/project/${project_id}/view/${view.id}`}>
                          {view.title}
                        </Link>
                      </Td>
                      <Td dataLabel="Type">
                        {typeTitles[view.widget] || view.widget}
                      </Td>
                      <Td dataLabel="Scope">
                        {isGlobal ? 'Global' : 'Project'}
                      </Td>
                      <Td dataLabel="In sidebar">
                        {withGlobalTooltip(
                          isGlobal,
                          <Switch
                            id={`view-navigable-${view.id}`}
                            aria-label={`Show ${view.title} in sidebar`}
                            isChecked={!!view.navigable}
                            isDisabled={isGlobal}
                            onChange={(_, checked) =>
                              onToggleNavigable(view, checked)
                            }
                            ouiaId={`view-navigable-${view.id}`}
                          />,
                        )}
                      </Td>
                      <Td dataLabel="Weight">{view.weight}</Td>
                      <Td dataLabel="Actions" isActionCell>
                        {withGlobalTooltip(
                          isGlobal,
                          <span>
                            <Button
                              variant="secondary"
                              size="sm"
                              isAriaDisabled={isGlobal}
                              onClick={() => setEditView(view)}
                              ouiaId={`edit-view-${view.id}`}
                            >
                              Edit
                            </Button>{' '}
                            <Button
                              variant="danger"
                              size="sm"
                              isAriaDisabled={isGlobal}
                              onClick={() => setDeleteView(view)}
                              ouiaId={`delete-view-${view.id}`}
                            >
                              Delete
                            </Button>
                          </span>,
                        )}
                      </Td>
                    </Tr>
                  );
                })}
              </Tbody>
            </Table>
          )}
          <Pagination
            itemCount={totalItems}
            page={page}
            perPage={pageSize}
            onSetPage={onSetPage}
            onPerPageSelect={onSetPageSize}
            isCompact
            ouiaId="view-management-pagination"
          />
        </CardBody>
      </Card>
      <NewWidgetWizard
        kind="view"
        isOpen={isAddOpen}
        saveCallback={onAddSave}
        closeCallback={() => setIsAddOpen(false)}
      />
      {editView && (
        <EditWidgetModal
          kind="view"
          isOpen
          data={editView}
          onSave={onEditSave}
          onClose={() => setEditView()}
        />
      )}
      {deleteView && (
        <DeleteModal
          isOpen
          title="Delete view"
          body={`Delete "${deleteView.title}"? Its bookmarks are deleted too.`}
          toDeletePath={['widget-config']}
          toDeleteId={deleteView.id}
          onDelete={onMutated}
          onClose={() => setDeleteView()}
        />
      )}
    </PageSection>
  );
};

export default ViewManagement;
