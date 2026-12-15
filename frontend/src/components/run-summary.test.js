import { fireEvent, render, screen } from '@testing-library/react';
import RunSummary from './run-summary';

// Three statuses: LabelGroup collapses anything past three into "N more"
const SUMMARY = { tests: 10, failures: 2, errors: 1 };

describe('RunSummary', () => {
  it('renders nothing without a summary', () => {
    const { container } = render(<RunSummary />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders filled, non-clickable labels without onStatusClick', () => {
    render(<RunSummary summary={SUMMARY} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByTitle('Passed')).toHaveTextContent('7');
    expect(screen.getByTitle('Failed')).not.toHaveClass('pf-m-outline');
  });

  it.each([
    ['Passed', 'passed'],
    ['Failed', 'failed'],
    ['Error', 'error'],
  ])('clicking %s reports status %s', (title, status) => {
    const onStatusClick = vi.fn();
    render(<RunSummary summary={SUMMARY} onStatusClick={onStatusClick} />);
    fireEvent.click(
      screen.getByTitle(title).querySelector('button') ??
        screen.getByTitle(title),
    );
    expect(onStatusClick).toHaveBeenCalledWith(status);
  });

  it('fills only the active status and outlines the rest', () => {
    render(
      <RunSummary
        summary={SUMMARY}
        onStatusClick={vi.fn()}
        activeStatus="failed"
      />,
    );
    expect(screen.getByTitle('Failed')).not.toHaveClass('pf-m-outline');
    expect(screen.getByTitle('Passed')).toHaveClass('pf-m-outline');
    expect(screen.getByTitle('Error')).toHaveClass('pf-m-outline');
  });
});
