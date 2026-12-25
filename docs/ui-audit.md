# UI audit and implementation plan

December 24, 2026, on `develop` at `ddf23da`. The findings describe the app before any of the plan was built.

The technical audit follows Impeccable's `audit` command. The visual review uses the taste skill (`design-taste-frontend`). That skill is written for landing pages, so its rules were only applied where they fit: mostly the home page.

**How it was checked:** all pages were read in source, then run as a production build on the throwaway services in `compose.test.yml`, with 12 sample items. Every main page was measured signed out or signed in at 1280, 390 and 320 px. "Measured" below means seen in the browser; "code" means read in the source only.

**Not checked:** a real phone, a screen reader, Safari or Firefox, and the PDF viewer (headless Chromium shows it blank).

## Result after all six phases: 18/20

Measured again on December 24, 2026, on `feat/search-engines`, in the same way and with the same sample items.

| Area | Before | After | What was measured |
|---|---|---|---|
| Accessibility | 3/4 | 3/4 | On 23 pages at 390 px: all text at 5.95:1 or better, field borders above 3:1, every field labelled, and a visible focus ring on everything Tab reaches. Not 4, because nobody has tried a screen reader |
| Performance | 2/4 | 4/4 | Layout shift at most 0.003 in 56 loads. 159 to 164 KB of JavaScript per page |
| Theming | 3/4 | 3/4 | All colours are tokens. Not 4, because the site is light only, on purpose |
| Responsive | 3/4 | 4/4 | No sideways scrolling at 320, 390 or 1280 px, or with text at 200% |
| Implementation integrity | 3/4 | 4/4 | Impeccable's detector finds nothing in the source or on the pages it checked |

All 14 findings below are fixed. The second audit found two more problems, also fixed: Google got the canonical address in the body, where it does not count, and on a 320 px phone a wide module broke the name in the middle of a word.

**What is left**

- Try the site on a real iPhone and Android phone, in Safari and Firefox, and with a screen reader.

Two P3 points from this second audit were fixed afterwards: links on a line of their own can be tapped 44 px high on touch screens, and links to the home page, the requests and the items show a picture.

## Score before: 14/20 (good)

| Area | Score | Main finding |
|---|---|---|
| Accessibility | 3/4 | The focus ring is nearly invisible on the black admin bar |
| Performance | 2/4 | The home page jumps while loading on phones |
| Theming | 3/4 | Tokens are used well; a few loose colours, and the 404 page turns black in dark mode |
| Responsive | 3/4 | No sideways scrolling anywhere, but quotes open off-screen on phones |
| Implementation integrity | 3/4 | A coherent look of its own; the 404 page is still the framework's default |

**Integrity verdict: pass.** The yellow panel, printed black, patch-cable blue and true-to-scale faceplates belong to this product. Impeccable's detector found nothing in the source and one advisory on five public pages: a single word on the last line of the "Have a manual we don't?" text on phones.

**Taste read:** a reference tool for synth owners, plain and printed in style. Variance 4, motion 1, density 5. Keep that direction; this needs targeted fixes, not a redesign.

## Findings

No P0 (blocking) problems. 4 P1, 7 P2, 3 P3.

### P1: fix before release

**1. Visitors meet a switched-off question box, and signing in loses their place**
- Where: `components/ask-form.tsx:41`, `components/auth-form.tsx:79`, `lib/session.ts` (`requireUser`)
- Measured: from an item page, "Sign in" leads back to the home page, not the item. Voting and opening `/upload` signed out use the same plain `/sign-in` link or redirect.
- Impact: the main action on the home page looks broken to a new visitor, and people must find their item again.
- Fix: let visitors ask three questions a day, then ask them to create an account and bring them back to where they were (decided December 24, 2026; see phase 3).

**2. On phones, tapping a page number seems to do nothing**
- Where: `app/answers/[id]/evidence.tsx:53`
- Measured at 390 x 844: the quote changed at 963 px, below the 844 px screen. The page did not move.
- Impact: checking the source is the point of the product, and phone users miss it.
- Fix: below `lg`, show the quote directly under the statement it supports.

