import type { LedgerCase } from '../../../shared/utils/ledgerRecords';

export const INCIDENT_DATE_MISSING_REASON =
    'Incident date missing. This build cannot open the statutory gate for this row.';

export type ChargeSheetGateEligibility =
    | { kind: 'gatable' }
    | { kind: 'excluded'; reason: typeof INCIDENT_DATE_MISSING_REASON };

export type ChargeSheetGateExclusion = { id: string; label: string; reason: string };

export type ChargeSheetGateRow =
    | { kind: 'gatable'; caseData: LedgerCase }
    | { kind: 'excluded'; caseData: LedgerCase; exclusion: ChargeSheetGateExclusion };

export type ChargeSheetGateSelection =
    | { kind: 'gatable'; caseData: LedgerCase }
    | { kind: 'refused'; caseData: LedgerCase; reason: string }
    | { kind: 'none' };

/** Filing time is never evidence of when the incident occurred. */
export const gateCaseForChargeSheet = (entry: Pick<LedgerCase, 'incidentDate'>): ChargeSheetGateEligibility =>
    typeof entry.incidentDate === 'string' && entry.incidentDate.trim()
        ? { kind: 'gatable' }
        : { kind: 'excluded', reason: INCIDENT_DATE_MISSING_REASON };

/**
 * Resolve either route through the already eligibility-filtered row set. If malformed or future
 * data accidentally produces duplicate ids, an excluded row wins: ambiguous identity must fail closed.
 */
export const selectChargeSheetGateCase = (
    caseRows: readonly ChargeSheetGateRow[],
    caseId: string | undefined,
    selectedCase: Pick<LedgerCase, 'id'> | null | undefined,
): ChargeSheetGateSelection => {
    const matchingRows = caseId
        ? caseRows.filter((row) => row.caseData.id === caseId || row.caseData.cnrNumber === caseId)
        : selectedCase
            ? caseRows.filter((row) => row.caseData.id === selectedCase.id)
            : [];
    if (matchingRows.length === 0) return { kind: 'none' };

    const row = matchingRows.find((candidate) => candidate.kind === 'excluded') ?? matchingRows[0];
    return row.kind === 'gatable'
        ? { kind: 'gatable', caseData: row.caseData }
        : { kind: 'refused', caseData: row.caseData, reason: row.exclusion.reason };
};
