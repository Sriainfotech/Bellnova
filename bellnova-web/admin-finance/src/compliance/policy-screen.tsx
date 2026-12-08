'use client';

import { Button, DataTable, Notice, StatusBadge, TextField } from '@bellnova/ui';
import { useCallback, useState } from 'react';
import type { FormEvent } from 'react';
import { unwrap } from '@/api/errors';
import type { components } from '@/api/schema';
import { useSession } from '@/auth/session-provider';
import { ErrorNotice } from '@/ui/error-notice';
import { EmptyRow } from '@/ui/empty-row';
import { ReasonDialog } from '@/ui/reason-dialog';
import { useResource } from '@/ui/use-resource';
import { categoryLabel, formatDateTime, SUBJECT_LABEL } from './labels';

type DocumentType = components['schemas']['CatalogueDocumentType'];
type Category = components['schemas']['CatalogueServiceCategory'];
type Item = components['schemas']['CatalogueEquipmentItem'];

const SUBJECT_ORDER = ['PARTNER', 'VEHICLE', 'CREW'] as const;

/**
 * A-07: what a partner, vehicle or crew member must show before approval. Changes to the requirements
 * apply to new reviews straight away; publishing records them as a numbered version with a reason, so
 * it is always clear which rules a decision was made under.
 */
