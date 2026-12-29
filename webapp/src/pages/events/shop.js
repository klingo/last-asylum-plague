/**
 * The event's exchange shop: offers by unlock stage with their ratios and locks ("must buy"), the bonus tiers
 * and the note on what the locks cost.
 */
import { planOptions } from '../../ui/valuation.js';
import { solveWeeklyPlan } from '../../core/planner.js';
import { getSettings, updateSettings } from '../../ui/settings.js';
import { offerWeeklyCapacity } from '../../core/catalog.js';
import { hasOtherSource as itemHasOtherSource } from '../../core/item-sources.js';
import {
    activeLocks,
    coinPackPrice,
    extraToLeaveAlone,
    lockSpendGap,
    withLock,
    withoutShopLocks,
} from '../../core/event-plan.js';
import { itemDisplayName, itemLinkName, bundleLabel } from '../../ui/labels.js';
import { banknotesAmount, buyBadge, hydrateItemIcons } from '../../ui/html.js';
import { gridHeader, gridRow, gridTable, gridSection } from '../../ui/grid.js';
import { enableInfoTooltips } from '../../ui/tooltip.js';
import { infoIconHtml } from '../../ui/info-icon.js';
import { t, tHtml, getLocale, localizedName } from '../../ui/i18n.js';
import { formatThousands } from '../../ui/format.js';
import { ratioCellHtml, ratioScale } from '../../ui/ratio-bar.js';
import { ctx } from './state.js';
import { WIDE, cell, headerCell, iconHtml, numCell } from './cells.js';
import { extraFor, maxSpendOf, overridesKey, pageOverrides, selection } from './context.js';
import { lockNote, shopHeading, shopNote, shopSection, shopTable } from './elements.js';

// itemId -> whether any pack or another shop gives it (for the "Only here" badge), per shop.
const otherSourceCache = new Map();

