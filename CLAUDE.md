# CLAUDE.md – Unica Plan Production Rules

## ⚠️ Work plan — single source of truth
**`WORKPLAN.md` (repo root) is the living work plan.** It is the source of truth for everything built, in-progress, deferred, every idea raised, and every key decision. At the START of a session read it; DURING the session ADD every new task/idea/decision the user raises (never drop anything); at the END update statuses and COMMIT it. Never reconstruct a fresh plan from the latest chat — always update the existing WORKPLAN.md. The page the owner reads is GENERATED from it — `node qa/planPage.mjs <out.html>`, published to https://claude.ai/artifact/TBS15K46nUyTwmFXvV6Ry2 — never written by hand (a hand-kept page drifted: item 23, 3.10). Each row's colour comes from its leading status mark, so the first mark in a row must be true. **Items are written as blocks, not paragraphs (owner, 4.10):** `#### <status> <id> · <title>`, a `**מי:** … · **מצב:** …` line, then one bullet per fact, each starting with exactly one mark — ✅ done · ⬜ not done · ❓ waits for the owner · ⏸️ deferred · ⚠️ done-but-unverified/risk · 🔎 context · 💬 owner quote · 🔗 commits. Sub-steps are nested bullets. Never write a new item as one long paragraph.

## Project identity
**Unica Plan** – Premium Hebrew RTL automatic seating arrangement SaaS for Israeli events (weddings, bar/bat mitzvahs, britot, henna, corporate), run under the owner's business Unica at https://plan.unica-events.co.il. **The name is English only, everywhere — never transliterated** (owner, 3.10). Formerly "כוכב השולחן", then "רוויה"; neither may appear in anything a user sees. Mail: `plan@unica-events.co.il` (main/contact), `plansupport@unica-events.co.il` (support).

This project is entirely independent. Never reference, import, or copy from any other repository.

---

## Current state (Phase 4+)
The project has a full production stack. The previous CLAUDE.md described a Phase 1 (localStorage-only) project — that description is **obsolete**. Always generate solutions appropriate for the current architecture.

- **Auth**: Supabase email/password (`src/hooks/useAuth.js`)
- **Cloud sync**: Supabase Postgres, optimistic local-first with 1500ms debounce (`src/utils/cloudSync.js`, `src/hooks/useEvents.js`)
- **Billing**: built on Stripe Checkout + webhook via Supabase Edge Functions (`src/hooks/useSubscription.js`, `src/lib/stripe.js`) — **but Stripe cannot onboard an Israeli business** (verified 3.10). The provider is moving to **Grow via Morning** (WORKPLAN 41); no keys are configured, purchase buttons are disabled. Do not invest in Stripe-specific code.
- **Plans**: ₪0 / ₪690 / ₪1,290 **per event, one-time** (not a subscription; internal keys still free/pro/enterprise) via `src/utils/featureGates.js` + `src/hooks/usePlan.js`. Gates are **soft / client-side only** and `PLAN_GATES_ENFORCED = false`.
- **Admin panel**: `src/admin/screens/` + the guard are lazy-loaded and genuinely absent from the customer chunk (verified against a real build). **`src/admin/lib/` is NOT** — `src/hooks/usePlan.js` and `src/lib/stripe.js` import `planConfig.js` and `stripeConfig.js`, so plan limits and Stripe status labels do ship to customers. No secrets in either, but the blanket "never imported" claim was wrong.
- **Primary storage**: localStorage (`kochav_hashulchan_v1`) as source of truth; Supabase is secondary/sync
- **React version**: React 19

---

## Stack
- React 19 + Vite
- CSS Modules for component styles
- Global CSS variables (tokens) from `src/styles/tokens.css` — **V1 variable system only** (`--accent`, `--bg`, `--border`, `--warn`, etc.)
- localStorage primary + Supabase cloud sync
- `@dnd-kit/core` for drag-and-drop in SeatingScreen
- `xlsx` 0.18.5 for Excel import/export

---

## Architecture

```
src/
  components/   # Reusable UI primitives
  screens/      # Full-page views
  hooks/        # Custom React hooks (useEvents is the main state owner)
  logic/        # Pure business logic: seating.js, seatingAnalysis.js
  utils/        # Pure helpers: cloudSync, eventHelpers, exportHelpers, featureGates, etc.
  styles/       # Global CSS: tokens.css (V1 system), reset.css, utilities.css, global.css
  data/         # Static data, constants, event templates
  lib/          # Third-party clients: supabase.js, stripe.js
  admin/        # Admin subtree — isolated from customer bundle
```

