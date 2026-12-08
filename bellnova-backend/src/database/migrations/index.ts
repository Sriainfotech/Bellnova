import type { MixedList } from 'typeorm';
import { EnableDatabaseExtensions1795737600000 } from './1795737600000-EnableDatabaseExtensions';
import { CreateIdentityAccessAndAudit1795766400000 } from './1795766400000-CreateIdentityAccessAndAudit';
import { CreateFleetCompliance1795996800000 } from './1795996800000-CreateFleetCompliance';
import { CreateBookingDispatch1796040000000 } from './1796040000000-CreateBookingDispatch';
import { CreateBillingLedger1796083200000 } from './1796083200000-CreateBillingLedger';
import { CreateNotifications1796126400000 } from './1796126400000-CreateNotifications';
import { CreateIncidentsComplaints1796169600000 } from './1796169600000-CreateIncidentsComplaints';
import { CreateIdempotentActions1796212800000 } from './1796212800000-CreateIdempotentActions';
import { IndexDashboardQueries1796256000000 } from './1796256000000-IndexDashboardQueries';
import { CreateMfaAndAccessRequests1796300000000 } from './1796300000000-CreateMfaAndAccessRequests';
import { ExtendComplianceForConsole1796400000000 } from './1796400000000-ExtendComplianceForConsole';
import { CreatePlatformConfigAndHospitals1796500000000 } from './1796500000000-CreatePlatformConfigAndHospitals';
import { ExtendFinanceConsole1796600000000 } from './1796600000000-ExtendFinanceConsole';
import { CreateSettlementCyclesAndReconciliation1796700000000 } from './1796700000000-CreateSettlementCyclesAndReconciliation';
import { CreateAnalytics1796800000000 } from './1796800000000-CreateAnalytics';

/**
 * Explicit, ordered registry of every migration.
 *
 * Migrations are registered by class instead of by file glob because glob
 * loading is path-dependent and proved unreliable on Windows test runners.
 * When you add a migration file, add its class here. A unit test
 * (migrations.registry.spec.ts) fails if a migration file is not registered.
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
export const MIGRATIONS: MixedList<Function> = [
  EnableDatabaseExtensions1795737600000,
  CreateIdentityAccessAndAudit1795766400000,
  CreateFleetCompliance1795996800000,
  CreateBookingDispatch1796040000000,
  CreateBillingLedger1796083200000,
  CreateNotifications1796126400000,
  CreateIncidentsComplaints1796169600000,
  CreateIdempotentActions1796212800000,
  IndexDashboardQueries1796256000000,
  CreateMfaAndAccessRequests1796300000000,
  ExtendComplianceForConsole1796400000000,
  CreatePlatformConfigAndHospitals1796500000000,
  ExtendFinanceConsole1796600000000,
  CreateSettlementCyclesAndReconciliation1796700000000,
  CreateAnalytics1796800000000,
];
