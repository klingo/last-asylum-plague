The pages of the webapp, one by one. How the worth they show is calculated: [valuation.md](valuation.md); how to run and
change the project: the [README](../README.md).

# Pages

The top nav starts with **Today** (the home page) and **Calendar**, then groups the other pages into menus (`NAV_GROUPS` in
`webapp/src/ui/nav.js`; each page's short description is the `title` of its link: shown on hover, read out by
screen readers): **Shop** (Deal Ranking, Event Shops, Seasonal
Passes, Custom Package, Spend Rewards), **Items** (Item Sources, Best Pick, Compare Items, Item Priorities),
**Heroes** (My Heroes, Gear Upgrade Path, Skill Upgrade Path, Raven Epigraph) and **Lord** (Lord Specialty). The page files keep their names (`rankings.html`,
`events.html`, `gear.html`, ...), so saved links still work. The Sync button (shown once the build has a sync server) and the cogwheel at the right of the header open **Sync** and
**Settings**.

**Settings** (`settings.html`) has links to its cards at the top and these cards: **Language**, the app's language (saved in this browser); **Era**, the game's era (Era of Revival or Frozen Era, the
default), which decides what Today and the Calendar leave out (in the Frozen Era: the Kingdom War); **Valuation**, the
settings that shape every value (Count VIP points in the worth), with the **Model quality** behind a summary, how well the fitted worths reproduce the
packs' deal %; and **Admin** (collapsed), which records when events, passes and tracks run: enter a GitHub token (a
fine-grained personal access token of this repository with only the permission Actions: Read and write; it is checked
against GitHub, kept in this browser's localStorage only and removed by "Log out"), then record the forecast runs that
cover today but aren't recorded yet (one button each, or "Record all" for every open one at once), or pick any event,
pass or track with a first day and a number of days (pre-filled with the median of its recorded runs). Every request
first asks for a confirmation; "Yes" starts the `record-run` workflow (`.github/workflows/record-run.yml`), which runs
`npm run record-run` for each run, verifies the data, commits them in one commit to `master` and starts one deployment,
so the change shows up on the site after a couple of minutes.

**Sync** (`sync.html`) keeps the same settings and progress on every device (priorities, weekly spend, era, gear, skill and
lord progress; the language stays per device). "Connect another device" turns sync on and shows a six-digit code with a
QR code (valid 10 minutes, one use) that the other device types (phone to desktop) or scans (desktop to phone); after a
confirmation that device's own data is replaced by the synced one. The sync key behind it is only a backup (copy it or
its link, make a new one, turn sync off here, or delete the data from the server). "What is synced?" is a table of every
entry this browser stores and what of it reaches the server (a tick for stored, a grey tick for stored once sync is on, a
red cross for never), including what only the server keeps: the key's hash, the pairing code and the IP counters. A change is sent two seconds after it
is made; a page start (unless the device synced within the last minute; a reload by hand always does) and coming back to the tab take what other devices changed (a change made offline wins over an
older one elsewhere). The data lives on a small Cloudflare Worker (`worker/`), keyed by the SHA-256 of the key and
deleted after 180 days without use; the button stays hidden until the build has that server (`SYNC_URL` in
`ui/sync.js`).