/** Shop offers grouped by unlock stage (unlock amount once per group); rows the plan buys stand out. */
function renderShop({ shopId, shop }) {
    shopSection.hidden = !shop;
    if (!shop) {
        return;
    }
    const locale = getLocale();
    const plan = ctx.valuation.plan;
    const coinWorth = ctx.valuation.worth(shop.currency_item_id);
    // What a coin costs: at the best price of the packs that sell it (not for random offers, which can't be planned);
    // else, with no pack selling it, what it is worth on the next-best offer.
    const settings = getSettings();
    const packPrice = shop.random_offers
        ? null
        : coinPackPrice(ctx.data.packages, shop, {
              activeEventIds: new Set(settings.activeEvents),
              seasonalPasses: settings.seasonalPasses,
          });
    const coinCost = packPrice ?? coinWorth;
    shopHeading.textContent = localizedName(shop.name, locale);
    shopNote.hidden = !shop.random_offers;
    const bought = new Map(plan.exchanges.filter((e) => e.shopId === shopId).map((e) => [e.offerKey, e.count]));
    const offers = Object.entries(shop.offers || {}).map(([offerKey, offer]) => {
        const b = ctx.valuation.bundle({ contains: { [offer.item_id]: offer.quantity } }, 0);
        return {
            offerKey,
            offer,
            count: bought.get(offerKey) || 0,
            worth: b.worth,
            ratio: coinCost > 0 && !b.incomplete ? b.worth / (offer.currency_cost * coinCost) : null,
        };
    });
    const maxRatio = ratioScale(offers.map((o) => o.ratio));
    // Banknote amounts: whole numbers for event shops; the VIP Shop's are small, so 1 decimal (2 below 1).
    const smallest = Math.min(
        ...offers.flatMap((o) => [o.worth, o.offer.currency_cost * coinCost]).filter((x) => x > 0),
    );
    const decimals = shop.event_id ? 0 : smallest < 1 ? 2 : 1;
    const bn = (value) => banknotesAmount(value, decimals);
    const stages = [...new Set(offers.map((o) => o.offer.unlock_points || 0))].sort((a, b) => a - b);
    const coinIcon = iconHtml(shop.currency_item_id);
    // Random offers (Recluse Merchant): no weekly count, just whether an offer is worth its coins when it shows up.
    const worthBuying = (o) => (shop.random_offers ? o.ratio >= 1 : o.count > 0);
    const buyCell = (o) => {
        if (shop.random_offers) {
            return o.ratio === null
                ? ''
                : o.ratio >= 1
                  ? buyBadge(t('events.buy'))
                  : `<span class="text-dim">${tHtml('events.skip')}</span>`;
        }
        return o.count ? buyBadge(`×${formatThousands(o.count)}`) : '';
    };

    // Most purchases per week (daily limits also shown per day, e.g. "7 (1/day)").
    const limitHtml = (offer) => {
        const perWeek = formatThousands(offerWeeklyCapacity(offer, shop));
        return offer.limit_type === 'daily'
            ? `${perWeek}&nbsp;<span class="text-dim">(${tHtml('events.perDay', { count: formatThousands(offer.purchase_limit) })})</span>`
            : perWeek;
    };
    // "Must buy" locks (not for random offers, which can't be planned).
    const lockable = !shop.random_offers;
    const lockCell = (offerKey, offer) => {
        const key = `${shopId}:${offerKey}`;
        const isFixed = key in (getSettings().lockedOffers || {});
        const count = isFixed ? getSettings().lockedOffers[key] : 0;
        const limit = offerWeeklyCapacity(offer, shop);
        const toggle = `<button type="button" class="lock-toggle" data-lock="${offerKey}" aria-pressed="${isFixed}" title="${tHtml('events.lock')}" aria-label="${tHtml('events.lock')}">${isFixed ? '🔒' : '🔓'}</button>`;
        const amount = isFixed
            ? `<input type="number" class="lock-count" data-lock-count="${offerKey}" min="0" max="${limit}" step="1" value="${Math.min(count, limit)}" title="${tHtml('events.lockCount')}" aria-label="${tHtml('events.lockCount')}" />`
            : '';
        // Count first, lock on the right; right-aligned like the other number columns.
        return numCell(`<span class="lock-cell">${amount}${toggle}</span>`);
    };
    const onlyHereBadge = (offer) =>
        hasOtherSource(shopId, offer.item_id)
            ? ''
            : ` <span class="only-here" title="${tHtml('events.onlyHereHint')}">${tHtml('events.onlyHere')}</span>`;

    const groups = stages.map((stage) => {
        const heading =
            stages.length > 1
                ? gridSection(
                      stage > 0 ? t('events.unlockAt', { points: formatThousands(stage) }) : t('events.unlockStart'),
                  )
                : '';
        const rows = offers
            .filter((o) => (o.offer.unlock_points || 0) === stage)
            .sort((a, b) => (b.ratio ?? 0) - (a.ratio ?? 0))
            .map(({ offerKey, offer, count, worth, ratio }) =>
                gridRow(
                    [
                        cell(
                            `${iconHtml(offer.item_id)}<span>${itemLinkName(ctx.data.items, offer.item_id, locale)} ×${formatThousands(offer.quantity)}${onlyHereBadge(offer)}</span>`,
                            'item-cell',
                        ),
                        numCell(limitHtml(offer), WIDE),
                        numCell(`${formatThousands(offer.currency_cost)} ${coinIcon}`),
                        numCell(coinCost > 0 ? bn(offer.currency_cost * coinCost) : t('common.dash'), WIDE),
                        numCell(bn(worth), WIDE),
                        numCell(ratioCellHtml(ratio, maxRatio)),
                        lockable ? lockCell(offerKey, offer) : '',
                        numCell(buyCell({ count, ratio })),
                    ],
                    { buy: worthBuying({ count, ratio }) },
                ),
            );
        return heading + rows.join('');
    });

    const reached = new Set(plan.tiersReached.filter((tier) => tier.shopId === shopId).map((tier) => tier.threshold));
    const tierRows = Object.keys(shop.bonus_tiers || {})
        .map(Number)
        .sort((a, b) => a - b)
        .map((threshold) => {
            const reward = shop.bonus_tiers[String(threshold)];
            const b = ctx.valuation.bundle({ contains: reward }, 0);
            const firstItem = Object.keys(reward)[0];
            return gridRow(
                [
                    cell(
                        `${iconHtml(firstItem)}${tHtml('events.bonusTier', { threshold: formatThousands(threshold) })}: ${bundleLabel(reward, ctx.data.items, locale)}`,
                        'item-cell',
                    ),
                    numCell(t('common.dash'), WIDE),
                    numCell(t('common.dash')),
                    numCell(t('common.dash'), WIDE),
                    numCell(bn(b.worth), WIDE),
                    numCell(''),
                    lockable ? numCell('') : '',
                    numCell(reached.has(threshold) ? buyBadge(`✓ ${tHtml('events.reached')}`) : ''),
                ],
                { buy: reached.has(threshold) },
            );
        });

    const header = gridRow([
        headerCell('events.table.offer'),
        headerCell('common.table.limit', true, true),
        headerCell('events.table.cost', true),
        // The Banknote cost is derived (coins × what a coin costs or is worth), not a price: say so.
        gridHeader(
            `${infoIconHtml(t(packPrice === null ? 'events.costBanknotesInfo' : 'events.costBanknotesInfoPacks'))}${tHtml('events.table.costBanknotes')}`,
            {
                num: true,
                wide: true,
            },
        ),
        headerCell('common.table.worth', true, true),
        headerCell('common.table.ratio', true),
        lockable ? headerCell('events.table.mustBuy', true) : '',
        headerCell(shop.random_offers ? 'events.table.buyIfOffered' : 'common.table.buy', true),
    ]);
    shopTable.innerHTML = gridTable(
        header,
        `${groups.join('')}${tierRows.length > 0 ? `${gridSection(tHtml('events.bonusSection'))}${tierRows.join('')}` : ''}`,
    );
    shopTable.classList.toggle('events-shop-grid--locks', lockable);
    hydrateItemIcons(shopTable);
    enableInfoTooltips(shopTable);
    wireLocks(shopId, shop);
}

