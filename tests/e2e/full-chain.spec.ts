import { test, expect, type Page } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';

/**
 * The chained journey: a citizen files a complaint, an officer records an exhibit against it, and a
 * judge re-reads that same file and gets a match. Three acts, one browser context, one `localStorage`.
 *
 * What this proves that `tools/ledger_repro.cjs` cannot: the harness reads the source and mounts
 * screens in JSDOM, so it can say a string exists and a component renders. It cannot say that a click
 * on `Save to Ledger` produces a row that the officer's `<select>` offers an hour later. D20 survived
 * every grep in this repository precisely because greps cannot execute a chain - so this file is the
 * gate that executes it. If anyone ever deletes it, the intake can rot back into a form again and
 * nothing in the tree will notice.
 *
 * Three constraints that are not style:
 * - The origin must stay a loopback one. Every hash in this app is `crypto.subtle`, and WebCrypto only
 *   exists in a secure context; `http://localhost` and `http://127.0.0.1` qualify, a LAN IP does not.
 * - No `data-testid`. Selectors are roles, labels and placeholders, because that is also what a screen
 *   reader resolves - a test that only a screenshot could pass is not evidence of an accessible UI.
 * - One test, three `test.step`s. The acts share state through the journal, which is the point.
 */

const scratch = mkdtempSync(path.join(tmpdir(), 'nyaya-e2e-'));
const EXHIBIT = path.join(scratch, 'scene-photo.png');
// Any bytes will do - the app hashes what it is given and never opens the file. The `.png` name keeps
// the locker's `accept` list satisfied so the test is not exercising a path around the product.
writeFileSync(EXHIBIT, Buffer.from('Nyayasahayak e2e exhibit: a stand-in for a scene photograph.\n'));

const COMPLAINT =
    'Two men on a motorbike snatched my mobile phone outside the Central Market bus stand in ' +
    'Coimbatore on 20 November 2023 at about 9 in the evening. One of them showed a knife. They rode ' +
    'off towards the bypass and I have no idea who they are.';

/**
 * The landing page's role card opens `UnifiedSignInModal` with that role preselected, and the modal
 * asks for the fields that role's console needs. The password is only checked for being non-empty -
 * this build has no authentication server, which is a known limit of the trust model, not a bug this
 * test is pretending to fix.
 */
async function signIn(page: Page, card: RegExp, landing: RegExp, fields: Record<string, string>) {
    await page.goto('/');
    await page.getByRole('button', { name: card }).first().click();
    // The modal is the only <form> on the landing page, so scoping to it is not a hedge. Asserting it
    // first is: a modal that never opened and a field that does not exist both look like a timeout on
    // the chained locator, and CI spent one cycle learning that here.
    const form = page.locator('form');
    await expect(form, `the sign-in modal did not open after clicking ${card}`).toBeVisible({ timeout: 15_000 });
    // `fields` carries every value, including the name, because `renderRoleSpecificFields()` is a
    // `switch` on the role: each persona asks for a differently-labelled first field ("Enter your full
    // name" for a citizen, "SI Sharma" for an officer, "Hon. Justice Patel" for a judge). The form is
    // the same `<form>`; the questions are not.
    for (const [placeholder, value] of Object.entries(fields)) {
        await form.getByPlaceholder(placeholder).fill(value);
    }
    await form.getByRole('button', { name: /Sign In/ }).click();
    // The modal waits 1.2 s ("Simulate authentication delay") before it calls onSignIn and navigates,
    // so the wait is on the route the handler itself picks (`LandingPage.tsx:45-51`). A URL is a
    // fact; asserting on a greeting in a header would tie this test to CSS like `hidden md:inline`.
    await page.waitForURL(landing, { timeout: 20_000 });
}

/**
 * There is no role switcher: signing out is the only way back to the landing page, because `/`
 * redirects an authenticated visitor to their own home (`App.tsx:371`). `logout()` does exactly this
 * and then navigates, so clearing the key is the same transition without depending on where the
 * sign-out button happens to sit inside a layout's avatar menu.
 */
async function signOut(page: Page) {
    await page.evaluate(() => window.localStorage.removeItem('nyaya_pilot_user'));
}

/**
 * Where the page says it is, in the page's own words.
 *
 * `expect(locator, message)` prints the message into the failure, and a failure is the one thing that
 * survives every reporting channel - including the Checks API annotations a restricted environment can
 * read. Three CI cycles went by on "element(s) not found", which is identical for a stale selector, a
 * bounced route and a blank React tree; an assertion that quotes the URL and the first line the user
 * would have seen tells all three apart in one run.
 */
