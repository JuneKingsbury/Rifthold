/**
 * @file Recommended objectives: once the tutorial is over, a single hint about the
 * next step that moves the colony forward.
 *
 * The hint walks COLONY_MILESTONES in order (Void Nexus waves, realm tiers, full
 * realm chains), since each one raises the colonist cap. Once those are all
 * reached it keeps going until every realm chain's boss is defeated.
 *
 * Nothing here is stored. The hint is recomputed from game state each time, so a
 * step the player finished early (out of order) is skipped automatically, and a
 * step the player cannot act on (a chain still behind its crypt ward) moves the
 * hint on to the next milestone instead of leaving them stuck.
 *
 * @par Thread Safety:
 *      Not thread-safe. Reads live game state on the main thread.
 */
import { REALMS, COLONY_MILESTONES } from '../core/config.js';
import { isColonyMilestoneSatisfied } from '../entities/waves.js';

// Blocked: this milestone's next step can't be acted on now, so try a later milestone.
const BLOCKED = { blocked: true };

/**
 * @brief Realm keys of one chain, in chain order.
 * @param {string} chain Realm chain key, e.g. 'verdant'.
 * @return {Array<string>} Realm keys sorted by chainOrder.
 */
function chainRealms(chain) {
    return Object.keys(REALMS)
        .filter(k => REALMS[k].chain === chain)
        .sort((a, b) => REALMS[a].chainOrder - REALMS[b].chainOrder);
}

/**
 * @brief Every realm chain except scouting, easiest first.
 *
 * A chain's difficulty is its easiest realm's, which puts the chains in the same
 * order as the crypt ward ladder.
 *
 * @return {Array<string>} Chain keys.
 */
function orderedChains() {
    const easiest = {};
    for (const def of Object.values(REALMS)) {
        if (def.scoutingMode) continue;
        easiest[def.chain] = Math.min(easiest[def.chain] ?? Infinity, def.difficulty ?? 0);
    }
    return Object.keys(easiest).sort((a, b) => easiest[a] - easiest[b]);
}

const completed = (game, realmKey) => !!game.exploration?.completedRealms?.has(realmKey);
const researched = (game, key) => !!game.research?.isResearched(key);
const builtCount = (game, type) => game.mapIndex?.getStructurePositions(type)?.size || 0;
const anchorCrypt = (game, chain) => game.ruins?.list?.find(r => r.anchor && r.anchor.chain === chain) || null;
const chainComplete = (game, chain) => chainRealms(chain).every(k => completed(game, k));

/**
 * @brief Whether the player can work on a chain at all right now.
 *
 * Demo-locked chains never open. A chain with an anchor crypt opens when its ward
 * lifts. A chain without one (saves from before anchors) uses the exploration
 * system's own Rift Gate gating.
 *
 * @param {object} game Game instance.
 * @param {string} chain Chain key.
 * @return {boolean} True if the chain's first step can be acted on.
 */
function chainOpen(game, chain) {
    const first = chainRealms(chain)[0];
    if (!first || game.exploration?.isRealmDemoLocked?.(game, first)) return false;
    const crypt = anchorCrypt(game, chain);
    if (crypt) return !crypt.ward;
    return game.exploration?._chainOpen ? game.exploration._chainOpen(game, REALMS[first]) : true;
}

/**
 * @brief How far the player has got in a chain, for choosing which one to recommend.
 * @param {object} game Game instance.
 * @param {string} chain Chain key.
 * @return {number} Higher means further along. Realms count far more than crypt steps.
 */
function chainProgress(game, chain) {
    let score = 10 * chainRealms(chain).filter(k => completed(game, k)).length;
    const crypt = anchorCrypt(game, chain);
    if (crypt && crypt.state !== 'sealed') score += 1;
    if (crypt?.anchor?.attuned) score += 1;
    return score;
}

/**
 * @brief The chain to recommend next: the open, unfinished chain the player is furthest into.
 *
 * Ties (including "no progress anywhere") go to the easier chain, so a fresh
 * colony is pointed at Verdant first and the endgame follows the ward ladder.
 *
 * @param {object} game Game instance.
 * @return {string|null} Chain key, or null if no unfinished chain is open.
 */
function pickChain(game) {
    const chains = orderedChains().filter(c => !chainComplete(game, c) && chainOpen(game, c));
    let best = null;
    let bestScore = -1;
    for (const chain of chains) {
        const score = chainProgress(game, chain);
        if (score > bestScore) { best = chain; bestScore = score; }
    }
    return best;
}

