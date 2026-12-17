import { CONFIG, WAVE_CONFIG, WAVE_TYPES, COMBAT_VISUALS, COLONIST_CONFIG, BUILDINGS, COLONY_MILESTONES, WORLD_SIZE_COLONY, REALMS, countCompletedChains } from '../core/config.js';
import { isPassableForEnemies, isBreakableByEnemies } from '../world/map.js';
import { manhattanDist } from '../world/pathfinding.js';
import { colonistTakeDamage, getEquipmentStat, releaseColonistTasks } from './colonist.js';
import { moveEntity } from '../systems/movement-lerp.js';
import { createWaveEntity } from './entity-factory.js';
import { updateEntityRoles } from './roles.js';
import { attackStructure, getColonistTargetPriority, tickHostileStatusEffects } from './combat.js';
import { haptic } from '../ui/ui-utils.js';
import { t as tr, ref } from '../core/i18n.js';

/**
 * @brief Whether the game state currently meets a colony milestone's condition.
 *
 * Ignores whether the milestone was already recorded as reached, so callers can
 * use it both to award milestones and to judge progress toward them.
 *
 * @param {object} game Game instance.
 * @param {object} ms Entry from COLONY_MILESTONES.
 * @return {boolean} True if the milestone's condition holds.
 */
export function isColonyMilestoneSatisfied(game, ms) {
    const completedRealms = game.exploration?.completedRealms || new Set();
    if (ms.type === 'wave') return (game.waves?.highestWaveCompleted || 0) >= ms.threshold;
    if (ms.type === 'realm_order') {
        return Object.entries(REALMS).some(([key, def]) => def.chainOrder === ms.order && completedRealms.has(key));
    }
    if (ms.type === 'chains_completed') return countCompletedChains(completedRealms) >= ms.count;
    return false;
}

// Evaluates all unearned colony milestones against the current game state.
// Each newly satisfied milestone raises the colonist cap (see getColonistCap).
// Returns the number of milestones reached this call.
export function checkColonyMilestones(game) {
    if (!game.colonyMilestonesReached) game.colonyMilestonesReached = new Set();

    let reached = 0;
    for (const ms of COLONY_MILESTONES) {
        if (game.colonyMilestonesReached.has(ms.key)) continue;

        if (isColonyMilestoneSatisfied(game, ms)) {
            const before = game.waves?.getColonistCap(game);
            game.colonyMilestonesReached.add(ms.key);
            const after = game.waves?.getColonistCap(game);
            // On medium worlds the cap rises 1.5 per milestone, so some milestones only bank half a colonist.
            const text = after > before
                ? tr('msg.waves.milestone_cap_raised', { milestone: ms.label, cap: after })
                : tr('msg.waves.milestone_reached_half', { milestone: ms.label });
            game.notifications?.push({ text, tick: game.tick, type: 'success' });
            reached++;
        }
    }
    return reached;
}

export class WaveSystem {
    constructor() {
        this.highestWaveCompleted = 0;
        this.active = false;
        this.currentWave = 0;
        this.nexusPosition = null;
        this.nexusHp = 0;
        this.nexusMaxHp = 0;
        this.enemies = [];
        this.enemiesSpawned = 0;
        this.enemiesToSpawn = 0;
        this.spawnTimer = 0;
        this.waveStartTick = 0;
        this.portals = [];
        this.lastWaveResult = null;
    }

    // Base cap plus the world's step for every colony milestone reached, floored and clamped.
    getColonistCap(game) {
        // Derive world size from the live map so loaded saves match the world they were made on.
        const worldWidth = game?.map?.[0]?.length ?? CONFIG.MAP_WIDTH;
        const world = WORLD_SIZE_COLONY[worldWidth];
        const perMilestone = world?.capPerMilestone ?? 1;
        const reached = game?.colonyMilestonesReached?.size || 0;
        const base = WAVE_CONFIG.colonistCapBase + reached * perMilestone;
        const max = game?.settings?.demoMode ? 8 : (world?.capMax ?? WAVE_CONFIG.colonistCapMax);
        return Math.floor(Math.min(max, base));
    }

    canStartWave(game) {
        if (this.active) return false;
        return this.findNexus(game) !== null;
    }

    findNexus(game) {
        if (game.mapIndex) {
            return game.mapIndex.findFirst('void_nexus');
        }
        for (let y = 0; y < game.map.length; y++) {
            for (let x = 0; x < game.map[y].length; x++) {
                if (game.map[y][x].structure === 'void_nexus') {
                    return { x, y };
                }
            }
        }
        return null;
    }

