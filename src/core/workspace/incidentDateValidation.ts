export type IncidentDateValidation =
    | { ok: true; value: string }
    | { ok: false; reason: 'required' | 'invalid' | 'future' };

/** Return the user's local calendar date, matching the semantics of an HTML date input. */
export const localCalendarDateString = (date: Date): string => {
    const year = String(date.getFullYear()).padStart(4, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

/**
 * Validate an explicitly supplied date-only value at the writer boundary.
 * The strict shape and ISO round-trip reject normalized/impossible dates; lexicographic comparison
 * is safe for canonical YYYY-MM-DD values and uses the device's local calendar date.
 */
export const validateIncidentDate = (
    value: string,
    now: Date = new Date()
): IncidentDateValidation => {
    if (!value.trim()) return { ok: false, reason: 'required' };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return { ok: false, reason: 'invalid' };

    const parsed = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
        return { ok: false, reason: 'invalid' };
    }
    if (value > localCalendarDateString(now)) return { ok: false, reason: 'future' };
    return { ok: true, value };
};
