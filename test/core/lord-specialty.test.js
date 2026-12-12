import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    changeTalent,
    decodeBuild,
    emptyBuild,
    encodeBuild,
    isLocked,
    isReachable,
    pointsLeft,
    raiseBlock,
    requirementsMet,
    requirements,
    seasonTree,
    spentPoints,
    talentRows,
    talentValue,
    unmetRequirement,
} from '../../webapp/src/core/lord-specialty.js';

const talent = (id, unlockLevel, maxLevel, values, requires) => ({
    id,
    unlock_level: unlockLevel,
    max_level: maxLevel,
    values,
    requires,
});
const lord = {
    talents: [
        talent('a', 1, 5, [3, 6, 10, 16, 24]),
        talent('b', 1, 1),
        talent('c', 5, 3, [10, 20, 30]),
        talent('d', 5, 2, [10, 20]),
        talent('e', 45, 5),
        // Needs talent c (index 2) at its max level.
        talent('f', 10, 3, undefined, 'c'),
    ],
};
const MAX_LEVEL = 10;

test('points spent', () => {
    assert.equal(spentPoints([5, 1, 0, 2, 0]), 8);
    assert.deepEqual(emptyBuild(lord), [0, 0, 0, 0, 0, 0]);
});

test('a build needs the highest unlock level of its talents and a level per point', () => {
    const needs = (build) => requirements(lord, build, MAX_LEVEL);
    assert.deepEqual(needs([0, 0, 0, 0, 0]), { spent: 0, unlockLevel: 0, level: 0, extra: 0 });
    // Unlock level above the points: the level unlocks the talent.
    assert.deepEqual(needs([0, 0, 1, 0, 0]), { spent: 1, unlockLevel: 5, level: 5, extra: 0 });
    // More points than the unlock level: one level per point.
    assert.deepEqual(needs([5, 1, 1, 0, 0]), { spent: 7, unlockLevel: 5, level: 7, extra: 0 });
    // More points than the season's levels: extra points for the rest.
    assert.deepEqual(needs([5, 1, 3, 2, 0]), { spent: 11, unlockLevel: 5, level: 10, extra: 1 });
});

test('the points left and whether the player can have the build', () => {
    assert.equal(pointsLeft([5, 1, 0, 0, 0], { level: 8, extra: 2 }), 4);
    assert.equal(pointsLeft([5, 1, 0, 0, 0], { level: 4, extra: 0 }), -2);
    assert.equal(isReachable(lord, [5, 1, 0, 0, 0], { level: 6, extra: 0 }), true);
    // Enough points, but the level doesn't unlock talent c.
    assert.equal(isReachable(lord, [0, 0, 1, 0, 0], { level: 4, extra: 5 }), false);
    // The level unlocks everything, extra points pay for the rest.
    assert.equal(isReachable(lord, [5, 1, 1, 0, 0], { level: 5, extra: 2 }), true);
    assert.equal(isReachable(lord, [5, 1, 1, 0, 0], { level: 5, extra: 1 }), false);
});

test('a talent takes points up to its max level, but not below its unlock level', () => {
    assert.equal(raiseBlock(lord, [0, 0, 0, 0, 0], 2, MAX_LEVEL), null);
    assert.equal(raiseBlock(lord, [0, 1, 0, 0, 0], 1, MAX_LEVEL), 'maxed');
    // The player's level doesn't unlock talent c (Lv.5) yet.
    assert.equal(raiseBlock(lord, [0, 0, 0, 0, 0], 2, 4), 'locked');
    assert.equal(isLocked(lord.talents[2], 4), true);
    assert.equal(isLocked(lord.talents[2], 5), false);
    assert.equal(isLocked(lord.talents[4], 44), true);
    assert.equal(isLocked(lord.talents[4], 45), false);
});

test('a talent needs its required talent at max level', () => {
    // f (index 5) requires c (index 2, max 3).
    assert.equal(unmetRequirement(lord, [0, 0, 2, 0, 0, 0], 5), 2);
    assert.equal(unmetRequirement(lord, [0, 0, 3, 0, 0, 0], 5), null);
    // No requirement: nothing unmet.
    assert.equal(unmetRequirement(lord, [0, 0, 0, 0, 0, 0], 0), null);
    assert.equal(raiseBlock(lord, [0, 0, 2, 0, 0, 0], 5, MAX_LEVEL), 'requires');
    assert.equal(raiseBlock(lord, [0, 0, 3, 0, 0, 0], 5, MAX_LEVEL), null);
    // The level still comes first.
    assert.equal(raiseBlock(lord, [0, 0, 3, 0, 0, 0], 5, 9), 'locked');
    assert.equal(requirementsMet(lord, [0, 0, 3, 0, 0, 2]), true);
    // c lowered after f got points: the points stay, but the build isn't reachable.
    assert.equal(requirementsMet(lord, [0, 0, 2, 0, 0, 2]), false);
    assert.equal(requirementsMet(lord, [0, 0, 2, 0, 0, 0]), true);
    assert.equal(isReachable(lord, [0, 0, 3, 0, 0, 2], { level: 10, extra: 0 }), true);
    assert.equal(isReachable(lord, [0, 0, 2, 0, 0, 2], { level: 10, extra: 0 }), false);
});

