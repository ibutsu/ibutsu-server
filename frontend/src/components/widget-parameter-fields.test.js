import { render, screen } from '@testing-library/react';
import WidgetParameterFields from './widget-parameter-fields';

vi.mock('linkify-react', () => ({
  default: ({ children }) => <>{children}</>,
}));

describe('WidgetParameterFields', () => {
  it('should display default values for unset parameters', () => {
    const widgetType = {
      params: [
        {
          name: 'threshold',
          description: 'Numeric threshold',
          type: 'float',
          default: 85,
          required: false,
        },
        {
          name: 'count_skips',
          description: 'Count skips',
          type: 'boolean',
          default: true,
          required: false,
        },
        {
          name: 'items',
          description: 'List items',
          type: 'list',
          default: 'one\ntwo',
          required: false,
        },
      ],
    };

    render(
      <WidgetParameterFields
        widgetType={widgetType}
        params={{}}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByRole('spinbutton', { name: 'threshold' })).toHaveValue(
      85,
    );
    expect(screen.getByRole('checkbox', { name: /Count skips/ })).toBeChecked();
    expect(screen.getByRole('textbox', { name: 'items' })).toHaveValue(
      'one\ntwo',
    );
  });

  it('should preserve set falsy values over defaults', () => {
    const widgetType = {
      params: [
        {
          name: 'threshold',
          description: 'Numeric threshold',
          type: 'integer',
          default: 85,
          required: false,
        },
        {
          name: 'count_skips',
          description: 'Count skips',
          type: 'boolean',
          default: true,
          required: false,
        },
      ],
    };

    render(
      <WidgetParameterFields
        widgetType={widgetType}
        params={{ threshold: 0, count_skips: false }}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByRole('spinbutton', { name: 'threshold' })).toHaveValue(
      0,
    );
    expect(
      screen.getByRole('checkbox', { name: /Count skips/ }),
    ).not.toBeChecked();
  });
});
