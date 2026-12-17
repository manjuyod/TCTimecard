import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PayPeriodSummaryPage } from './PayPeriodSummaryPage';

let sessionFranchiseId = 77;
vi.mock('../../providers/AuthProvider', () => ({
  useAuth: () => ({
    session: { accountType: 'ADMIN', accountId: 100, franchiseId: sessionFranchiseId },
  }),
}));
const originalFetch = globalThis.fetch;
afterEach(() => {
  cleanup();
  sessionFranchiseId = 77;
  globalThis.fetch = originalFetch;
});

const franchise15Summary = {
  payPeriod: {
    franchiseId: 15,
    timezone: 'UTC',
    periodType: 'semimonthly',
    startDate: '2026-09-01',
    endDate: '2026-09-15',
    startAt: '2026-09-01T00:00:00Z',
    endAt: '2026-09-16T00:00:00Z',
    source: 'computed',
    overrideId: null,
    resolvedForDate: '2026-09-05',
  },
  rows: [
    {
      tutorId: 88,
      firstName: 'Alex',
      lastName: 'Rivera',
      reportedCrmHours: 3,
      loggedHours: 3,
    },
  ],
};

it('applies the entered franchise and keeps the displayed scope while editing filters', async () => {
  sessionFranchiseId = 1;
  const requests: string[] = [];
  globalThis.fetch = async (input) => {
    requests.push(String(input));
    return new Response(JSON.stringify(franchise15Summary));
  };
  render(<PayPeriodSummaryPage />);
  const franchise = screen.getByPlaceholderText('e.g. 101');
  fireEvent.change(franchise, { target: { value: '15' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
  await screen.findByText('Rivera, Alex');
  const summary = '/api/hours/admin/pay-period/summary?franchiseId=15';
  expect(requests).toEqual([summary]);

  fireEvent.change(franchise, { target: { value: '26' } });
  fireEvent.click(screen.getByLabelText('Custom date'));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await screen.findByText('Rivera, Alex');
  expect(requests).toEqual([summary, summary]);
  expect(screen.getByText(/Franchise 15.*Sep 1, 2026.*Sep 15, 2026/)).toBeInTheDocument();
});

it('refreshes the first draft, then keeps the successful franchise and date after a failed switch', async () => {
  sessionFranchiseId = 1;
  const requests: string[] = [];
  globalThis.fetch = async (input) => {
    const path = String(input);
    requests.push(path);
    if (path.includes('franchiseId=26')) {
      return new Response(JSON.stringify({ error: 'Report unavailable' }), { status: 503 });
    }
    return new Response(JSON.stringify(franchise15Summary));
  };
  render(<PayPeriodSummaryPage />);
  const franchise = screen.getByPlaceholderText('e.g. 101');
  fireEvent.change(franchise, { target: { value: '15' } });
  fireEvent.click(screen.getByLabelText('Custom date'));
  fireEvent.change(screen.getByPlaceholderText('YYYY-MM-DD'), { target: { value: '2026-09-05' } });
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await screen.findByText('Rivera, Alex');
  const summary = '/api/hours/admin/pay-period/summary?franchiseId=15&forDate=2026-09-05';
  expect(requests).toEqual([summary]);

  fireEvent.change(franchise, { target: { value: '26' } });
  fireEvent.click(screen.getByLabelText('Current'));
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
  await screen.findByText('Report unavailable');
  expect(screen.getByText(/Franchise 15.*Sep 1, 2026/)).toBeInTheDocument();
  expect(screen.getByText('Rivera, Alex')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await screen.findByText('Rivera, Alex');
  fireEvent.focus(window);
  await screen.findByText('Rivera, Alex');
  expect(requests).toEqual([
    summary,
    '/api/hours/admin/pay-period/summary?franchiseId=26',
    summary,
    summary,
  ]);
});

it('blocks copying or downloading the previous report during a franchise switch', async () => {
  sessionFranchiseId = 1;
  let finishSwitch!: (response: Response) => void;
  globalThis.fetch = async (input) => {
    if (String(input).includes('franchiseId=26')) {
      return new Promise((resolve) => { finishSwitch = resolve; });
    }
    return new Response(JSON.stringify(franchise15Summary));
  };
  render(<PayPeriodSummaryPage />);
  const franchise = screen.getByPlaceholderText('e.g. 101');
  const apply = screen.getByRole('button', { name: 'Apply filters' });
  const copy = screen.getByRole('button', { name: 'Copy table' });
  const download = screen.getByRole('button', { name: 'Export' });
  fireEvent.change(franchise, { target: { value: '15' } });
  fireEvent.click(apply);
  await screen.findByText('Rivera, Alex');
  expect(copy).toBeEnabled();
  expect(download).toBeEnabled();

  fireEvent.change(franchise, { target: { value: '26' } });
  fireEvent.click(apply);
  await waitFor(() => expect(finishSwitch).toBeTypeOf('function'));
  expect(copy).toBeDisabled();
  expect(download).toBeDisabled();
  await act(async () => finishSwitch(new Response('Unavailable', { status: 503 })));
  await screen.findByText('Rivera, Alex');
  expect(copy).toBeEnabled();
  expect(download).toBeEnabled();
});

it.each(['', '0', '-1', '1.5', 'abc', '0x10', '1e2', '9007199254740992'])(
  'rejects invalid franchise ID "%s" before requesting a report',
  async (value) => {
    sessionFranchiseId = 1;
    const requests: string[] = [];
    globalThis.fetch = async (input) => {
      requests.push(String(input));
      return new Response(JSON.stringify(franchise15Summary));
    };
    render(<PayPeriodSummaryPage />);
    fireEvent.change(screen.getByPlaceholderText('e.g. 101'), { target: { value } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    });
    expect(requests).toEqual([]);
    expect(screen.getByText(/Franchise ID must be a positive integer/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apply filters' })).toBeEnabled();
  },
);

it('refreshes counted hours when returning to the summary after a correction', async () => {
  let summaries = 0;
  globalThis.fetch = async () => {
    summaries++;
    return new Response(
      JSON.stringify({
        payPeriod: {
          franchiseId: 77,
          timezone: 'UTC',
          startDate: '2026-09-01',
          endDate: '2026-09-15',
        },
        rows: [
          {
            tutorId: 88,
            firstName: 'Alex',
            lastName: 'Rivera',
            reportedCrmHours: 3,
            loggedHours: summaries === 1 ? 3 : 0,
            diff: summaries === 1 ? 0 : -3,
          },
        ],
      }),
    );
  };
  render(<PayPeriodSummaryPage />);
  await screen.findByText('Rivera, Alex');
  fireEvent.focus(window);
  await waitFor(() => expect(summaries).toBe(2));
  expect(screen.getAllByText('0.00').length).toBeGreaterThan(0);
});

it('focus cannot supersede an explicit Previous-period selection still resolving', async () => {
  const requests: string[] = [];
  let resolveCurrent!: (response: Response) => void;
  globalThis.fetch = async (input) => {
    const path = String(input);
    requests.push(path);
    if (path.startsWith('/api/pay-period/current'))
      return new Promise((resolve) => {
        resolveCurrent = resolve;
      });
    return new Response(
      JSON.stringify({
        payPeriod: {
          franchiseId: 77,
          timezone: 'UTC',
          startDate: '2026-09-01',
          endDate: '2026-09-15',
        },
        rows: [
          {
            tutorId: 88,
            firstName: 'Alex',
            lastName: 'Rivera',
            reportedCrmHours: 3,
            loggedHours: 3,
            diff: 0,
          },
        ],
      }),
    );
  };
  render(<PayPeriodSummaryPage />);
  await screen.findByText('Rivera, Alex');
  expect(screen.queryByPlaceholderText('e.g. 101')).not.toBeInTheDocument();
  expect(requests[0]).toBe('/api/hours/admin/pay-period/summary?franchiseId=77');
  fireEvent.click(screen.getByLabelText('Previous'));
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
  await waitFor(() => expect(resolveCurrent).toBeTypeOf('function'));
  fireEvent.focus(window);
  await act(async () =>
    resolveCurrent(
      new Response(
        JSON.stringify({
          payPeriod: {
            franchiseId: 77,
            timezone: 'UTC',
            startDate: '2026-09-01',
            endDate: '2026-09-15',
          },
        }),
      ),
    ),
  );
  await waitFor(() =>
    expect(requests.some((path) => path.includes('forDate=2026-08-31'))).toBe(
      true,
    ),
  );
  expect(
    requests.filter(
      (path) => path.includes('/summary?') && !path.includes('forDate='),
    ),
  ).toHaveLength(1);
});
it('an invalid Refresh supersedes a pending load without leaving Apply or focus refresh stranded', async () => {
  let summaries = 0,
    resolvePending!: (response: Response) => void;
  const result = {
    payPeriod: {
      franchiseId: 77,
      timezone: 'UTC',
      startDate: '2026-09-01',
      endDate: '2026-09-15',
    },
    rows: [
      {
        tutorId: 88,
        firstName: 'Alex',
        lastName: 'Rivera',
        reportedCrmHours: 3,
        loggedHours: 3,
        diff: 0,
      },
    ],
  };
  globalThis.fetch = async () => {
    summaries++;
    if (summaries === 2)
      return new Promise((resolve) => {
        resolvePending = resolve;
      });
    return new Response(JSON.stringify(result));
  };
  render(<PayPeriodSummaryPage />);
  await screen.findByText('Rivera, Alex');
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(resolvePending).toBeTypeOf('function'));
  fireEvent.click(screen.getByLabelText('Custom date'));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await screen.findByText('Choose a date to resolve pay period.');
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Apply filters' })).toBeEnabled(),
  );
  await act(async () =>
    resolvePending(
      new Response(
        JSON.stringify({
          ...result,
          rows: [{ ...result.rows[0], loggedHours: 9 }],
        }),
      ),
    ),
  );
  fireEvent.focus(window);
  await waitFor(() => expect(summaries).toBe(3));
  expect(screen.queryByText('9.00')).not.toBeInTheDocument();
});
it('period selection resolution errors clear busy state and remain retryable', async () => {
  const summary = {
    payPeriod: {
      franchiseId: 77,
      timezone: 'UTC',
      startDate: '2026-09-01',
      endDate: '2026-09-15',
    },
    rows: [
      {
        tutorId: 88,
        firstName: 'Alex',
        lastName: 'Rivera',
        reportedCrmHours: 3,
        loggedHours: 3,
        diff: 0,
      },
    ],
  };
  let failCurrent = true;
  globalThis.fetch = async (input) =>
    String(input).startsWith('/api/pay-period/current')
      ? new Response(
          JSON.stringify(
            failCurrent
              ? { error: 'Current period unavailable' }
              : { payPeriod: summary.payPeriod },
          ),
          { status: failCurrent ? 503 : 200 },
        )
      : new Response(JSON.stringify(summary));
  render(<PayPeriodSummaryPage />);
  await screen.findByText('Rivera, Alex');
  fireEvent.click(screen.getByLabelText('Previous'));
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
  await screen.findByText('Current period unavailable');
  expect(screen.getByRole('button', { name: 'Apply filters' })).toBeEnabled();
  failCurrent = false;
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
  await waitFor(() =>
    expect(
      screen.queryByText('Current period unavailable'),
    ).not.toBeInTheDocument(),
  );
  await screen.findByText('Rivera, Alex');
});
