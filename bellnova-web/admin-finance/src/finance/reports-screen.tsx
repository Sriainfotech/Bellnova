'use client';

import { Button, DataTable, Notice, TextField } from '@bellnova/ui';
import { useCallback, useState } from 'react';
import { unwrap } from '@/api/errors';
import type { components } from '@/api/schema';
import { useSession } from '@/auth/session-provider';
import { formatDateTime } from '@/compliance/labels';
import { ErrorNotice } from '@/ui/error-notice';
import { useResource } from '@/ui/use-resource';
import { formatMoney } from './labels';
import { PlaceholderBanner } from './parts';
import { formatDay } from './settlement-labels';

type Report = components['schemas']['ReportResponse'];
type Column = components['schemas']['ReportColumnResponse'];

/** Today and the first of this month, as YYYY-MM-DD in the browser's own calendar. Only a starting point. */
function thisMonth(): { from: string; to: string } {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const to = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return { from: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`, to };
}

function cell(column: Column, value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  if (column.kind === 'paise') return formatMoney(Number(value));
  if (column.kind === 'date') return formatDay(String(value));
  return String(value);
}

/**
 * F-09: finance reports. Four standard reports for a period, shown here or downloaded as a CSV file.
 * The figures and the CSV are produced by the backend; each time one is generated it is recorded in the
 * audit log with who asked and for which period.
 */
export function ReportsScreen() {
  const { api } = useSession();
  const [key, setKey] = useState('');
  const [period, setPeriod] = useState(thisMonth);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState<'preview' | 'csv' | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fetchList = useCallback(
    async () => unwrap(await api.GET('/api/v1/finance/reports')),
    [api],
  );
  const list = useResource(fetchList);
  const chosen = list.data?.find((r) => r.key === key) ?? null;
  const ready = key !== '' && period.from !== '' && period.to !== '';

  async function preview() {
    setBusy('preview');
    setError(null);
    setNotice(null);
    try {
      setReport(
        unwrap(
          await api.GET('/api/v1/finance/reports/{key}', {
            params: { path: { key }, query: { from: period.from, to: period.to } },
          }),
        ),
      );
    } catch (e) {
      setReport(null);
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  async function download() {
    setBusy('csv');
    setError(null);
    setNotice(null);
    try {
      const text = unwrap(
        await api.GET('/api/v1/finance/reports/{key}', {
          params: { path: { key }, query: { from: period.from, to: period.to, format: 'csv' } },
          parseAs: 'text',
        }),
      ) as unknown as string;
      const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `finance-${key}-${period.from}-${period.to}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setNotice(`Downloaded finance-${key}-${period.from}-${period.to}.csv.`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <p>
        Choose a report and a period. Money is shown in rupees here and written as whole paise in
        the CSV file. Every report you generate is recorded in the audit log.
      </p>
      <ErrorNotice error={list.error} />
      {list.data ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void preview();
          }}
          noValidate
        >
          <div className="field">
            <label htmlFor="report-key">Report</label>
            <select
              id="report-key"
              value={key}
              onChange={(e) => {
                setKey(e.target.value);
                setReport(null);
              }}
            >
              <option value="">Choose a report</option>
              {list.data.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.title}
                </option>
              ))}
            </select>
            {chosen ? <span className="hint">{chosen.description}</span> : null}
          </div>
          <TextField
            label="From"
            type="date"
            value={period.from}
            onChange={(e) => setPeriod((p) => ({ ...p, from: e.target.value }))}
          />
          <TextField
            label="To"
            type="date"
            value={period.to}
            onChange={(e) => setPeriod((p) => ({ ...p, to: e.target.value }))}
            hint="A report covers at most 366 days."
          />
          <p>
            <Button type="submit" disabled={!ready || busy !== null}>
              {busy === 'preview' ? 'Preparing…' : 'Show the report'}
            </Button>{' '}
            <Button
              variant="secondary"
              onClick={() => void download()}
              disabled={!ready || busy !== null}
            >
              {busy === 'csv' ? 'Preparing…' : 'Download CSV'}
            </Button>
          </p>
        </form>
      ) : list.error ? null : (
        <p role="status">Loading the reports…</p>
      )}

      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}
      <ErrorNotice error={error} />

      {report ? (
        <section aria-labelledby="report-result">
          <h2 id="report-result">
            {report.title}, {formatDay(report.from)} to {formatDay(report.to)}
          </h2>
          {report.placeholder ? (
            <PlaceholderBanner>
              These figures rest on a tariff nobody has signed off yet. They are not for filing.
            </PlaceholderBanner>
          ) : null}
          {!report.complete ? (
            <Notice kind="warning" role="status">
              This report was cut short at the row limit. Choose a shorter period to see everything.
            </Notice>
          ) : null}
          <p>
            <small>Generated {formatDateTime(report.generatedAt)}.</small>
          </p>
          <DataTable caption={`${report.title} figures`}>
            <thead>
              <tr>
                {report.columns.map((c) => (
                  <th key={c.key} scope="col">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.rows.length === 0 ? (
                <tr>
                  <td colSpan={report.columns.length}>Nothing to report for this period.</td>
                </tr>
              ) : (
                report.rows.map((row, index) => (
                  <tr key={index}>
                    {report.columns.map((c, i) =>
                      i === 0 ? (
                        <th key={c.key} scope="row">
                          {cell(c, row[c.key] as string | number | null | undefined)}
                        </th>
                      ) : (
                        <td key={c.key}>
                          {cell(c, row[c.key] as string | number | null | undefined)}
                        </td>
                      ),
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </DataTable>
        </section>
      ) : null}
    </>
  );
}
