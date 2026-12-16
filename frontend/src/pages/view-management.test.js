import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import ViewManagement from './view-management';
import { IbutsuContext } from '../components/contexts/ibutsu-context';
import { HttpClient } from '../utilities/http';
import { mockMatchMedia } from '../test-utils';

vi.mock('../utilities/http');
vi.mock('./settings', () => ({
  Settings: { serverUrl: 'http://localhost:8080/api' },
}));

vi.mock('../components/modals/new-widget-wizard', () => ({
  default: ({ isOpen, kind, saveCallback }) =>
    isOpen ? (
      <button
        data-ouia-component-id="mock-wizard-save"
        onClick={() =>
          saveCallback({
            title: 'New View',
            params: {},
            weight: 0,
            type: kind,
            widget: 'test-runs-dashboard-view',
          })
        }
      >
        save new
      </button>
    ) : null,
}));

vi.mock('../components/modals/edit-widget-modal', () => ({
  default: ({ isOpen, kind, data, onSave }) =>
    isOpen ? (
      <button
        data-ouia-component-id="mock-edit-save"
        onClick={() =>
          onSave({
            title: `${data.title} edited`,
            params: {},
            weight: 3,
            type: kind,
            widget: data.widget,
          })
        }
      >
        save edit
      </button>
    ) : null,
}));

const PROJECT_ID = '550e8400-e29b-41d4-a716-446655440000';
const PROJECT_VIEW = {
  id: '650e8400-e29b-41d4-a716-446655440001',
  title: 'Triage',
  widget: 'test-runs-dashboard-view',
  type: 'view',
  project_id: PROJECT_ID,
  navigable: true,
  weight: 1,
  params: {},
};
const GLOBAL_VIEW = {
  id: '650e8400-e29b-41d4-a716-446655440002',
  title: 'Global Trends',
  widget: 'jenkins-job-view',
  type: 'view',
  project_id: null,
  navigable: true,
  weight: 2,
  params: {},
};

const PAGE_TWO_VIEW = {
  ...PROJECT_VIEW,
  id: '650e8400-e29b-41d4-a716-446655440003',
  title: 'Page Two',
};

const ok = (body) => ({ ok: true, json: async () => body });

// Two pages of views: page 2 holds PAGE_TWO_VIEW
const pagedBody = (page) => ({
  widgets: page === 2 ? [PAGE_TWO_VIEW] : [PROJECT_VIEW, GLOBAL_VIEW],
  pagination: { page, pageSize: 20, totalItems: 21, totalPages: 2 },
});

