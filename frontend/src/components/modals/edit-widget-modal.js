import { useEffect, useState, useCallback, useMemo } from 'react';

import {
  Button,
  Form,
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalVariant,
  Skeleton,
  TextInput,
} from '@patternfly/react-core';
import ExclamationCircleIcon from '@patternfly/react-icons/dist/esm/icons/exclamation-circle-icon';

import { HttpClient } from '../../utilities/http';
import { Settings } from '../../pages/settings';
import {
  useWidgetFilters,
  WidgetFilterComponent,
} from '../hooks/use-widget-filters';
import WidgetParameterFields from '../widget-parameter-fields';

const EditWidgetModal = ({
  onSave,
  onClose,
  isOpen,
  data,
  kind = 'widget',
  ouiaId = 'edit-widget-modal',
}) => {
  // const { primaryObject } = useContext(IbutsuContext);
  const [widgetType, setWidgetType] = useState({});
  const [title, setTitle] = useState('');
  const [weight, setWeight] = useState(10);
  const [componentLoaded, setComponentLoaded] = useState(false);
  const [params, setParams] = useState({});
  const isTitleValid = title !== '';
  const saveButtonDisabled = title === '';
  // Use the custom widget filters hook
  const {
    isResultBasedWidget,
    hasFilterParam,
    getActiveFiltersAsAPIString,
    resetFilterContext,
    CustomFilterProvider,
    resetCounter,
    runs,
  } = useWidgetFilters({
    widgetType,
    widgetId: data.widget,
    initialFilterString:
      data?.params?.additional_filters || data?.params?.filters,
    componentLoaded,
  });

  const onSaveModal = useCallback(async () => {
    const updatedParams = { ...params };
    widgetType.params?.forEach((param) => {
      const value = updatedParams[param.name];
      if (param.type === 'list' && typeof value === 'string') {
        updatedParams[param.name] = value
          .split('\n')
          .map((val) => val.trim())
          .filter(Boolean);
      }
    });

    // Convert activeFilters to API filter string for widgets that support filters
    const filterString = getActiveFiltersAsAPIString();
    if (filterString && hasFilterParam) {
      updatedParams.additional_filters = filterString;
    }

    // Note: project_id is handled at the widget config level, not in params
    // The Dashboard component will add project_id when saving the widget

    const updatedWidget = {
      title,
      params: updatedParams,
      weight: parseInt(weight) || 0,
      type: kind,
      widget: data.widget,
    };
    // onSave may resolve to false when saving failed: keep the inputs
    if ((await onSave(updatedWidget)) === false) return;
    setTitle('');
    setParams({});
    setWeight(0);
    setWidgetType({});
    resetFilterContext();
  }, [
    params,
    widgetType,
    kind,
    getActiveFiltersAsAPIString,
    hasFilterParam,
    title,
    weight,
    data.widget,
    onSave,
    resetFilterContext,
  ]);

  const onCloseModal = useCallback(() => {
    setTitle('');
    setParams({});
    setWeight(0);
    setWidgetType({});
    resetFilterContext();
    onClose();
  }, [onClose, resetFilterContext]);

  useEffect(() => {
    const syncData = async () => {
      setTitle(data.title);
      setWeight(data.weight || 0);
      setParams(
        Object.fromEntries(
          Object.entries(data.params || {}).map(([key, value]) => [
            key,
            Array.isArray(value) ? value.join('\n') : value,
          ]),
        ),
      );
    };
    syncData();
  }, [data]);

  const onParamChange = useCallback((value, event) => {
    setParams((prevParams) => ({
      ...prevParams,
      [event.target.name]: value,
    }));
  }, []);

  useEffect(() => {
    const fetchWidgetTypes = async () => {
      const response = await HttpClient.get(
        [Settings.serverUrl, 'widget', 'types'],
        { type: kind },
      );
      const typesData = await HttpClient.handleResponse(response);
      typesData.types.forEach((type) => {
        if (type.id === data.widget) {
          setWidgetType(type);
          setComponentLoaded(true);
        }
      });
    };
    const debouncer = setTimeout(() => {
      fetchWidgetTypes();
    }, 100);
    return () => {
      clearTimeout(debouncer);
    };
  }, [data.widget, kind]);

  // Wrapper for onParamChange to match WidgetParameterFields expected signature
  const handleParamChange = useCallback(
    (event, value) => {
      onParamChange(value, event);
    },
    [onParamChange],
  );

  const filterComponent = useMemo(() => {
    if (!hasFilterParam || !componentLoaded) return null;

    return (
      <WidgetFilterComponent
        isResultBasedWidget={isResultBasedWidget}
        runs={runs}
        CustomFilterProvider={CustomFilterProvider}
        widgetId={data.widget}
        resetCounter={resetCounter}
      />
    );
  }, [
    hasFilterParam,
    componentLoaded,
    isResultBasedWidget,
    data.widget,
    runs,
    CustomFilterProvider,
    resetCounter,
  ]);

  return (
    <Modal
      variant={ModalVariant.medium}
      isOpen={isOpen}
      onClose={onCloseModal}
      ouiaId={ouiaId}
    >
      <ModalHeader title={`Edit ${kind}`} />
      <ModalBody>
        {componentLoaded ? (
          <Form>
            <FormGroup label="Title" fieldId="widget-title" isRequired>
              <TextInput
                type="text"
                id="widget-title"
                name="widget-title"
                value={title}
                onChange={(_, value) => setTitle(value)}
                validated={isTitleValid.toString()}
                isRequired
                ouiaId="widget-title-input"
              />
              {isTitleValid !== true && (
                <FormHelperText>
                  <HelperText>
                    <HelperTextItem
                      icon={<ExclamationCircleIcon />}
                      variant="error"
                    >
                      Please enter a title for this {kind}
                    </HelperTextItem>
                  </HelperText>
                </FormHelperText>
              )}
            </FormGroup>
            <FormGroup label="Weight" fieldId="widget-weight">
              <TextInput
                type="number"
                id="widget-weight"
                name="widget-weight"
                value={weight}
                onChange={(_, value) => setWeight(value)}
                ouiaId="widget-weight-input"
              />
              <FormHelperText>
                <HelperText>
                  <HelperTextItem variant="default">
                    {kind === 'view'
                      ? 'How views are ordered in the sidebar'
                      : 'How widgets are ordered on the dashboard'}
                  </HelperTextItem>
                </HelperText>
              </FormHelperText>
            </FormGroup>
            <WidgetParameterFields
              widgetType={widgetType}
              params={params}
              onChange={handleParamChange}
              isLoaded={componentLoaded}
            />
            {filterComponent}
          </Form>
        ) : (
          <div>
            <Skeleton
              width="10%"
              height="15px"
              style={{ marginBottom: '5px' }}
            />
            <Skeleton width="100%" height="30px" />
          </div>
        )}
      </ModalBody>
      <ModalFooter>
        <Button
          variant="primary"
          onClick={onSaveModal}
          isDisabled={saveButtonDisabled}
          ouiaId="edit-widget-save-button"
        >
          Save
        </Button>
        <Button
          variant="link"
          onClick={onCloseModal}
          ouiaId="edit-widget-cancel-button"
        >
          Cancel
        </Button>
      </ModalFooter>
    </Modal>
  );
};

export default EditWidgetModal;