export function PolicyScreen() {
  const { api } = useSession();
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [publishing, setPublishing] = useState(false);

  const fetchAll = useCallback(async () => {
    const [catalogue, versions] = await Promise.all([
      api.GET('/api/v1/compliance/catalogue'),
      api.GET('/api/v1/compliance/policy/versions'),
    ]);
    return { catalogue: unwrap(catalogue), versions: unwrap(versions) };
  }, [api]);
  const { data, error, reload } = useResource(fetchAll);

  async function run(work: () => Promise<void>, done: string) {
    setActionError(null);
    try {
      await work();
      setNotice(done);
      reload();
    } catch (e) {
      setActionError(e);
    }
  }

  if (!data) {
    return (
      <>
        <ErrorNotice error={error} />
        {error ? null : <p role="status">Loading the policy…</p>}
      </>
    );
  }
  const { catalogue, versions } = data;

  return (
    <>
      <section aria-labelledby="policy-version">
        <h2 id="policy-version">Published version</h2>
        <p>
          {versions.current ? (
            <>
              <strong>Version {versions.current.version}</strong>, published{' '}
              {formatDateTime(versions.current.publishedAt)}. Reason: {versions.current.reason}
            </>
          ) : (
            'No version has been published yet.'
          )}
        </p>
        {versions.dirty ? (
          <Notice kind="warning" role="status">
            <strong>Unpublished changes.</strong> The requirements below differ from{' '}
            {versions.current ? `version ${versions.current.version}` : 'the last record'}. They
            already apply to new reviews. Publish to record them as the next version.
          </Notice>
        ) : (
          <Notice kind="success" role="status">
            The requirements match the published version.
          </Notice>
        )}
        <Button onClick={() => setPublishing(true)} disabled={!versions.dirty}>
          Publish as version {(versions.current?.version ?? 0) + 1}
        </Button>
      </section>

      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}
      <ErrorNotice error={actionError} />

      <section aria-labelledby="policy-documents">
        <h2 id="policy-documents">Documents required for approval</h2>
        <p>
          These are the papers a partner, a vehicle or a crew member must show before they can be
          approved. Tick or untick a box and the rule changes for new reviews straight away.
        </p>
        <ul>
          <li>
            <strong>Required</strong>: they cannot be approved until this document is uploaded and
            checked by a reviewer.
          </li>
          <li>
            <strong>Needs an expiry date</strong>: the document must carry one, and it stops
            counting once that date has passed.
          </li>
          <li>
            <strong>Sensitive</strong> (Masked): the number is hidden as ••••, and shown for a short
            time only when someone reveals it and gives a reason.
          </li>
        </ul>
        {SUBJECT_ORDER.map((subject) => (
          <RequirementTable
            key={subject}
            subject={subject}
            types={catalogue.documentTypes.filter((t) => t.subjectType === subject)}
            onChange={(type, change) =>
              run(async () => {
                unwrap(
                  await api.PATCH('/api/v1/compliance/document-types/{code}', {
                    params: { path: { code: type.code } },
                    body: change,
                  }),
                );
              }, `${type.name} updated.`)
            }
          />
        ))}
      </section>

      <section aria-labelledby="policy-equipment">
        <h2 id="policy-equipment">Equipment required per vehicle type</h2>
        <p>
          Two steps. <strong>1.</strong> Add the items an ambulance may need to carry, such as an
          oxygen cylinder or a stretcher. The list starts empty. <strong>2.</strong> For each
          vehicle type below, tick the items it must have and save. A vehicle of that type is not
          eligible for trips until each ticked item is marked as present.
        </p>
        <AddEquipment
          onAdd={(name) =>
            run(async () => {
              unwrap(await api.POST('/api/v1/compliance/equipment-items', { body: { name } }));
            }, `${name} added to the checklist.`)
          }
        />
        {catalogue.serviceCategories.map((category) => (
          <CategoryEquipment
            key={`${category.code}:${category.requiredEquipmentItemIds.join(',')}`}
            category={category}
            items={catalogue.equipmentItems}
            onSave={(ids) =>
              run(
                async () => {
                  unwrap(
                    await api.PUT(
                      '/api/v1/compliance/service-categories/{code}/required-equipment',
                      {
                        params: { path: { code: category.code } },
                        body: { equipmentItemIds: ids },
                      },
                    ),
                  );
                },
                `Equipment for ${categoryLabel(category.code)} saved.`,
              )
            }
          />
        ))}
        <EquipmentCatalogue
          items={catalogue.equipmentItems}
          onToggle={(item) =>
            run(
              async () => {
                unwrap(
                  await api.PATCH('/api/v1/compliance/equipment-items/{id}', {
                    params: { path: { id: item.id } },
                    body: { isActive: !item.isActive },
                  }),
                );
              },
              item.isActive ? `${item.name} switched off.` : `${item.name} switched on.`,
            )
          }
        />
      </section>

      <section aria-labelledby="policy-history">
        <h2 id="policy-history">Version history</h2>
        <p>
          Each time you publish, the rules as they are now are saved as the next numbered version,
          with your reason. Every approval records which version was in force, so you can always say
          which rules a decision was made under.
        </p>
        <DataTable caption="Published versions">
          <thead>
            <tr>
              <th scope="col">Version</th>
              <th scope="col">Published</th>
              <th scope="col">Reason</th>
            </tr>
          </thead>
          <tbody>
            {versions.versions.length === 0 ? (
              <EmptyRow colSpan={3} title="Nothing published yet.">
                Use “Publish” at the top once you are happy with the rules above.
              </EmptyRow>
            ) : (
              versions.versions.map((v) => (
                <tr key={v.version}>
                  <th scope="row">Version {v.version}</th>
                  <td>{formatDateTime(v.publishedAt)}</td>
                  <td>{v.reason}</td>
                </tr>
              ))
            )}
          </tbody>
        </DataTable>
      </section>

      {publishing ? (
        <ReasonDialog
          open
          title={`Publish version ${(versions.current?.version ?? 0) + 1}`}
          confirmLabel="Publish version"
          onClose={() => setPublishing(false)}
          onConfirm={async (reason) => {
            const published = unwrap(
              await api.POST('/api/v1/compliance/policy/versions', { body: { reason } }),
            );
            setNotice(`Version ${published.version} published.`);
            reload();
          }}
        >
          <p>
            This records the requirements as they are now. Reviews that start afterwards use them,
            and each decision notes which version was in force.
          </p>
        </ReasonDialog>
      ) : null}
    </>
  );
}

