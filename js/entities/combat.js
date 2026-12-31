import { CONFIG, ENTITIES, RAID_CONFIG, RAID_TYPES, BUILDINGS, COMBAT_VISUALS, PATHFINDING_CONFIG, COLONIST_CONFIG, REALMS, CRYPT_CONFIG } from '../core/config.js';
import { spawnParticle, spawnStructureCrumble, spawnImpactSpray } from '../ui/overlay-renderer.js';
import { isPassableForEnemies, isBreakableByEnemies } from '../world/map.js';
import { findPathForEnemies, manhattanDist } from '../world/pathfinding.js';
import { colonistTakeDamage } from './colonist.js';
import { moveEntity } from '../systems/movement-lerp.js';
import { createRaidEntity } from './entity-factory.js';
import { updateEntityRoles } from './roles.js';
import { haptic } from '../ui/ui-utils.js';
import { t as tr, tp, defRef } from '../core/i18n.js';

// Raid arrival edges by index (getEdgePosition), as locale keys for the event text.
const EDGE_DIRECTION_KEYS = ['msg.combat.direction_north', 'msg.combat.direction_east', 'msg.combat.direction_south', 'msg.combat.direction_west'];

// Phone buzz when a raid arrives: two long pulses (ms on, off, on).
const RAID_HAPTIC = [80, 60, 80];

let _crusaderTriggerRealm;
function crusaderTriggerRealm() {
    if (_crusaderTriggerRealm === undefined) {
        const chain = CRYPT_CONFIG.wardedBy.kingdom;
        _crusaderTriggerRealm = Object.keys(REALMS).find(k => REALMS[k].chain === chain && REALMS[k].boss) || null;
    }
    return _crusaderTriggerRealm;
}

// The raid pop-up and auto-pause, which every raid gets unless the player has
// turned raid warnings off, or turned off warnings for raids smaller than the
// colony and this is one. Such a smaller raid's pop-up offers that second switch
// as a button. The tutorial's training raid always pops up (its pointer targets
// the pop-up) and never offers the button.
function announceRaid(game, text, raidPos, raiderCount, isTraining) {
    const s = game.settings;
    const weaker = raiderCount < game.colonists.filter(c => c.hp > 0).length;
    if (!isTraining) {
        if (!s.autoPauseHostile) return;
        if (weaker && s.warnWeakRaids === false) return;
    }

    const choices = [tr('msg.combat.choice_go_to_raiders'), tr('msg.combat.choice_dismiss')];
    if (weaker && !isTraining) choices.push(tr('msg.combat.choice_ignore_weaker'));
    game.events.pendingEvent = { type: 'raid', text, choices, data: raidPos };

    if (s.autoPauseHostile && !game.paused) {
        game.togglePause();
        game._eventPaused = true;
    }
}

export class CombatSystem {
    constructor() {
        this.nextRaidTick = RAID_CONFIG.firstRaidTick;
        this.raidActive = false;
        this.raidStartTick = 0;
        this.activeRaidType = null;
        this.crusaderRaidTriggered = false;
        this.crusaderRaidDefeated = false;
        this.crusaderRaidWarned = false;
        this.crusaderRaidArmed = false;
        this.crusaderRaidFireTick = null;
        this.crusaderRaidLevel = 8;
        this.raidMarchSpeed = null;
        this.raidEngaged = false;
    }

    update(game) {
        if (CONFIG.PEACEFUL_MODE) return;

        // The Crusader raid musters once the boss of the chain the Kingdom crypt's
        // ward is bound to falls, the same moment that ward lifts. It no longer gates
        // the Kingdom chain, which opens through its anchor like every other chain.
        if (!this.crusaderRaidArmed && !this.crusaderRaidTriggered && !this.crusaderRaidDefeated &&
            game.tick % 50 === 0 && game.exploration?.completedRealms.has(crusaderTriggerRealm())) {
            this.armCrusaderRaid(game);
        }

        if (this.crusaderRaidArmed && !this.raidActive &&
            !this.crusaderRaidTriggered && !this.crusaderRaidDefeated &&
            game.tick >= this.crusaderRaidFireTick) {
            this.startScriptedRaid(game, 'crusader_raid', this.crusaderRaidLevel);
        }

        if (this.raidActive) {
            this.updateRaid(game);
        } else if (game.tick >= this.nextRaidTick) {
            // While the tutorial has yet to teach drafting, its own training raid comes first.
            if (game.tutorial?.holdsRaids?.(game)) {
                this.nextRaidTick = game.tick + CONFIG.TICKS_PER_DAY / 4;
                return;
            }
            const mods = game.divinationModifiers || [];
            const raidDelay = mods.reduce((sum, m) => sum + (m.raidDelay || 0), 0);
            if (raidDelay > 0) {
                this.nextRaidTick = game.tick + raidDelay;
            } else {
                this.startRaid(game);
            }
        }
    }

