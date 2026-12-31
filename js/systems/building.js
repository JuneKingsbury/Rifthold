/**
 * Placement and gathering designations: validates where a structure/floor can
 * be built (terrain, collision, research, per-type maxCount, resource cost) and
 * queues the resulting build/gather tasks. Driven by player input, not the tick
 * loop. Colonists later execute the queued tasks.
 */
import { BUILDINGS, RESOURCES, UNBUILDABLE_TERRAIN, WORK_CONFIG, INDESTRUCTIBLE_STRUCTURES, PLANT_STRUCTURES, IMPASSABLE_STRUCTURES } from '../core/config.js';
import { teleportEntity } from './movement-lerp.js';

// Extra maxCount slots a building gets beyond its base def.maxCount: a
// research-driven bonus stored on game[maxCountBonusKey], plus a special-case
// +3 for mana crystals once mana_reservoir is researched. Kept in one place so
// the placement gate and every UI limit/at-max display agree.
export function getMaxCountBonus(def, buildType, game) {
    let bonus = def.maxCountBonusKey ? (game[def.maxCountBonusKey] || 0) : 0;
    if (buildType === 'mana_crystal' && game.research.isResearched('mana_reservoir')) bonus += 3;
    return bonus;
}

// Facing directions, in clockwise order on screen starting from the default.
// tile.facing (and a build designation's/task's facing) is an index into this
// list. A missing or 0 value means south, the way every sprite faced before
// rotation existed, so old saves and skins need no migration.
export const FACINGS = ['south', 'west', 'north', 'east'];

// Only the build menu's Furniture tab rotates. Production stations, defenses
// and ruin pieces always face south. noRotate opts a furniture piece out.
export function isRotatable(buildType) {
    const def = BUILDINGS[buildType];
    return !!def && def.structureType === 'furniture' && def.category === 'Furniture' && !def.noBuild && !def.noRotate;
}

// The facing index of the structure on a tile. A stale value left behind by a
// removed piece, or one on a piece that can't rotate, reads as south.
export function getFacing(tile) {
    return tile?.structure && tile.facing && isRotatable(tile.structure) ? tile.facing : 0;
}

// The facing one quarter turn from `facing`: dir 1 is clockwise, -1 counterclockwise.
export function turnFacing(facing, dir) {
    return ((facing || 0) + dir + FACINGS.length * 2) % FACINGS.length;
}

/**
 * Why the structure at (x, y) can't be rotated, as an i18n key, or null if it
 * can. Rotation is cosmetic, so unlike moving it is never blocked by combat.
 */
export function getRotateError(game, x, y) {
    const tile = game.map[y]?.[x];
    if (!tile || tile.sealed || !tile.structure || !isRotatable(tile.structure)) return 'msg.rotate.not_rotatable';
    // A pending deconstruct or replacement build targets this exact piece.
    if (tile.designation) return 'msg.move.has_order';
    return null;
}

/**
 * Turns the structure at (x, y) a quarter turn (dir 1 clockwise, -1
 * counterclockwise), instantly and for free. Returns null on success, else an
 * i18n key for why it failed (nothing changes).
 */
export function rotateStructure(game, x, y, dir = 1) {
    const error = getRotateError(game, x, y);
    if (error) return error;
    const tile = game.map[y][x];
    const facing = turnFacing(getFacing(tile), dir);
    if (facing) tile.facing = facing;
    else delete tile.facing;
    return null;
}

