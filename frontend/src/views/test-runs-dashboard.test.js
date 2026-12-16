import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';

import TestRunsDashboardView from './test-runs-dashboard';
import { IbutsuContext } from '../components/contexts/ibutsu-context';
import FilterProvider from '../components/contexts/filter-context';
import { HttpClient } from '../utilities/http';
import {
  createMockProject,
  createMockResult,
  createMockRun,
  createMockRunsResponse,
  createMockResultsResponse,
  mockHttpClientResponses,
  TEST_UUIDS,
} from '../test-utils';

vi.mock('../utilities/http');
vi.mock('../pages/settings', () => ({
  Settings: { serverUrl: 'http://localhost:8080/api' },
}));
vi.mock('../components/result-view', () => ({
  default: function ResultView() {
    return <div data-ouia-component-id="result-view">Result View</div>;
  },
}));

const VIEW_ID = '7f3c2a1e-5b4d-4e6f-8a9b-0c1d2e3f4a5b';
const project = createMockProject({ id: TEST_UUIDS.PROJECT_1 });
const view = {
  id: VIEW_ID,
  type: 'view',
  widget: 'test-runs-dashboard-view',
  title: 'Triage',
  params: {},
};
const run = createMockRun({
  id: TEST_UUIDS.RUN_1,
  component: 'ui-frontend',
  summary: { tests: 10, failures: 2, errors: 0, skips: 0 },
});
const bookmark = (overrides) => ({
  id: '0b6e3f0c-1a2b-4c3d-8e9f-1a2b3c4d5e6f',
  name: 'UI failures',
  filters: ['component~ui'],
  show_on_home: true,
  project_id: project.id,
  view_id: VIEW_ID,
  ...overrides,
});
const bookmarkA = bookmark({});
const bookmarkB = bookmark({
  id: '1c7f4a1d-2b3c-4d4e-9f0a-2b3c4d5e6f7a',
  name: 'Frontend',
  filters: ['component~^ui-front'],
});
const bookmarkMissing = bookmark({
  id: '2d8a5b2e-3c4d-4e5f-8a1b-3c4d5e6f7a8b',
  name: 'Nothing',
  filters: ['component~nomatch'],
});
const failedResult = createMockResult({
  id: '3e9b6c3f-4d5e-4f6a-9b2c-4d5e6f7a8b9c',
  run_id: run.id,
  result: 'failed',
  test_id: 'test_login_fails',
});

const getCalls = (path) =>
  HttpClient.get.mock.calls.filter(
    ([url]) => url[url.length - 1] === path || url.join('/').endsWith(path),
  );

const ok = (body) => ({ ok: true, status: 200, json: async () => body });

// Let pending promise chains (response -> json -> setState) settle
const flushPromises = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const renderView = (
  route = `/project/${project.id}/view/${VIEW_ID}`,
  testView = view,
) =>
  render(
    <MemoryRouter initialEntries={[route]}>
      <IbutsuContext value={{ primaryObject: project, primaryType: 'project' }}>
        <Routes>
          <Route
            path="/project/:project_id/view/:view_id"
            element={
              <FilterProvider key={VIEW_ID} fieldOptions={[]}>
                <TestRunsDashboardView view={testView} />
              </FilterProvider>
            }
          />
        </Routes>
      </IbutsuContext>
    </MemoryRouter>,
  );

