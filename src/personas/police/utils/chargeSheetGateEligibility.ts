import type { LedgerCase } from '../../../shared/utils/ledgerRecords';

export const INCIDENT_DATE_MISSING_REASON =
    'Incident date missing. This build cannot open the statutory gate for this row.';

export type ChargeSheetGateEligibility =
    | { kind: 'gatable' }
    | { kind: 'excluded'; reason: typeof INCIDENT_DATE_MISSING_REASON };

/** Filing time is never evidence of when the incident occurred. */
export const gateCaseForChargeSheet = (entry: Pick<LedgerCase, 'incidentDate'>): ChargeSheetGateEligibility =>
    typeof entry.incidentDate === 'string' && entry.incidentDate.trim()
        ? { kind: 'gatable' }
        : { kind: 'excluded', reason: INCIDENT_DATE_MISSING_REASON };
