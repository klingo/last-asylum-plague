import fs from 'node:fs';
import path from 'node:path';
import Ajv from 'ajv';
import * as gearPath from '../webapp/src/core/gear-path.js';
import { fitItemPoints, fitSensitivity, isDependent } from '../webapp/src/core/point-fit.js';
import { resolveItemValues, bundleValue } from '../webapp/src/core/item-values.js';
import { currencyFlows } from '../webapp/src/core/planner.js';
import { currencyItemIds } from '../webapp/src/core/catalog.js';
import { choicePools } from '../webapp/src/core/items.js';
import { calendarSections, normalizePackData } from '../webapp/src/core/pack-data.js';
import { WEEKDAYS, dayNumber, weekdayIndex } from '../webapp/src/core/schedule.js';
import { AWAKENING_FRAMES, MAX_WEAPON_STARS } from '../webapp/src/core/hero-stars.js';
import { awakeningSkills, weaponBonuses } from '../webapp/src/core/skill-path.js';
import { EPIGRAPHS, EPIGRAPH_FACTIONS, PROMOTE_COPIES, epigraphItemId } from '../webapp/src/core/epigraph-plan.js';
import { missingCodeLabels } from './lib/code-labels.js';
import {
    EVENTS_PATH,
    HERO_SKILLS_PATH,
    I18N_DIR,
    LORD_DATA_PATH,
    PACK_DATA_PATH as DATA_PATH,
    RAVEN_EPIGRAPHS_PATH,
} from './lib/data-files.js';

// A pack whose worth is this many times above (or below) its deal % is reported (Pack Worth vs Deal %).
const PACK_WORTH_OFF = 5;
// Hours in a week: an event rotation's phase length must divide it.
const WEEK_HOURS = 168;
const SCHEMA_PATH = path.join(import.meta.dirname, '..', 'data', 'pack_data.schema.json');
const EVENTS_SCHEMA_PATH = path.join(import.meta.dirname, '..', 'data', 'events.schema.json');
const ITEM_IMAGES_DIR = path.join(import.meta.dirname, '..', 'webapp', 'public', 'assets', 'items');
const EVENT_IMAGES_DIR = path.join(import.meta.dirname, '..', 'webapp', 'public', 'assets', 'events');
const EN_TEXTS_PATH = path.join(I18N_DIR, 'en.json');
const LORD_SCHEMA_PATH = path.join(import.meta.dirname, '..', 'data', 'lord_specialty.schema.json');
const LORD_IMAGES_DIR = path.join(import.meta.dirname, '..', 'webapp', 'public', 'assets', 'lord');
const HERO_SKILLS_SCHEMA_PATH = path.join(import.meta.dirname, '..', 'data', 'hero_skills.schema.json');
const RAVEN_SCHEMA_PATH = path.join(import.meta.dirname, '..', 'data', 'raven_epigraphs.schema.json');
const SKILL_IMAGES_DIR = path.join(import.meta.dirname, '..', 'webapp', 'public', 'assets', 'heroes', 'skills');
const WEAPON_IMAGES_DIR = path.join(import.meta.dirname, '..', 'webapp', 'public', 'assets', 'heroes', 'weapons');
const FRAME_IMAGES_DIR = path.join(import.meta.dirname, '..', 'webapp', 'public', 'assets', 'heroes', 'frames');
const HERO_IMAGES_DIR = path.join(import.meta.dirname, '..', 'webapp', 'public', 'assets', 'heroes');
const LOCK_ICON_PATH = path.join(import.meta.dirname, '..', 'webapp', 'public', 'assets', 'ui', 'lock.png');

/** The problem with a choice pool's option `names` (not one per entry of `choices`), or null. */
function choiceNamesProblem(pool) {
    return pool.names && pool.names.length !== pool.choices.length
        ? `has ${pool.names.length} option names for ${pool.choices.length} options`
        : null;
}

/**
 * Validates data integrity of pack_data.json and events.json (the event calendar)
 * - JSON Schema compliance (Ajv)
 * - Relational integrity (items, packages, exchange shops, the events they refer to, the schedule)
 * - Package tier ladder gap detection
 * - Drop table probability distributions
 * - Item points fitted from the deal % (webapp/src/core/point-fit.js) and items whose worth can't be
 *   resolved (webapp/src/core/item-values.js)
 * - The lords' talent trees in data/lord_specialty.json (schema, icons, values per level)
 * - The heroes' skills and their level guide in data/hero_skills.json (schema, heroes, paths, icons, values, star bonuses, weapons, portrait frames)
 * - The Raven's epigraph effects in data/raven_epigraphs.json (schema, epigraphs and plans, values and bonus values for every {number})
 */
