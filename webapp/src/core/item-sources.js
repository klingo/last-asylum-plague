/**
 * How many units of one item a purchase gives, nested at any depth (`createUnitCounter`: Item Sources, Event
 * Shops):
 * - contents count in full (a Tempered Steel breaks down into 4 Refined Iron, ... = 256 Cloth);
 * - a pick-one chest counts as picking this item (its best `select_count` options);
 * - a random chest counts at its expected amount (flagged `random`);
 * - a generic item counts where it can be used (1 generic Speedup = 1 Construction Speedup).
 * Recipes (`crafted_from`) and `value_equivalent` aren't contents, so they don't count (a Lv.3 Sharp
 * Beak is worth 9 Lv.1 but can't be turned into them).
 *
 * Also which items the pages list at all: only base items, since containers stand for their contents and a crafting
 * chain shows as its top item (`isContainerItem`, `itemChainTops`: Item Priorities; `sourcesListing`: Item Sources and
 * the item links of labels.js).
 *
 * Pure module (no DOM/i18n), shared with Node scripts.
 */

import { itemKind, selectCount, choicePools, substituteTargets } from './items.js';

const NONE = Object.freeze({ units: 0, random: false });

/**
 * An item made of other items (chests, supplies, choice chests, omni shards, the gear-material chain
 * above Cloth): it only stands for what it contains. Item Priorities and Item Sources list just the
 * base items.
 */
function isContainerItem(item) {
    return ['equivalent', 'random', 'choice', 'contains', 'substitute'].includes(itemKind(item));
}

/**
 * `{ lowerId, convertible }` if the item is one level of a chain, else null:
 * - a reversible chain (4 Leather ⇄ 1 Brass): convertible, the levels really turn into each other;
 * - a value level (`value_equivalent` with one entry: a Lv.3 Sharp Beak is worth exactly 9 Lv.1): worth
 *   only, the levels can't be converted.
 */
function chainLink(item) {
    const contains = Object.entries(item?.contains || {});
    if (item?.reversible && contains.length === 1) {
        return { lowerId: contains[0][0], convertible: true };
    }
    const equivalent = Object.entries(item?.value_equivalent || {});
    if (equivalent.length === 1) {
        return { lowerId: equivalent[0][0], convertible: false };
    }
    return null;
}

/** A value level (Lv.3 / Lv.5 Sharp Beak): its own item with its own sources, worth a multiple of the level below. */
function isValueLevel(item) {
    return chainLink(item)?.convertible === false;
}

/**
 * Base item -> top item of every chain (4 Cloth ⇄ 1 Leather ⇄ ... ⇄ 1 Tempered Steel; Lv.1 → Lv.3 → Lv.5
 * Sharp Beak by value). The base carries the chain's value (a priority on it spreads up the chain), but
 * pages list the chain under its top item, the one players think in (Tempered Steel rather than Cloth).
 * `convertibleOnly`: only chains whose levels really turn into each other (Item Sources counts across
 * those levels, but not across value levels).
 */
function itemChainTops(items, { convertibleOnly = false } = {}) {
    const linkOf = (item) => {
        const link = chainLink(item);
        return link && (link.convertible || !convertibleOnly) ? link : null;
    };
    const parentOf = new Map();
    for (const [id, item] of Object.entries(items)) {
        const link = linkOf(item);
        if (link) {
            parentOf.set(link.lowerId, id);
        }
    }
    const tops = new Map();
    for (const childId of parentOf.keys()) {
        if (linkOf(items[childId])) {
            continue; // not the base of its chain
        }
        let top = childId;
        while (parentOf.has(top)) {
            top = parentOf.get(top);
        }
        tops.set(childId, top);
    }
    return tops;
}

/**
 * Unit counter for `targetId`. Returns `{ ofItem(id), ofBundle({ contains, choice }) }`, each giving
 * `{ units, random }` per one of that item / one purchase of that bundle.
 */