    startWave(game) {
        const nexus = this.findNexus(game);
        if (!nexus || this.active) return false;

        this.active = true;
        this.currentWave = this.highestWaveCompleted + 1;
        this.nexusPosition = nexus;
        this.nexusMaxHp = WAVE_CONFIG.nexusHp + WAVE_CONFIG.nexusHpPerWave * this.currentWave;
        this.nexusHp = this.nexusMaxHp;
        this.enemies = [];
        const waveEnemyMult = game._voidWhisperWaveEnemyMult || 1;
        if (game._voidWhisperWaveEnemyMult) game._voidWhisperWaveEnemyMult = null;
        let effectiveWave = this.currentWave;
        this.tideCallerActive = !!game._voidWhisperTideCallerActive;
        if (game._voidWhisperTideCallerActive) {
            game._voidWhisperTideCallerActive = null;
            effectiveWave = this.currentWave + 2;
        }

        this.enemiesToSpawn = Math.max(1, Math.round((WAVE_CONFIG.baseEnemies + WAVE_CONFIG.enemiesPerWave * (effectiveWave - 1)) * waveEnemyMult));
        this.enemiesSpawned = 0;
        this.spawnTimer = 0;
        this.waveStartTick = game.tick;

        this.forcedWaveBonusMult = game._voidWhisperForcedWaveBonusMult || 1;
        if (game._voidWhisperForcedWaveBonusMult) game._voidWhisperForcedWaveBonusMult = null;

        this.spawnIntervalOverride = 0;
        this.essenceMultOverride = 1;
        if (game._voidWhisperHastenedSwarm) {
            game._voidWhisperHastenedSwarm = null;
            this.spawnIntervalOverride = Math.floor(WAVE_CONFIG.spawnInterval / 2);
            this.essenceMultOverride = 2;
        }

        const nexusHpMult = game._voidWhisperNexusHpMult || 1;
        if (game._voidWhisperNexusHpMult) game._voidWhisperNexusHpMult = null;
        this.nexusMaxHp = Math.round(this.nexusMaxHp * nexusHpMult);
        this.nexusHp = this.nexusMaxHp;

        this.portals = [
            getWaveSpawnPosition(0, nexus),
            getWaveSpawnPosition(1, nexus),
            getWaveSpawnPosition(2, nexus),
            getWaveSpawnPosition(3, nexus),
        ];

        if (game._voidWhisperReducedPortals) {
            game._voidWhisperReducedPortals = null;
            this.portals = [this.portals[0], this.portals[2]];
        }

        game.notifications.push({ text: tr('msg.waves.wave_begins', { wave: this.currentWave }), tick: game.tick, type: 'danger' });
        game.eventLog.add(game, { key: 'msg.waves.wave_started_log', params: { wave: this.currentWave, n: this.enemiesToSpawn } }, 'danger', { type: 'position', ...nexus });
        game.overlays.push({ type: 'screenFlash', color: COMBAT_VISUALS.waveAlertColor, alpha: 0.2, ttl: COMBAT_VISUALS.waveAlertTtl });
        window.soundManager?.playSFX('wave_alert');
        haptic([80, 60, 80]);

        if (game.settings.autoPauseHostile && !game.paused) {
            game.togglePause();
        }

        return true;
    }