- **Today** (`index.html`) — what runs today (art, name, countdown, linking to its page) and what starts in the next 3
  days (recorded runs and proven forecasts), the weekly plan by when to buy it (daily packs, weekly and longer packs,
  weekday offers, each event's packs and how many different shop offers it buys, linking to its Event Shops tab) and
  today's weekday offers (each with its own picture from `assets/packages/<pack id>.webp`, or today's
  `<pack id>_<weekday>.webp` where the offer looks different on its days, as a thumbnail before its
  name, a placeholder tile without one) with their ratio, what the plan buys and what each gives (Details). Running entries are
  ordered by when they end; the countdown turns yellow in the last 24 hours, and a running event or pass shows what the
  plan buys from it. A level switch above the lists says how much is listed (`todayLevel`, synced like the other
  settings, display only: the plan, Follow the calendar and the Calendar don't change; with how many
  entries each level lists right now). A level is by kind of entry (`inTodayLevel` in `core/schedule.js`): **Essentials**
  (the events everyone plays, free to play: shop events, holiday events, alliance events (the events with
  `calendar_group: "alliance"`) and the Kingdom War), **Standard** (+ passes and spend reward tracks: what is paid for)
  and **Everything** (+ the other gameplay events and the event rotations' phases). An event's optional `today_level` in
  `events.json` overrides its kind's: the Demon Kings, the Alliance Duel and Gear Upgrade are `essentials`, the
  events that are only packs (Weekly Special, Black Friday, Mystic Cabinet) `standard`. Someone new starts at Standard
  with a one-time hint (closed by "Got it" or by choosing a level); settings saved before the switch existed load as
  Everything.
  Survival Battle (`event_rotations` in `events.json`: the 42 four-hour slots of its week, from Sunday's reset, the
  same every week) and the Alliance Duel (a phase a day from Monday's reset, Sunday off) show the phase on now (none on
  the Alliance Duel's Sunday) with its local times and how to earn points in it, and the one after it as a line "Next:
  … · Starts in …" on the same entry (in the Alliance Duel's Sunday gap the next phase is an entry of its own under
  "Starting soon").
  The Kingdom War (`kingdom_war`) adds the war week on now (not in the break) and the next one, the Royal City
  Scramble while it runs, or from three days before the next one, and the phase on now of Origin of the Curse (the
  break week's event) and the next phase from three days before it starts. None of the Kingdom War in the Frozen Era
  (Settings > Era).

- **Deal Ranking** (`rankings.html`) — every package and pass on sale this week ranked by worth ÷ price (the withdrawn packs, `on_sale: false`,
  too, as "limited" and never bought), with what to buy
  ("Buy / week": how many the best plan for your exact weekly spend buys out of what's on sale; "in Weekly Pass" /
  "other pick" when a bundle or another member of its group is bought instead; "for the bonus tiers" when a pack below
  1.0 is bought because its coins reach an event shop's bonus tiers). "Plan only" shows just the weekly
  shopping list, the Type pills filter by kind; entries of unknown worth are listed unranked. A pack the plan
  buys has a small "Skip": the plan is made again without it (and without the higher tiers that need it), so the
  weekly spend is filled up with other packs, on every page. The row stays, faded, with Undo; a skip lasts until the
  weekly reset or until its event / pass is over, whichever comes first.
- **Calendar** (`calendar.html`) — the Event Schedule (recorded runs and a forecast, see [Schedule and forecasts](valuation.md#schedule-and-forecasts); each entry with the
  game's art, a hover card with how long is left, and a click opens its plan; on a phone a tap shows the card, with an
  "Open its plan" button), the Weekday Offers of the next 7 days
  (each with its own picture from `assets/packages/<pack id>.webp` as a thumbnail before its name, a placeholder tile
  without one, as on Today; the picture is also the art of the bar's hover card, like an event's (a bar shows its day's
  `<pack id>_<weekday>.webp` if the offer has one for it, else the pack's): its tile edge to edge,
  what pops out of the tile popping out of the card, greyed for a bar that isn't on sale right now, as an ended event's;
  the card says the name, the ratio and the exact sale window in local time)
  and, for each event rotation (Survival Battle, Alliance Duel), a chart of the slot on now and the 24 hours after it
  (the Alliance Duel, a phase a day: today and the next 6 days, the Sunday without a bar): one row per
  phase (with its art as a thumbnail, a placeholder tile without, and as the art of its bars' hover cards), a bar for
  each slot with its start time above (4-hour slots), a line for now, local times in the hover card. The hover card has
  the local times and, as a list below them, the activities that give points in the phase (without the points), each with a dot.
  A Survival Battle slot that runs while the phase of the Alliance Duel it pairs with (`pairs_with`: Enhance Raven with Enhance Raven on Monday, Build Territory with Territory
  Development on Tuesday, Technology Research with Tech Research on Wednesday, Enhance Heroes with Enhance Heroes on Thursday, Train
  Soldiers with War Preparation on Friday) is on has a ring around its bar, as the legend says, "+ Alliance Duel" in it, and its hover card names that phase:
  the same action counts for both events.
  Every chart is on
  the user's local days: a bar starts and ends at the game's daily reset (02:00 UTC) in local time, so it can begin
  part-way into a day column (a windowed event rotation's first and last day column are cut to its window). Banners, Today and the Deal Ranking's skips show the same local moments.
  Below them the **Kingdom War** box (`kingdom_war` in `events.json`, `core/kingdom-war.js`; not in the Frozen Era): the current week and the
  3 after it, with a row for the war weeks (Week 1, Week 2, Week 3: Finals: Monday's reset to the end of Saturday, its
  name on the bar; the break is the empty gap between Week 3 and the next Week 1), one for the Royal City Scramble, a
  faint bar on every Saturday of a war week (none in the break week) with the 4 hours as a thin bar on top (to scale, so the day is easy to see and the hours are where they fall),
  and one for Origin of the Curse (a faint bar for its run in the break week, Tuesday's reset to the end of Sunday, the
  Saturday's two Contest Phases as thin bars on top). The faint bars have the hover card (the scramble's local hours,
  12:00–16:00 server time; the run's days and each contest's local start time). A line says which week is on now and when it
  ends (or when the next one starts), one when the scramble is on or next, and one which phase of Origin of the Curse is on or next.
  Every card collapses (its heading is the button; kept per device in this browser, not synced).
- **Event Shops** (`events.html`) — one tab per ticked event (and the VIP Shop), with the event's banner and when it runs;
  its part of the same weekly plan: which event packs
  to buy, the coins they give, which shop offers to buy with them (in unlock order; the Cost in Banknotes of an offer is its coins at the best price per coin of the packs that sell the coin, leaving out the packs flagged `exclude_from_cost`, or, where no pack sells the coin, at what a coin is worth on the next-best offer; incl. Encounters and bonus tiers; an Encounter counts its random reward, the free one every day and
  the run's limit;
  you can enter extra diamonds per week to spend on them),
  and a step table of how much spending more on the event still pays off. A shop whose coin no pack gives (Thief Hunt's lion coins, earned by killing thieves) has an "Extra coins per week" field: you enter what you expect to earn, and the plan spends it on the best offers per coin. Dig events (Dwarven Mine, `mines` in
  `pack_data.json`) take the pickaxes you own and the floor you've reached (a progress reward is paid on reaching its floor, so floor 100's needs floors 1–99); the plan counts the days left of the
  run (14 free pickaxes a day) and digs the floors in order at the
  expected digs per floor (`core/mine.js`). Unused pickaxes carry over to the next run but the floors don't, so it
  only digs a run that reaches the last progress reward (floor 100), and never past it (once there, the rest is saved
  for the next run). Only the pickaxes you own and the free ones count: no pack is assumed bought. The event's packs (and the +6 a day for buying one) only
  count once you enter extra Banknotes for the event. A verdict card on top says dig or not, with a floor track (floors cleared before, this run's
  floors or how far your pickaxes would reach) and the key numbers: the pickaxes still missing and what the rewards are worth. The digs are random, so you choose how sure to be (the
  exact distribution of a run's digs): the average ≈ 668 for floor 100 (enough in about 1 of 2 runs), 687 (9 in 10),
  701 (99 in 100) or the worst case 769 (the default, saved in the browser); the plan counts with your choice, and the
  card shows the chance your pickaxes suffice. The floor table also lists the floors above 100 (worth, never
  dug); Details lists the progress reward a stretch ends before, the wish rewards and
  the expected tile loot; "How the mine works" lists the rules from the data. The
  pickaxe tile shows where they come from as a bar (owned, free, and with extra Banknotes the purchase bonus and each pack) and what's left for the
  next run. An event's "Extra Banknotes per week" are money for that event only: its packs (and so the packs the
  offers you fixed with "must buy" need) are paid from them first, the weekly spend only pays what they don't cover,
  and they count in the one plan on every page. A note on the shop's tab says how many Banknotes of the weekly
  spend the fixed offers take from your other packs, and how much extra for the event would give those back.
- **Item Sources** (`sources.html`) — pick one item: every pack and shop offer on sale this week that gives it,
  nested at any depth (e.g. SR Resource Supplies → Herbs), ranked by Banknotes per unit, with how much each gives and
  an item ratio (worth of the item alone ÷ price). A shop offer costs what one purchase takes from your weekly plan
  (`offerPurchaseCost`): the plan is solved again with one more purchase of it, or one less if it already buys it, and
  the worth given up (or gained) elsewhere is the price. That is one solve per offer, worked out after the page is
  drawn; until then an offer shows its coins at what a coin buys in your plan.
- **Item Priorities** (`items.html`) — search every item and set its priority; shows its worth at your weekly spend.
  Items you can't obtain, only see (the gear sets' MR pieces), aren't listed.
- **Best Pick** (`choices.html`) — the options of a choice chest, a package with options, or a group of
  packages you can only buy one of (`exclusive_group`, e.g. calendar packs), ranked by worth. A pool's optional
  `names` (e.g. the plans of a pass) are shown instead of each option's contents, which are in its Details.
- **Compare Items** (`compare.html`) — two items with amounts: the worth of each and the items it is made of (expected
  contents, the best choice, ...) with their worth, and the cheapest guaranteed way to get
  it within N days (crafting, choices and shops included, with a shop's free coins; weekly limits reset on Monday).
- **Spend Rewards** (`spend-rewards.html`) — the track's banner and when it runs, and per tier of a spend track, what
  the extra Banknotes buy (the best packs
  still available at that total spend) plus the tier reward, as a step ratio: spend more while it's 1.0 or more.
- **Seasonal Passes** (`seasonal-passes.html`) — pick a seasonal pass (`?pass=<family id>`; the one running today is
  pre-selected, and the Calendar's pass bars link here): its banner and when it runs, its price, everything the
  whole pass gives (all tiers) with each item's worth, and the pass's worth against its price as a ratio, plus the
  tiers your weekly plan buys.
- **Custom Package** (`custom-pack.html`) — for a pack that isn't in the data (a one-time offer): up to 10 items with
  amounts, up to 3 "choose 1" slots of up to 5 options each (a slot counts at its best option, as a data pack's `choice`
  does), and the price in Banknotes. It gets the verdict of every pack on the Deal Ranking, worth ÷ price at your weekly
  spend (1.0 or more = worth buying), with the gain, the place it would take among this week's packs and what each item
  adds; the pack never enters the weekly plan. An optional deal % (as the game shows it) only checks the entries: the
  game's claim (price × deal % ÷ 100 diamonds) against the points the model makes of the contents, unweighted by your
  priorities; a gap beyond 1.5× either way is flagged (a mistyped amount, say). The pack is kept in the page's link
  (`?items=<id>:<qty>,...&c1=...&c2=...&c3=...&price=&deal=`), so a reload or a shared link opens the same pack.
- **My Heroes** (`heroes.html`) — what you have of each of your heroes, per faction (a switch picks Warriors, Rangers or
  Warlocks; the heroes stand as the squad does). Five star icons per hero show its stars, yellow up to 5 and red from 6
  on (the red ones replace the yellow ones), set from 0 to 10 with a slider under them in whole stars (the game's fifths aren't
  tracked). A hero with an exclusive weapon (`weapon` in `data/hero_skills.json`) shows it below as the game does: its name, a card with its picture, and its own stars below the card
  (0-10, set the same way). Under the stars, a hero's and a weapon's, the number is shown small in yellow. Marlena, Cynthia and Annie also have an awakening level, below a divider like the weapon, as in
  the game: the level in big orange, five milestones (the skills the awakening levels 1, 10, 20, 30 and 40 unlock, `awakening_skills`
  in the data, the hero's portrait where one isn't known yet; greyed with a padlock until reached; a click jumps there,
  hovering or tapping shows the skill's title, the level it unlocks at and its description) above a slider from 0 to 40 with an orange track, and the
  skill cap it gives. Only a hero with 10 stars can be awakened (the block is locked below that); from awakening level 1, 10, 20, 30 and 40 on, the portrait of the hero (here, on the Gear Upgrade
  Path and on the Skill Upgrade Path) has the frame of that level over it instead of the faction-coloured border, and from
  awakening level 40 its awakened picture. Saved
  in the browser and synced; the Skill Upgrade Path reads them.
- **Gear Upgrade Path** (`gear.html`) — a squad (2 tanks in front, carries and support behind, each hero with its sword,
  armor, gauntlets and boots, each drawn like in the game: a card with its level on top and its stars along the bottom; a piece not crafted yet is the game's empty slot, a grey card with its silhouette)
  and the guide to its UR gear in two phases: first crafting every piece (one line once done), then (unlocked once everything is crafted, a title and hint until then) two
  queues, one card each: the next level step and the next star step (star steps use Gear Blueprints, so you pick the
  one that fits what you have). A card shows the next step that can be done; a step that needs the other queue first is
  skipped for now and comes back once it can be done (if nothing in a queue can be done,
  it says what the first step needs). Players further along click the last step they have done in a full list. On
  narrow screens the guide comes before the board. A switch picks the hero
  faction (Warriors, Rangers, Warlocks: same path, other heroes); progress is saved in the browser, per faction. Data:
  `heroes` (rarity, faction, class, image), `gear_upgrades` (level caps by stars, minimum levels for stars,
  blueprints, `mr_items`: a piece at 5 stars shows as its MR item, optional cost tables) and `squad_guides` (formation, slots with a hero class and a hero per faction,
  `craft_path` / `level_path` /
  `star_path`) in `pack_data.json`; `verify-data` checks that the paths can be completed without a deadlock.
- **Skill Upgrade Path** (`skills.html`) — in which order to level up a squad's hero skills, step by step. A switch picks the hero
  faction (Warriors, Rangers, Warlocks: each has its own five heroes, their order and its own progress, saved in the
  browser). The board shows the faction's heroes as the squad stands (two tanks, then carry, support, carry; the order they are levelled in is the guide's) with their four upgradable skills as in the game (auto attack and active on the
  left, ultimate and passive on the right) and the 8-star skill (Lv 1) below; the skills the next step raises are framed
  with the level it takes them to. Clicking a skill shows its name with its level and the hero's skill cap ("Lv.22/37"), its type, the hero's damage type
  (energy light blue, physical orange) and its description at the hero's current level; the level-dependent numbers are green, as in the game, with the number the next step reaches in brackets. The numbers (and the text, where a bonus adds an effect) have the skill's star bonuses applied that the hero's stars (My Heroes) have unlocked, as the game shows them; below the description all the skill's bonuses are listed, each behind a yellow star as in the game, the locked ones dimmed with a red "[Unlocks at 10★ Hero]" note, then the bonuses of the hero's weapon on that skill (locked ones "[Unlocks at 4★ Weapon]"). The guide is a next-step card (Done / Undo, the hero's
  note) and the full list: first the foundation (every damage dealer's skills to Lv 15, tanks and supports to Lv 10, one
  step per skill, hero by hero in the foundation's own order of heroes, each hero's skills in the order of its own steps), then each hero's priorities in the faction's order, each to Lv 30. Players further along click the last
  step they have done. Marlena, Cynthia and Annie can be awakened: their awakening level (entered on My Heroes) gives the
  skill cap shown in the details (Lv 31 at awakening 3 up to Lv 40 at 40); the steps stay as they are. Data: `data/hero_skills.json`
  (own schema; `verify-data` checks the heroes, paths, icons and star bonuses), heroes' faction, class and portrait from `heroes` in
  `pack_data.json`.
- **Raven Epigraph** (`raven-epigraph.html`) — how many chests it takes to max the Raven's 12 UR epigraphs (4 epigraphs in each of the
  three plans, Warriors, Rangers and Warlocks). The three plans stand side by side, each laid out as the game's Epigraph Plan under its faction: the four epigraphs
  (Frenzied Flock on top, Guard of Nature in the middle, Protective Charm and Reversal Power below) on the triangle picture, each in its
  frame (set in the socket frame, with the border of its rarity over it) with its slot's badge, its promotion level as diamonds (the red gem at level 6)
  and the copies it still needs in the corner. A click on an epigraph
  selects it (ringed) and opens its card under the board of its own plan (so on a phone right below the tapped one), as the Skill Upgrade Path does with a skill: its level as buttons 0 to 6, the
  copies on hand against what the next promotion takes (1, 2, 3, 5, 7, 10: 28 in all) with a bar, and Promote, which spends those copies
  and raises the level by one. On a touch screen every number field of the page (copies, Raven Evolve level, chests and shards on hand) has − and + buttons (hidden with a mouse, which has the arrow keys). The card also says what the epigraph does (`data/raven_epigraphs.json`, the game's text): its numbers at the level it
  is at in green, the part after a plus the bonus of the Raven Evolve level entered above the plans (in orange) (its boost rises at
  150, 300, 450, 600 and 750), a ? where a number isn't known yet; an epigraph without data shows no text. The Raven Evolve level also unlocks the plans (Warriors from 10, Rangers from 150, Warlocks from 300): a plan that is still locked is greyed out with a padlock, can't be selected and isn't counted in the answer (the Raven Evolve level is 0 while you haven't entered it, so no plan is unlocked yet). Below, the UR Epigraph Choice Chests and UR Epigraph Shards on hand, and the answer: how many UR Epigraph Chests, and
  separately how many SSR or SR Epigraph Chests, it takes until the 12 epigraphs are maxed, as the average and a safe count nine runs in ten stay
  within. A simulation opens the chests one by one (a random copy is any of the 12 with the same chance and is wasted where nothing more is
  needed; every chest also gives shards); the choice chests and shards (800 craft an epigraph of choice) are used last, to fill the gaps
  (`core/epigraph-plan.js`, what the chests give is read from `pack_data.json`). Saved in the browser and synced (`epigraphs`). The pictures
  are in `assets/raven/epigraphs/`: `<faction>/<epigraph>_iv.png`, `badges/`, `board/` (frame, triangle), `rarity/<rarity>.png` and `gems/`.
- **Lord Specialty** (`lord-specialty.html`) — a planner for the specialty skills of the two lords (Handyman, Legion
  Commander), drawn like the game's tree: Lv.1 at the bottom, a row per unlock level (its level on the left) with its
  two specialty skills, hexagons for active ones, squares for passive ones. Left click adds a point, right click removes one, hovering shows
  what a specialty skill does. On a touch screen a tap only selects a specialty skill (ringed); the bar, stuck to the bottom
  of the screen (the tree has its full height there, the page scrolls), shows it with its next effect and + / − buttons for
  its points (a long press removes one too). Above the tree you enter your level and
  extra Specialty Skill Points (saved in the browser): specialty skills above your level are grey and take no points
  (points they already have stay, with a red count, so lowering the level doesn't lose the build). The bar shows what
  the build requires ("Legion Commander: Lv.31", extra points only beyond the season's highest level), red while you
  can't have it yet, and your Specialty Points left. A third column holds the specialty skills of Season 02: Frozen
  Era, the same for both lords but with points of their own for each (they cost the same Specialty Points, so the bar
  counts them; frozen hexagons are the active ones); the level limit is 60. A specialty skill may need another at max level
  first (Super Frenzy needs Frenzy): it stays grey until then. The lord and the build are in the URL (`?lord=&t=&s2=`, one
  digit per specialty skill, `t` the lord's and `s2` the season's), so a link shares the build; the browser also saves the
  lord and each lord's build (a shared link's build replaces yours only once you change it). Data:
  `data/lord_specialty.json` (its own schema, checked by `verify-data`; icons in `webapp/public/assets/lord/`).

Weekly spend, events, seasonal passes on sale (e.g. the Gear Pass) and item priorities are shared by all pages
(saved in the browser). In the setup bar, events and passes the calendar shows running today carry a green dot, and
"Follow the calendar" (on by default) switches to exactly those and keeps them up to date on every page load ("Following the
calendar" in the bar while it's on); selecting or unselecting an event or pass yourself turns it off; the bar also
shows what your last Banknote buys (hover it for the
explanation). Item names link to Item Sources, and the pages keep their selection in the URL (a reload or a shared
link opens the same item, event, track or comparison). On phones the tables drop their secondary columns. Item images:
drop a `<item_id>.png` into `webapp/public/assets/items/<category>/` (e.g. `items/chest/`; images not sorted yet are also found directly in `items/`, placeholder otherwise). Every item's `rarity`
(`mr`, `ur`, `ssr`, `sr`, `r`, or `null` for none) colours its image's border.