describe('TestRunsDashboardView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockHttpClientResponses({
      '/run-bookmark/home': {
        days: 30,
        items: [
          { bookmark: bookmarkA, run },
          { bookmark: bookmarkB, run },
          { bookmark: bookmarkMissing, run: null },
        ],
      },
      '/run-bookmark': {
        bookmarks: [bookmarkB, bookmarkA],
        pagination: { page: 1, pageSize: 50, totalItems: 2, totalPages: 1 },
      },
      '/result': createMockResultsResponse([failedResult]),
      '/run': createMockRunsResponse([run]),
    });
    HttpClient.post.mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => bookmarkA,
    });
  });

  it('shows Home with grouped bookmark names and missing bookmarks', async () => {
    renderView();

    expect(
      await screen.findByText('UI failures, Frontend'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('No run in the last 30 days for: Nothing'),
    ).toBeInTheDocument();
    expect(getCalls('home')[0][1]).toEqual({
      view_id: VIEW_ID,
      project_id: project.id,
      days: 30,
    });
    expect(getCalls('run')).toHaveLength(0);
  });

  it('clamps the configured Home lookback to the API maximum', async () => {
    renderView(undefined, { ...view, params: { home_days: 999 } });

    await waitFor(() => expect(getCalls('home')).toHaveLength(1));
    expect(getCalls('home')[0][1].days).toBe(365);
  });

  it('ignores a run response superseded by newer filters', async () => {
    const apiRun = createMockRun({
      id: TEST_UUIDS.RUN_2,
      component: 'api-backend',
    });
    const baseGet = HttpClient.get.getMockImplementation();
    const pending = [];
    HttpClient.get.mockImplementation((url, params) =>
      url.at(-1) === 'run'
        ? new Promise((resolve) => pending.push({ params, resolve }))
        : baseGet(url, params),
    );
    renderView(`/project/${project.id}/view/${VIEW_ID}?component=[regex]ui`);

    await waitFor(() => expect(pending.length).toBeGreaterThan(0));
    fireEvent.change(
      document.querySelector(
        '[data-ouia-component-id="triage-filter-component"]',
      ),
      { target: { value: 'api' } },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() =>
      expect(
        pending.some(({ params }) => params.filter.includes('component~api')),
      ).toBe(true),
    );

    // pageSize matches the requested one so no pagination echo refetch runs
    const respond = (runs) =>
      ok(createMockRunsResponse(runs, { page: 1, pageSize: 20 }));
    const isNewest = ({ params }) => params.filter.includes('component~api');
    pending
      .filter(isNewest)
      .forEach(({ resolve }) => resolve(respond([apiRun])));
    expect(await screen.findByText('api-backend')).toBeInTheDocument();

    // the older request for component~ui resolves last
    pending
      .filter((request) => !isNewest(request))
      .forEach(({ resolve }) => resolve(respond([run])));
    await flushPromises();
    expect(screen.getByText('api-backend')).toBeInTheDocument();
    expect(screen.queryByText('ui-frontend')).not.toBeInTheDocument();
  });

  it('opens Runs with URL filters applied', async () => {
    renderView(`/project/${project.id}/view/${VIEW_ID}?component=[regex]ui`);

    await waitFor(() => expect(getCalls('run').length).toBeGreaterThan(0));
    const filter = getCalls('run').at(-1)[1].filter;
    expect(filter).toContain('component~ui');
    expect(filter).toContain(`project_id=${project.id}`);
    expect(await screen.findByText('ui-frontend')).toBeInTheDocument();
  });

  it('expands failed results and opens the drawer for a result', async () => {
    renderView(`/project/${project.id}/view/${VIEW_ID}?component=[regex]ui`);

    const failed = await screen.findByTitle('Failed');
    fireEvent.click(within(failed).getByRole('button'));

    const testLink = await screen.findByText('test_login_fails');
    expect(getCalls('result').at(-1)[1].filter).toEqual([
      `run_id=${run.id}`,
      'result=failed',
      `project_id=${project.id}`,
    ]);

    fireEvent.click(testLink);
    expect(await screen.findByText('Result View')).toBeInTheDocument();

    fireEvent.click(
      document.querySelector(
        '[data-ouia-component-id="test-runs-drawer-close"] button, button[data-ouia-component-id="test-runs-drawer-close"]',
      ),
    );
    await waitFor(() =>
      expect(screen.queryByText('Result View')).not.toBeInTheDocument(),
    );
  });

  it('saves the current filters as a bookmark', async () => {
    renderView(`/project/${project.id}/view/${VIEW_ID}?component=[regex]ui`);

    const saveButton = await screen.findByRole('button', {
      name: 'Save current view',
    });
    await waitFor(() => expect(saveButton).toBeEnabled());
    fireEvent.click(saveButton);
    fireEvent.change(screen.getByRole('textbox', { name: /name/i }), {
      target: { value: 'Mine' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(HttpClient.post).toHaveBeenCalled());
    expect(HttpClient.post).toHaveBeenCalledWith(
      ['http://localhost:8080/api', 'run-bookmark'],
      {
        view_id: VIEW_ID,
        project_id: project.id,
        name: 'Mine',
        filters: ['component~ui'],
        show_on_home: true,
      },
    );
  });

  it('keeps the save modal open on a duplicate name', async () => {
    HttpClient.post.mockResolvedValue({ ok: false, status: 409 });
    renderView(`/project/${project.id}/view/${VIEW_ID}?component=[regex]ui`);

    const saveButton = await screen.findByRole('button', {
      name: 'Save current view',
    });
    await waitFor(() => expect(saveButton).toBeEnabled());
    fireEvent.click(saveButton);
    fireEvent.change(screen.getByRole('textbox', { name: /name/i }), {
      target: { value: 'Dup' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByText('A bookmark with this name already exists'),
    ).toBeInTheDocument();
  });

  it('submits once and blocks closing while a save is pending', async () => {
    let resolvePost;
    HttpClient.post.mockReturnValue(
      new Promise((resolve) => {
        resolvePost = resolve;
      }),
    );
    renderView(`/project/${project.id}/view/${VIEW_ID}?component=[regex]ui`);

    const saveButton = await screen.findByRole('button', {
      name: 'Save current view',
    });
    await waitFor(() => expect(saveButton).toBeEnabled());
    fireEvent.click(saveButton);
    const nameInput = screen.getByRole('textbox', { name: /name/i });
    fireEvent.change(nameInput, { target: { value: 'Mine' } });
    // Enter twice in the name field submits the form twice
    fireEvent.submit(nameInput.closest('form'));
    fireEvent.submit(nameInput.closest('form'));

    expect(HttpClient.post).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await act(async () => {
      resolvePost({ ok: true, status: 201, json: async () => bookmarkA });
    });
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(HttpClient.post).toHaveBeenCalledTimes(1);
  });

  it('selecting a bookmark replaces filters and switches to Runs', async () => {
    renderView();

    await screen.findByText('UI failures, Frontend');
    const menu = document.querySelector(
      '[data-ouia-component-id="bookmark-menu"]',
    );
    fireEvent.click(within(menu).getByText('Frontend'));

    await waitFor(() => expect(getCalls('run').length).toBeGreaterThan(0));
    const filter = getCalls('run').at(-1)[1].filter;
    expect(filter).toContain('component~^ui-front');
    expect(filter).not.toContain('component~ui');
    expect(
      screen.getByRole('tab', { name: 'Runs', selected: true }),
    ).toBeInTheDocument();
  });
});