    armCrusaderRaid(game) {
        if (this.crusaderRaidArmed || this.crusaderRaidTriggered || this.crusaderRaidDefeated) return;

        const wealth = game.resources.getRaidWealth();
        const colonistCount = game.colonists.filter(c => c.hp > 0).length;
        const level = Math.max(8, Math.min(15, 8 + Math.floor(wealth / 300) + Math.floor(colonistCount / 3)));

        this.crusaderRaidLevel = level;
        this.crusaderRaidArmed = true;
        this.crusaderRaidFireTick = game.tick + CONFIG.TICKS_PER_SEASON;

        game.notifications.push({ text: tr('msg.combat.crusader_scouts_toast'), tick: game.tick, type: 'danger' });
        game.eventLog?.add(game, { key: 'msg.combat.crusader_scouts_log' }, 'danger');
    }

    startScriptedRaid(game, raidTypeKey, raidLevel = 8) {
        const raidType = RAID_TYPES[raidTypeKey];
        if (!raidType) return;

        if (raidTypeKey === 'crusader_raid') this.crusaderRaidTriggered = true;

        const edge = Math.floor(Math.random() * 4);
        let spawned = 0;

        for (const entry of raidType.composition) {
            const [minCount, maxCount] = entry.count;
            const count = minCount + Math.floor(Math.random() * (maxCount - minCount + 1));
            for (let i = 0; i < count; i++) {
                const pos = getEdgePosition(edge, spawned);
                const entity = createRaidEntity(entry.entity, pos.x, pos.y, raidLevel, raidType.scaling);
                if (entity) {
                    game.raiders.push(entity);
                    spawned++;
                }
            }
        }

        if (spawned === 0) return;

        this.raidActive = true;
        this.raidStartTick = game.tick;
        this.activeRaidType = raidTypeKey;
        const raidPos = { x: game.raiders[0]?.x || 0, y: game.raiders[0]?.y || 0 };
        _startleNearbyColonists(game, raidPos.x, raidPos.y);
        game.alertRipple = { x: raidPos.x, y: raidPos.y, startTime: performance.now(), duration: 2000 };
        game.notifications.push({ text: tp(raidTypeKey === 'crusader_raid' ? 'msg.combat.scripted_raid_crusaders_toast' : 'msg.combat.scripted_raid_enemies_toast', spawned, { raid: raidType.name }), tick: game.tick, type: 'danger' });
        haptic(RAID_HAPTIC);
        game.eventLog.add(game, { key: 'msg.combat.scripted_raid_log', params: { raid: defRef(raidType), n: spawned } }, 'danger', { type: 'position', ...raidPos });

        if (raidTypeKey === 'crusader_raid') {
            game.notifications.push({ text: tr('msg.combat.crusader_army_toast'), color: '#ff6644', duration: 400 });
            game.eventLog.add(game, { key: 'msg.combat.crusader_army_log' }, 'danger', { type: 'position', ...raidPos });
        }

        announceRaid(game, tp('msg.combat.scripted_raid_event', spawned, { raid: raidType.name, direction: tr(EDGE_DIRECTION_KEYS[edge]) }),
            raidPos, spawned, raidTypeKey === 'training_raid');

        this.nextRaidTick = game.tick + RAID_CONFIG.minInterval +
            Math.floor(Math.random() * (RAID_CONFIG.maxInterval - RAID_CONFIG.minInterval));
        this._initMarch(game);
    }