    update(game) {
        if (!this.active) return;

        if (this.enemiesSpawned < this.enemiesToSpawn) {
            this.spawnTimer++;
            if (this.spawnTimer >= (this.spawnIntervalOverride || WAVE_CONFIG.spawnInterval)) {
                this.spawnTimer = 0;
                this.spawnEnemy(game);
            }
        }

        for (let i = this.enemies.length - 1; i >= 0; i--) {
            const enemy = this.enemies[i];
            if (enemy.hp <= 0) {
                game.combatEffects.push({ x: enemy.x, y: enemy.y, char: COMBAT_VISUALS.deathChar, color: COMBAT_VISUALS.deathColor, ttl: COMBAT_VISUALS.deathTtl });
                window.soundManager?.playSFXAt('enemy_death', enemy.x, enemy.y);
                // Nexus enemies always yield void essence, so the loot effect always
                // applies. Show it above the killer (fallback: the enemy tile) so it
                // stays clear of the death skull that lingers on the corpse tile.
                const voidMult = game.colonists.filter(c => c.hp > 0 && !c.golem && !c.onExpedition)
                    .reduce((best, c) => Math.max(best, getEquipmentStat(c, 'voidEssenceGainMult') || 1), 1);
                game.resources.add({ void_essence: Math.round(WAVE_CONFIG.essencePerKill * voidMult * (this.essenceMultOverride || 1)) });
                if (enemy.loot) {
                    for (const drop of enemy.loot) {
                        if (Math.random() < (drop.chance || 1)) {
                            game.resources.add({ [drop.item]: drop.amount || 1 });
                        }
                    }
                }
                const killer = enemy._killerColonist;
                const fx = (killer && killer.hp > 0) ? killer : enemy;
                game.combatEffects.push({ x: fx.x, y: fx.y - 1, char: COMBAT_VISUALS.lootDropChar, color: COMBAT_VISUALS.lootDropColor, ttl: COMBAT_VISUALS.lootDropTtl });
                this.enemies.splice(i, 1);
                continue;
            }
            // Weapon DoTs and spell effects tick before the enemy acts. A kill here is
            // processed (loot, essence) on the next tick like any other death.
            tickHostileStatusEffects(enemy, game);
            if (enemy.hp <= 0) continue;
            this.updateEnemy(enemy, game);
            // Cull a fleeing enemy that has reached (or left) the map border. A flee_on_damage
            // enemy runs to the nearest edge and then idles there forever. Since the wave only
            // ends when enemies.length === 0, a stranded fleer would soft-lock the wave.
            if (enemy.fleeing) {
                const atBorder = enemy.x <= 0 || enemy.x >= CONFIG.MAP_WIDTH - 1 ||
                    enemy.y <= 0 || enemy.y >= CONFIG.MAP_HEIGHT - 1;
                if (atBorder) {
                    this.enemies.splice(i, 1);
                    continue;
                }
            }
        }

        if (this.nexusHp <= 0) {
            this.endWave(game, false);
            return;
        }

        if (this.enemiesSpawned >= this.enemiesToSpawn && this.enemies.length === 0) {
            this.endWave(game, true);
        }
    }

    spawnEnemy(game) {
        const portal = this.portals[Math.floor(Math.random() * this.portals.length)];
        const waveTypeKeys = Object.keys(WAVE_TYPES);
        const waveType = waveTypeKeys.length > 0 ? WAVE_TYPES[waveTypeKeys[Math.floor(Math.random() * waveTypeKeys.length)]] : null;

        let entityType = null;
        if (waveType) {
            entityType = pickFromComposition(waveType.composition, this.currentWave);
        }

        const entity = createWaveEntity(entityType || 'void_walker', portal.x, portal.y, this.currentWave);
        if (entity) {
            this.enemies.push(entity);
            this.enemiesSpawned++;
        }
    }