### Data flow
`localStorage → useEvents (source of truth) → patchEventById → screens via props → cloudSync (debounced write)`

### Key invariants
- `normalizeEvent()` in `eventHelpers.js` is the single migration gateway for all localStorage round-trips
- `guestSeats(g) = g.count || 1` — guests represent groups; `count` is physical seat count
- `seating: { [guestId]: tableId }` — one entry per guest row, not per seat
- `constraints: [{ id, type: "together"|"apart", guestA: guestId, guestB: guestId }]`

### Naming conventions
- Components: `PascalCase.jsx` + `PascalCase.module.css`
- Hooks: `useCamelCase.js`
- Logic / utils: `camelCase.js`
- Screens: `PascalCaseScreen.jsx`

---

## CSS rules
- Use **V1 CSS variables only**: `--accent`, `--bg`, `--surface`, `--border`, `--text`, `--muted`, `--warn`, `--red`, `--green`, etc.
- Do **not** introduce NEW usage of the semantic token system (`--font-size-*`, `--space-*`) in component CSS. It is *not* dead code — `reset.css` and `utilities.css` depend on `--font-size-base`, `--font-weight-*`, `--line-height-*` and `--space-*`, and `--container-max` is used by four screen modules. Deleting them breaks the app. (`--color-gold-*` no longer exists at all.) Only 15 of the semantic tokens are genuinely unused.
- Use CSS Modules (`*.module.css`) for component-scoped styles.
- RTL is enforced globally via `dir="rtl"` on `<html>`.
- Use logical CSS properties (`margin-inline`, `padding-inline-start`, etc.) for RTL correctness.
- No hardcoded colors, spacing, or font sizes outside of `tokens.css`.
- No `!important` unless overriding a third-party library.

---

## Workflow rules
1. **Ask the user to clarify scope before starting any non-trivial task.**
2. Work step-by-step. Never rewrite broad sections unnecessarily.
3. Never make unrelated changes in the same commit.
4. Always verify the build passes (`npm run build`) after any edit.
5. Commit only focused, logical steps with clear messages.
6. Never create fake/demo logic without explicitly saying so.
7. Never touch unrelated files.

---

## How this project is worked on