    startRaid(game) {
        const wealth = game.resources.getRaidWealth();
        const timeFactor = Math.min(1, game.tick / RAID_CONFIG.timeScalingPeak);
        const scaledRaiders = wealth * RAID_CONFIG.wealthScaling * timeFactor;
        const numRaiders = Math.max(RAID_CONFIG.baseRaiders,
            Math.floor(RAID_CONFIG.baseRaiders + scaledRaiders));

        const edge = Math.floor(Math.random() * 4);
        const small = numRaiders <= RAID_CONFIG.smallRaidSize;
        const spawnAt = (offset) => small ? nearRaidPosition(game, edge, offset) : getEdgePosition(edge, offset);
        const raidTypeKeys = Object.keys(RAID_TYPES).filter(k => !RAID_TYPES[k].scripted);
        const raidType = raidTypeKeys.length > 0 ? RAID_TYPES[raidTypeKeys[Math.floor(Math.random() * raidTypeKeys.length)]] : null;

        const raidLevel = Math.floor(timeFactor * 10) + 1;
        let spawned = 0;

        if (raidType) {
            for (const entry of raidType.composition) {
                if (entry.minRaidLevel && raidLevel < entry.minRaidLevel) continue;
                const [minCount, maxCount] = entry.count;
                const count = minCount + Math.floor(Math.random() * (maxCount - minCount + 1));
                for (let i = 0; i < count && spawned < numRaiders; i++) {
                    const pos = spawnAt(spawned);
                    const entity = createRaidEntity(entry.entity, pos.x, pos.y, raidLevel, raidType.scaling);
                    if (entity) {
                        game.raiders.push(entity);
                        spawned++;
                    }
                }
            }
        }

        if (spawned === 0) {
            for (let i = 0; i < numRaiders; i++) {
                const pos = spawnAt(i);
                const entity = createRaidEntity('raider_brute', pos.x, pos.y, raidLevel, { hpMult: 0.1, damageMult: 0.05 });
                if (entity) { game.raiders.push(entity); spawned++; }
            }
        }

        this.raidActive = true;
        this.raidStartTick = game.tick;
        const raidPos = { x: game.raiders[0]?.x || 0, y: game.raiders[0]?.y || 0 };
        _startleNearbyColonists(game, raidPos.x, raidPos.y);
        game.alertRipple = { x: raidPos.x, y: raidPos.y, startTime: performance.now(), duration: 2000 };
        game.notifications.push({ text: tp('msg.combat.raid_toast', spawned), tick: game.tick, type: 'danger' });
        haptic(RAID_HAPTIC);
        game.eventLog.add(game, { key: 'msg.combat.raid_log', params: { n: spawned } }, 'danger', { type: 'position', ...raidPos });

        announceRaid(game, tp('msg.combat.raid_event', spawned, { direction: tr(EDGE_DIRECTION_KEYS[edge]) }), raidPos, spawned, false);

        this.nextRaidTick = game.tick + RAID_CONFIG.minInterval +
            Math.floor(Math.random() * (RAID_CONFIG.maxInterval - RAID_CONFIG.minInterval));
        this._initMarch(game);
    }

    _initMarch(game) {
        this.raidEngaged = false;
        this.raidMarchSpeed = game.raiders.length > 0
            ? Math.min(...game.raiders.map(r => r.speed))
            : null;
    }