    updateEnemy(enemy, game) {
        // Colonist CC: a stunned void-wave enemy skips its turn. A slowed one moves
        // and attacks at reduced effective speed. updateEntityRoles emits the pip
        // for role-based enemies. Emit here for the fallback path too.
        if (enemy._stunnedUntil && game.tick < enemy._stunnedUntil) {
            if (game.tick % 6 === 0) game.combatEffects.push({ x: enemy.x, y: enemy.y, char: '✦', color: '#ffccff', ttl: 4 });
            return;
        }
        const slowMult = (enemy._slowUntil && game.tick < enemy._slowUntil) ? (enemy._slowMult || 0.5) : 1;
        const effSpeed = enemy.speed * slowMult;
        enemy.moveCooldown -= effSpeed;
        if (enemy.moveCooldown > 0) return;
        enemy.moveCooldown = 1;

        if (enemy.roles && enemy.roles.length > 0) {
            updateEntityRoles(enemy, game);
            if (enemy.roles.some(r => r.type === 'nexus_target' || r.type === 'ranged_attacker')) return;
        }

        const dur = CONFIG.TICK_RATE / (effSpeed * game.speed);

        const nearbyColonists = game.spatial
            ? game.spatial.colonists.query(enemy.x, enemy.y, 1)
            : game.colonists.filter(c => c.hp > 0 && manhattanDist(enemy.x, enemy.y, c.x, c.y) <= 1);

        let bestTarget = null;
        let bestScore = -Infinity;
        for (const c of nearbyColonists) {
            // Colonists on an expedition keep their gate-tile position but are off-map.
            if (c.hp <= 0 || c.onExpedition) continue;
            if (manhattanDist(enemy.x, enemy.y, c.x, c.y) > 1) continue;
            const score = getColonistTargetPriority(c);
            if (score > bestScore) { bestScore = score; bestTarget = c; }
        }
        if (bestTarget) {
            const cooldown = enemy.attackCooldown || COLONIST_CONFIG.baseAttackCooldown;
            if (game.tick - (enemy._lastAttackTick || 0) < cooldown) return;
            enemy._lastAttackTick = game.tick;
            enemy._lastAttackKind = 'melee';
            enemy._lastAttackDir = { dx: Math.sign(bestTarget.x - enemy.x), dy: Math.sign(bestTarget.y - enemy.y) };
            const waveWeaken = enemy.activeEffects?.find(e => e.type === 'weaken' && game.tick < e.expiresAt);
            const waveDmg = waveWeaken ? Math.max(1, Math.floor(enemy.damage * (waveWeaken.damageMult || 0.7))) : enemy.damage;
            colonistTakeDamage(bestTarget, waveDmg, game, enemy);
            return;
        }

        for (const c of nearbyColonists) {
            if (c.hp <= 0 || c.state !== 'fighting') continue;
            if (manhattanDist(enemy.x, enemy.y, c.x, c.y) <= 1) return;
        }

        const dist = manhattanDist(enemy.x, enemy.y, this.nexusPosition.x, this.nexusPosition.y);
        if (dist <= 1) {
            const cooldown = enemy.attackCooldown || COLONIST_CONFIG.baseAttackCooldown;
            if (game.tick - (enemy._lastAttackTick || 0) < cooldown) return;
            enemy._lastAttackTick = game.tick;
            enemy._lastAttackKind = 'melee';
            enemy._lastAttackDir = { dx: Math.sign(this.nexusPosition.x - enemy.x), dy: Math.sign(this.nexusPosition.y - enemy.y) };
            this.nexusHp -= enemy.damage;
            const nexusTile = game.map[this.nexusPosition.y]?.[this.nexusPosition.x];
            if (nexusTile) nexusTile._dmgFlashUntil = game.tick + COMBAT_VISUALS.dmgFlashTtl;
            return;
        }

        if (!enemy.path || enemy.path.length === 0 || (enemy.pathAge || 0) > WAVE_CONFIG.repathInterval) {
            enemy.path = findEnemyPath(game.map, enemy.x, enemy.y, this.nexusPosition.x, this.nexusPosition.y);
            if (!enemy.path) {
                enemy.pathAge = WAVE_CONFIG.repathInterval - 3;
            } else {
                enemy.pathAge = 0;
            }
        }

        if (enemy.path && enemy.path.length > 0) {
            const next = enemy.path[0];
            // A cached route that no longer starts beside the enemy (it was displaced)
            // is stale: following it would teleport. Drop it and re-route next turn.
            if (Math.abs(next.x - enemy.x) + Math.abs(next.y - enemy.y) !== 1) {
                enemy.path = null;
                return;
            }
            if (isBreakableByEnemies(game.map, next.x, next.y)) {
                attackStructure(game, next.x, next.y, enemy.damage);
                enemy.pathAge = (enemy.pathAge || 0) + 1;
                return;
            }
            if (isPassableForEnemies(game.map, next.x, next.y)) {
                if (game.isTileOccupied(next.x, next.y) && (enemy._occupiedWait || 0) < 2) {
                    enemy._occupiedWait = (enemy._occupiedWait || 0) + 1;
                    return;
                }
                enemy._occupiedWait = 0;
                moveEntity(enemy, next.x, next.y, dur);
                enemy.path.shift();
                enemy.pathAge = (enemy.pathAge || 0) + 1;
            } else {
                enemy.path = null;
            }
        }
    }

    getPathPreview(game) {
        if (!this.active || !this.nexusPosition) return [];
        if (this._pathPreviewCache && this._pathPreviewAge < 30) {
            this._pathPreviewAge++;
            return this._pathPreviewCache;
        }
        const allPoints = [];
        for (const p of this.portals) {
            const path = findEnemyPath(game.map, p.x, p.y, this.nexusPosition.x, this.nexusPosition.y);
            if (path) {
                for (const pt of path) allPoints.push(pt);
            }
        }
        this._pathPreviewCache = allPoints;
        this._pathPreviewAge = 0;
        return allPoints;
    }

    invalidatePathPreview() {
        this._pathPreviewCache = null;
    }

