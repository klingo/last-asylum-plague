/**
 * A lord's talent (specialty skill) build (`data/lord_specialty.json`, Lord Specialty page): what it needs (the
 * Specialty level and extra Specialty Skill Points), what's left of the player's points, whether a talent can take
 * one more point, and the build as a short URL text.
 *
 * - A build is the level of every talent of the lord, in the data's order (0 = not taken).
 * - Every Specialty level gives 1 point, skill books give extra points; every talent level costs 1 point. A talent
 *   unlocks at its `unlock_level`, so a build needs the highest unlock level of its talents, and its points.
 * - A talent may `require` another of its tree at its max level (Super Frenzy needs Frenzy): it takes no points
 *   before, and a build that has them anyway (the requirement was lowered later) isn't reachable.
 * - A setup is the player's `{ level, extra }`: their Specialty level and their extra points.
 * - A tree is a lord, with the season's own talents (`seasonTree`, Season 02: Frozen Era, the same for every lord) after
 *   its own while there is a season; they cost the same Specialty points and count for the same level.
 * - A build as text is two digit sequences, the lord's talents and the season's (`encodeBuild`): each is positional
 *   on its own, so the season ending drops one sequence, and a lord's new talents (higher levels, added at the end of
 *   its list) leave the existing digits as they are.
 *
 * Pure module (no DOM/i18n), shared with Node scripts.
 */

/** The lord's tree with the season's talents after its own, marked `season: true` (a third column in the game). */
function seasonTree(lord, season) {
    return { ...lord, talents: [...lord.talents, ...season.talents.map((talent) => ({ ...talent, season: true }))] };
}

/** A build without any points. */
function emptyBuild(lord) {
    return lord.talents.map(() => 0);
}

function spentPoints(build) {
    return build.reduce((sum, points) => sum + points, 0);
}

/** True for a talent the player's Specialty `level` doesn't unlock (yet). */
function isLocked(talent, level) {
    return talent.unlock_level > level;
}

/**
 * The index of the talent that talent `index` requires while that one isn't at its max level; null when it needs
 * none or the requirement is met.
 */
function unmetRequirement(lord, build, index) {
    const id = lord.talents[index].requires;
    if (!id) {
        return null;
    }
    const required = lord.talents.findIndex((talent) => talent.id === id);
    return required >= 0 && build[required] < lord.talents[required].max_level ? required : null;
}

/** True when every talent with points has its requirement met (points kept after the requirement was lowered don't). */
function requirementsMet(lord, build) {
    return lord.talents.every((talent, index) => !build[index] || unmetRequirement(lord, build, index) === null);
}

/**
 * Why talent `index` can't take one more point at the player's `level`: 'locked' (level too low), 'requires' (its
 * required talent isn't maxed) or 'maxed'; null if it can.
 */
function raiseBlock(lord, build, index, level) {
    const talent = lord.talents[index];
    if (isLocked(talent, level)) {
        return 'locked';
    }
    if (unmetRequirement(lord, build, index) !== null) {
        return 'requires';
    }
    return build[index] >= talent.max_level ? 'maxed' : null;
}

/** The build with talent `index` one point higher (or lower with `delta` -1), clamped to 0 … max_level. */
function changeTalent(lord, build, index, delta) {
    const next = [...build];
    next[index] = Math.max(0, Math.min(lord.talents[index].max_level, next[index] + delta));
    return next;
}

/**
 * What a build needs: `spent` points, the Specialty `level` that unlocks its talents and gives as many of its points
 * as the season allows, and the extra points for the rest (only beyond `maxLevel`). `unlockLevel` is the highest
 * unlock level of its talents. An empty build needs level 0.
 */
function requirements(lord, build, maxLevel) {
    const spent = spentPoints(build);
    const unlockLevel = Math.max(
        0,
        ...lord.talents.filter((talent, index) => build[index] > 0).map((talent) => talent.unlock_level),
    );
    const level = Math.max(unlockLevel, Math.min(spent, maxLevel));
    return { spent, unlockLevel, level, extra: Math.max(0, spent - level) };
}

/** The player's points not spent by the build (negative: the build needs more than they have). */
function pointsLeft(build, { level, extra }) {
    return level + extra - spentPoints(build);
}

/** True when the player can have the build: their level unlocks its talents, their points pay for it, requirements hold. */
function isReachable(lord, build, setup) {
    const { unlockLevel } = requirements(lord, build, setup.level);
    return unlockLevel <= setup.level && pointsLeft(build, setup) >= 0 && requirementsMet(lord, build);
}

/** The value of a talent at its level 1 … max_level (`values`), or null for talents without values. */
function talentValue(talent, level) {
    return talent.values && level >= 1 ? talent.values[Math.min(level, talent.values.length) - 1] : null;
}

/**
 * The build as text: `{ lord, season }`, one digit per talent in the data's order in each, the trailing zeros dropped
 * ("5050003").
 */
function encodeBuild(tree, build) {
    const digits = (isSeason) =>
        build
            .filter((points, index) => Boolean(tree.talents[index].season) === isSeason)
            .join('')
            .replace(/0+$/, '');
    return { lord: digits(false), season: digits(true) };
}

/**
 * A build from its text (`{ lord, season }`, as `encodeBuild` makes it): missing or bad digits count 0, levels above a
 * talent's max_level are capped.
 */
function decodeBuild(tree, text) {
    const digits = { false: String(text?.lord ?? ''), true: String(text?.season ?? '') };
    const next = { false: 0, true: 0 };
    return tree.talents.map((talent) => {
        const isSeason = Boolean(talent.season);
        const points = Number.parseInt(digits[isSeason][next[isSeason]++], 10);
        return Number.isFinite(points) ? Math.min(points, talent.max_level) : 0;
    });
}

/** The tree's rows: per unlock level (ascending) its talents with their index in the build. */
function talentRows(lord) {
    const rows = new Map();
    lord.talents.forEach((talent, index) => {
        if (!rows.has(talent.unlock_level)) {
            rows.set(talent.unlock_level, []);
        }
        rows.get(talent.unlock_level).push({ talent, index });
    });
    return [...rows].sort(([a], [b]) => a - b).map(([level, talents]) => ({ level, talents }));
}

export {
    seasonTree,
    emptyBuild,
    spentPoints,
    isLocked,
    unmetRequirement,
    requirementsMet,
    raiseBlock,
    changeTalent,
    requirements,
    pointsLeft,
    isReachable,
    talentValue,
    encodeBuild,
    decodeBuild,
    talentRows,
};