function RequirementTable({
  subject,
  types,
  onChange,
}: {
  subject: string;
  types: DocumentType[];
  onChange: (
    type: DocumentType,
    change: { isRequired?: boolean; requiresExpiry?: boolean },
  ) => void;
}) {
  const label = SUBJECT_LABEL[subject] ?? subject;
  return (
    <DataTable caption={`Documents for ${label.toLowerCase()}`}>
      <thead>
        <tr>
          <th scope="col">{label}</th>
          <th scope="col">Required</th>
          <th scope="col">Needs an expiry date</th>
          <th scope="col">Sensitive</th>
        </tr>
      </thead>
      <tbody>
        {types.map((t) => (
          <tr key={t.code}>
            <th scope="row">{t.name}</th>
            <td>
              <input
                type="checkbox"
                checked={t.isRequired}
                aria-label={`${t.name}: required`}
                onChange={(e) => onChange(t, { isRequired: e.target.checked })}
              />
            </td>
            <td>
              <input
                type="checkbox"
                checked={t.requiresExpiry}
                aria-label={`${t.name}: needs an expiry date`}
                onChange={(e) => onChange(t, { requiresExpiry: e.target.checked })}
              />
            </td>
            <td>{t.isSensitive ? <StatusBadge tone="info">Masked</StatusBadge> : 'No'}</td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}

function AddEquipment({ onAdd }: { onAdd: (name: string) => Promise<void> }) {
  const [name, setName] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    await onAdd(trimmed);
    setName('');
  }
  return (
    <form onSubmit={(e) => void submit(e)} className="toolbar-row" noValidate>
      <TextField
        label="New equipment item"
        hint="Added to the checklist; then tick it for the vehicle types that need it"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Button type="submit" variant="secondary" disabled={!name.trim()}>
        Add item
      </Button>
    </form>
  );
}

function CategoryEquipment({
  category,
  items,
  onSave,
}: {
  category: Category;
  items: Item[];
  onSave: (ids: string[]) => Promise<void>;
}) {
  const [selected, setSelected] = useState<string[]>(category.requiredEquipmentItemIds);
  const active = items.filter((i) => i.isActive || selected.includes(i.id));
  const label = categoryLabel(category.code);
  return (
    <fieldset>
      <legend>{label}: required equipment</legend>
      {active.length === 0 ? (
        <p>No equipment items exist yet. Add one above, then tick it here.</p>
      ) : null}
      {active.map((item) => (
        <label key={item.id} style={{ display: 'block' }}>
          <input
            type="checkbox"
            checked={selected.includes(item.id)}
            onChange={(e) =>
              setSelected((current) =>
                e.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id),
              )
            }
          />{' '}
          {item.name}
          {item.isActive ? '' : ' (switched off)'}
        </label>
      ))}
      <Button variant="secondary" className="btn-sm" onClick={() => void onSave(selected)}>
        Save equipment for {label}
      </Button>
    </fieldset>
  );
}

function EquipmentCatalogue({
  items,
  onToggle,
}: {
  items: Item[];
  onToggle: (item: Item) => Promise<void>;
}) {
  return (
    <DataTable caption="Equipment checklist items">
      <thead>
        <tr>
          <th scope="col">Item</th>
          <th scope="col">In use</th>
          <th scope="col">Action</th>
        </tr>
      </thead>
      <tbody>
        {items.length === 0 ? (
          <EmptyRow colSpan={3} title="No equipment items yet.">
            Add the first one with “New equipment item” above.
          </EmptyRow>
        ) : null}
        {items.map((item) => (
          <tr key={item.id}>
            <th scope="row">{item.name}</th>
            <td>{item.isActive ? 'Yes' : 'Switched off'}</td>
            <td>
              <Button
                variant="secondary"
                className="btn-sm"
                aria-label={`${item.isActive ? 'Switch off' : 'Switch on'} ${item.name}`}
                onClick={() => void onToggle(item)}
              >
                {item.isActive ? 'Switch off' : 'Switch on'}
              </Button>
            </td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}