    endWave(game, victory) {
        if (victory) {
            this.highestWaveCompleted = this.currentWave;
            const voidMult = game.colonists.filter(c => c.hp > 0 && !c.golem && !c.onExpedition)
                .reduce((best, c) => Math.max(best, getEquipmentStat(c, 'voidEssenceGainMult') || 1), 1);
            const bonusEssence = Math.round(this.currentWave * WAVE_CONFIG.bonusEssencePerWave * voidMult * (this.forcedWaveBonusMult || 1));
            game.resources.add({ void_essence: bonusEssence });
            checkColonyMilestones(game);
            game.notifications.push({ text: tr('msg.waves.wave_complete', { wave: this.currentWave, essence: bonusEssence }), tick: game.tick, type: 'success' });
            game.eventLog.add(game, { key: 'msg.waves.wave_defeated_log', params: { wave: this.currentWave } }, 'success', null);
            game.story.checkMilestone('first_wave_completed', game);
            if (game.stats) game.stats.wavesCompleted++;
            if (game.stats?.wavesCompleted >= 10) game.story.checkMilestone('waves_10_complete', game);

            if (this.tideCallerActive) {
                if (!game.voidTideCallerBuffs) game.voidTideCallerBuffs = [];
                const buffTypes = [
                    { type: 'research_speed', mult: 0.05, labelKey: 'msg.waves.tide_buff_research_speed' },
                    { type: 'crafting_speed', mult: 0.05, labelKey: 'msg.waves.tide_buff_crafting_speed' },
                    { type: 'combat_damage', mult: 0.05, labelKey: 'msg.waves.tide_buff_combat_damage' },
                ];
                const picked = buffTypes[Math.floor(Math.random() * buffTypes.length)];
                game.voidTideCallerBuffs.push({ type: picked.type, mult: picked.mult });
                const tideBonus = Math.round(this.currentWave * 3 * voidMult);
                game.resources.add({ void_essence: tideBonus });
                game.notifications.push({ text: tr('msg.waves.tide_caller_toast', { buff: tr(picked.labelKey), essence: tideBonus }), tick: game.tick, type: 'success' });
                game.eventLog.add(game, { key: 'msg.waves.tide_caller_log', params: { buff: ref(picked.labelKey), essence: tideBonus } }, 'success', null);
            }
        } else {
            game.notifications.push({ text: tr('msg.waves.wave_failed', { wave: this.currentWave }), tick: game.tick, type: 'danger' });
            game.eventLog.add(game, { key: 'msg.waves.nexus_destroyed_log', params: { wave: this.currentWave } }, 'danger', { type: 'position', ...this.nexusPosition });
            const tile = game.map[this.nexusPosition.y][this.nexusPosition.x];
            tile.structure = null;
            tile.passable = true;
            if (game.mapIndex) game.mapIndex.removeStructure(this.nexusPosition.x, this.nexusPosition.y, 'void_nexus');
            game.markRoomsDirty();
        }

        if (game._voidWhisperPactColonist) {
            const pactId = game._voidWhisperPactColonist;
            game._voidWhisperPactColonist = null;
            if (!victory) {
                const pactColonist = game.colonists.find(c => c.id === pactId);
                if (pactColonist && pactColonist.hp > 0) {
                    pactColonist.hp = 0;
                    pactColonist.state = 'dead';
                    releaseColonistTasks(pactColonist, game);
                    game.notifications.push({ text: tr('msg.waves.void_pact_forfeit', { name: pactColonist.name }), tick: game.tick, type: 'danger' });
                    game.eventLog.add(game, { key: 'msg.waves.void_pact_forfeit', params: { name: pactColonist.name } }, 'danger', { type: 'colonist', id: pactColonist.id });
                }
            }
        }

        game._voidCommunionAvailable = true;
        this.lastWaveResult = { wave: this.currentWave, victory };
        this.active = false;
        this.enemies = [];
        this.portals = [];
    }
}

function pickFromComposition(composition, currentWave) {
    const eligible = composition.filter(c => !c.minWave || currentWave >= c.minWave);
    if (eligible.length === 0) return null;
    const totalWeight = eligible.reduce((sum, c) => sum + (c.weight || 1), 0);
    let roll = Math.random() * totalWeight;
    for (const entry of eligible) {
        roll -= (entry.weight || 1);
        if (roll <= 0) return entry.entity;
    }
    return eligible[eligible.length - 1].entity;
}

const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const ENEMY_MAX_NODES = WAVE_CONFIG.maxPathNodes;

