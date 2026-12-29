import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    activeLocks,
    coinPackPrice,
    eventItemTotals,
    eventSelection,
    hasOutsideCurrency,
    offerPurchaseCost,
    outsideCurrencyId,
    shopProgress,
    withLock,
    withoutShopLocks,
} from '../../webapp/src/core/event-plan.js';

const data = {
    events: { bazaar: {}, mine_event: {}, plain: {} },
    exchange_shops: {
        bazaar_shop: { event_id: 'bazaar', currency_item_id: 'coin', offers: {} },
        vip_shop: { currency_item_id: 'diamonds', offers: {} },
        hunt_shop: { event_id: 'plain', currency_item_id: 'lion', offers: {} },
    },
    mines: { the_mine: { event_id: 'mine_event', currency_item_id: 'pickaxe' } },
    packages: {
        bazaar_pack: { event_id: 'bazaar', contains: { coin: 100 } },
        plain_pack: { event_id: 'plain', contains: { gem: 1 } },
    },
};

test('a tab stands for an event with its shop and mine, or for a shop without event', () => {
    assert.deepEqual(eventSelection(data, 'event:bazaar'), {
        eventId: 'bazaar',
        shopId: 'bazaar_shop',
        shop: data.exchange_shops.bazaar_shop,
        mineId: null,
        mine: null,
    });
    const mine = eventSelection(data, 'event:mine_event');
    assert.equal(mine.mineId, 'the_mine');
    assert.equal(mine.shopId, null);
    assert.deepEqual(eventSelection(data, 'shop:vip_shop'), {
        eventId: null,
        shopId: 'vip_shop',
        shop: data.exchange_shops.vip_shop,
    });
    assert.equal(eventSelection(data, 'event:nope'), null);
    assert.equal(eventSelection(data, 'shop:nope'), null);
    assert.equal(eventSelection(data, ''), null);
});

test('a shop whose currency also comes from outside the packs', () => {
    const { packages, exchange_shops: shops } = data;
    assert.equal(hasOutsideCurrency(packages, shops.vip_shop), true, 'no event: diamonds come from elsewhere too');
    assert.equal(hasOutsideCurrency(packages, shops.bazaar_shop), false, 'a pack gives the coin');
    assert.equal(hasOutsideCurrency(packages, shops.hunt_shop), true, 'no pack of the event gives lion coins');
    assert.equal(hasOutsideCurrency(packages, null), false);
});

test('a coin of an event shop costs the best price per coin of the packs on sale, leaving out flagged deals', () => {
    const shop = { event_id: 'bazaar', currency_item_id: 'coin' };
    const packages = {
        cheap_daily: { event_id: 'bazaar', price: 500, contains: { coin: 80 }, exclude_from_cost: true },
        regular: { event_id: 'bazaar', price: 1000, contains: { coin: 100, gem: 5 } },
        big: { event_id: 'bazaar', price: 5000, contains: { coin: 510 } },
        other_event: { event_id: 'other', price: 100, contains: { coin: 100 } },
        withdrawn: { event_id: 'bazaar', price: 100, contains: { coin: 100 }, on_sale: false },
        no_coin: { event_id: 'bazaar', price: 100, contains: { gem: 1 } },
    };
    const sale = { activeEventIds: new Set(['bazaar']) };
    // The 6.25 of the flagged deal doesn't count; the 9.8 of the big pack beats the regular pack's 10.
    assert.ok(Math.abs(coinPackPrice(packages, shop, sale) - 5000 / 510) < 1e-9);
    // No pack sells the coin (or the shop has no event): no price, only a worth.
    assert.equal(coinPackPrice({ no_coin: packages.no_coin }, shop, sale), null);
    assert.equal(coinPackPrice(packages, { currency_item_id: 'diamonds' }, sale), null);
    assert.equal(coinPackPrice(packages, null, sale), null);
    // Only flagged packs sell it: no price either.
    assert.equal(coinPackPrice({ cheap_daily: packages.cheap_daily }, shop, sale), null);
});

