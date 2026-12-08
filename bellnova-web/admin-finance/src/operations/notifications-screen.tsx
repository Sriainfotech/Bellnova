'use client';

import {
  Button,
  DataTable,
  FilterChips,
  Notice,
  StandInBadge,
  StatusBadge,
  TextArea,
  TextField,
} from '@bellnova/ui';
import { useCallback, useState } from 'react';
import { unwrap } from '@/api/errors';
import type { components } from '@/api/schema';
import { useSession } from '@/auth/session-provider';
import { formatDateTime } from '@/compliance/labels';
import { EmptyRow } from '@/ui/empty-row';
import { ErrorNotice } from '@/ui/error-notice';
import { ReasonDialog } from '@/ui/reason-dialog';
import { useResource } from '@/ui/use-resource';
import {
  ADAPTER_MODE_LABEL,
  CHANNEL_LABEL,
  DELIVERY_STATUS_LABEL,
  deliveryTone,
  humanize,
  LANGUAGE_LABEL,
  TEMPLATE_STATUS_LABEL,
  templateStatusTone,
  templateVariables,
} from './labels';

type Template = components['schemas']['TemplateResponse'];
type TemplateDraft = components['schemas']['TemplateDto'];
type TestResult = components['schemas']['TestSendResponse'];

const CHANNEL_FILTERS = [
  { value: '', label: 'All channels' },
  ...Object.entries(CHANNEL_LABEL).map(([value, label]) => ({ value, label })),
] as const;

/**
 * A-11: what partners, hospitals and staff receive. A template change is a new numbered version: save it
 * as a draft, send a test to yourself, then make it the active one. SMS, push and email only go out once a
 * provider is configured; a development stand-in says so on screen.
 */
