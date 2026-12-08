'use client';

import { Button, DataTable, Notice } from '@bellnova/ui';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { unwrap } from '@/api/errors';
import { useSession } from '@/auth/session-provider';
import { formatDateTime } from '@/compliance/labels';
import { screenById } from '@/screens/registry';
import { ErrorNotice } from '@/ui/error-notice';
import { AccessDenied } from '@/ui/screen-frame';
import { useResource } from '@/ui/use-resource';
import './analytics.css';
import { downloadView, useAnalyticsAccess } from './frame';
import { isRange, RANGE_LABEL, RANGES, viewQuery, type Range } from './labels';

/**
 * N-08: saved views and CSV exports. A saved view reopens its screen with the period and zone it was saved
 * with. A CSV is produced by the backend and every download is recorded in the audit log.
 */
export function AnalyticsReportsScreen() {
  const screen = screenById('N-08');
  const { api } = useSession();
  const access = useAnalyticsAccess();
  const fetchViews = useCallback(
    async () => unwrap(await api.GET('/api/v1/analytics/saved-views')),
    [api],
  );
  const saved = useResource(fetchViews);
  const [range, setRange] = useState<Range>('30d');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const allowed = access.data?.views.find((v) => v.screenId === 'N-08')?.allowed;
  if (allowed === false && screen) return <AccessDenied screen={screen} />;

  // Every screen with figures can be exported; N-08 itself has none.
  const exportable = (access.data?.views ?? []).filter((v) => v.allowed && v.screenId !== 'N-08');

  async function download(view: string) {
    setBusy(view);
    setError(null);
    setNotice(null);
    try {
      setNotice(`Downloaded ${await downloadView(api, view, range, null)}.`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <p>
        Open a view you saved, or download the figures of a screen as a CSV file. Every download is
        recorded in the audit log.
      </p>
      <p>
        <small>Scheduled exports (sent by email on a timetable) are not available yet.</small>
      </p>
      <ErrorNotice error={access.error} />

      <h2 id="an-saved">Saved views</h2>
      <ErrorNotice error={saved.error} />
      {saved.data ? (
        <DataTable caption="Your saved views and views shared with you">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Screen</th>
              <th scope="col">Period</th>
              <th scope="col">Saved</th>
              <th scope="col">Shared</th>
              <th scope="col">Open</th>
            </tr>
          </thead>
          <tbody>
            {saved.data.length === 0 ? (
              <tr>
                <td colSpan={6}>
                  Nothing saved yet. Use “Save this view” on any analytics screen.
                </td>
              </tr>
            ) : (
              saved.data.map((v) => {
                const target = screenById(v.screenId);
                const savedRange = isRange(v.filters.range) ? v.filters.range : '30d';
                return (
                  <tr key={v.id}>
                    <th scope="row">
                      {v.name}
                      {v.mine ? '' : ' (shared with you)'}
                    </th>
                    <td>{target?.title ?? v.screenId}</td>
                    <td>{RANGE_LABEL[savedRange]}</td>
                    <td>{formatDateTime(v.createdAt)}</td>
                    <td>{v.shared ? 'Yes' : 'No'}</td>
                    <td>
                      {target ? (
                        <Link
                          href={`${target.route}${viewQuery(savedRange, v.filters.zone ?? null)}`}
                        >
                          Open {v.name}
                        </Link>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </DataTable>
      ) : saved.error ? null : (
        <p role="status">Loading your saved views…</p>
      )}

      <h2 id="an-exports">Download a CSV</h2>
      <div className="analytics-controls">
        <div className="field">
          <label htmlFor="an-export-range">Period</label>
          <select
            id="an-export-range"
            value={range}
            onChange={(e) => setRange(e.target.value as Range)}
          >
            {RANGES.map((r) => (
              <option key={r} value={r}>
                {RANGE_LABEL[r]}
              </option>
            ))}
          </select>
        </div>
      </div>
      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}
      <ErrorNotice error={error} />
      <ul>
        {exportable.map((v) => (
          <li key={v.view}>
            <Button
              variant="secondary"
              onClick={() => void download(v.view)}
              disabled={busy !== null}
            >
              {busy === v.view ? 'Preparing…' : `Download ${v.title}`}
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}