test('the currency a user can enter an amount of: the coin, or the diamonds of the Encounters', () => {
    const packages = { gem_pack: { event_id: 'bazaar', contains: { coin: 5 } } };
    const withPoints = {
        event_id: 'bazaar',
        currency_item_id: 'coin',
        point_purchase: { currency_item_id: 'diamonds' },
    };
    assert.equal(
        outsideCurrencyId(packages, withPoints),
        'diamonds',
        'the packs give the coin: the diamonds are entered',
    );
    assert.equal(outsideCurrencyId({}, withPoints), 'coin', 'no pack gives the coin: it is entered');
    assert.equal(outsideCurrencyId(packages, { event_id: 'bazaar', currency_item_id: 'coin' }), null);
    assert.equal(outsideCurrencyId(packages, undefined), null);
});

test('locks: set, change, unset (a new object each time); only those of a running event count', () => {
    const none = {};
    const one = withLock(none, 'vip_shop', 'gem', 2);
    assert.deepEqual(one, { 'vip_shop:gem': 2 });
    assert.deepEqual(none, {}, 'the old object is left alone');
    assert.deepEqual(withLock(one, 'vip_shop', 'gem', 0), { 'vip_shop:gem': 0 }, '0 = never buy');
    assert.deepEqual(withLock(one, 'vip_shop', 'gem', null), {});

    const locks = { 'vip_shop:gem': 1, 'bazaar_shop:x': 1, 'hunt_shop:y': 1, 'gone_shop:z': 1 };
    assert.deepEqual(activeLocks(locks, data.exchange_shops, ['bazaar']), ['vip_shop:gem', 'bazaar_shop:x']);
    assert.deepEqual(activeLocks(undefined, data.exchange_shops, []), []);
    assert.deepEqual(withoutShopLocks(locks, 'bazaar_shop'), {
        'vip_shop:gem': 1,
        'hunt_shop:y': 1,
        'gone_shop:z': 1,
    });
    assert.deepEqual(withoutShopLocks(undefined, 'bazaar_shop'), {});
});

test('everything the plan gets from an event, sorted by worth', () => {
    const plan = {
        purchases: [
            { pkg: { event_id: 'bazaar' }, count: 2 },
            { pkg: { event_id: 'other' }, count: 5 },
        ],
        exchanges: [
            { shopId: 'bazaar_shop', offer: { item_id: 'hat', quantity: 3 }, count: 2 },
            { shopId: 'other_shop', offer: { item_id: 'ignored', quantity: 1 }, count: 1 },
        ],
        tiersReached: [{ shopId: 'bazaar_shop', reward: { ticket: 4 } }],
        pointPurchases: [{ shopId: 'bazaar_shop', count: 2, free: 3 }],
    };
    const shop = {
        currency_item_id: 'coin',
        point_purchase: {
            currency_item_id: 'diamonds',
            currency_cost: 100,
            rolls: [[{ contains: { prize: 4 }, probability: 0.5 }]],
        },
    };
    const worth = { gem: 1, hat: 10, ticket: 0.5, diamonds: 0.1, coin: 99, prize: 20 };
    const totals = eventItemTotals(
        plan,
        { eventId: 'bazaar', shopId: 'bazaar_shop', shop, mine: null, dug: null },
        {
            partsOf: () => [
                { id: 'gem', qty: 5 },
                { id: 'coin', qty: 100 },
            ],
            worthOf: (id) => worth[id] ?? null,
        },
    );
    // 2 packs x (5 gems, 100 coins); 2 offers x 3 hats; the tier's tickets; the Encounters give 2 prizes each, (2 bought
    // + 3 free) of them, and the 2 bought cost 100 diamonds each. The shop's coins are spent there, so they are left out.
    assert.deepEqual(totals, [
        { id: 'prize', qty: 10, worth: 200 },
        { id: 'hat', qty: 6, worth: 60 },
        { id: 'gem', qty: 10, worth: 10 },
        { id: 'ticket', qty: 4, worth: 2 },
        { id: 'diamonds', qty: -200, worth: -20 },
    ]);
});