test('changing a talent stays within 0 and its max level', () => {
    assert.deepEqual(changeTalent(lord, [0, 0, 0, 0, 0], 0, 1), [1, 0, 0, 0, 0]);
    assert.deepEqual(changeTalent(lord, [0, 0, 0, 0, 0], 0, -1), [0, 0, 0, 0, 0]);
    assert.deepEqual(changeTalent(lord, [0, 1, 0, 0, 0], 1, 1), [0, 1, 0, 0, 0]);
});

test('the value at a talent level', () => {
    assert.equal(talentValue(lord.talents[0], 3), 10);
    assert.equal(talentValue(lord.talents[0], 0), null);
    assert.equal(talentValue(lord.talents[1], 1), null);
});

test('the build as text and back', () => {
    const build = [5, 1, 0, 2, 0, 0];
    assert.deepEqual(encodeBuild(lord, build), { lord: '5102', season: '' });
    assert.deepEqual(encodeBuild(lord, emptyBuild(lord)), { lord: '', season: '' });
    assert.deepEqual(decodeBuild(lord, { lord: '5102' }), build);
    assert.deepEqual(decodeBuild(lord, {}), [0, 0, 0, 0, 0, 0]);
    assert.deepEqual(decodeBuild(lord, null), [0, 0, 0, 0, 0, 0]);
    // Too high for the talent: capped; not a digit: 0; extra digits and a season sequence without a season: ignored.
    assert.deepEqual(decodeBuild(lord, { lord: '9x9999999', season: '5' }), [5, 0, 3, 2, 5, 3]);
});

test("the season's talents come after the lord's and share its points and level", () => {
    const season = { talents: [talent('s1', 1, 3, [1, 2, 3]), talent('s2', 20, 1)] };
    const tree = seasonTree(lord, season);
    assert.deepEqual(
        tree.talents.map(({ id, season }) => [id, season ?? false]),
        [...lord.talents.map(({ id }) => [id, false]), ['s1', true], ['s2', true]],
    );
    // The lord's sequence and the season's are separate, each positional on its own.
    assert.deepEqual(decodeBuild(tree, { lord: '5102' }), [5, 1, 0, 2, 0, 0, 0, 0]);
    assert.deepEqual(decodeBuild(tree, { lord: '5102', season: '21' }), [5, 1, 0, 2, 0, 0, 2, 1]);
    assert.deepEqual(encodeBuild(tree, [5, 1, 0, 2, 0, 0, 2, 0]), { lord: '5102', season: '2' });
    // A lord's later talents (a new level at the end of its list) don't move the season's digits.
    const grown = seasonTree({ talents: [...lord.talents, talent('g', 65, 2)] }, season);
    assert.deepEqual(decodeBuild(grown, { lord: '5102', season: '21' }), [5, 1, 0, 2, 0, 0, 0, 2, 1]);
    // One pool: a season talent's point is spent from the same level, and its unlock level counts.
    assert.deepEqual(requirements(tree, [5, 1, 0, 0, 0, 0, 2, 1], 50), {
        spent: 9,
        unlockLevel: 20,
        level: 20,
        extra: 0,
    });
    assert.equal(pointsLeft([5, 1, 0, 0, 0, 0, 2, 1], { level: 20, extra: 0 }), 11);
    assert.equal(isReachable(tree, [0, 0, 0, 0, 0, 0, 0, 1], { level: 19, extra: 5 }), false);
    // The lord itself is untouched.
    assert.equal(lord.talents.length, 6);
});

test('the tree rows by unlock level', () => {
    assert.deepEqual(
        talentRows(lord).map(({ level, talents }) => [level, talents.map(({ index }) => index)]),
        [
            [1, [0, 1]],
            [5, [2, 3]],
            [10, [5]],
            [45, [4]],
        ],
    );
});