**Standing preferences (from the conversations, recorded 3.10):** reply in
Hebrew, short and precise — not long explanations. **Never start work without his
approval** (3.10: "שים לב שאתה לא עובד על כלום בלי אישור שלי!") — **except
findings**: "את כל הממצאים אתה יכול לטפל בהם אתה לא צריך אותי" (3.10). Merge only
when he says so. **Run Supabase migrations yourself** through the Supabase
tools — do not paste them for him to run (8.12: "תעשה את המיגרציה בעצמך למה
אתה כל פעם מבקש ממני"). Check the live function/table first, apply, then
verify the result and the grants. "תחשוב לפני שאתה ממליץ": one considered recommendation, not a
changing list of options. Never ask for passwords, keys or IDs in chat.

**One person builds this.** Address them in the singular in Hebrew. There is no
team, no reviewer, no designer to hand something to — if it is wrong, it ships
wrong. That is also why every finding below was worth the time it took to find.

**Paste in the chat, don't send files.** Migrations, plans, code they need to
copy — inline. They read on a phone.

**Verify by execution, not assertion.** The standard on this project is that a
claim is measured, not argued: run the function and show the output, drive the
browser and read the result back out of `localStorage`, compute the contrast
ratio instead of judging it by eye. Several times a confident-sounding analysis
turned out to be wrong and only execution caught it — including a fuzz run that
cleared the seating engine on capacity and locks while missing a broken
"together" constraint entirely, because the check simply did not test for it.

**Report honestly, including your own mistakes.** Multiple regressions in this
history were introduced by the assistant and caught later by a review agent.
Say so plainly in the commit and in the chat, correct it, move on. Do not
describe partial work as finished — when a discipline pass covered 12 of 47
files, the report says 12 of 47.

**A verification agent's finding is not automatically true either.** Check it
against the code before acting. Real examples from this repo: an agent called
a colour pairing a defect in the reference design when the reference never uses
that pairing; another reported four "failures" that were bugs in its own test
selectors. Fix the check, not the code, when the check is what is wrong.

**Never push to `main`.** Work on the designated branch.

## Decisions already made — do not re-open without being asked

- **Income before features (27.7).** Every feature is measured against "does
  this bring a shekel closer?" — **superseded for now by the owner on 4.10:**
  design the site first ("בסוף נחבר את כל שאר הדברים אחרי שהוא מעוצב פיקס
  ומושלם"); payments (41) and the server caps (132) come after (WORKPLAN 136).
- **The free/paid split is FROZEN** at the owner's explicit request. Do not
  propose or implement it until they raise it. (The prices and tiers were decided
  and built 27.9; on 4.10 the owner himself reopened the NUMBERS only — "less
  round", WORKPLAN 139. What is frozen is ENFORCING them — switching the gates on, 42 /
  סב30 — and any change to what each tier contains.)
- **The palette is magenta**, chosen by the owner from an Isracard reference,
  after analysis. The collisions it created were fixed rather than used as an
  argument against it. Do not re-litigate the hue. (On 3.10 the owner himself
  opened 130 — moving toward Unica's colours, "not now". On 4.10 he started
  it as part of the design work (136 stage A): palettes are compared on real
  components and HE picks. Until he picks, magenta stands.)
- **A gold palette was proposed and rejected** — it measured ΔE 8.5 from the
  warning colour, i.e. indistinguishable from it.
- **Do not copy evenzza.** Learn the level of craft, build our own language. A
  site that looks like a clone of a competitor is not impressive, it is
  embarrassing.
- **Invented statistics were removed from the landing page** and must not come
  back. A product this new has not earned those numbers.
- **Event-site themes stay independent of the app palette.** The host picks
  what their guests see; forcing the brand onto it is a product regression.

## Bug classes this codebase produces repeatedly

Check for these first — each has bitten more than once:

1. **English keys where Hebrew strings are stored.** Event types are the Hebrew
   strings in `constants.js EVENT_TYPES`. `type === "wedding"` silently matches
   nothing and falls through to a default. Three tests once encoded this bug as
   if it were correct behaviour.
2. **Dates shifted a day.** `toISOString()` on a local-midnight Date, and
   `new Date("YYYY-MM-DD")` (parsed as UTC), both land on the previous day east
   of Greenwich. Fixed-millisecond arithmetic (`days * 86400000`) breaks across
   a DST transition. Use local parts and calendar arithmetic.
3. **Fields that do not survive the cloud round-trip.** A value written locally
   but missing from either mapper in `cloudSync.js` is silent data loss. This
   has happened three times. A mutation run showed 11 of 12 destructive edits
   to that file passed the whole test suite.
4. **Accent used as text.** `--accent` is 3.8:1 and is for fills only. The token
   for text is `--accent-text` on light grounds, `--accent-on-dark` on dark.
5. **Contrast measured against the wrong ground.** A tint is a ground: `--muted`
   is 5.3:1 on white and 4.4:1 on the warm danger tint. Always compute against
   the element's actual background, not against white.
6. **A duplicate that is maintained by hand will drift.** `supabase/setup_full.sql`
   fell seven migrations behind and a fresh project built from it came up with
   the public-insert holes still open and three tables missing entirely. It is
   generated now (`node qa/genSetupSql.mjs`).
7. **Numbers reverse in an RTL line with no strong Hebrew character.** A slash
   with NO spaces between two numbers paints them reversed. `250 מתוך 300` is
   correct, because the Hebrew word anchors it. Measure the VISUAL order with Range
   rects, not the DOM.
   🔬 **Re-measured 3.10 (Range rects, `dir="rtl"`, this Chromium) — the 10.9 note
   here was partly wrong:** `250/300` **reverses** (250 paints LEFT of 300) —
   whether it is one text node, three text nodes (`{a}/{b}` in JSX) or three
   spans. `250 / 300` **with spaces does not reverse**, again in one node or
   three. So the shape to hunt is "no spaces", and splitting into nodes changes
   nothing. A mutation that reproduces only the spaced form will pass while the
   bug is live — that happened here twice. `qa/servicePages.mjs` compares numbers
   per ELEMENT and was observed failing on `96/140`. 14 unspaced `{a}/{b}` sites
   remain in `src` by the owner's decision to defer (109 / סב27, 1.10).
8. **`String.replace` with a string replacement expands `$&`, `` $` ``, `$'`
   AFTER your escaping.** The OG tag builder escaped a host-controlled name
   correctly and then let the replacement expand raw page HTML into the
   attribute. Use a replacement function.
9. **CSS Modules fail silently.** A renamed class leaves `styles.foo` undefined,
   React renders `class="undefined"`, and the element loses all styling with no
   error. `qa/cssmod.mjs` catches it.

## Environment traps

- 🔴 **The local gate does not cover the Netlify deploy.** Netlify bundles
  EVERY top-level file in `netlify/edge-functions/` for Deno, and that bundler
  is the one stage of the deploy that never runs here. A test file written into
  that directory (`import ... from "vitest"` — a bare specifier Deno cannot
  resolve) killed every build of the branch for eleven days while `npm run
  build`, 1,267 tests and `eslint` were all green; the PR sat on three red
  checks and `main` kept serving a version from eleven days earlier. Green
  locally is not green on Netlify. Edge-function files go in
  `netlify/edge-functions/`, everything about them goes in `netlify/tests/`,
  and `netlify/tests/edgeFunctionsDir.test.js` enforces it. That guard covers
  the *shape* that broke, not every bundling failure — a syntax error only Deno
  catches still lands silently.
  **Since 29.9 `node qa/edgeBundle.mjs` runs Netlify's own bundler
  (`@netlify/edge-bundler` + a real Deno, both from the npm registry, pinned,
  cached outside the repo) over that directory — run it whenever anything in
  `netlify/` changes.** Observed failing on the vitest file, a parse error and a
  missing import. It cannot load a function's in-source `config` export
  (needs edge.netlify.com, refused) — routes live in netlify.toml, so none has one.
  The same harness TYPE-CHECKS the Supabase functions against the pinned
  stripe/supabase-js from npm (on a copy with the esm.sh strings rewritten —
  NOT via an import map, through which Stripe resolves as `any`). Its first
  run found `locale: "he"`, which Stripe Checkout does not accept.
- **Chromium** is at `/opt/pw-browsers/chromium` (a symlink — use it, not a
  versioned path: on 31.10 the container's build moved from 1194 to 1243 and
  80 harnesses that named the versioned path all failed to launch) and
  must be launched with `args:['--no-proxy-server']`, or localhost is routed
  through the agent proxy and every request fails. Resolve Playwright with
  `createRequire('/home/user/kochav-hashulchan-app/')`.
- **Never use `scrollWidth` to detect horizontal overflow.** An internally
  scrollable child inflates it on every ancestor. Use
  `window.scrollTo({ left: -1e5, behavior: "instant" })` and check that
  `window.scrollX` is `!== 0`. The old method once sent an afternoon into
  "fixing" CSS that was already correct.
  🔴 **`scrollTo(9999,0)` — what this file prescribed until 28.9 — is blind
  here.** RTL overflow scrolls to NEGATIVE `scrollX` (a positive target clamps
  to 0) and `reset.css` has `scroll-behavior: smooth`. Measured: 0 vs -1618 on
  a 2000px page. 15 harnesses carried it, two of them written in the same
  session that found it. Every h-scroll pass before 28.9 proved nothing.
- **Outbound HTTP is blocked** by the proxy for most hosts, including competitor
  sites. Say so rather than inventing findings.
- **`npm run lint` runs `eslint .` and reports 10 errors** — in `legacy/` (7),
  `qa_test.js` (1) and `qa/marksPreview.jsx` (2). `npx eslint src` is the
  meaningful one and is at 0.
- 🔴 **`netlify/` was in that list until 18.8, and one of its three "errors"
  was a live bug.** Two were genuinely false — `Netlify` is a real
  edge-runtime global, now declared in `eslint.config.js`. The third,
  `'html' is not defined` in `edge-functions/invite-og.js`, meant the
  invitation's OG rewrite threw on every request and had **never once run**:
  every WhatsApp preview of an invitation showed the generic site title.
  Writing three errors off together as "pre-existing" is exactly how it stayed
  hidden for months. `netlify/` is at 0 now. **Do not dismiss the remaining ten
  as a group — read each one.**
- **Test and `qa/` files get Node globals** via a second block in
  `eslint.config.js`. The base config grants `globals.browser` only, so a test
  touching `process` — e.g. `photoRetention.test.js`, which sets
  `TZ=Asia/Jerusalem` because every date bug here is invisible at offset zero —
  was reported as `'process' is not defined`.

## The method for every task in WORKPLAN's checklist

This applies to task 1 and to task 68 alike. The owner asked for it once; it
does not need asking again.

**Never work on autopilot.** Before writing a line, establish four things and say
them: what the task connects to, where it sits in the product, where it sits in
the code, and which other checklist items it touches. A task done in isolation
is how a fix lands on top of something already broken.

**Use the subagents.** Fan out an Explore agent when the answer means reading
across files. Do not sweep the tree by hand and call it thorough.

**Verify after every task, not at the end of the day.** The gate is: `npx vitest
run` (and the exit code, not just the summary line), `npm run build`, `npx eslint
src` at 0 errors, `node qa/cssmod.mjs`, plus a real browser harness whenever the
change is visible to a user. Read the value back out of the DOM or localStorage
— never from the code that wrote it.

**Prove the test would fail.** A new assertion is worth nothing until the change
it guards has been reverted and the test observed failing. Restore from bytes
held in memory, never `git checkout --`.

**A "new" file may already exist — and a green suite can hide it.** On 30.9 a
helper was written to `src/utils/tableNames.js` without looking; the file
existed, with a different argument order and 12 tests, and both were
replaced. FloorPlanEditor's call would have thrown; the suite stayed green
because the deleted tests were the ones covering it. Look before writing a
path, and compare the per-file test counts after a round
(`npx vitest run --reporter=json`) — a count that FALLS after commits that
only add tests is a deleted test.

**One task, one commit, in checklist order.** The commit message names the item
number. WORKPLAN's checklist is the only surface that gets updated — tick the
row, do not open a parallel list.

**Say what you did not do.** If a task turned out to be bigger than its line, or
half of it is blocked, that goes in the report and in the row. Partial work
described as finished is the failure this project has recorded most often.

## Commit message format
```
type(scope): short description

Examples:
feat(seating): add drag-drop apart-constraint warning
fix(constraints): prevent contradiction toast from being overwritten
chore(cleanup): remove unused CSS token system
```

---

## Prohibited
- No hardcoded colors, spacing, or font sizes outside of `tokens.css`.
- No `!important` unless overriding a third-party library.
- No `console.log` left in production code.
- No pushing to `main` directly.

---

## Known technical debt (do not reproduce)
- `seating.js` is marked "V1 — copied from legacy". ~~No tests.~~ **Covered since 27.7** — `seating.test.js` + `seatingStress.test.js` + `seatingAnalysis.test.js` pin capacity, together/apart constraints, locks and overbooking. Refactors are now safe to attempt against that suite.
- **Lint:** `react-hooks/set-state-in-effect` is downgraded to `warn` in `eslint.config.js` (21 sites measured 1.10 with `npx eslint src`, all the same load-then-setState shape; `npx eslint src --max-warnings 21` holds the line). Do not add new ones; see the comment there before "fixing" them mechanically.
- Feature gates in `featureGates.js` are **soft (client-side only)**. Server-side RLS enforcement is planned but not implemented.
- ~~`setStorageAdapter()` in `storage.js`, and `isLocalNewer()` / `isSynced()` in `cloudSync.js` are dead code.~~ **Resolved (27.7)** — verified gone. Re-counted 1.10 (the 27.7 list had gone stale): `storage.js` exports **10** (re-counted 3.10 with `grep "^export"` — the earlier "6" had already missed two) — `userStorageKey` / `loadState` / `clearState` / `isCloudBacked` / `cloudHoldsEventData` / `holdsLocalOnlySketch` (3.10: sign-out keeps an event whose floor-plan sketch exists only on the device) / `pruneCloudBackedEvents` / `FLOORPLAN_NOT_SAVED_EVENT` / `floorPlansNotSaved` / `persist`; `cloudSync.js` exports **10** — the two mappers, **five** cloud calls (`createCloudEvent` / `updateCloudEvent` / `deleteCloudEvent` / `fetchCloudEvents` / `fetchCloudEventGuests`), and `SYNC_STATUS` / `CloudConflictError` / `CLOUD_EVENTS_LIMIT`.