test('a shop’s progress points: the Encounters (bought and free) and the coins spent on offers', () => {
    const plan = {
        pointPurchases: [{ shopId: 'bazaar_shop', count: 2, free: 3 }],
        exchanges: [
            { shopId: 'bazaar_shop', offer: { currency_cost: 20 }, count: 2 },
            { shopId: 'bazaar_shop', offer: { currency_cost: 100 }, count: 1 },
            { shopId: 'other_shop', offer: { currency_cost: 999 }, count: 1 },
        ],
    };
    const shop = { points_per_currency: 5, point_purchase: { points: 10 } };
    // (2 + 3) Encounters x 10 points; (2 x 20 + 100) coins x 5 points.
    assert.deepEqual(shopProgress(plan, 'bazaar_shop', shop), { encounters: 50, spent: 700, total: 750 });
    // A shop without Encounters counts 1 point per coin.
    assert.deepEqual(shopProgress(plan, 'bazaar_shop', {}), { encounters: 0, spent: 140, total: 140 });
});

test('a dug mine adds its loot, wishes and progress rewards; the pickaxes are left out', () => {
    const mine = { currency_item_id: 'pickaxe', progress_rewards: { 5: { gem: 2 } } };
    const dug = {
        normalRewards: { gem: 1.5, pickaxe: 3 },
        wishes: [
            { reward: { hat: 1 }, count: 2 },
            { reward: { crown: 1 }, count: 0 },
        ],
        progressReached: [5],
    };
    const plan = { purchases: [], exchanges: [], tiersReached: [], pointPurchases: [] };
    const totals = eventItemTotals(
        plan,
        { eventId: 'mine_event', shopId: null, shop: null, mine, dug },
        { partsOf: () => [], worthOf: () => 1 },
    );
    assert.deepEqual(totals.map(({ id, qty }) => [id, qty]).sort(), [
        ['gem', 3.5],
        ['hat', 2],
    ]);
});

// A stand-in weekly plan: `totalPoints` at `rate` points per Banknote, buying `count` of one offer.
const costPlan = (count) => ({
    rate: 2,
    totalPoints: 1000,
    exchanges: count ? [{ shopId: 'bazaar_shop', offerKey: 'gem', count }] : [],
});
const costOf = (plan, nextPoints, extra = {}) => {
    const seen = [];
    const result = offerPurchaseCost({
        plan,
        shopId: 'bazaar_shop',
        offerKey: 'gem',
        offerWorth: 300,
        capacity: 5,
        lockedOffers: { 'vip_shop:other': 2 },
        solve: (locks) => {
            seen.push(locks);
            return { totalPoints: nextPoints, lockShortfalls: [], ...extra };
        },
    });
    return { result, seen };
};

test('what an offer not bought yet costs: its worth plus what the plan loses to fit one more', () => {
    // The plan loses 100 points = 50 Banknotes by buying one more.
    const { result, seen } = costOf(costPlan(0), 900);
    assert.deepEqual(result, { banknotes: 350, last: false });
    assert.deepEqual(seen, [{ 'vip_shop:other': 2, 'bazaar_shop:gem': 1 }], 'its own lock changes, the others stay');
});

test('what a bought offer costs: its worth minus what the plan loses without its last purchase', () => {
    const { result, seen } = costOf(costPlan(3), 800);
    assert.deepEqual(result, { banknotes: 200, last: true });
    assert.deepEqual(seen, [{ 'vip_shop:other': 2, 'bazaar_shop:gem': 2 }], 'one lower than the plan buys');
    assert.equal(costOf(costPlan(1), 100).seen[0]['bazaar_shop:gem'], 0);
    assert.equal(costOf(costPlan(3), 0).result.banknotes, 0, 'never below 0');
});

test('an offer the spend can not fit one more of, or that has no room, is out of reach', () => {
    const short = { lockShortfalls: [{ key: 'bazaar_shop:gem', wanted: 1, got: 0 }] };
    assert.deepEqual(costOf(costPlan(0), 900, short).result, { outOfReach: true });
    const other = { lockShortfalls: [{ key: 'vip_shop:other', wanted: 2, got: 1 }] };
    assert.equal(costOf(costPlan(0), 900, other).result.banknotes, 350, 'another lock falling short is not this one');
    const full = offerPurchaseCost({
        ...{},
        plan: costPlan(0),
        shopId: 'bazaar_shop',
        offerKey: 'gem',
        offerWorth: 1,
        capacity: 0,
        solve: () => assert.fail('no solve'),
    });
    assert.deepEqual(full, { outOfReach: true });
});

test('a plan without a Banknote rate has no offer prices', () => {
    assert.equal(costOf({ ...costPlan(0), rate: NaN }, 900).result, null);
});
