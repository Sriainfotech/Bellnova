import { describe, expect, it } from 'vitest';
import {
  blockerLabel,
  documentLabel,
  eligibilityTone,
  reasonLabel,
  STAGE_LABEL,
  stageTone,
} from './labels';

const REASON_CODES = [
  'PARTNER_PROFILE_MISSING',
  'PARTNER_ORGANISATION_SUSPENDED',
  'PARTNER_NOT_APPROVED',
  'VEHICLE_NOT_APPROVED',
  'VEHICLE_BLOCKED',
  'CREW_NOT_APPROVED',
  'DOCUMENT_MISSING',
  'DOCUMENT_PENDING_REVIEW',
  'DOCUMENT_REJECTED',
  'DOCUMENT_EXPIRED',
  'EQUIPMENT_MISSING',
];

describe('reasonLabel', () => {
  it('explains every eligibility reason code in plain words, never as a raw code', () => {
    for (const code of REASON_CODES) {
      const text = reasonLabel({ code, subject: 'VEHICLE', documentTypeCode: 'VEHICLE_RC' });
      expect(text).not.toBe(code);
      expect(text).not.toMatch(/[A-Z]{3,}_[A-Z]{3,}/);
    }
  });

  it('never talks about availability (eligibility is not availability)', () => {
    for (const code of REASON_CODES) {
      expect(reasonLabel({ code, subject: 'VEHICLE' }).toLowerCase()).not.toMatch(
        /availab|online|offline|on duty/,
      );
    }
  });

  it('names the document or equipment involved', () => {
    expect(
      reasonLabel({
        code: 'DOCUMENT_EXPIRED',
        subject: 'VEHICLE',
        documentTypeCode: 'VEHICLE_FITNESS',
      }),
    ).toBe('Fitness certificate: expired, a renewal is needed');
    expect(
      reasonLabel({
        code: 'EQUIPMENT_MISSING',
        subject: 'VEHICLE',
        equipmentName: 'Oxygen cylinder',
      }),
    ).toContain('Oxygen cylinder');
  });

  it('falls back to the code for a reason it does not know yet', () => {
    expect(reasonLabel({ code: 'SOMETHING_NEW', subject: 'VEHICLE' })).toBe('SOMETHING_NEW');
  });
});

describe('blockerLabel', () => {
  it('turns a document code in a backend message into the document name', () => {
    expect(blockerLabel('PARTNER_GST: submitted document is not verified')).toBe(
      'GST registration: submitted document is not verified',
    );
    expect(blockerLabel('Required equipment not recorded as present: Stretcher')).toBe(
      'Required equipment not recorded as present: Stretcher',
    );
  });
});

describe('labels and tones', () => {
  it('has a label for every stage the backend can send', () => {
    for (const stage of [
      'DRAFT',
      'CORRECTIONS',
      'SUBMITTED',
      'UNDER_REVIEW',
      'APPROVED',
      'REJECTED',
      'SUSPENDED',
      'EXPIRED',
    ]) {
      expect(STAGE_LABEL[stage]).toBeTruthy();
    }
  });

  it('uses colour only together with text, and distinguishes good, waiting and bad', () => {
    expect(stageTone('APPROVED')).toBe('success');
    expect(stageTone('UNDER_REVIEW')).toBe('info');
    expect(stageTone('REJECTED')).toBe('danger');
    expect(stageTone('CORRECTIONS')).toBe('warning');
    expect(eligibilityTone('ELIGIBLE')).toBe('success');
    expect(eligibilityTone('BLOCKED')).toBe('danger');
    expect(eligibilityTone('INELIGIBLE')).toBe('warning');
  });

  it('names unknown documents sensibly', () => {
    expect(documentLabel('VEHICLE_RC')).toBe('Registration certificate (RC)');
    expect(documentLabel('NEW_KIND_OF_PAPER')).toBe('New kind of paper');
  });
});
