/**
 * statute_tests.mjs — behavioural tests for the statutory-derivation layer.
 *
 * Why this exists: the project has no test runner, and the modules under test import each
 * other with extensionless specifiers, which plain `node` cannot resolve. So we bundle each
 * module with the esbuild that is already in node_modules and assert against the result.
 * No new dependency, nothing to install.
 *
 *   node tools/statute_tests.mjs
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const repoRoot = path.resolve(import.meta.dirname, '..');
const bundleDir = mkdtempSync(path.join(tmpdir(), 'nyaya-statute-tests-'));

const esbuild = path.join(repoRoot, 'node_modules', '.bin', 'esbuild');
const modules = {
    adapter: 'src/core/workspace/legacyCaseAdapter.ts',
    interlock: 'src/core/services/forensicInterlock.ts',
    gateSelector: 'src/personas/police/utils/chargeSheetGateEligibility.ts',
};

for (const [name, source] of Object.entries(modules)) {
    execFileSync(
        esbuild,
        [
            source,
            '--bundle',
            '--format=esm',
            '--platform=node',
            '--external:react',
            `--outfile=${path.join(bundleDir, `${name}.mjs`)}`,
        ],
        { cwd: repoRoot, stdio: 'inherit' }
    );
}

const {
    applicableLawFor,
    toGoldenCase,
    toPresentableGoldenCase,
    migrateWorkspaceCases,
    migrateWorkspaceStorage,
    WORKSPACE_SCHEMA_KEY,
    GOLDEN_WORKSPACE_SCHEMA,
} = await import(path.join(bundleDir, 'adapter.mjs'));
const { isForensicVideoMandatory, BNS_EFFECTIVE_DATE, validateForensicCompliance } = await import(path.join(bundleDir, 'interlock.mjs'));
const {
    gateCaseForChargeSheet,
    selectChargeSheetGateCase,
    INCIDENT_DATE_MISSING_REASON,
} = await import(path.join(bundleDir, 'gateSelector.mjs'));

let pass = 0;
let fail = 0;
const test = (label, fn) => {
    try {
        fn();
        pass++;
        console.log(`  \x1b[32m✓\x1b[0m ${label}`);
    } catch (err) {
        fail++;
        console.log(`  \x1b[31m✗\x1b[0m ${label}\n    ${err.message.split('\n')[0]}`);
    }
};

console.log('\n=== A. BNS / BNSS commencement (Art. 20(1): no retroactive criminal law) ===');
test('conduct on or after 01-07-2024 is governed by the BNS', () => {
    assert.equal(applicableLawFor('2024-07-01'), 'BNS');
    assert.equal(applicableLawFor('2025-11-20'), 'BNS');
});
test('conduct before 01-07-2024 stays under the IPC', () => {
    assert.equal(applicableLawFor('2024-06-30'), 'IPC');
    assert.equal(applicableLawFor('2024-03-14'), 'IPC');
});
test('an unusable date fails safe to the older, more lenient code', () => {
    assert.equal(applicableLawFor(undefined), 'IPC');
    assert.equal(applicableLawFor('not-a-date'), 'IPC');
});

console.log('\n=== B. intake case -> golden-key contract ===');
const legacyCase = {
    id: 'C-1',
    title: 'State v. Rahul',
    caseNumber: 'DL/2024/00001',
    petitioner: 'State of Delhi',
    respondent: 'Rahul Kumar',
    invokedActs: ['IPC 379'],
    filingDate: '2024-11-20',
    incidentDate: '2024-11-20',
    lastHearingDate: '2025-01-10',
    summary: 'Theft caught on CCTV.',
    notes: 'Accused in custody.',
    caseType: 'Criminal',
    priority: 'High',
    userId: 'citizen-9',
};
const { readFileSync } = await import('node:fs');

// The adapter returns a result now, so section B unwraps it through one helper that fails loudly:
// a test that silently read `undefined.cnrNumber` would be a green test about nothing.
const goldenOf = (rec) => {
    const r = toGoldenCase(rec);
    assert.equal(r.ok, true, `the fixture should be presentable, but the adapter refused: ${r.ok ? '' : r.reason}`);
    return r.case;
};
const golden = goldenOf(legacyCase);
test('the fields the judge panels read are populated from the intake record', () => {
    assert.equal(golden.cnrNumber, 'DL/2024/00001');
    assert.equal(golden.complainant, 'State of Delhi');
    assert.deepEqual(golden.sectionsInvoked, ['IPC 379']);
    assert.equal(golden.urgency, 'HIGH');
    assert.equal(golden.caseNotes, 'Accused in custody.');
    assert.equal(golden.applicableLaw, 'BNS', 'a supplied post-commencement incident date is classified as BNS');
});
test('applicableLaw is derived from the incident, never the filing date', () => {
    const beforeCommencement = goldenOf({
        ...legacyCase,
        incidentDate: '2024-06-28',
        filingDate: '2024-07-05',
    });
    assert.equal(beforeCommencement.incidentDate, '2024-06-28');
    assert.equal(beforeCommencement.applicableLaw, 'IPC');
});
test('a case whose genuine incident predates commencement is reported under the IPC', () => {
    const older = goldenOf({ ...legacyCase, incidentDate: '2024-05-01', filingDate: '2024-11-20' });
    assert.equal(older.applicableLaw, 'IPC');
});
test('a filing-date-only legacy record is refused rather than given a proxy incident date', () => {
    const filingOnly = { ...legacyCase };
    delete filingOnly.incidentDate;
    const result = toGoldenCase(filingOnly);
    assert.equal(result.ok, false);
    assert.equal(result.missing, 'incidentDate');
});

// 4(a)-ii-a pins what the AI triage call is allowed to see. `geminiService.predictCaseOutcome` serialises
// the whole record into the prompt, so the golden field names ARE the interface with the model - and a type
// move that renames them is a behaviour change. Asserting the key set here means it cannot drift again while
// every caller still compiles.
test('the model is shown the golden shape, and the three fields it drops are dropped on purpose', () => {
    const keys = Object.keys(goldenOf(legacyCase));
    for (const k of ['cnrNumber', 'complainant', 'respondent', 'sectionsInvoked', 'incidentDate', 'applicableLaw']) {
        assert.ok(keys.includes(k), `golden prompt must carry ${k}`);
    }
    // `title` is UI chrome, `lastHearingDate` is scheduling state, `pii` is the table that would undo the
    // redaction. None of the three exists on the golden shape, so none reaches the provider.
    for (const k of ['title', 'lastHearingDate', 'pii', 'caseNumber', 'petitioner', 'invokedActs', 'notes', 'priority']) {
        assert.ok(!keys.includes(k), `the prompt must not carry ${k}`);
    }
});

// ---------------------------------------------------------------------- 4(a)-iv(b) / mutable workspace migration
//
// The case cache is not evidence: unlike `nyaya:ledger:v1:records`, no digest or signature commits
// to these bytes. It may therefore change schema in place. These checks pin the exact boundary:
// migrate every owner-scoped cache before setting the global marker; drop title/pii/userId rather
// than carrying a redaction table or email into the judge-facing model; preserve an undated record
// as an absence the presentation boundary refuses, never as a date someone invented.
test('workspace migration renames fields, clears same-day incident assertions, and is idempotent', () => {
    const source = [{ ...legacyCase, incidentDate: ' 2024-11-20 ', pii: { 'Rahul Kumar': '[REDACTED_PERSON]' } }];
    const once = migrateWorkspaceCases(source);
    assert.ok(once, 'a valid historical cache must migrate');
    assert.equal(once.length, 1);
    const migrated = once[0];
    assert.equal(migrated.cnrNumber, legacyCase.caseNumber);
    assert.equal(migrated.complainant, legacyCase.petitioner);
    assert.deepEqual(migrated.sectionsInvoked, legacyCase.invokedActs);
    assert.equal(migrated.caseNotes, legacyCase.notes);
    assert.equal(migrated.filingDate, legacyCase.filingDate, 'the original filing date remains unchanged');
    assert.equal(migrated.incidentDate, '', 'same-day v1 dates are ambiguous and must fail closed');
    assert.equal(migrated.applicableLaw, 'IPC', 'the case is not presentable while the incident date is absent');
    for (const key of ['caseNumber', 'petitioner', 'invokedActs', 'notes', 'lastHearingDate', 'title', 'pii', 'userId']) {
        assert.ok(!(key in migrated), `the golden workspace record must not retain ${key}`);
    }
    assert.deepEqual(migrateWorkspaceCases(once), once, 'a second pass must produce the same record');
});

test('workspace migration preserves differing incident and filing dates', () => {
    const migrated = migrateWorkspaceCases([{
        ...legacyCase,
        incidentDate: ' 2024-06-28 ',
        filingDate: ' 2024-07-05 ',
    }]);
    assert.ok(migrated);
    assert.equal(migrated[0].incidentDate, ' 2024-06-28 ', 'different dates retain the exact incident field');
    assert.equal(migrated[0].filingDate, ' 2024-07-05 ', 'the filing field is retained byte-for-byte');
    assert.equal(migrated[0].applicableLaw, 'IPC');
});

test('golden-v1 and markerless caches migrate to v2 without touching ledger bytes', () => {
    const ledgerBytes = JSON.stringify([{ data: { caseNumber: 'evidence must stay byte-for-byte' } }]);
    const values = new Map([
        [WORKSPACE_SCHEMA_KEY, 'golden-v1'],
        ['nyaya:cases:alice', JSON.stringify([legacyCase])],
        ['nyaya:cases:bob', JSON.stringify([{
            ...legacyCase,
            id: 'C-2',
            caseNumber: 'CNR/2',
            filingDate: '2024-11-21',
        }])],
        ['nyaya:ledger:v1:records', ledgerBytes],
    ]);
    const ledgerAccesses = [];
    const storage = {
        get length() { return values.size; },
        key(index) { return [...values.keys()][index] ?? null; },
        getItem(key) {
            if (key === 'nyaya:ledger:v1:records') ledgerAccesses.push(`get:${key}`);
            return values.get(key) ?? null;
        },
        setItem(key, value) {
            if (key === 'nyaya:ledger:v1:records') ledgerAccesses.push(`set:${key}`);
            values.set(key, String(value));
        },
    };
    assert.equal(migrateWorkspaceStorage(storage), true);
    assert.equal(storage.getItem(WORKSPACE_SCHEMA_KEY), 'golden-v2');
    assert.equal(JSON.parse(storage.getItem('nyaya:cases:alice'))[0].incidentDate, '');
    const different = JSON.parse(storage.getItem('nyaya:cases:bob'))[0];
    assert.equal(different.incidentDate, '2024-11-20', 'a differing incident date is not cleared');
    assert.equal(different.filingDate, '2024-11-21');
    assert.equal(values.get('nyaya:ledger:v1:records'), ledgerBytes);
    assert.deepEqual(ledgerAccesses, [], 'migration must not read or write immutable ledger bytes');

    const markerless = new Map([
        ['nyaya:cases:fresh', JSON.stringify([legacyCase])],
    ]);
    const markerlessStorage = {
        get length() { return markerless.size; },
        key(index) { return [...markerless.keys()][index] ?? null; },
        getItem(key) { return markerless.get(key) ?? null; },
        setItem(key, value) { markerless.set(key, String(value)); },
    };
    assert.equal(migrateWorkspaceStorage(markerlessStorage), true);
    assert.equal(markerlessStorage.getItem(WORKSPACE_SCHEMA_KEY), 'golden-v2');
    assert.equal(JSON.parse(markerlessStorage.getItem('nyaya:cases:fresh'))[0].incidentDate, '');
});

test('partial v2 write failure leaves no marker and retries idempotently', () => {
    const values = new Map([
        [WORKSPACE_SCHEMA_KEY, 'golden-v1'],
        ['nyaya:cases:alice', JSON.stringify([legacyCase])],
        ['nyaya:cases:bob', JSON.stringify([{ ...legacyCase, id: 'C-2' }])],
    ]);
    let failBobOnce = true;
    const storage = {
        get length() { return values.size; },
        key(index) { return [...values.keys()][index] ?? null; },
        getItem(key) { return values.get(key) ?? null; },
        setItem(key, value) {
            if (key === 'nyaya:cases:bob' && failBobOnce) {
                failBobOnce = false;
                throw new Error('simulated owner-cache write failure');
            }
            values.set(key, String(value));
        },
    };
    assert.equal(migrateWorkspaceStorage(storage), false);
    assert.notEqual(values.get(WORKSPACE_SCHEMA_KEY), 'golden-v2', 'failure must not leave a misleading v2 marker');
    assert.equal(JSON.parse(values.get('nyaya:cases:alice'))[0].incidentDate, '', 'the first cache was already cleared');

    assert.equal(migrateWorkspaceStorage(storage), true, 'a later boot retries all owner caches');
    assert.equal(values.get(WORKSPACE_SCHEMA_KEY), 'golden-v2');
    assert.equal(JSON.parse(values.get('nyaya:cases:alice'))[0].incidentDate, '', 'already-cleared rows stay cleared');
    assert.equal(JSON.parse(values.get('nyaya:cases:bob'))[0].incidentDate, '');
    const completed = [...values.entries()];
    assert.equal(migrateWorkspaceStorage(storage), true);
    assert.deepEqual([...values.entries()], completed, 'a completed v2 pass is idempotent');
});

test('a record with neither date is preserved but still refused before presentation', () => {
    const migrated = migrateWorkspaceCases([{ ...legacyCase, filingDate: '', incidentDate: '' }]);
    assert.ok(migrated);
    assert.equal(migrated[0].incidentDate, '');
    const result = toPresentableGoldenCase(migrated[0]);
    assert.equal(result.ok, false, 'the golden shape must not make an unknown date presentable');
    assert.equal(result.missing, 'incidentDate');
});

// ------------------------------------------------------------------------ 4(a)-i / the date question
//
// Section A pins the fail-safe: an unknown date means the older, more lenient code, because
// Article 20(1) forbids reaching for the harsher one on a guess. `toGoldenCase` used to defeat that
// by substituting *today* whenever a record had no filing date - and today is always after
// 01-07-2024, so "unknown" resolved to BNS. Records reach the adapter from localStorage
// (`WorkspaceContext.tsx:42` does `JSON.parse(raw) as Case[]`, an unchecked cast), so a record
// without the field is not hypothetical. These four tests are the difference between "the adapter
// should not do that" and "it cannot".
test('a record with no incident date is refused rather than dated today', () => {
    const withoutIncident = { ...legacyCase, filingDate: '' };
    delete withoutIncident.incidentDate;
    const r = toGoldenCase(withoutIncident);
    assert.equal(r.ok, false, 'an undated record must not produce a Case');
    assert.equal(r.missing, 'incidentDate');
    assert.match(r.reason, /incident date|date/i);
    assert.equal(r.case, undefined, 'a refusal must not smuggle a Case alongside the refusal');
});

test('toGoldenCase answers with a result, not a bare Case', () => {
    // The shape is the rule: a caller that must look at `ok` cannot accidentally render a Case
    // whose statute was guessed. This fails before the change by construction, which is the point.
    const r = toGoldenCase(legacyCase);
    assert.ok('ok' in r, 'toGoldenCase must return a discriminated result');
    assert.equal(r.ok, true);
    assert.ok(r.case && typeof r.case === 'object');
});

test('a case that has sat is not reported as never having sat', () => {
    // `lastHearingDate` is required on the legacy model and was simply never read, while `status`
    // was hard-coded to FILED. Deriving it needs no change to either shape: HEARING is already a
    // member of golden CaseStatus.
    const sat = toGoldenCase({ ...legacyCase, lastHearingDate: '2025-01-10' });
    assert.equal(sat.case.status, 'HEARING');
    const never = toGoldenCase({ ...legacyCase, lastHearingDate: '' });
    assert.equal(never.case.status, 'FILED', 'no hearing recorded is the only case that may say FILED');
});

test('the adjournment count is a default, not a measurement', () => {
    // PIN. Its before-state failure is only the union's shape (`.case` did not exist); the two
    // assertions themselves would pass either way, which is the point - they pin behaviour that must
    // NOT change. `adjournmentsCount: 0` and
    // `isZeroFir: false` are the two remaining hard-coded fields, and they are honest only because
    // nothing upstream records an adjournment (D30: the journal has no ADJOURNMENT kind). If a
    // future writer starts deriving a count, this test must be edited to say where the number comes
    // from - which is the whole reason it exists.
    const r = toGoldenCase({ ...legacyCase, adjournmentsCount: 7, isZeroFir: true });
    assert.equal(r.case.adjournmentsCount, 0, 'the legacy model has no adjournment field to read');
    assert.equal(r.case.isZeroFir, false);
    const src = readFileSync(path.join(repoRoot, 'src/core/workspace/legacyCaseAdapter.ts'), 'utf8');
    assert.match(src, /no adjournment|not a measurement|default/i,
        'the two literals must be described as defaults in the file that writes them');
});

console.log('\n=== C. charge-sheet route selection preserves a refusal for missing ledger dates ===');
const chargeSheetCase = (overrides = {}) => ({
    id: 'CASE-D14',
    cnrNumber: 'CNR-D14',
    filingDate: '2024-07-05',
    incidentDate: undefined,
    sectionsInvoked: ['103'],
    recordIndex: 1,
    loggedAt: '2024-07-05T09:00:00.000Z',
    raw: {},
    ...overrides,
});
const chargeSheetRow = (caseData) => {
    const eligibility = gateCaseForChargeSheet(caseData);
    return eligibility.kind === 'gatable'
        ? { kind: 'gatable', caseData }
        : {
            kind: 'excluded',
            caseData,
            exclusion: { id: caseData.id, label: caseData.cnrNumber ?? caseData.id, reason: eligibility.reason },
        };
};
test('selected-case route refuses a same-id dated workspace row when the ledger row lacks incidentDate', () => {
    const ledgerRefusal = chargeSheetCase({ incidentDate: undefined });
    const datedWorkspaceRow = chargeSheetCase({ incidentDate: '2024-06-28', recordIndex: -1 });
    // Even if duplicate rows are presented in the wrong order, a refusal wins for this id.
    const rows = [chargeSheetRow(datedWorkspaceRow), chargeSheetRow(ledgerRefusal)];
    const selected = selectChargeSheetGateCase(rows, undefined, { id: ledgerRefusal.id });
    assert.equal(selected.kind, 'refused');
    assert.equal(selected.caseData, ledgerRefusal);
    assert.equal(selected.reason, INCIDENT_DATE_MISSING_REASON);
});
test('caseId, CNR and selected-case routes all admit a dated ledger row', () => {
    const datedLedger = chargeSheetCase({ incidentDate: '2024-06-28' });
    const rows = [chargeSheetRow(datedLedger)];
    for (const selected of [
        selectChargeSheetGateCase(rows, datedLedger.id, null),
        selectChargeSheetGateCase(rows, datedLedger.cnrNumber, null),
        selectChargeSheetGateCase(rows, undefined, { id: datedLedger.id }),
    ]) {
        assert.equal(selected.kind, 'gatable');
        assert.equal(selected.caseData, datedLedger);
    }
});
test('selected-case route has no invented selection when no row matches', () => {
    const rows = [chargeSheetRow(chargeSheetCase({ incidentDate: '2024-06-28' }))];
    assert.deepEqual(selectChargeSheetGateCase(rows, undefined, { id: 'CASE-NOT-ON-THIS-DEVICE' }), { kind: 'none' });
});

console.log('\n=== D. BNSS s.176(3) interlock respects the same boundary ===');
test('a 7-year-plus offence after commencement triggers the interlock', () => {
    const r = isForensicVideoMandatory(['103'], 'BNS', new Date('2024-09-01'));
    assert.equal(r.isMandatory, true);
    assert.deepEqual(r.matchedSections, ['103']);
});
test('the same offence committed before commencement is exempt, with a stated reason', () => {
    const r = isForensicVideoMandatory(['103'], 'BNS', new Date('2024-03-14'));
    assert.equal(r.isMandatory, false);
    assert.equal(r.applicableAct, 'IPC');
    assert.match(r.reason ?? '', /commencement/);
});
test('existing callers that pass no incident date keep their previous behaviour', () => {
    const r = isForensicVideoMandatory(['105'], 'BNS');
    assert.equal(r.isMandatory, false, '105 is not on the >=7y list');
    const r2 = isForensicVideoMandatory(['302'], 'IPC');
    assert.equal(r2.isMandatory, true);
    assert.equal(r2.applicableAct, 'IPC');
});
test('the exported commencement constant is the date the statutes actually came into force', () => {
    assert.equal(BNS_EFFECTIVE_DATE.toISOString().slice(0, 10), '2024-07-01');
});

console.log('\n=== E. the interlock\'s video leg accepts a verified exhibit (a defect that locked honest callers) ===');
const token = {
    tokenId: 'TOK-1', caseId: 'C-1', investigatingOfficerId: 'SI-1', investigatingOfficerName: 'SI Kumar',
    forensicExpertId: 'FSL-9', forensicExpertName: 'Dr Rao', forensicExpertDesignation: 'Scientist B',
    visitTimestamp: new Date('2024-09-01T10:00:00Z'),
    geoLocation: { latitude: 28.5, longitude: 77.2, accuracy: 12 },
    handshakeMethod: 'MANUAL', digitalSignature: 'ledger-record-7', isVerified: true,
};
const video = (over = {}) => ({
    videoId: 'V-1', caseId: 'C-1', fileName: 'scene.mp4', fileSize: 1000, duration: 60, mimeType: 'video/mp4',
    captureDevice: { make: 'Samsung', model: 'S23', osVersion: 'Android 14' },
    captureTimestamp: new Date('2024-09-01T09:00:00Z'), ntpSynced: false, geoLocation: { latitude: 28.5, longitude: 77.2 },
    sourceHash: 'ab'.repeat(32), hashAlgorithm: 'SHA-256', uploadStatus: 'UPLOADED', integrityStatus: 'UNVERIFIED', ...over,
});
test('an uploaded, unverified video plus a verified token opens the gate', () => {
    const c = validateForensicCompliance('C-1', video(), token, true);
    assert.equal(c.checkResult, 'PASS');
    assert.equal(c.isHashVerified, false, 'integrity was never claimed, so none is reported');
});
test('a video already VERIFIED against the ledger does NOT read as missing', () => {
    const c = validateForensicCompliance('C-1', video({ uploadStatus: 'VERIFIED', integrityStatus: 'VERIFIED' }), token, true);
    assert.equal(c.checkResult, 'PASS');
    assert.equal(c.isHashVerified, true);
});
test('a video still uploading, or whose hash mismatched, keeps the gate shut', () => {
    assert.equal(validateForensicCompliance('C-1', video({ uploadStatus: 'UPLOADING' }), token, true).checkResult, 'FAIL_NO_VIDEO');
    assert.equal(validateForensicCompliance('C-1', video({ integrityStatus: 'MISMATCH' }), token, true).checkResult, 'FAIL_HASH_MISMATCH');
    assert.equal(validateForensicCompliance('C-1', video({ uploadStatus: 'PENDING' }), token, true).checkResult, 'FAIL_NO_VIDEO');
});
test('no expert token means no gate, however good the video is', () => {
    const c = validateForensicCompliance('C-1', video({ uploadStatus: 'VERIFIED' }), null, true);
    assert.equal(c.checkResult, 'FAIL_NO_EXPERT');
    assert.equal(c.interlockStatus, 'LOCKED');
});

console.log(`\n=== SUMMARY: ${pass} passed, ${fail} failed ===\n`);
process.exit(fail === 0 ? 0 : 1);
