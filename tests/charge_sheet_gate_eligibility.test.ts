import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    INCIDENT_DATE_MISSING_REASON,
    gateCaseForChargeSheet,
} from '../src/personas/police/utils/chargeSheetGateEligibility.ts';
import type { LedgerCase } from '../src/shared/utils/ledgerRecords.ts';

const ledgerCase = (overrides: Partial<LedgerCase> = {}): LedgerCase => ({
    id: 'CASE-D14',
    filingDate: '2024-07-05',
    sectionsInvoked: ['103'],
    recordIndex: 1,
    loggedAt: '2024-07-05T09:00:00.000Z',
    raw: {},
    ...overrides,
});

test('a filing-date-only ledger case is excluded from the charge-sheet gate', () => {
    const row = gateCaseForChargeSheet(ledgerCase());
    assert.equal(row.kind, 'excluded');
    assert.equal(row.reason, INCIDENT_DATE_MISSING_REASON);
});

test('a blank incident date is excluded even when a filing date exists', () => {
    const row = gateCaseForChargeSheet(ledgerCase({ incidentDate: '   ' }));
    assert.equal(row.kind, 'excluded');
});

test('a genuine incident date makes a ledger case eligible for charge-sheet evaluation', () => {
    const row = gateCaseForChargeSheet(ledgerCase({ incidentDate: '2024-06-28' }));
    assert.equal(row.kind, 'gatable');
});