// facing: the FACINGS index the finished piece will face. Ignored for pieces
// that can't rotate.
export function designateBuild(game, x, y, buildType, facing = 0) {
    const tile = game.map[y][x];
    if (tile.sealed) return false;
    if (tile.resource) return false;
    if (UNBUILDABLE_TERRAIN.has(tile.terrain)) return false;

    const def = BUILDINGS[buildType];
    if (!def || def.noBuild) return false;
    // The Rift Gate is legacy: maps where every chain has a rift anchor launch from those instead.
    if (def.legacy && !game.ruins.needsLegacyGate()) return false;

    // Building over an existing tile replaces its structure, so protected
    // structures (the Arcane Core) must be refused here rather than overwritten.
    if (INDESTRUCTIBLE_STRUCTURES.has(tile.structure)) return false;

    if (!game.resources.has(def.cost)) return false;

    if (def.research && !game.research.isResearched(def.research)) return false;

    if (def.maxCount !== undefined) {
        // Built copies plus pending build orders (each build designation has a
        // matching 'build' task), without scanning the whole map.
        let count = game.mapIndex.getStructurePositions(buildType).size;
        for (const t of game.taskQueue.getAll()) {
            if (t.type === 'build' && t.buildType === buildType) count++;
        }
        const bonus = getMaxCountBonus(def, buildType, game);
        if (count >= def.maxCount + bonus) return false;
    }

    // Farm tiles belong to the crop: no furniture on them (zoning likewise
    // refuses tiles that already hold furniture).
    if (def.structureType === 'furniture' && tile.zone) return false;

    const isFloor = def.structureType === 'floor';
    // The existing floor/structure stays until a colonist completes the build
    // (completeTask swaps it and refunds its recovery share); cancelling the
    // order therefore leaves the original untouched.
    const existing = isFloor ? tile.floor : tile.structure;
    if (existing === buildType) return false;

    // A pending deconstruct on this tile converts into the replacement, but only
    // when it targets the same layer we are building on (deconstruct removes the
    // structure first, else the floor).
    let supersededDeconstruct = false;
    if (tile.designation) {
        const dType = tile.designation.type;
        const targetsOurLayer = isFloor ? (!tile.structure && tile.floor) : tile.structure;
        if (dType !== 'deconstruct' || !targetsOurLayer) return false;
        supersededDeconstruct = true;
    }

    // Walls and other impassable structures block the tile, so only the structure
    // being replaced may account for impassability on a structure build.
    if (!tile.passable && !(!isFloor && tile.structure)) return false;

    if (supersededDeconstruct) {
        const task = game.taskQueue.getAllByPosition(x, y).find(t => t.type === 'deconstruct');
        if (task) game.taskQueue.remove(task.id);
    }

    game.resources.deduct(def.cost);
    tile.designation = { type: 'build', buildType };
    const task = {
        type: 'build',
        skillRequired: 'building',
        x, y,
        workAmount: def.work,
        buildType,
    };
    // The designation's copy drives the ghost preview; the task's copy is what
    // completeTask applies to the finished piece.
    if (facing && isRotatable(buildType)) {
        tile.designation.facing = facing;
        task.facing = facing;
    }

    game.taskQueue.add(task);

    return true;
}

export function designateGather(game, x, y) {
    const tile = game.map[y][x];
    if (tile.sealed || !tile.resource || tile.designation) return false;

    const rDef = RESOURCES[tile.resource.type];
    if (!rDef) return false;

    tile.designation = { type: rDef.designation };
    game.taskQueue.add({
        type: rDef.designation,
        skillRequired: 'building',
        x, y,
        workAmount: rDef.work,
    });
    return true;
}

export function designateChop(game, x, y) {
    const tile = game.map[y][x];
    if (!tile.resource) return false;
    const rDef = RESOURCES[tile.resource.type];
    if (!rDef || rDef.designation !== 'chop') return false;
    return designateGather(game, x, y);
}

export function designateMine(game, x, y) {
    const tile = game.map[y][x];
    if (!tile.resource) return false;
    const rDef = RESOURCES[tile.resource.type];
    if (!rDef || rDef.designation !== 'mine') return false;
    return designateGather(game, x, y);
}

export function cancelDesignation(game, x, y) {
    const tile = game.map[y][x];
    if (tile.sealed) return;

    if (tile.designation) {
        if (tile.designation.type === 'build') {
            const def = BUILDINGS[tile.designation.buildType];
            if (def) game.resources.add(def.cost);
        }
        // Each designation has a same-typed task. Other tasks can share the tile
        // (e.g. crafting at a station), so remove only the designation's own.
        const task = game.taskQueue.getAllByPosition(x, y).find(t => t.type === tile.designation.type);
        if (task) game.taskQueue.remove(task.id);
        tile.designation = null;
        return;
    }

    // Right-click on a dormant rift anchor marks it for attuning (it can't be deconstructed).
    if (tile.structure === 'rift_anchor' && !tile.designation) {
        tile.designation = { type: 'attune_anchor' };
        game.taskQueue.add({
            type: 'attune_anchor',
            skillRequired: 'building',
            x, y,
            workAmount: WORK_CONFIG.attuneAnchorWork,
        });
        return;
    }

    // Right-click on an unlooted crypt chest marks it for looting (it can't be deconstructed).
    if (tile.structure === 'ancient_chest' && !tile.designation) {
        tile.designation = { type: 'loot_chest' };
        game.taskQueue.add({
            type: 'loot_chest',
            skillRequired: 'building',
            x, y,
            workAmount: WORK_CONFIG.lootChestWork,
        });
        return;
    }

    if ((tile.structure || tile.floor) && !tile.designation) {
        if (INDESTRUCTIBLE_STRUCTURES.has(tile.structure)) return;
        if (game.taskQueue.hasTaskTypeAt(x, y, 'deconstruct')) return;

        tile.designation = { type: 'deconstruct' };
        game.taskQueue.add({
            type: 'deconstruct',
            skillRequired: 'building',
            x, y,
            // Clearing a plant is a quick pull, not a teardown.
            workAmount: PLANT_STRUCTURES.has(tile.structure) ? BUILDINGS[tile.structure].work : WORK_CONFIG.deconstructWork,
        });
    }
}