const whereAmI = async (page: Page) => {
    let body = '';
    try {
        body = await page.evaluate(() => document.body?.innerText ?? '');
    } catch {
        body = '<no page>';
    }
    return `page says: url=${page.url()} body="${body.replace(/\s+/g, ' ').slice(0, 300)}"`;
};

/**
 * A blind-authored selector should cost one log line, not one 8-minute CI round trip per guess.
 *
 * The first run of this journey failed on `#complaint-text`, and the report said only "waiting for
 * locator". A crashed React tree and a wrong selector look identical when the only evidence is a
 * timeout on a page with an empty body - so the failure prints the URL, anything the page threw, and
 * the text the citizen would actually have seen. Keep it even after the journey goes green: the day a
 * product change breaks this chain, that block is the difference between a five-minute diagnosis and an
 * afternoon of theories.
 */
const pageProblems: string[] = [];

test.beforeEach(async ({ page }) => {
    pageProblems.length = 0;
    page.on('pageerror', (error) => pageProblems.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
        if (message.type() === 'error') pageProblems.push(`console: ${message.text().slice(0, 200)}`);
    });
});

test.afterEach(async ({ page }, testInfo) => {
    let body = '';
    try {
        body = await page.evaluate(() => document.body?.innerText ?? '');
    } catch {
        body = '<no page: the browser context was already closed>';
    }
    const url = page.url();
    const problems = pageProblems.length ? pageProblems.slice(0, 4).join(' | ') : 'none';
    const seen = body.replace(/\s+/g, ' ').slice(0, 700);
    console.log(`[e2e] url=${url}\n      problems=${problems}\n      body=${seen}`);
    /**
     * `console.log` is not enough here, and this is the part worth knowing about running this suite from
     * a restricted environment: GitHub keeps a job's log on `*.blob.core.windows.net`, which an egress
     * allowlist for github/npm/pypi cannot read. A Playwright *annotation*, on the other hand, is posted
     * to the Checks API - readable with `gh api /check-runs/<id>/annotations` - so the page state rides
     * alongside the failure instead of hiding in a log nobody can open.
     */
    if (testInfo.status !== testInfo.expectedStatus) {
        testInfo.annotations.push({ type: 'e2e page state', description: `url=${url}` });
        testInfo.annotations.push({ type: 'e2e page problems', description: problems });
        testInfo.annotations.push({ type: 'e2e body text', description: seen });
    }
});