    updateRaid(game) {
        const aliveRaiders = game.raiders.filter(r => r.hp > 0);
        // Whether every raider was already dead at the start of this tick. Raiders are never
        // killed inside updateRaid (colonist attacks kill them elsewhere), so if any were alive
        // here the list can only empty via the flee/OOB cull below -> "Raiders fled!". We must
        // still fall through to the processing loop so the final batch of corpses gets its death
        // effects/loot and is spliced out. Returning early here leaked them permanently.
        const allDead = aliveRaiders.length === 0;

        // Individual flee: each raider flees when critically wounded
        for (const raider of aliveRaiders) {
            if (!raider.noFlee && !raider.fleeing && raider.hp / raider.maxHp <= RAID_CONFIG.fleeHpFraction) {
                raider.fleeing = true;
            }
        }

        // Group rout: if 75% of the raid is dead or fleeing, the rest break
        const initialCount = game.raiders.length;
        const deadOrFleeing = initialCount - aliveRaiders.filter(r => !r.fleeing).length;
        if (deadOrFleeing >= Math.ceil(initialCount * RAID_CONFIG.routThreshold)) {
            for (const raider of aliveRaiders) {
                if (!raider.noFlee) raider.fleeing = true;
            }
        }

        // Safety timeout: all remaining raiders flee after a long time
        if (game.tick - this.raidStartTick > RAID_CONFIG.timeout) {
            for (const raider of aliveRaiders) {
                if (!raider.noFlee) raider.fleeing = true;
            }
        }

        for (let i = game.raiders.length - 1; i >= 0; i--) {
            const raider = game.raiders[i];
            if (raider.hp <= 0) {
                game.combatEffects.push({ x: raider.x, y: raider.y, char: COMBAT_VISUALS.deathChar, color: COMBAT_VISUALS.deathColor, ttl: COMBAT_VISUALS.deathTtl });
                window.soundManager?.playSFXAt('enemy_death', raider.x, raider.y);
                // Roll loot. Only surface the loot effect if something actually
                // dropped: most raiders carry `loot: []` (an empty array is truthy,
                // so a bare `if (raider.loot)` fired the effect on nearly every kill).
                let gotLoot = false;
                if (raider.loot) {
                    for (const drop of raider.loot) {
                        if (Math.random() < (drop.chance || 1)) {
                            game.resources.add({ [drop.item]: drop.amount || 1 });
                            gotLoot = true;
                        }
                    }
                }
                if (gotLoot) {
                    // Show the loot pickup above the colonist who scored the kill
                    // (falls back to the raider's tile if the killer is unknown), using
                    // the existing loot_drop sprite. Placing it on the killer keeps it
                    // clear of the death skull that lingers on the corpse tile.
                    const killer = raider._killerColonist;
                    const fx = (killer && killer.hp > 0) ? killer : raider;
                    game.combatEffects.push({ x: fx.x, y: fx.y - 1, char: COMBAT_VISUALS.lootDropChar, color: COMBAT_VISUALS.lootDropColor, ttl: COMBAT_VISUALS.lootDropTtl });
                    // Loot arc particles: golden particles arc upward then fall
                    const numLootParticles = 2 + Math.floor(Math.random() * 2);
                    for (let lp = 0; lp < numLootParticles; lp++) {
                        spawnParticle(game, {
                            x: fx.x + 0.5 + (Math.random() - 0.5) * 0.3,
                            y: fx.y + 0.5,
                            vx: (Math.random() - 0.5) * 0.3,
                            vy: -0.6 - Math.random() * 0.3,
                            ay: 0.8,
                            decay: 0.025,
                            color: '#ffdd44',
                            size: 2.5,
                            alpha: 0.9,
                            shape: 'square',
                        });
                    }
                    window.soundManager?.playSFXAt('loot_drop', fx.x, fx.y);
                }
                if (game.exploration) {
                    const existing = game.exploration.raiderKills.get(raider.type);
                    if (existing) {
                        existing.count++;
                    } else {
                        const def = ENTITIES[raider.type];
                        const lootEntries = raider.loot || def?.loot || [];
                        const drops = lootEntries.map(d => `${d.amount || 1} ${d.item}${d.chance && d.chance < 1 ? ` (${Math.round(d.chance * 100)}%)` : ''}`);
                        const dropList = lootEntries.map(d => (d.chance && d.chance < 1 ? { item: d.item, amount: d.amount || 1, chance: d.chance } : { item: d.item, amount: d.amount || 1 }));
                        game.exploration.raiderKills.set(raider.type, {
                            name: def?.name || raider.type,
                            char: def?.char || 'R',
                            color: def?.color || '#ff3333',
                            sprite: raider.type,
                            drops: drops.length ? drops.join(', ') : 'Nothing',
                            dropList,
                            count: 1
                        });
                    }
                }
                game.raiders.splice(i, 1);
                continue;
            }
            tickHostileStatusEffects(raider, game);
            if (raider.hp <= 0) continue;
            updateRaider(raider, game, this);
            // Cull raiders that have left the map, and fleeing raiders that have reached a
            // border tile. moveToEdge parks a fleer on the edge (dx/dy become 0 there), so it
            // never crosses the < 0 bound. Without this an escaped fleer lingers forever and
            // keeps raidActive true, permanently blocking all future raids. A fleer that has
            // been boxed in for too long is treated as having slipped away for the same reason.
            const atBorder = raider.x <= 0 || raider.x >= CONFIG.MAP_WIDTH - 1 ||
                raider.y <= 0 || raider.y >= CONFIG.MAP_HEIGHT - 1;
            if (raider.x < 0 || raider.x >= CONFIG.MAP_WIDTH ||
                raider.y < 0 || raider.y >= CONFIG.MAP_HEIGHT ||
                (raider.fleeing && (atBorder || (raider._fleeStuck || 0) >= FLEE_STUCK_LIMIT))) {
                game.raiders.splice(i, 1);
            }
        }

        if (game.raiders.length === 0) {
            const wasScripted = this.activeRaidType;
            this.raidActive = false;
            this.activeRaidType = null;
            const endKey = allDead ? 'msg.combat.raid_defeated' : 'msg.combat.raiders_fled';
            game.notifications.push({ text: tr(endKey), tick: game.tick, type: 'success' });
            game.eventLog.add(game, { key: endKey }, 'success', null);
            game.story.checkMilestone('first_raid_survived', game);
            if (wasScripted === 'crusader_raid' && allDead) {
                this.crusaderRaidDefeated = true;
                game.story.checkMilestone('first_crusader_raid_survived', game);
            }
            if (game.stats) game.stats.raidsDefeated++;
        }
    }
}

