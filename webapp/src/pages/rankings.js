/**
 * Deal Ranking: every package and pass on sale this week and the withdrawn ones (`on_sale: false`, "limited", never
 * bought), ranked by worth ÷ price, with what the weekly plan buys of it ("Buy / week", bundles and picks, packs
 * bought for a shop's bonus tiers). "Plan only" shows just the shopping
 * list, the Type pills filter by kind; a pack the plan buys can be skipped for now (`skippedPackages`, core/skips.js:
 * the plan is solved again without it, on every page).
 */
import { startPage } from '../ui/page.js';
import '../styles/pages/rankings.css';
import { mountValuationPage } from '../ui/valuation-page.js';
import { getSettings, updateSettings } from '../ui/settings.js';
import { dayStartMs, gameDay } from '../core/schedule.js';
import { skipUntilDay, activeSkips, expandSkips } from '../core/skips.js';
import { notBoughtReasons } from '../core/plan-view.js';
import { formatMoment } from '../ui/datetime.js';
import { packageWeeklyCapacity, isOnSale, purchaseType } from '../core/catalog.js';
import { packageDisplayName, packageDisplayText } from '../ui/labels.js';
import { banknotesAmount, buyBadge, escapeHtml, hydrateItemIcons } from '../ui/html.js';
import {
    gridCell,
    gridNum,
    gridHeader,
    gridRow,
    gridTable,
    gridSection,
    gridDetails,
    buyForTiersHtml,
    detailsToggleHtml,
    wireDetailsToggles,
    breakdownParts,
} from '../ui/grid.js';
import { enableInfoTooltips } from '../ui/tooltip.js';
import { requiresIconHtml, infoIconHtml } from '../ui/info-icon.js';
import { t, getLocale, enumLabel, formatDays, tHtml } from '../ui/i18n.js';
import { formatThousands, computeTieFlags } from '../ui/format.js';
import { ratioBarHtml, ratioScale } from '../ui/ratio-bar.js';

const searchInput = document.getElementById('search-input');
const showMode = document.getElementById('show-mode');
const typeFilter = document.getElementById('type-filter');
const rankingMeta = document.getElementById('ranking-meta');
const rankingTable = document.getElementById('ranking-table');
const rankingEmpty = document.getElementById('ranking-empty');

let data = null;
let valuation = null;
let entries = [];
const expandedKeys = new Set();
// Filters of this page (not saved): everything or only what the plan buys, and the Type pills shown (none = all).
let planOnly = false;
const shownTypes = new Set();

/**
 * "Buy" cell: how many the best plan for your weekly spend buys out of what's on sale this week,
 * e.g. "3 / 7", "1 / month" (monthly pass), "1 / 2 weeks" (biweekly pass), "2 / ∞" (no limit). Lifetime-limited packs aren't part of
 * the weekly plan: "once" / "3× total". A pack the plan leaves out says why when it isn't just the spend:
 * "in Weekly Pass" (a bundle the plan buys includes it), "other pick" (only one of its group can be bought).
 * A withdrawn pack says "limited": it isn't on sale right now.
 * "doesn't fit" marks a good deal (ratio clearly above 1.0) left out because whole purchases don't fit your
 * exact spend. A pack bought below ratio 1.0 for a shop's bonus tiers says so ("for the bonus tiers").
 */
function buyCountHtml(entry) {
    const { planned, capacity, limitType } = entry;
    if (entry.withdrawn) {
        return `<span class="text-dim">${tHtml('rankings.buyLimited')}</span>${infoIconHtml(t('rankings.buyLimitedTip'))}`;
    }
    if (limitType === 'lifetime') {
        return capacity === 1 ? t('rankings.once') : t('rankings.lifetimeTotal', { count: formatThousands(capacity) });
    }
    // Monthly / biweekly passes: the plan counts a weekly share; show whole purchases per period.
    const periodic = limitType === 'monthly' || limitType === 'biweekly';
    const count = periodic ? Math.round(planned / capacity) : Math.round(planned);
    if (count === 0 && entry.notBought) {
        const { kind, name } = entry.notBought;
        const [label, tip] =
            kind === 'bundle'
                ? [t('rankings.buyInBundle', { name }), t('rankings.buyInBundleTip', { name })]
                : [t('rankings.buyOtherInGroup'), t('rankings.buyOtherInGroupTip', { name })];
        return `<span class="text-dim">${label}</span>${infoIconHtml(tip)}`;
    }
    const countHtml = count > 0 ? buyBadge(`×${formatThousands(count)}`) : '0';
    let limit = Number.isFinite(capacity) ? formatThousands(capacity) : '∞';
    if (limitType === 'monthly') {
        limit = t('common.perMonth');
    } else if (limitType === 'biweekly') {
        limit = t('common.perTwoWeeks');
    }
    if (count === 0 && entry.rank && entry.ratio > 1.005) {
        return `<span class="text-dim">${tHtml('rankings.buyNoFit')}</span>`;
    }
    const html = `${countHtml}<span class="text-dim buy-limit">&nbsp;/&nbsp;${limit}</span>`;
    return count > 0 && entry.forTiers ? buyForTiersHtml(html) : html;
}