test('a complaint reaches the docket, an exhibit reaches the journal, and the digest still matches', async ({ page }) => {
    test.setTimeout(180_000);

    await test.step('Act 1 — the citizen files, and the receipt is the journal’s own answer', async () => {
        await signIn(page, /Citizen Access/, /\/citizen\/home$/, {
            'Enter your full name': 'E2E Runner',
            'your.email@gmail.com': 'e2e@example.com',
        });
        // Deep link, deliberately, and it earned the right. Two things hid here. `getByText("File
        // Complaint")` timed out on a node that is real but invisible - `CitizenLayout` renders its nav
        // twice (`:109` and `:138`), so the first text match was a drawer entry hidden at 1440 px. And
        // `goto("/citizen/file")` arrived at `/citizen/home`: `App` chose the public route tree before the
        // session restore finished, that tree's `path="*"` rewrote the address to `/`, and the landing page
        // bounced the now-authenticated visitor to their role home. That is D25, fixed in `App.tsx` and
        // pinned by harness claim 27 - so this `goto` is not a shortcut: it is the product's regression
        // test for deep links, executed in a browser on a real URL.
        await page.goto('/citizen/file');

        // CI's first run of this act timed out here, and it was the test being wrong rather than the
        // app: the intake opens in voice mode (`inputMode` defaults to 'voice'), so the text box is
        // behind a toggle. Pressing it is not scaffolding - for a citizen who can type but not speak,
        // it is the first action the screen asks for.
        // Matched on text content rather than a computed accessible name: the narrower claim survives
        // whatever an inline icon does to name computation. And the assertion under it now answers the
        // question that cost two cycles - getByRole("button, name Type") reported "element(s) not
        // found" not because the label was wrong but because the page was `CitizenHome`. See D25 below.
        const modeToggle = page.locator('button').filter({ hasText: /^Type$/ });
        await expect(
            page.locator('button').filter({ hasText: /^(Voice|Type)$/ }).first(),
            `the intake should be on screen with its Voice/Type toggle - ${await whereAmI(page)}`
        ).toBeVisible({ timeout: 20_000 });
        if (await modeToggle.count()) await modeToggle.first().click();
        const textarea = page.locator('#complaint-text');
        await expect(textarea, 'the text mode of the intake must be reachable').toBeVisible({ timeout: 15_000 });
        await textarea.fill(COMPLAINT);
        await page.locator('#incident-date').fill('2023-11-20');
        await page.locator('button').filter({ hasText: /^Read my text$/ }).first().click();

        // The heading is the claim under test: it used to read "Review AI-Extracted Details".
        await expect(page.getByRole('heading', { name: 'Review what the four rules found' })).toBeVisible();
        await page.locator('#complainant').fill('Kavitha Raman');
        // `respondent` and the CNR are deliberately left blank: the app must not invent a name for the
        // accused, and a CNR is a number a police station assigns, so an empty one has to stay empty.

        await page.locator('button').filter({ hasText: /^Save to Ledger$/ }).first().click();

        await expect(page.getByRole('heading', { name: 'Complaint Filed Successfully!' })).toBeVisible();
        const receipt = page.locator('dl');
        await expect(receipt.getByText('Journal Record #')).toBeVisible();
        await expect(receipt.getByText('Integrity Digest')).toBeVisible();
        await expect(receipt.getByText('Saved to this device')).toBeVisible();
        await expect(
            receipt.getByText(/Yes — this device signed the batch it fell into|Not yet — the next anchor covers it/)
        ).toBeVisible();
        await expect(page.getByText('Recorded on this device; nothing was sent to a police station or court.'))
            .toBeVisible();
    });

    await test.step('Act 2 — the officer sees the case, and the exhibit becomes a journal record', async () => {
        await signOut(page);
        await signIn(page, /Police Force/, /\/police\/dashboard$/, {
            'SI Sharma': 'E2E Runner',
            'DL-PS-12345': 'E2E-12345',
            'Saket PS, Delhi': 'Central Market PS, Coimbatore',
            '••••••••': 'e2e-not-a-real-login',
        });
        await page.goto('/police/evidence');

        // The proof of D20, in one line: the case the citizen filed is an option the officer can pick.
        // Counted rather than checked for visibility, because an <option> in a closed <select> has no
        // box to see - the natural assertion here is the one that would have failed the run.
        const picker = page.locator('label', { hasText: 'This exhibit belongs to' }).locator('select');
        await expect(picker.locator('option', { hasText: /^CASE-/ }), 'the citizen complaint must be pickable by the officer').not.toHaveCount(0);
        await expect(page.getByText('no case in the ledger yet')).toHaveCount(0);
        await picker.selectOption({ index: 1 });

        await page.setInputFiles('input[type="file"]', EXHIBIT);

        await expect(page.getByText(/Recorded as ledger record #\d+ and anchored/))
            .toBeVisible({ timeout: 20_000 });
        // The exhibit is in the locker's own list, and its native button opens the journal-backed
        // details. The interaction itself is part of the proof: click, Enter and Space all operate
        // the same disclosure, rather than a mouse-only div masquerading as one.
        const exhibitCard = page.getByRole('button', { name: /scene-photo\.png/ });
        await expect(exhibitCard).toBeVisible();
        await exhibitCard.click();
        const reverify = page.getByRole('button', { name: /Re-verify against the anchor/ });
        await expect(reverify).toBeVisible();
        await exhibitCard.focus();
        await exhibitCard.press('Space');
        await expect(reverify).toBeHidden();
        await exhibitCard.press('Enter');
        await expect(reverify).toBeVisible();
    });

    await test.step('Act 3 — the judge re-reads the same bytes and the ledger agrees', async () => {
        await signOut(page);
        await signIn(page, /Judiciary/, /\/judge\/board$/, {
            'Hon. Justice Patel': 'E2E Runner',
            'DHC-J-1234': 'E2E-J-1234',
            'Delhi High Court': 'Principal District & Sessions Court, Coimbatore',
            '••••••••': 'e2e-not-a-real-login',
        });
        const verifierLink = page.getByRole('link', { name: 'Integrity Verifier' });
        await expect(verifierLink).toBeVisible();
        await verifierLink.click();
        await page.waitForURL(/\/judge\/verify$/);

        await page.setInputFiles('input[type="file"]', EXHIBIT);

        await expect(page.getByRole('heading', { name: /Integrity Verified/ })).toBeVisible({ timeout: 20_000 });
        await expect(page.getByText(/matches ledger record #\d+/)).toBeVisible();
        // The verdict is a statement about the digest and nothing else: the copy the app refuses to
        // say is "secure", so the test refuses to accept it too.
        await expect(page.getByText(/verified secure/i)).toHaveCount(0);
    });
});
