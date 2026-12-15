import { use, useCallback, useMemo, useState } from 'react';
import { useLocation } from 'react-router';

import {
  Drawer,
  DrawerActions,
  DrawerCloseButton,
  DrawerContent,
  DrawerContentBody,
  DrawerHead,
  DrawerPanelBody,
  DrawerPanelContent,
  Grid,
  GridItem,
  Tab,
  Tabs,
  TabTitleText,
  Title,
} from '@patternfly/react-core';

import { IbutsuContext } from '../components/contexts/ibutsu-context';
import { FilterContext } from '../components/contexts/filter-context';
import { useTabHook } from '../components/hooks/use-tab';
import ResultView from '../components/result-view';
import BookmarkPanel from '../components/test-runs-dashboard/bookmark-panel';
import TriageFilterBar from '../components/test-runs-dashboard/filter-bar';
import TestRunsHome from '../components/test-runs-dashboard/home-tab';
import TestRunsList from '../components/test-runs-dashboard/runs-tab';
import { getViewFields } from '../components/test-runs-dashboard/fields';
import { parseAPIFilterString } from '../utilities';

const TABS = ['home', 'runs'];
const PAGINATION_KEYS = ['page', 'pageSize'];

const TestRunsDashboardView = ({ view }) => {
  const { primaryObject } = use(IbutsuContext);
  const { replaceFilters } = use(FilterContext);
  const location = useLocation();
  const projectId = primaryObject?.id;
  const fields = useMemo(() => getViewFields(view?.params), [view?.params]);

  // Filtered links open on Runs; everything else starts on Home
  const [defaultTab] = useState(() =>
    [...new URLSearchParams(location.search).keys()].some(
      (key) => !PAGINATION_KEYS.includes(key),
    )
      ? 'runs'
      : 'home',
  );
  const { activeTab, onTabSelect } = useTabHook({
    validTabIndicies: TABS,
    defaultTab,
  });

  const [selectedResult, setSelectedResult] = useState(null);
  const [bookmarksVersion, setBookmarksVersion] = useState(0);

  const onSelectResult = useCallback((result) => setSelectedResult(result), []);
  const onBookmarksChanged = useCallback(
    () => setBookmarksVersion((v) => v + 1),
    [],
  );
  const onSelectHome = useCallback(
    () => onTabSelect(null, 'home'),
    [onTabSelect],
  );
  const onSelectBookmark = useCallback(
    (bookmark) =>
      replaceFilters(
        (bookmark.filters || []).map(parseAPIFilterString).filter(Boolean),
        { hash: '#runs' },
      ),
    [replaceFilters],
  );

  const panelContent = (
    <DrawerPanelContent isResizable defaultSize="45%">
      {selectedResult && (
        <>
          <DrawerHead>
            <Title headingLevel="h2" size="lg">
              {selectedResult.test_id}
            </Title>
            <DrawerActions>
              <DrawerCloseButton
                onClick={() => setSelectedResult(null)}
                data-ouia-component-id="test-runs-drawer-close"
              />
            </DrawerActions>
          </DrawerHead>
          <DrawerPanelBody>
            <ResultView
              testResult={selectedResult}
              skipHash
              hideTestHistory
              hideTestObject
              defaultTab="summary"
            />
          </DrawerPanelBody>
        </>
      )}
    </DrawerPanelContent>
  );

  if (!projectId) {
    return null;
  }

  return (
    <Drawer isExpanded={!!selectedResult} ouiaId="test-runs-drawer">
      <DrawerContent panelContent={panelContent}>
        <DrawerContentBody>
          <Grid hasGutter>
            <GridItem span={3}>
              <BookmarkPanel
                view={view}
                projectId={projectId}
                activeTab={activeTab}
                onSelectHome={onSelectHome}
                onSelectBookmark={onSelectBookmark}
                onBookmarksChanged={onBookmarksChanged}
              />
            </GridItem>
            <GridItem span={9}>
              <Tabs
                activeKey={activeTab}
                onSelect={onTabSelect}
                mountOnEnter
                unmountOnExit
                ouiaId="test-runs-tabs"
              >
                <Tab
                  eventKey="home"
                  title={<TabTitleText>Home</TabTitleText>}
                  ouiaId="test-runs-tab-home"
                >
                  <TestRunsHome
                    view={view}
                    projectId={projectId}
                    fields={fields}
                    reloadKey={bookmarksVersion}
                    onSelectResult={onSelectResult}
                  />
                </Tab>
                <Tab
                  eventKey="runs"
                  title={<TabTitleText>Runs</TabTitleText>}
                  ouiaId="test-runs-tab-runs"
                >
                  <TriageFilterBar fields={fields} />
                  <TestRunsList
                    fields={fields}
                    projectId={projectId}
                    onSelectResult={onSelectResult}
                  />
                </Tab>
              </Tabs>
            </GridItem>
          </Grid>
        </DrawerContentBody>
      </DrawerContent>
    </Drawer>
  );
};

export default TestRunsDashboardView;