// Move turns a fleeing raider may spend unable to step before it is culled as escaped.
const FLEE_STUCK_LIMIT = 40;
// Ticks a raider waits before re-searching after a failed path search.
const RAIDER_PATH_RETRY_TICKS = 20;

// Ticks weapon DoTs (`_dotEffects`: poison/bleed/burn from colonist weapons) and
// spell-applied activeEffects (weaken, hex, charmed, dot) on a hostile entity,
// pruning expired entries. Shared by raiders, void-wave enemies and hostile
// wildlife so every hostile honours the same status effects. Callers check
// hp <= 0 afterwards.
export function tickHostileStatusEffects(entity, game) {
    if (entity._dotEffects && entity._dotEffects.length > 0) {
        entity._dotEffects = entity._dotEffects.filter(d => game.tick < d.expiresAt);
        for (const d of entity._dotEffects) {
            if (game.tick >= d.nextTick) {
                d.nextTick = game.tick + d.interval;
                entity.hp -= d.damage;
                game.combatEffects.push({ x: entity.x, y: entity.y, char: '·', color: d.type === 'burn' ? '#ff6622' : '#66cc44', ttl: 3 });
            }
        }
    }
    if (entity.activeEffects && entity.activeEffects.length > 0) {
        entity.activeEffects = entity.activeEffects.filter(e => game.tick < e.expiresAt);
        for (const e of entity.activeEffects) {
            if (e.type === 'dot' && e.tickInterval && game.tick % e.tickInterval === 0) {
                entity.hp -= (e.tickDamage || 0);
                game.combatEffects.push({ x: entity.x, y: entity.y, char: '~', color: '#ff6600', ttl: 3 });
            }
        }
    }
}