**3. The page jumps while loading on phones**
- Where: `components/site-header.tsx:23`, `app/page.tsx:24` and `:29`
- Measured layout shift (good is under 0.1, poor is over 0.25): signed-in home 0.954 in 4 of 4 loads; signed-out home between 0 and 0.95; answer, review and upload pages 0.226 in some loads.
- Cause: the account links add a row to the header after it is drawn (108 to 152 px), and the catalog pushes the grey upload section down.
- Impact: people tap the wrong thing.
- Fix: a header of fixed height, and placeholders as tall as what replaces them.

**4. Three contrast failures (WCAG AA)**
- Focus ring on the black admin bar: 2.27:1, needs 3:1 (`app/globals.css:34`, `app/review/review-bar.tsx`). SC 1.4.11.
- Field borders on yellow in the request form: 2.74:1, needs 3:1 (`components/styles.ts:8`). SC 1.4.11.
- Placeholder text: 3.37:1, needs 4.5:1 (Tailwind's default). SC 1.4.3.
- Fix: a yellow ring inside the bar, black borders on yellow, and `text-muted` placeholders (6.6:1).

### P2: fix in the next pass

**5. The 404 page is the framework's default.** Measured: it has no link onward, and in dark mode it turns the whole page black. There is no `error.tsx` either, so an unexpected failure also gets a default page. Withdrawn items and old links end up here.

**6. The phone header takes three rows.** Measured: 152 px when signed in, 18% of a 844 px screen. On `/review` the admin bar adds about 165 px more.

**7. Unsaved spec corrections disappear.** `app/review/specs/specs-editor.tsx:20`. Measured: change a value, open another manual, go back, and the old value is there. No warning.

**8. On phones, admins scroll past everything to decide.** `app/review/page.tsx:66`, `app/review/specs/page.tsx:47`. Measured: the list and a PDF frame of 70 to 75% of the screen come before the form.

**9. "Show more" replaces the list.** `app/review/page.tsx:89`. Code: it opens the next 50 uploads without the first 50, and there is no way back except the browser's.

**10. A pending answer must be reloaded by hand.** `app/answers/[id]/page.tsx:114`. Code: the page says "Reload the page" instead of checking by itself.

**11. Shared links and search engines get almost nothing.** Measured: item pages have the generic description, no Open Graph tags and no canonical address; `robots.txt` and `sitemap.xml` are 404. These are the public pages people would share.

### P3: polish

**12. The large blank faceplate looks like an image that failed to load.** `app/items/[id]/page.tsx:86`. Its width is real information, but nothing says so. Print the width under it.

**13. Small targets on phones.** Page buttons in answers are 28 px high. That passes AA (24 px) but is tight for a thumb.

**14. Leftovers.** `#f3f3f2` is written out 5 times, `#7c8087` and `#8b8f96` once each, and `text-[15px]` 16 times. Five starter SVGs in `public/` are unused. The sign-in page offers "Create account" even when the site is invite-only; opening sign-up in phase 3 settles that.

## What works: keep it

- No sideways scrolling at 320 px, or at 640 px with text at 200%.
- Real labels, headings, table headers, status messages and `aria-current` throughout.
- Forms keep what people typed after an error, and work before scripts load.
- Error and empty messages say what happened and what to do next.
- One accent colour for actions, one corner radius for controls, no decorative motion, no filler copy.
- About 155 to 161 KB of JavaScript per page. No image or animation libraries.

## Taste rules not followed, on purpose

- **Dark mode:** `CLAUDE.md` says the site is light only.
- **Photos on every page:** product photos raise rights questions, and the faceplate is a better fit.
- **Scroll animation:** it would slow down a lookup tool.
- **No ruled spec tables:** these are real tables that people compare line by line.

## Implementation plan

Each phase is one branch from `develop` and can ship alone. Only phase 3 changes the AI service and the database. Read the matching guide in `web/node_modules/next/dist/docs/` before each Next.js change.

### Phase 1: contrast, tokens and error pages (small)

Findings 4, 5, 14.

**Built on `feat/ui-foundations`, December 24, 2026.** Measured afterwards: focus ring on black 12.26:1, field borders on yellow 12.26:1, placeholders 6.6:1.

1. `app/globals.css`: add tokens `surface` (`#f3f3f2`), `control` (`#7c8087`) and `control-dark` (`#8b8f96`), a 15 px text size, and a base placeholder colour of `muted`. Replace the loose values.
2. Make the focus ring colour a variable. Set it to `panel` on the review bar.
3. `components/styles.ts`: add a field style for yellow areas with a black border. Use it in the request form.
4. Add `app/not-found.tsx` and `app/error.tsx` in the site's style, with links to Browse and Requests, and a retry on the error page. Add `global-error.tsx` for failures in the layout.
5. Remove the five starter SVGs.

**Done when:** the ring and field borders reach 3:1, placeholders reach 4.5:1, and the 404 page stays light in dark mode. `answers.spec.ts` looks for "This page could not be found", so keep that text or update the test.

### Phase 2: a steady header and loading states (medium)

Findings 3, 6.

**Built on `feat/steady-loading`, December 24, 2026.** Measured afterwards, 4 loads each: layout shift 0 on every page at 390 px and at most 0.002 at 1280 px. The phone header is 64 px. One change on desktop: Browse and Requests now sit next to the name, so they do not move when the account links arrive.

1. `components/site-header.tsx`: on phones, one row with the name and a Menu button. Use a native `<details>` or `popover`, so it works before scripts load. Desktop stays as it is.
2. Reserve the space of the account links while they load.
3. `app/page.tsx`: make the question placeholder the height of the real form, and the catalog placeholder at least a screen tall, so the upload section starts below the fold.
4. Do the same on the answer, review and upload pages.

**Done when:** layout shift is under 0.1 in 4 of 4 loads at 390 px, signed in and out, and the phone header is one row. Add an e2e check for the shift.

### Phase 3: three questions a day for visitors, with bot protection (large)

Finding 1.

**Built on `feat/visitor-questions`, December 24, 2026.** What differs from the steps below:

- The hashed address is a column on `answers`, not a table of its own. The worker erases it after a day.
- The page to return to is kept in the browser with the question, so the confirmation email holds neither. A link opened in another browser leads to the home page.
- The page about privacy is `/privacy`. Its wording still has to be checked by the owner.
- Before release: create the Turnstile widget, set its two keys, and check the limits of its free plan.

**What a visitor sees:** the box works at once. After each answer a line says how many free questions are left today. The fourth attempt keeps the question and asks for an account, or to come back later. Once signed in, the person is back on the same page with the question filled in, and presses Ask.

**Rules**

| Rule | Value | Why |
|---|---|---|
| Free questions per browser | 3 in any 24 hours | Decided December 24, 2026. Counted like the 30 for accounts |
| Failed answers | Do not count, up to 6 attempts | The same idea as for accounts |
| Per network address | 10 in 24 hours | Clearing cookies gives a new browser identity; this stops that from being endless. Several people behind one address can still try it |
| All visitors together | $0.25 in 24 hours, inside `DAILY_LIMIT_USD` | Bots can never use up the answers of people with accounts. About 300 questions at today's cost |

The values other than 3 are proposals. No limit without an account is exact: someone who changes both browser and network gets three more that day. The shared budget is what limits the damage.

**Bot protection:** Cloudflare Turnstile, checked on the server before every visitor question. It works on sites that do not run through Cloudflare, and most people should see no puzzle. Signed-in people never load it.

**Sign-up opens to everyone** (decided December 24, 2026). Set `OPEN_SIGN_UP=true` for the web service in `.railway/railway.ts`, in the same release as this phase and not before: the sign-up form needs Turnstile first, because each new account gets 30 questions a day. Email confirmation and the limit of 10 sign-ups an hour per address stay. Invitations keep working. Change the check in `docs/deployment.md` that expects `/sign-up` to say it is invite-only.

Steps:

1. **Database.** Add an expense kind `visitor_answer`, and a table that counts visitor questions by hashed address. Write the CHECK change by hand; autogenerate does not see it.
2. **AI service, `auth.py`.** Accept a `visitor` token only through a new dependency, used by asking, reading and rating answers. Do not add `visitor` to the roles of `User`: every signed-in route, uploads included, would then accept visitors.
3. **AI service, `answers.py` and `spending.py`.** Check all four rules in `reserve_question`, under locks, before anything is spent. New error codes: `visitor_limit`, `visitor_busy` (address or shared budget).
4. **Web, identity.** A random visitor id in a signed, `HttpOnly`, `Secure`, `SameSite=Lax` cookie, set with the first question. The address comes from `x-real-ip` and is sent only as a keyed hash (IPv6 by its /64 block). Delete the hashes after a day.
5. **Web, Turnstile.** Check the token with Cloudflare on the server, including its host name and an `ask` action. Tokens last five minutes and work once, so get a new one after every attempt. If the check fails or Cloudflare cannot be reached, nothing is asked and the visitor is offered sign-in.
6. **Settings.** `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` in `web/.env.example`, `.railway/railway.ts` and `docs/deployment.md`. Without them, visitors must sign in, so a missing key never opens the site to bots.
7. **Return after sign-in.** Add `lib/next-path.ts` with tests: accept only paths on this site, or sign-in becomes an open redirect. Use it for asking, voting, uploading and opening an answer, and through the email confirmation link.
8. **Keep the question in the browser's storage**, not in the address or the confirmation email. Otherwise anyone could send their own text to someone else's address.
9. **Old answers.** Keep them under the visitor id, and let the same browser open them after signing in. Moving them to the account would reset that day's count.
10. **Privacy.** Say on the site that Turnstile is used and that a cookie and a hashed address enforce the limit. Have the wording checked before release.
11. Update `CLAUDE.md`: asking no longer needs an account.

**Done when:**

- Three questions work without an account. A fourth within 24 hours is refused by the AI service itself, not only by the page.
- Four questions sent at the same moment still give three answers.
- A missing, reused or failed Turnstile token costs nothing.
- A visitor token is refused by uploads, votes and every admin route.
- With the visitor budget used up, signed-in people can still ask.
- Without an invitation, a new visitor can go from the fourth question through sign-up and email back to that question.

The e2e tests need a local stand-in for Cloudflare. `answers.spec.ts` now expects the box to be disabled and must change.

### Phase 4: checking answers (small)

Findings 2, 10, 13.

**Built on `feat/check-answers`, December 24, 2026.** Tapping a page number keeps it in place while the quote opens below it. A pending answer is looked for every 3 seconds until the question is a minute old.

1. `evidence.tsx`: below `lg`, show the quote under its statement. Keep the side column on desktop, and make sure only one copy is announced.
2. Make page buttons 44 px high on touch screens.
3. Refresh a pending answer every few seconds, and stop after a minute with the current "ask again" text.

**Done when:** at 390 px the quote is visible after a tap, and a pending answer appears without a reload.

### Phase 5: admin review (medium)

Findings 7, 8, 9.

**Built on `feat/admin-review`, December 24, 2026.** A draft is dropped when the specs it was made from have changed, so it never overwrites someone else's correction unnoticed. The list of requests folds on phones too.

1. `specs-editor.tsx`: keep the draft in `sessionStorage` by document and state. Restore it with a short note and a "Discard changes" button. Clear it after saving.
2. On phones, collapse the list to the current entry, and put a link to the PDF above the form in place of the tall frame. Desktop keeps its columns.
3. Rename "Show more" to "Next 50" and add "Back to the first 50".

**Done when:** a changed value survives opening another manual and going back, and the decision form starts within the first two screens at 390 px.

### Phase 6: sharing and finishing (small)

Findings 11, 12.

**Built on `feat/search-engines`, December 24, 2026.** `robots.txt`, the sitemap and the addresses in item pages are made per request, because the address of the site is not known in the build. If the catalog is down, the sitemap answers with an error instead of an empty list.

1. Item pages: a description from the item's maker, name, kind and checked specs, plus Open Graph tags and a canonical address. Never use unchecked drafts.
2. Add `robots.ts` and `sitemap.ts` from the public catalog. Leave out `/review`, `/answers`, `/upload` and the account pages.
3. Item page: print the width under the faceplate, for example "20 HP".
4. Run the whole audit again.

**Done when:** a shared item link shows its name and description, and the audit scores at least 18/20.

### Checks for every phase

Run in `web/`: `pnpm lint`, `pnpm exec tsc --noEmit`, `pnpm test`, `pnpm build` and `pnpm test:e2e`. For phase 3, also run `uv run pytest` in `ai/` with `TEST_DATABASE_URL` set, and the integration test. Look at the changed pages at 1280, 390 and 320 px, and use them once with only the keyboard.