async function verifyData() {
    console.log('Starting Pack Data Verification...\n');

    let totalErrorCount = 0;
    let totalWarningCount = 0;

    // Helper to run checks in a category
    function checkCategory(categoryName, runner) {
        console.log(`Checking ${categoryName}...`);
        const categoryErrors = [];
        const categoryWarnings = [];

        function reportError(type, message) {
            totalErrorCount++;
            categoryErrors.push(`  - [ERROR] [${type}] ${message}`);
        }

        function reportWarning(type, message) {
            totalWarningCount++;
            categoryWarnings.push(`  - [WARN] [${type}] ${message}`);
        }

        runner({ reportError, reportWarning });

        if (categoryErrors.length === 0 && categoryWarnings.length === 0) {
            console.log('  - [OK] No issues found.');
        } else {
            for (const err of categoryErrors) {
                console.log(err);
            }
            for (const warn of categoryWarnings) {
                console.log(warn);
            }
        }
        console.log();
    }

    // 1. File existence and JSON Parsing
    if (!fs.existsSync(DATA_PATH)) {
        console.log(`Checking File System...\n  - [ERROR] [File System] Data file not found at ${DATA_PATH}\n`);
        return finish(1, 0);
    }
    for (const file of [EVENTS_PATH, SCHEMA_PATH, EVENTS_SCHEMA_PATH]) {
        if (!fs.existsSync(file)) {
            console.log(`Checking File System...\n  - [ERROR] [File System] File not found at ${file}\n`);
            return finish(1, 0);
        }
    }

    let packData;
    let eventData;
    let schema;
    let eventsSchema;
    for (const [file, assign] of [
        [DATA_PATH, (json) => (packData = json)],
        [EVENTS_PATH, (json) => (eventData = json)],
        [SCHEMA_PATH, (json) => (schema = json)],
        [EVENTS_SCHEMA_PATH, (json) => (eventsSchema = json)],
    ]) {
        try {
            assign(JSON.parse(fs.readFileSync(file, 'utf8')));
        } catch (err) {
            console.log(`Checking JSON Syntax...\n  - [ERROR] [JSON Parse] Failed to parse ${file}: ${err.message}\n`);
            return finish(1, 0);
        }
    }

    // 2. Schema Validation via Ajv
    checkCategory('JSON Schema', ({ reportError }) => {
        const ajv = new Ajv({ allErrors: true });
        const validate = ajv.compile(schema);
        if (!validate(packData) && validate.errors) {
            for (const err of validate.errors) {
                reportError('Schema', `${err.instancePath || 'root'} ${err.message}`);
            }
        }
        // The calendar's schema takes the definitions it shares from the pack data's.
        const validateEvents = ajv.addSchema(schema, 'pack_data.schema.json').compile(eventsSchema);
        if (!validateEvents(eventData) && validateEvents.errors) {
            for (const err of validateEvents.errors) {
                reportError('Schema', `events.json ${err.instancePath || 'root'} ${err.message}`);
            }
        }
    });

    // The checks below read both files as one: the economy and the calendar (raw, tier ladders not expanded).
    const data = { ...packData, ...calendarSections(eventData) };

    const items = data.items || {};
    const packages = data.packages || {};
    const exchangeShops = data.exchange_shops || {};
    const events = data.events || {};
    const spendRewardTracks = data.spend_reward_tracks || {};

    const itemKeys = new Set(Object.keys(items));
    const packageKeys = new Set(Object.keys(packages));
    const eventKeys = new Set(Object.keys(events));

    const referencedItemKeys = new Set();
    const referencedEventKeys = new Set();

    // 3. Item-to-Item Relational Checks
    checkCategory('Items & Item Containers', ({ reportError }) => {
        for (const [itemId, item] of Object.entries(items)) {
            // Check fixed contains
            if (item.contains && typeof item.contains === 'object') {
                for (const subItemId of Object.keys(item.contains)) {
                    referencedItemKeys.add(subItemId);
                    if (!itemKeys.has(subItemId)) {
                        reportError('Item Reference', `Item "${itemId}" contains unresolvable item: "${subItemId}"`);
                    }
                    if (subItemId === itemId) {
                        reportError('Item Loop', `Item "${itemId}" directly contains itself.`);
                    }
                }
            }

            // Check image: an item whose image this one borrows, or an image of its own name in
            // webapp/public/assets/items/<category> (or not sorted yet, directly in assets/items), shared by
            // several items, e.g. every rarity of a supply.
            if (item.image) {
                referencedItemKeys.add(item.image);
                const imageFiles = [
                    path.join(ITEM_IMAGES_DIR, item.category || '', `${item.image}.png`),
                    path.join(ITEM_IMAGES_DIR, `${item.image}.png`),
                ];
                if (!itemKeys.has(item.image) && !imageFiles.some((file) => fs.existsSync(file))) {
                    reportError(
                        'Item Reference',
                        `Item "${itemId}" image references neither an item nor an image: "${item.image}"`,
                    );
                }
            }

            // Check crafted_from (recipe: the item can be crafted from these ingredients).
            if (item.crafted_from && typeof item.crafted_from === 'object') {
                for (const subItemId of Object.keys(item.crafted_from)) {
                    referencedItemKeys.add(subItemId);
                    if (!itemKeys.has(subItemId)) {
                        reportError(
                            'Item Reference',
                            `Item "${itemId}" crafted_from references unresolvable item: "${subItemId}"`,
                        );
                    }
                    if (subItemId === itemId) {
                        reportError('Item Loop', `Item "${itemId}" is crafted from itself.`);
                    }
                }
            }

            // Check value_equivalent (valuation-only "worth N of another item" fact, see
            // webapp/src/core/item-values.js).
            if (item.value_equivalent && typeof item.value_equivalent === 'object') {
                for (const subItemId of Object.keys(item.value_equivalent)) {
                    referencedItemKeys.add(subItemId);
                    if (!itemKeys.has(subItemId)) {
                        reportError(
                            'Item Reference',
                            `Item "${itemId}" value_equivalent references unresolvable item: "${subItemId}"`,
                        );
                    }
                    if (subItemId === itemId) {
                        reportError('Item Loop', `Item "${itemId}" is value-equivalent to itself.`);
                    }
                }
            }

            // Check choice pools
            if (item.choice && Array.isArray(item.choice.choices)) {
                const namesProblem = choiceNamesProblem(item.choice);
                if (namesProblem) {
                    reportError('Item Reference', `Item "${itemId}" choice pool ${namesProblem}.`);
                }
                for (let i = 0; i < item.choice.choices.length; i++) {
                    const choice = item.choice.choices[i];
                    for (const subItemId of Object.keys(choice)) {
                        referencedItemKeys.add(subItemId);
                        if (!itemKeys.has(subItemId)) {
                            reportError(
                                'Item Reference',
                                `Item "${itemId}" choice pool option #${i + 1} contains unresolvable item: "${subItemId}"`,
                            );
                        }
                        if (subItemId === itemId) {
                            reportError('Item Loop', `Item "${itemId}" offers itself in choice option #${i + 1}.`);
                        }
                    }
                }
            }

            // Check substitutes_for
            if (Array.isArray(item.substitutes_for)) {
                for (const subItemId of item.substitutes_for) {
                    referencedItemKeys.add(subItemId);
                    if (!itemKeys.has(subItemId)) {
                        reportError(
                            'Item Reference',
                            `Item "${itemId}" substitutes for unresolvable item: "${subItemId}"`,
                        );
                    }
                    if (subItemId === itemId) {
                        reportError('Item Loop', `Item "${itemId}" substitutes for itself.`);
                    }
                }
            } else if (item.substitutes_for && typeof item.substitutes_for === 'object') {
                for (const subItemId of Object.keys(item.substitutes_for)) {
                    referencedItemKeys.add(subItemId);
                    if (!itemKeys.has(subItemId)) {
                        reportError(
                            'Item Reference',
                            `Item "${itemId}" substitutes for unresolvable item: "${subItemId}"`,
                        );
                    }
                    if (subItemId === itemId) {
                        reportError('Item Loop', `Item "${itemId}" substitutes for itself.`);
                    }
                }
            }

            // Check random drop tables
            if (item.drop_table && Array.isArray(item.drop_table)) {
                let totalProbability = 0;
                for (let i = 0; i < item.drop_table.length; i++) {
                    const drop = item.drop_table[i];
                    if (typeof drop.probability === 'number') {
                        totalProbability += drop.probability;
                    }
                    if (drop.contains && typeof drop.contains === 'object') {
                        for (const subItemId of Object.keys(drop.contains)) {
                            referencedItemKeys.add(subItemId);
                            if (!itemKeys.has(subItemId)) {
                                reportError(
                                    'Item Reference',
                                    `Item "${itemId}" drop table entry #${i + 1} contains unresolvable item: "${subItemId}"`,
                                );
                            }
                        }
                    }
                }

                // Probability sum check (allowing small float precision delta)
                if (Math.abs(totalProbability - 1.0) > 0.001) {
                    reportError(
                        'Probability',
                        `Item "${itemId}" drop table probabilities sum to ${totalProbability.toFixed(5)} (expected 1.0)`,
                    );
                }
            }
        }
    });

    // 4. Package Relational Checks
    checkCategory('Packages & Package Prerequisites', ({ reportError, reportWarning }) => {
        function checkContains(label, contains) {
            if (!contains || typeof contains !== 'object') {
                return;
            }
            for (const itemId of Object.keys(contains)) {
                referencedItemKeys.add(itemId);
                if (!itemKeys.has(itemId)) {
                    reportError('Package Reference', `${label} contains unresolvable item: "${itemId}"`);
                }
            }
        }

        function checkChoice(label, choice) {
            const pools = choicePools(choice);
            pools.forEach((pool, slot) => {
                if (!Array.isArray(pool.choices)) {
                    return;
                }
                const where = pools.length > 1 ? `${label} choice slot #${slot + 1}` : `${label} choice`;
                const namesProblem = choiceNamesProblem(pool);
                if (namesProblem) {
                    reportError('Package Reference', `${where} ${namesProblem}.`);
                }
                for (let i = 0; i < pool.choices.length; i++) {
                    for (const itemId of Object.keys(pool.choices[i])) {
                        referencedItemKeys.add(itemId);
                        if (!itemKeys.has(itemId)) {
                            reportError(
                                'Package Reference',
                                `${where} option #${i + 1} contains unresolvable item: "${itemId}"`,
                            );
                        }
                    }
                }
            });
        }

        for (const [pkgId, pkg] of Object.entries(packages)) {
            if (pkg.event_id) {
                referencedEventKeys.add(pkg.event_id);
                if (!eventKeys.has(pkg.event_id)) {
                    reportError(
                        'Package Reference',
                        `Package "${pkgId}" specifies unresolvable event: "${pkg.event_id}"`,
                    );
                }
            }

            if (pkg.tiers && typeof pkg.tiers === 'object') {
                // Package family: each tier owns its own contains/choice.
                const tierNums = Object.keys(pkg.tiers)
                    .map(Number)
                    .sort((a, b) => a - b);
                for (const [tierNum, tier] of Object.entries(pkg.tiers)) {
                    const label = `Package "${pkgId}" tier ${tierNum}`;
                    checkContains(label, tier.contains);
                    checkChoice(label, tier.choice);
                }

                // Gaps in the tier ladder (e.g. tier 1-4 missing while only tier 5 exists,
                // or tier 3 missing while tiers 1-2 and 4-5 exist) are allowed for
                // not-yet-documented tiers, but worth flagging.
                if (tierNums.length > 0) {
                    const max = tierNums[tierNums.length - 1];
                    const present = new Set(tierNums);
                    const missing = [];
                    for (let i = 1; i <= max; i++) {
                        if (!present.has(i)) {
                            missing.push(i);
                        }
                    }
                    if (missing.length > 0) {
                        reportWarning(
                            'Package Tier Gap',
                            `Package "${pkgId}" tier ladder is missing tier(s) ${missing.join(', ')} (present: ${tierNums.join(', ')}).`,
                        );
                    }
                }
            } else {
                checkContains(`Package "${pkgId}"`, pkg.contains);
                checkChoice(`Package "${pkgId}"`, pkg.choice);
            }
        }

        // `bundles`: the packages a bundle already includes (Weekly Pass -> single passes) must exist.
        for (const [pkgId, pkg] of Object.entries(packages)) {
            for (const includedId of pkg.bundles || []) {
                if (!packageKeys.has(includedId)) {
                    reportError(
                        'Package Reference',
                        `Package "${pkgId}" bundles unresolvable package: "${includedId}"`,
                    );
                }
                if (includedId === pkgId) {
                    reportError('Package Loop', `Package "${pkgId}" bundles itself.`);
                }
            }
        }

        // Mutually exclusive groups (only one member can be bought): need at least two members that
        // share the same event and limit type, or "one of them" means nothing.
        const groups = new Map();
        for (const [pkgId, pkg] of Object.entries(packages)) {
            if (pkg.exclusive_group) {
                if (!groups.has(pkg.exclusive_group)) {
                    groups.set(pkg.exclusive_group, []);
                }
                groups.get(pkg.exclusive_group).push([pkgId, pkg]);
            }
        }
        for (const [groupId, members] of groups) {
            if (members.length < 2) {
                reportWarning('Exclusive Group', `Group "${groupId}" has only one package (${members[0][0]}).`);
            }
            const signatures = new Set(members.map(([, pkg]) => `${pkg.event_id || ''}|${pkg.limit_type || ''}`));
            if (signatures.size > 1) {
                reportError(
                    'Exclusive Group',
                    `Group "${groupId}" mixes events/limit types: ${members.map(([id]) => id).join(', ')}.`,
                );
            }
        }
    });

    // 5. Exchange Shop Relational Checks
    checkCategory('Exchange Shops', ({ reportError }) => {
        for (const [shopId, shop] of Object.entries(exchangeShops)) {
            if (shop.event_id) {
                referencedEventKeys.add(shop.event_id);
                if (!eventKeys.has(shop.event_id)) {
                    reportError(
                        'Shop Reference',
                        `Exchange shop "${shopId}" specifies unresolvable event: "${shop.event_id}"`,
                    );
                }
            }

            if (shop.currency_item_id) {
                referencedItemKeys.add(shop.currency_item_id);
                if (!itemKeys.has(shop.currency_item_id)) {
                    reportError(
                        'Shop Reference',
                        `Exchange shop "${shopId}" specifies unresolvable currency item: "${shop.currency_item_id}"`,
                    );
                }
            }

            if (shop.offers && typeof shop.offers === 'object') {
                for (const [offerKey, offer] of Object.entries(shop.offers)) {
                    const offerItemId = offer.item_id || offerKey;
                    referencedItemKeys.add(offerItemId);
                    if (!itemKeys.has(offerItemId)) {
                        reportError(
                            'Shop Reference',
                            `Exchange shop "${shopId}" offer "${offerKey}" specifies unresolvable item: "${offerItemId}"`,
                        );
                    }
                }
            }

            const pointCurrency = shop.point_purchase?.currency_item_id;
            if (pointCurrency) {
                referencedItemKeys.add(pointCurrency);
                if (!itemKeys.has(pointCurrency)) {
                    reportError(
                        'Shop Reference',
                        `Exchange shop "${shopId}" point_purchase uses unresolvable currency: "${pointCurrency}"`,
                    );
                }
            }

            (shop.point_purchase?.rolls || []).forEach((roll, i) => {
                const total = roll.reduce((sum, drop) => sum + drop.probability, 0);
                if (total > 1.001) {
                    reportError(
                        'Probability',
                        `Exchange shop "${shopId}" point_purchase roll #${i + 1} probabilities sum to ${total.toFixed(5)} (expected at most 1.0)`,
                    );
                }
                for (const itemId of roll.flatMap((drop) => Object.keys(drop.contains))) {
                    referencedItemKeys.add(itemId);
                    if (!itemKeys.has(itemId)) {
                        reportError(
                            'Shop Reference',
                            `Exchange shop "${shopId}" point_purchase roll #${i + 1} contains unresolvable item: "${itemId}"`,
                        );
                    }
                }
            });

            if (shop.bonus_tiers && typeof shop.bonus_tiers === 'object') {
                for (const [tier, contents] of Object.entries(shop.bonus_tiers)) {
                    if (!contents || typeof contents !== 'object') {
                        continue;
                    }
                    for (const itemId of Object.keys(contents)) {
                        referencedItemKeys.add(itemId);
                        if (!itemKeys.has(itemId)) {
                            reportError(
                                'Shop Reference',
                                `Exchange shop "${shopId}" bonus tier "${tier}" contains unresolvable item: "${itemId}"`,
                            );
                        }
                    }
                }
            }
        }
    });

    // 5b. Mine (dig event) Relational Checks
    checkCategory('Mines', ({ reportError }) => {
        for (const [mineId, mine] of Object.entries(data.mines || {})) {
            referencedEventKeys.add(mine.event_id);
            if (!eventKeys.has(mine.event_id)) {
                reportError('Mine Reference', `Mine "${mineId}" specifies unresolvable event: "${mine.event_id}"`);
            }
            referencedItemKeys.add(mine.currency_item_id);
            if (!itemKeys.has(mine.currency_item_id)) {
                reportError(
                    'Mine Reference',
                    `Mine "${mineId}" specifies unresolvable currency item: "${mine.currency_item_id}"`,
                );
            }
            const bundles = [
                ...(mine.normal_rewards || []).map((contents, i) => [`normal reward #${i + 1}`, contents]),
                ...(mine.wish_rewards || []).map((contents, i) => [`wish reward #${i + 1}`, contents]),
                ...Object.entries(mine.progress_rewards || {}).map(([floor, contents]) => [
                    `progress reward at floor ${floor}`,
                    contents,
                ]),
            ];
            for (const [label, contents] of bundles) {
                for (const itemId of Object.keys(contents || {})) {
                    referencedItemKeys.add(itemId);
                    if (!itemKeys.has(itemId)) {
                        reportError(
                            'Mine Reference',
                            `Mine "${mineId}" ${label} contains unresolvable item: "${itemId}"`,
                        );
                    }
                }
            }
            if ((mine.normal_rewards || []).length > mine.tiles_per_floor - 1) {
                reportError(
                    'Mine Tiles',
                    `Mine "${mineId}" has ${mine.normal_rewards.length} normal rewards but only ${mine.tiles_per_floor - 1} normal tiles per floor.`,
                );
            }
            for (const floor of Object.keys(mine.progress_rewards || {})) {
                if (Number(floor) > mine.floors) {
                    reportError(
                        'Mine Floors',
                        `Mine "${mineId}" has a progress reward at floor ${floor}, above its ${mine.floors} floors.`,
                    );
                }
            }
        }
    });

    // 6. Spend Reward Track Relational Checks
    checkCategory('Spend Reward Tracks', ({ reportError }) => {
        for (const [trackId, track] of Object.entries(spendRewardTracks)) {
            for (const [threshold, contains] of Object.entries(track.tiers || {})) {
                if (!contains || typeof contains !== 'object') {
                    continue;
                }
                for (const itemId of Object.keys(contains)) {
                    referencedItemKeys.add(itemId);
                    if (!itemKeys.has(itemId)) {
                        reportError(
                            'Spend Reward Reference',
                            `Spend reward track "${trackId}" tier "${threshold}" contains unresolvable item: "${itemId}"`,
                        );
                    }
                }
            }
        }
    });

    // 7. Events Relational Checks
    checkCategory('Events', ({ reportWarning }) => {
        for (const eventId of eventKeys) {
            // In-game events (category "ingame_event") have no packs or shop on purpose, and neither does an
            // event with at least one scheduled run.
            const scheduled = (data.schedule?.[eventId] || []).length > 0;
            if (!referencedEventKeys.has(eventId) && !scheduled && events[eventId].category !== 'ingame_event') {
                reportWarning(
                    'Unreferenced Event',
                    `Event "${eventId}" (${events[eventId].name.en}) is defined but never referenced by any package or exchange shop.`,
                );
            }
        }
    });

    // 7b. Schedule (runs of events / seasonal passes / spend tracks, inclusive start/end dates)
    checkCategory('Schedule', ({ reportError }) => {
        for (const [id, runs] of Object.entries(data.schedule || {})) {
            if (!events[id] && !packages[id]?.seasonal && !spendRewardTracks[id]) {
                reportError(
                    'Schedule Reference',
                    `Schedule lists "${id}", which is no event, seasonal pass or spend reward track.`,
                );
            }
            let previous = null;
            for (const run of [...runs].sort((a, b) => a.start.localeCompare(b.start))) {
                for (const date of [run.start, run.end]) {
                    if (!isRealDate(date)) {
                        reportError('Schedule Dates', `"${id}": ${date} is not a valid date.`);
                    }
                }
                if (run.end < run.start) {
                    reportError('Schedule Dates', `"${id}": run ${run.start}..${run.end} ends before it starts.`);
                }
                if (previous && run.start <= previous.end) {
                    reportError(
                        'Schedule Dates',
                        `"${id}": runs ${previous.start}..${previous.end} and ${run.start}..${run.end} overlap.`,
                    );
                }
                previous = run;
            }
        }
    });

    // 7c. Event rotations (Survival Battle, Alliance Duel): the event exists, the week list fills the week with known
    // phases (a slot may have none, `null`, but not every one), the art and the items they name exist, a phase's
    // `pairs_with` names a phase of another rotation whose slots are a multiple of its own length.
    checkCategory('Event Rotations', ({ reportError, reportWarning }) => {
        for (const [id, rotation] of Object.entries(data.event_rotations || {})) {
            if (!events[rotation.event_id]) {
                reportError('Rotation Event', `Event rotation "${id}" names the unknown event "${rotation.event_id}".`);
            }
            if (rotation.event_id !== id) {
                reportError(
                    'Rotation Event',
                    `Event rotation "${id}" has event_id "${rotation.event_id}" (the key is the event's id).`,
                );
            }
            if ((rotation.week || []).length * rotation.hours !== WEEK_HOURS) {
                reportError(
                    'Rotation Week',
                    `Event rotation "${id}": ${(rotation.week || []).length} slots of ${rotation.hours} hours are not a week (${WEEK_HOURS} hours).`,
                );
            }
            const phaseIds = new Set();
            for (const phase of rotation.phases || []) {
                if (phaseIds.has(phase.id)) {
                    reportError('Rotation Phase', `Event rotation "${id}" has the phase id "${phase.id}" twice.`);
                }
                phaseIds.add(phase.id);
            }
            if (!(rotation.week || []).some((phaseId) => phaseId !== null)) {
                reportError('Rotation Phase', `Event rotation "${id}": no slot of the week has a phase.`);
            }
            for (const [index, phaseId] of (rotation.week || []).entries()) {
                if (phaseId !== null && !phaseIds.has(phaseId)) {
                    reportError(
                        'Rotation Phase',
                        `Event rotation "${id}": slot ${index + 1} of the week names the unknown phase "${phaseId}".`,
                    );
                }
            }
            for (const phase of rotation.phases || []) {
                if (!(rotation.week || []).includes(phase.id)) {
                    reportWarning(
                        'Rotation Phase',
                        `Event rotation "${id}": the phase "${phase.id}" never runs in the week.`,
                    );
                }
                if (phase.image && !fs.existsSync(path.join(EVENT_IMAGES_DIR, `${phase.image}.webp`))) {
                    reportError(
                        'Rotation Image',
                        `Event rotation "${id}", phase "${phase.name.en}" has no image "${phase.image}" (webapp/public/assets/events/${phase.image}.webp).`,
                    );
                }
                const pair = phase.pairs_with;
                if (pair) {
                    const other = pair.rotation !== id ? data.event_rotations[pair.rotation] : null;
                    if (!other) {
                        reportError(
                            'Rotation Pair',
                            `Event rotation "${id}", phase "${phase.name.en}" pairs with "${pair.rotation}", which is not another rotation.`,
                        );
                    } else if (!(other.phases || []).some((candidate) => candidate.id === pair.phase)) {
                        reportError(
                            'Rotation Pair',
                            `Event rotation "${id}", phase "${phase.name.en}" pairs with the unknown phase "${pair.phase}" of "${pair.rotation}".`,
                        );
                    } else if (other.hours % rotation.hours !== 0) {
                        reportError(
                            'Rotation Pair',
                            `Event rotation "${id}", phase "${phase.name.en}": the ${other.hours}-hour slots of "${pair.rotation}" are not a multiple of its ${rotation.hours} hours.`,
                        );
                    }
                }
                for (const earn of phase.earn_points || []) {
                    if (!earn.item_id) {
                        continue;
                    }
                    referencedItemKeys.add(earn.item_id);
                    if (!itemKeys.has(earn.item_id)) {
                        reportError(
                            'Rotation Item',
                            `Event rotation "${id}", phase "${phase.name.en}" earns points with the unknown item "${earn.item_id}".`,
                        );
                    }
                }
            }
        }
    });

    // 7d. The Kingdom War: its events exist, the cycle starts on a Monday, the week ids are unique and there is a war
    // week, the scramble fits in its day, and Origin of the Curse has a break week to run in, unique phase ids and a
    // timeline in time order (known phases, starting with one).
    checkCategory('Kingdom War', ({ reportError }) => {
        const war = data.kingdom_war;
        if (!war) {
            return;
        }
        for (const eventId of [war.event_id, war.royal_city_scramble.event_id]) {
            if (!events[eventId]) {
                reportError('Kingdom War Event', `The Kingdom War names the unknown event "${eventId}".`);
            }
        }
        if (!isRealDate(war.cycle_start) || weekdayIndex(dayNumber(war.cycle_start)) !== 0) {
            reportError('Kingdom War Cycle', `cycle_start "${war.cycle_start}" is not a Monday.`);
        }
        const weekIds = war.weeks.filter(Boolean).map((week) => week.id);
        if (weekIds.length === 0) {
            reportError('Kingdom War Cycle', 'The cycle has no war week.');
        }
        if (new Set(weekIds).size !== weekIds.length) {
            reportError('Kingdom War Cycle', 'Two war weeks have the same id.');
        }
        const { start_hour: startHour, hours } = war.royal_city_scramble;
        if (startHour + hours > 24) {
            reportError(
                'Kingdom War Scramble',
                `The scramble (from hour ${startHour}, ${hours} hours) runs past the end of its game day.`,
            );
        }
        const curse = war.origin_of_the_curse;
        if (!curse) {
            return;
        }
        if (!events[curse.event_id]) {
            reportError('Kingdom War Event', `Origin of the Curse names the unknown event "${curse.event_id}".`);
        }
        if (!war.weeks.includes(null)) {
            reportError('Kingdom War Curse', 'Origin of the Curse runs in the break weeks, but the cycle has none.');
        }
        const phaseIds = curse.phases.map((phase) => phase.id);
        if (new Set(phaseIds).size !== phaseIds.length) {
            reportError('Kingdom War Curse', 'Two phases of Origin of the Curse have the same id.');
        }
        let previous = -1;
        curse.timeline.forEach(({ phase, weekday, time }, index) => {
            if (phase !== null && !phaseIds.includes(phase)) {
                reportError('Kingdom War Curse', `The timeline names the unknown phase "${phase}".`);
            }
            const [hours, minutes] = time.split(':').map(Number);
            const minuteOfWeek = (WEEKDAYS.indexOf(weekday) * 24 + hours) * 60 + minutes;
            if (minuteOfWeek <= previous) {
                reportError(
                    'Kingdom War Curse',
                    `Timeline entry ${index + 1} (${weekday} ${time}) is not after the one before.`,
                );
            }
            previous = minuteOfWeek;
        });
        if (curse.timeline[0].phase === null) {
            reportError('Kingdom War Curse', 'The timeline starts with no phase.');
        }
    });

    // The MR items of the gear sets (a piece's name and picture at 5 stars) are only ever shown: the set references
    // them, no pack contains them, so they have no worth either.
    const displayOnlyItems = gearPath.mrItemIds(data.gear_upgrades);
    for (const itemId of displayOnlyItems) {
        referencedItemKeys.add(itemId);
    }

    // 8. Report Unreferenced Items (Informational / Warnings)
    checkCategory('Unreferenced Items', ({ reportWarning }) => {
        for (const itemId of itemKeys) {
            if (!referencedItemKeys.has(itemId)) {
                reportWarning(
                    'Unreferenced Item',
                    `Item "${itemId}" (${items[itemId].name.en}) is defined but never referenced anywhere.`,
                );
            }
        }
    });

    // 8a. Every code the pages show (categories, hero classes and factions, ...) has its English label;
    // without one the page shows the raw code (`npm run i18n:missing` also lists the other languages).
    checkCategory('Code Labels', ({ reportWarning }) => {
        const english = JSON.parse(fs.readFileSync(EN_TEXTS_PATH, 'utf8'));
        for (const key of missingCodeLabels(data, english)) {
            reportWarning('Code Label', `"${key}" has no text in webapp/src/i18n/en.json (the page shows the code).`);
        }
    });

    // 8a. Event art (`image` on events, spend reward tracks and seasonal passes): the banner file exists.
    checkCategory('Event Images', ({ reportError }) => {
        const owners = [
            ['event', data.events],
            ['spend reward track', data.spend_reward_tracks],
            ['package', data.packages],
        ];
        for (const [kind, entries] of owners) {
            for (const [id, entry] of Object.entries(entries || {})) {
                const file = path.join(EVENT_IMAGES_DIR, `${entry.image}.webp`);
                if (entry.image && !fs.existsSync(file)) {
                    reportError(
                        'Event Image',
                        `The ${kind} "${id}" has no image "${entry.image}" (webapp/public/assets/events/${entry.image}.webp).`,
                    );
                }
            }
        }
    });

    // 8b. Squad guides (Gear Upgrade Path page): heroes, slots and gear exist, and every path step is possible at its
    // point (webapp/src/core/gear-path.js: crafted first, level caps by stars, minimum levels for stars).
    checkCategory('Squad Guides', ({ reportError, reportWarning }) => {
        const heroes = data.heroes || {};
        for (const [heroId, hero] of Object.entries(heroes)) {
            const image = path.join(
                import.meta.dirname,
                '..',
                'webapp',
                'public',
                'assets',
                'heroes',
                `${hero.image}.png`,
            );
            if (!fs.existsSync(image)) {
                reportError(
                    'Hero Image',
                    `Hero "${heroId}" has no image "${hero.image}" (webapp/public/assets/heroes/${hero.image}.png).`,
                );
            }
        }
        for (const [setId, gearSet] of Object.entries(data.gear_upgrades || {})) {
            const costItems = [
                ...Object.values(gearSet.level_costs || {}),
                ...Object.values(gearSet.star_costs || {}),
            ].flatMap((costs) => Object.keys(costs));
            const blueprintItems = Object.values(gearSet.blueprints || {});
            for (const itemId of new Set([
                ...gearSet.items,
                ...gearSet.layout.flat(),
                ...costItems,
                ...blueprintItems,
                ...Object.values(gearSet.mr_items || {}),
            ])) {
                if (!items[itemId]) {
                    reportError('Gear Reference', `Gear set "${setId}" references unknown item "${itemId}".`);
                }
            }
            for (const pieceId of Object.keys(gearSet.mr_items || {})) {
                if (!gearSet.items.includes(pieceId)) {
                    reportError(
                        'Gear Reference',
                        `Gear set "${setId}": mr_items names "${pieceId}", which is not one of its items.`,
                    );
                }
            }
            const laidOut = gearSet.layout.flat();
            if (laidOut.length !== gearSet.items.length || gearSet.items.some((itemId) => !laidOut.includes(itemId))) {
                reportError('Gear Layout', `Gear set "${setId}": its layout must show each of its items exactly once.`);
            }
        }
        // A problem without its piece, so the same problem of many pieces of one step is reported once.
        const describe = (p) => {
            switch (p.code) {
                case 'levelCap':
                    return `can only reach Lv ${p.cap} at ${p.stars} stars`;
                case 'starNeedsLevel':
                    return `needs Lv ${p.level} to work toward star ${p.star}`;
                case 'notCrafted':
                    return 'not crafted (missing in the crafting path)';
                case 'alreadyCrafted':
                    return 'crafted twice';
                case 'noEffect':
                    return 'changes nothing (every piece is already there)';
                default:
                    return p.code;
            }
        };
        const PATH_NAMES = { craft: 'crafting', level: 'level', stars: 'star' };
        const piecesText = (pieces) =>
            pieces.length > 3 ? `${pieces.slice(0, 3).join(', ')} and ${pieces.length - 3} more` : pieces.join(', ');
        for (const [guideId, guide] of Object.entries(data.squad_guides || {})) {
            const gearSet = data.gear_upgrades?.[guide.gear];
            if (!gearSet) {
                reportError('Squad Guide', `Squad guide "${guideId}" uses unknown gear set "${guide.gear}".`);
                continue;
            }
            const formation = [...guide.formation.front, ...guide.formation.back];
            const slots = Object.keys(guide.slots);
            if (
                formation.length !== slots.length ||
                slots.some((slot) => formation.filter((s) => s === slot).length !== 1)
            ) {
                reportError(
                    'Squad Guide',
                    `Squad guide "${guideId}": the formation must place each slot exactly once.`,
                );
            }
            // Each slot's hero per faction: known, of the slot's class and of that faction. A faction the page offers
            // needs a hero in every slot.
            const factions = new Set(Object.values(guide.slots).flatMap((s) => Object.keys(s.heroes || {})));
            for (const [slot, { heroes: byFaction = {}, class: heroClass }] of Object.entries(guide.slots)) {
                for (const faction of factions) {
                    const hero = byFaction[faction];
                    if (!hero) {
                        reportWarning(
                            'Squad Guide',
                            `Squad guide "${guideId}", slot "${slot}": no ${faction} hero (the page leaves out the ${faction}s).`,
                        );
                    } else if (!heroes[hero]) {
                        reportError('Squad Guide', `Squad guide "${guideId}", slot "${slot}": unknown hero "${hero}".`);
                    } else if (heroes[hero].class !== heroClass) {
                        reportWarning(
                            'Squad Guide',
                            `Squad guide "${guideId}", slot "${slot}" (${heroClass}): ${hero} is a ${heroes[hero].class}.`,
                        );
                    } else if (heroes[hero].faction !== faction) {
                        reportError(
                            'Squad Guide',
                            `Squad guide "${guideId}", slot "${slot}": ${hero} is listed as ${faction} but is a ${heroes[hero].faction}.`,
                        );
                    }
                }
            }
            // The three paths merged as on the page: a step that's never possible (e.g. Lv 60 while the star path
            // never reaches 4 stars, or a piece the crafting path never crafts) keeps its problems.
            for (const entry of gearPath.mergePaths(guide, gearSet)) {
                const byProblem = new Map();
                for (const problem of entry.problems) {
                    const text = describe(problem);
                    byProblem.set(text, [
                        ...(byProblem.get(text) || []),
                        ...(problem.slot ? [`${problem.slot} ${problem.item ?? ''}`.trim()] : []),
                    ]);
                }
                for (const [text, pieces] of byProblem) {
                    reportError(
                        'Gear Upgrade Path',
                        `Squad guide "${guideId}", ${PATH_NAMES[entry.path]} path step ${entry.n + 1}: ${text}${pieces.length ? ` (${piecesText(pieces)})` : ''}.`,
                    );
                }
            }
        }
    });

    // 8c. The lords' talent trees and the season's talents (data/lord_specialty.json, Lord Specialty page): its schema, the
    // icons, one value per talent level, "{value}" in the text exactly when there are values, and a `requires` that
    // names a talent above it.
    checkCategory('Lord Specialty', ({ reportError }) => {
        let lordData;
        let lordSchema;
        try {
            lordData = JSON.parse(fs.readFileSync(LORD_DATA_PATH, 'utf8'));
            lordSchema = JSON.parse(fs.readFileSync(LORD_SCHEMA_PATH, 'utf8'));
        } catch (err) {
            reportError('Lord Specialty', `Failed to read ${LORD_DATA_PATH} or its schema: ${err.message}`);
            return;
        }
        const ajv = new Ajv({ allErrors: true, strictTypes: false });
        ajv.addSchema(schema, 'pack_data.schema.json');
        const validate = ajv.compile(lordSchema);
        if (!validate(lordData)) {
            for (const err of validate.errors) {
                reportError('Schema', `lord_specialty.json ${err.instancePath || 'root'} ${err.message}`);
            }
            return;
        }
        const { season } = lordData;
        // Every lord's tree holds the season's talents too (one tree, one `requires` lookup).
        const seasonIds = new Set(season?.talents.map((talent) => talent.id));
        for (const [lordId, lord] of Object.entries(lordData.lords)) {
            for (const talent of lord.talents.filter((other) => seasonIds.has(other.id))) {
                reportError('Lord Talent', `Lord "${lordId}", talent "${talent.id}" has the id of a season talent.`);
            }
        }
        const trees = [...Object.entries(lordData.lords), ...(season ? [['season', season]] : [])];
        for (const [lordId, lord] of trees) {
            const ids = new Set();
            let previousLevel = 0;
            for (const talent of lord.talents) {
                const where = `Lord "${lordId}", talent "${talent.id}"`;
                if (ids.has(talent.id)) {
                    reportError('Lord Talent', `${where} is listed twice.`);
                }
                if (talent.requires && !ids.has(talent.requires)) {
                    reportError('Lord Talent', `${where} requires "${talent.requires}", which isn't listed above it.`);
                }
                if (talent.unlock_level > lordData.max_level) {
                    reportError('Lord Talent', `${where} unlocks above max_level (${lordData.max_level}).`);
                }
                ids.add(talent.id);
                if (talent.unlock_level < previousLevel) {
                    reportError('Lord Talent', `${where} unlocks before the talent above it (the tree's order).`);
                }
                previousLevel = talent.unlock_level;
                if (talent.icon && !fs.existsSync(path.join(LORD_IMAGES_DIR, talent.icon))) {
                    reportError(
                        'Lord Talent',
                        `${where} has no icon "${talent.icon}" (webapp/public/assets/lord/${talent.icon}).`,
                    );
                }
                if (talent.values && talent.values.length !== talent.max_level) {
                    reportError(
                        'Lord Talent',
                        `${where} has ${talent.values.length} values for ${talent.max_level} levels.`,
                    );
                }
                for (const [lang, text] of Object.entries(talent.description)) {
                    if (text && text.includes('{value}') !== Boolean(talent.values)) {
                        reportError(
                            'Lord Talent',
                            `${where}: the ${lang} text ${talent.values ? 'lacks' : 'has'} "{value}" but the talent has ${talent.values ? '' : 'no '}values.`,
                        );
                    }
                }
            }
        }
    });

    // 8d. The heroes' skills and the guide to level them (data/hero_skills.json, Skill Upgrade Path page): its schema, the
    // heroes exist with the faction they are listed under, every path step is a rising target within the levels, the
    // skills' icons exist, a description's {numbers} have values (levels without one are warned about), and the star
    // bonuses (a skill's, and the hero weapon's) rise in their stars and change numbers that have values.
    checkCategory('Hero Skills', ({ reportError, reportWarning }) => {
        let skillData;
        let skillSchema;
        try {
            skillData = JSON.parse(fs.readFileSync(HERO_SKILLS_PATH, 'utf8'));
            skillSchema = JSON.parse(fs.readFileSync(HERO_SKILLS_SCHEMA_PATH, 'utf8'));
        } catch (err) {
            reportError('Hero Skills', `Failed to read ${HERO_SKILLS_PATH} or its schema: ${err.message}`);
            return;
        }
        const ajv = new Ajv({ allErrors: true, strictTypes: false });
        ajv.addSchema(schema, 'pack_data.schema.json');
        const validate = ajv.compile(skillSchema);
        if (!validate(skillData)) {
            for (const err of validate.errors) {
                reportError('Schema', `hero_skills.json ${err.instancePath || 'root'} ${err.message}`);
            }
            return;
        }
        const heroes = data.heroes || {};
        const ordered = new Set();
        for (const [faction, ids] of Object.entries(skillData.order)) {
            for (const heroId of ids) {
                ordered.add(heroId);
                if (!heroes[heroId]) {
                    reportError(
                        'Hero Skills',
                        `Faction "${faction}" lists "${heroId}", which is no hero of pack_data.json.`,
                    );
                } else if (heroes[heroId].faction !== faction) {
                    reportError(
                        'Hero Skills',
                        `"${heroId}" is listed under ${faction} but is a ${heroes[heroId].faction}.`,
                    );
                }
                if (!skillData.heroes[heroId]) {
                    reportError('Hero Skills', `Hero "${heroId}" of the order has no entry in "heroes".`);
                }
            }
        }
        for (const [faction, ids] of Object.entries(skillData.order)) {
            const foundation = skillData.foundation_order[faction] || [];
            if (foundation.length !== ids.length || !ids.every((heroId) => foundation.includes(heroId))) {
                reportError('Hero Skills', `foundation_order of ${faction} must list the same heroes as its order.`);
            }
        }
        for (const heroId of Object.keys(skillData.heroes)) {
            if (!ordered.has(heroId)) {
                reportError('Hero Skills', `Hero "${heroId}" has an entry but is in no faction's order.`);
            }
        }
        skillData.awakening_caps.forEach((entry, i) => {
            const before = skillData.awakening_caps[i - 1];
            if (entry.cap > 40 || (before && (entry.level <= before.level || entry.cap <= before.cap))) {
                reportError(
                    'Hero Skills',
                    `awakening_caps entry ${i + 1} (level ${entry.level}, cap ${entry.cap}) doesn't rise.`,
                );
            }
        });
        // The portrait frames of the awakening levels (warned about: the pictures are drawn by hand).
        for (const level of AWAKENING_FRAMES) {
            if (!fs.existsSync(path.join(FRAME_IMAGES_DIR, `awakening_${level}.png`))) {
                reportWarning(
                    'Hero Skills',
                    `The portrait frame of awakening level ${level} is missing (webapp/public/assets/heroes/frames/awakening_${level}.png).`,
                );
            }
        }
        if (!fs.existsSync(LOCK_ICON_PATH)) {
            reportWarning(
                'Hero Skills',
                'The padlock of the awakening milestones is missing (webapp/public/assets/ui/lock.png).',
            );
        }
        const skillIds = new Set();
        // Bonuses unlock at rising stars; what a bonus changes has values (`values` of its skill).
        const checkRising = (where, bonuses) => {
            bonuses.forEach((bonus, i) => {
                if (i > 0 && bonus.stars <= bonuses[i - 1].stars) {
                    reportError(
                        'Hero Skills',
                        `${where}, ${bonus.stars}-star bonus doesn't come after the ${bonuses[i - 1].stars}-star one.`,
                    );
                }
            });
        };
        const checkChanges = (bonusWhere, bonus, values) => {
            for (const name of [...Object.keys(bonus.scale || {}), ...Object.keys(bonus.add || {})]) {
                if (values?.[name] === undefined) {
                    reportError('Hero Skills', `${bonusWhere} changes "${name}", which has no values.`);
                }
            }
        };
        // `weapon`: the bonuses of the hero's weapon on this skill (their descriptions use its values too).
        const checkSkill = (where, skill, { levels = skillData.max_level, weapon = [] } = {}) => {
            if (skillIds.has(skill.id)) {
                reportError('Hero Skills', `${where}: the skill id "${skill.id}" is used twice.`);
            }
            skillIds.add(skill.id);
            if (!fs.existsSync(path.join(SKILL_IMAGES_DIR, `${skill.id}.png`))) {
                reportError(
                    'Hero Skills',
                    `${where} has no icon (webapp/public/assets/heroes/skills/${skill.id}.png).`,
                );
            }
            const placeholders = new Set();
            // The texts with {numbers}: the description and the full descriptions of the star bonuses.
            const texts = [
                [where, skill.description],
                ...(skill.star_bonuses || []).map((bonus) => [
                    `${where}, ${bonus.stars}-star bonus`,
                    bonus.description,
                ]),
                ...weapon.map((bonus) => [`${where}, weapon ${bonus.stars}-star bonus`, bonus.description]),
            ];
            for (const [textWhere, description] of texts) {
                for (const [lang, text] of Object.entries(description || {})) {
                    for (const [, name] of text.matchAll(/\{([a-z][a-z0-9_]*)\}/g)) {
                        if (lang === 'en') {
                            placeholders.add(name);
                        }
                        if (skill.values?.[name] === undefined) {
                            reportError(
                                'Hero Skills',
                                `${textWhere}: the ${lang} text has {${name}} but there are no values for it.`,
                            );
                        }
                    }
                }
            }
            for (const name of Object.keys(skill.values || {})) {
                const list = skill.values[name];
                if (!placeholders.has(name)) {
                    reportError('Hero Skills', `${where}: values "${name}" is not used by the English text.`);
                }
                const unknown = Array.isArray(list)
                    ? Array.from({ length: levels }, (_, i) => list[i]).filter((value) => typeof value !== 'number')
                          .length
                    : 0;
                if (unknown > 0) {
                    reportWarning(
                        'Hero Skills',
                        `${where}: "${name}" lacks values for ${unknown} of the levels 1-${levels}.`,
                    );
                }
            }
            checkRising(where, skill.star_bonuses || []);
            for (const bonus of skill.star_bonuses || []) {
                checkChanges(`${where}, ${bonus.stars}-star bonus`, bonus, skill.values);
            }
            for (const bonus of weapon) {
                checkChanges(`${where}, weapon ${bonus.stars}-star bonus`, bonus, skill.values);
            }
        };
        checkSkill('Tenacity', skillData.tenacity, { levels: 1 });
        for (const [heroId, entry] of Object.entries(skillData.heroes)) {
            const heroClass = heroes[heroId]?.class;
            const foundation = skillData.foundation[heroClass];
            if (!foundation) {
                reportError('Hero Skills', `Hero "${heroId}" has no foundation level for its class "${heroClass}".`);
                continue;
            }
            for (const [slot, skill] of Object.entries(entry.skills)) {
                checkSkill(`Hero "${heroId}", ${slot}`, skill, { weapon: weaponBonuses(entry, slot) });
            }
            if (entry.awakening_skills && !entry.awakenable) {
                reportError('Hero Skills', `Hero "${heroId}" has awakening skills but is not awakenable.`);
            }
            const awakeningLevels = new Set();
            for (const skill of awakeningSkills(entry)) {
                if (!AWAKENING_FRAMES.includes(skill.level) || awakeningLevels.has(skill.level)) {
                    reportError(
                        'Hero Skills',
                        `Hero "${heroId}": awakening skill at level ${skill.level} isn't a frame level (${AWAKENING_FRAMES.join(', ')}) or comes twice.`,
                    );
                }
                awakeningLevels.add(skill.level);
                if (!fs.existsSync(path.join(SKILL_IMAGES_DIR, `${skill.id}.png`))) {
                    reportWarning(
                        'Hero Skills',
                        `Hero "${heroId}": awakening skill "${skill.id}" (level ${skill.level}) has no icon (webapp/public/assets/heroes/skills/${skill.id}.png).`,
                    );
                }
            }
            if (entry.awakenable) {
                const image = heroes[heroId]?.image ?? heroId;
                if (!fs.existsSync(path.join(HERO_IMAGES_DIR, 'awakened', `${image}.png`))) {
                    reportWarning(
                        'Hero Skills',
                        `Hero "${heroId}" has no awakened portrait (webapp/public/assets/heroes/awakened/${image}.png).`,
                    );
                }
            }
            if (entry.weapon) {
                const where = `Hero "${heroId}", weapon`;
                if (!fs.existsSync(path.join(WEAPON_IMAGES_DIR, `${heroId}.png`))) {
                    reportError(
                        'Hero Skills',
                        `${where} has no picture (webapp/public/assets/heroes/weapons/${heroId}.png).`,
                    );
                }
                checkRising(where, entry.weapon.bonuses);
                for (const bonus of entry.weapon.bonuses) {
                    if (!bonus.skill && (bonus.scale || bonus.add || bonus.description)) {
                        reportError(
                            'Hero Skills',
                            `${where}, ${bonus.stars}-star bonus changes a skill but names none.`,
                        );
                    }
                }
                if (entry.weapon.bonuses.length < MAX_WEAPON_STARS) {
                    reportWarning(
                        'Hero Skills',
                        `${where} has ${entry.weapon.bonuses.length} of its ${MAX_WEAPON_STARS} bonuses.`,
                    );
                }
            }
            const levels = Object.fromEntries(Object.keys(entry.skills).map((slot) => [slot, foundation]));
            entry.path.forEach((step, i) => {
                const where = `Hero "${heroId}", path step ${i + 1}`;
                if (step.level > skillData.max_level) {
                    reportError(
                        'Hero Skills',
                        `${where} goes to Lv ${step.level}, above the maximum ${skillData.max_level}.`,
                    );
                }
                for (const slot of step.skills) {
                    if (step.level <= levels[slot]) {
                        reportError(
                            'Hero Skills',
                            `${where}: ${slot} is at Lv ${levels[slot]} already, so Lv ${step.level} changes nothing.`,
                        );
                    }
                    levels[slot] = Math.max(levels[slot], step.level);
                }
            });
        }
    });

    // 8e. The Raven's epigraph effects (data/raven_epigraphs.json, Raven Epigraph page): its schema, the epigraphs and plans
    // exist as items, every {number} of a description has values (by promotion level) or bonus values (by Raven Evolve boost)
    // and none is left over, the lists have the right length, and numbers not known yet are warned about.
    checkCategory('Raven Epigraphs', ({ reportError, reportWarning }) => {
        let raven;
        let ravenSchema;
        try {
            raven = JSON.parse(fs.readFileSync(RAVEN_EPIGRAPHS_PATH, 'utf8'));
            ravenSchema = JSON.parse(fs.readFileSync(RAVEN_SCHEMA_PATH, 'utf8'));
        } catch (err) {
            reportError('Raven Epigraphs', `Failed to read ${RAVEN_EPIGRAPHS_PATH} or its schema: ${err.message}`);
            return;
        }
        const ajv = new Ajv({ allErrors: true, strictTypes: false });
        ajv.addSchema(schema, 'pack_data.schema.json');
        const validate = ajv.compile(ravenSchema);
        if (!validate(raven)) {
            for (const err of validate.errors) {
                reportError('Schema', `raven_epigraphs.json ${err.instancePath || 'root'} ${err.message}`);
            }
            return;
        }
        raven.evolve_boost_levels.forEach((level, i) => {
            if (level > raven.evolve_max_level || (i > 0 && level <= raven.evolve_boost_levels[i - 1])) {
                reportError(
                    'Raven Epigraphs',
                    `evolve_boost_levels entry ${i + 1} (${level}) doesn't rise within the highest level.`,
                );
            }
        });
        for (const [faction, level] of Object.entries(raven.plan_unlock_levels)) {
            if (level > raven.evolve_max_level) {
                reportError(
                    'Raven Epigraphs',
                    `plan_unlock_levels: ${faction} unlocks at ${level}, above the highest level.`,
                );
            }
        }
        const levelCount = PROMOTE_COPIES.length + 1;
        const boostCount = raven.evolve_boost_levels.length + 1;
        for (const [epigraph, plans] of Object.entries(raven.epigraphs)) {
            if (!EPIGRAPHS.includes(epigraph)) {
                reportError('Raven Epigraphs', `"${epigraph}" is no epigraph (${EPIGRAPHS.join(', ')}).`);
            }
            for (const [faction, entry] of Object.entries(plans)) {
                const where = `${epigraph} (${faction})`;
                if (!EPIGRAPH_FACTIONS.includes(faction)) {
                    reportError(
                        'Raven Epigraphs',
                        `${where}: "${faction}" is no plan (${EPIGRAPH_FACTIONS.join(', ')}).`,
                    );
                    continue;
                }
                if (!data.items?.[epigraphItemId(epigraph, faction)]) {
                    reportError(
                        'Raven Epigraphs',
                        `${where} has no item ${epigraphItemId(epigraph, faction)} in pack_data.json.`,
                    );
                }
                const values = entry.values ?? {};
                const bonusValues = entry.bonus_values ?? {};
                const named = new Set();
                for (const [lang, text] of Object.entries(entry.description)) {
                    for (const [, name] of text.matchAll(/\{([a-z][a-z0-9_]*)\}/g)) {
                        named.add(name);
                        if (!(name in values) && !(name in bonusValues)) {
                            reportError(
                                'Raven Epigraphs',
                                `${where}: the ${lang} text has {${name}}, which has no values or bonus values.`,
                            );
                        }
                    }
                }
                for (const name of Object.keys({ ...values, ...bonusValues })) {
                    if (!named.has(name)) {
                        reportError('Raven Epigraphs', `${where}: "${name}" has numbers but is not in the text.`);
                    }
                    if (name in values && name in bonusValues) {
                        reportError('Raven Epigraphs', `${where}: "${name}" is in values and in bonus_values.`);
                    }
                }
                const lists = [
                    ...Object.entries(values)
                        .filter(([, list]) => Array.isArray(list))
                        .map(([name, list]) => [name, list, levelCount, 'promotion levels']),
                    ...Object.entries(bonusValues).map(([name, list]) => [name, list, boostCount, 'boosts']),
                ];
                for (const [name, list, count, what] of lists) {
                    if (list.length !== count) {
                        reportError(
                            'Raven Epigraphs',
                            `${where}: "${name}" has ${list.length} entries, one for each of the ${count} ${what} wanted.`,
                        );
                    }
                    const missing = list.filter((value) => value === null).length;
                    if (missing > 0) {
                        reportWarning('Raven Epigraphs', `${where}: "${name}" has ${missing} numbers not known yet.`);
                    }
                }
            }
        }
    });

    // 9. Points fitted from the deal % (webapp/src/core/point-fit.js), and items whose worth can't
    // be resolved from them (not in any pack with a deal %, and nothing to derive one from).
    // Currencies are valued by what they buy, so they're skipped here.
    // The core modules read the normalized data (tier ladders expanded); the checks above read the raw files.
    const normalized = normalizePackData(packData, eventData);
    const fit = fitItemPoints(normalized);
    const { diagnostics } = fit;
    const percent = (value) => `${(value * 100).toFixed(1)}%`;
    console.log('Fitting Item Points from Deal %...');
    console.log(
        `  - ${diagnostics.parameters} values from ${diagnostics.equations} equations; packs match within ${percent(diagnostics.medianError)} (median), ${percent(diagnostics.p90Error)} (90th percentile).`,
    );
    const worst = [...diagnostics.packages].sort((a, b) => Math.abs(b.ratio - 1) - Math.abs(a.ratio - 1)).slice(0, 5);
    console.log(`  - Furthest off: ${worst.map((p) => `${p.id} (${p.ratio.toFixed(2)}x)`).join(', ')}`);
    const uncertain = [...fit.points].filter(([, entry]) => entry.uncertain).map(([id]) => id);
    console.log(`  - Uncertain (barely determined by the packs): ${uncertain.join(', ') || 'none'}`);
    const sensitivity = fitSensitivity(normalized, fit);
    const dependent = [...sensitivity]
        .filter(([, s]) => isDependent(s))
        .sort((a, b) => b[1].factor - a[1].factor)
        .map(
            ([id, s]) =>
                `${id} (${Number.isFinite(s.factor) ? `x${s.factor.toFixed(1)} without` : 'only from'} ${s.family})`,
        );
    console.log(`  - Depends on a single pack: ${dependent.join(', ') || 'none'}\n`);

    const currencyIds = currencyItemIds(data);
    const zeroCurrencies = Object.fromEntries([...currencyIds].map((id) => [id, 0]));
    const resolved = resolveItemValues(items, { basePoints: fit.points, currencyIds, currencyValues: zeroCurrencies });
    checkCategory('Item Worth', ({ reportWarning }) => {
        for (const [itemId, entry] of resolved) {
            if (!items[itemId] || displayOnlyItems.has(itemId)) {
                continue; // unresolvable references are reported above; display-only items have no worth to check
            }
            if (entry.value === null) {
                reportWarning(
                    'Unknown Worth',
                    `Item "${itemId}" (${items[itemId].name.en}) is in no pack with a deal % and has nothing to derive a worth from.`,
                );
            } else if (entry.incomplete) {
                reportWarning(
                    'Partial Worth',
                    `Item "${itemId}" (${items[itemId].name.en}) contains items of unknown worth.`,
                );
            }
        }
    });

    // 10. A pack's worth (from the items' points, as the pages count it) against its own deal %: far apart, a
    // quantity or an item is probably wrong (80 instead of 1 chest made one pack worth 77x its deal % and skewed
    // the whole Deal Ranking). Diamonds count 1 (as the deal % counts them), other currencies 0: that can only make
    // a pack look cheaper, so "far below" is only reported for packs without any other currency inside.
    checkCategory('Pack Worth vs Deal %', ({ reportWarning }) => {
        const dealCurrencyValues = Object.fromEntries([...currencyIds].map((id) => [id, id === 'diamonds' ? 1 : 0]));
        const dealValues = resolveItemValues(normalized.items, {
            basePoints: fit.points,
            currencyIds,
            currencyValues: dealCurrencyValues,
        });
        for (const [id, pkg] of Object.entries(normalized.packages)) {
            if (!(pkg.price > 0) || !(pkg.deal_percentage > 0)) {
                continue;
            }
            const worth = bundleValue(pkg, dealValues);
            if (worth.incomplete || !(worth.value > 0)) {
                continue; // unknown worth: reported above
            }
            const ratio = worth.value / ((pkg.price * pkg.deal_percentage) / 100);
            const hasOtherCurrency = [...currencyFlows(pkg.contains, normalized.items, dealValues, currencyIds)].some(
                ([currencyId, qty]) => currencyId !== 'diamonds' && qty > 0,
            );
            if (ratio > PACK_WORTH_OFF || (ratio < 1 / PACK_WORTH_OFF && !hasOtherCurrency)) {
                reportWarning(
                    'Pack Worth',
                    `Package "${id}" is worth ${ratio.toFixed(1)}x what its deal % (${pkg.deal_percentage}%) says. Check its quantities and items.`,
                );
            }
        }
    });

    return finish(totalErrorCount, totalWarningCount, {
        totalItems: itemKeys.size,
        totalPackages: packageKeys.size,
        totalShops: Object.keys(exchangeShops).length,
        totalEvents: eventKeys.size,
    });
}