function updateRaider(raider, game, combatSystem) {
    // Stun (colonist CC): skip the entire turn while the deadline holds. The
    // visual pip is emitted by updateEntityRoles for role-based raiders. Emit one
    // here too so role-less raiders still show the stun.
    if (raider._stunnedUntil && game.tick < raider._stunnedUntil) {
        if (game.tick % 6 === 0) game.combatEffects.push({ x: raider.x, y: raider.y, char: '✦', color: '#ffccff', ttl: 4 });
        return;
    }
    if (raider.activeEffects?.some(e => e.type === 'charmed' && game.tick < e.expiresAt)) {
        if (game.tick % 8 === 0) game.combatEffects.push({ x: raider.x, y: raider.y, char: '◈', color: '#ffccff', ttl: 3 });
        return;
    }
    // Slow scales the effective speed used for movement and also inflates the attack
    // cooldown gate (attackSlowMult defaults to the same mult as movement).
    const isSlowed = raider._slowUntil && game.tick < raider._slowUntil;
    const slowMult = isSlowed ? (raider._slowMult || 0.5) : 1;
    const attackSlowMult = isSlowed ? (raider._attackSlowMult ?? raider._slowMult ?? 0.5) : 1;
    // While the group is still marching, cap every raider to the slowest member's
    // speed so the formation stays intact during the approach.
    const marchSpeed = (combatSystem && !combatSystem.raidEngaged && combatSystem.raidMarchSpeed)
        ? combatSystem.raidMarchSpeed
        : raider.speed;
    const effSpeed = Math.min(raider.speed, marchSpeed) * slowMult;
    raider.moveCooldown -= effSpeed;
    if (raider.moveCooldown > 0) return;
    raider.moveCooldown = 1;

    const dur = CONFIG.TICK_RATE / (effSpeed * game.speed);
    if (raider.fleeing) {
        moveToEdge(raider, game, dur);
        return;
    }

    if (raider.roles && raider.roles.length > 0) {
        updateEntityRoles(raider, game, combatSystem);
    }

    if (raider.roles && raider.roles.some(r => r.type === 'ranged_attacker' || r.type === 'melee_charger' || r.type === 'structure_breaker')) return;

    const nearest = findNearestColonist(raider, game);
    if (!nearest) {
        moveTowardCenter(raider, game, dur);
        return;
    }

    const dist = manhattanDist(raider.x, raider.y, nearest.x, nearest.y);
    if (dist <= 1) {
        if (combatSystem) combatSystem.raidEngaged = true;
        const cooldown = Math.round((raider.attackCooldown || COLONIST_CONFIG.baseAttackCooldown) / attackSlowMult);
        if (game.tick - (raider._lastAttackTick || 0) >= cooldown) {
            raider._lastAttackTick = game.tick;
            raider._lastAttackKind = 'melee';
            raider._lastAttackDir = { dx: Math.sign(nearest.x - raider.x), dy: Math.sign(nearest.y - raider.y) };
            const rWeaken = raider.activeEffects?.find(e => e.type === 'weaken' && game.tick < e.expiresAt);
            const rDmg = rWeaken ? Math.max(1, Math.floor(raider.damage * (rWeaken.damageMult || 0.7))) : raider.damage;
            colonistTakeDamage(nearest, rDmg, game, raider);
            if (game.settings?.showCombatParticles && !game.settings?.reduceMotion) {
                spawnImpactSpray(game, nearest.x, nearest.y, raider._lastAttackDir.dx, raider._lastAttackDir.dy);
            }
        }
        return;
    }

    raider.pathAge = (raider.pathAge || 0) + 1;
    const targetMoved = raider._lastTargetX !== undefined &&
        manhattanDist(nearest.x, nearest.y, raider._lastTargetX, raider._lastTargetY) > 3;
    const backingOff = raider._pathRetryAt && game.tick < raider._pathRetryAt;
    if (!backingOff && (!raider.path || raider.path.length === 0 || raider.pathAge > PATHFINDING_CONFIG.raiderRepathInterval || targetMoved)) {
        const path = findPathForEnemies(game.map, raider.x, raider.y, nearest.x, nearest.y);
        raider.path = path || [];
        raider.pathAge = 0;
        // A failed search (target sealed off or out of budget) is not retried every move turn.
        raider._pathRetryAt = path ? 0 : game.tick + RAIDER_PATH_RETRY_TICKS;
    }
    if (!raider.path) raider.path = [];
    raider._lastTargetX = nearest.x;
    raider._lastTargetY = nearest.y;

    if (raider.path.length > 0) {
        const next = raider.path[0];
        // A cached route that no longer starts beside the entity (it was displaced)
        // is stale: following it would teleport. Drop it and re-route next turn.
        if (Math.abs(next.x - raider.x) + Math.abs(next.y - raider.y) !== 1) {
            raider.path = [];
            return;
        }
        if (isBreakableByEnemies(game.map, next.x, next.y)) {
            attackStructure(game, next.x, next.y, raider.damage);
            return;
        }
        if (isPassableForEnemies(game.map, next.x, next.y)) {
            if (game.isTileOccupied(next.x, next.y) && (raider._occupiedWait || 0) < 2) {
                raider._occupiedWait = (raider._occupiedWait || 0) + 1;
                return;
            }
            raider._occupiedWait = 0;
            moveEntity(raider, next.x, next.y, dur);
            raider.path.shift();
        } else {
            raider.path = [];
        }
    }
}