/**
 * @brief The next unfinished step in a chain, up to and including one realm tier.
 * @param {object} game Game instance.
 * @param {string} chain Chain key.
 * @param {number} upToOrder Highest chainOrder the milestone needs.
 * @return {object|null} A step, BLOCKED, or null if every step up to that tier is done.
 */
function chainStep(game, chain, upToOrder) {
    const realms = chainRealms(chain).filter(k => REALMS[k].chainOrder <= upToOrder);
    if (realms.every(k => completed(game, k))) return null;

    if (!researched(game, 'planar_rift')) return { kind: 'research', research: 'planar_rift', purpose: 'rifts' };

    // A modded realm may name its own research gate.
    const gated = realms.find(k => !completed(game, k) && REALMS[k].research && !researched(game, REALMS[k].research));
    if (gated) return { kind: 'research', research: REALMS[gated].research, purpose: 'generic' };

    const crypt = anchorCrypt(game, chain);
    if (crypt) {
        if (crypt.ward) return BLOCKED;
        if (crypt.state === 'sealed') {
            return { kind: 'breach', chain, discovered: !!crypt.discovered, x: crypt.anchor.x, y: crypt.anchor.y };
        }
        if (!crypt.anchor.attuned) return { kind: 'attune', chain, x: crypt.anchor.x, y: crypt.anchor.y };
    } else if (builtCount(game, 'rift_gate') === 0) {
        return { kind: 'build', building: 'rift_gate' };
    }

    const next = realms.find(k => !completed(game, k));
    return REALMS[next].boss ? { kind: 'boss', realm: next, chain } : { kind: 'explore', realm: next, chain };
}

/**
 * @brief The next unfinished step toward clearing a Void Nexus wave.
 * @param {object} game Game instance.
 * @param {number} threshold Wave number the milestone needs.
 * @return {object|null} A step, or null if the wave is already cleared.
 */
function waveStep(game, threshold) {
    if ((game.waves?.highestWaveCompleted || 0) >= threshold) return null;
    if (!researched(game, 'void_summoning')) return { kind: 'research', research: 'void_summoning', purpose: 'nexus' };
    if (builtCount(game, 'void_nexus') === 0) return { kind: 'build', building: 'void_nexus' };
    return { kind: 'wave', wave: threshold };
}

/**
 * @brief The next step toward one colony milestone.
 * @param {object} game Game instance.
 * @param {object} ms Entry from COLONY_MILESTONES.
 * @return {object|null} A step (with `raisesCap` set when finishing it reaches the milestone), BLOCKED, or null.
 */
function milestoneStep(game, ms) {
    if (ms.type === 'wave') {
        const step = waveStep(game, ms.threshold);
        if (step?.kind === 'wave') step.raisesCap = true;
        return step;
    }
    if (ms.type === 'realm_order' || ms.type === 'chains_completed') {
        const chain = pickChain(game);
        if (!chain) return BLOCKED;
        const upTo = ms.type === 'realm_order' ? ms.order : Infinity;
        const step = chainStep(game, chain, upTo);
        if (step && (step.kind === 'explore' || step.kind === 'boss')) {
            // Only the realm that completes the tier (or the chain) earns the milestone.
            const target = ms.type === 'realm_order'
                ? REALMS[step.realm].chainOrder === ms.order
                : chainRealms(chain).filter(k => !completed(game, k)).length === 1;
            if (target) step.raisesCap = true;
        }
        return step;
    }
    return BLOCKED;
}

/**
 * @brief The single recommended objective for the current game state.
 *
 * Steps are plain data ({kind, ...}); the UI turns them into text and actions.
 * Kinds: 'research' {research, purpose}, 'build' {building}, 'wave' {wave},
 * 'breach' {chain, discovered, x, y}, 'attune' {chain, x, y},
 * 'explore' {realm, chain}, 'boss' {realm, chain}. `raisesCap` marks a step whose
 * completion reaches a colony milestone.
 *
 * @param {object} game Game instance.
 * @return {object|null} The step to show, or null once every realm chain is conquered
 *         (or nothing can be acted on).
 *
 * @par Thread Safety:
 *      Not thread-safe. Call from the main thread.
 */
export function getRecommendedObjective(game) {
    const reached = game.colonyMilestonesReached || new Set();
    for (const ms of COLONY_MILESTONES) {
        if (reached.has(ms.key) || isColonyMilestoneSatisfied(game, ms)) continue;
        const step = milestoneStep(game, ms);
        if (step && !step.blocked) return step;
    }

    // Colonist cap is maxed: carry on through the remaining chains, easiest first.
    const chain = pickChain(game);
    if (!chain) return null;
    const step = chainStep(game, chain, Infinity);
    return step && !step.blocked ? step : null;
}