class EnemyHeap {
    constructor() { this.data = []; }
    push(node) { this.data.push(node); this._up(this.data.length - 1); }
    pop() {
        const top = this.data[0];
        const last = this.data.pop();
        if (this.data.length > 0) { this.data[0] = last; this._down(0); }
        return top;
    }
    get length() { return this.data.length; }
    _up(i) {
        const node = this.data[i];
        while (i > 0) {
            const p = (i - 1) >> 1;
            if (this.data[p].f <= node.f) break;
            this.data[i] = this.data[p];
            i = p;
        }
        this.data[i] = node;
    }
    _down(i) {
        const len = this.data.length;
        const node = this.data[i];
        while (true) {
            let s = i, l = 2 * i + 1, r = 2 * i + 2;
            if (l < len && this.data[l].f < this.data[s].f) s = l;
            if (r < len && this.data[r].f < this.data[s].f) s = r;
            if (s === i) break;
            this.data[i] = this.data[s];
            this.data[s] = node;
            i = s;
        }
    }
}

function getBreakCost(map, x, y) {
    const tile = map[y][x];
    const hp = tile.structureHp !== undefined ? tile.structureHp : (BUILDINGS[tile.structure]?.hp || 50);
    return Math.max(2, Math.ceil(hp / 5));
}

function findEnemyPath(map, startX, startY, endX, endY) {
    const open = new EnemyHeap();
    const closed = new Set();
    const cameFrom = new Map();
    const gScore = new Map();

    const key = (x, y) => (y << 16) | x;
    const start = key(startX, startY);

    gScore.set(start, 0);
    open.push({ x: startX, y: startY, f: manhattanDist(startX, startY, endX, endY) });

    let iterations = 0;
    while (open.length > 0 && iterations < ENEMY_MAX_NODES) {
        iterations++;
        const current = open.pop();
        const currentKey = key(current.x, current.y);

        if (closed.has(currentKey)) continue;

        if (manhattanDist(current.x, current.y, endX, endY) <= 1) {
            const path = [];
            let ck = currentKey;
            while (ck !== start) {
                path.push({ x: ck & 0xFFFF, y: ck >> 16 });
                const prev = cameFrom.get(ck);
                if (prev === undefined) break;
                ck = prev;
            }
            path.reverse();
            return path;
        }

        closed.add(currentKey);

        for (const [dx, dy] of DIRS) {
            const nx = current.x + dx;
            const ny = current.y + dy;
            if (nx < 0 || nx >= CONFIG.MAP_WIDTH || ny < 0 || ny >= CONFIG.MAP_HEIGHT) continue;
            const nKey = key(nx, ny);
            if (closed.has(nKey)) continue;

            let cost = 1;
            if (isBreakableByEnemies(map, nx, ny)) {
                cost = getBreakCost(map, nx, ny);
            } else if (!isPassableForEnemies(map, nx, ny)) {
                continue;
            }

            const tentativeG = gScore.get(currentKey) + cost;
            if (tentativeG < (gScore.get(nKey) ?? Infinity)) {
                cameFrom.set(nKey, currentKey);
                gScore.set(nKey, tentativeG);
                const f = tentativeG + manhattanDist(nx, ny, endX, endY);
                open.push({ x: nx, y: ny, f });
            }
        }
    }

    return null;
}


function getWaveSpawnPosition(side, nexus) {
    const { near, offsetRange } = WAVE_CONFIG.spawnDistance;
    const offset = Math.floor(Math.random() * offsetRange) - Math.floor(offsetRange / 2);
    switch (side) {
        case 0: return { x: Math.max(0, Math.min(CONFIG.MAP_WIDTH - 1, nexus.x + offset)), y: Math.max(0, nexus.y - near) };
        case 1: return { x: Math.min(CONFIG.MAP_WIDTH - 1, nexus.x + near), y: Math.max(0, Math.min(CONFIG.MAP_HEIGHT - 1, nexus.y + offset)) };
        case 2: return { x: Math.max(0, Math.min(CONFIG.MAP_WIDTH - 1, nexus.x + offset)), y: Math.min(CONFIG.MAP_HEIGHT - 1, nexus.y + near) };
        case 3: return { x: Math.max(0, nexus.x - near), y: Math.max(0, Math.min(CONFIG.MAP_HEIGHT - 1, nexus.y + offset)) };
        default: return { x: nexus.x, y: Math.max(0, nexus.y - near) };
    }
}