// Task types tied to the station on their tile (crafting, cooking, enchanting,
// research, repairs). They follow a moved structure to its new tile. Other tasks
// that can share a tile (farming, hunting) belong to the tile, not the furniture.
const STRUCTURE_BOUND_TASKS = new Set(['craft', 'cook', 'enchant', 'research', 'repair', 'repair_trinket']);

// Animal tasks aimed at a beast circle's tile, which follow the circle.
const PEN_BOUND_TASKS = new Set(['feed_animal', 'lead_animal']);

// Per-tile fields that describe the structure itself rather than the ground, so
// they travel with it when it moves. The turret cooldown must travel too, or
// moving a turret would let it fire again at once.
const STRUCTURE_TILE_FIELDS = ['structureHp', 'powerPriority', 'pedestalArtifact', 'pedestalCharge', 'pedestalInactive',
    '_turretLastAttackTick', '_dmgFlashUntil', 'facing'];

/**
 * Why the structure at (x, y) can't be moved, as an i18n key, or null if it can.
 * Only buildable furniture moves: walls, floors, fixed ruin pieces (the Arcane
 * Core, crypt chests, rift anchors) and noMove pieces (ritual chalk) never do.
 */
export function getMoveSourceError(game, x, y) {
    const tile = game.map[y]?.[x];
    if (!tile || tile.sealed || !tile.structure) return 'msg.move.not_movable';
    const def = BUILDINGS[tile.structure];
    // noMove: pieces whose placement is the point, e.g. ritual chalk, which
    // worldgen lays out in ruins and the player only builds by hand.
    if (!def || def.structureType !== 'furniture' || def.noBuild || def.noMove || INDESTRUCTIBLE_STRUCTURES.has(tile.structure)) {
        return 'msg.move.not_movable';
    }
    // A pending deconstruct or replacement build targets this exact tile.
    if (tile.designation) return 'msg.move.has_order';
    // Enemies path to the nexus position fixed at wave start.
    if (tile.structure === 'void_nexus' && game.waves?.active) return 'msg.move.nexus_wave';
    // Defenses stay put while raiders or wave enemies are on the map, so a fight
    // can't be won by teleporting turrets around. Hostile wildlife doesn't count.
    if (def.category === 'Defense' && enemiesOnMap(game)) return 'msg.move.defense_combat';
    return null;
}

function enemiesOnMap(game) {
    const alive = e => e.hp > 0;
    return !!(game.raiders?.some(alive) || game.waves?.enemies?.some(alive));
}

function isOccupiedByCreature(game, x, y) {
    const here = e => e.hp > 0 && e.x === x && e.y === y;
    if (game.colonists.some(c => !c.onExpedition && here(c))) return true;
    if (game.entities.some(here)) return true;
    if (game.raiders?.some(here)) return true;
    return !!game.waves?.enemies?.some(here);
}

/**
 * Why the structure at (fromX, fromY) can't move to (toX, toY), as an i18n key,
 * or null if it can. The destination follows designateBuild's placement rules,
 * except it must have no structure (a decorative plant is cleared instead) and
 * no farm zone.
 */
export function getMoveDestinationError(game, fromX, fromY, toX, toY) {
    const sourceError = getMoveSourceError(game, fromX, fromY);
    if (sourceError) return sourceError;
    if (fromX === toX && fromY === toY) return 'msg.move.same_tile';
    const tile = game.map[toY]?.[toX];
    if (!tile || tile.sealed || UNBUILDABLE_TERRAIN.has(tile.terrain)) return 'msg.move.bad_terrain';
    if (tile.resource) return 'msg.move.blocked';
    if (tile.zone) return 'msg.move.farm';
    if (tile.structure && !PLANT_STRUCTURES.has(tile.structure)) return 'msg.move.blocked';
    if (tile.designation) return 'msg.move.blocked';
    if (!tile.passable) return 'msg.move.bad_terrain';
    // Solid pieces (the nexus, trade rift) would trap whoever stands there.
    const type = game.map[fromY][fromX].structure;
    if (IMPASSABLE_STRUCTURES.has(type) && isOccupiedByCreature(game, toX, toY)) return 'msg.move.occupied';
    return null;
}