export function NotificationsScreen() {
  const { api, can } = useSession();
  const canManage = can('platform.notifications.manage');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [channel, setChannel] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  const fetchAll = useCallback(async () => {
    const [templates, log] = await Promise.all([
      api.GET('/api/v1/admin/notification-templates'),
      api.GET('/api/v1/admin/notifications', {
        params: {
          query: { limit: 50, ...(channel ? { channel: channel as Template['channel'] } : {}) },
        },
      }),
    ]);
    return { templates: unwrap(templates), log: unwrap(log) };
  }, [api, channel]);
  const { data, error, reload } = useResource(fetchAll);

  if (!data) {
    return (
      <>
        <ErrorNotice error={error} />
        {error ? null : <p role="status">Loading templates…</p>}
      </>
    );
  }

  const templates = [...data.templates].sort(
    (a, b) =>
      a.eventCode.localeCompare(b.eventCode) ||
      a.channel.localeCompare(b.channel) ||
      a.language.localeCompare(b.language) ||
      b.version - a.version,
  );
  const selected = templates.find((t) => t.id === selectedId) ?? null;
  const events = [...new Set(templates.map((t) => t.eventCode))];

  async function run(work: () => Promise<void>, done: string) {
    setActionError(null);
    setNotice(null);
    try {
      await work();
      setNotice(done);
      reload();
    } catch (e) {
      setActionError(e);
    }
  }

  return (
    <>
      <p>
        What partners, hospitals and staff receive. Changing a template creates a new version; only
        the active version is sent.
      </p>
      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}
      <ErrorNotice error={actionError} />

      <section aria-labelledby="notif-templates">
        <h2 id="notif-templates">Templates</h2>
        <DataTable caption="Notification templates">
          <thead>
            <tr>
              <th scope="col">Message</th>
              <th scope="col">Channel</th>
              <th scope="col">Language</th>
              <th scope="col">Version</th>
              <th scope="col">Status</th>
              <th scope="col">Action</th>
            </tr>
          </thead>
          <tbody>
            {templates.length === 0 ? (
              <EmptyRow colSpan={6} title="No templates yet.">
                Create a template and write its wording. Nothing reaches real people until a message
                provider is connected.
              </EmptyRow>
            ) : (
              templates.map((t) => (
                <tr key={t.id} aria-current={t.id === selectedId ? 'true' : undefined}>
                  <th scope="row">{humanize(t.eventCode)}</th>
                  <td>{CHANNEL_LABEL[t.channel] ?? t.channel}</td>
                  <td>{LANGUAGE_LABEL[t.language] ?? t.language}</td>
                  <td>{t.version}</td>
                  <td>
                    <StatusBadge tone={templateStatusTone(t.status)}>
                      {TEMPLATE_STATUS_LABEL[t.status] ?? t.status}
                    </StatusBadge>
                  </td>
                  <td>
                    <Button
                      variant="secondary"
                      className="btn-sm"
                      aria-label={`Open ${humanize(t.eventCode)}, ${CHANNEL_LABEL[t.channel] ?? t.channel}, ${LANGUAGE_LABEL[t.language] ?? t.language}, version ${t.version}`}
                      onClick={() => {
                        setSelectedId(t.id);
                        setTestResult(null);
                        setNotice(null);
                        setActionError(null);
                      }}
                    >
                      Open
                    </Button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </DataTable>
      </section>

      {selected ? (
        <TemplateEditor
          key={selected.id}
          template={selected}
          events={events}
          canManage={canManage}
          testResult={testResult}
          onSaveDraft={(draft) =>
            run(async () => {
              const created = unwrap(
                await api.POST('/api/v1/admin/notification-templates', { body: draft }),
              );
              setSelectedId(created.id);
              setTestResult(null);
            }, 'Saved as a new draft version. Send yourself a test, then make it active.')
          }
          onActivate={async (reason) => {
            setActionError(null);
            setNotice(null);
            unwrap(
              await api.POST('/api/v1/admin/notification-templates/{id}/activate', {
                params: { path: { id: selected.id } },
                body: { reason },
              }),
            );
            setNotice(`Version ${selected.version} is now the active one.`);
            reload();
          }}
          onTest={async () => {
            setActionError(null);
            setNotice(null);
            try {
              setTestResult(
                unwrap(
                  await api.POST('/api/v1/admin/notification-templates/{id}/test', {
                    params: { path: { id: selected.id } },
                  }),
                ),
              );
              reload();
            } catch (e) {
              setActionError(e);
            }
          }}
        />
      ) : null}

      <section aria-labelledby="notif-log">
        <h2 id="notif-log">Message log</h2>
        <FilterChips
          label="Show messages sent by"
          options={CHANNEL_FILTERS}
          value={channel}
          onChange={setChannel}
        />
        <DataTable caption="Recent messages, newest first">
          <thead>
            <tr>
              <th scope="col">When</th>
              <th scope="col">Message</th>
              <th scope="col">Channel</th>
              <th scope="col">Result</th>
              <th scope="col">Sent through</th>
            </tr>
          </thead>
          <tbody>
            {data.log.length === 0 ? (
              <tr>
                <td colSpan={5}>No messages yet.</td>
              </tr>
            ) : (
              data.log.map((m) => (
                <tr key={m.id}>
                  <th scope="row">{formatDateTime(m.createdAt)}</th>
                  <td>
                    {humanize(m.event)}
                    {m.isTest ? (
                      <>
                        {' '}
                        <StatusBadge tone="info">Test</StatusBadge>
                      </>
                    ) : null}
                  </td>
                  <td>{CHANNEL_LABEL[m.channel] ?? m.channel}</td>
                  <td>
                    <StatusBadge tone={deliveryTone(m.status)}>
                      {DELIVERY_STATUS_LABEL[m.status] ?? m.status}
                    </StatusBadge>
                    {m.lastError ? (
                      <>
                        <br />
                        <small>{m.lastError}</small>
                      </>
                    ) : null}
                  </td>
                  <td>
                    {m.provider === 'dev-outbox' ? (
                      <StandInBadge>Mock</StandInBadge>
                    ) : (
                      (m.provider ?? '—')
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </DataTable>
      </section>
    </>
  );
}

function TemplateEditor({
  template,
  events,
  canManage,
  testResult,
  onSaveDraft,
  onActivate,
  onTest,
}: {
  template: Template;
  events: string[];
  canManage: boolean;
  testResult: TestResult | null;
  onSaveDraft: (draft: TemplateDraft) => Promise<void>;
  onActivate: (reason: string) => Promise<void>;
  onTest: () => Promise<void>;
}) {
  const [event, setEvent] = useState(template.eventCode);
  const [channel, setChannel] = useState(template.channel);
  const [language, setLanguage] = useState(template.language);
  const [title, setTitle] = useState(template.title ?? '');
  const [body, setBody] = useState(template.body);
  const [testing, setTesting] = useState(false);
  const [reason, setReason] = useState('');
  const [activating, setActivating] = useState(false);

  const needsTitle = channel !== 'SMS';
  const variables = templateVariables(body);
  const label = `${humanize(template.eventCode)}, ${CHANNEL_LABEL[template.channel] ?? template.channel}, ${LANGUAGE_LABEL[template.language] ?? template.language}, version ${template.version}`;

  return (
    <section aria-labelledby="notif-editor">
      <h2 id="notif-editor">{label}</h2>
      <p>
        <StatusBadge tone={templateStatusTone(template.status)}>
          {TEMPLATE_STATUS_LABEL[template.status] ?? template.status}
        </StatusBadge>
      </p>
      <div className="actions-row">
        <Button
          variant="secondary"
          disabled={testing}
          onClick={() => {
            setTesting(true);
            void onTest().finally(() => setTesting(false));
          }}
        >
          {testing ? 'Sending…' : 'Send a test to me'}
        </Button>
        {canManage && template.status === 'DRAFT' ? (
          <Button onClick={() => setActivating(true)}>Make this version active</Button>
        ) : null}
      </div>

      {testResult ? (
        <Notice kind={testResult.adapterMode === 'live' ? 'success' : 'warning'} role="status">
          {testResult.adapterMode === 'mock' ? (
            <>
              <StandInBadge>Mock</StandInBadge>{' '}
            </>
          ) : null}
          <strong>{ADAPTER_MODE_LABEL[testResult.adapterMode] ?? testResult.adapterMode}.</strong>{' '}
          {DELIVERY_STATUS_LABEL[testResult.status] ?? testResult.status}
          {testResult.note ? `: ${testResult.note}` : ''}
          <br />
          This is how it reads with sample data:
          <br />
          {testResult.rendered.title ? <strong>{testResult.rendered.title}</strong> : null}
          {testResult.rendered.title ? <br /> : null}
          {testResult.rendered.body}
        </Notice>
      ) : null}

      {canManage ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void onSaveDraft({
              event: event as TemplateDraft['event'],
              channel: channel as TemplateDraft['channel'],
              language: language as TemplateDraft['language'],
              ...(needsTitle ? { title: title.trim() } : {}),
              body: body.trim(),
              reason: reason.trim(),
            });
          }}
          noValidate
        >
          <h3>Write a new version</h3>
          <div className="field">
            <label htmlFor="tpl-event">Message</label>
            <select
              id="tpl-event"
              value={event}
              onChange={(e) => setEvent(e.target.value as typeof event)}
            >
              {events.map((code) => (
                <option key={code} value={code}>
                  {humanize(code)}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="tpl-channel">Channel</label>
            <select
              id="tpl-channel"
              value={channel}
              onChange={(e) => setChannel(e.target.value as typeof channel)}
            >
              {Object.entries(CHANNEL_LABEL).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="tpl-language">Language</label>
            <select
              id="tpl-language"
              value={language}
              onChange={(e) => setLanguage(e.target.value as typeof language)}
            >
              {Object.entries(LANGUAGE_LABEL).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </select>
          </div>
          {needsTitle ? (
            <TextField
              label={channel === 'EMAIL' ? 'Subject' : 'Title'}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
          ) : null}
          <TextArea
            label="Message text"
            hint={
              variables.length > 0
                ? `Placeholders in this text: ${variables.map((v) => `{{${v}}}`).join(' ')}. Personal details can never be used as placeholders.`
                : 'Use placeholders like {{reference}}. Personal details can never be used as placeholders.'
            }
            value={body}
            onChange={(e) => setBody(e.target.value)}
            required
          />
          <TextField
            label="Why this version is saved"
            hint="Kept in the audit log"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
          />
          <Button
            type="submit"
            disabled={!body.trim() || (needsTitle && !title.trim()) || reason.trim().length < 3}
          >
            Save as new draft version
          </Button>
        </form>
      ) : (
        <Notice kind="info">Only a Super Admin can write new versions.</Notice>
      )}

      {activating ? (
        <ReasonDialog
          open
          title="Make this version active?"
          confirmLabel="Make active"
          onClose={() => setActivating(false)}
          onConfirm={onActivate}
        >
          <p>
            From now on this version is the one that is sent. The version that is active today is
            retired.
          </p>
        </ReasonDialog>
      ) : null}
    </section>
  );
}