/** Saves the "Must buy" locks of the shop table (the whole weekly plan follows them). */
function wireLocks(shopId, shop) {
    // `count` null = unlock; 0 = never buy; otherwise exactly that many per week.
    const save = (offerKey, count) =>
        updateSettings({ lockedOffers: withLock(getSettings().lockedOffers, shopId, offerKey, count) });
    shopTable.querySelectorAll('[data-lock]').forEach((button) => {
        button.addEventListener('click', () => {
            const offerKey = button.dataset.lock;
            const locked = `${shopId}:${offerKey}` in (getSettings().lockedOffers || {});
            // Locking starts at the weekly limit; the count field can lower it, down to 0 (never).
            save(offerKey, locked ? null : offerWeeklyCapacity(shop.offers[offerKey], shop));
        });
    });
    shopTable.querySelectorAll('[data-lock-count]').forEach((input) => {
        input.addEventListener('change', () => {
            const offerKey = input.dataset.lockCount;
            const limit = offerWeeklyCapacity(shop.offers[offerKey], shop);
            save(offerKey, Math.min(limit, Math.max(0, Math.round(Number(input.value) || 0))));
        });
    });
}

/** Whether any pack (nested) or another shop's offer gives the item (no "Only here" badge then), per shop. */
function hasOtherSource(shopId, itemId) {
    const cacheKey = `${shopId}:${itemId}`;
    if (!otherSourceCache.has(cacheKey)) {
        otherSourceCache.set(cacheKey, itemHasOtherSource(ctx.data, shopId, itemId));
    }
    return otherSourceCache.get(cacheKey);
}

// How long a batch of the lock note's solves may take in all: they block the page, and the plans with a big extra are
// the slow ones.
const LOCK_NOTE_MS = 4000;

/**
 * The lock note's plans: `solve(overrides)` solves the weekly plan again with the page's settings and `overrides`, and
 * throws once `LOCK_NOTE_MS` are used up (each solve gets what is left as its time limit).
 */
