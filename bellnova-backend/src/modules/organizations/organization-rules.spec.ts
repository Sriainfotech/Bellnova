import {
  checkStatusChange,
  normaliseDepartmentName,
  type StatusChangeFacts,
} from './organization-rules';

const facts = (over: Partial<StatusChangeFacts>): StatusChangeFacts => ({
  type: 'HOSPITAL',
  current: 'SETUP_PENDING',
  requested: 'ACTIVE',
  activeHospitalAdmins: 1,
  ...over,
});

describe('checkStatusChange', () => {
  it('activates a hospital that has an active admin', () => {
    expect(checkStatusChange(facts({}))).toBeNull();
  });

  it('refuses to activate a hospital without an active admin', () => {
    expect(checkStatusChange(facts({ activeHospitalAdmins: 0 }))).toBe('ACTIVE_ADMIN_REQUIRED');
    expect(checkStatusChange(facts({ current: 'SUSPENDED', activeHospitalAdmins: 0 }))).toBe(
      'ACTIVE_ADMIN_REQUIRED',
    );
  });

  it('does not ask a fleet partner for a hospital admin', () => {
    expect(checkStatusChange(facts({ type: 'FLEET_PARTNER', activeHospitalAdmins: 0 }))).toBeNull();
  });

  it('suspends an active or a pending organisation without any admin', () => {
    expect(
      checkStatusChange(
        facts({ current: 'ACTIVE', requested: 'SUSPENDED', activeHospitalAdmins: 0 }),
      ),
    ).toBeNull();
    expect(
      checkStatusChange(facts({ requested: 'SUSPENDED', activeHospitalAdmins: 0 })),
    ).toBeNull();
  });

  it('reactivates a suspended hospital that still has an admin', () => {
    expect(checkStatusChange(facts({ current: 'SUSPENDED' }))).toBeNull();
  });

  it('refuses a change to the status it already has', () => {
    expect(checkStatusChange(facts({ current: 'ACTIVE' }))).toBe('NO_CHANGE');
    expect(checkStatusChange(facts({ current: 'SUSPENDED', requested: 'SUSPENDED' }))).toBe(
      'NO_CHANGE',
    );
  });

  it('never changes the platform organisation', () => {
    expect(
      checkStatusChange(facts({ type: 'PLATFORM', current: 'ACTIVE', requested: 'SUSPENDED' })),
    ).toBe('PLATFORM_ORGANIZATION');
  });
});

describe('normaliseDepartmentName', () => {
  it('trims and collapses inner whitespace', () => {
    expect(normaliseDepartmentName('  Emergency   Medicine ')).toBe('Emergency Medicine');
  });
});
