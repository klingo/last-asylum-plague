# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Klingo's Companion (Last Asylum: Plague)

A static webapp that values items, packages and exchange-shop offers from `data/pack_data.json` and `data/events.json` (mobile game
"Last Asylum: Plague"), computed live in the browser, deployed to GitHub Pages.

## Scope Discipline

- Prefer the smallest change that solves the stated problem. Do not add new schema sections, sync scripts, npm
  commands, or lint-staged wiring unless asked.
- A bigger change leaves no technical debt behind. Remove what it makes dead (functions, exports, imports, CSS rules,
  state, i18n keys, tests), merge what it duplicates, follow the established patterns of the surrounding code, and
  update the header comments and docs it affects. The codebase must be in a well-maintained state afterwards. That
  cleanup is part of the change, not a separate refactor.
- If you think a larger refactor is warranted, describe it in one paragraph and wait for approval before editing
  files.
- When the user proposes a data-structure design, implement it as described. Raise concerns once, then defer to
  the user's decision.

## Git Safety

- NEVER commit, create branches, push to remote, or open PRs unless explicitly asked. Leave changes in the working
  tree.
- Never downgrade dependency or GitHub Action versions to "fix" a problem. If a version looks wrong, ask first.

## Conventions

- `data/pack_data.json` and `data/events.json` are auto-processed on commit (husky + lint-staged): sort → update-last-updated
  (each file its own `metadata.last_updated`; the nav shows pack_data's) → prettier.
- Don't hardcode item points in `pack_data.json`; worth comes from the deal % fit and the user's priorities. Fix a
  bad value with better data (contents, deal %, `crafted_from`, `value_equivalent`, ...).
- Any change, addition or removal in `webapp/src/i18n/en.json` must be mirrored in `de.json` in the same change
  (translate it yourself; same keys and order, `{placeholders}` unchanged).
- Never translate `name.de` in `data/pack_data.json` or `data/events.json` yourself: those are taken manually from the game, not guessed.
  Leave them blank (`npm run i18n:missing` lists them).
- Where texts live: names of the data's entities (items, packages, events, shops, tracks, heroes) in
  `pack_data.json` and `events.json` as `name: { en, de }` (`en` required; a choice pool's optional `names` array holds those of its options, one per `choices` entry), and an event's or an item's (regular or choice) optional short `description: { en, de }`;
  UI texts and the labels of the data's codes (`category.*`, `sourceType.*`, `weekday.*`, `gear.class.*`,
  `gear.faction.*`, looked up with `enumLabel(group, code)`) in `en.json` / `de.json`. A new category or other code
  needs its label in both (`i18n:missing` and `verify-data` list missing ones). A translation is plain text. A
  `t()` text goes into markup only through `tHtml(key, vars)` (it escapes the text, inserts `vars` as given, so they must
  be markup-safe already; it works without `vars`), or into an attribute through `escapeAttr(t(...))`. Never a raw
  `${t(...)}` in a template or `escapeHtml(t(...))`; `t()` stays for plain text (`textContent`, tooltip text). A new language: its
  dictionary in `LOCALES` (`ui/i18n.js`) and its key in the schema's `localizedString`.
- Gold is reserved for Banknote amounts (`banknotesHtml`); diamonds are blue, other numbers plain.
- Never put a `url()` into a CSS custom property (`--x: url(...)`): a relative URL there is resolved against the
  stylesheet, not the page, so it works in the dev server (base `/`) and breaks in the build (base `./`). Use an inline
  `background-image` on an element, or an `<img>`.

## Formatting Conventions

- Numbers in tables: thousand separators, right-aligned, consistent decimal padding.
- One number style in every language (`format.js`): apostrophe thousands, point decimals (20'000, 1.423, 2.6 ★).
  Dates are localized.
- Runs and other moments are shown in the user's local time (`formatRunRange`, `formatMoment`, `formatDate`), the
  Calendar's charts on local days; game days (starting at the 02:00 UTC reset) stay internal, for the logic only.
- Grid columns that only matter on wide screens are marked `wide` (`ui/grid.js`); phones (≤ 640 px) drop them.
- Item/package names on ranking pages include the tier suffix.

## Commands

```bash
npm run verify-data                                          # validate data/pack_data.json + events.json (schema, references, item worth, pack worth vs deal %, code labels)
npm run lint                                                  # eslint .
npm run format:check                                          # prettier --check (npm run format fixes); CI runs it with lint
npm test                                                      # node:test: unit tests + golden files (test/)
npm run test:coverage                                         # the same with Node's coverage of core/, ui/, scripts/, worker/; fails below 90 % lines / 85 % branches / 90 % functions
UPDATE_GOLDEN=1 npm test                                      # rewrite test/golden/*.json (only for an intended change)
npm run webapp:dev                                            # vite dev server (imports data/pack_data.json and events.json directly)
npm run webapp:build                                          # vite build -> webapp/dist
npm run webapp:preview                                        # serve the built webapp/dist
npm run i18n:missing -- [lang] [--keys-only] [--data-only]     # missing translations (UI texts, code labels, data names)
npm run record-run -- <ids...> [START] <DAYS> | --show [ids]  # record when events / passes / tracks run
```

Tests (`test/`, run in CI before deploying) mirror the source: `test/core/<module>.test.js`, `test/ui/` (the ui modules
run in Node on the stand-in browser of `test/ui/env.js`), `test/scripts/`, `test/worker/` (the sync worker on an in-memory
SQLite standing in for D1, `test/worker/d1.js`; `test/ui/sync.test.js` runs the client against that same worker code);
`test/helpers.js` has the fixture, HiGHS and
fit setup, the schedule's game days and `near`. They are unit tests on small inline data plus golden tests that pin the fit,
the weekly plan, Compare, Item Sources and the gear path order on a frozen copy of the data
(`test/fixtures/pack_data.json` and `events.json`). A data change doesn't touch them; a model change that moves a number fails them.
If that is intended, explain the diff, then run `UPDATE_GOLDEN=1 npm test`. HiGHS breaks ties by row order, so
reordering the model's rows can swap one equally good shopping list for another (same points, other packs).
CI runs `test:coverage` (the table goes to the job summary, `coverage/lcov.info` is an artifact). Node lists only the
files a test imports, so the DOM-bound ui modules and `pages/` don't show; raise the thresholds in `package.json` when
the coverage grows.

## Architecture

One npm package (ESM). The HTML pages stay in `webapp/` (their URLs are the GitHub Pages URLs); each loads
`webapp/src/pages/<page>.js` (`<page>/index.js` for the big pages: Events, Gear, Skills, Calendar, Settings; their sections are modules next to
it, the shared state is `ctx` in `state.js`), which starts with `startPage` (`ui/page.js`).

- `webapp/src/core/` holds the pure modules (fit, planner, Compare, schedule, gear path, ...). No DOM or i18n, imports
  only `core/` (and the `highs` package in `lp.js`), explicit `.js` extensions; ESLint fails on `document`, `window` or a
  `../ui` import. Scripts and tests import it directly. Core modules take the data from `normalizePackData`, not the raw
  file. Each module's header comment says what it does; read it before changing the module. Logic a page needs goes
  here, not into the page: `settings-model.js` (defaults, priorities, the planner options the settings make),
  `event-plan.js` and `plan-view.js` (what the Events, Today and Ranking pages show of a plan), `step-analysis.js` (the
  "spend more" tables), `gear-progress.js` (the gear page's progress), `skill-path.js` (the Skill Upgrade Path page's steps and levels), `epigraph-plan.js` (the Raven Epigraph page's gaps and chest simulation), `custom-pack.js` (the Custom Package page's URL format, slots and deal % check), `epigraph-effect.js` (the texts of its epigraphs with their numbers), plus the page-specific parts of `catalog.js`,
  `schedule.js`, `mine.js` and `item-sources.js`.
- `webapp/src/ui/` holds the browser helpers: `valuation.js` (the worth model on top of the planner), `valuation-page.js`
  (the setup bar and the valuation every valuation page starts with), `settings.js` and `storage.js` (localStorage: every key is listed in `STORAGE_KEYS`, prefix `lapkc_`; a new one goes there),
  `sync.js` (the cross-device sync client; an entry that should sync goes into `SYNCED_ENTRIES` in `core/sync.js`, which the
  worker shares),
  `i18n.js`, `format.js`, `datetime.js`, `html.js`, `stepper.js` (a number field with − / + buttons on touch screens), `hero-parts.js` (the hero faction switch, squad order and heads of the hero pages), `labels.js`, `url.js`, `grid.js`, `github.js` (the token and the call that starts the record-run workflow, for Settings > Admin) and the other builders of markup.
- `webapp/src/styles/` holds the CSS: `base.css` (tokens, reset, layout, forms), `components/*.css` (shared pieces: hero faction switch and heads, step card / step list / progress bar of the guide pages, the segmented choice of `segmentedHtml`, the − / + number field of `stepperHtml`; loaded on every page by
  `ui/page.js`, in that order) and `pages/<page>.css` (the page script imports its own, after the shared ones). A rule keeps
  its place inside its file; a rule that overrides another of the same specificity (a phone `@media` over the base rule) lives
  in the same file or a later-loaded one.
- `webapp/public/assets/` holds the images: `items/<category>/` (images not sorted yet are found directly in `items/`),
  `events/`, `packages/` (a weekday offer's own picture, `<pack id>.webp`: its thumbnail before the name on Today and the
  Calendar, a placeholder tile without it as with events, and the art of its bar's hover card on the Calendar; an offer
  on several days that looks different on one has `<pack id>_<weekday>.webp` for that day, e.g. `speedup_special_pack_saturday.webp`),
  `heroes/` (portraits; `heroes/skills/<skill id>.png`: the skills' icons, 144×144, one `tenacity.png` for the 8-star skill; `heroes/weapons/<hero id>.png`: a hero's exclusive weapon; `heroes/awakened/<image>.png`: the portrait of an awakenable hero from awakening level 40, same file name as its normal one; `heroes/frames/awakening_<level>.png`: the portrait frame of awakening level 1, 10, 20, 30 and 40, a square with a transparent middle drawn over the portrait), `lord/`, `raven/epigraphs/` (the Raven Epigraph page: `<faction>/<epigraph id>_iv.png`, the art of an epigraph per plan, 144×144; `badges/<epigraph id>.png`: the slot's corner badge; `board/frame.png`: the frame of an epigraph, `board/triangle.png`: the board's triangle, a square with the epigraphs' places on it; `rarity/<rarity>.png`: the border over an epigraph's art by its item's `rarity` (`ur`, `ssr`, 160×160, transparent middle); `gems/{on,off,max}.png`: the promotion level's diamonds and the red gem of the highest level), `gear/{stars,classes,factions,slots}/` (`slots/{sword,armor,gauntlets,boots}.png`: the silhouette of an uncrafted piece, 60×60) and `ui/` (the placeholder icon, the Banknote icon, `lock.png`: the padlock of the awakening milestones not reached yet).
- `worker/` is the one backend: a Cloudflare Worker with a D1 database (`src/index.js`, `schema.sql`, `wrangler.toml`)
  that syncs the user's settings and progress between devices. It is deployed by hand, not by the Pages workflow (README,
  "Sync server"), imports only `core/sync.js` from the webapp and is dormant until `SYNC_URL` in `ui/sync.js` is set (the
  header hides the Sync button that opens `sync.html`). A device pairs with a six-digit code or a QR code; the sync key is the login, so it travels in a
  header and the server keeps only its hash. Synced entries: settings, gear / skill progress, hero stars, lord setup, epigraphs (not the language).
- `webapp/src/i18n/{en,de}.json` holds UI texts and code labels. `scripts/` holds verify-data, i18n:missing,
  record-run and the commit hooks (`scripts/lib/` holds what they share: the data file paths and JSON format, the
  code labels). A script exports its pure parts for the tests and runs `main()` only when started directly.
- Pages read their selection from the URL (`?item=`, `?event=`, `?track=`, Compare's `?a=&an=&b=&bn=&days=`), so
  links between pages and reloads keep it.

### Data rules worth knowing

- The event calendar is its own file, `data/events.json` (schema `events.schema.json`, merged with `pack_data.json` when loaded:
  `normalizePackData(raw, eventData)`, so core modules see one `data`): `events`, `event_rotations`, `kingdom_war` and `schedule`. Shops,
  mines and spend reward tracks stay in `pack_data.json` and point at events by `event_id`.
- `schedule` records per event, seasonal pass family and spend reward track its runs as inclusive dates; add them
  with `record-run` (or from Settings > Admin, which starts the `record-run` workflow). Forecasts (`forecastRuns`) are `proven` (a repeating pattern) or a rough guess (median gap,
  shown fainter). `scheduleRuns(data, today)` adds the proven forecast runs up to today, so they count as runs
  everywhere (Calendar, Today, Follow the calendar, skips); without `today` it is the recorded runs only (`record-run`).
  8 weeks (or two rounds of a slower cycle) after an id's last recorded run its pattern is `stale`: a rough guess again
  until its runs since then are recorded (`record-run --show` lists those). `record-run` keeps the last 12 runs per id
  and fills in the runs a proven pattern missed when a new run lands on it. Shop events are the ones with packs or a shop; gameplay events (`"category": "ingame_event"`) have none; an event's optional `calendar_group` (`spend_rewards`, `alliance`, `holiday`: Halloween, Easter, Christmas ...) moves it to another Calendar group. "Today" is always the game day,
  which starts at 02:00 UTC (`gameDay` in `core/schedule.js`). The setup bar's "Follow the calendar" switch (default on) sets the
  selected events and passes to today's on every page load (`ui/calendar-sync.js`, called in `startPage`); a manual
  event / pass change turns it off.
- A package with `"on_sale": false` isn't sold at the moment (a one-time offer that may or may not return): it stays in
  the data as evidence for the point fit, but `isOnSale` (`core/catalog.js`) keeps it out of every plan, list and chart.
  Only the Deal Ranking lists it (`includeWithdrawn`), as "limited" and never bought. Delete the flag when it is back.
- `event_rotations` (in the order the Calendar and Today show them, the commit hook does not sort it) holds gameplay events (`ingame_event`) that run through a fixed list of slots on a fixed clock (Survival Battle: 42
  slots of 4 hours from Sunday's reset, the same week every week; Alliance Duel: 7 slots of 24 hours from Monday's reset, a phase
  a day, Sunday off): `phases` (id, name, an optional `image`, a banner
  in `assets/events/` that Today shows for the phase on now and the Calendar's chart as a thumbnail, else the event's own,
  and optional `earn_points`: the activity as the game words it (`text`, without the points), the `points` it gives, `item_id` for
  the item it is about; the Calendar's hover card of a phase lists them in this order, so a phase lists its
  Diamonds rule first; an optional `pairs_with` `{ rotation, phase }` names a phase of another rotation where the same action counts for both,
  `pairedSlot` in `core/schedule.js` finds the slots where both are on, and the Calendar rings those) and `week`, the phase of every slot
  (`null`: a slot without a phase, the Alliance Duel's Sunday). The
  sequence is as the game runs it, not a loop (a round of five, Territory > Heroes, then seven rounds of five), so
  every slot is listed. `rotationSlots` (`core/schedule.js`) gives the phase on now (none in a gap) and the next; the Today page shows
  them. The event itself stays a plain `ingame_event` in `events`. Times are UTC; the game's server time is UTC−2 (its
  00:00 = our 02:00).
- `kingdom_war` is the Kingdom War, a cycle that repeats forever: `cycle_start` (a Monday), `weeks` (a war week `{ id, name }`
  or `null` for a break week; Week 1, Week 2, Week 3: Finals, break), `days` (a war week lasts that many game days from its
  Monday's reset: 6, until the end of Saturday) and the `royal_city_scramble` (`weekday`, `start_hour` after the
  reset = server time, `hours`; every war week of the cycle, none in the break). `core/kingdom-war.js` gives the periods (a break
  also takes the Sundays around it) and the scramble's slots; the Calendar's Kingdom War box and the Today page show them.
  Nothing is recorded in `schedule` for it. The Settings page's era (`hasKingdomWar`, default Frozen Era) hides all of
  it, Origin of the Curse included, on Today and the Calendar. `origin_of_the_curse` (optional) is Origin of the Curse, which runs in every
  break week (a `null` in `weeks`): `phases` (id, name) and a `timeline` of `{ phase, weekday, time }` (`time` is HH:MM
  server time = after the reset), the first entry is its start (Tuesday) and each phase lasts until the next entry,
  the last to the end of the break week (a `phase: null` entry ends it early). A phase may come up more than once
  (Contest on Saturday at 00:10 and 12:30, Preparation only between the two). `curseRuns` / `curseStatus` in `core/kingdom-war.js`;
  the Calendar shows it as a row of its own, Today its phase on now and the next. Nothing is recorded for it either.
- Spend reward tracks share one list of Banknote packs and the points they count (`spend_reward_conversions`);
  `normalizePackData` gives it to every track without its own `conversions` (`[]` = 1 point per Banknote).
- `image` on events, tracks and passes is a banner in `webapp/public/assets/events/` (720×360); `verify-data`
  checks the file.
- The Gear Upgrade Path page reads `heroes`, `gear_upgrades` and `squad_guides`; `mergePaths` (`core/gear-path.js`)
  orders its three paths, and `verify-data` reports paths that deadlock. A gear set's `mr_items` maps a piece to the item
  it shows as at 5 stars (`shownItem`: the MR piece's name, picture and border); those items are display-only, no pack
  contains them (`mrItemIds`), so Item Priorities leaves them out.
- The Skill Upgrade Path page (`skills.html`) reads its own file, `data/hero_skills.json` (schema `hero_skills.schema.json`, checked by
  `verify-data`, not part of `pack_data.json`; the heroes' faction, class and portrait stay in `heroes`). It holds the guide
  (`order` of the heroes per faction for the priority steps and `foundation_order` for the foundation steps, the `foundation` levels by class, each hero's `path` of target steps and short
  `note`, `damage_type` (energy or physical, the whole hero's), `awakening_caps`) and every skill by slot (`id` = the icon's file name, `name`, a `description`
  with `{placeholders}` and `values`: one number per level for each placeholder, `null` where not known yet, or one number for what doesn't depend on the
  level; the base, without star bonuses) and up to three `star_bonuses` (`stars` it unlocks at, `text`, and `scale` in percent /
  `add` on the placeholders' base values, or a full `description` that replaces the skill's; a later bonus on the same number
  replaces an earlier one). A hero may have a `weapon` (`name`, up to 10 `bonuses`, one per weapon star, same shape as a
  star bonus plus `skill`, the slot it changes; without one it is a plain stat buff, text only; the picture is
  `assets/heroes/weapons/<hero id>.png`). An awakenable hero may have `awakening_skills` (per frame level `{ level, skill }`, one of
  its own slots, or `{ level, id, name }`, a skill of its own with its icon in `heroes/skills/<id>.png`; `name` also gives a
  `skill` entry the title the game shows, and an optional `description` its text): the skills on the milestones of My Heroes
  (icon, and title, level and description in the tooltip). What the player has of a hero (My Heroes page, `heroStars` in storage, `core/hero-stars.js`) decides
  what shows: the hero's stars which star bonuses apply (`starredSkill`), its weapon's stars which of the weapon's bonuses on a
  skill (`weaponBonuses`, listed below the skill's star bonuses), its awakening level (only with 10 stars) the skill cap (`awakening_caps`) and the
  portrait's frame. Steps and levels are in
  `core/skill-path.js`. Skill names are data names (`name.de` left blank, never translated by me).
- The Raven Epigraph page reads its own file for the epigraph texts, `data/raven_epigraphs.json` (schema `raven_epigraphs.schema.json`, checked
  by `verify-data`, not part of `pack_data.json`; the epigraphs' names, pictures and rarity stay the items `<epigraph>_iv_<faction>`). Per
  epigraph and plan (`epigraphs.<epigraph>.<faction>`) it holds a `description` with `{placeholders}` like a skill's: `values` by promotion
  level (index = level 0 to 6) and `bonus_values` by Raven Evolve boost (index = boost 0 to 5, the boost is how many of
  `evolve_boost_levels` the player's Raven Evolve level has reached), `null` where a number isn't known yet. A `%` right after a `{placeholder}` makes it a percentage (the number shows one decimal, as the game does: `15.0%+2%`).
  An epigraph or plan without an entry shows
  no text. `description.de` is taken from the game, blank until then, never translated by me (`i18n:missing` lists it). `core/epigraph-effect.js`
  fills the text; the player's Raven Evolve level is `evolveLevel` in the synced `epigraphs` entry (0 while not saved), and it unlocks the
  plans (`plan_unlock_levels`: Warriors 10, Rangers 150, Warlocks 300): a locked plan is greyed out and not counted in the chest estimate.
- The Lord Specialty page reads its own file, `data/lord_specialty.json` (schema `lord_specialty.schema.json`, checked
  by `verify-data`, not part of `pack_data.json`). A lord's talent order is the build's order in shared URLs
  (`core/lord-specialty.js`: `?t=` the lord's talents, `?s2=` the season's (named by `season.id`), two digit sequences), so don't reorder or insert
  talents casually: new levels go at the end of a lord's list. `max_level` is the highest Specialty level
  (no talent unlocks above it); `season` holds the talents of Season 02: Frozen Era, a third column in both lords'
  trees (delete `season` when the season ends: the page then has two columns): `seasonTree` appends them to a lord's
  talents, so they cost the same Specialty points; their ids must differ from the lords'. A talent's frame is `assets/lord/frames/` (`square.png`
  passive, `hexagon.png` active, `hexagon_frozen.png` the season's active ones, 170×170, the icon goes on top;
  `level.png`, 80×36: the tab with a row's level). A talent's `icon` is optional: without one the tile shows the
  placeholder (add the file and the `icon` once the art exists). A talent's optional `requires` names a talent of its
  tree above it that must be at max level first.

## Valuation Model

Every item has a worth in **points** (a relative scale; diamonds = 1, as the in-game deal % counts them). Nothing
is stored in `pack_data.json`: `point-fit.js` fits the "leaf" items live from every pack's deal %, and everything
else is derived from its structure (`contains`, random `drop_table`, `choice`, `substitutes_for`,
`value_equivalent`, `reversible` chains, `crafted_from` recipes). A single-entry `value_equivalent` makes a value
level chain (worth only, the levels can't be crafted). Currencies (diamonds, event coins) have no points of their
own — they're worth only what their shop offers buy (at most the best offer with room left, `capCurrencyRates`, so
reached bonus tiers don't make a coin worth what its packs cost); an item that opens into a currency (a Magic Hat Lucky Box,
the Diamond Golden Egg) is worth that currency at its marginal value too (`itemPoints` in `planner.js`).

- The user's item priorities (Don't care / Low / Normal / High = 0 / 50 / 100 / 200 %) multiply values after the
  fit. Alliance chests, ... start at Don't care but stay in the fit; VIP points are fixed at 0 in the fit itself
  (`zeroItems`, everywhere) unless the Settings page's "Count VIP points" setting (default off) is on. Moon Coins and Star Moon Sigils are
  deliberately unmodelled (`UNMODELLED_ITEMS`).
- There is ONE model (`ui/valuation.js` over `core/planner.js`): the weekly-budget MILP/LP (`planner.js`, HiGHS) maximizing points under
  purchase limits at the user's weekly spend; worth = points ÷ the marginal points per Banknote. Every page uses it
  (Spend Rewards re-solves it per tier); Event Shops shows an event's slice plus what-if options.
- Compare is the exception: `acquire.js` (`solveNeeds`) is an exact minimum-cost MILP over every conversion,
  weekday-aware, counting only what random chests guarantee and a shop's free currency (`income_per_hour`) over the
  window. Shop progress points (`bonus_tiers`, `unlock_points`) apply to the weekly plan only.
- Locks on shop offers (`lockedOffers`, set on Event Shops) apply to the ONE plan on every page.
- So do an event's extra Banknotes (`extraEventBanknotes`: event id -> Banknotes per week, set on Event Shops): free
  money only that event's packs may use, so they pay for those packs (and the packs a lock needs) before the weekly
  spend does. They don't change the marginal rate (`lambda` is the weekly budget's); `regularSpent` is `spent` without them.
- So do skipped packs (`skippedPackages`: package id -> the first game day the skip ends, set by "Skip" on the Deal
  Ranking; `core/skips.js`, planner option `skippedPackages`). A skip lasts until the weekly reset or the end of the
  pack's event / pass run, and takes the higher tiers that `requires` the skipped one along.

## Reference Documents

- `README.md` — what the project is, how to run, edit, test and deploy it.
- `docs/pages.md` — the pages one by one; `docs/valuation.md` — how the worth is calculated, the schedule and its forecasts.
- `data/pack_data.schema.json` — full shape of `pack_data.json`; `data/events.schema.json` — that of `events.json`.