function lockSolver() {
    const deadline = Date.now() + LOCK_NOTE_MS;
    return (overrides) => {
        const seconds = (deadline - Date.now()) / 1000;
        if (seconds <= 0) {
            throw new Error('The lock note ran out of time');
        }
        return solveWeeklyPlan(
            ctx.valuation.highs,
            ctx.data,
            planOptions(ctx.data, getSettings(), { ...pageOverrides(), ...overrides, timeLimit: seconds }),
        );
    };
}

/**
 * What the fixed offers of shop `shopId` (of event `eventId`, if any) do to the plan, by solving it again, kept in
 * `ctx.lockCache` in two parts: `cost` (the worth they cost, with the extra set now) and, whatever extra is set (the
 * search always ends at the same figure), `baseline` (the plan without the locks and the event's extra) and `needed`
 * (the extra Banknotes for the event that give back what the locks take, see `extraToLeaveAlone`). Changing only the
 * extra therefore solves just the cost again. A part that ran out of time is null (`needed` null: the search only).
 */
function computeLockEffect(shopId, eventId, { costKey, searchKey }) {
    const cache = ctx.lockCache;
    const lockedOffers = withoutShopLocks(getSettings().lockedOffers, shopId);
    const withExtra = (extra) => ({ extraEventBanknotes: { ...getSettings().extraEventBanknotes, [eventId]: extra } });
    let unlocked = null;
    if (cache.costKey !== costKey) {
        try {
            unlocked = lockSolver()({ lockedOffers });
        } catch {
            // Too slow: the cost stays unknown.
        }
        cache.costKey = costKey;
        cache.cost = unlocked && (unlocked.totalPoints - ctx.valuation.plan.totalPoints) / ctx.valuation.rate;
    }
    if (cache.searchKey !== searchKey) {
        cache.searchKey = searchKey;
        cache.baseline = null;
        cache.needed = null;
        const solve = lockSolver();
        try {
            // The event left alone: neither this shop's locks nor its extra Banknotes.
            cache.baseline = extraFor(eventId) === 0 && unlocked ? unlocked : solve({ lockedOffers, ...withExtra(0) });
            if (eventId) {
                const current = extraFor(eventId) === 0 ? ctx.valuation.plan : solve(withExtra(0));
                cache.needed = extraToLeaveAlone({
                    eventId,
                    baseline: cache.baseline,
                    current,
                    extra: 0,
                    maxExtra: maxSpendOf(eventId),
                    solve: (extra) => solve(withExtra(extra)),
                }).needed;
            }
        } catch {
            // Too slow: whatever isn't solved yet stays unknown.
        }
    }
}

/**
 * The note on the tab of a shop with locks: the worth the shop's fixed offers cost (the plan without this shop's locks
 * minus the plan with them). While they leave the other packs alone and fit the spend that is all it says; else a
 * warning: how much of the weekly spend they take from the other packs (against the plan without the locks and the
 * event's extra), the extra Banknotes for the event that would give it back and the fixed amounts the spend can't
 * cover. Other tabs only say which shops' locks share the weekly spend. The solves block the page for seconds, so
 * without `compute` a note that isn't cached yet shows a placeholder, to be drawn again with `compute` after the page
 * has been painted.
 */