export function getColonistTargetPriority(colonist) {
    let priority = 0;
    for (const item of [colonist.weapon, colonist.armor, colonist.helmet, colonist.clothes, colonist.boots, colonist.tool, colonist.trinket].filter(Boolean)) {
        if (item === colonist.trinket && colonist.trinketBroken) continue;
        priority += item.targetPriority || 0;
    }
    return priority;
}

function findNearestColonist(raider, game) {
    let nearest = null;
    let minScore = Infinity;
    const radius = PATHFINDING_CONFIG.raiderSearchRadius;
    for (const c of game.colonists) {
        // Colonists on an expedition keep their gate-tile position but are off-map.
        if (c.hp <= 0 || c.onExpedition) continue;
        const dist = manhattanDist(raider.x, raider.y, c.x, c.y);
        if (dist > radius) continue;
        const score = dist - getColonistTargetPriority(c);
        if (score < minScore) {
            minScore = score;
            nearest = c;
        }
    }
    return nearest;
}

function moveTowardCenter(raider, game, dur) {
    const cx = Math.floor(CONFIG.MAP_WIDTH / 2);
    const cy = Math.floor(CONFIG.MAP_HEIGHT / 2);
    const dx = Math.sign(cx - raider.x);
    const dy = Math.sign(cy - raider.y);
    const candidates = [];
    if (dx !== 0 && isPassableForEnemies(game.map, raider.x + dx, raider.y)) candidates.push([raider.x + dx, raider.y]);
    if (dy !== 0 && isPassableForEnemies(game.map, raider.x, raider.y + dy)) candidates.push([raider.x, raider.y + dy]);
    if (candidates.length === 0) return;
    const unoccupied = candidates.filter(([cx2, cy2]) => !game.isTileOccupied(cx2, cy2));
    const pool = unoccupied.length > 0 ? unoccupied : candidates;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    moveEntity(raider, pick[0], pick[1], dur);
}

function moveToEdge(raider, game, dur) {
    const edges = [
        { x: 0, y: raider.y },
        { x: CONFIG.MAP_WIDTH - 1, y: raider.y },
        { x: raider.x, y: 0 },
        { x: raider.x, y: CONFIG.MAP_HEIGHT - 1 },
    ];
    edges.sort((a, b) =>
        manhattanDist(raider.x, raider.y, a.x, a.y) -
        manhattanDist(raider.x, raider.y, b.x, b.y)
    );
    const target = edges[0];
    const dx = Math.sign(target.x - raider.x);
    const dy = Math.sign(target.y - raider.y);
    const candidates = [];
    if (dx !== 0 && isPassableForEnemies(game.map, raider.x + dx, raider.y)) candidates.push([raider.x + dx, raider.y]);
    if (dy !== 0 && isPassableForEnemies(game.map, raider.x, raider.y + dy)) candidates.push([raider.x, raider.y + dy]);
    if (candidates.length === 0) {
        // The straight line to the edge is blocked: sidestep along the edge-parallel
        // axis to work around the obstacle, and count the turn as stuck so a fleer
        // boxed in for good is eventually culled (see updateRaid).
        raider._fleeStuck = (raider._fleeStuck || 0) + 1;
        const side = dx !== 0 ? [[0, 1], [0, -1]] : [[1, 0], [-1, 0]];
        const open = side
            .map(([sx, sy]) => [raider.x + sx, raider.y + sy])
            .filter(([sx, sy]) => isPassableForEnemies(game.map, sx, sy) && !game.isTileOccupied(sx, sy));
        if (open.length === 0) return;
        const pick = open[Math.floor(Math.random() * open.length)];
        moveEntity(raider, pick[0], pick[1], dur);
        return;
    }
    const unoccupied = candidates.filter(([cx, cy]) => !game.isTileOccupied(cx, cy));
    const pool = unoccupied.length > 0 ? unoccupied : candidates;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    moveEntity(raider, pick[0], pick[1], dur);
}

