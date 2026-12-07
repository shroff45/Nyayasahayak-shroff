import type { Case } from '../../types';
import type { LedgerCase } from '../../shared/utils/ledgerRecords';

export type CaseloadStats = {
    total: number;
    cnrRecorded: number;
    sectionsRecorded: number;
    missingDate: number;
};

type CaseloadCase = {
    id: string;
    cnrNumber?: string;
    sectionsInvoked: string[];
    incidentDate?: string;
};

/**
 * Merge the device's mutable workspace view with the latest ledger rows for dashboard counts.
 * The ledger is authoritative for incident-date presence when the same id exists in both sources:
 * workspace data must never make a ledger refusal look statutorily date-complete.
 */
export const calculateCaseloadStats = (
    ledgerCases: LedgerCase[],
    workspaceCases: Case[]
): CaseloadStats => {
    const byId = new Map<string, CaseloadCase>(ledgerCases.map((entry) => [entry.id, {
        id: entry.id,
        cnrNumber: entry.cnrNumber,
        sectionsInvoked: entry.sectionsInvoked,
        incidentDate: entry.incidentDate,
    }]));

    for (const entry of workspaceCases) {
        const recorded = byId.get(entry.id);
        byId.set(entry.id, {
            id: entry.id,
            cnrNumber: recorded?.cnrNumber || entry.cnrNumber,
            sectionsInvoked: recorded?.sectionsInvoked.length ? recorded.sectionsInvoked : entry.sectionsInvoked,
            incidentDate: recorded ? recorded.incidentDate : entry.incidentDate,
        });
    }

    const cases = [...byId.values()];
    return {
        total: cases.length,
        cnrRecorded: cases.filter((entry) => Boolean(entry.cnrNumber)).length,
        sectionsRecorded: cases.filter((entry) => entry.sectionsInvoked.length > 0).length,
        missingDate: cases.filter((entry) => !entry.incidentDate?.trim()).length,
    };
};