function renderLockNote({ compute = true } = {}) {
    const shops = ctx.data.exchange_shops || {};
    const active = activeLocks(getSettings().lockedOffers, shops, getSettings().activeEvents);
    lockNote.hidden = active.length === 0;
    if (active.length === 0) {
        return;
    }
    const { shopId, eventId } = selection() ?? {};
    const lockedShops = [...new Set(active.map((key) => key.split(':')[0]))];
    if (!lockedShops.includes(shopId)) {
        lockNote.className = 'lock-note text-dim';
        lockNote.textContent = t('events.lockElsewhere', {
            shops: lockedShops.map((shopId) => localizedName(shops[shopId].name)).join(', '),
        });
        return;
    }
    const own = active.filter((key) => key.split(':')[0] === shopId);
    // The search doesn't depend on the extra set for the event, the cost does.
    const settings = getSettings();
    const withoutExtra = eventId
        ? { ...settings, extraEventBanknotes: { ...settings.extraEventBanknotes, [eventId]: 0 } }
        : settings;
    const keys = {
        costKey: `${JSON.stringify(settings)}|${overridesKey()}|${shopId}`,
        searchKey: `${JSON.stringify(withoutExtra)}|${overridesKey()}|${shopId}`,
    };
    if (ctx.lockCache.costKey !== keys.costKey || ctx.lockCache.searchKey !== keys.searchKey) {
        if (!compute) {
            lockNote.className = 'lock-note text-dim';
            lockNote.textContent = t('common.calculating');
            return;
        }
        computeLockEffect(shopId, eventId, keys);
    }
    const { cost, baseline, needed } = ctx.lockCache;
    if (cost === null || baseline === null) {
        lockNote.className = 'lock-note text-dim';
        lockNote.textContent = t('events.lockTooComplex');
        return;
    }
    const taken = eventId ? lockSpendGap(ctx.valuation.plan, baseline, eventId) : 0;
    // Fixed amounts the spend can't fully cover: the plan bought as many as possible.
    const shortfalls = (ctx.valuation.plan.lockShortfalls || []).map(({ key, wanted, got }) => {
        const [offerShopId, offerKey] = key.split(':');
        const offer = shops[offerShopId]?.offers?.[offerKey];
        return `<li><span>${offer ? itemDisplayName(ctx.data.items, offer.item_id, getLocale()) : offerKey}</span><span>${tHtml(
            'events.lockShortfallItem',
            { got: formatThousands(got), wanted: formatThousands(wanted) },
        )}</span></li>`;
    });
    const count = formatThousands(own.length);
    const worth = banknotesAmount(Math.max(0, cost));
    // Fixed offers that leave everything else alone: a quiet panel with what they cost.
    if (taken < 1 && shortfalls.length === 0) {
        lockNote.className = 'plan-tile lock-note';
        lockNote.innerHTML = `<div class="plan-tile__label">${tHtml('events.lockTitle', { count })}</div>
            <ul class="plan-list"><li><span>${tHtml('events.lockCost')}</span><span>${worth}</span></li></ul>`;
        return;
    }
    // Otherwise a warning: what they cost, what they take from the other packs, and the extra that gives it back
    // (the total for the event, in hundreds: the same whatever the extra already set).
    const stat = (label, value, className = '') =>
        `<div class="lock-note__stat${className}"><div class="lock-note__label">${label}</div><div class="lock-note__value">${value}</div></div>`;
    // No extra to suggest where more than the event's packs can take would be needed, or where working it out took too long.
    const suggest = taken >= 1 && (needed === null || needed > extraFor(eventId));
    const stats = [
        taken >= 1 ? stat(tHtml('events.lockTaken'), banknotesAmount(taken)) : '',
        stat(tHtml('events.lockCost'), worth),
        suggest
            ? stat(
                  tHtml('events.lockExtra'),
                  needed === null ? t('common.dash') : banknotesAmount(Math.ceil(needed / 100) * 100),
                  ' lock-note__stat--fix',
              )
            : '',
    ];
    lockNote.className = 'plan-tile lock-note lock-note--warn';
    lockNote.innerHTML = `<div class="lock-note__head"><span class="lock-note__icon" aria-hidden="true">⚠</span>${tHtml('events.lockWarnTitle', { count })}</div>
        <div class="lock-note__stats">${stats.join('')}</div>
        ${suggest ? `<div class="lock-note__hint text-dim">${tHtml(needed === null ? 'events.lockExtraUnknown' : 'events.lockExtraHint')}</div>` : ''}
        ${
            shortfalls.length > 0
                ? `<div class="lock-note__short text-warn">${tHtml('events.lockShortfall')}</div><ul class="plan-list text-warn">${shortfalls.join('')}</ul>`
                : ''
        }`;
}

export { renderLockNote, renderShop };