export function attackStructure(game, x, y, damage) {
    const tile = game.map[y][x];
    if (!tile.structure) return;

    if (tile.structureHp === undefined) {
        tile.structureHp = BUILDINGS[tile.structure]?.hp || 50;
    }

    tile.structureHp -= damage;
    tile._dmgFlashUntil = game.tick + COMBAT_VISUALS.dmgFlashTtl;
    game.overlays.push({ type: 'floating_text', x, y, text: `-${damage}`, color: '#ff8800', fontSize: 11, ttl: 12, maxTtl: 12 });

    if (tile.structureHp <= 0) {
        game.combatEffects.push({ x, y, char: COMBAT_VISUALS.mineDustChar, color: COMBAT_VISUALS.mineDustColor, ttl: COMBAT_VISUALS.mineDustTtl });
        if (game.settings?.showCombatParticles && !game.settings?.reduceMotion) spawnStructureCrumble(game, x, y);
        const oldStructure = tile.structure;
        tile.structure = null;
        tile.structureHp = undefined;
        tile.passable = true;
        delete tile.facing;
        if (game.mapIndex) game.mapIndex.removeStructure(x, y, oldStructure);
        game.markRoomsDirty();
        if (oldStructure === 'bed') {
            for (const c of game.colonists) {
                if (c.assignedBed && c.assignedBed.x === x && c.assignedBed.y === y) {
                    c.assignedBed = null;
                }
            }
        }
        if (game.waves && game.waves.enemies) {
            for (const enemy of game.waves.enemies) { enemy.path = null; }
            game.waves.invalidatePathPreview();
        }
    }
}

// Spawn point for a small raid: smallRaidSpawnDistance tiles from the colony toward
// `side`, on the nearest passable tile, falling back to the map edge.
function nearRaidPosition(game, side, offset) {
    const present = game.colonists.filter(c => c.hp > 0 && !c.onExpedition);
    if (!present.length) return getEdgePosition(side, offset);
    const cx = Math.round(present.reduce((s, c) => s + c.x, 0) / present.length);
    const cy = Math.round(present.reduce((s, c) => s + c.y, 0) / present.length);
    const [dx, dy] = [[0, -1], [1, 0], [0, 1], [-1, 0]][side] || [0, -1];
    const spread = offset * 2;
    for (let d = RAID_CONFIG.smallRaidSpawnDistance; d < Math.max(CONFIG.MAP_WIDTH, CONFIG.MAP_HEIGHT); d += 2) {
        const x = cx + dx * d + (dx === 0 ? spread : 0);
        const y = cy + dy * d + (dy === 0 ? spread : 0);
        if (x < 1 || y < 1 || x > CONFIG.MAP_WIDTH - 2 || y > CONFIG.MAP_HEIGHT - 2) break;
        if (isPassableForEnemies(game.map, x, y)) return { x, y };
    }
    return getEdgePosition(side, offset);
}

function getEdgePosition(side, offset) {
    const spread = offset * 2;
    const clampX = v => Math.max(1, Math.min(CONFIG.MAP_WIDTH - 2, v));
    const clampY = v => Math.max(1, Math.min(CONFIG.MAP_HEIGHT - 2, v));
    switch (side) {
        case 0: return { x: clampX(Math.floor(CONFIG.MAP_WIDTH / 2) + spread), y: 0 };
        case 1: return { x: CONFIG.MAP_WIDTH - 1, y: clampY(Math.floor(CONFIG.MAP_HEIGHT / 2) + spread) };
        case 2: return { x: clampX(Math.floor(CONFIG.MAP_WIDTH / 2) + spread), y: CONFIG.MAP_HEIGHT - 1 };
        case 3: return { x: 0, y: clampY(Math.floor(CONFIG.MAP_HEIGHT / 2) + spread) };
        default: return { x: Math.floor(CONFIG.MAP_WIDTH / 2), y: 0 };
    }
}

export function raiderTakeDamage(raider, damage) {
    raider.hp -= damage;
}

function _startleNearbyColonists(game, raidX, raidY) {
    const STARTLE_RADIUS = 10;
    for (const c of game.colonists) {
        if (c.hp <= 0 || c.onExpedition) continue;
        const dist = Math.abs(c.x - raidX) + Math.abs(c.y - raidY);
        if (dist > STARTLE_RADIUS) continue;
        // Closer colonists react more strongly and sooner
        const delay = dist * 2; // ticks of delay before startle triggers visually
        // Use a tick-based future stamp so the animation plays after a brief delay
        c._startleUntil = game.tick + delay + 1;
    }
}