// Sends a colonist who was walking to or working at a moved piece back to idle,
// so it re-plans. Other states (fighting, drafted, sleeping) are left alone.
function resetWorker(c) {
    c.path = [];
    if (c.state === 'moving' || c.state === 'working') c.state = 'idle';
}

/**
 * Instantly moves a piece of furniture to an empty tile at no cost, keeping its
 * state: HP, power and pedestal settings, bed owner, penned animals, and station
 * orders (an order in progress keeps its work and is re-picked up at the new spot).
 * Returns null on success, else an i18n key for why it failed (nothing changes).
 */
export function moveStructure(game, fromX, fromY, toX, toY) {
    const error = getMoveDestinationError(game, fromX, fromY, toX, toY);
    if (error) return error;
    const from = game.map[fromY][fromX];
    const to = game.map[toY][toX];
    const type = from.structure;

    // The destination is empty or holds a decorative plant, which any build clears.
    if (to.structure && game.mapIndex) game.mapIndex.removeStructure(toX, toY, to.structure);
    to.structure = type;
    to.passable = !IMPASSABLE_STRUCTURES.has(type);
    for (const field of STRUCTURE_TILE_FIELDS) {
        if (from[field] !== undefined) to[field] = from[field];
        else delete to[field];
        delete from[field];
    }
    from.structure = null;
    from.passable = true;
    if (game.mapIndex) {
        game.mapIndex.removeStructure(fromX, fromY, type);
        game.mapIndex.addStructure(toX, toY, type);
    }

    if (type === 'bed') {
        for (const c of game.colonists) {
            if (!c.assignedBed || c.assignedBed.x !== fromX || c.assignedBed.y !== fromY) continue;
            c.assignedBed = { x: toX, y: toY };
            if (c.state === 'sleeping' && c.x === fromX && c.y === fromY) {
                // Asleep in it: carry them along, or they wake "on the ground".
                teleportEntity(c, toX, toY);
                c.path = [];
            } else if (c._sleepAfterMove && c.state === 'moving') {
                // Walking to it: drop the stale path. Their next idle check
                // heads for the new spot.
                delete c._sleepAfterMove;
                c.path = [];
                c.state = 'idle';
            }
        }
    }

    const queue = game.taskQueue;
    if (type === 'beast_circle') {
        for (const a of game.entities) {
            if (a.penX === fromX && a.penY === fromY) { a.penX = toX; a.penY = toY; }
        }
        // A tame being led in, or an animal being moved here, settles at the new spot.
        for (const task of queue.getAll()) {
            if (task.penX === fromX && task.penY === fromY) { task.penX = toX; task.penY = toY; }
        }
    }
    // A party gathering at the circle regroups at its new spot.
    if (type === 'gathering_circle') {
        for (const exp of game.exploration?.expeditions || []) {
            if (exp.status === 'gathering' && exp.gatherPos?.x === fromX && exp.gatherPos?.y === fromY) exp.gatherPos = { x: toX, y: toY };
        }
    }

    for (const task of queue.getAllByPosition(fromX, fromY)) {
        if (PEN_BOUND_TASKS.has(task.type) && type === 'beast_circle') {
            // Keep the claim: the walker re-paths to the task's new tile once idle.
            const worker = task.status === 'in_progress' ? game.colonists.find(c => c.currentTaskId === task.id) : null;
            queue.updatePosition(task, toX, toY);
            if (worker) resetWorker(worker);
            continue;
        }
        if (!STRUCTURE_BOUND_TASKS.has(task.type)) continue;
        if (task.status === 'in_progress') {
            // The worker stands by the old spot. Free it so someone takes the
            // order up at the new one, but keep the work already done.
            const workDone = task.workDone;
            const worker = game.colonists.find(c => c.currentTaskId === task.id);
            queue.release(task.id);
            task.workDone = workDone;
            if (worker) {
                worker.currentTaskId = null;
                resetWorker(worker);
            }
        }
        queue.updatePosition(task, toX, toY);
    }

    game.markRoomsDirty();
    if (game.waves?.active) game.waves.invalidatePathPreview();
    game.power?.update(game);
    return null;
}