function finish(errorCount, warningCount, stats = {}) {
    console.log('=======================================================');
    console.log('Verification Summary:');
    if (stats.totalItems !== undefined) {
        console.log(`   - Items Scanned: ${stats.totalItems}`);
        console.log(`   - Packages Scanned: ${stats.totalPackages}`);
        console.log(`   - Exchange Shops Scanned: ${stats.totalShops}`);
        console.log(`   - Events Scanned: ${stats.totalEvents}`);
    }
    console.log(`   - Total Errors: ${errorCount}`);
    console.log(`   - Total Warnings: ${warningCount}`);
    console.log('=======================================================');

    if (errorCount > 0) {
        console.log(`\nVerification FAILED with ${errorCount} error(s). Please resolve the broken references above.\n`);
        process.exit(1);
    } else if (warningCount > 0) {
        console.log(
            `\nVerification PASSED with ${warningCount} warning(s). All references and dependencies are resolved.\n`,
        );
        process.exit(0);
    } else {
        console.log('\nVerification PASSED! All references and dependencies are fully resolved.\n');
        process.exit(0);
    }
}

verifyData().catch((error) => {
    console.error(error);
    process.exit(1);
});

/** True for an existing "YYYY-MM-DD" date (not e.g. 2026-02-30). */
function isRealDate(text) {
    const [year, month, date] = String(text).split('-').map(Number);
    const day = new Date(Date.UTC(year, month - 1, date));
    return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === text;
}