/** The small Skip button of a pack the plan buys (the plan is made again without it, see core/skips.js). */
function skipButtonHtml(entry) {
    const label = tHtml('rankings.skipLabel', { name: escapeHtml(entry.plainName) });
    return `<button type="button" class="skip-btn" data-skip="${entry.packageId}" aria-label="${label}">${tHtml('rankings.skip')}</button>`;
}

/**
 * A skipped pack in the Buy cell: "Skipped" with when the skip ends, or, for a higher tier carried along by the skip
 * of a lower one, with why.
 */
function skippedHtml(entry) {
    const note =
        entry.skipCause === entry.packageId
            ? t('rankings.skippedUntil', { date: formatMoment(dayStartMs(entry.skipUntil)) })
            : t('rankings.skippedNeeds', { name: entry.causeName });
    return `<span class="text-dim">${tHtml('rankings.skipped')}</span>${infoIconHtml(note)}`;
}

/** The Buy cell: skipped, or how many the plan buys. */
function buyHtml(entry) {
    return entry.skipCause ? skippedHtml(entry) : buyCountHtml(entry);
}

/** The Skip column: Skip on a pack the plan buys, Undo on a pack skipped by name (a tier carried along has none). */
function skipCellHtml(entry) {
    if (entry.skipCause) {
        return entry.skipCause === entry.packageId
            ? `<button type="button" class="skip-btn" data-unskip="${entry.packageId}">${tHtml('rankings.undo')}</button>`
            : '';
    }
    return entry.planned > 1e-6 ? skipButtonHtml(entry) : '';
}

/**
 * Why the plan leaves packages out although they're on sale, beyond the spend (plan-view.js `notBoughtReasons`):
 * package id -> `{ kind: 'bundle' | 'group', name }` (the bundle that includes it / the member of its group bought
 * instead).
 */
function notBoughtNames(planned, locale) {
    return new Map(
        [...notBoughtReasons(data.packages, planned)].map(([id, { kind, causeId }]) => [
            id,
            { kind, name: packageDisplayName(data.packages[causeId], locale) },
        ]),
    );
}

/**
 * Every package and pass on sale this week, and the withdrawn ones, ranked by ratio. Entries containing items of unknown
 * worth can't be compared, so they're listed after the ranking. Exchange-shop offers live on the
 * Events page.
 */
function buildEntries() {
    const locale = getLocale();
    const settings = getSettings();
    // Everything on sale this week: packages of switched-off events are hidden; lifetime-limited and withdrawn
    // packs are listed even though they don't count toward the weekly plan.
    const activeEventIds = new Set(settings.activeEvents);
    const capacityRules = { activeEventIds, includePasses: true, includeExclusives: true };
    const planned = new Map(valuation.plan.purchases.map((p) => [p.id, p.count]));
    const reasons = notBoughtNames(planned, locale);
    // The packs skipped (still running), and the higher tiers the skip takes along: package id -> the one that causes it.
    const skipCauses = expandSkips(activeSkips(settings.skippedPackages, gameDay(new Date()).day), data.packages);
    const result = [];
    for (const [id, pkg] of Object.entries(data.packages)) {
        const saleRules = { activeEventIds, seasonalPasses: settings.seasonalPasses, includeWithdrawn: true };
        if (!isOnSale(id, pkg, saleRules)) {
            continue;
        }
        const withdrawn = pkg.on_sale === false;
        const b = valuation.bundle(pkg, pkg.price);
        const capacity = packageWeeklyCapacity(pkg, capacityRules);
        // Monthly / biweekly purchases count at their weekly share (7/30, 7/14 of the price) in the weekly plan.
        const weeklyShare =
            pkg.limit_type === 'monthly' || pkg.limit_type === 'biweekly'
                ? `<span class="price-info">${infoIconHtml(t('rankings.perWeekShare', { amount: formatThousands(capacity * pkg.price, 0) }))}</span>`
                : '';
        result.push({
            key: `package:${id}`,
            packageId: id,
            plainName: packageDisplayText(pkg, locale),
            skipCause: skipCauses.get(id) || null,
            causeName: skipCauses.has(id) ? packageDisplayName(data.packages[skipCauses.get(id)], locale) : null,
            skipUntil: settings.skippedPackages?.[id],
            section: b.incomplete ? 'unknown' : 'ranked',
            type: purchaseType(pkg),
            category: pkg.category,
            name: packageDisplayName(pkg, locale),
            requires: pkg.requires,
            // A withdrawn pack's weekdays are those it once showed up on, not when it can be bought.
            availableDays: withdrawn ? null : pkg.available_days,
            withdrawn,
            priceHtml: `${weeklyShare}${banknotesAmount(pkg.price)}`,
            planned: planned.get(id) || 0,
            notBought: reasons.get(id) || null,
            // Bought below ratio 1.0 for the bonus tiers of the shop its coins go to.
            forTiers: b.ratio < 0.995 && valuation.plan.forBonusTiers(pkg),
            capacity,
            limitType: pkg.limit_type,
            worth: b.worth,
            ratio: b.ratio,
            parts: b.parts,
        });
    }

    const ranked = result
        .filter((entry) => entry.section === 'ranked' && Number.isFinite(entry.ratio))
        .sort((a, b) => b.ratio - a.ratio)
        .map((entry, index) => ({ rank: index + 1, ...entry }));
    const unknown = result.filter((entry) => entry.section === 'unknown').sort((a, b) => a.name.localeCompare(b.name));
    return [...ranked, ...unknown];
}

