import type { EntityManager } from 'typeorm';
import { documentNumber } from './finance-rules';

export type DocumentKind = 'CREDIT_NOTE' | 'HOSPITAL_INVOICE';

const PREFIX: Record<DocumentKind, string> = { CREDIT_NOTE: 'CN', HOSPITAL_INVOICE: 'HI' };

/**
 * Allocates the next number for a credit note or hospital invoice, per fiscal year.
 * One atomic upsert, so two requests never get the same number; run it in the
 * transaction that stores the document so a rollback gives the number back.
 * Customer invoices keep their own `invoice_sequences` table (Milestone 4).
 */
export async function nextDocumentNumber(
  tx: EntityManager,
  kind: DocumentKind,
  fiscalYear: string,
): Promise<string> {
  const [{ last_number }] = await tx.query<{ last_number: number }[]>(
    `INSERT INTO document_sequences (kind, fiscal_year, last_number) VALUES ($1, $2, 1)
     ON CONFLICT (kind, fiscal_year) DO UPDATE SET last_number = document_sequences.last_number + 1
     RETURNING last_number`,
    [kind, fiscalYear],
  );
  return documentNumber(PREFIX[kind], fiscalYear, last_number);
}