describe('ViewManagement', () => {
  const refreshViews = vi.fn();

  const renderPage = () =>
    render(
      <MemoryRouter initialEntries={[`/project/${PROJECT_ID}/views`]}>
        <IbutsuContext value={{ refreshViews }}>
          <Routes>
            <Route
              path="/project/:project_id/views"
              element={<ViewManagement />}
            />
          </Routes>
        </IbutsuContext>
      </MemoryRouter>,
    );

  const waitForTable = () =>
    waitFor(() => expect(screen.getByText('Triage')).toBeInTheDocument());

  beforeEach(() => {
    vi.clearAllMocks();
    // error toasts pick their theme from the color-scheme media query
    mockMatchMedia();
    HttpClient.get.mockImplementation(async (url) =>
      url.includes('types')
        ? ok({
            types: [
              { id: 'test-runs-dashboard-view', title: 'Test Runs Dashboard' },
              { id: 'jenkins-job-view', title: 'Jenkins Job View' },
            ],
          })
        : ok({ widgets: [PROJECT_VIEW, GLOBAL_VIEW] }),
    );
    HttpClient.put.mockResolvedValue(ok({}));
    HttpClient.post.mockResolvedValue(ok({}));
    HttpClient.delete.mockResolvedValue(ok({}));
    HttpClient.handleResponse.mockImplementation(async (response) =>
      response.json(),
    );
  });

  it('lists project and global views with global ones read-only', async () => {
    renderPage();
    await waitForTable();

    expect(HttpClient.get).toHaveBeenCalledWith(
      ['http://localhost:8080/api', 'widget-config'],
      {
        filter: ['type=view', `project_id=${PROJECT_ID}`],
        page: 1,
        pageSize: 20,
      },
    );
    expect(HttpClient.get).toHaveBeenCalledWith(
      ['http://localhost:8080/api', 'widget', 'types'],
      { type: 'view' },
    );
    expect(screen.getByRole('link', { name: 'Triage' })).toHaveAttribute(
      'href',
      `/project/${PROJECT_ID}/view/${PROJECT_VIEW.id}`,
    );
    expect(screen.getByText('Test Runs Dashboard')).toBeInTheDocument();
    expect(screen.getByText('Project')).toBeInTheDocument();
    expect(screen.getByText('Global')).toBeInTheDocument();
    expect(screen.getByLabelText('Show Triage in sidebar')).toBeEnabled();
    expect(
      screen.getByLabelText('Show Global Trends in sidebar'),
    ).toBeDisabled();
    expect(screen.getByTestId(`edit-view-${GLOBAL_VIEW.id}`)).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getByTestId(`delete-view-${GLOBAL_VIEW.id}`)).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('pages through views beyond the first page', async () => {
    HttpClient.get.mockImplementation(async (url, params) =>
      url.includes('types') ? ok({ types: [] }) : ok(pagedBody(params.page)),
    );
    renderPage();
    await waitForTable();

    fireEvent.click(screen.getByRole('button', { name: /go to next page/i }));

    expect(await screen.findByText('Page Two')).toBeInTheDocument();
    expect(screen.queryByText('Triage')).not.toBeInTheDocument();
    expect(HttpClient.get).toHaveBeenLastCalledWith(
      ['http://localhost:8080/api', 'widget-config'],
      {
        filter: ['type=view', `project_id=${PROJECT_ID}`],
        page: 2,
        pageSize: 20,
      },
    );
  });

  it('ignores a list response superseded by a newer request', async () => {
    let listCalls = 0;
    const pending = [];
    HttpClient.get.mockImplementation((url, params) => {
      if (url.includes('types')) return Promise.resolve(ok({ types: [] }));
      listCalls += 1;
      const body = pagedBody(params.page);
      if (listCalls === 1) return Promise.resolve(ok(body));
      return new Promise((resolve) => pending.push(() => resolve(ok(body))));
    });
    renderPage();
    await waitForTable();

    // A toggle reloads page 1; moving to page 2 supersedes that reload
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Show Triage in sidebar'));
    });
    await waitFor(() => expect(pending).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: /go to next page/i }));
    await waitFor(() => expect(pending).toHaveLength(2));

    await act(async () => pending[1]());
    expect(await screen.findByText('Page Two')).toBeInTheDocument();
    await act(async () => {
      pending[0]();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByText('Page Two')).toBeInTheDocument();
    expect(screen.queryByText('Triage')).not.toBeInTheDocument();
  });

  it.each([
    ['add', 'add-view-button', 'mock-wizard-save', 'post'],
    ['edit', `edit-view-${PROJECT_VIEW.id}`, 'mock-edit-save', 'put'],
  ])(
    'keeps the %s modal open until saving succeeds',
    async (_, openId, saveId, method) => {
      HttpClient[method].mockRejectedValueOnce(new Error('Server error'));
      renderPage();
      await waitForTable();

      await act(async () => {
        fireEvent.click(screen.getByTestId(openId));
      });
      await act(async () => {
        fireEvent.click(screen.getByTestId(saveId));
      });
      expect(HttpClient[method]).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId(saveId)).toBeInTheDocument();
      expect(refreshViews).not.toHaveBeenCalled();

      await act(async () => {
        fireEvent.click(screen.getByTestId(saveId));
      });
      await waitFor(() =>
        expect(screen.queryByTestId(saveId)).not.toBeInTheDocument(),
      );
      expect(refreshViews).toHaveBeenCalledTimes(1);
    },
  );

  it('toggling the sidebar switch PUTs navigable false', async () => {
    renderPage();
    await waitForTable();

    await act(async () => {
      fireEvent.click(screen.getByLabelText('Show Triage in sidebar'));
    });

    await waitFor(() => {
      expect(HttpClient.put).toHaveBeenCalledWith(
        ['http://localhost:8080/api', 'widget-config', PROJECT_VIEW.id],
        {},
        { navigable: false },
      );
    });
    expect(refreshViews).toHaveBeenCalled();
  });

  it('adding a view posts type view and the project', async () => {
    renderPage();
    await waitForTable();

    await act(async () => {
      fireEvent.click(screen.getByTestId('add-view-button'));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('mock-wizard-save'));
    });

    await waitFor(() => {
      expect(HttpClient.post).toHaveBeenCalledWith(
        ['http://localhost:8080/api', 'widget-config'],
        expect.objectContaining({
          type: 'view',
          project: PROJECT_ID,
          navigable: true,
          widget: 'test-runs-dashboard-view',
        }),
      );
    });
    expect(refreshViews).toHaveBeenCalled();
  });

  it('editing a view sends navigable and the project', async () => {
    renderPage();
    await waitForTable();

    await act(async () => {
      fireEvent.click(screen.getByTestId(`edit-view-${PROJECT_VIEW.id}`));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('mock-edit-save'));
    });

    await waitFor(() => {
      expect(HttpClient.put).toHaveBeenCalledWith(
        ['http://localhost:8080/api', 'widget-config', PROJECT_VIEW.id],
        {},
        expect.objectContaining({
          title: 'Triage edited',
          type: 'view',
          navigable: true,
          project: PROJECT_ID,
        }),
      );
    });
    expect(refreshViews).toHaveBeenCalled();
  });

  it('deleting a view calls widget-config/<id>', async () => {
    renderPage();
    await waitForTable();

    await act(async () => {
      fireEvent.click(screen.getByTestId(`delete-view-${PROJECT_VIEW.id}`));
    });
    expect(screen.getByText(/bookmarks are deleted too/)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('delete-confirm-button'));
    });

    await waitFor(() => {
      expect(HttpClient.delete).toHaveBeenCalledWith([
        'http://localhost:8080/api',
        'widget-config',
        PROJECT_VIEW.id,
      ]);
    });
    expect(refreshViews).toHaveBeenCalled();
  });
});