function ratioHtml(entry, maxRatio) {
    if (entry.section === 'unknown') {
        return t('common.dash');
    }
    return ratioBarHtml(entry.ratio, maxRatio, { digits: 3 });
}

/**
 * The Details block: the package's contents in the table's columns. On phones (Rank, Type, Category and
 * Worth hidden) the worth of all of them moves under "Buy".
 */
function detailsHtml(entry) {
    const header = gridRow([
        gridHeader('', { wide: true }),
        gridHeader(tHtml('common.table.item')),
        gridHeader('', { wide: true }),
        gridHeader(tHtml('common.table.category'), { wide: true }),
        gridHeader(tHtml('common.table.worthEach'), { num: true }),
        gridHeader('', { wide: true }),
        gridHeader(),
        gridHeader(tHtml('common.table.worth'), { num: true }),
        gridHeader(),
        gridHeader(),
    ]);
    const rows = breakdownParts(entry.parts, data, valuation).map((part) =>
        gridRow([
            gridCell('', { wide: true }),
            gridCell(part.item, { className: 'item-cell' }),
            gridCell('', { wide: true }),
            gridCell(part.category, { wide: true }),
            gridNum(part.worthEach),
            gridCell('', { wide: true }),
            gridCell(),
            gridNum(part.worth),
            gridCell(part.incomplete),
            gridCell(),
        ]),
    );
    return gridDetails(entry.key, expandedKeys, header + rows.join(''));
}

function renderTable(filtered) {
    rankingEmpty.hidden = filtered.length > 0;
    if (filtered.length === 0) {
        rankingTable.innerHTML = '';
        return;
    }
    const locale = getLocale();
    const tieFlags = computeTieFlags(filtered.map((entry) => (entry.rank ? entry.ratio.toFixed(4) : entry.key)));
    const maxRatio = ratioScale(filtered.filter((entry) => entry.rank).map((entry) => entry.ratio));
    let lastSection = null;
    const rows = filtered.map((entry, index) => {
        const heading =
            entry.section !== lastSection && entry.section !== 'ranked'
                ? gridSection(tHtml(`rankings.section.${entry.section}`))
                : '';
        lastSection = entry.section;
        const row = gridRow(
            [
                gridNum(entry.rank && !tieFlags[index] ? entry.rank : '', { wide: true }),
                gridCell(`${entry.name}${requiresIconHtml(entry.requires, data.packages, data.items, locale)}`),
                gridCell(`<span class="pill pill--${entry.type}">${enumLabel('sourceType', entry.type)}</span>`, {
                    wide: true,
                }),
                gridCell(
                    `${enumLabel('category', entry.category)}${entry.availableDays?.length ? infoIconHtml(formatDays(entry.availableDays)) : ''}`,
                    { wide: true },
                ),
                gridNum(entry.priceHtml),
                gridNum(buyHtml(entry), { className: 'skip-cell' }),
                gridCell(skipCellHtml(entry), { className: 'skip-cell' }),
                gridNum(banknotesAmount(entry.worth), { wide: true }),
                gridNum(ratioHtml(entry, maxRatio)),
                gridCell(detailsToggleHtml(entry.key, expandedKeys)),
            ],
            {
                buy: entry.planned > 1e-6,
                // Skipped, or left out because a bundle (Weekly Pass) or another member of its group is bought instead.
                dim: Boolean(entry.skipCause) || (Boolean(entry.notBought) && entry.planned <= 1e-6),
            },
        );
        return `${heading}${row}${detailsHtml(entry)}`;
    });

    const header = gridRow([
        gridHeader(tHtml('common.table.rank'), { num: true, wide: true }),
        gridHeader(tHtml('rankings.table.name')),
        gridHeader(tHtml('rankings.table.type'), { wide: true }),
        gridHeader(tHtml('common.table.category'), { wide: true }),
        gridHeader(tHtml('common.table.price'), { num: true }),
        gridHeader(tHtml('common.table.buy'), { num: true }),
        gridHeader(),
        gridHeader(tHtml('common.table.worth'), { num: true, wide: true }),
        gridHeader(tHtml('common.table.ratio'), { num: true }),
        gridHeader(),
    ]);
    rankingTable.innerHTML = gridTable(header, rows.join(''));
    hydrateItemIcons(rankingTable);
    enableInfoTooltips(rankingTable);
    wireDetailsToggles(rankingTable, expandedKeys);
}