function createUnitCounter(items, targetId) {
    const memo = new Map();

    function ofContents(contents, visiting) {
        let units = 0;
        let random = false;
        for (const [id, qty] of Object.entries(contents || {})) {
            const r = ofItem(id, visiting);
            units += qty * r.units;
            random = random || (r.random && r.units > 0);
        }
        return { units, random };
    }

    function ofChoice(choice, visiting) {
        const options = (choice?.choices || [])
            .map((option) => ofContents(option, visiting))
            .sort((a, b) => b.units - a.units)
            .slice(0, selectCount(choice));
        return {
            units: options.reduce((sum, o) => sum + o.units, 0),
            random: options.some((o) => o.random && o.units > 0),
        };
    }

    function ofItem(id, visiting = new Set()) {
        if (id === targetId) {
            return { units: 1, random: false };
        }
        if (memo.has(id)) {
            return memo.get(id);
        }
        const item = items[id];
        if (!item || visiting.has(id)) {
            return NONE;
        }
        visiting.add(id);
        let result = NONE;
        // A value_equivalent isn't contents (a Lv.3 Sharp Beak can't be turned into Lv.1), nor is a recipe.
        switch (itemKind(item)) {
            case 'random': {
                let units = 0;
                for (const drop of item.drop_table) {
                    units += drop.probability * ofContents(drop.contains, visiting).units;
                }
                result = { units, random: units > 0 };
                break;
            }
            case 'choice':
                result = ofChoice(item.choice, visiting);
                break;
            case 'contains':
                result = ofContents(item.contains, visiting);
                break;
            case 'substitute':
                for (const [target, qty] of substituteTargets(item)) {
                    const r = ofItem(target, visiting);
                    if (qty * r.units > result.units) {
                        result = { units: qty * r.units, random: r.random };
                    }
                }
                break;
        }
        visiting.delete(id);
        memo.set(id, result);
        return result;
    }

    function ofBundle({ contains, choice } = {}) {
        const fixed = ofContents(contains);
        const picked = choicePools(choice).map((pool) => ofChoice(pool, new Set()));
        return {
            units: picked.reduce((sum, r) => sum + r.units, fixed.units),
            random: fixed.random || picked.some((r) => r.random),
        };
    }

    return { ofItem: (id) => ofItem(id), ofBundle };
}

/**
 * Whether the item can also be had other than from this shop's offers: from any pack (nested, not a withdrawn
 * one) or from another shop's offer. (Event Shops marks an offer whose item has no other source as "Only here".)
 */
function hasOtherSource(data, shopId, itemId) {
    const counter = createUnitCounter(data.items, itemId);
    const fromPacks = Object.entries(data.packages).some(
        ([, pkg]) => pkg.on_sale !== false && counter.ofBundle(pkg).units > 0,
    );
    const fromShops = Object.entries(data.exchange_shops || {}).some(
        ([otherId, other]) =>
            otherId !== shopId &&
            Object.values(other.offers || {}).some((offer) => counter.ofItem(offer.item_id).units > 0),
    );
    return fromPacks || fromShops;
}

/**
 * The items Item Sources lists, and which one to open for any item. Only base items: a container (e.g. Herb
 * Level Supply) just stands for what it contains, and its contents are found through it anyway. Crafting
 * chains appear once, as their top item (Tempered Steel, not Cloth), counted in their base. Value levels
 * (Lv.1 / Lv.3 / Lv.5 Sharp Beak: worth 9:1, not convertible) are listed each, with their own sources.
 * Returns `{ listed: Set, chainBaseOf: Map topId -> baseId, sourcesItemFor(itemId) }`, where
 * `sourcesItemFor` gives the listed item to open for `itemId` (a chain base opens its top), or null.
 */
function sourcesListing(items) {
    const chainTops = itemChainTops(items, { convertibleOnly: true });
    const chainBaseOf = new Map([...chainTops].map(([baseId, topId]) => [topId, baseId]));
    const listed = new Set(
        Object.entries(items)
            .filter(([id, item]) => !isContainerItem(item) || chainBaseOf.has(id) || isValueLevel(item))
            .filter(([id]) => !chainTops.has(id))
            .map(([id]) => id),
    );
    const sourcesItemFor = (itemId) => (listed.has(itemId) ? itemId : (chainTops.get(itemId) ?? null));
    return { listed, chainBaseOf, sourcesItemFor };
}

export { createUnitCounter, hasOtherSource, isContainerItem, isValueLevel, itemChainTops, sourcesListing };
