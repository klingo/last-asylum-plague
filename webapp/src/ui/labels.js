/**
 * Display-only naming helpers shared by the pages (tier suffixes, source-type pills). Names are
 * HTML-escaped (pages insert them as markup; data names like "<Hero> Shard" contain brackets),
 * except the `...Text` variants for plain-text use (e.g. the item picker).
 */
import { localizedName, t } from './i18n.js';
import { formatThousands } from './format.js';
import { escapeHtml } from './html.js';
import { itemSourcesHref } from './url.js';
import { sourcesListing } from '../core/item-sources.js';
import { gameDay, weekdayIndex } from '../core/schedule.js';

/** A package's plain-text name, with a localized "(Tier N)" suffix when it belongs to a tier ladder. */
function packageDisplayText(pkg, locale) {
    const name = localizedName(pkg.name, locale);
    return pkg.tier != null ? `${name} ${t('common.tierSuffix', { tier: pkg.tier })}` : name;
}

/** packageDisplayText, HTML-escaped. */
function packageDisplayName(pkg, locale) {
    return escapeHtml(packageDisplayText(pkg, locale));
}

/** An item's plain-text name (its id when the data has none). */
function itemDisplayText(items, itemId, locale) {
    return localizedName(items?.[itemId]?.name, locale) || itemId;
}

/** itemDisplayText, HTML-escaped. */
function itemDisplayName(items, itemId, locale) {
    return escapeHtml(itemDisplayText(items, itemId, locale));
}

// The Item Sources listing per items object (computed once per page).
const listings = new WeakMap();

/**
 * `html` (usually the item's name) as a link to Item Sources for `itemId` ("where do I get this?"), or as it
 * is for items Item Sources doesn't list (chests, supplies: their contents are listed instead).
 */
function itemLinkHtml(items, itemId, html) {
    if (!listings.has(items)) {
        listings.set(items, sourcesListing(items));
    }
    const target = listings.get(items).sourcesItemFor(itemId);
    return target ? `<a class="item-link" href="${escapeHtml(itemSourcesHref(target))}">${html}</a>` : html;
}

/** itemDisplayName, linked to Item Sources (see itemLinkHtml). */
function itemLinkName(items, itemId, locale) {
    return itemLinkHtml(items, itemId, itemDisplayName(items, itemId, locale));
}

/** "<Shop> - <Item> ×<qty>" name of an exchange-shop offer (a shop can sell one item in several sizes). */
function offerDisplayName(shop, offer, items, locale) {
    const item = itemDisplayName(items, offer.item_id, locale);
    return `${escapeHtml(localizedName(shop.name, locale))} - ${item} ×${formatThousands(offer.quantity)}`;
}

/** "Item ×qty + Item ×qty" label of a choice option / ingredient list. */
function bundleLabel(contents, items, locale) {
    return Object.entries(contents)
        .map(([id, qty]) => `${itemDisplayName(items, id, locale)} ×${formatThousands(qty)}`)
        .join(' + ');
}

/** The plain-text name of option `index` of a choice pool (its `names`), '' when the pool doesn't name its options. */
function choiceOptionText(pool, index, locale) {
    return localizedName(pool.names?.[index], locale);
}

/** Label of a planner conversion step (acquire.js): open, craft, pick, substitute. */
function conversionLabel(conversion, items, locale) {
    const name = itemDisplayName(items, conversion.itemId, locale);
    if (conversion.kind === 'substitute') {
        return t('conversion.substitute', {
            item: name,
            target: itemDisplayName(items, conversion.targetId, locale),
        });
    }
    if (conversion.kind === 'craft' && conversion.ingredients) {
        return t('conversion.recipe', {
            item: name,
            ingredients: bundleLabel(conversion.ingredients, items, locale),
        });
    }
    if (conversion.kind === 'pick') {
        return t('conversion.pick', { item: name, option: bundleLabel(conversion.option, items, locale) });
    }
    return t(`conversion.${conversion.kind}`, { item: name });
}

// The kinds of the schedule (core/schedule.js `scheduleRuns`) in the order the Calendar and Today list them, with their
// labels. The last two have no recorded runs and a box of their own on the Calendar (the event rotations and the
// Kingdom War), so only Today knows them.
const SCHEDULE_KIND_LABELS = {
    event: 'calendar.schedule.groupEvents',
    ingame: 'calendar.schedule.groupIngame',
    alliance: 'calendar.schedule.groupAlliance',
    holiday: 'calendar.schedule.groupHoliday',
    pass: 'calendar.schedule.groupPasses',
    track: 'calendar.schedule.groupTracks',
    rotation: 'calendar.schedule.groupRotations',
    kingdom_war: 'calendar.schedule.groupKingdomWar',
};
const SCHEDULE_KINDS = Object.keys(SCHEDULE_KIND_LABELS);

/** Today's weekday index (of the game day), Monday = 0 (weekly limits reset on Monday). */
function todayWeekdayIndex() {
    return weekdayIndex(gameDay(new Date()).day);
}

export {
    SCHEDULE_KIND_LABELS,
    SCHEDULE_KINDS,
    packageDisplayText,
    packageDisplayName,
    itemDisplayText,
    itemDisplayName,
    itemLinkHtml,
    itemLinkName,
    offerDisplayName,
    bundleLabel,
    choiceOptionText,
    todayWeekdayIndex,
    conversionLabel,
};
