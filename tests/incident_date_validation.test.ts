import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    localCalendarDateString,
    validateIncidentDate,
} from '../src/core/workspace/incidentDateValidation.ts';

const fixedToday = new Date(2026, 9, 18, 12, 0, 0);

test('incident-date validation refuses missing, malformed, impossible, and future dates', () => {
    assert.equal(validateIncidentDate('', fixedToday).ok, false);
    assert.equal(validateIncidentDate('   ', fixedToday).ok, false);
    assert.equal(validateIncidentDate('2026-2-18', fixedToday).ok, false);
    assert.equal(validateIncidentDate('2024-02-31', fixedToday).ok, false);
    assert.equal(validateIncidentDate('2026-10-19', fixedToday).ok, false);
});

test('incident-date validation accepts explicit pre- and post-commencement dates', () => {
    assert.deepEqual(validateIncidentDate('2024-06-30', fixedToday), {
        ok: true,
        value: '2024-06-30',
    });
    assert.deepEqual(validateIncidentDate('2024-07-01', fixedToday), {
        ok: true,
        value: '2024-07-01',
    });
    assert.equal(localCalendarDateString(fixedToday), '2026-10-18');
});
