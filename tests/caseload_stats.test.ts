import assert from 'node:assert/strict';
import { test } from 'node:test';

import { calculateCaseloadStats } from '../src/core/workspace/caseloadStats.ts';
import type { Case } from '../src/types.ts';
import type { LedgerCase } from '../src/shared/utils/ledgerRecords.ts';

const workspaceCase = (overrides: Partial<Case> = {}): Case => ({
    id: 'CASE-1',
    cnrNumber: 'CNR/1',
    complainant: 'A',
    respondent: 'B',
    caseType: 'Criminal',
    summary: 'Case summary',
    caseNotes: '',
    filingDate: '2026-10-18',
    status: 'FILED',
    urgency: 'LOW',
    sectionsInvoked: ['103'],
    adjournmentsCount: 0,
    incidentDate: '2023-11-20',
    isZeroFir: false,
    applicableLaw: 'IPC',
    ...overrides,
});

const ledgerCase = (overrides: Partial<LedgerCase> = {}): LedgerCase => ({
    id: 'CASE-1',
    filingDate: '2026-10-18',
    sectionsInvoked: ['103'],
    recordIndex: 1,
    loggedAt: '2026-10-18T00:00:00.000Z',
    raw: {},
    ...overrides,
});

test('caseload Date Missing count keeps a same-id ledger refusal despite a workspace date', () => {
    const stats = calculateCaseloadStats(
        [ledgerCase({ incidentDate: undefined })],
        [workspaceCase()]
    );
    assert.equal(stats.total, 1);
    assert.equal(stats.missingDate, 1);
});

test('workspace-only dates count normally, while whitespace-only dates remain missing', () => {
    const stats = calculateCaseloadStats(
        [ledgerCase({ id: 'CASE-2', incidentDate: '   ' })],
        [workspaceCase({ id: 'CASE-3', incidentDate: '2024-07-01' })]
    );
    assert.equal(stats.total, 2);
    assert.equal(stats.missingDate, 1);
});
