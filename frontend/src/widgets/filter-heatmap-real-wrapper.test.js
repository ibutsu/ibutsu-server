import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { FilterHeatmapWidget } from './filter-heatmap';
import { HttpClient } from '../utilities/http';
import { IbutsuContext } from '../components/contexts/ibutsu-context';

vi.mock('../utilities/http');
vi.mock('../pages/settings', () => ({
  Settings: {
    serverUrl: 'http://localhost:8080/api',
  },
}));

vi.mock('../components/widget-header', () => ({
  default: function WidgetHeader({ title }) {
    return <div>{title}</div>;
  },
}));

vi.mock('../components/param-dropdown', () => ({
  default: function ParamDropdown() {
    return <div />;
  },
}));

describe('FilterHeatmapWidget with real HeatMapWrapper', () => {
  it('should render configured threshold colors on heatmap cells', async () => {
    HttpClient.get.mockResolvedValue({
      ok: true,
      json: async () => ({
        heatmap: {
          component: [
            [0, 0],
            [99, 'run-failed', null, '1'],
            [100, 'run-passed', null, '2'],
          ],
        },
      }),
    });
    HttpClient.handleResponse.mockImplementation((response) => response.json());

    render(
      <MemoryRouter>
        <IbutsuContext value={{ primaryObject: { id: 'project-id' } }}>
          <FilterHeatmapWidget
            title="Threshold heatmap"
            params={{
              project: 'project-id',
              builds: 5,
              group_field: 'component',
              skipped_threshold: 100,
              passed_threshold: 100,
            }}
          />
        </IbutsuContext>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByText('99').closest('[role="button"]').getAttribute('style'),
      ).toContain('var(--pf-t--chart--color--red-orange--300)');
      expect(
        screen
          .getByText('100')
          .closest('[role="button"]')
          .getAttribute('style'),
      ).toContain('var(--pf-t--chart--color--green--100)');
    });
  });
});