/** "All / Plan only" and one pill per purchase type on sale (none ticked = every type). */
function renderFilters() {
    const chip = (attrs, label, pressed) =>
        `<button type="button" class="toggle-chip" ${attrs} aria-pressed="${pressed}">${label}</button>`;
    showMode.innerHTML =
        chip('data-show="all"', t('rankings.showAll'), !planOnly) +
        chip('data-show="plan"', t('rankings.showPlan'), planOnly);
    const types = [...new Set(entries.map((entry) => entry.type))];
    for (const type of [...shownTypes]) {
        if (!types.includes(type)) {
            shownTypes.delete(type);
        }
    }
    typeFilter.innerHTML = types
        .map((type) => chip(`data-type="${type}"`, enumLabel('sourceType', type), shownTypes.has(type)))
        .join('');
}

function applyFilters() {
    const search = searchInput.value.trim().toLowerCase();
    renderTable(
        entries.filter(
            (entry) =>
                (!planOnly || entry.planned > 1e-6) &&
                (shownTypes.size === 0 || shownTypes.has(entry.type)) &&
                (!search || `${entry.name} ${enumLabel('category', entry.category)}`.toLowerCase().includes(search)),
        ),
    );
}

function rebuild() {
    entries = buildEntries();
    const plan = valuation.plan;
    rankingMeta.textContent = t('rankings.planShort', {
        purchases: formatThousands(plan.purchases.length),
        spent: formatThousands(plan.regularSpent, 0),
        budget: formatThousands(plan.budget, 0),
        count: formatThousands(entries.filter((entry) => entry.rank).length),
    });
    renderFilters();
    applyFilters();
}

startPage('rankings', {
    async init(loaded) {
        data = loaded;
        const { recompute } = mountValuationPage(data, {
            render: (next) => {
                valuation = next;
                rebuild();
            },
        });
        // Skip / Undo: saved with the settings, which makes every page plan again (a skip lasts until the week or the
        // pack's event / pass is over).
        rankingTable.addEventListener('click', (event) => {
            const button = event.target.closest('button[data-skip], button[data-unskip]');
            if (!button) {
                return;
            }
            const skipped = { ...getSettings().skippedPackages };
            if (button.dataset.skip) {
                const id = button.dataset.skip;
                skipped[id] = skipUntilDay(id, data.packages[id], gameDay(new Date()).day, data);
            } else {
                delete skipped[button.dataset.unskip];
            }
            updateSettings({ skippedPackages: skipped });
        });
        searchInput.addEventListener('input', applyFilters);
        showMode.addEventListener('click', (event) => {
            const button = event.target.closest('[data-show]');
            if (button) {
                planOnly = button.dataset.show === 'plan';
                renderFilters();
                applyFilters();
            }
        });
        typeFilter.addEventListener('click', (event) => {
            const button = event.target.closest('[data-type]');
            if (button) {
                const { type } = button.dataset;
                if (shownTypes.has(type)) {
                    shownTypes.delete(type);
                } else {
                    shownTypes.add(type);
                }
                renderFilters();
                applyFilters();
            }
        });
        await recompute();
    },
    onLocaleChange: rebuild,
});
