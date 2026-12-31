import { ROOM_QUALITY_TIERS } from './config.js';
import { CONFIG, GAME_VERSION, RESEARCH, EASTER_EGG_COLONISTS, FOOD_DECAY_CONFIG, BLIGHT_CONFIG, SPELL_TOMES, SPELLS, MAGIC_SKILLS, MAGIC_STUDY_CONFIG, COMBAT_VISUALS, GOLEM_TYPES, TRINKETS, WEAPONS, ARMORS, HELMETS, TOOLS, SKILLS, EVENTS, TERRAIN, RENDER_CONFIG, RECIPES, SALVAGE_RATE, COLONIST_CONFIG, ALL_ITEMS, TRAITS, TRAIT_EXCLUSIONS, RACES, HUMAN_NAMES, NYMPH_NAMES, FERIN_NAMES, KOBALOS_NAMES, BUFOS_NAMES, WORK_CONFIG, STORY_MILESTONES, TRADE_RIFT_CONFIG, ENCHANTMENT_TIERS, QUALITY_TIERS, RITUALS, SEASONS, SEASON_ADVANCE_NOTICE, PRIORITY_PROFILES } from './config.js';
import { WILDLIFE_CONFIG, LANDMARK_BLUEPRINTS, MAP_GENERATORS, CRYPT_CONFIG } from './config.js';
import { PATHFINDING_CONFIG, POWER_PRIORITY } from './config.js';
import { initModsUI } from '../ui/ui-mods.js';
import { getLoadedManifests, getDiscoveredManifests, setModEnabled, markModsInitialized } from './mod-registry.js';
import { generateMap, getTileVisuals, takeGeneratedRuins } from '../world/map.js';
import { RuinSystem } from '../systems/ruins.js';
import { generateStartMap } from '../ui/start-map.js';
import { Camera } from '../ui/camera.js';
import { Renderer } from '../ui/renderer.js';
import { InputHandler } from '../ui/input.js';
import { SkinManager, DEFAULT_SKIN } from '../ui/skin-manager.js';
import { createColonist, createGolem, refreshCustomColonist, updateColonist, addThought, grantCastXp, invalidateEquipStatCache, recalcMaxMana } from '../entities/colonist.js';
import { TaskQueue } from './tasks.js';
import { ResourceManager } from '../systems/resources.js';
import { detectRooms, calculateRoomQualities } from '../world/rooms.js';
import { updateFarming } from '../systems/farming.js';
import { queueCraftingOrder, queueEnchantingOrder, cancelCraftingOrder, updateAutoCook, updateAutoCraft } from '../systems/crafting.js';
import { Weather } from '../world/weather.js';
import { updateWildlife, designateHunt } from '../entities/wildlife.js';
import { CombatSystem } from '../entities/combat.js';
import { EventSystem, getTradeRates, computeTradeValues } from '../systems/events.js';
import { SocialSystem } from '../systems/social.js';
import { UI } from '../ui/ui.js';
import { Minimap } from '../ui/minimap.js';
import { ResearchSystem, updateResearch } from '../systems/research.js';
import { updateTamedAnimals, updateFollowingAnimalRoles, designateTame, releaseAnimal } from '../entities/taming.js';
import { updateSummons } from '../entities/summons.js';
import { completeTask } from '../entities/task-executor.js';
import { CROPS, WINTER_FEAST_CONFIG } from './config.js';
import { syncEntityIdCounter, createWildAnimal, getNextId } from '../entities/entity-factory.js';
import { PowerSystem } from '../systems/power.js';
import { getTilePedestalStats, getMaxPedestalCharge } from '../systems/artifacts.js';
import { ExplorationSystem } from '../systems/exploration.js';
import { EXPEDITION_ENEMIES, NPC_ENCOUNTERS, REALMS, WORLD_SIZE_COLONY } from './config/exploration.js';
import { ENTITIES } from './config/entities.js';
import { TradeRiftSystem } from '../systems/traderift.js';
import { rollItem, applyEnchantmentEffect, pickTomeKey, pickArtifactKey, itemName } from '../entities/item-roll.js';
import { WaveSystem } from '../entities/waves.js';
import { EventLog } from '../ui/eventlog.js';
import { saveGame, loadGame, hasSave, exportSave, importSave, saveToSlot, loadFromSlot, saveAutoSlot, getAllSlotsMeta, migrateColonySave, exportSlot, syncAllFromCloud, setCloudConflictResolver, getLastSyncTime, forceSyncNow, PER_SAVE_SETTING_DEFAULTS, applyPerSaveSettings, slotLabel } from './save.js';
import { getGdriveAPI } from './gdrive-web.js';
import { escapeHtml, escapeAttr, jsArg, isTouchUI, isDevMode } from '../ui/ui-utils.js';
import { getLanguage, getAvailableLanguages, t, tp, ref, defRef } from './i18n.js';
import { resourceName, entityName, raceName, idLabel, buildingName } from './names.js';
import { getMoveSourceError, moveStructure, rotateStructure } from '../systems/building.js';
import { applyDomI18n } from '../ui/i18n-dom.js';
import { initResizeHandles } from '../ui/resize.js';
import { SpatialHash } from '../world/spatial.js';
import { MapIndex } from '../world/mapindex.js';
import { teleportEntity, getEntityRenderPos } from '../systems/movement-lerp.js';
import { manhattanDist } from '../world/pathfinding.js';
import { renderGlossaryHTML, initGlossaryInteraction } from '../ui/glossary.js';
import { spawnProjectileImpact, spawnParticle } from '../ui/overlay-renderer.js';
import { renderChangelogHTML, initChangelogInteraction, renderCreditsHTML } from '../ui/changelog.js';
import { checkComplexStructures, hasRitualAltar } from '../systems/complexBuildings.js';
import { COMPLEX_STRUCTURES, PLANT_STRUCTURES, BUILDINGS } from './config.js';
import { updateAutoRepair } from '../systems/auto-repair.js';
import { StorySystem } from '../systems/story.js';
import { TutorialSystem } from '../systems/tutorial.js';
import { SoundManager } from './sound.js';
import { TickProfiler } from './perf-probe.js';
import { keybindingRowsHtml, beginRebindCapture, clearStoredBindings, resetStoredBinding, formatKeyLabel } from '../ui/keybindings-ui.js';
import { DICE_CONFIG, SHARD_ENEMIES, SHARD_BOSS_SPRITES, SHARD_BOSS_EFFECTS, SHARD_BOSS_CONFIG, DICE_FACE_SETS, RELICS } from './config/dice.js';
import '../ui/ui-dice.js';

const _SIPHON_CONFIG = {
    clickBase: 5,
    resonanceBonus: 4,       // +4 charge per click per Resonance level
    holdClickRateBase: 1,    // base clicks/s while holding the Channel button
    holdClickRateBonus: 0.5, // +0.5 clicks/s per Resonance level
    passiveBase: 0.15,       // base passive charge/tick (at TICK_RATE=200ms, ~0.75/s)
    seepageBonus: 0.10,      // +0.1/tick per Seepage level
    essenceBase: 1,
    crystallizationMult: 0.6, // +60% burst yield per Crystallization level
    convergenceGold: [0, 1, 2, 5],
    voidHeartMaxCharge: 200,
    critEvery: 10,           // every 10th click is a Resonant Strike (3x power)
    autoBurstUnlockLevel: 3, // Crystallization level that unlocks Auto-Burst
    upgradeCosts: {
        resonance:       [2, 5, 10, 20, 40],
        seepage:         [3, 7, 14, 28, 56],
        crystallization: [4, 9, 18, 36, 72],
        convergence:     [15, 30, 60],
        voidHeart:       [100],
    },
    pulseCooldownTicks: 900,
};

function _setFullscreen(enabled) {
    if (window.Capacitor?.isNativePlatform()) return;
    if (window.electronAPI?.setFullscreen) {
        window.electronAPI.setFullscreen(enabled);
    } else if (enabled && !document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {});
    } else if (!enabled && document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
    }
}

const _isMobileApp = !!window.Capacitor?.isNativePlatform();
// Starting map font size (px) on narrow touch screens. 13 gives about 15px tiles.
const TOUCH_START_ZOOM_FONT = 13;
// Default interface text scale on touch screens, where 12px text is hard to read and hit.
const TOUCH_UI_FONT_SCALE = 1.15;
// First-run defaults on phones (app or browser): half the frames for battery and heat, larger
// interface text, and lighter effects. The barrel warp is a full-screen filter on every
// frame, so it starts off. The scanlines are cheap and stay on.
const TOUCH_FIRST_RUN_SETTINGS = {
    fpsCap: 30,
    uiFontScale: TOUCH_UI_FONT_SCALE,
    particleDensity: 50,
    showCrtWarp: false,
    largeClickTargets: true,
};
// Touch screens no taller than this (px) are phones held sideways. Auto layout gives them
// the tabbed phone layout, since the desktop layout leaves the map a thin strip.
const PHONE_LANDSCAPE_MAX_HEIGHT = 500;

// Whether Layout mode: Auto should use the tabbed (phone) layout right now.
function _autoWantsTabbed() {
    return window.innerWidth <= 768 || (isTouchUI() && window.innerHeight <= PHONE_LANDSCAPE_MAX_HEIGHT);
}

// The stylesheet's phone rules are (max-width: 768px) media queries, which a phone held
// sideways is too wide for. Auto mode gives those screens the same rules through the
// Layout mode: Tabbed class instead.
function _syncAutoTabbedClass(mode) {
    if (mode !== 'auto') return;
    document.body.classList.toggle('force-tabbed', window.innerWidth > 768 && _autoWantsTabbed());
}

// The start screen's settings form, set to the phone defaults above.
function _applyTouchStartScreenDefaults() {
    document.getElementById('start-fps-cap').checked = true;
    document.getElementById('start-ui-font-size').value = TOUCH_UI_FONT_SCALE;
    document.getElementById('start-ui-font-val').textContent = _fontScaleLabel(TOUCH_UI_FONT_SCALE);
    document.getElementById('start-particle-density').value = TOUCH_FIRST_RUN_SETTINGS.particleDensity;
    document.getElementById('start-particle-density-val').textContent = `${TOUCH_FIRST_RUN_SETTINGS.particleDensity}%`;
    document.getElementById('start-crt-warp').checked = false;
    document.getElementById('start-large-clicks').checked = true;
}
// Leaving the app saves at most this often (ms), so flipping between apps doesn't re-save every time.
const BACKGROUND_SAVE_MIN_MS = 15000;
if (_isMobileApp) {
    import('@capacitor/status-bar').then(({ StatusBar }) => {
        StatusBar.setOverlaysWebView({ overlay: true });
        StatusBar.hide();
    }).catch(() => {});
}

// Android's Back button walks the WebView's history and closes the app once there is none.
// While a colony is running, keep one history entry in hand so Back acts like Esc (close the
// open panel, leave build mode, or open the settings menu) instead of quitting mid-game.
function _trapBackButton() {
    if (!_isMobileApp || history.state?.riftholdGame) return;
    history.pushState({ riftholdGame: true }, '');
}
if (_isMobileApp) {
    window.addEventListener('popstate', () => {
        const game = window.game;
        if (!game?._rafId || game._gameOver) return; // start screen: let Back close the app
        game.input?.handleEscape();
        _trapBackButton();
    });
}

// Settings that are not global player preferences. Per-colony ones travel with
// the save (see PER_SAVE_SETTING_DEFAULTS in save.js); primarySaveSlot is the
// slot the running game is bound to. None of these are written to
// colony_settings, except that the tutorial keys there keep holding the last
// New Game choice (written by beginNewGame) so the start screen can preselect it.
const _NON_GLOBAL_SETTING_KEYS = [...Object.keys(PER_SAVE_SETTING_DEFAULTS), 'primarySaveSlot'];

// Display name of a recipe: the name of what it makes (recipe keys are ids like craft_planks).
function _recipeName(recipeKey) {
    const out = Object.keys(RECIPES[recipeKey]?.output || {})[0];
    return out ? resourceName(out) : recipeKey;
}

function _roomTierRank(key) {
    return ROOM_QUALITY_TIERS.findIndex(t => t.key === key);
}

class Game {
    constructor() {
        this.tick = 74;
        this.paused = false;
        this.speed = 1;
        this.accumulator = 0;
        this.lastTime = 0;
        this.timeOfDay = 75;
        this.settings = {
            autoPauseHostile: true,
            // Off hides the pop-up and pause for raids with fewer raiders than living colonists.
            warnWeakRaids: true,
            autoPauseEvent: true,
            // Caravans only toast by default: they arrived about every 5 days in
            // playtests and are rarely urgent. Their popup still waits for the player.
            autoPauseCaravan: false,
            pauseOnDeath: true,
            pauseOnLowHealth: true,
            pauseOnResearch: true,
            uiFontScale: 1,
            uiFontAuto: true,
            autoCookTarget: 0,
            showOverlays: true,
            showNightLighting: true,
            showWeatherParticles: true,
            particleDensity: 100,
            showColonistNames: 'selected',
            showMinimap: true,
            showFps: false,
            autoSaveInterval: 24,
            activeSkin: localStorage.getItem('convocation_skin') || DEFAULT_SKIN,
            demoMode: false,
            darkenOnPause: true,
            primarySaveSlot: null,
            toolbarMode: 'auto',
            largeClickTargets: false,
            pauseOnFocusLoss: true,
            enableScreenShake: true,
            colorblindMode: 'none',
            notificationDuration: 100,
            showDamageFlash: true,
            showCombatParticles: true,
            showProjectiles: true,
            showEquipmentOverlays: true,
            showProgressBars: true,
            showPortalPath: true,
            showBreathing: true,
            showWalkSway: true,
            showAttackSwing: true,
            showActionAnimations: true,
            showTreeSway: true,
            showTerrainDetail: true,
            showExpeditionExtras: true,
            reduceMotion: false,
            showWarmthOverlay: false,
            showDefenseOverlay: false,
            showRoomOverlay: false,
            showAuraOverlay: false,
            craftTargets: {},
            potionAutoUse: {},
            layoutMode: 'auto',
            musicVolume: 50,
            sfxVolume: 50,
            temperatureUnit: 'F',
            ditherDistance: 'light',
            ditherQuality: 'medium',
            showColonistHighlight: false,
            showTutorial: true,
            tutorialLevel: 'some',
            showTutorialArrows: true,
            showObjectives: true,
            fpsCap: 60,
            enableFullscreen: false,
            keyBindings: {},
            showCrtScanlines: true,
            showCrtWarp: true,
            keepScreenAwake: false,
            haptics: true,
            // Read by boot.js before the game loads, so a change applies on restart.
            language: 'en',
        };
        try {
            const saved = JSON.parse(localStorage.getItem('colony_settings'));
            if (saved) {
                // Older builds stored per-colony settings here too. Ignore them so
                // one colony's craft targets don't carry into another.
                for (const key of _NON_GLOBAL_SETTING_KEYS) {
                    if (key !== 'tutorialLevel' && key !== 'showTutorial') delete saved[key];
                }
                Object.assign(this.settings, saved);
                // Auto font size came later. Players still on the old default size get it;
                // anyone who picked their own size keeps it.
                if (saved.uiFontAuto === undefined) {
                    const scale = saved.uiFontScale ?? (saved.uiFontSize != null ? saved.uiFontSize / 12 : 1);
                    this.settings.uiFontAuto = scale === 1 || scale === TOUCH_UI_FONT_SCALE;
                }
            }
            if ((_isMobileApp || isTouchUI()) && !saved) Object.assign(this.settings, TOUCH_FIRST_RUN_SETTINGS);
        } catch (e) {}
        this._fpsFrames = 0;
        this._fpsLastTime = 0;
        this._fpsDisplay = 0;

        this.map = generateMap();
        this.ruins = new RuinSystem(takeGeneratedRuins());
        this.camera = new Camera();
        this.taskQueue = new TaskQueue();
        this.resources = new ResourceManager();
        this.weather = new Weather();
        this.combat = new CombatSystem();
        this.events = new EventSystem();
        this.social = new SocialSystem();
        this.research = new ResearchSystem();
        this.power = new PowerSystem();
        this.waves = new WaveSystem();
        this.exploration = new ExplorationSystem();
        this.tradeRift = new TradeRiftSystem();
        this.eventLog = new EventLog();
        this.story = new StorySystem();
        this.tutorial = new TutorialSystem(this.settings.tutorialLevel);

        this.voidSiphon = {
            charge: 0,
            maxCharge: 100,
            totalClicks: 0,
            totalBursts: 0,
            totalEssenceProduced: 0,
            totalGoldProduced: 0,
            upgrades: { resonance: 0, seepage: 0, crystallization: 0, convergence: 0, voidHeart: 0 },
            voidPulseActive: false,
            voidPulseCooldownTick: 0,
            lastBurstTick: 0,
            lastBurstMs: 0,      // real-time ms stamp of last burst for glyph animation
            clicksSinceCrit: 0,  // counts toward next Resonant Strike
            autoBurst: false,    // player-toggled auto-burst
            _nextPulseMs: _SIPHON_CONFIG.pulseCooldownTicks * 200,
        };

        this.voidShards = {
            active: false,
            ante: 1,
            round: 0,
            rollsLeft: DICE_CONFIG.rollsPerRound,
            dice: [0, 0, 0, 0, 0],
            locked: [false, false, false, false, false],
            lastScore: 0,
            lastChips: 0,
            lastMult: 0,
            lastCategory: '',
            modifiers: [],
            relics: [],
            failStreak: 0,
            shopPhase: false,
            shopOffers: [],
            reforgeOffers: [],
            relicOffer: null,
            earnedFd: 0,
            permanentUpgrades: { extra_roll: 0, ante_cushion: 0, shop_slots: 0, failure_return: 0, base_chips: 0, starting_reforge: 0, modifier_memory: 0 },
            rolling: false,
            runResult: null, // 'win' | 'loss' | null
            bossSchedule: [],
            currentEnemyKey: null,
            bossIntroPending: false,
            forcedLockIndex: -1,
            hasRolledThisRound: false,
            secondChanceUsed: false,
            bonusRolls: 0,
            anchoredDieIndex: -1,
            diceFaces: [
                [...DICE_FACE_SETS.standard.faces],
                [...DICE_FACE_SETS.standard.faces],
                [...DICE_FACE_SETS.standard.faces],
                [...DICE_FACE_SETS.standard.faces],
                [...DICE_FACE_SETS.standard.faces],
            ],
            diceFacePresetKeys: ['standard', 'standard', 'standard', 'standard', 'standard'],
        };

        this.voidShardsMeta = {
            startingReforgeDie: null,
            startingReforgePreset: null,
            startingReforgeValue: null,
        };

        this.manaCrystalBonus = 0;
        this.colonyMilestonesReached = new Set();
        this.discoveredLoot = new Set();
        this.stats = { raidsDefeated: 0, wavesCompleted: 0, expeditionsCompleted: 0, superiorItemsCrafted: 0, masterworkItemsCrafted: 0, itemsEnchanted: 0 };

        this.colonists = [];
        this.colonistGroups = [];
        this._colonistById = new Map();
        this.entities = [];
        this.wildAnimals = [];
        this.raiders = [];
        this.combatEffects = [];
        this.projectiles = [];
        this.divinationModifiers = [];
        this.activeComplexStructures = [];
        // Per-ritual next-available tick, keyed by RITUALS key. Populated by
        // triggerRitual; a ritual is on cooldown while game.tick < its value.
        this.ritualCooldowns = {};
        // Year of the most recent winter feast, so it fires at most once per year.
        this.lastFeastYear = 0;
        this.overlays = [];
        this.worldParticles = [];
        this.alertRipple = null;
        this.notifications = [];
        this.cursor = null;
        this.selectedColonist = null;
        this.selectedColonists = [];
        this.followingColonist = null;
        // Coalesced room-recompute scheduling. roomsDirtyTick is the earliest
        // tick the recompute may run (null when nothing is pending); it is pushed
        // back on each new dirtying so a burst of builds triggers a single
        // recompute once building settles. roomsDirtyDeadline is a hard cap so a
        // continuous build stream cannot starve the recompute indefinitely.
        // Init to 0 so the very first tick recomputes, as it did previously.
        this.roomsDirtyTick = 0;
        this.roomsDirtyDeadline = 0;
        this.roomQualities = {};
        this.workshopQualities = {};
        this.townHallQualities = {};
        this._recipeCacheVersion = 0;

        this.spatial = {
            hostiles: new SpatialHash(),
            colonists: new SpatialHash(),
        };
        this.mapIndex = new MapIndex();

        this.spawnStartingWildlife();

        this.skinManager = window._sharedSkinManager || new SkinManager();
        const gameContainer = document.getElementById('game');
        this.renderer = new Renderer(gameContainer, this.skinManager);
        this.ui = new UI(this);
        this.input = new InputHandler(this, this.renderer.canvas);
        this.minimap = new Minimap(document.getElementById('minimap'), this);
        this.ui.updateModeDisplay(this.input);

        window.game = this;
        window.RENDER_CONFIG = RENDER_CONFIG;
        this.gameLoop = this.gameLoop.bind(this);
    }

    // O(1) colonist lookup by id. Always use this instead of colonists.find().
    getColonist(id) {
        return this._colonistById.get(id) || null;
    }

    addColonist(colonist) {
        this.colonists.push(colonist);
        this._colonistById.set(colonist.id, colonist);
        if (!colonist.golem && !colonist.assignedBed) this._autoAssignBedFor(colonist);
    }

    _autoAssignBedFor(colonist) {
        if (!this.mapIndex) return;
        const bedKeys = this.mapIndex.getStructurePositions('bed');
        if (bedKeys.size === 0) return;
        const occupied = new Set();
        for (const c of this.colonists) {
            if (c.hp > 0 && c.assignedBed) occupied.add(`${c.assignedBed.x},${c.assignedBed.y}`);
        }
        let bestDist = Infinity, bestBed = null;
        for (const k of bedKeys) {
            const bx = k & 0xFFFF, by = k >> 16;
            if (occupied.has(`${bx},${by}`)) continue;
            const d = manhattanDist(colonist.x, colonist.y, bx, by);
            if (d < bestDist) { bestDist = d; bestBed = { x: bx, y: by }; }
        }
        if (bestBed) colonist.assignedBed = bestBed;
    }

    rebuildColonistIndex() {
        this._colonistById.clear();
        for (const c of this.colonists) this._colonistById.set(c.id, c);
    }


    spawnStartingColonists(customDefs = null) {
        const cx = Math.floor(CONFIG.MAP_WIDTH / 2);
        const cy = Math.floor(CONFIG.MAP_HEIGHT / 2);
        const biases = ['building', 'farming', 'crafting'];
        const racePool = Object.keys(RACES);
        for (let i = racePool.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [racePool[i], racePool[j]] = [racePool[j], racePool[i]];
        }
        const startingRaces = racePool.slice(0, 3);
        for (let i = 0; i < 3; i++) {
            const existingNames = this.colonists.map(c => c.name);
            const custom = customDefs?.[i];
            const forcedRace = custom?.race ?? startingRaces[i];
            const c = createColonist(cx + i - 1, cy, biases[i], existingNames, forcedRace);
            if (custom) {
                if (custom.name) c.name = custom.name;
                if (custom.skills) Object.assign(c.skills, custom.skills);
                if (custom.traits) c.traits = [custom.race, ...custom.traits];
                if (custom.bodyVariant != null) c.bodyVariant = custom.bodyVariant;
                if (custom.hairVariant != null) c.hairVariant = custom.hairVariant;
                if (custom.shirtVariant != null) c.shirtVariant = custom.shirtVariant;
                if (custom.nameColor) c.nameColor = custom.nameColor;
            }
            c.priorities[biases[i]] = 1;
            refreshCustomColonist(c);
            addThought(c, 'fresh_start', COLONIST_CONFIG.freshStartMoodBonus, COLONIST_CONFIG.freshStartMoodDuration, this.tick);
            this.addColonist(c);
        }
    }

    spawnStartingWildlife() {
        const types = ['deer', 'deer', 'rabbit', 'rabbit', 'rabbit', 'chicken', 'chicken', 'cow', 'sheep'];
        for (const type of types) {
            for (let attempt = 0; attempt < 20; attempt++) {
                const x = Math.floor(Math.random() * CONFIG.MAP_WIDTH);
                const y = Math.floor(Math.random() * CONFIG.MAP_HEIGHT);
                const tile = this.map[y][x];
                if (tile.terrain === 'water' || tile.terrain === 'rock' || tile.terrain === 'tall_rock' || tile.resource || tile.sealed || tile.structure) continue;
                const wa = createWildAnimal(type, x, y);
                this.entities.push(wa);
                this.wildAnimals.push(wa);
                break;
            }
        }
    }

    start() {
        if (this.colonists.length === 0) {
            this.spawnStartingColonists(this._pendingCustomColonists || null);
        }
        this.paused = true;
        document.getElementById('game').classList.add('paused');
        document.getElementById('pause-overlay').style.display = 'block';
        this.mapIndex.rebuild(this.map);
        this.lastTime = performance.now();
        this._rafId = requestAnimationFrame(this.gameLoop);
        requestAnimationFrame(() => resetMinimapSize());

        if (this.settings.showCrtWarp) {
            const ga = document.getElementById('game-area');
            if (ga) ga.classList.add('crt-warp');
        }

        this.skinManager.init().then(() => {
            if (this.settings.activeSkin !== 'ascii' && this.skinManager.activeSkin !== this.settings.activeSkin) {
                this.skinManager.switchSkin(this.settings.activeSkin).then(() => {
                    this.ui.forceStatusBarRefresh();
                });
            }
            this.ui.populateSkinDropdown();
        });

        this._onVisibilityChange = () => {
            if (document.hidden && this.settings.pauseOnFocusLoss && !this.paused) {
                this.togglePause();
            }
            // Phones often kill a backgrounded app, losing everything since the last autosave.
            if (document.hidden) this._saveOnBackground();
            this._syncWakeLock();
        };
        this._onPageHide = () => this._saveOnBackground();
        window.addEventListener('pagehide', this._onPageHide);
        _trapBackButton();
        this._onWindowBlur = () => {
            if (this.settings.pauseOnFocusLoss && !this.paused) {
                this.togglePause();
            }
        };
        document.addEventListener('visibilitychange', this._onVisibilityChange);
        window.addEventListener('blur', this._onWindowBlur);

        this.tutorial.update(this);
        this.ui.updateTutorialNote(this);
    }

    async switchSkin(skinName) {
        // Only persist a skin that actually became active. A failed load or a
        // switch superseded by a newer one must not overwrite the saved choice.
        const ok = await this.skinManager.switchSkin(skinName);
        if (!ok) {
            // Re-render so the skin dropdown shows the skin that is really active.
            if (this.ui?.settingsPanelVisible) this.ui.updateSettingsPanel();
            return false;
        }
        this.settings.activeSkin = skinName;
        localStorage.setItem('convocation_skin', skinName);
        this.renderer._ditherCache.clear();
        this.renderer.markTerrainDirty();
        if (this.ui) {
            this.ui._buildingSpriteCache = null;
            this.ui.forceStatusBarRefresh();
        }
        return true;
    }

    setLayoutMode(mode) {
        if (mode === 'mobile') mode = 'tabbed';
        else if (mode === 'desktop') mode = 'separate';
        this.settings.layoutMode = mode;
        const body = document.body;
        body.classList.remove('force-tabbed', 'force-separate');
        if (mode === 'tabbed') body.classList.add('force-tabbed');
        else if (mode === 'separate') body.classList.add('force-separate');
        _syncAutoTabbedClass(mode);

        const shouldTab = mode === 'tabbed' || (mode === 'auto' && _autoWantsTabbed());
        const footer = document.getElementById('game-footer');
        const isTabbed = footer && footer.classList.contains('tabbed');
        if (shouldTab && !isTabbed) setFooterMode(true);
        else if (!shouldTab && isTabbed) setFooterMode(false);

        const toolbar = document.getElementById('touch-toolbar');
        if (toolbar) {
            const tm = this.settings.toolbarMode || 'auto';
            if (tm === 'always') toolbar.style.display = 'flex';
            else if (tm === 'never') toolbar.style.display = 'none';
            else toolbar.style.display = '';
        }

        currentZoomFont = null;
        requestAnimationFrame(() => fitGameFont());
    }

    gameLoop(timestamp) {
        // Clamp dt so a backgrounded tab or a long stall can't queue hundreds of
        // catch-up ticks in one frame (the "spiral of death"). We drop simulation
        // time beyond the cap rather than trying to replay it.
        const dt = Math.min(timestamp - this.lastTime, CONFIG.MAX_FRAME_DELTA);
        this.lastTime = timestamp;

        if (!this.paused) {
            this.accumulator += dt * this.speed;
            while (this.accumulator >= CONFIG.TICK_RATE) {
                this.simulationTick();
                this.accumulator -= CONFIG.TICK_RATE;
            }

            if (this.settings.autoSaveInterval > 0) {
                const intervalTicks = Math.round(this.settings.autoSaveInterval / 24 * CONFIG.TICKS_PER_DAY);
                if (this._lastAutoSaveTick === undefined) this._lastAutoSaveTick = this.tick;
                if (this.tick - this._lastAutoSaveTick >= intervalTicks) {
                    this._lastAutoSaveTick = this.tick;
                    // Fire-and-forget: saveAutoSlot is async (compression), but the tick
                    // loop must not block on it. Notify/report stats when it resolves.
                    saveAutoSlot(this).then(ok => {
                        if (!ok) return;
                        this.notifications.push({ text: t('msg.main.auto_saved'), tick: this.tick, type: 'success' });
                        if (window.electronAPI?.steam) {
                            const steam = window.electronAPI.steam;
                            for (const [key, value] of Object.entries(this.stats)) {
                                if (typeof value === 'number') steam.setStatInt(key, value);
                            }
                            steam.storeStats();
                        }
                    }).catch(e => {
                        console.error('Auto-save failed:', e);
                        this.notifications.push({ text: t('msg.main.auto_save_failed', { error: e?.message || e }), tick: this.tick, type: 'danger' });
                    });
                }
            }
        }

        // Void Siphon passive tick runs even while paused.
        // Rate is in charge/tick; CONFIG.TICK_RATE ms per tick converts to charge/ms.
        if (this.voidSiphon) {
            const vs = this.voidSiphon;
            const chargePerMs = (_SIPHON_CONFIG.passiveBase + vs.upgrades.seepage * _SIPHON_CONFIG.seepageBonus) / CONFIG.TICK_RATE;
            vs._passiveAccum = (vs._passiveAccum || 0) + chargePerMs * dt;
            if (vs._passiveAccum >= 1) {
                const gain = Math.floor(vs._passiveAccum);
                vs._passiveAccum -= gain;
                vs.charge = Math.min(vs.maxCharge, vs.charge + gain);
            }
            vs._pulseAccum = (vs._pulseAccum || 0) + dt;
            if (!vs.voidPulseActive && vs._pulseAccum > vs._nextPulseMs) {
                vs._pulseAccum = 0;
                vs._nextPulseMs = _SIPHON_CONFIG.pulseCooldownTicks * CONFIG.TICK_RATE + Math.random() * _SIPHON_CONFIG.pulseCooldownTicks * CONFIG.TICK_RATE;
                vs.voidPulseActive = true;
                this.notifications.push({ text: `&#10022; ${t('msg.main.void_pulse')}`, tick: this.tick, type: 'event' });
            }
            // Auto-Burst: fire whenever charge is full if unlocked and toggled on
            if (vs.autoBurst && vs.charge >= vs.maxCharge) {
                this.voidSiphonBurst();
            }
        }

        // Render-rate cap. The next render is scheduled from the ideal time (not
        // the actual frame time) so a 60 cap averages 60 on 120/144Hz displays.
        // A frame up to 15% early still renders, so a display slightly faster
        // than the cap (61Hz under a 60 cap) never drops frames. The schedule is
        // clamped to [now, now + interval] so it neither builds up debt after a
        // stall nor runs ahead of real frames. _lastRenderTime = 0 forces a render.
        const capFps = this.settings.fpsCap;
        if (capFps > 0 && this._lastRenderTime) {
            const interval = 1000 / capFps;
            const slack = interval * 0.15;
            if (timestamp < (this._nextRenderTime || 0) - slack) { this._rafId = requestAnimationFrame(this.gameLoop); return; }
            this._nextRenderTime = Math.min(Math.max((this._nextRenderTime || timestamp) + interval, timestamp), timestamp + interval);
        } else {
            this._nextRenderTime = timestamp + (capFps > 0 ? 1000 / capFps : 0);
        }
        // Time since the last rendered frame. Skipped frames must not drop time,
        // or camera glide and stat bars slow down under the cap.
        const frameDt = this._lastRenderTime ? Math.min(timestamp - this._lastRenderTime, CONFIG.MAX_FRAME_DELTA) : dt;
        this._lastRenderTime = timestamp;

        this.input?.updateKeyPan?.(frameDt / 1000);

        if (this.followingColonist) {
            const fc = this.getColonist(this.followingColonist);
            if (fc && fc.hp > 0) {
                const pos = getEntityRenderPos(fc, performance.now());
                this.camera.smoothCenterOn(pos.x, pos.y);
            } else {
                this.followingColonist = null;
            }
        }

        this.camera.lerpToward(frameDt / 1000);
        _tickSmoothZoom(timestamp);

        const prof = this._profiler;
        if (prof) { prof.countFrame(); prof.begin(); }

        this.renderer.render(this);
        if (prof) prof.mark('frame:renderer');
        if (this.settings.showFps) {
            this._fpsFrames++;
            if (timestamp - this._fpsLastTime >= 1000) {
                this._fpsDisplay = this._fpsFrames;
                this._fpsFrames = 0;
                this._fpsLastTime = timestamp;
            }
            this.renderer.renderFps(this._fpsDisplay);
        }
        if (this.settings.showMinimap) this.minimap.render();
        if (prof) prof.mark('frame:minimap');
        // ui.update refreshes the arcane panel HTML too, on the same throttled
        // cadence. The expedition visualizer canvas animates per frame, so it is
        // drawn here on the frames where the panel refresh (which draws it) skipped.
        if (this._uiDirty || timestamp - (this._lastUiUpdate || 0) >= 66) {
            this._lastUiUpdate = timestamp;
            this._uiDirty = false;
            this.ui.update();
        } else if (this.ui.arcanePanelVisible && (this.ui._arcaneTab || 'expeditions') === 'expeditions') {
            this.ui._renderExpeditionVis?.();
        }
        if (prof) prof.mark('frame:ui.update');
        // Advance live stat bars every rendered frame, after all panel innerHTML
        // swaps and before paint, so the white-ghost recede keeps playing and
        // recreated bar elements are corrected from persisted state (no flash).
        this.ui.animateStatBars(frameDt);
        this._rafId = requestAnimationFrame(this.gameLoop);
    }

    // The heartbeat of the simulation, driven by gameLoop at a fixed cadence.
    // Work is spread across ticks to bound per-tick cost:
    //
    //   Every tick:  rebuild hostile + colonist spatial hashes; weather update;
    //                room/quality recompute WHEN scheduled (see markRoomsDirty);
    //                per-colonist update; summons; wildlife; combat; waves;
    //                exploration; events; social; effect/projectile expiry.
    //   Every 5:     farming. Every 8: research.
    //   Every 10:    power, tamed animals, auto-cook, auto-craft, auto-repair,
    //                pedestal auras (aura fields are cleared then reapplied here).
    //   Periodic:    music state (%30), snow (%50), food decay (FOOD_DECAY_CONFIG
    //                .decayInterval).
    //
    // Deliberately NOT optimized (see Phase 3 notes): the spatial hashes are
    // rebuilt from scratch every tick (entities move most ticks, n is small and
    // an incremental path risks desync). findBestTask stays a linear scan (a task
    // spatial index is a correctness risk that needs measurement first). Both are
    // revisited under Phase 6 only if a timing probe shows they matter.
    // Schedule the room/quality/complex-structure recompute. Rather than run the
    // heavy full-map recompute on the same tick a structure changes, we defer it
    // by ROOMS_DIRTY_DELAY ticks and push that target back on each new change, so
    // a burst of builds (e.g. a run of walls) collapses into a single recompute
    // once building settles. ROOMS_DIRTY_MAX caps the total deferral so a
    // continuous build stream cannot starve the recompute. Pathfinding reads live
    // tile.passable and is unaffected by the delay; only room-quality mood buffs
    // and complex-structure activation lag by up to the delay, which is imperceptible.
    markRoomsDirty() {
        const DELAY = 3;  // ~600ms at 1x speed (TICK_RATE = 200ms)
        const MAX = 12;
        this.roomsDirtyTick = this.tick + DELAY;
        if (this.roomsDirtyDeadline === 0) {
            this.roomsDirtyDeadline = this.tick + MAX;
        }
    }

    simulationTick() {
        this.tick++;
        this.timeOfDay = this.tick % CONFIG.TICKS_PER_DAY;

        // Phase 6 profiler hook. Zero cost unless startPerfProbe() was called.
        const prof = this._profiler;
        if (prof) { prof.countTick(); prof.begin(); }

        if (this.tick % 5 === 0 && window.soundManager) {
            if (!this._gameOver) window.soundManager.updateMusicState(this);
            window.soundManager.setMusicVolume(this.settings.musicVolume);
            window.soundManager.setSFXVolume(this.settings.sfxVolume);
        }

        const hostileEntities = [];
        for (const e of this.entities) { if (e.hostile && e.hp > 0 && !e.tamed) hostileEntities.push(e); }
        for (const r of this.raiders) { if (r.hp > 0) hostileEntities.push(r); }
        if (this.waves) { for (const e of this.waves.enemies) { if (e.hp > 0) hostileEntities.push(e); } }
        this.spatial.hostiles.rebuild(hostileEntities);
        // Off-map (expedition) and dead colonists must not be found by hostile
        // targeting queries.
        const presentColonists = this._presentColonists || (this._presentColonists = []);
        presentColonists.length = 0;
        for (const c of this.colonists) { if (c.hp > 0 && !c.onExpedition) presentColonists.push(c); }
        this.spatial.colonists.rebuild(presentColonists);
        if (prof) prof.mark('spatial.rebuild');

        this.ruins.update(this);

        const prevSeason = this.weather.season;
        const prevWeather = this.weather.currentWeather;
        this.weather.update(this.tick, this.divinationModifiers);
        if (this.weather.currentWeather !== prevWeather && window.soundManager) {
            const weatherSfx = {
                rain: 'rain_start',
                thunderstorm: 'thunder_crack',
                blizzard: 'blizzard_start',
                snow: 'snow_start',
                heatwave: 'heatwave_start',
                clear: 'weather_clear',
            };
            const sfx = weatherSfx[this.weather.currentWeather];
            if (sfx) window.soundManager.playSFX(sfx);
        }
        if (this.weather.season !== prevSeason) {
            this.eventLog.add(this, { key: 'msg.main.season_changed', params: { season: ref(`season.${this.weather.season}.name`, this.weather.season), year: this.weather.year } }, 'event', null);
            this._markTilesDirty(this.weather.applySnow(this.map));
            if (this.mapIndex.findFirst('trade_rift')) {
                this.tradeRift.regenerate(this, 'season');
                let msg = t('msg.main.trade_rift_seasonal');
                if (this.weather.seasonIndex === 0) {   // wrapped to spring = new year
                    this.tradeRift.regenerate(this, 'year');
                    msg = t('msg.main.trade_rift_yearly');
                }
                this.notifications.push({ text: msg, tick: this.tick, type: 'success' });
            }
            if (this.weather.season === 'winter') this.tryWinterFeast();
        } else if (this.tick % 50 === 0) {
            this._markTilesDirty(this.weather.applySnow(this.map));
        }

        const ticksRemaining = CONFIG.TICKS_PER_SEASON - this.weather.seasonTick;
        if (ticksRemaining === CONFIG.TICKS_PER_DAY) {
            const nextSeasonIndex = (this.weather.seasonIndex + 1) % 4;
            const nextSeason = SEASONS[nextSeasonIndex];
            const notice = SEASON_ADVANCE_NOTICE[nextSeason];
            if (notice) {
                this.notifications.push({ text: notice, tick: this.tick, type: 'event' });
            }
        }

        // Spoilage is summed and logged once a day, so it doesn't crowd the event log.
        if (this.tick % FOOD_DECAY_CONFIG.decayInterval === 0) {
            this._spoiledToday = (this._spoiledToday || 0) + this.resources.decayFood(this);
        }
        if (this.tick % CONFIG.TICKS_PER_DAY === 0 && this._spoiledToday) {
            const lost = this._spoiledToday;
            this._spoiledToday = 0;
            if (lost >= 5) {
                const chests = this.mapIndex.getStructurePositions('food_chest').size;
                const key = chests < 2 ? 'msg.main.food_spoiled_hint' : 'msg.main.food_spoiled';
                this.eventLog.add(this, { key, params: { n: lost } }, 'warning', null);
            }
        }

        if (this.roomsDirtyTick !== null &&
            (this.tick >= this.roomsDirtyTick || this.tick >= this.roomsDirtyDeadline)) {
            // Note: no mapIndex.rebuild here. The index is maintained incrementally
            // at every structure add/remove site and rebuilt explicitly on load,
            // so the periodic full rescan was redundant work in the hot path.
            const roomCount = detectRooms(this.map);
            const prevComplex = this.activeComplexStructures.slice();
            checkComplexStructures(this);
            if (this._complexStructuresInitialized) {
                const makeId = s => `${s.key}@${s.x},${s.y}`;
                const prevIds = new Set(prevComplex.map(makeId));
                const newIds = new Set(this.activeComplexStructures.map(makeId));
                for (const s of this.activeComplexStructures) {
                    if (!prevIds.has(makeId(s))) {
                        const def = COMPLEX_STRUCTURES[s.key];
                        this.notifications.push({ text: t('msg.main.structure_activated', { name: def.name }), tick: this.tick, type: 'success' });
                        this.overlays.push({ type: 'floating_text', x: s.x, y: s.y, text: t('msg.main.structure_active_float', { name: def.name }), color: '#44ffaa', fontSize: 12, ttl: 40, maxTtl: 40 });
                        window.soundManager?.playSFXAt('spell_cast', s.x, s.y);
                    }
                }
                for (const s of prevComplex) {
                    if (!newIds.has(makeId(s))) {
                        const def = COMPLEX_STRUCTURES[s.key];
                        this.notifications.push({ text: t('msg.main.structure_deactivated', { name: def.name }), tick: this.tick, type: 'danger' });
                        this.overlays.push({ type: 'floating_text', x: s.x, y: s.y, text: t('msg.main.structure_lost_float', { name: def.name }), color: '#ff6644', fontSize: 12, ttl: 40, maxTtl: 40 });
                    }
                }
            }
            this._complexStructuresInitialized = true;
            const qualities = calculateRoomQualities(this.map, roomCount);

            // Build room center index in a single pass over the map.
            // We only need the center point per room, so accumulate sums + count.
            // Room ids are renumbered on every scan, so each room is matched to the
            // previous scan's bedroom it shares the most tiles with. _prevRoomGrid
            // holds the previous scan's room id per tile, so a room that grows,
            // shrinks or merges still counts as the same room.
            const mapH = this.map.length;
            const mapW = mapH > 0 ? this.map[0].length : 0;
            const prevGrid = this._prevRoomGrid && this._prevRoomGrid.length === mapW * mapH ? this._prevRoomGrid : null;
            const prevQualities = this._prevRoomQualities || {};
            const grid = new Int32Array(mapW * mapH).fill(-1);
            const roomSumX = new Float64Array(roomCount);
            const roomSumY = new Float64Array(roomCount);
            const roomTileCount = new Uint32Array(roomCount);
            const overlap = new Array(roomCount);
            for (let y = 0; y < mapH; y++) {
                const row = this.map[y];
                for (let x = 0; x < row.length; x++) {
                    const rid = row[x].roomId;
                    if (rid !== null && rid >= 0 && rid < roomCount) {
                        const i = y * mapW + x;
                        grid[i] = rid;
                        roomSumX[rid] += x;
                        roomSumY[rid] += y;
                        roomTileCount[rid]++;
                        const pid = prevGrid ? prevGrid[i] : -1;
                        if (pid >= 0 && prevQualities[pid]) {
                            const m = overlap[rid] || (overlap[rid] = new Map());
                            m.set(pid, (m.get(pid) || 0) + 1);
                        }
                    }
                }
            }

            for (let roomId = 0; roomId < roomCount; roomId++) {
                const newQuality = qualities.roomQualities[roomId];
                // First scan after start or load: nothing to compare against.
                if (!prevGrid || !newQuality || roomTileCount[roomId] === 0) continue;
                const centerX = Math.floor(roomSumX[roomId] / roomTileCount[roomId]);
                const centerY = Math.floor(roomSumY[roomId] / roomTileCount[roomId]);
                const m = overlap[roomId];
                if (!m) {
                    this.overlays.push({ type: 'floating_text', x: centerX, y: centerY, text: t('msg.main.room_complete'), color: '#ffcc00', fontSize: 11, ttl: 25, maxTtl: 25 });
                    continue;
                }
                let bestPid = -1, bestCount = 0;
                for (const [pid, n] of m) { if (n > bestCount) { bestCount = n; bestPid = pid; } }
                const prevQuality = prevQualities[bestPid];
                if (_roomTierRank(newQuality.tier) > _roomTierRank(prevQuality.tier)) {
                    this.overlays.push({ type: 'floating_text', x: centerX, y: centerY, text: t('msg.main.room_tier', { tier: newQuality.tierName || newQuality.tier }), color: '#44ff44', fontSize: 11, ttl: 25, maxTtl: 25 });
                }
            }
            this._prevRoomGrid = grid;
            this._prevRoomQualities = qualities.roomQualities;

            this.roomQualities = qualities.roomQualities;
            this.workshopQualities = qualities.workshopQualities;
            this.townHallQualities = qualities.townHallQualities;
            this.roomsDirtyTick = null;
            this.roomsDirtyDeadline = 0;
            // Rooms run after build/deconstruct, so refresh the minimap. The ground
            // bake does not depend on rooms, and build sites patch their own tiles
            // (the bake also self-heals), so no full re-bake here.
            if (this.minimap) this.minimap.markTerrainDirty();
        }

        if (prof) prof.mark('weather+decay+rooms');

        if (this.tick % 5 === 0) {
            updateFarming(this);
        }
        if (this.tick % 8 === 0) {
            updateResearch(this);
        }
        if (prof) prof.mark('farming+research');

        if (this.tick % 10 === 0) {
            this.power.update(this);
            updateTamedAnimals(this);
            updateAutoCook(this);
            updateAutoCraft(this);
            // Structure positions are stable within a tick. Compute once and
            // share between auto-repair and pedestal scanning.
            const structurePositions = this.mapIndex.getAllStructurePositions();
            updateAutoRepair(this, structurePositions);
            for (const c of this.colonists) {
                c.pedestalWorkBonus = 0;
                c.pedestalDamageBonus = 1;
                c.pedestalSkillBonus = 0;
                c.pedestalHealthRegen = 0;
                c.pedestalHarvestBonus = 0;
                c.pedestalCraftOutputBonus = 0;
                c.pedestalArmoredDamageBonus = 0;
                c.activeAuras = [];
            }
            for (const e of this.entities) {
                if (e.category === 'blight_bloom') e._pedestalDmg = 0;
            }
            const zonePos = this.mapIndex ? this.mapIndex.getZonePositions() : null;
            if (zonePos) {
                for (const { x, y } of zonePos) {
                    const zt = this.map[y][x];
                    zt._blightDmgReduction = 0;
                    zt.blightImmune = false;
                }
            }
            updatePedestals(this, structurePositions);
        }
        if (prof) prof.mark('power+tamed+auto+pedestals(%10)');

        this.power.updateTurrets(this);

        this._buildOccupancySet();
        if (prof) prof.mark('turrets+occupancy');

        for (const colonist of this.colonists) {
            if (colonist.hp > 0) {
                updateColonist(colonist, this);
            }
        }
        if (prof) prof.mark('colonists');

        updateSummons(this);
        if (prof) prof.mark('summons');

        { let w = 0; for (let r = 0; r < this.combatEffects.length; r++) { if (this.combatEffects[r].ttl-- > 0) this.combatEffects[w++] = this.combatEffects[r]; } this.combatEffects.length = w; }
        const now = performance.now();
        {
            const impactFx = this.settings.showCombatParticles && !this.settings.reduceMotion;
            let w = 0;
            for (let r = 0; r < this.projectiles.length; r++) {
                const p = this.projectiles[r];
                if (now < p._startTime + p._duration) {
                    this.projectiles[w++] = p;
                } else if (impactFx) {
                    // Projectile reached its target this tick: spark burst at the landing tile.
                    spawnProjectileImpact(this, p.toX, p.toY, p.color);
                }
            }
            this.projectiles.length = w;
        }
        if (this.divinationModifiers) {
            let w = 0; for (let r = 0; r < this.divinationModifiers.length; r++) { if (this.divinationModifiers[r].expiresAt > this.tick) this.divinationModifiers[w++] = this.divinationModifiers[r]; } this.divinationModifiers.length = w;
        }
        { let w = 0; for (let r = 0; r < this.overlays.length; r++) { const o = this.overlays[r]; if (o.ttl !== undefined && o.ttl-- > 0) this.overlays[w++] = o; } this.overlays.length = w; }

        for (const c of this.colonists) {
            if (c.hp > 0 && c.state === 'working' && c.workProgress > 0) {
                this.overlays.push({
                    type: 'progress_bar', x: c.x, y: c.y,
                    progress: c.workProgress, color: '#44cc44', bgColor: '#222222',
                });
            }
            // Sleeping zzz overlay: staggered per colonist so they don't all show at once
            if (c.hp > 0 && c.state === 'sleeping' && !c.onExpedition) {
                const seed = c.id % 240;
                if (this.tick % 240 === seed) {
                    this.overlays.push({
                        type: 'floating_text', x: c.x, y: c.y,
                        text: 'z', color: '#8899cc', fontSize: 10, ttl: 30, maxTtl: 30,
                    });
                }
            }
        }
        if (prof) prof.mark('effect-expiry+progressbars');

        updateWildlife(this);
        updateFollowingAnimalRoles(this);
        updateBlightBlooms(this);
        if (prof) prof.mark('wildlife');
        this.combat.update(this);
        if (prof) prof.mark('combat');
        this.waves.update(this);
        if (prof) prof.mark('waves');
        this.exploration.update(this);
        if (prof) prof.mark('exploration');
        this.events.update(this);
        if (prof) prof.mark('events');
        this.social.update(this);
        if (prof) prof.mark('social');

        if (this.tick % 20 === 0) {
            this.tutorial.update(this);
        }

        if (!this._gameOver && this.colonists.length > 0 && this.colonists.every(c => c.hp <= 0)) {
            this._gameOver = true;
            this.paused = true;
            this.notifications.push({ text: t('msg.main.all_died'), tick: this.tick, type: 'danger' });
            this.eventLog.add(this, { key: 'msg.main.all_died_log' }, 'danger', null);
        }

        if (prof && this.tick % this._profilerReportEvery === 0) prof.report();
    }

    _buildOccupancySet() {
        const occ = this._occupiedTiles || (this._occupiedTiles = new Set());
        occ.clear();
        for (const c of this.colonists) {
            if (c.hp > 0) occ.add((c.y << 16) | c.x);
        }
        for (const e of this.entities) {
            if (e.hp > 0) occ.add((e.y << 16) | e.x);
        }
        if (this.waves) {
            for (const e of this.waves.enemies) {
                if (e.hp > 0) occ.add((e.y << 16) | e.x);
            }
        }
    }

    isTileOccupied(x, y) {
        return this._occupiedTiles ? this._occupiedTiles.has((y << 16) | x) : false;
    }

    // Autosaves when a phone app goes to the background. Skipped when autosave is off.
    _saveOnBackground() {
        if (!(_isMobileApp || isTouchUI()) || this._gameOver || !this.settings.autoSaveInterval) return;
        const now = Date.now();
        if (now - (this._lastBackgroundSave || 0) < BACKGROUND_SAVE_MIN_MS) return;
        this._lastBackgroundSave = now;
        this._lastAutoSaveTick = this.tick;
        saveAutoSlot(this).catch(e => console.error('Background save failed:', e));
    }

    // "Keep screen awake" holds a screen wake lock while the game runs unpaused and visible.
    // The browser drops the lock when the page is hidden, so this re-requests it on return.
    _syncWakeLock() {
        const want = !!this.settings.keepScreenAwake && !this.paused && !document.hidden && !this._gameOver
            && window.game === this && !!navigator.wakeLock;
        if (want && !this._wakeLock && !this._wakeLockPending) {
            this._wakeLockPending = true;
            navigator.wakeLock.request('screen').then(lock => {
                this._wakeLockPending = false;
                this._wakeLock = lock;
                lock.addEventListener('release', () => { if (this._wakeLock === lock) this._wakeLock = null; });
                if (!this.settings.keepScreenAwake || this.paused) this._syncWakeLock();
            }).catch(() => { this._wakeLockPending = false; });
        } else if (!want && this._wakeLock) {
            const lock = this._wakeLock;
            this._wakeLock = null;
            lock.release().catch(() => {});
        }
    }

    togglePause(silent = false) {
        this.paused = !this.paused;
        this._syncWakeLock();
        const recording = this.input?._recordingMode;
        document.getElementById('game').classList.toggle('paused', this.paused && this.settings.darkenOnPause && !recording);
        document.getElementById('pause-overlay').style.display = (this.paused && !recording) ? 'block' : 'none';
        if (!silent) window.soundManager?.playSFXPitched('open_close_click', this.paused ? 3 : -3);
    }

    startOutro() {
        if (!confirm(t('ui.dialog.end_game_confirm'))) return;
        this.paused = true;
        this._gameOver = true;
        const overlay = document.getElementById('outro-overlay');
        if (overlay) {
            overlay.style.display = 'flex';
            window.soundManager?.playMusic('credits');
        }
    }

    speedUp() {
        this.speed = Math.min(this.debugMaxSpeed || 3, this.speed + 1);
    }

    speedDown() {
        this.speed = Math.max(1, this.speed - 1);
    }

    setSpeed(val) {
        const max = this.debugMaxSpeed || 3;
        this.speed = Math.max(1, Math.min(max, val));
        if (this.paused) this.togglePause();
    }

    setDebugMaxSpeed(n) {
        n = Math.max(1, Math.min(10, Math.round(n)));
        this.debugMaxSpeed = n;
        // Clamp current speed to new max
        if (this.speed > n) this.speed = n;
        // Sync speed buttons in the DOM
        if (!document.getElementById('btn-speed-3')) return;
        // Remove any existing extra speed buttons
        for (let i = 4; i <= 10; i++) {
            document.getElementById(`btn-speed-${i}`)?.remove();
        }
        // Add buttons for speeds 4..n in order
        let insertAfter = document.getElementById('btn-speed-3');
        for (let i = 4; i <= n; i++) {
            const btn = document.createElement('button');
            btn.id = `btn-speed-${i}`;
            btn.title = t('msg.main.speed_title', { n: i });
            btn.textContent = `${i}x`;
            btn.addEventListener('click', () => this.setSpeed(i));
            insertAfter.after(btn);
            insertAfter = btn;
        }
        this.ui?._updateSpeedButtons();
    }

    setMobileMode(mode) {
        this.input.setMode(mode);
    }

    applyPriorityProfile(colonistId, profileName) {
        const c = this.getColonist(colonistId);
        if (!c || c.golem) return;
        const profile = this.settings?.priorityProfiles?.[profileName] || PRIORITY_PROFILES[profileName];
        if (!profile) return;
        for (const skill of Object.keys(SKILLS)) {
            if (profile[skill] !== undefined) c.priorities[skill] = profile[skill];
        }
    }

    savePriorityProfile(slotIndex, colonistId) {
        const c = this.getColonist(colonistId);
        if (!c) return;
        if (!this.settings.priorityProfiles) this.settings.priorityProfiles = {};
        const name = `Custom ${slotIndex + 1}`;
        this.settings.priorityProfiles[name] = { ...c.priorities };
        this.saveSettingsToStorage();
    }

    get priorityProfiles() { return this.settings?.priorityProfiles || {}; }

    cyclePriority(colonistId, skill) {
        const c = this.getColonist(colonistId);
        if (!c || c.golem) return;
        c.priorities[skill] = (c.priorities[skill] + 1) % 6;
        // Low flat tone when cycling to disabled (0), higher pitch for increased priority
        const semitones = c.priorities[skill] === 0 ? -5 : 3;
        window.soundManager?.playSFXPitched('button_click', semitones);
    }

    cycleBackPriority(colonistId, skill) {
        const c = this.getColonist(colonistId);
        if (!c || c.golem) return;
        c.priorities[skill] = (c.priorities[skill] - 1 + 6) % 6;
        // Low flat tone when landing on disabled (0), lower pitch for decreased priority
        const semitones = c.priorities[skill] === 0 ? -5 : -3;
        window.soundManager?.playSFXPitched('button_click', semitones);
    }

    // Toggle a school in/out of a colonist's attuned set. Attunement is a free
    // choice: only spells from attuned schools autocast (in-world and on
    // expeditions). Enforces the slot cap by evicting the oldest school when a
    // new one is added beyond the limit.
    toggleAttunement(colonistId, school) {
        const c = this.getColonist(colonistId);
        if (!c || !MAGIC_SKILLS[school]) return;
        if (!Array.isArray(c.attunedSchools)) c.attunedSchools = [];
        const idx = c.attunedSchools.indexOf(school);
        if (idx >= 0) {
            c.attunedSchools.splice(idx, 1);
            window.soundManager?.playSFXPitched('button_click', -3);
        } else {
            c.attunedSchools.push(school);
            const cap = MAGIC_STUDY_CONFIG.attunementSlots;
            while (c.attunedSchools.length > cap) c.attunedSchools.shift();
            window.soundManager?.playSFXPitched('button_click', 3);
        }
    }

    toggleDraft(colonistId) {
        const c = this.getColonist(colonistId);
        if (!c || c.hp <= 0 || c.golem) return;
        c.drafted = !c.drafted;
        if (c.drafted) {
            c.state = 'drafted';
            if (c.currentTaskId) {
                this.taskQueue.release(c.currentTaskId);
                c.currentTaskId = null;
            }
        } else {
            c.state = 'idle';
            c.draftTarget = null;
            c.draftBreakTarget = null;
            c.draftInteractTarget = null;
        }
        if (this.selectedColonists.length > 1) {
            this.ui.showMultiColonistInfo(this.selectedColonists);
        } else {
            this.ui.showColonistInfo(c);
        }
    }

    toggleGuard(colonistId) {
        const c = this.getColonist(colonistId);
        if (!c || c.hp <= 0) return;
        c.guardMode = !c.guardMode;
        if (c.guardMode) {
            c.guardPost = { x: c.x, y: c.y };
            c.drafted = false;
            c.draftTarget = null;
            c.draftBreakTarget = null;
            c.draftInteractTarget = null;
            if (c.currentTaskId) {
                this.taskQueue.release(c.currentTaskId);
                c.currentTaskId = null;
            }
            c.state = 'idle';
        } else {
            c.guardPost = null;
            c.state = 'idle';
        }
        if (this.selectedColonists.length > 1) {
            this.ui.showMultiColonistInfo(this.selectedColonists);
        } else {
            this.ui.showColonistInfo(c);
        }
    }

    setGuardPost(colonistId, pos) {
        const c = this.getColonist(colonistId);
        if (!c || c.hp <= 0) return;
        if (c.guardMode) {
            c.guardPost = { x: pos.x, y: pos.y };
            this.notifications.push({ text: t('msg.main.guard_point_set', { name: c.name, x: pos.x, y: pos.y }), tick: this.tick, type: 'event' });
            if (this.selectedColonists.length > 1) {
                this.ui.showMultiColonistInfo(this.selectedColonists);
            } else {
                this.ui.showColonistInfo(c);
            }
        } else {
            this.notifications.push({ text: t('msg.main.guard_mode_required', { name: c.name }), tick: this.tick, type: 'danger' });
        }
    }

    draftAllSelected() {
        for (const c of this.selectedColonists) {
            if (c.hp > 0 && !c.drafted) {
                this.toggleDraft(c.id);
            }
        }
    }

    undraftAllSelected() {
        for (const c of this.selectedColonists) {
            if (c.hp > 0 && c.drafted) {
                this.toggleDraft(c.id);
            }
        }
    }

    assignBedFromSelect(x, y, colonistIdStr) {
        const colonistId = parseInt(colonistIdStr);
        if (!colonistId) return;
        const c = this.getColonist(colonistId);
        if (!c) return;
        c.assignedBed = { x, y };
        this.notifications.push({ text: t('msg.main.bed_assigned', { name: c.name, x, y }), tick: this.tick, type: 'success' });
        const tile = this.map[y][x];
        this.ui.showTileInfo(tile, x, y);
    }

    unassignBed(x, y) {
        const c = this.colonists.find(col =>
            col.assignedBed && col.assignedBed.x === x && col.assignedBed.y === y
        );
        if (c) {
            c.assignedBed = null;
            this.notifications.push({ text: t('msg.main.bed_unassigned', { name: c.name }), tick: this.tick, type: 'success' });
            const tile = this.map[y][x];
            this.ui.showTileInfo(tile, x, y);
        }
    }

    placePedestalItem(x, y, itemKey) {
        const tile = this.map[y][x];
        if (tile.structure !== 'artifact_pedestal' || tile.pedestalArtifact) return;
        if (!ALL_ITEMS[itemKey]?.pedestal) return;
        this.resources.removeItem(itemKey);
        tile.pedestalArtifact = itemKey;
        tile.pedestalCharge = 0;
        this.power.update(this);
        this.notifications.push({ text: t('msg.main.pedestal_placed', { item: ALL_ITEMS[itemKey].name }), tick: this.tick, type: 'success' });
        this.ui.showTileInfo(tile, x, y);
    }

    // Sets a pedestal's overcharge level (index into PEDESTAL_CHARGE.levels),
    // clamped to what the placed trinket allows.
    setPedestalCharge(x, y, level) {
        const tile = this.map[y][x];
        if (tile.structure !== 'artifact_pedestal' || !tile.pedestalArtifact) return;
        const pedestal = ALL_ITEMS[tile.pedestalArtifact]?.pedestal;
        if (!pedestal) return;
        tile.pedestalCharge = Math.max(0, Math.min(level | 0, getMaxPedestalCharge(pedestal)));
        this.power.update(this);
        this.ui.showTileInfo(tile, x, y);
    }

    // Overrides the power priority tier for the consumer at (x, y); null restores its default.
    setPowerPriority(x, y, tier) {
        const tile = this.map[y][x];
        if (!tile.structure) return;
        tile.powerPriority = POWER_PRIORITY.tiers.includes(tier) ? tier : undefined;
        this.power.update(this);
        this.ui.showTileInfo(tile, x, y);
    }

    retrievePedestalItem(x, y) {
        const tile = this.map[y][x];
        if (tile.structure !== 'artifact_pedestal' || !tile.pedestalArtifact) return;
        const key = tile.pedestalArtifact;
        tile.pedestalArtifact = null;
        tile.pedestalInactive = false;
        tile.pedestalCharge = 0;
        this.resources.addItem({ ...ALL_ITEMS[key], key });
        this.notifications.push({ text: t('msg.main.pedestal_retrieved', { item: ALL_ITEMS[key]?.name || key }), tick: this.tick, type: 'success' });
        this.ui.showTileInfo(tile, x, y);
    }

    // Info-panel Rotate button: turns the furniture at (x, y) a quarter turn
    // (dir 1 clockwise, -1 counterclockwise), instantly and for free.
    rotateStructureAt(x, y, dir = 1) {
        const error = rotateStructure(this, x, y, dir);
        if (error) {
            this.notifications.push({ text: t(error), tick: this.tick, type: 'warning' });
            return false;
        }
        // The info panel's own click handler plays the button sound.
        this.renderer?.markTileDirty?.(x, y);
        this.renderer?.invalidateTickCaches?.();
        this.ui.showTileInfo(this.map[y][x], x, y);
        return true;
    }

    // Info-panel Move button: pick a new tile for the furniture at (x, y).
    startMoveStructure(x, y) {
        const error = getMoveSourceError(this, x, y);
        if (error) {
            this.notifications.push({ text: t(error), tick: this.tick, type: 'warning' });
            return;
        }
        this.input.startMoveTargeting(x, y);
    }

    // Instantly moves the furniture at (fromX, fromY) to (toX, toY) for free, with
    // a poof at both ends. Returns true on success; on failure it posts the reason.
    moveStructureTo(fromX, fromY, toX, toY) {
        const type = this.map[fromY]?.[fromX]?.structure;
        const error = moveStructure(this, fromX, fromY, toX, toY);
        if (error) {
            this.notifications.push({ text: t(error), tick: this.tick, type: 'warning' });
            return false;
        }
        const color = BUILDINGS[type]?.color;
        this._spawnMovePoof(fromX, fromY, color);
        this._spawnMovePoof(toX, toY, color);
        window.soundManager?.playSFXAt('spell_teleport', toX, toY);
        this.renderer?.markTileDirty?.(fromX, fromY);
        this.renderer?.markTileDirty?.(toX, toY);
        this.renderer?.invalidateTickCaches?.();
        if (this.minimap) this.minimap.markTerrainDirty();
        this.notifications.push({ text: t('msg.move.moved', { name: buildingName(type) }), tick: this.tick, type: 'success' });
        // Same panel a click on the new tile shows.
        this.input.selectAt({ x: toX, y: toY });
        return true;
    }

    // A puff of square smoke with a few sparks in the furniture's own colour.
    _spawnMovePoof(x, y, color) {
        for (let i = 0; i < 14; i++) {
            const angle = Math.random() * Math.PI * 2;
            const speed = 0.4 + Math.random() * 0.8;
            spawnParticle(this, {
                x: x + 0.5 + (Math.random() - 0.5) * 0.4, y: y + 0.5 + (Math.random() - 0.5) * 0.4,
                vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 0.3,
                decay: 0.9 + Math.random() * 0.6,
                color: Math.random() < 0.5 ? '#e8e8f0' : '#b8b8c8',
                size: 4 + Math.random() * 3,
                alpha: 0.75,
                shape: 'square',
            });
        }
        for (let i = 0; i < 6; i++) {
            const angle = Math.random() * Math.PI * 2;
            const speed = 0.8 + Math.random() * 0.8;
            spawnParticle(this, {
                x: x + 0.5, y: y + 0.5,
                vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
                decay: 1.4,
                color: color || '#ffee88',
                size: 2,
                alpha: 1,
                shape: 'square',
            });
        }
    }

    fulfillTradeRiftRequest(x, y, requestId) {
        const tile = this.map[y][x];
        if (tile.structure !== 'trade_rift') return;
        if (!this.power.isPowered(x, y)) {
            this.notifications.push({ text: t('msg.main.trade_rift_unpowered'), tick: this.tick, type: 'warning' });
            this.ui.updateArcanePanel();
            return;
        }
        const req = this.tradeRift.requests.find(r => r.id === requestId);
        if (!req || req.fulfilled) return;
        if (!this.resources.has(req.cost)) {
            this.notifications.push({ text: t('msg.main.trade_not_enough'), tick: this.tick, type: 'warning' });
            return;
        }
        // Roll the concrete reward only now, so the exact item stays hidden until fulfilled.
        const jackpot = Math.random() < TRADE_RIFT_CONFIG.jackpotChance;
        const item = this._rollTradeRiftReward(req.reward, jackpot);
        if (!item) {
            this.notifications.push({ text: t('msg.main.trade_failed'), tick: this.tick, type: 'warning' });
            return;
        }
        this.resources.deduct(req.cost);
        this.resources.addItem(item);
        req.fulfilled = true;
        if (jackpot) {
            this.notifications.push({ text: t('msg.main.trade_jackpot', { item: itemName(item) }), tick: this.tick, type: 'success' });
            window.soundManager?.playSFX('magic_levelup');
        } else {
            this.notifications.push({ text: t('msg.main.trade_complete', { item: itemName(item) }), tick: this.tick, type: 'success' });
            window.soundManager?.playSFX('craft_complete');
        }
        this.ui.updateArcanePanel();
    }

    // Roll the concrete reward item for a fulfilled request. Branches on reward
    // kind. Applies the quality floor, any promised pre-enchant, and (if jackpot)
    // an over-delivery bonus. Returns null if no candidate item exists.
    _rollTradeRiftReward(reward, jackpot) {
        if (reward.kind === 'tome') {
            const key = pickTomeKey(this);
            return key ? rollItem(key, 'normal') : null;
        }
        if (reward.kind === 'artifact') {
            const key = pickArtifactKey(this);
            return key ? rollItem(key, 'normal') : null;
        }

        // Resolve tier/quality/enchant, applying jackpot bumps first so the
        // promised values act as a floor the jackpot can raise.
        let tier = reward.tier;
        let quality = reward.quality;
        let enchant = reward.enchant;   // null | { tier }
        // Trinkets gain nothing from quality or enchantment (name-only mods), so a
        // jackpot only bumps their tier and the quality floor is skipped. Keeps the
        // delivered item consistent with the honest {normal, no-enchant} promise.
        const isTrinket = reward.type === 'trinket';
        if (jackpot) {
            const bump = isTrinket ? 'tier' : this._pickJackpotBump(enchant);
            if (bump === 'tier') tier = Math.min(4, tier + 1);
            else if (bump === 'quality') quality = 'superior';
            else if (bump === 'enchant') enchant = { tier: (enchant ? enchant.tier : 0) + 1 };
        }
        // Merchant's Eye: a living colonist with the trait raises the quality
        // floor one band before the upward roll, so rewards arrive better.
        if (!isTrinket && this.colonists.some(c => c.hp > 0 && !c.onExpedition && c.traits?.includes('merchants_eye'))) {
            const order = TRADE_RIFT_CONFIG.qualityOrder;
            const idx = order.indexOf(quality);
            if (idx >= 0) quality = order[Math.min(order.length - 1, idx + 1)];
        }
        // Quality floor: the fulfill roll may only surprise UPWARD from the promise.
        if (!isTrinket) quality = this._rollQualityAtOrAbove(quality);

        // Candidates include non-craftable items (must match traderift.js _candidates).
        const candidates = Object.entries(ALL_ITEMS)
            .filter(([, d]) => d.type === reward.type && d.tier === tier);
        // Fall back to the promised tier if a jackpot +1 tier has no candidate items.
        const pool = candidates.length ? candidates
            : Object.entries(ALL_ITEMS).filter(([, d]) => d.type === reward.type && d.tier === reward.tier);
        if (!pool.length) return null;

        const [key] = pool[Math.floor(Math.random() * pool.length)];
        const item = rollItem(key, quality);
        if (enchant) {
            const eTier = ENCHANTMENT_TIERS.find(t => t.multiplier === enchant.tier)
                || ENCHANTMENT_TIERS[Math.min(ENCHANTMENT_TIERS.length - 1, Math.max(0, enchant.tier - 1))];
            applyEnchantmentEffect(item, reward.type, eTier);
        }
        return item;
    }

    // Choose a quality at or above the promised floor, with a small upward chance.
    _rollQualityAtOrAbove(floorKey) {
        const order = TRADE_RIFT_CONFIG.qualityOrder;
        const floorIdx = order.indexOf(floorKey);
        if (floorIdx < 0) return floorKey;
        let idx = floorIdx;
        // ~30% to step up one band, and a smaller chance to step again.
        while (idx < order.length - 1 && Math.random() < 0.30) idx++;
        return order[idx];
    }

    // Pick which jackpot bonus to apply. If the reward already has a max enchant,
    // the enchant option is dropped so the jackpot is never wasted.
    _pickJackpotBump(enchant) {
        const weights = { ...TRADE_RIFT_CONFIG.jackpotWeights };
        const maxEnchantMult = ENCHANTMENT_TIERS[ENCHANTMENT_TIERS.length - 1].multiplier;
        if (enchant && enchant.tier >= maxEnchantMult) delete weights.enchant;
        const entries = Object.entries(weights);
        let total = 0;
        for (const [, w] of entries) total += w;
        let roll = Math.random() * total;
        for (const [key, w] of entries) {
            roll -= w;
            if (roll <= 0) return key;
        }
        return entries[0]?.[0];
    }

    selectColonistById(colonistId) {
        const c = this.getColonist(colonistId);
        if (!c || c.hp <= 0) return;
        this.selectedColonist = c;
        this.selectedColonists = [c];
        this.camera.centerOn(c.x, c.y);
        this.ui.showColonistInfo(c);
    }

    centerOnColonist(colonistId) {
        const c = this.getColonist(colonistId);
        if (!c || c.hp <= 0) return;
        this.camera.centerOn(c.x, c.y);
    }

    setColonistColor(colonistId, color) {
        const c = this.getColonist(colonistId);
        if (!c) return;
        c.nameColor = color;
        this.ui.showColonistInfo(c);
    }

    setColonistGroup(colonistId, groupName) {
        const c = this.getColonist(colonistId);
        if (!c) return;
        const name = groupName && groupName.trim() ? groupName.trim() : null;
        c.group = name;
        if (name && !this.colonistGroups.includes(name)) {
            this.colonistGroups.push(name);
        }
        if (this.selectedColonist) this.ui.showColonistInfo(this.selectedColonist);
        this.ui.updateColonistHud();
    }

    createColonistGroup(colonistId, groupName) {
        const name = groupName && groupName.trim() ? groupName.trim() : null;
        if (!name) return;
        if (!this.colonistGroups.includes(name)) this.colonistGroups.push(name);
        if (colonistId != null) {
            const c = this.getColonist(colonistId);
            if (c) c.group = name;
        }
        if (this.selectedColonist) this.ui.showColonistInfo(this.selectedColonist);
        this.ui.updateColonistHud();
    }

    deleteColonistGroup(groupName) {
        this.colonistGroups = this.colonistGroups.filter(g => g !== groupName);
        for (const c of this.colonists) {
            if (c.group === groupName) c.group = null;
        }
        this.ui.updateColonistHud();
        if (this.selectedColonist) this.ui.showColonistInfo(this.selectedColonist);
    }

    moveColonistGroupUp(groupName) {
        const idx = this.colonistGroups.indexOf(groupName);
        if (idx <= 0) return;
        [this.colonistGroups[idx - 1], this.colonistGroups[idx]] = [this.colonistGroups[idx], this.colonistGroups[idx - 1]];
        this.ui.forceUpdateColonistHud();
    }

    moveColonistGroupDown(groupName) {
        const idx = this.colonistGroups.indexOf(groupName);
        if (idx < 0 || idx >= this.colonistGroups.length - 1) return;
        [this.colonistGroups[idx], this.colonistGroups[idx + 1]] = [this.colonistGroups[idx + 1], this.colonistGroups[idx]];
        this.ui.forceUpdateColonistHud();
    }

    toggleFollow(colonistId) {
        if (this.followingColonist === colonistId) {
            this.followingColonist = null;
            this.notifications.push({ text: t('msg.main.camera_unfollowed'), tick: this.tick, type: 'success' });
        } else {
            this.followingColonist = colonistId;
            const c = this.getColonist(colonistId);
            if (c) {
                this.notifications.push({ text: t('msg.main.following', { name: c.name }), tick: this.tick, type: 'success' });
            }
        }
        if (this.selectedColonist) this.ui.showColonistInfo(this.selectedColonist);
    }

    // Generic equip: takes item from inventory, swaps with colonist's slot
    _equipItem(colonistId, index, slot, listName, addMethod) {
        const c = this.getColonist(colonistId);
        if (!c || c.golem) return;
        const list = this.resources[listName];
        if (index === undefined || index < 0 || index >= list.length) return;
        const item = list.splice(index, 1)[0];
        if (c[slot]) this.resources[addMethod](c[slot]);
        c[slot] = item;
        this._recalcEquipmentStats(c);
        if (slot === 'armor' || slot === 'helmet' || slot === 'clothes' || slot === 'weapon' || slot === 'tool' || slot === 'boots') this.renderer?.skinManager?.invalidateComposite(colonistId);
        this.notifications.push({ text: t('msg.main.equipped', { name: c.name, item: itemName(item) }), tick: this.tick, type: 'success' });
        if (slot === 'trinket') this._updateColonistRadiusHighlight(c);
        this.ui.showColonistInfo(c);
    }

    // Generic unequip: returns item to inventory, clears colonist slot
    _unequipItem(colonistId, slot, addMethod, label) {
        const c = this.getColonist(colonistId);
        if (!c || !c[slot] || c.golem) return;
        this.resources[addMethod](c[slot]);
        c[slot] = null;
        this._recalcEquipmentStats(c);
        if (slot === 'armor' || slot === 'helmet' || slot === 'clothes' || slot === 'weapon' || slot === 'tool' || slot === 'boots') this.renderer?.skinManager?.invalidateComposite(colonistId);
        this.notifications.push({ text: t('msg.main.unequipped', { name: c.name, slot: idLabel('msg.main.slot', label) }), tick: this.tick, type: 'success' });
        if (slot === 'trinket') this._updateColonistRadiusHighlight(c);
        this.ui.showColonistInfo(c);
    }

    // Equipment Sets

    _equipSetSlots() { return ['weapon', 'armor', 'helmet', 'clothes', 'tool', 'trinket', 'boots']; }

    // Swap to a different named equipment set.
    // Slots where the target set has an item: swap that item in and store the current item back
    // into the old set slot. Slots where the target set is null: leave the equipped item alone
    // (shared fallback) and clear the old set's ownership of that slot.
    switchEquipmentSet(colonistId, targetSetName) {
        const c = this.getColonist(colonistId);
        if (!c || !c.equipmentSets) return;
        if (c.activeSet === targetSetName) return;
        const targetSet = c.equipmentSets[targetSetName];
        if (!targetSet) return;
        const activeSet = c.equipmentSets[c.activeSet];
        const visualSlots = new Set(['armor', 'helmet', 'clothes', 'weapon', 'tool', 'boots']);
        let changed = false;
        for (const slot of this._equipSetSlots()) {
            if (targetSet[slot] !== null) {
                // Store current equipped item back into old set slot, then equip target item.
                activeSet[slot] = c[slot];
                c[slot] = targetSet[slot];
                targetSet[slot] = null;
                changed = true;
                if (visualSlots.has(slot)) this.renderer?.skinManager?.invalidateComposite(colonistId);
            } else {
                // No override in target set: item stays equipped but neither set owns it now.
                activeSet[slot] = null;
            }
        }
        c.activeSet = targetSetName;
        this._recalcEquipmentStats(c);
        if (c.trinket) this._updateColonistRadiusHighlight(c);
        // Reset UI viewing tab to follow the new active set.
        if (this.ui._colonistViewingSet) this.ui._colonistViewingSet[colonistId] = targetSetName;
        if (changed) this.notifications.push({ text: t('msg.main.gear_switched', { name: c.name, set: idLabel('msg.main.equip_set', targetSetName) }), tick: this.tick, type: 'success' });
        this.ui.showColonistInfo(c);
    }

    // Assign an item from the global inventory into a specific set slot for a colonist.
    // If the targeted set is currently active the item is also immediately equipped.
    assignItemToSet(colonistId, setName, slot, listName, itemIndex) {
        const c = this.getColonist(colonistId);
        if (!c || !c.equipmentSets?.[setName]) return;
        const list = this.resources[listName];
        if (itemIndex < 0 || itemIndex >= list.length) return;
        const newItem = list.splice(itemIndex, 1)[0];
        const setData = c.equipmentSets[setName];

        // Return any item already in that set slot to global inventory.
        if (setData[slot]) {
            const addMethod = this._slotAddMethod(slot);
            if (addMethod) this.resources[addMethod](setData[slot]);
            setData[slot] = null;
        }

        if (c.activeSet === setName) {
            // Active set: also swap out the currently equipped item.
            const addMethod = this._slotAddMethod(slot);
            if (c[slot] && addMethod) this.resources[addMethod](c[slot]);
            c[slot] = newItem;
            // setData[slot] stays null: active set items live on c[slot] directly.
            const visualSlots = new Set(['armor', 'helmet', 'clothes', 'weapon', 'tool', 'boots']);
            if (visualSlots.has(slot)) this.renderer?.skinManager?.invalidateComposite(colonistId);
        } else {
            // Inactive set: store directly in the set slot.
            setData[slot] = newItem;
        }
        this._recalcEquipmentStats(c);
        if (slot === 'trinket') this._updateColonistRadiusHighlight(c);
        this.notifications.push({ text: t('msg.main.item_saved_to_set', { name: c.name, item: itemName(newItem), set: idLabel('msg.main.equip_set', setName) }), tick: this.tick, type: 'success' });
        this.ui.showColonistInfo(c);
    }

    // Remove a dedicated item from an inactive set slot, returning it to global inventory.
    removeItemFromSet(colonistId, setName, slot) {
        const c = this.getColonist(colonistId);
        if (!c || !c.equipmentSets?.[setName]) return;
        if (c.activeSet === setName) return; // use normal unequip for the active set
        const setData = c.equipmentSets[setName];
        if (!setData[slot]) return;
        const addMethod = this._slotAddMethod(slot);
        if (addMethod) this.resources[addMethod](setData[slot]);
        setData[slot] = null;
        this.ui.showColonistInfo(c);
    }

    _slotAddMethod(slot) {
        const map = {
            weapon: 'addWeapon', armor: 'addArmor', helmet: 'addHelmet',
            clothes: 'addClothes', tool: 'addTool', trinket: 'addTrinket', boots: 'addBoots',
        };
        return map[slot] || null;
    }

    _recalcEquipmentStats(c) {
        invalidateEquipStatCache(c);
        const baseHp = c.golem ? (GOLEM_TYPES[c.golemType]?.hp || COLONIST_CONFIG.maxHp) : COLONIST_CONFIG.maxHp;
        let bonus = 0;
        for (const item of [c.weapon, c.armor, c.helmet, c.clothes, c.boots, c.tool, c.trinket].filter(Boolean)) {
            if (item.maxHpBonus) bonus += item.maxHpBonus;
        }
        c.maxHp = baseHp + bonus;
        if (c.hp > c.maxHp) c.hp = c.maxHp;
        if (!c.golem && c.magicSkills) recalcMaxMana(c);
    }

    _updateColonistRadiusHighlight(c) {
        if (c.trinket && !c.trinketBroken && c.trinket.pedestal?.radius && c.trinket.pedestal.radius !== 'global') {
            this.radiusHighlight = { x: c.x, y: c.y, radius: c.trinket.pedestal.radius, color: '#ccaa4466' };
        } else {
            this.radiusHighlight = null;
        }
    }

    _discardItem(index, listName) {
        const list = this.resources[listName];
        if (index < 0 || index >= list.length) return;
        const item = list.splice(index, 1)[0];
        const recovered = {};
        const recipe = Object.values(RECIPES).find(r => {
            const outputKey = Object.keys(r.output)[0];
            return outputKey === item.key;
        });
        if (recipe) {
            const rate = this.research.isResearched('artisans_touch') ? WORK_CONFIG.artisanSalvageRate : SALVAGE_RATE;
            for (const [res, amt] of Object.entries(recipe.input)) {
                recovered[res] = Math.max(1, Math.floor(amt * rate));
            }
        } else {
            recovered.planks = 1;
        }
        this.resources.add(recovered);
        const recoveredStr = Object.entries(recovered).map(([k, v]) => t('msg.main.resource_amount', { n: v, resource: resourceName(k) })).join(t('msg.main.list_separator'));
        this.notifications.push({ text: t('msg.main.salvaged', { item: itemName(item), recovered: recoveredStr }), tick: this.tick, type: 'event' });
        this.ui.updateInventoryPanel();
    }

    _enchantItem(itemIndex, itemType) {
        const item = this.resources[itemType]?.[itemIndex];
        if (!item) {
            this.notifications.push({ text: t('msg.main.item_unavailable'), tick: this.tick, type: 'warning' });
            this.ui.updateInventoryPanel();
            return;
        }
        const itemKey = item.key;
        const itemTier = item.tier;
        const result = queueEnchantingOrder(this, itemKey, item.quality, itemType, itemTier);
        if (result === true) {
            this.notifications.push({ text: t('msg.main.enchant_queued_on', { item: itemName(item) }), tick: this.tick, type: 'success' });
            // Discard original item if successfully queued for enchanting.
            const list = this.resources[itemType];
            const item = list.splice(itemIndex, 1)[0];
            this.ui.updateInventoryPanel();
        } else {
            this.notifications.push({ text: t('msg.main.enchant_failed', { reason: result }), tick: this.tick, type: 'warning' });
        }
    }

    equipWeapon(colonistId, index) { this._equipItem(colonistId, index, 'weapon', 'weapons', 'addWeapon'); }
    unequipWeapon(colonistId) { this._unequipItem(colonistId, 'weapon', 'addWeapon', 'weapon'); }

    huntAnimal(animalId) {
        designateHunt(this, animalId);
    }

    setAutoCookTarget(value) {
        this.settings.autoCookTarget = Math.max(0, Math.min(200, value || 0));
    }

    setPotionAutoUse(potionKey, enabled) {
        if (!this.settings.potionAutoUse) this.settings.potionAutoUse = {};
        this.settings.potionAutoUse[potionKey] = enabled;
    }

    craft(recipeKey) {
        if (queueCraftingOrder(this, recipeKey)) {
            this.notifications.push({ text: t('msg.main.craft_queued', { name: _recipeName(recipeKey) }), tick: this.tick, type: 'success' });
            this.ui.onCraftQueued(recipeKey);
        }
    }

    craftMultiple(recipeKey, count) {
        let queued = 0;
        for (let i = 0; i < count; i++) {
            if (queueCraftingOrder(this, recipeKey)) queued++;
            else break;
        }
        if (queued > 0) {
            this.notifications.push({ text: t('msg.main.craft_queued_n', { n: queued, name: _recipeName(recipeKey) }), tick: this.tick, type: 'success' });
            this.ui.onCraftQueued(recipeKey);
        }
    }

    cancelCraft(recipeKey) {
        if (cancelCraftingOrder(this, recipeKey)) {
            this.notifications.push({ text: t('msg.main.craft_cancelled', { name: _recipeName(recipeKey) }), tick: this.tick, type: 'info' });
            window.soundManager?.playSFXPitched('button_click', -4);
            this.ui.updateCraftPanel();
        }
    }

    enchant(item) {
        if (queueEnchantingOrder(this, item) === true) {
            this.notifications.push({ text: t('msg.main.enchant_queued', { item: itemName(item) }), tick: this.tick, type: 'success' });
        }
    }

    toggleCraftRepeat(recipeKey) {
        if (!this.settings.craftTargets[recipeKey]) {
            this.settings.craftTargets[recipeKey] = { repeat: false, target: 0 };
        }
        this.settings.craftTargets[recipeKey].repeat = !this.settings.craftTargets[recipeKey].repeat;
        const key = this.settings.craftTargets[recipeKey].repeat ? 'msg.main.auto_repeat_on' : 'msg.main.auto_repeat_off';
        this.notifications.push({ text: t(key, { name: _recipeName(recipeKey) }), tick: this.tick, type: 'info' });
    }

    setCraftTarget(recipeKey, value) {
        if (!this.settings.craftTargets[recipeKey]) {
            this.settings.craftTargets[recipeKey] = { repeat: false, target: 0 };
        }
        this.settings.craftTargets[recipeKey].target = Math.max(0, parseInt(value) || 0);
    }

    resolveEvent(choice) {
        const evt = this.events.pendingEvent;
        if (!evt) return;
        if (evt.type === 'wanderer') {
            this.events.resolveWanderer(this, choice === 0);
        } else if (evt.type === 'caravan' || evt.type === 'trade') {
            this.events.resolveCaravan(this, choice);
        } else if (evt.type === 'raid') {
            if (choice === 0) {
                this.camera.centerOn(evt.data.x, evt.data.y);
            } else if (choice === 2) {
                this.settings.warnWeakRaids = false;
                this.saveSettingsToStorage();
                this.notifications.push({ text: t('msg.combat.ignore_weaker_toast'), tick: this.tick, type: 'info' });
            }
            this.events.pendingEvent = null;
        } else if (evt.type === 'research_complete') {
            this.events.pendingEvent = null;
            if (choice === 1) {
                this._eventPaused = false;
                this.ui.toggleResearchPanel();
                return;
            }
        } else if (evt.type === 'void_whisper') {
            this.events.resolveVoidWhisper(this, choice === 0);
        } else if (evt.type === 'tip') {
            this.events.pendingEvent = null;
        }
        this._unpauseFromEvent();
    }

    resolveVoidPactChoice(expId, accept) {
        this.exploration.resolveVoidPactChoice(this, expId, accept);
        this.ui._lastArcaneHtml = '';
        this.ui.updateArcanePanel();
    }

    _unpauseFromEvent() {
        if (this._eventPaused && this.paused) {
            this.togglePause();
        }
        this._eventPaused = false;
    }

    // ─── Trade Panel State & Actions ───────────────────────────────────────
    // UI state lives on this.ui._trade*:
    //   _tradeOffer: { resource: amount } - what player is giving
    //   _tradeRequest: { resource: amount, __exclusive_N?: 1, __gold?: amount } - what player wants
    //   _tradeGoldOffer: number - gold the player is spending
    //   _tradeStep: 1|10|100 - increment for +/- buttons
    //   _tradeDirty: bool - triggers UI re-render

    openTradePanel() {
        this.ui._tradeOpen = true;
        this.ui._tradeOffer = {};
        this.ui._tradeRequest = {};
        this.ui._tradeGoldOffer = 0;
        this.ui._tradeStep = 1;
        this.ui._tradeDirty = true;
        window.soundManager?.playSFXPitched('open_close_click', 3);
        // Bartering takes a while, so pause regardless of autoPauseCaravan.
        // dismissTrader() resumes via _unpauseFromEvent().
        if (!this.paused) {
            this.togglePause(true);
            this._eventPaused = true;
        }
    }

    tradeOffer(resource, amount) {
        if (!this.ui._tradeOffer) this.ui._tradeOffer = {};
        if (resource.startsWith('__equip_')) {
            // Equipment items are single-unit. Toggle on
            this.ui._tradeOffer[resource] = 1;
        } else if (resource.startsWith('__potion_')) {
            // Potions sell in stacks, capped by how many the player holds.
            const key = resource.slice('__potion_'.length);
            const max = this.resources.getPotionCount(key);
            this.ui._tradeOffer[resource] = Math.min((this.ui._tradeOffer[resource] || 0) + amount, max);
        } else {
            const max = this.resources.stockpile[resource] || 0;
            this.ui._tradeOffer[resource] = Math.min((this.ui._tradeOffer[resource] || 0) + amount, max);
        }
        this.ui._tradeDirty = true;
    }

    tradeRemoveOffer(resource, amount) {
        if (!this.ui._tradeOffer) return;
        if (resource.startsWith('__equip_')) {
            delete this.ui._tradeOffer[resource];
        } else {
            const cur = this.ui._tradeOffer[resource] || 0;
            const next = Math.max(0, cur - amount);
            if (next <= 0) {
                delete this.ui._tradeOffer[resource];
            } else {
                this.ui._tradeOffer[resource] = next;
            }
        }
        this.ui._tradeDirty = true;
    }

    tradeRequest(resource, amount) {
        if (!this.ui._tradeRequest) this.ui._tradeRequest = {};
        if (resource.startsWith('__exclusive_')) {
            this.ui._tradeRequest[resource] = 1;
        } else if (resource.startsWith('__buypotion_')) {
            // Potions buy in stacks, capped by the merchant's potion stock.
            const key = resource.slice('__buypotion_'.length);
            const max = this.events.pendingEvent?.data?.traderPotions?.[key] || 0;
            this.ui._tradeRequest[resource] = Math.min((this.ui._tradeRequest[resource] || 0) + amount, max);
        } else {
            const evt = this.events.pendingEvent;
            const max = evt?.data?.traderResources?.[resource] || 0;
            this.ui._tradeRequest[resource] = Math.min((this.ui._tradeRequest[resource] || 0) + amount, max);
        }
        this.ui._tradeDirty = true;
    }

    tradeRemoveRequest(resource, amount) {
        if (!this.ui._tradeRequest) return;
        if (resource.startsWith('__exclusive_')) {
            delete this.ui._tradeRequest[resource];
        } else {
            const cur = this.ui._tradeRequest[resource] || 0;
            const next = Math.max(0, cur - amount);
            if (next <= 0) {
                delete this.ui._tradeRequest[resource];
            } else {
                this.ui._tradeRequest[resource] = next;
            }
        }
        this.ui._tradeDirty = true;
    }

    confirmTrade() {
        const success = this.events.executeBarterTrade(this, this.ui._tradeOffer || {}, this.ui._tradeRequest || {}, this.ui._tradeGoldOffer || 0);
        if (success) {
            this.ui._tradeOffer = {};
            this.ui._tradeRequest = {};
            this.ui._tradeGoldOffer = 0;
        }
        this.ui._tradeDirty = true;
    }

    clearTradeSelection() {
        this.ui._tradeOffer = {};
        this.ui._tradeRequest = {};
        this.ui._tradeGoldOffer = 0;
        this.ui._tradeDirty = true;
    }

    // Adjust how much of the player's gold to offer (capped at what they have)
    tradeGold(amount) {
        const max = this.resources.stockpile.gold || 0;
        this.ui._tradeGoldOffer = Math.min(Math.max(0, (this.ui._tradeGoldOffer || 0) + amount), max);
        this.ui._tradeDirty = true;
    }

    // Adjust how much gold to request FROM the trader (capped at trader's current gold)
    tradeRequestGold(amount) {
        if (!this.ui._tradeRequest) this.ui._tradeRequest = {};
        const evt = this.events.pendingEvent;
        const max = evt?.data?.traderGold || 0;
        const cur = this.ui._tradeRequest.__gold || 0;
        const next = Math.min(Math.max(0, cur + amount), max);
        if (next <= 0) {
            delete this.ui._tradeRequest.__gold;
        } else {
            this.ui._tradeRequest.__gold = next;
        }
        this.ui._tradeDirty = true;
    }

    /**
     * Auto-balances the current trade with gold.
     * - If player's offer < request cost: adds player gold to cover the deficit.
     * - If player's resources > request cost: requests gold from trader to capture surplus.
     *   Only resource value (not player's gold offer) counts as claimable surplus,
     *   preventing the exploit of offering gold then requesting it back.
     */
    balanceTradeWithGold() {
        const evt = this.events.pendingEvent;
        if (!evt || evt.type !== 'trade') return;
        const data = evt.data;
        const offer = this.ui._tradeOffer || {};
        const request = this.ui._tradeRequest || {};
        const currentGoldOffer = this.ui._tradeGoldOffer || 0;
        const currentGoldRequest = request.__gold || 0;

        const rates = getTradeRates(this);
        const { offerVal, resourceOfferVal, reqVal } = computeTradeValues(offer, request, currentGoldOffer, rates, data, this);

        const diff = offerVal - reqVal;
        if (diff < 0) {
            // Deficit: spend player gold to cover it
            const available = (this.resources.stockpile.gold || 0) - currentGoldOffer;
            const goldToAdd = Math.min(-diff, available);
            if (goldToAdd > 0) {
                this.ui._tradeGoldOffer = currentGoldOffer + goldToAdd;
                this.ui._tradeDirty = true;
            }
        } else if (diff > 0) {
            // Surplus: request gold from trader (only for resource-based surplus)
            const claimable = Math.max(0, resourceOfferVal - reqVal);
            const traderAvailable = data.traderGold - currentGoldRequest;
            const goldToRequest = Math.min(claimable, traderAvailable);
            if (goldToRequest > 0) {
                this.ui._tradeRequest = { ...request, __gold: currentGoldRequest + goldToRequest };
                this.ui._tradeDirty = true;
            }
        }
    }

    dismissTrader() {
        this.events.dismissTrader();
        this.ui._tradeOpen = false;
        this.ui._tradeOffer = {};
        this.ui._tradeRequest = {};
        this.ui._tradeGoldOffer = 0;
        this._unpauseFromEvent();
    }

    toggleSettingsPanel() {
        this.ui.toggleSettingsPanel();
    }

    showGlossary() {
        const panel = document.getElementById('glossary-panel');
        const backdrop = document.getElementById('modal-backdrop');
        if (panel) panel.style.display = 'block';
        if (backdrop) backdrop.style.display = 'block';
        const search = document.getElementById('glossary-search');
        if (search) search.focus();
        window.soundManager?.playSFXPitched('open_close_click', 3);
    }

    togglePeaceful() {
        CONFIG.PEACEFUL_MODE = !CONFIG.PEACEFUL_MODE;
        if (CONFIG.PEACEFUL_MODE) {
            this.raiders = [];
            this.entities = this.entities.filter(e => !(e.category === 'animal' && !e.tamed && e.hostile));
            this.wildAnimals = this.wildAnimals.filter(e => !(e.category === 'animal' && !e.tamed && e.hostile));
        }
    }

    selectResearch(techKey) {
        if (this.research.selectResearch(techKey)) {
            const name = RESEARCH[techKey]?.name || techKey;
            this.notifications.push({ text: t('msg.main.researching', { name }), tick: this.tick, type: 'info' });
            window.soundManager?.playSFXPitched('button_click', 0);
        }
    }

    cancelResearch() {
        if (this.research.activeResearch) {
            this.research.deselectResearch();
            this.notifications.push({ text: t('msg.main.research_paused'), tick: this.tick, type: 'info' });
            window.soundManager?.playSFXPitched('button_click', -3);
        }
    }

    startWave() {
        if (this.waves.startWave(this)) {
            this.camera.centerOn(this.waves.nexusPosition.x, this.waves.nexusPosition.y);
            if (this.ui.arcanePanelVisible) this.ui.toggleArcanePanel();
        } else if (this.waves.active) {
            this.notifications.push({ text: t('msg.main.wave_in_progress'), tick: this.tick, type: 'danger' });
        } else {
            this.notifications.push({ text: t('msg.main.need_void_nexus'), tick: this.tick, type: 'danger' });
        }
    }

    voidSiphonClick() {
        const vs = this.voidSiphon;
        if (!vs) return;
        const cfg = _SIPHON_CONFIG;
        vs.clicksSinceCrit = (vs.clicksSinceCrit || 0) + 1;
        const isCrit = vs.clicksSinceCrit >= cfg.critEvery;
        if (isCrit) vs.clicksSinceCrit = 0;
        const basePower = cfg.clickBase + vs.upgrades.resonance * cfg.resonanceBonus;
        const power = isCrit ? basePower * 3 : basePower;
        vs.charge = Math.min(vs.maxCharge, vs.charge + power);
        vs.totalClicks++;
        if (isCrit && this.ui) {
            this.notifications.push({ text: `&#9670; ${t('msg.main.resonant_strike', { n: power })}`, tick: this.tick, type: 'event' });
        }
        if (this.ui) this.ui._lastArcaneHtml = '';
    }

    voidSiphonBurst() {
        const vs = this.voidSiphon;
        if (!vs || vs.charge < vs.maxCharge) return;
        const cfg = _SIPHON_CONFIG;
        const mult = (1 + vs.upgrades.crystallization * cfg.crystallizationMult)
            * (vs.upgrades.voidHeart ? 1.5 : 1)
            * (vs.voidPulseActive ? 2 : 1);
        const essenceReward = Math.max(1, Math.round(cfg.essenceBase * mult));
        const goldReward = cfg.convergenceGold[vs.upgrades.convergence] || 0;
        this.resources.add({ fracture_dust: essenceReward });
        if (goldReward > 0) this.resources.add({ gold: goldReward });
        vs.charge = 0;
        vs.totalBursts++;
        vs.totalEssenceProduced += essenceReward;
        vs.totalGoldProduced += goldReward;
        vs.lastBurstTick = this.tick;
        vs.lastBurstMs = performance.now();
        if (vs.voidPulseActive) vs.voidPulseActive = false;
        const burstText = goldReward > 0
            ? t('msg.main.bloom_burst_gold', { n: essenceReward, gold: goldReward })
            : t('msg.main.bloom_burst', { n: essenceReward });
        this.notifications.push({ text: `&#10070; ${burstText}`, tick: this.tick, type: 'success' });
        if (this.ui) this.ui._lastArcaneHtml = '';
    }

    voidSiphonUpgrade(key) {
        const vs = this.voidSiphon;
        if (!vs) return;
        const cfg = _SIPHON_CONFIG;
        const costs = cfg.upgradeCosts[key];
        if (!costs) return;
        const currentLevel = vs.upgrades[key];
        if (currentLevel >= costs.length) return;
        const cost = costs[currentLevel];
        if (!this.resources.has({ fracture_dust: cost })) {
            this.notifications.push({ text: t('msg.main.not_enough_dust', { n: cost }), tick: this.tick, type: 'danger' });
            return;
        }
        this.resources.deduct({ fracture_dust: cost });
        vs.upgrades[key]++;
        if (key === 'voidHeart') vs.maxCharge = cfg.voidHeartMaxCharge;
        const label = idLabel('msg.main.siphon_upgrade', key);
        this.notifications.push({ text: `&#10022; ${t('msg.main.siphon_upgraded', { name: label, level: vs.upgrades[key] })}`, tick: this.tick, type: 'success' });
        if (this.ui) this.ui._lastArcaneHtml = '';
    }

    voidSiphonToggleAutoBurst() {
        const vs = this.voidSiphon;
        if (!vs) return;
        vs.autoBurst = !vs.autoBurst;
        if (this.ui) this.ui._lastArcaneHtml = '';
    }

    // --- Void Shards roguelike dice game ---

    _voidShardsIsBossRound(round) {
        return round === DICE_CONFIG.roundsPerAnte - 1;
    }

    _voidShardsTierForAnte(ante) {
        return ante <= 3 ? 'tier1' : ante <= 6 ? 'tier2' : 'tier3';
    }

    _voidShardsThreshold(ante, isBossRound) {
        const cfg = DICE_CONFIG;
        const reduction = 1 - (this.voidShards.permanentUpgrades.ante_cushion * 0.10);
        let threshold = cfg.anteBaseThreshold * Math.pow(cfg.anteScaling, ante - 1) * reduction;
        if (isBossRound) threshold *= SHARD_BOSS_CONFIG.thresholdMult;
        return Math.round(threshold);
    }

    _voidShardsRollsPerRound() {
        const vs = this.voidShards;
        let rolls = DICE_CONFIG.rollsPerRound + vs.permanentUpgrades.extra_roll + vs.bonusRolls;
        if (this._voidShardsIsBossRound(vs.round)) {
            if (this._voidShardsActiveBossEffects().some(e => e.key === 'the_shackle')) rolls -= 1;
        }
        return Math.max(1, rolls);
    }

    _voidShardsActiveBossEffects() {
        const vs = this.voidShards;
        const boss = vs.bossSchedule[vs.ante - 1];
        return boss ? boss.effects : [];
    }

    _voidShardsRollBossSchedule() {
        const schedule = [];
        for (let ante = 1; ante <= DICE_CONFIG.antesPerRun; ante++) {
            const tier = this._voidShardsTierForAnte(ante);
            const spritePool = SHARD_BOSS_SPRITES[tier];
            const spriteKey = spritePool[Math.floor(Math.random() * spritePool.length)];
            const effectCount = SHARD_BOSS_CONFIG.effectCountByAnte(ante);
            const keys = Object.keys(SHARD_BOSS_EFFECTS);
            for (let i = keys.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [keys[i], keys[j]] = [keys[j], keys[i]];
            }
            const effects = keys.slice(0, effectCount).map(key => {
                const def = SHARD_BOSS_EFFECTS[key];
                const rolled = def.roll ? def.roll() : {};
                return { key, ...rolled };
            });
            schedule.push({ spriteKey, effects });
        }
        return schedule;
    }

    _voidShardsPickEnemy(ante, isBoss) {
        const vs = this.voidShards;
        if (isBoss) {
            const boss = vs.bossSchedule[ante - 1];
            return boss ? boss.spriteKey : 'monster';
        }
        const pool = SHARD_ENEMIES[this._voidShardsTierForAnte(ante)];
        return pool[Math.floor(Math.random() * pool.length)];
    }

    // Grows/shrinks the run's die count by delta, clamped to [3, 7].
    // vs.dice.length is the single source of truth for "how many dice";
    // every parallel array (locked, diceFaces, diceFacePresetKeys) is kept
    // in lockstep here so nothing can desync. Only ever called from a Relic
    // purchase in the shop phase, between rounds with dice already zeroed.
    _voidShardsResizeDice(delta) {
        const vs = this.voidShards;
        if (delta > 0) {
            for (let k = 0; k < delta && vs.dice.length < DICE_CONFIG.maxDice; k++) {
                vs.dice.push(0);
                vs.locked.push(false);
                vs.diceFaces.push([...DICE_FACE_SETS.standard.faces]);
                vs.diceFacePresetKeys.push('standard');
            }
        } else if (delta < 0) {
            for (let k = 0; k < -delta && vs.dice.length > DICE_CONFIG.minDice; k++) {
                vs.dice.pop();
                vs.locked.pop();
                vs.diceFaces.pop();
                vs.diceFacePresetKeys.pop();
                if (vs.anchoredDieIndex === vs.dice.length) vs.anchoredDieIndex = -1;
            }
        }
        // No dice mat is mounted during the shop phase this is called from;
        // the next render mounts a fresh renderer sized to vs.dice.length.
    }

    _voidShardsApplyStaticOne() {
        const vs = this.voidShards;
        if (!this._voidShardsIsBossRound(vs.round)) return;
        if (!this._voidShardsActiveBossEffects().some(e => e.key === 'static_one')) return;
        const idx = Math.floor(Math.random() * vs.dice.length);
        const faces = vs.diceFaces[idx] || DICE_FACE_SETS.standard.faces;
        vs.dice[idx] = faces[Math.floor(Math.random() * 6)];
        vs.locked[idx] = true;
        vs.forcedLockIndex = idx;
    }

    _voidShardsResetRoundState() {
        const vs = this.voidShards;
        vs.rollsLeft = this._voidShardsRollsPerRound();
        // Preserve the current die count across rounds, a Relic may have
        // resized it mid-run, this must not snap back to the base 5.
        vs.locked = new Array(vs.locked.length).fill(false);
        vs.dice = new Array(vs.dice.length).fill(0);
        vs.forcedLockIndex = -1;
        vs.hasRolledThisRound = false;
        // Anchor Die reforge: permanently locked for the rest of the run. A
        // locked die is never included in a roll, so it needs a value set
        // directly here each round (same reasoning as the boss "Static One"
        // forced lock just below) or it would stay at 0 forever.
        if (vs.anchoredDieIndex >= 0 && vs.anchoredDieIndex < vs.locked.length) {
            const idx = vs.anchoredDieIndex;
            const faces = vs.diceFaces[idx] || DICE_FACE_SETS.standard.faces;
            vs.dice[idx] = faces[Math.floor(Math.random() * 6)];
            vs.locked[idx] = true;
        }
        this._voidShardsApplyStaticOne();
    }

    _voidShardsBeginRound() {
        const vs = this.voidShards;
        const isBoss = this._voidShardsIsBossRound(vs.round);
        vs.currentEnemyKey = this._voidShardsPickEnemy(vs.ante, isBoss);
        if (isBoss) {
            vs.bossIntroPending = true;
            return;
        }
        this._voidShardsResetRoundState();
    }

    voidShardsAcknowledgeBoss() {
        const vs = this.voidShards;
        if (!vs.bossIntroPending) return;
        vs.bossIntroPending = false;
        this._voidShardsResetRoundState();
        // The dice mat isn't in the DOM during the boss-intro banner (the
        // panel's innerHTML is swapped wholesale), so the next render pass
        // mounts a fresh VoidDiceRenderer and picks up vs.dice/vs.locked then.
        if (this.ui) this.ui._lastArcaneHtml = '';
    }

    // True if the sorted scored values contain any run of 5+ consecutive
    // integers (duplicates collapsed first), independent of how many dice
    // are actually in play. Replaces the old two-string exact-match check,
    // which only ever worked for exactly 5 dice.
    _voidShardsHasStraightRun(sortedValues) {
        const unique = [...new Set(sortedValues)];
        let run = 1;
        for (let i = 1; i < unique.length; i++) {
            run = (unique[i] === unique[i - 1] + 1) ? run + 1 : 1;
            if (run >= 5) return true;
        }
        return run >= 5;
    }

    _voidShardsScoreDice(dice, locked, modifiers, bossEffects, threshold) {
        bossEffects = bossEffects || [];
        const vsRef = this.voidShards;
        const relics = vsRef?.relics || [];
        const cfg = DICE_CONFIG;
        let workDice = [...dice];

        // Unified wild resolution: null_weight treats natural 6s as wild,
        // a reforged Wildcard Die rolls the literal 'W' sentinel. Both resolve
        // to whichever non-wild face value currently appears most often.
        const wildAsSix = modifiers.includes('null_weight');
        const isWild = (v) => v === 'W' || (wildAsSix && v === 6);
        if (workDice.some(isWild)) {
            const nonWild = workDice.filter(v => !isWild(v));
            const cnts = {};
            for (const v of nonWild) cnts[v] = (cnts[v] || 0) + 1;
            let bestFace = 1, bestCount = 0;
            for (const [face, cnt] of Object.entries(cnts)) {
                if (cnt > bestCount) { bestCount = cnt; bestFace = Number(face); }
            }
            workDice = workDice.map(v => isWild(v) ? bestFace : v);
        }

        // Boss: The Devourer, the single highest die is removed before anything else
        if (bossEffects.some(e => e.key === 'the_devourer')) {
            let maxIdx = 0;
            for (let i = 1; i < workDice.length; i++) if (workDice[i] > workDice[maxIdx]) maxIdx = i;
            workDice[maxIdx] = null;
        }

        // Boss: The Inverter, the single lowest die is removed, sibling to the Devourer
        if (bossEffects.some(e => e.key === 'the_inverter')) {
            let minIdx = 0;
            for (let i = 1; i < workDice.length; i++) if (workDice[i] !== null && (workDice[minIdx] === null || workDice[i] < workDice[minIdx])) minIdx = i;
            workDice[minIdx] = null;
        }

        // Boss: Cursed Face, dice showing the cursed value are removed, unless
        // the Null Compass relic grants outright immunity to this effect.
        const cursed = !relics.includes('null_compass') ? bossEffects.find(e => e.key === 'cursed_face') : null;
        if (cursed) {
            workDice = workDice.map(v => v === cursed.face ? null : v);
        }

        const scored = workDice.filter(v => v !== null);
        const counts = {};
        for (const v of scored) counts[v] = (counts[v] || 0) + 1;
        const vals = Object.values(counts).sort((a, b) => b - a);
        const sum = scored.reduce((a, b) => a + b, 0);
        const sorted = scored.slice().sort((a, b) => a - b);
        const hasStraight = this._voidShardsHasStraightRun(sorted);

        // >= rather than === so extra dice (Overflow Core) make these easier
        // (a 6-of-a-kind still reads as Void Convergence, just a bigger sum)
        // and fewer dice (Fracture Weight) make them impossible, with no
        // special-casing either way.
        let category = 'chance';
        if (vals[0] >= 5) {
            category = 'void_convergence';
        } else if (hasStraight) {
            category = 'shard_straight';
        } else if (vals[0] >= 4) {
            category = 'void_bloom';
        } else if (vals[0] >= 3 && vals[1] >= 2) {
            category = 'full_fracture';
        } else if (vals[0] >= 3) {
            category = 'shard_cluster';
        } else if (vals[0] >= 2 && vals[1] >= 2) {
            category = modifiers.includes('twin_rift') ? 'full_fracture' : 'two_rifts';
        } else if (vals[0] >= 2) {
            category = modifiers.includes('shard_magnet') ? 'shard_cluster' : 'rift_pair';
        }

        // Boss: The Splitter, pairs don't count, falls back to Chance
        if (bossEffects.some(e => e.key === 'the_splitter') && (category === 'rift_pair' || category === 'two_rifts')) {
            category = 'chance';
        }

        const catEntry = cfg.scoring.find(s => s.key === category);
        // chips = base combo chips + sum of all dice faces
        let chips = (catEntry?.chips ?? 0) + sum;
        let mult  = catEntry?.mult ?? 1;

        // Permanent upgrade: base chips bonus
        const baseChipsLevel = this.voidShards?.permanentUpgrades?.base_chips || 0;
        chips += baseChipsLevel * 5;

        // Relic: Chip Battery / Mult Engine, flat bonuses on every score
        if (relics.includes('chip_battery')) chips += 15;
        if (relics.includes('mult_engine')) mult += 2;

        // Modifier: void_eye: +4 chips on 3-of-a-kind or better
        const strongCombos = ['shard_cluster', 'void_bloom', 'void_convergence', 'full_fracture'];
        if (modifiers.includes('void_eye') && strongCombos.includes(category)) chips += 4;

        // Modifier: echo_bloom: Void Bloom also adds Rift Pair chips
        if (modifiers.includes('echo_bloom') && category === 'void_bloom') {
            chips += cfg.scoring.find(s => s.key === 'rift_pair')?.chips ?? 0;
        }

        // Modifier: locked_light: +2 chips per locked die
        if (modifiers.includes('locked_light')) chips += locked.filter(Boolean).length * 2;

        // Modifier: entropy_spike: +3 mult on Chance
        if (modifiers.includes('entropy_spike') && category === 'chance') mult += 3;

        // Modifier: void_prism: +1 mult per unique face value
        if (modifiers.includes('void_prism')) mult += Object.keys(counts).length;

        // Modifier: fracture_surge: +2 mult when all 5 dice contribute (no stragglers = straight or 5oak)
        if (modifiers.includes('fracture_surge') && (category === 'void_convergence' || hasStraight)) mult += 2;

        // Boss: The Null Zone, Chance scores x0 mult
        if (bossEffects.some(e => e.key === 'null_zone') && category === 'chance') mult = 0;

        // Relic: Fracture Weight, +25% mult (the run's compensation for one
        // fewer die). Applied last, multiplicatively, after every additive
        // chip/mult bonus above, so it scales the whole hand rather than
        // competing with the additive modifiers for the same bonus.
        if (relics.includes('fracture_weight')) mult *= 1.25;

        let fd = chips * mult;

        // Modifier: shard_loop: +1 Fd per point the score clears the
        // threshold by. A function of the clear itself, so it's added to fd
        // directly rather than folded into chips/mult.
        if (modifiers.includes('shard_loop') && threshold != null && fd > threshold) {
            fd += Math.floor(fd - threshold);
        }

        return { category, chips, mult, fd };
    }

    voidShardsStartRun() {
        const vs = this.voidShards;
        vs.active = true;
        vs.ante = 1;
        vs.round = 0;
        vs.dice = [0, 0, 0, 0, 0];
        vs.locked = [false, false, false, false, false];
        vs.lastScore = 0;
        vs.lastCategory = '';
        vs.modifiers = [];
        vs.relics = [];
        vs.relicOffer = null;
        vs.failStreak = 0;
        vs.shopPhase = false;
        vs.shopOffers = [];
        vs.reforgeOffers = [];
        vs.earnedFd = 0;
        vs.rolling = false;
        vs.runResult = null;
        vs.bossSchedule = this._voidShardsRollBossSchedule();
        vs.bossIntroPending = false;
        vs.forcedLockIndex = -1;
        vs.hasRolledThisRound = false;
        vs.secondChanceUsed = false;
        vs.bonusRolls = 0;
        vs.anchoredDieIndex = -1;

        vs.diceFaces = [
            [...DICE_FACE_SETS.standard.faces],
            [...DICE_FACE_SETS.standard.faces],
            [...DICE_FACE_SETS.standard.faces],
            [...DICE_FACE_SETS.standard.faces],
            [...DICE_FACE_SETS.standard.faces],
        ];
        vs.diceFacePresetKeys = ['standard', 'standard', 'standard', 'standard', 'standard'];

        const meta = this.voidShardsMeta;
        if (vs.permanentUpgrades.starting_reforge >= 1 && meta.startingReforgeDie != null && meta.startingReforgePreset) {
            const preset = DICE_FACE_SETS[meta.startingReforgePreset];
            if (preset) {
                let faces = preset.faces;
                if (meta.startingReforgePreset === 'singular') {
                    const n = (meta.startingReforgeValue >= 1 && meta.startingReforgeValue <= 6) ? meta.startingReforgeValue : 1;
                    faces = [n, n, n, n, n, n];
                }
                const idx = Math.max(0, Math.min(DICE_CONFIG.numDice - 1, meta.startingReforgeDie));
                vs.diceFaces[idx] = [...faces];
                vs.diceFacePresetKeys[idx] = meta.startingReforgePreset;
                if (meta.startingReforgePreset === 'anchor_die') {
                    vs.anchoredDieIndex = idx;
                    vs.locked[idx] = true;
                }
            }
        }

        if (vs.permanentUpgrades.modifier_memory >= 1) {
            const freeMod = DICE_CONFIG.modifiers[Math.floor(Math.random() * DICE_CONFIG.modifiers.length)];
            vs.modifiers.push(freeMod.key);
        }

        vs.rollsLeft = this._voidShardsRollsPerRound();
        vs.currentEnemyKey = this._voidShardsPickEnemy(vs.ante, false);

        // No dice mat is mounted on the pre-run/run-result screens this is
        // called from; the next render mounts a fresh renderer and reads
        // vs.diceFaces then (see _mountDiceRenderer).
        if (this.ui) this.ui._lastArcaneHtml = '';
    }

    voidShardsRoll() {
        const vs = this.voidShards;
        if (!vs.active || vs.rolling || vs.shopPhase || vs.runResult || vs.bossIntroPending) return;
        if (vs.rollsLeft <= 0) return;

        vs.rolling = true;
        vs.rollsLeft--;
        vs.hasRolledThisRound = true;

        const targetValues = vs.dice.map((v, i) => {
            if (vs.locked[i]) return v;
            const faces = vs.diceFaces[i] || DICE_FACE_SETS.standard.faces;
            return faces[Math.floor(Math.random() * 6)];
        });

        // Boss: The Twin, two random unlocked dice are forced to match
        if (this._voidShardsIsBossRound(vs.round) && this._voidShardsActiveBossEffects().some(e => e.key === 'the_twin')) {
            const unlockedIdx = [];
            for (let i = 0; i < vs.locked.length; i++) if (!vs.locked[i]) unlockedIdx.push(i);
            if (unlockedIdx.length >= 2) {
                for (let i = unlockedIdx.length - 1; i > 0; i--) {
                    const j = Math.floor(Math.random() * (i + 1));
                    [unlockedIdx[i], unlockedIdx[j]] = [unlockedIdx[j], unlockedIdx[i]];
                }
                targetValues[unlockedIdx[1]] = targetValues[unlockedIdx[0]];
            }
        }

        // Animate, then commit values. Do NOT clear _lastArcaneHtml before
        // roll() starts: that would tear down #vd-mat mid-animation.
        const renderer = window._voidDiceRenderer;
        if (renderer && renderer.isAttached()) {
            renderer.roll(targetValues, [...vs.locked], () => {
                vs.dice = targetValues;
                vs.rolling = false;
                renderer.syncUnrolled(vs.dice.map(v => v !== 0));
                renderer.syncCombo(vs.dice.map(v => v === 0 ? 1 : v));
                if (this.ui) this.ui._lastArcaneHtml = '';
            });
        } else {
            // No renderer visible, commit immediately
            vs.dice = targetValues;
            vs.rolling = false;
            if (this.ui) this.ui._lastArcaneHtml = '';
        }
    }

    voidShardsToggleLock(index) {
        const vs = this.voidShards;
        if (!vs.active || vs.rolling || vs.shopPhase || vs.bossIntroPending) return;
        if (vs.dice[index] === 0) return;
        if (index === vs.forcedLockIndex) return;
        if (index === vs.anchoredDieIndex) return;
        vs.locked[index] = !vs.locked[index];
        const renderer = window._voidDiceRenderer;
        if (renderer) renderer.syncLocked(vs.locked);
        if (this.ui) this.ui._lastArcaneHtml = '';
    }

    voidShardsScore() {
        const vs = this.voidShards;
        if (!vs.active || vs.rolling || vs.shopPhase || vs.runResult || vs.bossIntroPending) return;
        if (!vs.hasRolledThisRound) return;

        const isBossRound = this._voidShardsIsBossRound(vs.round);
        const bossEffects = isBossRound ? this._voidShardsActiveBossEffects() : [];
        const threshold = this._voidShardsThreshold(vs.ante, isBossRound);
        const { category, chips, mult, fd } = this._voidShardsScoreDice(vs.dice, vs.locked, vs.modifiers, bossEffects, threshold);
        vs.lastScore = fd;
        vs.lastChips = chips;
        vs.lastMult = mult;
        vs.lastCategory = category;
        vs.earnedFd += fd;

        const cleared = fd >= threshold;

        // Fire particle + counter animation before the panel re-renders
        if (window.voidShardsScoreAnim) window.voidShardsScoreAnim(chips, mult, fd, category, threshold > 0 ? fd / threshold : 0);

        // Fire battle animation
        if (window.voidShardsBattleAnim) window.voidShardsBattleAnim(fd, threshold, cleared);

        const sm = window.soundManager;
        if (cleared) {
            vs.failStreak = 0;
            const isStarveling = bossEffects.some(e => e.key === 'the_starveling');
            const clearBonus = isStarveling ? 0 : DICE_CONFIG.roundClearReward * vs.ante * (isBossRound ? 2 : 1);
            vs.earnedFd += clearBonus;
            if (vs.modifiers.includes('chain_reaction') && category === 'shard_straight') vs.bonusRolls++;
            if (sm) sm.playSFXPitched(isBossRound ? 'research_complete' : 'craft_complete', 0);
            const params = { hand: this._voidShardsLabel(category), fd, bonus: clearBonus };
            const text = t(isBossRound ? 'msg.main.shards_boss_cleared' : 'msg.main.shards_round_cleared', params);
            this.notifications.push({ text: `&#10022; ${text}`, tick: this.tick, type: 'success' });
        } else {
            vs.failStreak++;
            if (vs.modifiers.includes('fracture_insurance')) {
                const insurance = Math.floor((threshold - fd) * 0.5);
                vs.earnedFd += insurance;
            }
            if (sm) sm.playSFXPitched('shield_block', 0);
            this.notifications.push({ text: `&#9670; ${t('msg.main.shards_round_failed', { hand: this._voidShardsLabel(category), fd, needed: threshold })}`, tick: this.tick, type: 'event' });
            if (vs.failStreak === 2) {
                // One more fail ends the run, a failed round is otherwise
                // silent/low-stakes, so this needs to stand out on its own.
                if (sm) sm.playSFXPitched('wave_alert', 2);
                this.notifications.push({ text: `&#9888; ${t('msg.main.shards_last_chance')}`, tick: this.tick, type: 'danger' });
            }
        }

        // Write the new total directly into the DOM now, the panel itself
        // won't rebuild until the hit/death/walk animation finishes (see
        // voidShardsSyncFdDisplay's doc comment), up to ~2.7s from now.
        if (window.voidShardsSyncFdDisplay) window.voidShardsSyncFdDisplay(vs.earnedFd);

        if (vs.failStreak >= 3) {
            if (vs.relics.includes('second_chance') && !vs.secondChanceUsed) {
                vs.secondChanceUsed = true;
                vs.failStreak = 2;
                this.notifications.push({ text: `&#10022; ${t('msg.main.shards_second_chance')}`, tick: this.tick, type: 'success' });
            } else {
                this._voidShardsEndRun(false);
                return;
            }
        }

        vs.round++;

        if (vs.round >= DICE_CONFIG.roundsPerAnte) {
            // Ante cleared, advance regardless of pass/fail (matches original design)
            if (vs.ante >= DICE_CONFIG.antesPerRun) {
                this._voidShardsEndRun(true);
                return;
            }
            vs.round = 0;
            vs.ante++;
            vs.shopPhase = true;
            vs.shopOffers = this._voidShardsGenerateShop();
            vs.reforgeOffers = this._voidShardsGenerateReforgeOffers();
            vs.relicOffer = this._voidShardsGenerateRelicOffer();
            if (sm) sm.playSFXPitched('spell_divination', 0);
        }

        this._voidShardsBeginRound();

        if (this.ui) this.ui._lastArcaneHtml = '';
    }

    _voidShardsLabel(categoryKey) {
        const entry = DICE_CONFIG.scoring.find(s => s.key === categoryKey);
        return entry ? entry.label : categoryKey;
    }

    _voidShardsGenerateShop() {
        const owned = new Set(this.voidShards.modifiers);
        const available = DICE_CONFIG.modifiers.filter(m => !owned.has(m.key));
        const numOffers = 3 + this.voidShards.permanentUpgrades.shop_slots;
        for (let i = available.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [available[i], available[j]] = [available[j], available[i]];
        }
        return available.slice(0, numOffers).map(m => m.key);
    }

    _voidShardsGenerateReforgeOffers() {
        const owned = new Set(this.voidShards.diceFacePresetKeys);
        const available = Object.keys(DICE_FACE_SETS).filter(k => k !== 'standard' && !owned.has(k));
        for (let i = available.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [available[i], available[j]] = [available[j], available[i]];
        }
        return available.slice(0, 2);
    }

    // +1 modifier slot while the Shard Capacitor relic is owned.
    _voidShardsMaxModifiers() {
        const vs = this.voidShards;
        return DICE_CONFIG.maxModifiers + (vs.relics.includes('shard_capacitor') ? 1 : 0);
    }

    _voidShardsGenerateRelicOffer() {
        const owned = new Set(this.voidShards.relics);
        const available = Object.keys(RELICS).filter(k => !owned.has(k));
        if (!available.length) return null;
        return available[Math.floor(Math.random() * available.length)];
    }

    voidShardsShopBuy(modifierKey) {
        const vs = this.voidShards;
        if (!vs.shopPhase) return;
        const mod = DICE_CONFIG.modifiers.find(m => m.key === modifierKey);
        if (!mod) return;
        if (vs.earnedFd < mod.cost) {
            this.notifications.push({ text: t('msg.main.shards_need_fd', { n: mod.cost, name: mod.label }), tick: this.tick, type: 'danger' });
            return;
        }
        if (vs.modifiers.length >= this._voidShardsMaxModifiers()) {
            this.notifications.push({ text: t('msg.main.shards_modifier_slots_full'), tick: this.tick, type: 'danger' });
            return;
        }
        vs.earnedFd -= mod.cost;
        if (window.voidShardsSyncFdDisplay) window.voidShardsSyncFdDisplay(vs.earnedFd);
        vs.modifiers.push(modifierKey);
        vs.shopPhase = false;
        vs.shopOffers = [];
        vs.reforgeOffers = [];
        vs.relicOffer = null;
        if (window.voidShardsPurchasePoof) window.voidShardsPurchasePoof('#bb88ff');
        this.notifications.push({ text: `&#10022; ${t('msg.main.shards_modifier_equipped', { name: mod.label })}`, tick: this.tick, type: 'success' });
        if (this.ui) this.ui._lastArcaneHtml = '';
    }

    voidShardsBuyReforge(presetKey, chosenValue) {
        const vs = this.voidShards;
        if (!vs.shopPhase) return;
        const preset = DICE_FACE_SETS[presetKey];
        if (!preset || presetKey === 'standard') return;
        if (vs.earnedFd < preset.cost) {
            this.notifications.push({ text: t('msg.main.shards_need_fd', { n: preset.cost, name: preset.label }), tick: this.tick, type: 'danger' });
            return;
        }
        const idx = vs.diceFacePresetKeys.findIndex(k => k === 'standard');
        if (idx === -1) {
            this.notifications.push({ text: t('msg.main.shards_all_reforged'), tick: this.tick, type: 'danger' });
            return;
        }
        let faces = preset.faces;
        if (presetKey === 'singular') {
            const n = (chosenValue >= 1 && chosenValue <= 6) ? chosenValue : 1;
            faces = [n, n, n, n, n, n];
        }
        vs.earnedFd -= preset.cost;
        if (window.voidShardsSyncFdDisplay) window.voidShardsSyncFdDisplay(vs.earnedFd);
        vs.diceFaces[idx] = [...faces];
        vs.diceFacePresetKeys[idx] = presetKey;
        if (presetKey === 'anchor_die') {
            vs.anchoredDieIndex = idx;
            vs.locked[idx] = true;
            // The round's dice were already reset to 0 before the shop opened
            // this visit, give the newly-anchored die a value now too, or
            // it would sit locked at 0 for the rest of this round.
            vs.dice[idx] = faces[Math.floor(Math.random() * 6)];
        }
        vs.shopPhase = false;
        vs.shopOffers = [];
        vs.reforgeOffers = [];
        vs.relicOffer = null;
        if (window.soundManager) window.soundManager.playSFXPitched('enchant_complete', 2);
        const reforgeColor = window.voidShardsReforgeColor ? window.voidShardsReforgeColor(faces) : '#44ddee';
        if (window.voidShardsPurchasePoof) window.voidShardsPurchasePoof(reforgeColor);
        if (window.voidShardsColorFlash) window.voidShardsColorFlash(reforgeColor);
        // No dice mat is mounted during the shop phase this is called from;
        // the next render mounts a fresh renderer and reads vs.diceFaces then.
        this.notifications.push({ text: `&#10022; ${t('msg.main.shards_die_reforged', { n: idx + 1, name: preset.label })}`, tick: this.tick, type: 'success' });
        if (this.ui) this.ui._lastArcaneHtml = '';
    }

    voidShardsBuyRelic(key) {
        const vs = this.voidShards;
        if (!vs.shopPhase) return;
        const relic = RELICS[key];
        if (!relic) return;
        if (vs.earnedFd < relic.cost) {
            this.notifications.push({ text: t('msg.main.shards_need_fd', { n: relic.cost, name: relic.label }), tick: this.tick, type: 'danger' });
            return;
        }
        if (vs.relics.length >= DICE_CONFIG.maxRelics) {
            this.notifications.push({ text: t('msg.main.shards_relic_slots_full'), tick: this.tick, type: 'danger' });
            return;
        }
        if (key === 'overflow_core' && vs.dice.length >= DICE_CONFIG.maxDice) {
            this.notifications.push({ text: t('msg.main.shards_max_dice'), tick: this.tick, type: 'danger' });
            return;
        }
        if (key === 'fracture_weight' && vs.dice.length <= DICE_CONFIG.minDice) {
            this.notifications.push({ text: t('msg.main.shards_min_dice'), tick: this.tick, type: 'danger' });
            return;
        }
        vs.earnedFd -= relic.cost;
        if (window.voidShardsSyncFdDisplay) window.voidShardsSyncFdDisplay(vs.earnedFd);
        vs.relics.push(key);
        if (key === 'overflow_core') this._voidShardsResizeDice(1);
        if (key === 'fracture_weight') this._voidShardsResizeDice(-1);
        vs.shopPhase = false;
        vs.shopOffers = [];
        vs.reforgeOffers = [];
        vs.relicOffer = null;
        if (window.soundManager) window.soundManager.playSFXPitched('summon_arrival', 0);
        if (window.voidShardsPurchasePoof) window.voidShardsPurchasePoof('#ffcc66');
        this.notifications.push({ text: `&#10022; ${t('msg.main.shards_relic_acquired', { name: relic.label })}`, tick: this.tick, type: 'success' });
        if (this.ui) this.ui._lastArcaneHtml = '';
    }

    voidShardsShopSkip() {
        const vs = this.voidShards;
        if (!vs.shopPhase) return;
        vs.shopPhase = false;
        vs.shopOffers = [];
        vs.reforgeOffers = [];
        vs.relicOffer = null;
        if (this.ui) this.ui._lastArcaneHtml = '';
    }

    _voidShardsEndRun(won) {
        const vs = this.voidShards;
        const failReturn = DICE_CONFIG.failureReturnRate + vs.permanentUpgrades.failure_return * 0.15;
        const reward = won ? vs.earnedFd : Math.floor(vs.earnedFd * failReturn);
        this.resources.add({ fracture_dust: reward });
        vs.active = false;
        vs.runResult = won ? 'win' : 'loss';
        vs.rolling = false;
        vs.shopPhase = false;
        vs.bossIntroPending = false;
        const sm = window.soundManager;
        if (won) {
            if (sm) sm.playSFXPitched('research_complete', 0);
            this.notifications.push({ text: `&#10022; ${t('msg.main.shards_run_won', { n: reward })}`, tick: this.tick, type: 'success' });
        } else {
            if (sm) sm.playSFXPitched('colonist_death', 0);
            this.notifications.push({ text: `&#9670; ${t('msg.main.shards_run_lost', { n: reward })}`, tick: this.tick, type: 'event' });
        }
        if (window.voidShardsRunEndEffect) window.voidShardsRunEndEffect(won);
        if (this.ui) this.ui._lastArcaneHtml = '';
    }

    voidShardsBuyPermUpgrade(key) {
        const vs = this.voidShards;
        if (vs.active) return;
        const upg = DICE_CONFIG.permanentUpgrades.find(u => u.key === key);
        if (!upg) return;
        const level = vs.permanentUpgrades[key] || 0;
        if (level >= upg.maxLevel) return;
        const cost = upg.costs[level];
        if (!this.resources.has({ fracture_dust: cost })) {
            this.notifications.push({ text: t('msg.main.shards_need_fd', { n: cost, name: upg.label }), tick: this.tick, type: 'danger' });
            return;
        }
        this.resources.deduct({ fracture_dust: cost });
        vs.permanentUpgrades[key]++;
        if (window.soundManager) window.soundManager.playSFXPitched('build_complete', 0);
        if (window.voidShardsPurchasePoof) window.voidShardsPurchasePoof('#cc99ff');
        this.notifications.push({ text: `&#10022; ${t('msg.main.shards_perm_upgraded', { name: upg.label, level: vs.permanentUpgrades[key] })}`, tick: this.tick, type: 'success' });
        if (this.ui) this.ui._lastArcaneHtml = '';
    }

    voidShardsSetStartingReforge(dieIndex, presetKey, value) {
        if ((this.voidShards.permanentUpgrades.starting_reforge || 0) < 1) return;
        if (presetKey && presetKey !== 'standard' && !DICE_FACE_SETS[presetKey]) return;
        const idx = Math.max(0, Math.min(DICE_CONFIG.numDice - 1, dieIndex | 0));
        this.voidShardsMeta.startingReforgeDie = idx;
        this.voidShardsMeta.startingReforgePreset = presetKey || null;
        this.voidShardsMeta.startingReforgeValue = value || null;
        const label = (presetKey ? DICE_FACE_SETS[presetKey] : DICE_FACE_SETS.standard)?.label || presetKey;
        this.notifications.push({ text: `&#10022; ${t('msg.main.shards_starting_reforge', { n: idx + 1, name: label })}`, tick: this.tick, type: 'success' });
        if (this.ui) this.ui._lastArcaneHtml = '';
    }

    communeWithVoid() {
        if (this.waves.active) {
            this.notifications.push({ text: t('msg.main.commune_during_wave'), tick: this.tick, type: 'danger' });
            return;
        }
        if (this._voidCommunionAvailable === false) {
            this.notifications.push({ text: t('msg.main.commune_silent'), tick: this.tick, type: 'event' });
            return;
        }
        if (!this.waves.findNexus(this)) {
            this.notifications.push({ text: t('msg.main.need_void_nexus'), tick: this.tick, type: 'danger' });
            return;
        }
        this.events.eventVoidCommunion(this);
        this._voidCommunionAvailable = false;
    }

    showExpeditionSetup(realmKey) {
        const available = this.colonists.filter(c => c.hp > 0 && !c.onExpedition && !c.drafted);
        if (available.length === 0) {
            this.notifications.push({ text: t('msg.main.no_expedition_colonists'), tick: this.tick, type: 'danger' });
            return;
        }
        let html = `<div class="info-row" style="color:#33ccff;font-weight:bold;">${escapeHtml(t('ui.dialog.exp_select_party'))}</div>`;
        html += `<div class="info-row" style="color:#888;">${escapeHtml(t('ui.dialog.exp_choose_colonists'))}</div>`;
        for (const c of available) {
            const weapon = c.weapon ? itemName(c.weapon) : t('ui.dialog.exp_unarmed');
            const row = t('ui.dialog.exp_colonist_row', { name: c.name, weapon, hp: c.hp, max: c.maxHp });
            html += `<div class="info-row"><label><input type="checkbox" class="exp-check" value="${escapeAttr(c.id)}"> ${escapeHtml(row)}</label></div>`;
        }
        const packAnimals = this.entities.filter(a => {
            return a.tamed && a.hp > 0 && !a.onExpedition &&
                a.roles && a.roles.some(r => r.type === 'pack');
        });
        if (packAnimals.length > 0) {
            html += `<div class="info-row" style="color:#bbaa44;margin-top:6px;"><b>${escapeHtml(t('ui.dialog.exp_pack_animals'))}</b></div>`;
            for (const a of packAnimals) {
                const packRole = a.roles.find(r => r.type === 'pack');
                const speedBonus = packRole ? packRole.expeditionSpeedBonus || 0.25 : 0.25;
                html += `<div class="info-row"><label><input type="checkbox" class="exp-pack-check" value="${escapeAttr(a.id)}"> ${escapeHtml(t('ui.dialog.exp_pack_row', { name: entityName(a.type), pct: Math.round(speedBonus * 100) }))}</label></div>`;
            }
        }
        html += `<div class="info-actions"><button onclick="window.game.launchExpedition(${jsArg(realmKey)})" style="background:#1a4466;color:#88ddff;">${escapeHtml(t('ui.dialog.exp_launch'))}</button></div>`;
        this.ui.elements.infoPanel.innerHTML = html;
    }

    showExpeditionSetupInPanel(realmKey, autoMode = false) {
        const available = this.colonists.filter(c => c.hp > 0 && !c.onExpedition && !c.drafted);
        if (available.length === 0) {
            this.notifications.push({ text: t('msg.main.no_expedition_colonists'), tick: this.tick, type: 'danger' });
            return;
        }
        this.ui._arcaneExpSetup = realmKey;
        this.ui._arcaneExpIsAuto = autoMode;
        this.ui._lastArcaneHtml = '';
        this.ui.updateArcanePanel();
    }

    scryRealmFromPanel(realmKey) {
        const hint = this.exploration.scryRealm(this, realmKey);
        if (!hint) {
            this.notifications.push({ text: t('msg.main.no_diviner'), tick: this.tick, type: 'danger' });
            return;
        }
        this.notifications.push({ text: t('msg.main.scried', { title: hint.title }), tick: this.tick, type: 'info' });
        this.ui._lastArcaneHtml = '';
        this.ui.updateArcanePanel();
    }

    triggerRitual(ritualKey) {
        const ritual = RITUALS[ritualKey];
        if (!ritual) return;
        if (!hasRitualAltar(this)) {
            this.notifications.push({ text: t('msg.main.ritual_need_altar'), tick: this.tick, type: 'danger' });
            return;
        }
        const readyAt = this.ritualCooldowns[ritualKey] || 0;
        if (this.tick < readyAt) {
            const ticksPerSec = (1000 / CONFIG.TICK_RATE) * this.speed;
            const remaining = Math.ceil((readyAt - this.tick) / ticksPerSec);
            this.notifications.push({ text: t('msg.main.ritual_cooldown', { name: ritual.name, n: remaining }), tick: this.tick, type: 'warning' });
            return;
        }
        if (!this.resources.has(ritual.cost)) {
            this.notifications.push({ text: t('msg.main.ritual_no_reagents', { name: ritual.name }), tick: this.tick, type: 'danger' });
            return;
        }

        this.resources.deduct(ritual.cost);
        this.ritualCooldowns[ritualKey] = this.tick + ritual.cooldown;

        let result;
        switch (ritual.effect) {
            case 'mass_heal': {
                let healed = 0;
                for (const c of this.colonists) {
                    if (c.hp > 0 && c.hp < c.maxHp) { c.hp = c.maxHp; healed++; }
                }
                result = ref('msg.main.ritual.mass_heal', null, { n: healed });
                break;
            }
            case 'weather_bias': {
                this.divinationModifiers.push({ weatherBias: ritual.weatherBias, expiresAt: this.tick + ritual.duration, casterName: 'Grand Altar' });
                result = ref('msg.main.ritual.weather_bias');
                break;
            }
            case 'raid_ward': {
                if (this.combat) {
                    this.combat.nextRaidTick = Math.max(this.combat.nextRaidTick || this.tick, this.tick) + ritual.raidDelay;
                }
                result = ref('msg.main.ritual.raid_ward');
                break;
            }
            case 'ripen_crops': {
                let ripened = 0;
                for (let y = 0; y < this.map.length; y++) {
                    for (let x = 0; x < this.map[y].length; x++) {
                        const zone = this.map[y][x].zone;
                        if (zone && zone.crop && zone.state === 'growing') {
                            const crop = CROPS[zone.crop];
                            if (crop) {
                                zone.growth = Math.min(crop.growthTicks, (zone.growth || 0) + crop.growthTicks * ritual.growthGain);
                                ripened++;
                            }
                        }
                    }
                }
                result = ref('msg.main.ritual.ripen_crops', null, { n: ripened });
                break;
            }
            default:
                result = ref('msg.main.ritual.default');
        }

        this.eventLog.add(this, { key: 'msg.main.ritual_log', params: { icon: ritual.icon, name: defRef(ritual), result } }, 'event', null);
        this.notifications.push({ text: t('msg.main.ritual_performed', { name: ritual.name }), tick: this.tick, type: 'success' });
        window.soundManager?.playSFXPitched('button_click', 4);
        this.ui.refreshInfoPanel?.();
    }

    // Once per year, when winter arrives, hold a feast if the colony has stored a
    // comfortable food surplus. Consumes some foodstuffs and grants every living
    // colonist a lasting mood buff. Fires at most once per year (guarded by
    // lastFeastYear).
    tryWinterFeast() {
        const year = this.weather.year;
        if (this.lastFeastYear >= year) return;
        const cfg = WINTER_FEAST_CONFIG;
        if (this.resources.getFoodstuffTotal() < cfg.foodThreshold) return;

        this.lastFeastYear = year;
        this.resources.deductFoodstuffs(cfg.foodConsumed);
        let fed = 0;
        for (const c of this.colonists) {
            if (c.hp > 0) { addThought(c, cfg.thought, cfg.moodBonus, cfg.moodDuration, this.tick); fed++; }
        }
        this.eventLog.add(this, { key: 'msg.main.winter_feast_log', params: { n: fed } }, 'event', null);
        this.notifications.push({ text: t('msg.main.winter_feast'), tick: this.tick, type: 'success' });
        this.story.checkMilestone('first_winter_feast', this);
    }

    launchExpeditionFromPanel(realmKey) {
        const panel = this.ui.elements.arcanePanel;
        const checks = panel.querySelectorAll('.exp-check:checked');
        const ids = Array.from(checks).map(cb => parseInt(cb.value));
        if (ids.length === 0) {
            this.notifications.push({ text: t('msg.main.select_one_colonist'), tick: this.tick, type: 'danger' });
            return;
        }
        const packChecks = panel.querySelectorAll('.exp-pack-check:checked');
        const packIds = Array.from(packChecks).map(cb => parseInt(cb.value));
        const warChecks = panel.querySelectorAll('.exp-war-check:checked');
        const warBeastIds = Array.from(warChecks).map(cb => parseInt(cb.value));
        const difficulty = this.ui._expDifficulty || 1;

        const mutatorChecks = panel.querySelectorAll('.exp-mutator:checked');
        const mutators = Array.from(mutatorChecks).map(cb => cb.value);

        const potions = {};
        const potionInputs = panel.querySelectorAll('.exp-potion');
        for (const input of potionInputs) {
            const count = parseInt(input.value) || 0;
            if (count > 0) potions[input.dataset.potion] = count;
        }

        const backRowSet = this.ui._expBackRowIds || new Set();
        const backRowIds = ids.filter(id => backRowSet.has(id));
        const frontRowIds = ids.filter(id => !backRowSet.has(id));
        const formation = { front: frontRowIds, back: backRowIds };

        const options = { mutators, potions, formation, warBeastIds, autoMode: this.ui._arcaneExpIsAuto || false };
        const result = this.exploration.sendExpedition(this, realmKey, ids, packIds, difficulty, options);
        if (result) {
            const key = result.autoMode ? 'msg.main.expedition_launched_auto' : 'msg.main.expedition_launched';
            this.notifications.push({ text: t(key, { realm: result.realmName }), tick: this.tick, type: 'success' });
            this.ui._arcaneExpSetup = null;
            this.ui._arcaneExpIsAuto = false;
            this.ui._lastArcaneHtml = '';
            this.ui._expBackRowIds = new Set();
            this.ui._expVisState = { lastLogLen: 0, effects: [], partyX: 0, ambientParticles: [], shakeFrames: 0, flashFrames: 0, summonLastPos: {} };
            this.ui.updateArcanePanel();
        } else {
            this.notifications.push({ text: t('msg.main.expedition_cannot_launch'), tick: this.tick, type: 'danger' });
        }
    }

    retreatExpedition(expId) {
        // A gathering party has not left yet, so retreating calls it off.
        const wasGathering = this.exploration.expeditions.find(e => e.id === expId)?.status === 'gathering';
        const result = this.exploration.retreatExpedition(this, expId);
        if (result) {
            const text = t(wasGathering ? 'msg.main.expedition_called_off' : 'msg.main.expedition_retreat');
            this.notifications.push({ text, tick: this.tick, type: 'info' });
            this.ui._lastArcaneHtml = '';
            this.ui.updateArcanePanel();
        }
    }

    collectAutoExpedition(expId) {
        const exp = this.exploration.collectAutoExpedition(expId);
        if (exp) {
            this.ui._lastArcaneHtml = '';
            this.ui.updateArcanePanel();
        }
    }

    resolveExpeditionDecision(expId, choiceIndex) {
        this.exploration.resolveDecision(this, expId, choiceIndex);
        this.ui._lastArcaneHtml = '';
        this.ui.updateArcanePanel();
    }

    resolveExpeditionPuzzle(expId, checkIndex) {
        this.exploration.resolvePuzzle(this, expId, checkIndex);
        this.ui._lastArcaneHtml = '';
        this.ui.updateArcanePanel();
    }

    resolveExpeditionNpc(expId, choiceIndex) {
        this.exploration.resolveNpc(this, expId, choiceIndex);
        this.ui._lastArcaneHtml = '';
        this.ui.updateArcanePanel();
    }

    resolveExpeditionTrap(expId, checkIndex) {
        this.exploration.resolveTrap(this, expId, checkIndex);
        this.ui._lastArcaneHtml = '';
        this.ui.updateArcanePanel();
    }

    saveExpeditionPreset() {
        const panel = this.ui.elements.arcanePanel;
        const ids = Array.from(panel.querySelectorAll('.exp-check:checked')).map(cb => parseInt(cb.value));
        if (ids.length === 0) {
            this.notifications.push({ text: t('msg.main.select_colonists_first'), tick: this.tick, type: 'danger' });
            return;
        }
        const nameInput = panel.querySelector('#exp-preset-name');
        const customName = nameInput?.value?.trim();
        const name = customName || t('msg.main.default_preset_name', { n: this.exploration.partyPresets.length + 1 });
        const backRowSet = this.ui._expBackRowIds || new Set();
        const backRowIds = ids.filter(id => backRowSet.has(id));
        const frontRowIds = ids.filter(id => !backRowSet.has(id));

        const potions = {};
        for (const input of panel.querySelectorAll('.exp-potion')) {
            const count = parseInt(input.value) || 0;
            if (count > 0) potions[input.dataset.potion] = count;
        }
        const mutators = Array.from(panel.querySelectorAll('.exp-mutator:checked')).map(cb => cb.value);
        const packAnimalIds = [...panel.querySelectorAll('.exp-pack-check:checked')].map(cb => parseInt(cb.value));
        const warBeastIds = [...panel.querySelectorAll('.exp-war-check:checked')].map(cb => parseInt(cb.value));

        this.exploration.savePartyPreset(name, ids, { front: frontRowIds, back: backRowIds }, potions, mutators, packAnimalIds, warBeastIds);
        this.notifications.push({ text: t('msg.main.preset_saved', { name }), tick: this.tick, type: 'success' });
        this.ui._lastArcaneHtml = '';
        this.ui.updateArcanePanel();
    }

    deleteExpeditionPreset(name) {
        this.exploration.deletePartyPreset(name);
        this.ui._lastArcaneHtml = '';
        this.ui.updateArcanePanel();
    }

    loadExpeditionPreset(name) {
        const preset = this.exploration.loadPartyPreset(name);
        if (!preset) return;
        const panel = this.ui.elements.arcanePanel;
        panel.querySelectorAll('.exp-check').forEach(cb => {
            cb.checked = preset.colonistIds.includes(parseInt(cb.value));
        });
        this.ui._expBackRowIds = new Set(preset.formation?.back || []);
        this.ui._expPresetPotions = preset.potions || {};
        this.ui._expPresetMutators = preset.mutators || [];
        this.ui._lastArcaneHtml = '';
        this.ui.updateArcanePanel();
        panel.querySelectorAll('.exp-pack-check').forEach(cb => {
            cb.checked = (preset.packAnimalIds || []).includes(parseInt(cb.value));
        });
        panel.querySelectorAll('.exp-war-check').forEach(cb => {
            cb.checked = (preset.warBeastIds || []).includes(parseInt(cb.value));
        });
        this.ui._setupExpCheckboxLimits();
    }

    launchExpedition(realmKey) {
        const checks = this.ui.elements.infoPanel.querySelectorAll('.exp-check:checked');
        const ids = Array.from(checks).map(cb => parseInt(cb.value));
        if (ids.length === 0) {
            this.notifications.push({ text: t('msg.main.select_one_colonist'), tick: this.tick, type: 'danger' });
            return;
        }
        const packChecks = this.ui.elements.infoPanel.querySelectorAll('.exp-pack-check:checked');
        const packIds = Array.from(packChecks).map(cb => parseInt(cb.value));
        const result = this.exploration.sendExpedition(this, realmKey, ids, packIds);
        if (result) {
            this.notifications.push({ text: t('msg.main.expedition_launched', { realm: result.realmName }), tick: this.tick, type: 'success' });
            this.ui._viewingRiftGate = true;
            this.ui._viewingColonistId = null;
        } else {
            this.notifications.push({ text: t('msg.main.expedition_cannot_launch'), tick: this.tick, type: 'danger' });
        }
    }

    toggleEquipmentSlotVisibility(colonistId, slot) {
        const c = this.colonists.find(x => x.id === colonistId);
        if (!c) return;
        c.hiddenEquipmentSlots = c.hiddenEquipmentSlots || {};
        if (c.hiddenEquipmentSlots[slot]) {
            delete c.hiddenEquipmentSlots[slot];
        } else {
            c.hiddenEquipmentSlots[slot] = true;
        }
        this.skinManager.invalidateComposite(colonistId);
    }

    equipArmor(colonistId, index) { this._equipItem(colonistId, index, 'armor', 'armors', 'addArmor'); }
    unequipArmor(colonistId) { this._unequipItem(colonistId, 'armor', 'addArmor', 'armor'); }
    equipHelmet(colonistId, index) { this._equipItem(colonistId, index, 'helmet', 'helmets', 'addHelmet'); }
    unequipHelmet(colonistId) { this._unequipItem(colonistId, 'helmet', 'addHelmet', 'helmet'); }
    discardWeapon(index) { this._discardItem(index, 'weapons'); }
    discardArmor(index) { this._discardItem(index, 'armors'); }
    discardHelmet(index) { this._discardItem(index, 'helmets'); }
    discardTool(index) { this._discardItem(index, 'tools'); }
    enchantWeapon(index) { this._enchantItem(index, 'weapons'); }
    enchantArmor(index) { this._enchantItem(index, 'armors'); }
    enchantHelmet(index) { this._enchantItem(index, 'helmets'); }
    enchantClothes(index) { this._enchantItem(index, 'clothes'); }
    enchantTool(index) { this._enchantItem(index, 'tools'); }
    equipClothes(colonistId, index) { this._equipItem(colonistId, index, 'clothes', 'clothes', 'addClothes'); }
    unequipClothes(colonistId) { this._unequipItem(colonistId, 'clothes', 'addClothes', 'clothes'); }
    discardClothes(index) { this._discardItem(index, 'clothes'); }
    equipTool(colonistId, index) { this._equipItem(colonistId, index, 'tool', 'tools', 'addTool'); }
    unequipTool(colonistId) { this._unequipItem(colonistId, 'tool', 'addTool', 'tool'); }
    equipTrinket(colonistId, index) { this._equipItem(colonistId, index, 'trinket', 'trinkets', 'addTrinket'); }
    unequipTrinket(colonistId) { this._unequipItem(colonistId, 'trinket', 'addTrinket', 'trinket'); }
    equipBoots(colonistId, index) { this._equipItem(colonistId, index, 'boots', 'boots', 'addBoots'); }
    unequipBoots(colonistId) { this._unequipItem(colonistId, 'boots', 'addBoots', 'boots'); }

    // Walk slot priority and equip the first available item from inventory.
    // Used by the recording-mode G hotkey to layer gear onto a colonist one piece at a time.
    autoEquipNextItem(colonistId) {
        const c = this.getColonist(colonistId);
        if (!c) return false;
        const slots = [
            { slot: 'helmet',  list: 'helmets',  fn: (i) => this.equipHelmet(colonistId, i) },
            { slot: 'armor',   list: 'armors',   fn: (i) => this.equipArmor(colonistId, i) },
            { slot: 'clothes', list: 'clothes',  fn: (i) => this.equipClothes(colonistId, i) },
            { slot: 'weapon',  list: 'weapons',  fn: (i) => this.equipWeapon(colonistId, i) },
            { slot: 'boots',   list: 'boots',    fn: (i) => this.equipBoots(colonistId, i) },
            { slot: 'trinket', list: 'trinkets', fn: (i) => this.equipTrinket(colonistId, i) },
            { slot: 'tool',    list: 'tools',    fn: (i) => this.equipTool(colonistId, i) },
        ];
        for (const { slot, list, fn } of slots) {
            if (c[slot]) continue;
            if (this.resources[list] && this.resources[list].length > 0) {
                fn(0);
                return true;
            }
        }
        this.notifications.push({ text: t('msg.main.no_gear_to_equip'), tick: this.tick, type: 'info' });
        return false;
    }

    equipTome(colonistId, index) {
        const c = this.getColonist(colonistId);
        if (!c) return;
        const tome = this.resources.takeTome(index);
        if (!tome) return;
        if (c.equippedTome) this.resources.addTome({ ...SPELL_TOMES[c.equippedTome], key: c.equippedTome });
        c.equippedTome = tome.key;
        this.notifications.push({ text: t('msg.main.tome_studying', { name: c.name, tome: itemName(tome) }), tick: this.tick, type: 'success' });
        this.ui.showColonistInfo(c);
    }

    unequipTome(colonistId) {
        const c = this.getColonist(colonistId);
        if (!c || !c.equippedTome) return;
        this.resources.addTome({ ...SPELL_TOMES[c.equippedTome], key: c.equippedTome });
        c.equippedTome = null;
        this.notifications.push({ text: t('msg.main.tome_stopped', { name: c.name }), tick: this.tick, type: 'success' });
        this.ui.showColonistInfo(c);
    }

    useConsumable(index) {
        const item = this.resources.takeConsumable(index);
        if (!item) return;
        this.useConsumableItem(item.key);
    }

    useConsumableItem(itemKey) {
        if (itemKey === 'crystal_capacitor') {
            this.manaCrystalBonus = (this.manaCrystalBonus || 0) + 1;
            const reservoirBonus = this.research.isResearched('mana_reservoir') ? 3 : 0;
            const newLimit = 4 + this.manaCrystalBonus + reservoirBonus;
            this.notifications.push({ text: t('msg.main.capacitor_used', { n: newLimit }), tick: this.tick, type: 'success' });
            this.eventLog.add(this, { key: 'msg.main.capacitor_used_log', params: { n: newLimit } }, 'event', null);
        }
    }

    startSpellTargeting(colonistId, spellKey) {
        this.input.startSpellTargeting(colonistId, spellKey);
    }

    toggleSpell(colonistId, spellKey) {
        const c = this.getColonist(colonistId);
        if (!c) return;
        if (!c.disabledSpells) c.disabledSpells = [];
        const idx = c.disabledSpells.indexOf(spellKey);
        if (idx >= 0) {
            c.disabledSpells.splice(idx, 1);
        } else {
            c.disabledSpells.push(spellKey);
        }
        this.ui.showColonistInfo(c);
    }

    castTargetedSpell(colonist, spell, pos) {
        switch (spell.effect) {
            case 'teleport': {
                teleportEntity(colonist, pos.x, pos.y);
                colonist.path = [];
                this.combatEffects.push({ x: pos.x, y: pos.y, char: COMBAT_VISUALS.spellTeleportChar, color: COMBAT_VISUALS.spellTeleportColor, ttl: 3 });
                window.soundManager?.playSFXAt('spell_teleport', pos.x, pos.y);
                this.notifications.push({ text: t('msg.main.spell_warped', { name: colonist.name }), tick: this.tick, type: 'success' });
                break;
            }
            case 'boost_crops': {
                let boosted = 0;
                for (let dy = -spell.radius; dy <= spell.radius; dy++) {
                    for (let dx = -spell.radius; dx <= spell.radius; dx++) {
                        const tx = pos.x + dx;
                        const ty = pos.y + dy;
                        if (tx < 0 || ty < 0 || tx >= CONFIG.MAP_WIDTH || ty >= CONFIG.MAP_HEIGHT) continue;
                        const tile = this.map[ty][tx];
                        if (tile.zone && tile.zone.state === 'growing') {
                            if (!tile.zone._growthBoost) tile.zone._growthBoost = { mult: 1, expiresAt: 0 };
                            tile.zone._growthBoost.mult = spell.growthMult;
                            tile.zone._growthBoost.expiresAt = this.tick + spell.duration;
                            boosted++;
                        }
                        this.combatEffects.push({ x: tx, y: ty, char: COMBAT_VISUALS.spellGrowthChar, color: COMBAT_VISUALS.spellGrowthColor, ttl: 4 });
                        if (Math.random() < 0.5) {
                            spawnParticle(this, {
                                x: tx + 0.3 + Math.random() * 0.4,
                                y: ty + 0.3 + Math.random() * 0.4,
                                vx: (Math.random() - 0.5) * 0.08,
                                vy: -0.1 - Math.random() * 0.1,
                                decay: 0.04,
                                color: Math.random() < 0.5 ? '#44ff44' : '#88ff88',
                                size: 2 + Math.random() * 2,
                                alpha: 0.8,
                                shape: 'square',
                            });
                        }
                    }
                }
                window.soundManager?.playSFXAt('spell_growth', pos.x, pos.y);
                this.notifications.push({ text: tp('msg.main.spell_boosted_crops', boosted, { name: colonist.name, spell: spell.name }), tick: this.tick, type: 'success' });
                break;
            }
            case 'terraform': {
                let changed = 0;
                for (let dy = -spell.radius; dy <= spell.radius; dy++) {
                    for (let dx = -spell.radius; dx <= spell.radius; dx++) {
                        const tx = pos.x + dx;
                        const ty = pos.y + dy;
                        if (tx < 0 || ty < 0 || tx >= CONFIG.MAP_WIDTH || ty >= CONFIG.MAP_HEIGHT) continue;
                        const tile = this.map[ty][tx];
                        const plant = PLANT_STRUCTURES.has(tile.structure);
                        if (tile.terrain !== spell.targetTerrain && (!tile.structure || plant)) {
                            if (plant) {
                                this.mapIndex?.removeStructure(tx, ty, tile.structure);
                                tile.structure = null;
                            }
                            tile.terrain = spell.targetTerrain;
                            tile.resource = null;
                            tile.passable = true;
                            changed++;
                        }
                        this.combatEffects.push({ x: tx, y: ty, char: COMBAT_VISUALS.spellTerraformChar, color: COMBAT_VISUALS.spellTerraformColor, ttl: 4 });
                    }
                }
                if (changed > 0) {
                    if (this.minimap) this.minimap.markTerrainDirty();
                    if (this.renderer) this.renderer.markTerrainDirty();
                }
                window.soundManager?.playSFXAt('spell_terraform', pos.x, pos.y);
                this.notifications.push({ text: tp('msg.main.spell_transformed_tiles', changed, { name: colonist.name, spell: spell.name }), tick: this.tick, type: 'success' });
                break;
            }
            case 'finish_construction': {
                // Stone Shape: instantly complete the nearest pending build task within
                // range. Reuses completeTask for the tile change + queue cleanup, then
                // restores the caster's own task pointers (completeTask resets them).
                const savedTaskId = colonist.currentTaskId;
                const savedState = colonist.state;
                const savedProgress = colonist.workProgress;
                let best = null, bestDist = Infinity;
                for (const t of this.taskQueue.tasks) {
                    if (t.type !== 'build') continue;
                    const d = manhattanDist(pos.x, pos.y, t.x, t.y);
                    if (d <= (spell.range || 12) && d < bestDist) { bestDist = d; best = t; }
                }
                if (best) {
                    // completeTask emits the buildComplete visual and grants the caster
                    // building XP. It also nulls the caster's task pointers, so save/restore.
                    completeTask(colonist, best, this);
                    colonist.currentTaskId = savedTaskId;
                    colonist.state = savedState;
                    colonist.workProgress = savedProgress;
                    this.notifications.push({ text: t('msg.main.stone_shaped', { name: colonist.name }), tick: this.tick, type: 'success' });
                } else {
                    this.notifications.push({ text: t('msg.main.no_construction_in_range', { spell: spell.name }), tick: this.tick, type: 'warning' });
                }
                break;
            }
            case 'ripen_crops': {
                // Verdant Bloom: instantly ripen growing crops in the target area whose
                // growth is at least ripenThreshold of the way to maturity.
                let ripened = 0;
                for (let dy = -spell.radius; dy <= spell.radius; dy++) {
                    for (let dx = -spell.radius; dx <= spell.radius; dx++) {
                        const tx = pos.x + dx;
                        const ty = pos.y + dy;
                        if (tx < 0 || ty < 0 || tx >= CONFIG.MAP_WIDTH || ty >= CONFIG.MAP_HEIGHT) continue;
                        const tile = this.map[ty][tx];
                        if (tile.zone && tile.zone.state === 'growing') {
                            const crop = CROPS[tile.zone.crop];
                            if (!crop) continue;
                            if (tile.zone.growth >= crop.growthTicks * (spell.ripenThreshold || 0.5)) {
                                tile.zone.growth = crop.growthTicks;
                                tile.zone.state = 'ready';
                                if (!this.taskQueue.hasTaskTypeAt(tx, ty, 'harvest')) {
                                    this.taskQueue.add({ type: 'harvest', skillRequired: 'farming', x: tx, y: ty, workAmount: WORK_CONFIG.harvestWork });
                                }
                                ripened++;
                            }
                            this.combatEffects.push({ x: tx, y: ty, char: COMBAT_VISUALS.spellGrowthChar, color: COMBAT_VISUALS.spellGrowthColor, ttl: 4 });
                            if (Math.random() < 0.5) {
                                spawnParticle(this, {
                                    x: tx + 0.3 + Math.random() * 0.4,
                                    y: ty + 0.3 + Math.random() * 0.4,
                                    vx: (Math.random() - 0.5) * 0.08,
                                    vy: -0.1 - Math.random() * 0.1,
                                    decay: 0.04,
                                    color: Math.random() < 0.5 ? '#44ff44' : '#88ff88',
                                    size: 2 + Math.random() * 2,
                                    alpha: 0.8,
                                    shape: 'square',
                                });
                            }
                        }
                    }
                }
                window.soundManager?.playSFXAt('spell_growth', pos.x, pos.y);
                this.notifications.push({ text: tp('msg.main.spell_ripened_crops', ripened, { name: colonist.name, spell: spell.name }), tick: this.tick, type: 'success' });
                break;
            }
        }
        // Render latch for the per-school cast animation (js/ui/entity-animation.js).
        colonist._lastCastTick = this.tick;
        colonist._lastCastSchool = spell.school;
        // Face the cast target so the evocation thrust/recoil lean the right way.
        if (pos && (pos.x !== colonist.x || pos.y !== colonist.y)) {
            colonist._lastAttackDir = { dx: Math.sign(pos.x - colonist.x), dy: Math.sign(pos.y - colonist.y) };
        }
        this.combatEffects.push({
            x: colonist.x, y: colonist.y,
            char: COMBAT_VISUALS.spellCastChar,
            color: spell.projectileColor || COMBAT_VISUALS.spellCastColor,
            ttl: 2,
        });
        this.overlays.push({
            type: 'glow',
            x: colonist.x, y: colonist.y,
            color: spell.projectileColor || COMBAT_VISUALS.spellCastColor,
            radius: 1.2, alpha: 0.35, ttl: 3,
        });
        grantCastXp(colonist, spell, this);
        addThought(colonist, 'cast_spell', 3, 80, this.tick);
        this.story.checkMilestone('first_spell_cast', this);
    }

    discardTrinket(index) { this._discardItem(index, 'trinkets'); }
    discardBoots(index) { this._discardItem(index, 'boots'); }
    enchantBoots(index) { this._enchantItem(index, 'boots'); }

    cycleColonist(dir) {
        const alive = this.colonists.filter(c => c.hp > 0);
        if (alive.length === 0) return;
        const currentIdx = this.selectedColonist ? alive.indexOf(this.selectedColonist) : -1;
        const next = (currentIdx + dir + alive.length) % alive.length;
        this.selectColonistById(alive[next].id);
    }

    // Select and center the next idle (undrafted, unassigned) colonist after
    // the current selection, wrapping around. Used by the "next idle" hotkey.
    cycleIdleColonist() {
        const alive = this.colonists.filter(c => c.hp > 0);
        const isIdle = (c) => !c.drafted && !c.currentTaskId && c.state !== 'working';
        const idle = alive.filter(isIdle);
        if (idle.length === 0) {
            this.notifications.push({ text: t('msg.main.no_idle_colonists'), tick: this.tick, type: 'event' });
            return;
        }
        const startIdx = this.selectedColonist ? alive.indexOf(this.selectedColonist) : -1;
        // Scan forward from the current selection for the next idle colonist.
        for (let i = 1; i <= alive.length; i++) {
            const c = alive[(startIdx + i + alive.length) % alive.length];
            if (isIdle(c)) { this.selectColonistById(c.id); return; }
        }
    }

    draftAll() {
        for (const c of this.colonists) {
            if (c.hp > 0 && !c.golem && !c.drafted) this.toggleDraft(c.id);
        }
    }

    undraftAll() {
        for (const c of this.colonists) {
            if (c.hp > 0 && !c.golem && c.drafted) this.toggleDraft(c.id);
        }
    }

    copyPriorities(toId, fromId) {
        const to = this.getColonist(toId);
        const from = this.getColonist(fromId);
        if (!to || !from) return;
        to.priorities = { ...from.priorities };
        this.notifications.push({ text: t('msg.main.priorities_copied', { name: to.name, from: from.name }), tick: this.tick, type: 'success' });
        this.ui.showColonistInfo(to);
    }

    rallyDrafted(x, y) {
        for (const c of this.colonists) {
            if (c.hp > 0 && c.drafted) {
                c.draftTarget = { x, y };
                c.draftBreakTarget = null;
                c.draftInteractTarget = null;
            }
        }
        this.notifications.push({ text: t('msg.main.rally_point_set', { x, y }), tick: this.tick, type: 'success' });
    }

    autoEquipBest(colonistId) {
        const c = this.getColonist(colonistId);
        if (!c) return;
        if (this.resources.weapons.length > 0) {
            const weaponDps = w => w.damage / (w.attackCooldown || COLONIST_CONFIG.baseAttackCooldown);
            this.resources.weapons.sort((a, b) => weaponDps(b) - weaponDps(a));
            if (!c.weapon || weaponDps(this.resources.weapons[0]) > weaponDps(c.weapon)) {
                this.equipWeapon(colonistId, 0);
            }
        }
        if (this.resources.armors.length > 0) {
            this.resources.armors.sort((a, b) => b.damageReduction - a.damageReduction);
            if (!c.armor || this.resources.armors[0].damageReduction > c.armor.damageReduction) {
                this.equipArmor(colonistId, 0);
            }
        }
        if (this.resources.helmets.length > 0) {
            this.resources.helmets.sort((a, b) => b.damageReduction - a.damageReduction);
            if (!c.helmet || this.resources.helmets[0].damageReduction > c.helmet.damageReduction) {
                this.equipHelmet(colonistId, 0);
            }
        }
        if (this.resources.clothes.length > 0) {
            this.resources.clothes.sort((a, b) => (b.tier || 0) - (a.tier || 0));
            if (!c.clothes || (this.resources.clothes[0].tier || 0) > (c.clothes.tier || 0)) {
                this.equipClothes(colonistId, 0);
            }
        }
        // Tools: only upgrade if the colonist already has one equipped, and only swap for a
        // higher-tier item of the same key (e.g. iron_hammer -> runic_hammer). Never auto-equip
        // a tool onto an empty slot since tool choice is always a player decision.
        if (c.tool && this.resources.tools.length > 0) {
            const sameTool = this.resources.tools
                .map((t, i) => ({ t, i }))
                .filter(({ t }) => t.key === c.tool.key && (t.tier || 0) > (c.tool.tier || 0));
            if (sameTool.length > 0) {
                sameTool.sort((a, b) => (b.t.tier || 0) - (a.t.tier || 0));
                this.equipTool(colonistId, sameTool[0].i);
            }
        }
        if (this.resources.boots.length > 0) {
            const bootScore = b => (b.moveSpeedBonus || 0) * 2 + (b.damageReduction || 0) * 10 + (b.tier || 0) * 0.1;
            this.resources.boots.sort((a, b) => bootScore(b) - bootScore(a));
            if (!c.boots || bootScore(this.resources.boots[0]) > bootScore(c.boots)) {
                this.equipBoots(colonistId, 0);
            }
        }
        // Trinkets are never auto-equipped; they are always a player decision.
        this.ui.showColonistInfo(c);
    }

    tameWildAnimal(animalId) {
        designateTame(this, animalId);
    }

    reassignAnimalPen(animalId) {
        this.input.startPenReassignTargeting(animalId);
    }

    rebondAnimal(animalId, colonistId) {
        const animal = this.entities.find(e => e.id === animalId && e.tamed);
        if (!animal) return;
        const colonist = this.colonists.find(c => c.id === colonistId && c.hp > 0);
        if (!colonist) return;
        animal.bondedColonistId = colonistId;
        if (animal._path) animal._path = null;
        if (animal._pathTarget) animal._pathTarget = null;
        const animalLabel = animal.name || entityName(animal.type);
        this.notifications.push({ text: t('msg.main.animal_defends', { animal: animalLabel, name: colonist.name }), tick: this.tick, type: 'success' });
    }

    rebondPet(animalId, colonistId) {
        const animal = this.entities.find(e => e.id === animalId && e.tamed && e.isPet);
        if (!animal) return;
        const colonist = this.colonists.find(c => c.id === colonistId && c.hp > 0);
        if (!colonist) return;
        const existing = this.entities.filter(
            e => e.tamed && e.isPet && e.bondedColonistId === colonistId && e.id !== animalId
        ).length;
        const maxPets = this.research.isResearched('pack_binding') ? 2 : 1;
        if (existing >= maxPets) {
            const msg = existing >= 2
                ? t('msg.main.pet_limit', { name: colonist.name, n: 2 })
                : t('msg.main.pet_needs_research');
            this.notifications.push({ text: msg, tick: this.tick, type: 'warning' });
            return;
        }
        animal.bondedColonistId = colonistId;
        if (animal._path) animal._path = null;
        if (animal._pathTarget) animal._pathTarget = null;
        const label = animal.name || entityName(animal.type);
        this.notifications.push({ text: t('msg.main.pet_bonded', { animal: label, name: colonist.name }), tick: this.tick, type: 'success' });
    }

    directAssignAnimalPen(animalId, x, y) {
        const animal = this.entities.find(e => e.id === animalId && e.tamed);
        if (!animal) return;
        animal.penX = x;
        animal.penY = y;
        // Cancel any existing feed or relocate tasks for this animal.
        // Iterate a copy: remove() splices the live task array.
        for (const t of [...this.taskQueue.getAll()]) {
            if ((t.type === 'feed_animal' || t.type === 'relocate_animal') && t.targetAnimalId === animalId) {
                this.taskQueue.remove(t.id);
            }
        }
        if (animal._feedTaskQueued !== undefined) animal._feedTaskQueued = false;
        animal._relocateTaskQueued = false;
        const animalLabel = animal.name || entityName(animal.type);
        this.notifications.push({ text: t('msg.main.pen_reassigned', { animal: animalLabel }), tick: this.tick, type: 'success' });
        this.taskQueue.add({
            type: 'relocate_animal',
            skillRequired: 'animals',
            x: animal.x,
            y: animal.y,
            penX: x,
            penY: y,
            workAmount: 8,
            targetAnimalId: animalId,
        });
        animal._relocateTaskQueued = true;
    }

    renameAnimal(animalId, newName) {
        const animal = this.entities.find(e => e.id === animalId && e.tamed);
        if (!animal) return;
        animal.name = (typeof newName === 'string' ? newName.trim() : '') || null;
    }

    releaseAnimalToWild(animalId) {
        const animal = this.entities.find(e => e.id === animalId && e.tamed);
        if (!animal) return;
        // Iterate a copy: remove() splices the live task array.
        for (const t of [...this.taskQueue.getAll()]) {
            if ((t.type === 'feed_animal' || t.type === 'relocate_animal') && t.targetAnimalId === animalId) {
                this.taskQueue.remove(t.id);
            }
        }
        releaseAnimal(animal, this);
    }

    centerOnAnimal(animalId) {
        const animal = this.entities.find(e => e.id === animalId && e.tamed);
        if (!animal) return;
        this.ui.toggleInventoryPanel();
        this.camera.centerOn(animal.x, animal.y);
    }

    craftGolem(golemType) {
        if (!this.research.isResearched('golem_craft')) return;
        const def = GOLEM_TYPES[golemType];
        if (!def) return;
        if (!this.resources.has(def.cost)) {
            this.notifications.push({ text: t('msg.main.golem_no_resources'), tick: this.tick, type: 'warning' });
            return;
        }
        this.resources.deduct(def.cost);
        const forge = this.findBuilding('golem_forge');
        const x = forge ? forge.x : this.colonists[0]?.x || 128;
        const y = forge ? forge.y : this.colonists[0]?.y || 128;
        const golem = createGolem(golemType, x, y);
        this.addColonist(golem);
        this.notifications.push({ text: t('msg.main.golem_animated', { name: def.name }), tick: this.tick, type: 'success' });
        this.eventLog.add(this, { key: 'msg.main.golem_crafted_log', params: { name: defRef(def) } }, 'success', { type: 'position', x, y });
        this.combatEffects.push({ x, y, char: COMBAT_VISUALS.golemActivateChar, color: COMBAT_VISUALS.golemActivateColor, ttl: COMBAT_VISUALS.golemActivateTtl });
        window.soundManager?.playSFXAt('golem_activate', x, y);
    }

    findBuilding(type) {
        return this.mapIndex.findFirst(type);
    }

    logEvent(text, type, linkedEntity) {
        this.eventLog.add(this, text, type, linkedEntity);
    }

    jumpToEntity(entityType, entityId) {
        if (entityType === 'colonist') {
            const c = this.getColonist(entityId);
            if (c) {
                this.camera.centerOn(c.x, c.y);
                this.selectedColonist = c;
                this.ui.showColonistInfo(c);
            }
        } else if (entityType === 'position') {
            this.camera.centerOn(entityId.x, entityId.y);
        }
    }

    // Persists global player preferences only. Per-colony settings live in the save.
    saveSettingsToStorage() {
        try {
            const stored = JSON.parse(localStorage.getItem('colony_settings') || '{}') || {};
            const out = {};
            for (const [key, value] of Object.entries(this.settings)) {
                if (!_NON_GLOBAL_SETTING_KEYS.includes(key)) out[key] = value;
            }
            if (stored.tutorialLevel !== undefined) out.tutorialLevel = stored.tutorialLevel;
            if (stored.showTutorial !== undefined) out.showTutorial = stored.showTutorial;
            localStorage.setItem('colony_settings', JSON.stringify(out));
        } catch (e) {}
    }

    // Patch the ground bake for tiles whose look changed. Falls back to a full
    // re-bake when the renderer has no per-tile path or the change is large
    // (a season turning over), where one bake is cheaper than many patches.
    _markTilesDirty(tiles) {
        if (!tiles || tiles.length === 0) return;
        if (this.minimap) this.minimap.markTerrainDirty();
        const r = this.renderer;
        if (!r) return;
        if (typeof r.markTileDirty !== 'function' || tiles.length > 512) {
            r.markTerrainDirty();
            return;
        }
        for (const t of tiles) r.markTileDirty(t.x, t.y);
    }

    // Clears run-time state that must not survive a load into this Game:
    // game-over latch, autosave clock, selection/follow, in-flight effects and
    // UI view state. Called after every successful load and on new game.
    _resetTransientState() {
        this._gameOver = false;
        this._lastAutoSaveTick = this.tick;
        this.accumulator = 0;
        this.selectedColonist = null;
        this.selectedColonists = [];
        this.followingColonist = null;
        this.projectiles = [];
        this.combatEffects = [];
        this.overlays = [];
        this.worldParticles = [];
        this.alertRipple = null;
        // Notices the save loader queued (e.g. a migration the player should know about).
        this.notifications = this._loadNotices || [];
        this._loadNotices = null;
        this.activeComplexStructures = [];
        this.roomQualities = {};
        this.workshopQualities = {};
        this.townHallQualities = {};
        this._prevRoomGrid = null;
        this._prevRoomQualities = null;
        this._recipeCacheVersion++;
        this._uiDirty = true;
        this.ui?.onGameLoaded?.();
    }

    // Detach this Game from the page so a discarded instance (return to menu,
    // failed load) stops running and stops reacting to input.
    destroy() {
        cancelAnimationFrame(this._rafId);
        this._rafId = null;
        this.gameLoop = () => {};
        if (this._onVisibilityChange) document.removeEventListener('visibilitychange', this._onVisibilityChange);
        if (this._onWindowBlur) window.removeEventListener('blur', this._onWindowBlur);
        if (this._onPageHide) window.removeEventListener('pagehide', this._onPageHide);
        this._wakeLock?.release().catch(() => {});
        this._wakeLock = null;
        if (this.input) {
            if (typeof this.input.destroy === 'function') {
                this.input.destroy();
            } else {
                // input.js binds document key listeners as arrows calling these
                // methods, so stubbing them silences the stale instance.
                this.input.onKeyDown = () => {};
                this.input.onKeyUp = () => {};
            }
        }
        this.ui?.destroy?.();
        // The footer #minimap canvas persists across games, so its listeners must go.
        this.minimap?.destroy?.();
        if (window.game === this) window.game = null;
    }

    // Rebind a single action to a new key. Overrides are stored per-action in
    // settings.keyBindings (full key list), persisted, and re-applied live.
    // `key` may be a single key or the action's full key list (primary first), so
    // callers that edit one key can keep the secondary ones.
    setKeyBinding(action, key) {
        if (!this.settings.keyBindings) this.settings.keyBindings = {};
        const keys = (Array.isArray(key) ? key : [key]).filter(k => typeof k === 'string' && k).map(k => k.toLowerCase());
        if (keys.length === 0) return;
        this.settings.keyBindings[action] = [...new Set(keys)];
        this.saveSettingsToStorage();
        this.input.applyKeyBindings();
        this.ui.updateSettingsPanel();
    }

    // Reset all non-keybinding settings to their defaults, re-apply the live DOM
    // effects, and re-render the panel. Keybindings have their own reset button
    // on the Controls tab, so they are intentionally preserved here.
    resetAllSettings() {
        const keep = this.settings.keyBindings || {};
        const craftTargets = this.settings.craftTargets || {};
        const potionAutoUse = this.settings.potionAutoUse || {};
        Object.assign(this.settings, {
            autoPauseHostile: true, warnWeakRaids: true, autoPauseEvent: true, autoPauseCaravan: false, pauseOnDeath: true, pauseOnLowHealth: true, pauseOnResearch: true,
            uiFontScale: 1, uiFontAuto: true, autoCookTarget: 0, showOverlays: true, showNightLighting: true,
            showWeatherParticles: true, particleDensity: 100, showColonistNames: 'selected', showMinimap: true, showFps: false,
            autoSaveInterval: 24, demoMode: false, darkenOnPause: true, toolbarMode: 'auto',
            largeClickTargets: false, pauseOnFocusLoss: true, enableScreenShake: true, colorblindMode: 'none',
            notificationDuration: 100, showDamageFlash: true, showCombatParticles: true, showProjectiles: true,
            showEquipmentOverlays: true, showProgressBars: true, showPortalPath: true, showBreathing: true, showWalkSway: true, showAttackSwing: true, showActionAnimations: true, showTreeSway: true, showTerrainDetail: true, showExpeditionExtras: true, reduceMotion: false, layoutMode: 'auto',
            musicVolume: 50, sfxVolume: 50, temperatureUnit: 'F', ditherDistance: 'light',
            ditherQuality: 'medium', showColonistHighlight: false, showTutorial: true, showTutorialArrows: true, showObjectives: true,
            enableFullscreen: false, keepScreenAwake: false, haptics: true,
        });
        this.settings.keyBindings = keep;
        this.settings.craftTargets = craftTargets;
        this.settings.potionAutoUse = potionAutoUse;
        if (_isMobileApp || isTouchUI()) Object.assign(this.settings, TOUCH_FIRST_RUN_SETTINGS);
        this._syncWakeLock();
        this.saveSettingsToStorage();
        // Re-apply live effects that have side effects beyond the settings object.
        _setFullscreen(false);
        applyUIFontSetting(this.settings);
        if (window.soundManager) { window.soundManager.setMusicVolume(50); window.soundManager.setSFXVolume(50); }
        document.getElementById('game')?.classList.toggle('paused', this.paused && this.settings.darkenOnPause);
        document.getElementById('game-container')?.classList.toggle('large-targets', !!this.settings.largeClickTargets);
        document.getElementById('game-container')?.setAttribute('data-colorblind', 'none');
        const mm = document.getElementById('minimap-container'); if (mm) mm.style.display = '';
        const tb = document.getElementById('touch-toolbar'); if (tb) tb.style.display = '';
        this.renderer?.skinManager?._compositeCache.clear();
        this.setLayoutMode('auto');
        this.ui.updateTutorialNote(this);
        this.ui.updateSettingsPanel();
    }

    // Revert a single action to its DEFAULT_KEYMAP value.
    resetKeyBinding(action) {
        if (this.settings.keyBindings) delete this.settings.keyBindings[action];
        this.saveSettingsToStorage();
        this.input.applyKeyBindings();
        this.ui.updateSettingsPanel();
    }

    // Clear all custom bindings, reverting to DEFAULT_KEYMAP.
    resetKeyBindings() {
        this.settings.keyBindings = {};
        this.saveSettingsToStorage();
        this.input.applyKeyBindings();
        this.ui.updateSettingsPanel();
    }

    _notifySaveFailed(e) {
        console.error('Save failed:', e);
        this.notifications.push({ text: t('msg.main.save_failed', { error: e?.message || e }), tick: this.tick, type: 'danger' });
    }

    async save() {
        const slot = this.settings.primarySaveSlot;
        if (!slot) {
            this.notifications.push({ text: t('msg.main.no_save_slot'), tick: this.tick, type: 'warning' });
            return false;
        }
        try {
            await saveToSlot(this, slot);
        } catch (e) {
            this._notifySaveFailed(e);
            return false;
        }
        this.notifications.push({ text: t('msg.main.game_saved'), tick: this.tick, type: 'success' });
        this.saveSettingsToStorage();
        return true;
    }

    async saveToSlot(slotKey, opts = {}) {
        try {
            await saveToSlot(this, slotKey, opts);
        } catch (e) {
            this._notifySaveFailed(e);
            return false;
        }
        this.settings.primarySaveSlot = slotKey;
        this.saveSettingsToStorage();
        this.notifications.push({ text: t('msg.main.saved'), tick: this.tick, type: 'success' });
        return true;
    }

    async loadFromSlot(slotKey) {
        if (await loadFromSlot(this, slotKey)) {
            this._resetTransientState();
            this.settings.primarySaveSlot = slotKey;
            this.saveSettingsToStorage();
            if (this.renderer) this.renderer.markTerrainDirty();
            this.notifications.push({ text: t('msg.main.game_loaded'), tick: this.tick, type: 'success' });
            this.ui.updateModeDisplay(this.input);
            if (this.settings.layoutMode && this.settings.layoutMode !== 'auto') {
                this.setLayoutMode(this.settings.layoutMode);
            }
            applyUIFontSetting(this.settings);
            return true;
        }
        this.notifications.push({ text: t('msg.main.load_failed'), tick: this.tick, type: 'danger' });
        return false;
    }

    toggleSaveSlotPanel() {
        this.ui.toggleSaveSlotPanel();
    }

    async load() {
        if (await loadGame(this)) {
            this._resetTransientState();
            // loadGame replaces this.map wholesale, so the baked ground cache is
            // now stale (built from the pre-load map). Force a rebuild on the next
            // frame. The minimap already gets the same treatment inside loadGame.
            if (this.renderer) this.renderer.markTerrainDirty();
            this.notifications.push({ text: t('msg.main.game_loaded'), tick: this.tick, type: 'success' });
            this.ui.updateModeDisplay(this.input);
            if (this.settings.layoutMode && this.settings.layoutMode !== 'auto') {
                this.setLayoutMode(this.settings.layoutMode);
            }
            applyUIFontSetting(this.settings);
        }
    }

    async exportSave() {
        if (!(await this.save())) return;
        if (await exportSlot(this.settings.primarySaveSlot)) {
            this.notifications.push({ text: t('msg.main.save_exported'), tick: this.tick, type: 'success' });
        }
    }

    cheatResources() {
        for (const key of Object.keys(this.resources.stockpile)) {
            this.resources.stockpile[key] = 999;
        }
        this.notifications.push({ text: '[DEBUG] 999 of all resources granted', tick: this.tick, type: 'success' });
    }

    cheatGrantResearch() {
        for (const key of Object.keys(RESEARCH)) {
            this.research.completed.add(key);
        }
        this.research.activeResearch = null;
        this.research.progress = {};
        this.notifications.push({ text: '[DEBUG] All research completed', tick: this.tick, type: 'success' });
    }

    cheatGrantStarterSpells() {
        const starterSpells = Object.entries(SPELLS)
            .filter(([, spell]) => spell.minLevel === 0)
            .map(([key]) => key);
        let count = 0;
        for (const c of this.colonists) {
            if (c.golem || c.hp <= 0) continue;
            if (!c.knownSpells) c.knownSpells = [];
            for (const spellKey of starterSpells) {
                if (!c.knownSpells.includes(spellKey)) {
                    c.knownSpells.push(spellKey);
                }
            }
            for (const school of Object.keys(c.magicSkills || {})) {
                if (c.magicSkills[school] < 1) c.magicSkills[school] = 1;
            }
            recalcMaxMana(c);
            count++;
        }
        this.notifications.push({ text: `[DEBUG] ${count} colonists granted ${starterSpells.length} starter spells + magic skills set to 1`, tick: this.tick, type: 'success' });
    }

    cheatGrantAllSpells() {
        const allSpells = Object.entries(SPELLS)
            .filter(([, spell]) => spell.minLevel <= 10)
            .map(([key]) => key);
        let count = 0;
        for (const c of this.colonists) {
            if (c.golem || c.hp <= 0) continue;
            if (!c.knownSpells) c.knownSpells = [];
            for (const spellKey of allSpells) {
                if (!c.knownSpells.includes(spellKey)) {
                    c.knownSpells.push(spellKey);
                }
            }
            for (const school of Object.keys(c.magicSkills || {})) {
                if (c.magicSkills[school] < 8) c.magicSkills[school] = 8;
            }
            recalcMaxMana(c);
            count++;
        }
        this.notifications.push({ text: `[DEBUG] ${count} colonists granted ${allSpells.length} starter spells + magic skills set to 8`, tick: this.tick, type: 'success' });
    }

    cheatGrantAdventurerLv10() {
        if (!this.exploration) return;
        for (const c of this.colonists) {
            if (c.golem || c.hp <= 0) continue;
            this.exploration.expeditionXP[c.id] = { xp: 0, level: 10 };
        }
        const count = this.colonists.filter(c => !c.golem && c.hp > 0).length;
        this.notifications.push({ text: `[DEBUG] ${count} colonists set to Adventurer Lv10`, tick: this.tick, type: 'success' });
    }

    cheatSpawnItem(category, key) {
        const def = ALL_ITEMS[key];
        if (!def || def.type !== category) return;
        this.resources.addItem({ ...def, key });
        this.notifications.push({ text: `[DEBUG] Granted ${category}: ${def.name}`, tick: this.tick, type: 'success' });
    }

    cheatAddResource(key, amount) {
        this.resources.add({ [key]: amount });
        this.notifications.push({ text: `[DEBUG] Granted ${amount} ${key}`, tick: this.tick, type: 'success' });
    }

    cheatSpawnColonist() {
        const skillKeys = Object.keys(SKILLS);
        const bias = skillKeys[Math.floor(Math.random() * skillKeys.length)];
        const existingNames = this.colonists.map(c => c.name);
        const edge = { x: Math.floor(CONFIG.MAP_WIDTH / 2), y: Math.floor(CONFIG.MAP_HEIGHT / 2) };
        const c = createColonist(edge.x, edge.y, bias, existingNames);
        this.addColonist(c);
        this.notifications.push({ text: `[DEBUG] Granted colonist: ${c.name} (${bias})`, tick: this.tick, type: 'success' });
    }

    cheatTriggerEvent(eventKey) {
        this.events.triggerEvent(eventKey, this);
        this.notifications.push({ text: `[DEBUG] Triggered event: ${eventKey}`, tick: this.tick, type: 'success' });
    }

    cheatTriggerRaid(raidTypeKey) {
        if (this.combat.raidActive) {
            this.notifications.push({ text: `[DEBUG] Raid already active!`, tick: this.tick, type: 'warning' });
            return;
        }
        this.combat.startScriptedRaid(this, raidTypeKey);
        this.notifications.push({ text: `[DEBUG] Triggered raid: ${raidTypeKey}`, tick: this.tick, type: 'success' });
    }

    cheatAdvanceTime(ticks) {
        this.tick += ticks;
        this.notifications.push({ text: `[DEBUG] Advanced ${ticks} ticks`, tick: this.tick, type: 'success' });
    }

    cheatUnlockAllStory() {
        for (const key of Object.keys(STORY_MILESTONES)) {
            if (!this.story.unlocked.has(key)) {
                this.story.unlocked.set(key, { year: this.weather.year, season: this.weather.season });
            }
        }
        this.notifications.push({ text: '[DEBUG] All story milestones unlocked', tick: this.tick, type: 'success' });
    }

    cheatUnlockAllBestiary() {
        const exp = this.exploration;

        // Build reverse maps: enemy key -> all realm keys that spawn it,
        // npc key -> all realm keys it can appear in (realmFilter or all non-scouting realms).
        const enemyToRealms = {};
        const npcToRealms = {};
        const allNonScoutingRealms = Object.keys(REALMS).filter(k => !REALMS[k].scoutingMode);
        for (const [realmKey, realm] of Object.entries(REALMS)) {
            if (realm.enemies?.types) {
                for (const { key } of realm.enemies.types) {
                    if (!enemyToRealms[key]) enemyToRealms[key] = [];
                    enemyToRealms[key].push(realmKey);
                }
            }
        }
        for (const [npcKey, def] of Object.entries(NPC_ENCOUNTERS)) {
            npcToRealms[npcKey] = def.realmFilter?.length ? def.realmFilter : allNonScoutingRealms;
        }

        for (const [key, def] of Object.entries(EXPEDITION_ENEMIES)) {
            const fullKey = `regular:${key}`;
            if (!exp.bestiary.has(fullKey)) {
                const realms = enemyToRealms[key] || allNonScoutingRealms.slice(0, 1);
                exp.bestiary.set(fullKey, {
                    key: fullKey, category: 'regular',
                    name: def.name, realm: realms[0],
                    realms,
                    sprite: def.sprite || null, color: def.color || '#ff3333',
                    lore: def.lore || '', count: 1,
                });
            }
        }

        for (const [realmKey, realm] of Object.entries(REALMS)) {
            if (!realm.boss?.name) continue;
            const fullKey = `boss:${realmKey}`;
            if (!exp.bestiary.has(fullKey)) {
                const lastPhase = realm.boss.phases?.[realm.boss.phases.length - 1] || {};
                const bossPhases = (realm.boss.phases || []).map(p => ({
                    name: p.name || p.displayName || '',
                    sprite: p.sprite || null,
                    color: p.color || null,
                }));
                exp.bestiary.set(fullKey, {
                    key: fullKey, category: 'boss',
                    name: realm.boss.name, realm: realmKey,
                    sprite: lastPhase.sprite || realm.boss.sprite || null,
                    color: lastPhase.color || realm.boss.color || '#ffcc44',
                    lore: realm.boss.lore || '', count: 1,
                    phases: bossPhases.length ? bossPhases : undefined,
                });
            }
        }

        for (const [key, def] of Object.entries(NPC_ENCOUNTERS)) {
            const fullKey = `npc:${key}`;
            if (!exp.bestiary.has(fullKey)) {
                const realms = npcToRealms[key];
                exp.bestiary.set(fullKey, {
                    key: fullKey, category: 'npc',
                    name: def.name, realm: realms[0],
                    realms,
                    sprite: def.sprite || null, color: '#88ccff',
                    lore: def.lore || '', count: 1,
                });
            }
        }

        for (const [key, def] of Object.entries(ENTITIES)) {
            if (def.category !== 'animal') continue;
            if (!exp.wildlifeKills.has(key)) {
                const drops = [];
                const dropList = [];
                if (def.meatYield) { drops.push(`${def.meatYield} meat`); dropList.push({ item: 'meat', amount: def.meatYield }); }
                if (def.hideYield) { drops.push(`${def.hideYield} hides`); dropList.push({ item: 'hides', amount: def.hideYield }); }
                if (def.woolYield) { drops.push(`${def.woolYield} wool`); dropList.push({ item: 'wool', amount: def.woolYield }); }
                exp.wildlifeKills.set(key, {
                    name: def.name || key.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()),
                    char: def.char || '?', color: def.color || '#888888',
                    sprite: key, drops: drops.length ? drops.join(', ') : 'Nothing', dropList,
                    count: 1,
                });
            }
        }

        for (const [key, def] of Object.entries(ENTITIES)) {
            if (def.category !== 'enemy') continue;
            if (!exp.raiderKills.has(key)) {
                exp.raiderKills.set(key, {
                    name: def.name || key, char: def.char || 'R',
                    color: def.color || '#ff3333', sprite: key,
                    drops: 'Nothing', dropList: [], count: 1,
                });
            }
        }

        for (const [key, def] of Object.entries(ENTITIES)) {
            if (def.category !== 'summon') continue;
            if (!exp.summonsSeen.has(key)) {
                exp.summonsSeen.set(key, {
                    name: def.name || key, char: def.char || '?',
                    color: def.color || '#9966ff', sprite: key, lore: def.lore || '',
                });
            }
        }

        this.notifications.push({ text: '[DEBUG] All bestiary entries unlocked', tick: this.tick, type: 'success' });
    }

    // Attach an opt-in profiler and auto-report every
    // `reportEvery` ticks. Zero cost until this is called (hot paths guard on
    // this._profiler). See js/core/perf-probe.js for the console usage.
    startPerfProbe(reportEvery = 200) {
        this._profiler = new TickProfiler();
        this._profilerReportEvery = Math.max(1, reportEvery | 0);
        this.notifications.push({ text: `[PERF] Probe started (report every ${this._profilerReportEvery} ticks)`, tick: this.tick, type: 'info' });
        return this._profiler;
    }

    stopPerfProbe() {
        if (!this._profiler) return null;
        const snap = this._profiler.report();
        this._profiler = null;
        this.notifications.push({ text: '[PERF] Probe stopped', tick: this.tick, type: 'info' });
        return snap;
    }
}

function applyAuraToColonists(game, pedestal, radius, centerX, centerY, auraLabel) {
    // Query the colonist spatial hash (rebuilt every tick) for a cell-granular
    // superset, then keep the exact manhattan-radius filter. The 'global' radius
    // case is handled by the caller with a full colonist loop.
    for (const c of game.spatial.colonists.query(centerX, centerY, radius)) {
        if (c.hp <= 0) continue;
        if (manhattanDist(c.x, c.y, centerX, centerY) > radius) continue;
        if (pedestal.workSpeedBonus) c.pedestalWorkBonus += pedestal.workSpeedBonus;
        if (pedestal.damageBonusMult) c.pedestalDamageBonus *= pedestal.damageBonusMult;
        if (pedestal.skillGrowthBonus) c.pedestalSkillBonus += pedestal.skillGrowthBonus;
        if (pedestal.healthRegen) c.pedestalHealthRegen += pedestal.healthRegen;
        if (pedestal.harvestYieldBonus) c.pedestalHarvestBonus += pedestal.harvestYieldBonus;
        if (pedestal.craftOutputBonus) c.pedestalCraftOutputBonus += pedestal.craftOutputBonus;
        if (pedestal.armoredDamageBonus) c.pedestalArmoredDamageBonus = (c.pedestalArmoredDamageBonus || 0) + pedestal.armoredDamageBonus;
        c.activeAuras.push(auraLabel);
    }
}

function applyBlightImmunity(game, radius, centerX, centerY) {
    const mapHeight = game.map.length;
    const mapWidth = game.map[0].length;
    for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
            if (Math.abs(dx) + Math.abs(dy) > radius) continue;
            const ty = centerY + dy, tx = centerX + dx;
            if (ty < 0 || ty >= mapHeight || tx < 0 || tx >= mapWidth) continue;
            const cropTile = game.map[ty][tx];
            if (cropTile.zone) cropTile.blightImmune = true;
        }
    }
}

function applyBlightDamageReduction(game, reduction, radius, centerX, centerY) {
    const mapHeight = game.map.length;
    const mapWidth = game.map[0].length;
    for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
            if (Math.abs(dx) + Math.abs(dy) > radius) continue;
            const ty = centerY + dy, tx = centerX + dx;
            if (ty < 0 || ty >= mapHeight || tx < 0 || tx >= mapWidth) continue;
            const tile = game.map[ty][tx];
            if (tile.zone) tile._blightDmgReduction = Math.max(tile._blightDmgReduction || 0, reduction);
        }
    }
}

function applyBloomPedestalDamage(game, damage, radius, centerX, centerY) {
    for (const bloom of game.entities) {
        if (bloom.category !== 'blight_bloom' || bloom.hp <= 0) continue;
        if (manhattanDist(bloom.x, bloom.y, centerX, centerY) <= radius) {
            bloom._pedestalDmg = (bloom._pedestalDmg || 0) + damage;
        }
    }
}

function updatePedestals(game, structurePositions = game.mapIndex.getAllStructurePositions()) {
    const pedestals = structurePositions.filter(({ x, y }) => {
        const tile = game.map[y][x];
        return tile.structure === 'artifact_pedestal' && tile.pedestalArtifact;
    });
    for (const { x, y } of pedestals) {
        const tile = game.map[y][x];
        const def = ALL_ITEMS[tile.pedestalArtifact];
        if (!def?.pedestal) continue;
        // The power grid sets pedestalInactive each cycle from its priority allocation.
        if (tile.pedestalInactive) continue;
        const stats = getTilePedestalStats(tile);
        const auraLabel = { name: def.name, key: tile.pedestalArtifact, sourceType: 'pedestal', x, y };
        if (stats.radius === 'global') {
            for (const c of game.colonists) {
                if (c.hp > 0) c.activeAuras.push(auraLabel);
            }
            continue;
        }
        const radius = stats.radius;
        applyAuraToColonists(game, stats, radius, x, y, auraLabel);
        if (stats.blightImmunity) applyBlightImmunity(game, radius, x, y);
        if (stats.blightDamageReduction) applyBlightDamageReduction(game, stats.blightDamageReduction, radius, x, y);
        if (stats.blightBloomDamage) applyBloomPedestalDamage(game, stats.blightBloomDamage, radius, x, y);
    }

    for (const carrier of game.colonists) {
        if (carrier.hp <= 0 || carrier.trinketBroken || carrier.onExpedition) continue;
        const art = carrier.trinket;
        if (!art?.pedestal) continue;
        if (art.pedestal.radius === 'global' || typeof art.pedestal.radius !== 'number') continue;
        const radius = art.pedestal.radius;
        const auraLabel = { name: art.name, key: art.key, sourceType: 'colonist', colonistId: carrier.id };
        applyAuraToColonists(game, art.pedestal, radius, carrier.x, carrier.y, auraLabel);
        if (art.pedestal.blightImmunity) applyBlightImmunity(game, radius, carrier.x, carrier.y);
        if (art.pedestal.blightDamageReduction) applyBlightDamageReduction(game, art.pedestal.blightDamageReduction, radius, carrier.x, carrier.y);
        if (art.pedestal.blightBloomDamage) applyBloomPedestalDamage(game, art.pedestal.blightBloomDamage, radius, carrier.x, carrier.y);
    }

    // Blight Ward potion: active colonists with the effect protect nearby crops.
    for (const c of game.colonists) {
        if (c.hp <= 0 || c.onExpedition || !c.activeEffects) continue;
        if (c.activeEffects.some(e => e.type === 'blightWard')) applyBlightImmunity(game, 5, c.x, c.y);
    }
}

function updateBlightBlooms(game) {
    const blooms = game.entities.filter(e => e.category === 'blight_bloom');
    const spawnedBloomPositions = new Set();
    for (let i = blooms.length - 1; i >= 0; i--) {
        const bloom = blooms[i];
        if (bloom._pedestalDmg > 0 && game.tick % BLIGHT_CONFIG.bloomPassiveDamageInterval === 0) {
            bloom.hp -= bloom._pedestalDmg;
            game.combatEffects.push({ x: bloom.x, y: bloom.y, char: '·', color: '#44ff88', ttl: 3 });
        }
        if (bloom.hp <= 0) {
            game.combatEffects.push({ x: bloom.x, y: bloom.y, char: '*', color: '#88ff44', ttl: 5 });
            for (const c of game.colonists) {
                if (c.hp > 0) addThought(c, 'destroyed_bloom', 5, 100, game.tick);
            }
            const kills = game.exploration.wildlifeKills;
            if (kills.has('blight_bloom')) {
                const rec = kills.get('blight_bloom');
                rec.count++;
                if (!rec.dropList) rec.dropList = [];
            } else {
                kills.set('blight_bloom', {
                    name: 'Blight Bloom', char: '☘', color: '#88aa22',
                    sprite: 'blight_bloom', drops: 'Nothing', dropList: [], lore: '', count: 1,
                });
            }
            const idx = game.entities.indexOf(bloom);
            if (idx >= 0) game.entities.splice(idx, 1);
            continue;
        }

        bloom.char = bloom.hp < 10 ? '☠' : '☘';
        bloom.color = bloom.hp < 10 ? '#aa4488' : '#88aa22';

        if (game.tick % BLIGHT_CONFIG.bloomPassiveDamageInterval === 0) {
            const { x, y } = bloom;
            const r = BLIGHT_CONFIG.bloomDamageRadius;
            const mapH = game.map.length, mapW = game.map[0].length;
            for (let dy = -r; dy <= r; dy++) {
                for (let dx = -r; dx <= r; dx++) {
                    if (Math.abs(dx) + Math.abs(dy) > r) continue;
                    const ty = y + dy, tx = x + dx;
                    if (ty < 0 || ty >= mapH || tx < 0 || tx >= mapW) continue;
                    const tile = game.map[ty][tx];
                    if (!tile.zone || tile.zone.state !== 'growing') continue;
                    let killChance = BLIGHT_CONFIG.bloomKillChance;
                    if (tile._blightDmgReduction) killChance *= (1 - tile._blightDmgReduction);
                    if (Math.random() < killChance) {
                        tile.zone.state = 'empty';
                        tile.zone.growth = 0;
                        game.combatEffects.push({ x: tx, y: ty, char: '×', color: '#aa4444', ttl: 3 });
                    }
                }
            }
        }

        if (game.tick - bloom.rootedTick >= BLIGHT_CONFIG.bloomReproduceTicks &&
            (game.tick - bloom.rootedTick) % BLIGHT_CONFIG.bloomReproduceTicks === 0 &&
            Math.random() < BLIGHT_CONFIG.bloomReproduceChance) {
            const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
            const shuffled = dirs.sort(() => Math.random() - 0.5);
            for (const [dx, dy] of shuffled) {
                const nx = bloom.x + dx, ny = bloom.y + dy;
                if (ny < 0 || ny >= game.map.length || nx < 0 || nx >= game.map[0].length) continue;
                const tile = game.map[ny][nx];
                if (!tile.zone || tile.zone.state !== 'growing') continue;
                if (blooms.some(b => b.x === nx && b.y === ny)) continue;
                if (spawnedBloomPositions.has(`${nx},${ny}`)) continue;
                tile.zone.state = 'empty';
                tile.zone.growth = 0;
                spawnedBloomPositions.add(`${nx},${ny}`);
                game.entities.push({
                    type: 'blight_bloom', category: 'blight_bloom',
                    id: getNextId(),
                    hp: BLIGHT_CONFIG.bloomHp, maxHp: BLIGHT_CONFIG.bloomHp,
                    x: nx, y: ny, char: '☘', color: '#88aa22',
                    hostile: true, damage: 0, speed: 0,
                    rootedTick: game.tick,
                });
                game.combatEffects.push({ x: nx, y: ny, char: '☘', color: '#88aa22', ttl: 5 });
                break;
            }
        }
    }
}

const CHAR_RATIO = 0.6;
const MIN_FONT = 5;
const MAX_FONT = 48;
const ZOOM_STEP = 2;

let currentZoomFont = null;
let _zoomTarget = null;
let _zoomLastFrameTime = 0;

function _tickSmoothZoom(timestamp) {
    if (_zoomTarget === null) return;
    if (currentZoomFont === null) currentZoomFont = 14;
    const dt = Math.min(timestamp - _zoomLastFrameTime, 100);
    _zoomLastFrameTime = timestamp;
    const step = Math.max(0.5, Math.abs(_zoomTarget - currentZoomFont) * 0.25) * (dt / 16.67);
    if (Math.abs(_zoomTarget - currentZoomFont) <= 0.1) {
        currentZoomFont = _zoomTarget;
        _zoomTarget = null;
    } else {
        currentZoomFont += Math.sign(_zoomTarget - currentZoomFont) * Math.min(step, Math.abs(_zoomTarget - currentZoomFont));
    }
    fitGameFont();
}

function fitGameFont() {
    const gameArea = document.getElementById('game-area');
    if (!gameArea) return;

    const availWidth = gameArea.clientWidth - 4;
    const availHeight = gameArea.clientHeight - 4;

    if (currentZoomFont === null) {
        const layoutMode = window.game?.settings?.layoutMode || 'auto';
        const isSmall = layoutMode === 'tabbed' || (layoutMode === 'auto' && _autoWantsTabbed());
        // Narrow touch screens start closer in, so colonists are big enough to tap.
        currentZoomFont = isSmall ? (isTouchUI() ? TOUCH_START_ZOOM_FONT : 8) : 14;
    }

    const fontSize = Math.max(MIN_FONT, Math.min(MAX_FONT, currentZoomFont));
    currentZoomFont = fontSize;

    // Must match renderer.measureFont exactly. charWidth = round(ceil(fontSize * fontHeightMult) * dpr) / dpr
    // so that tile positions land on integer physical pixels (avoids subpixel seams at non-integer DPR).
    const dpr = window.devicePixelRatio || 1;
    const logicalCellSize = Math.ceil(fontSize * RENDER_CONFIG.fontHeightMult);
    const physCellSize = Math.round(logicalCellSize * dpr);
    const cellSize = physCellSize / dpr;  // CSS pixels, same value renderer assigns to charWidth
    CONFIG.VIEWPORT_WIDTH = Math.max(1, Math.floor(availWidth / cellSize));
    CONFIG.VIEWPORT_HEIGHT = Math.max(1, Math.floor(availHeight / cellSize));

    document.documentElement.style.setProperty('--game-font-size', fontSize + 'px');

    if (window.game?.renderer) {
        window.game.renderer.measureFont(fontSize);
    }
    if (window.game?.input) {
        window.game.input.measureCharSize();
    }
    if (window.game?.camera) {
        window.game.camera.clamp();
    }
    if (window.game) window.game._lastRenderTime = 0;
}

function zoomIn() {
    if (currentZoomFont === null) currentZoomFont = 14;
    const base = _zoomTarget !== null ? _zoomTarget : currentZoomFont;
    _zoomTarget = Math.min(MAX_FONT, base + ZOOM_STEP);
    _zoomLastFrameTime = performance.now();
}

function zoomOut() {
    if (currentZoomFont === null) currentZoomFont = 14;
    const base = _zoomTarget !== null ? _zoomTarget : currentZoomFont;
    _zoomTarget = Math.max(MIN_FONT, base - ZOOM_STEP);
    _zoomLastFrameTime = performance.now();
}

window.zoomIn = zoomIn;
window.zoomOut = zoomOut;
window.fitGameFont = fitGameFont;
// Exact zoom for dev tooling (trailer director). Snaps, no smoothing.
window.setZoomFont = (font) => {
    currentZoomFont = Math.max(MIN_FONT, Math.min(MAX_FONT, font));
    _zoomTarget = null;
    fitGameFont();
};
window.getZoomFont = () => currentZoomFont ?? 14;

function resetMinimapSize() {
    const container = document.getElementById('minimap-container');
    const canvas = document.getElementById('minimap');
    const controls = document.getElementById('minimap-controls');
    if (!container || !canvas || !controls) return;

    const footerContent = document.getElementById('footer-content');
    const availHeight = footerContent.clientHeight - 10;
    const aspect = canvas.width / canvas.height;
    const fittedWidth = Math.ceil(availHeight * aspect);
    const minWidth = controls.offsetWidth + 14;
    const controlsWidth = controls.offsetWidth + 4 + 10;

    const cs = getComputedStyle(footerContent);
    const paddingH = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const totalWidth = footerContent.clientWidth - paddingH;
    const resizeHandles = footerContent.querySelectorAll('.footer-panel-resize');
    const handleSpace = resizeHandles.length * 5;
    const panels = footerContent.querySelectorAll('.footer-panel');
    const gapTotal = 4 * (footerContent.children.length - 1);
    const minPanelSpace = panels.length * 60;
    const maxWidth = totalWidth - minPanelSpace - handleSpace - gapTotal;

    const idealWidth = Math.max(minWidth, Math.min(maxWidth, fittedWidth + controlsWidth));

    container.style.flex = `0 0 ${idealWidth}px`;
}

window.resetMinimapSize = resetMinimapSize;

// Interface text scale for the Auto font setting, from the window's height in CSS
// pixels: 1 on screens up to about 1080p, growing on bigger ones to the slider's max.
const AUTO_FONT_BASE_HEIGHT = 1000;
const AUTO_FONT_MAX_SCALE = 1.4;
function autoUIFontScale() {
    const byHeight = Math.round((window.innerHeight / AUTO_FONT_BASE_HEIGHT) * 20) / 20;
    const scale = Math.min(AUTO_FONT_MAX_SCALE, Math.max(1, byHeight));
    return isTouchUI() ? Math.max(scale, TOUCH_UI_FONT_SCALE) : scale;
}

// Applies the font setting: the Auto scale when uiFontAuto is on, else the player's own.
// Older settings stored uiFontSize in px instead of a scale.
function applyUIFontSetting(settings) {
    if (settings.uiFontAuto) return setUIFontScale(autoUIFontScale());
    if (settings.uiFontScale != null) return setUIFontScale(settings.uiFontScale);
    if (settings.uiFontSize != null) return setUIFontScale(settings.uiFontSize / 12);
    setUIFontScale(1);
}

// The font setting as the start screen's controls have it, before a game exists.
function _startFontSettings() {
    const auto = document.getElementById('start-ui-font-auto');
    const slider = document.getElementById('start-ui-font-size');
    if (!auto || !slider) return null;
    return { uiFontAuto: auto.checked, uiFontScale: parseFloat(slider.value) || 1 };
}

function _syncStartFontAuto() {
    const settings = _startFontSettings();
    if (!settings) return;
    if (settings.uiFontAuto) {
        const scale = autoUIFontScale();
        document.getElementById('start-ui-font-size').value = scale;
        document.getElementById('start-ui-font-val').textContent = _fontScaleLabel(scale);
    }
    applyUIFontSetting(settings);
}

// Auto follows the window as it is resized or moved to another screen.
let _autoFontFrame = 0;
window.addEventListener('resize', () => {
    if (_autoFontFrame) return;
    _autoFontFrame = requestAnimationFrame(() => {
        _autoFontFrame = 0;
        const settings = window.game?.settings || _startFontSettings();
        if (settings?.uiFontAuto) applyUIFontSetting(settings);
    });
});

function setUIFontScale(scale) {
    scale = parseFloat(scale) || 1;
    document.documentElement.style.setProperty('--ui-font-scale', scale);
    const label = document.getElementById('ui-font-size-val');
    if (label) label.textContent = _fontScaleLabel(scale);
    window.resetMinimapSize?.();
}

function _fontScaleLabel(scale) {
    scale = parseFloat(scale);
    if (scale <= 0.8) return t('ui.start.font_small');
    if (scale >= 1.2) return t('ui.start.font_large');
    return t('ui.start.font_medium');
}

window.setUIFontScale = setUIFontScale;
window.applyUIFontSetting = applyUIFontSetting;
window.autoUIFontScale = autoUIFontScale;
// index.html's font size slider labels itself with this.
window._fontScaleLabel = _fontScaleLabel;
window.setUIFontSize = scale => setUIFontScale(scale);

function initFooterTabs() {
    const footer = document.getElementById('game-footer');
    const container = document.getElementById('game-container');
    const infoPanel = document.getElementById('info-panel');
    const footerContent = document.getElementById('footer-content');

    if (_autoWantsTabbed()) {
        footer.classList.add('tabbed');
        container.classList.add('tabbed-mode');
        footerContent.insertBefore(infoPanel, footerContent.firstChild);
        infoPanel.classList.add('active');
        footer.querySelector('.footer-tab[data-tab="info"]').classList.add('active');
        // Narrow screens start with the footer folded down to its tabs, leaving the map the room.
        footer.classList.add('collapsed');
    }

    footer.addEventListener('transitionend', () => fitGameFont());

    // In the narrow layout, panel tab rows scroll sideways. Touch swipes them
    // natively, but a mouse wheel only scrolls vertically, so turn it sideways.
    // Delegated because the panels re-render their tab rows.
    const TAB_ROW_SELECTOR = '.craft-tabs, .arcane-tabs, .story-tabs, .research-tabs, .inv-tabs, .build-panel-tabs';
    document.addEventListener('wheel', (e) => {
        if (!container.classList.contains('tabbed-mode')) return;
        const row = e.target.closest?.(TAB_ROW_SELECTOR);
        if (!row || row.scrollWidth <= row.clientWidth) return;
        // A trackpad's sideways swipe already scrolls the row.
        if (Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
        // Normalise to pixels: deltaMode 1 is lines, 2 is pages.
        let dy = e.deltaY;
        if (e.deltaMode === 1) dy *= 16;
        else if (e.deltaMode === 2) dy *= row.clientWidth;
        e.preventDefault();
        row.scrollLeft += dy;
    }, { passive: false });

    footer.addEventListener('click', (e) => {
        const isTabbed = footer.classList.contains('tabbed') || _autoWantsTabbed();
        if (e.target.closest('[data-footer-size]')) {
            if (!isTabbed) return;
            if (footer.classList.contains('collapsed')) {
                footer.classList.remove('collapsed');
            } else {
                footer.classList.toggle('footer-tall');
            }
            updateFooterSizeButton(footer);
            return;
        }
        const tab = e.target.closest('.footer-tab[data-tab]');
        if (!tab) return;

        const target = tab.dataset.tab;

        if (!isTabbed) return;

        // Tapping the open tab again folds the footer away.
        if (tab.classList.contains('active') && !footer.classList.contains('collapsed')) {
            footer.classList.add('collapsed');
            footer.classList.remove('footer-tall');
            updateFooterSizeButton(footer);
            return;
        }
        if (footer.classList.contains('collapsed')) {
            footer.classList.remove('collapsed');
            updateFooterSizeButton(footer);
        }

        const tabs = footer.querySelectorAll('.footer-tab[data-tab]');
        const panels = footer.querySelectorAll('#footer-content > .footer-panel, #minimap-container');
        tabs.forEach(t => {
            if (t.dataset.tab !== 'collapse') t.classList.remove('active');
        });
        tab.classList.add('active');
        panels.forEach(p => p.classList.remove('active'));

        if (target === 'info') {
            infoPanel.classList.add('active');
        } else if (target === 'colonists') {
            document.getElementById('colonist-hud').classList.add('active');
        } else if (target === 'log') {
            document.getElementById('event-log').classList.add('active');
        } else if (target === 'minimap') {
            document.getElementById('minimap-container').classList.add('active');
        }
    });
}

// The footer's size button: grow while collapsed or normal, shrink back once tall.
function updateFooterSizeButton(footer) {
    const btn = footer.querySelector('[data-footer-size]');
    if (!btn) return;
    const tall = footer.classList.contains('footer-tall') && !footer.classList.contains('collapsed');
    btn.innerHTML = tall ? '&#9660;' : '&#9650;';
    btn.title = tall ? t('ui.start.footer_shrink') : t('ui.start.footer_expand');
}
window.updateFooterSizeButton = updateFooterSizeButton;

function setFooterMode(tabbed) {
    const footer = document.getElementById('game-footer');
    const container = document.getElementById('game-container');
    const infoPanel = document.getElementById('info-panel');
    const footerContent = document.getElementById('footer-content');

    if (tabbed) {
        if (!footer.classList.contains('tabbed')) footer.classList.add('collapsed');
        // A width left over from dragging the desktop info panel would fight the phone grid.
        container.style.gridTemplateColumns = '';
        footer.classList.add('tabbed');
        container.classList.add('tabbed-mode');
        footerContent.insertBefore(infoPanel, footerContent.firstChild);
        const panels = footer.querySelectorAll('#footer-content > .footer-panel, #minimap-container');
        panels.forEach(p => p.classList.remove('active'));
        infoPanel.classList.add('active');
        const tabs = footer.querySelectorAll('.footer-tab[data-tab]');
        tabs.forEach(t => { if (t.dataset.tab !== 'collapse') t.classList.remove('active'); });
        footer.querySelector('.footer-tab[data-tab="info"]').classList.add('active');
    } else {
        footer.classList.remove('tabbed', 'collapsed', 'footer-tall');
        container.classList.remove('tabbed-mode');
        container.insertBefore(infoPanel, footer);
        infoPanel.classList.remove('active');
        window.game?.ui?.resetSheetHeights?.();
    }
    updateFooterSizeButton(footer);
    fitGameFont();
    requestAnimationFrame(() => resetMinimapSize());
    // The mode bar's layout (one row plus More, or the full list) depends on the footer mode.
    if (window.game?.ui && window.game.input) window.game.ui.updateModeDisplay(window.game.input);
}

window.setFooterMode = setFooterMode;

function initPanelOverlay() {
    const overlay = document.getElementById('panel-overlay');
    overlay.addEventListener('click', () => {
        if (!window.game?.ui) return;
        const ui = window.game.ui;
        if (ui.priorityPanelVisible) ui.togglePriorityPanel();
        if (ui.craftPanelVisible) ui.toggleCraftPanel();
        if (ui.researchPanelVisible) ui.toggleResearchPanel();
        if (ui.inventoryVisible) ui.toggleInventoryPanel();
        if (ui.settingsPanelVisible) ui.toggleSettingsPanel();
        if (ui.storyPanelVisible) ui.toggleStoryPanel();
        if (ui.mapPanelVisible) ui.toggleMapPanel();
    });
}

function _onDOMReady(fn) {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', fn, { once: true });
    } else {
        fn();
    }
}
function _storedLanguage() {
    try { return JSON.parse(localStorage.getItem('colony_settings') || '{}')?.language || getLanguage(); }
    catch (e) { return getLanguage(); }
}

// <option> list for a language <select>, from locale/index.json.
function _languageOptionsHtml(selected) {
    return getAvailableLanguages()
        .map(l => `<option value="${escapeAttr(l.code)}"${l.code === selected ? ' selected' : ''}>${escapeHtml(l.label)}</option>`)
        .join('');
}

// Stores the language for the next launch (boot.js reads it before main.js loads).
function setStoredLanguage(code) {
    try {
        const s = JSON.parse(localStorage.getItem('colony_settings') || '{}') || {};
        s.language = code;
        localStorage.setItem('colony_settings', JSON.stringify(s));
    } catch (e) {}
    if (window.game?.settings) window.game.settings.language = code;
}
window.setGameLanguage = setStoredLanguage;

_onDOMReady(() => {
    applyDomI18n(document);
    migrateColonySave();
    setCloudConflictResolver(_showCloudConflictModal);
    // Cloud pull runs in the background. syncAllFromCloud re-checks local
    // timestamps before each write, so a slot saved meanwhile is never clobbered.
    // Refresh the slot list if it is open when the pull lands.
    syncAllFromCloud().then(() => {
        if (saveSlotsPanel.style.display === 'block') openSaveSlotScreen({ silent: true });
    }).catch(e => console.warn('Cloud sync failed:', e));

    const startScreen = document.getElementById('start-screen');
    const gameContainer = document.getElementById('game-container');
    const settingsPanel = document.getElementById('start-settings-panel');
    const loadBtn = document.getElementById('load-game');
    const exportBtn = document.getElementById('export-game');
    const saveSlotsPanel = document.getElementById('save-slots-panel');
    const modalBackdropEl = document.getElementById('modal-backdrop');

    const splashOverlay = document.getElementById('splash-overlay');
    const splashImage = document.getElementById('splash-image');
    const splashStudio = document.getElementById('splash-studio');
    let splashDone = false;
    let splashFreezeTimer = null;

    function endSplash() {
        if (splashDone) return;
        splashDone = true;
        if (splashFreezeTimer) clearTimeout(splashFreezeTimer);
        document.removeEventListener('pointerdown', skipSplash);
        document.removeEventListener('keydown', skipSplash);
        startScreen.style.visibility = '';
        splashOverlay.classList.add('hidden');
        splashOverlay.addEventListener('transitionend', () => {
            splashOverlay.remove();
        }, { once: true });
    }

    function skipSplash(e) {
        // When skipping via a pointer gesture, swallow the trailing/synthesized
        // click so it can't fall through onto a now-visible start-menu button.
        if (e && e.type === 'pointerdown') {
            if (e.cancelable) e.preventDefault();
            window.addEventListener('click', (ev) => {
                ev.stopPropagation();
                ev.preventDefault();
            }, { once: true, capture: true });
        }
        endSplash();
    }

    function parseGifDuration(buffer) {
        const view = new Uint8Array(buffer);
        let i = 13;
        if (view[10] & 0x80) i += 3 * (1 << ((view[10] & 0x07) + 1));
        let totalMs = 0;
        while (i < view.length) {
            if (view[i] === 0x3B) break;
            if (view[i] === 0x21) {
                if (view[i + 1] === 0xF9) {
                    const delay = (view[i + 4] | (view[i + 5] << 8)) * 10;
                    totalMs += delay || 100;
                    i += 8;
                } else {
                    i += 2;
                    while (i < view.length && view[i] !== 0) i += view[i] + 1;
                    i++;
                }
            } else if (view[i] === 0x2C) {
                i += 9;
                const packed = view[i];
                i++;
                if (packed & 0x80) i += 3 * (1 << ((packed & 0x07) + 1));
                i++;
                while (i < view.length && view[i] !== 0) i += view[i] + 1;
                i++;
            } else {
                i++;
            }
        }
        return totalMs;
    }

    function removeGifLoop(buffer) {
        const src = new Uint8Array(buffer);
        for (let i = 0; i < src.length - 19; i++) {
            if (src[i] !== 0x21 || src[i + 1] !== 0xFF || src[i + 2] !== 0x0B) continue;
            const id = String.fromCharCode(...src.slice(i + 3, i + 14));
            if (id === 'NETSCAPE2.0') {
                const before = src.slice(0, i);
                const after = src.slice(i + 19);
                const result = new Uint8Array(before.length + after.length);
                result.set(before);
                result.set(after, before.length);
                return result;
            }
        }
        return src;
    }

    if (splashOverlay) {
        startScreen.style.visibility = 'hidden';
        document.addEventListener('pointerdown', skipSplash);
        document.addEventListener('keydown', skipSplash);

        const splashSrc = splashImage.src;
        const isGif = splashSrc && splashSrc.match(/\.gif(\?|$)/i);

        if (isGif) {
            splashImage.src = '';
            fetch(splashSrc)
                .then(r => r.arrayBuffer())
                .then(buf => {
                    const duration = parseGifDuration(buf);
                    const patched = removeGifLoop(buf);

                    const frameUrl = URL.createObjectURL(new Blob([patched], { type: 'image/gif' }));
                    const tempImg = new Image();
                    tempImg.onload = () => {
                        const c = document.createElement('canvas');
                        c.width = tempImg.naturalWidth;
                        c.height = tempImg.naturalHeight;
                        c.getContext('2d').drawImage(tempImg, 0, 0);
                        const staticUrl = c.toDataURL();
                        URL.revokeObjectURL(frameUrl);

                        splashImage.onload = () => {
                            requestAnimationFrame(() => {
                                splashImage.classList.add('visible');
                                if (splashStudio) splashStudio.classList.add('visible');
                                splashImage.addEventListener('transitionend', () => {
                                    if (splashDone) return;
                                    const playUrl = URL.createObjectURL(new Blob([patched], { type: 'image/gif' }));
                                    splashImage.src = playUrl;
                                    setTimeout(() => endSplash(), Math.max(duration + 2000, 3000));
                                }, { once: true });
                            });
                        };
                        splashImage.src = staticUrl;
                    };
                    tempImg.src = frameUrl;
                })
                .catch(() => endSplash());
        } else {
            if (splashImage.complete && splashImage.naturalWidth > 0) {
                requestAnimationFrame(() => { splashImage.classList.add('visible'); if (splashStudio) splashStudio.classList.add('visible'); });
            } else {
                splashImage.onload = () => { splashImage.classList.add('visible'); if (splashStudio) splashStudio.classList.add('visible'); };
                splashImage.onerror = () => endSplash();
            }
            setTimeout(() => endSplash(), 3000);
        }
    } else {
        startScreen.style.visibility = '';
    }

    function _slotModMismatch(meta) {
        if (!meta?.mods) return null;
        const activeMods = getLoadedManifests().map(m => m.id);
        const savedMods = meta.mods;
        const missing = savedMods.filter(id => !activeMods.includes(id));
        const added = activeMods.filter(id => !savedMods.includes(id));
        if (!missing.length && !added.length) return null;
        return { missing, added };
    }

    // Thumbnail and details of a non-empty slot. Slot metadata can come from
    // imported or cloud-synced saves, so every value is escaped and the
    // thumbnail must be an inline image.
    function _slotSummaryHtml(meta, defaultLabel) {
        if (!Array.isArray(meta.mods)) meta = { ...meta, mods: undefined };
        const displayName = escapeHtml(slotLabel(meta, defaultLabel));
        const seasonRaw = String(meta.season || '');
        const season = seasonRaw ? t(`season.${seasonRaw}.name`, null, seasonRaw.charAt(0).toUpperCase() + seasonRaw.slice(1)) : '';
        const gameStr = escapeHtml(tp('ui.slots.game_info', meta.colonistCount, { season, year: meta.year, day: meta.dayOfSeason }));
        const dateStr = escapeHtml(new Date(meta.timestamp).toLocaleString());
        const thumbHtml = typeof meta.thumbnail === 'string' && meta.thumbnail.startsWith('data:image/')
            ? `<img class="slot-thumbnail" src="${escapeAttr(meta.thumbnail)}" alt="">`
            : `<div class="slot-thumbnail-placeholder"></div>`;
        const mismatch = _slotModMismatch(meta);
        const modsHtml = meta.mods !== undefined
            ? (() => {
                if (!meta.mods.length && !getLoadedManifests().length) return '';
                if (mismatch) return `<span style="color:#ffaa33;font-size:10px;">&#9888; ${escapeHtml(t('ui.slots.mod_mismatch'))}</span>`;
                if (meta.mods.length) return `<span style="color:#666;font-size:10px;">${escapeHtml(t('ui.slots.mods_list', { mods: meta.mods.join(', ') }))}</span>`;
                return `<span style="color:#666;font-size:10px;">${escapeHtml(t('ui.slots.no_mods'))}</span>`;
            })()
            : '';
        return { thumbHtml, detailsHtml: `<span class="slot-name">${displayName}</span><br>${gameStr}<br><span class="slot-timestamp">${dateStr}</span>${modsHtml ? '<br>' + modsHtml : ''}` };
    }

    function _slotDefaultLabel(slotKey) {
        const slotIndex = parseInt(slotKey.slice(-1));
        return slotKey.includes('_auto_') ? t('ui.slots.auto', { n: slotIndex + 1 }) : t('ui.slots.slot', { n: slotIndex + 1 });
    }

    function renderSlotCard(slotKey, meta, isAuto) {
        const isEmpty = !meta;
        const slotIndex = parseInt(slotKey.slice(-1));
        const defaultLabel = isAuto ? t('ui.slots.auto', { n: slotIndex + 1 }) : t('ui.slots.slot', { n: slotIndex + 1 });
        const summary = isEmpty ? null : _slotSummaryHtml(meta, defaultLabel);
        return `<div class="slot-card${isEmpty ? ' slot-empty' : ''}">
            ${isEmpty ? '<div class="slot-thumbnail-placeholder"></div>' : summary.thumbHtml}
            <div class="slot-label">${escapeHtml(defaultLabel)}</div>
            <div class="slot-meta">${isEmpty ? `<span style="color:#555">${escapeHtml(t('ui.slots.empty'))}</span>` : summary.detailsHtml}</div>
            <button class="slot-export-btn" ${isEmpty ? 'disabled' : ''} data-slot-export-key="${slotKey}">${escapeHtml(t('ui.slots.export'))}</button>
            <button class="slot-load-btn" ${isEmpty ? 'disabled' : ''} data-slot-key="${slotKey}">${escapeHtml(t('ui.slots.load'))}</button>
        </div>`;
    }

    // Asks which copy to keep for each slot whose local and cloud copies differ.
    // Resolves to { slotKey: 'local' | 'cloud' }, or null to decide later.
    function _showCloudConflictModal(conflicts, provider) {
        return new Promise(resolve => {
            const providerName = t(provider === 'steam' ? 'ui.dialog.cloud_conflict_provider_steam' : 'ui.dialog.cloud_conflict_provider_gdrive');
            const choices = {};
            const btnStyle = 'padding:4px 14px;border-radius:3px;cursor:pointer;font-family:inherit;font-size:12px;';
            const sideHtml = (c, side) => {
                const meta = c[side];
                const other = c[side === 'local' ? 'cloud' : 'local'];
                const newer = (meta.timestamp || 0) > (other.timestamp || 0);
                const summary = _slotSummaryHtml(meta, _slotDefaultLabel(c.slotKey));
                const heading = side === 'local' ? t('ui.dialog.cloud_conflict_this_device') : providerName;
                return `<button type="button" class="slot-card cloud-conflict-side" data-slot="${escapeAttr(c.slotKey)}" data-side="${side}" style="flex:1 1 220px;min-width:0;margin:0;cursor:pointer;text-align:left;font-family:inherit;color:inherit;">
                    ${summary.thumbHtml}
                    <div class="slot-meta"><span style="color:#88aaff;font-size:10px;">${escapeHtml(heading)}</span>${newer ? ` <span style="color:#66ff99;font-size:10px;">${escapeHtml(t('ui.dialog.cloud_conflict_newer'))}</span>` : ''}<br>${summary.detailsHtml}</div>
                </button>`;
            };
            const rowsHtml = conflicts.map(c => {
                choices[c.slotKey] = (c.cloud.timestamp || 0) > (c.local.timestamp || 0) ? 'cloud' : 'local';
                return `<div style="margin-bottom:12px;">
                    <div style="color:#ccc;font-size:12px;margin-bottom:4px;">${escapeHtml(_slotDefaultLabel(c.slotKey))}</div>
                    <div style="display:flex;gap:8px;flex-wrap:wrap;">${sideHtml(c, 'local')}${sideHtml(c, 'cloud')}</div>
                </div>`;
            }).join('');

            const overlay = document.createElement('div');
            overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:2000;display:flex;align-items:center;justify-content:center;';
            overlay.innerHTML = `
                <div style="background:#1a1a2e;border:1px solid #444;border-radius:6px;padding:20px 24px;max-width:620px;width:94%;max-height:88vh;overflow-y:auto;font-family:inherit;box-shadow:0 4px 24px #000;">
                    <div style="color:#ffaa33;font-weight:bold;margin-bottom:10px;">&#9729; ${escapeHtml(t('ui.dialog.cloud_conflict_title'))}</div>
                    <div style="color:#aaa;font-size:12px;margin-bottom:14px;">${escapeHtml(t('ui.dialog.cloud_conflict_body', { provider: providerName }))}</div>
                    ${rowsHtml}
                    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:16px;justify-content:flex-end;">
                        <button data-action="all-local" style="${btnStyle}background:#2a2a4e;color:#ccc;border:1px solid #446;">${escapeHtml(t('ui.dialog.cloud_conflict_keep_all_local'))}</button>
                        <button data-action="all-cloud" style="${btnStyle}background:#2a2a4e;color:#ccc;border:1px solid #446;">${escapeHtml(t('ui.dialog.cloud_conflict_keep_all_cloud', { provider: providerName }))}</button>
                        <button data-action="confirm" style="${btnStyle}background:#2a3a2a;color:#88cc88;border:1px solid #446644;">${escapeHtml(t('ui.dialog.cloud_conflict_confirm'))}</button>
                        <button data-action="later" style="${btnStyle}background:#2a2a2a;color:#aaa;border:1px solid #444;">${escapeHtml(t('ui.dialog.cloud_conflict_later'))}</button>
                    </div>
                    <div style="color:#888;font-size:10px;margin-top:8px;text-align:right;">${escapeHtml(t('ui.dialog.cloud_conflict_overwrite_warning'))}</div>
                </div>`;

            const highlight = () => {
                for (const el of overlay.querySelectorAll('.cloud-conflict-side')) {
                    const picked = choices[el.dataset.slot] === el.dataset.side;
                    el.style.borderColor = picked ? '#66ff99' : '#444';
                    el.style.opacity = picked ? '1' : '0.55';
                }
            };
            const finish = (result) => {
                window.removeEventListener('keydown', onKey, true);
                overlay.remove();
                resolve(result);
            };
            const onKey = (e) => {
                if (e.key !== 'Escape') return;
                e.stopPropagation();
                finish(null);
            };
            overlay.addEventListener('click', (e) => {
                const side = e.target.closest('.cloud-conflict-side');
                if (side) {
                    choices[side.dataset.slot] = side.dataset.side;
                    highlight();
                    window.soundManager?.playSFXPitched('button_click', 0);
                    return;
                }
                const action = e.target.closest('[data-action]')?.dataset.action;
                if (action === 'all-local' || action === 'all-cloud') {
                    const pick = action === 'all-local' ? 'local' : 'cloud';
                    finish(Object.fromEntries(conflicts.map(c => [c.slotKey, pick])));
                } else if (action === 'confirm') {
                    finish({ ...choices });
                } else if (action === 'later') {
                    finish(null);
                }
            });
            window.addEventListener('keydown', onKey, true);
            document.body.appendChild(overlay);
            highlight();
        });
    }

    function openSaveSlotScreen({ silent = false } = {}) {
        const meta = getAllSlotsMeta();
        let autoHtml = '';
        for (let i = 0; i < 3; i++) {
            autoHtml += renderSlotCard(`colony_slot_auto_${i}`, meta[`colony_slot_auto_${i}`] || null, true);
        }
        let manualHtml = '';
        for (let i = 0; i < 10; i++) {
            manualHtml += renderSlotCard(`colony_slot_manual_${i}`, meta[`colony_slot_manual_${i}`] || null, false);
        }
        document.getElementById('save-slots-auto').innerHTML = autoHtml;
        document.getElementById('save-slots-manual').innerHTML = manualHtml;
        saveSlotsPanel.style.display = 'block';
        modalBackdropEl.style.display = 'block';
        if (!silent) window.soundManager?.playSFXPitched('open_close_click', 3);
    }

    function _showModMismatchModal(slotKey, slotMeta, mismatch, onLoadAnyway) {
        const discovered = getDiscoveredManifests();
        const discoveredIds = new Set(discovered.map(m => m.id));
        const canRestore = mismatch.missing.every(id => discoveredIds.has(id));

        const _esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

        let detailHtml = '';
        if (mismatch.missing.length) {
            detailHtml += `<div style="margin-bottom:8px;">
                <div style="color:#ffaa33;font-size:11px;margin-bottom:3px;">${_esc(t('ui.dialog.mod_mismatch_missing'))}</div>
                ${mismatch.missing.map(id => {
                    const avail = discoveredIds.has(id);
                    return `<div style="color:${avail ? '#ffcc00' : '#ff6666'};font-size:11px;padding:1px 0;">
                        ${avail ? '&#9744;' : '&#9888;'} ${_esc(id)}${avail ? '' : ` <span style="color:#888;">${_esc(t('ui.dialog.mod_mismatch_not_found'))}</span>`}
                    </div>`;
                }).join('')}
            </div>`;
        }
        if (mismatch.added.length) {
            detailHtml += `<div style="margin-bottom:8px;">
                <div style="color:#88aaff;font-size:11px;margin-bottom:3px;">${_esc(t('ui.dialog.mod_mismatch_added'))}</div>
                ${mismatch.added.map(id => `<div style="color:#aaa;font-size:11px;padding:1px 0;">&#9745; ${_esc(id)}</div>`).join('')}
            </div>`;
        }

        const restoreBtnHtml = canRestore
            ? `<button id="mod-mismatch-restore" style="padding:4px 14px;background:#2a2a4e;color:#ffcc00;border:1px solid #664400;border-radius:3px;cursor:pointer;font-family:inherit;font-size:12px;">${_esc(t('ui.dialog.mod_mismatch_restore'))}</button>`
            : '';

        const overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:2000;display:flex;align-items:center;justify-content:center;';
        overlay.innerHTML = `
            <div style="background:#1a1a2e;border:1px solid #444;border-radius:6px;padding:20px 24px;max-width:420px;width:90%;font-family:inherit;box-shadow:0 4px 24px #000;">
                <div style="color:#ffaa33;font-weight:bold;margin-bottom:10px;">&#9888; ${_esc(t('ui.dialog.mod_mismatch_title'))}</div>
                <div style="color:#aaa;font-size:12px;margin-bottom:14px;">${_esc(t('ui.dialog.mod_mismatch_body'))}</div>
                ${detailHtml}
                <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:16px;justify-content:flex-end;">
                    ${restoreBtnHtml}
                    <button id="mod-mismatch-load" style="padding:4px 14px;background:#2a3a2a;color:#88cc88;border:1px solid #446644;border-radius:3px;cursor:pointer;font-family:inherit;font-size:12px;">${_esc(t('ui.dialog.mod_mismatch_load'))}</button>
                    <button id="mod-mismatch-cancel" style="padding:4px 14px;background:#2a2a2a;color:#aaa;border:1px solid #444;border-radius:3px;cursor:pointer;font-family:inherit;font-size:12px;">${_esc(t('common.cancel'))}</button>
                </div>
            </div>`;

        document.body.appendChild(overlay);

        overlay.querySelector('#mod-mismatch-cancel').addEventListener('click', () => overlay.remove());
        overlay.querySelector('#mod-mismatch-load').addEventListener('click', () => { overlay.remove(); onLoadAnyway(); });
        const restoreEl = overlay.querySelector('#mod-mismatch-restore');
        if (restoreEl) {
            restoreEl.addEventListener('click', () => {
                const savedMods = new Set(slotMeta.mods);
                markModsInitialized();
                for (const m of discovered) {
                    setModEnabled(m.id, savedMods.has(m.id));
                }
                overlay.remove();
                location.reload();
            });
        }
    }

    saveSlotsPanel.addEventListener('click', (e) => {
        const exportBtn2 = e.target.closest('.slot-export-btn[data-slot-export-key]');
        if (exportBtn2 && !exportBtn2.disabled) {
            exportSlot(exportBtn2.dataset.slotExportKey);
            return;
        }
        const btn = e.target.closest('.slot-load-btn[data-slot-key]');
        if (!btn || btn.disabled) return;
        const key = btn.dataset.slotKey;
        const slotMeta = getAllSlotsMeta()[key];
        const mismatch = _slotModMismatch(slotMeta);
        const doLoad = () => {
            saveSlotsPanel.style.display = 'none';
            modalBackdropEl.style.display = 'none';
            window.soundManager?.playSFXPitched('open_close_click', -3);
            launchGame(async game => {
                // On failure, launchGame returns to the start screen. Never bind
                // a fresh game to this slot, or the next save would overwrite it.
                if (!(await loadFromSlot(game, key))) return false;
                game.settings.primarySaveSlot = key;
                game.saveSettingsToStorage();
                return true;
            });
        };
        if (mismatch) {
            _showModMismatchModal(key, slotMeta, mismatch, doLoad);
            return;
        }
        doLoad();
    });

    const versionLabel = document.getElementById('version-label');
    if (versionLabel) versionLabel.textContent = `v${GAME_VERSION}`;

    // Shared skin manager. Created early so start screen and game use the same instance.
    const sharedSkinManager = new SkinManager();
    window._sharedSkinManager = sharedSkinManager;

    // Populate start screen skin dropdown
    const startBgCanvas = document.getElementById('start-bg-canvas');
    let startBgData = null;
    let startBgRevealed = false;

    // Dither state for start screen background
    let _startDitherMasks = null;
    let _startDitherSize = 0;
    const _startDitherCache = new Map();
    const START_DITHER_DIRS = [
        { dir: 'north', dx: 0, dy: -1 },
        { dir: 'south', dx: 0, dy: 1 },
        { dir: 'west', dx: -1, dy: 0 },
        { dir: 'east', dx: 1, dy: 0 },
    ];

    function _buildStartDitherMasks(size) {
        const depth = Math.max(1, Math.round(size * RENDER_CONFIG.ditherDepth));
        const bayer = [
            [ 0,  8,  2, 10],
            [12,  4, 14,  6],
            [ 3, 11,  1,  9],
            [15,  7, 13,  5],
        ];
        const masks = {};
        for (const dir of ['north', 'south', 'east', 'west']) {
            const canvas = document.createElement('canvas');
            canvas.width = size;
            canvas.height = size;
            const mctx = canvas.getContext('2d');
            const imageData = mctx.createImageData(size, size);
            const data = imageData.data;
            for (let y = 0; y < size; y++) {
                for (let x = 0; x < size; x++) {
                    let edgeDist;
                    if (dir === 'north') edgeDist = y;
                    else if (dir === 'south') edgeDist = (size - 1) - y;
                    else if (dir === 'west') edgeDist = x;
                    else edgeDist = (size - 1) - x;
                    if (edgeDist >= depth) continue;
                    const t = edgeDist / depth;
                    const intensity = 0.5 * (1 - t);
                    const threshold = (bayer[y % 4][x % 4] + 0.5) / 16;
                    if (intensity > threshold) {
                        const idx = (y * size + x) * 4;
                        data[idx] = 255;
                        data[idx + 1] = 255;
                        data[idx + 2] = 255;
                        data[idx + 3] = 255;
                    }
                }
            }
            mctx.putImageData(imageData, 0, 0);
            masks[dir] = canvas;
        }
        _startDitherMasks = masks;
        _startDitherSize = size;
        _startDitherCache.clear();
    }

    function _getStartDitherTile(terrain, dir, tileSize) {
        const key = terrain + ':' + dir;
        if (_startDitherCache.has(key)) return _startDitherCache.get(key);
        const sprite = sharedSkinManager.getSprite('terrain', terrain);
        if (!sprite) { _startDitherCache.set(key, null); return null; }
        const canvas = document.createElement('canvas');
        canvas.width = tileSize;
        canvas.height = tileSize;
        const c = canvas.getContext('2d');
        c.drawImage(sprite, 0, 0, tileSize, tileSize);
        c.globalCompositeOperation = 'destination-in';
        c.drawImage(_startDitherMasks[dir], 0, 0, tileSize, tileSize);
        _startDitherCache.set(key, canvas);
        return canvas;
    }

    function renderStartBackground() {
        if (!startBgCanvas) return;
        const dpr = window.devicePixelRatio || 1;
        const w = startBgCanvas.clientWidth;
        const h = startBgCanvas.clientHeight;
        startBgCanvas.width = w * dpr;
        startBgCanvas.height = h * dpr;
        const ctx = startBgCanvas.getContext('2d');
        ctx.scale(dpr, dpr);

        if (!startBgData) {
            startBgData = generateStartMap();
        }
        const { map: bgMap, width: mapW, height: mapH } = startBgData;

        const useSpriteMode = sharedSkinManager.isActive;
        const tileSize = useSpriteMode ? 16 : 14;

        if (useSpriteMode) {
            const cols = Math.ceil(w / tileSize);
            const rows = Math.ceil(h / tileSize);
            const offsetX = Math.max(0, Math.floor((mapW - cols) / 2));
            const offsetY = Math.max(0, Math.floor((mapH - rows) / 2));

            ctx.imageSmoothingEnabled = false;
            if (RENDER_CONFIG.terrainDithering && (!_startDitherMasks || _startDitherSize !== tileSize)) {
                _buildStartDitherMasks(tileSize);
            }
            for (let sy = 0; sy < rows; sy++) {
                for (let sx = 0; sx < cols; sx++) {
                    const mx = offsetX + sx;
                    const my = offsetY + sy;
                    if (mx >= mapW || my >= mapH) continue;
                    const tile = bgMap[my][mx];
                    const px = sx * tileSize;
                    const py = sy * tileSize;

                    const groundSprite = sharedSkinManager.getSprite('terrain', tile.terrain);
                    if (groundSprite) ctx.drawImage(groundSprite, px, py, tileSize, tileSize);

                    if (RENDER_CONFIG.terrainDithering && _startDitherMasks && !tile.structure && !tile.floor && !tile.resource) {
                        for (const { dir, dx, dy } of START_DITHER_DIRS) {
                            const nx = mx + dx;
                            const ny = my + dy;
                            if (nx < 0 || nx >= mapW || ny < 0 || ny >= mapH) continue;
                            const neighbor = bgMap[ny][nx];
                            if (neighbor.terrain === tile.terrain) continue;
                            const cached = _getStartDitherTile(neighbor.terrain, dir, tileSize);
                            if (cached) ctx.drawImage(cached, px, py);
                        }
                    }

                    if (tile.floor) {
                        const floorSprite = sharedSkinManager.getSprite('floors', tile.floor);
                        if (floorSprite) ctx.drawImage(floorSprite, px, py, tileSize, tileSize);
                    }
                    if (tile.structure) {
                        const structSprite = sharedSkinManager.getSprite('buildings', tile.structure);
                        if (structSprite) ctx.drawImage(structSprite, px, py, tileSize, tileSize);
                    }
                    if (tile.resource) {
                        const resSprite = sharedSkinManager.getSprite('resources', tile.resource.type);
                        if (resSprite) ctx.drawImage(resSprite, px, py, tileSize, tileSize);
                    }
                }
            }
        } else {
            const fontSize = RENDER_CONFIG.fontSize;
            const cellSize = Math.ceil(fontSize * RENDER_CONFIG.fontHeightMult);
            const cols = Math.ceil(w / cellSize);
            const rows = Math.ceil(h / cellSize);
            const offsetX = Math.max(0, Math.floor((mapW - cols) / 2));
            const offsetY = Math.max(0, Math.floor((mapH - rows) / 2));

            ctx.font = `${fontSize}px 'Courier New', monospace`;
            ctx.textBaseline = 'top';
            const textWidth = Math.ceil(ctx.measureText('M').width);
            const textOffsetX = Math.floor((cellSize - textWidth) / 2);

            for (let sy = 0; sy < rows; sy++) {
                for (let sx = 0; sx < cols; sx++) {
                    const mx = offsetX + sx;
                    const my = offsetY + sy;
                    if (mx >= mapW || my >= mapH) continue;
                    const tile = bgMap[my][mx];
                    const px = sx * cellSize;
                    const py = sy * cellSize;

                    const {char, color, bg} = getTileVisuals(tile, 'summer');
                    if (bg) {
                        ctx.fillStyle = bg;
                        ctx.fillRect(px, py, cellSize, cellSize);
                    }
                    ctx.fillStyle = color;
                    if (char === '█' || char === '▓' || char === '▒') {
                        ctx.fillRect(px, py, cellSize, cellSize);
                    } else {
                        ctx.fillText(char, px + textOffsetX, py);
                    }
                }
            }
        }
        if (!startBgRevealed) {
            startBgRevealed = true;
            startBgCanvas.style.opacity = '0.3';
        }
    }

    const startSkinSelect = document.getElementById('start-skin');
    if (startSkinSelect) {
        const savedSkin = localStorage.getItem('convocation_skin') || DEFAULT_SKIN;
        sharedSkinManager.init().then(async () => {
            const names = sharedSkinManager.getSkinNames();
            startSkinSelect.innerHTML = '';
            for (const name of names) {
                const opt = document.createElement('option');
                opt.value = name;
                opt.textContent = name === 'ascii' ? 'ASCII' : name.charAt(0).toUpperCase() + name.slice(1);
                opt.selected = name === savedSkin;
                startSkinSelect.appendChild(opt);
            }
            if (savedSkin !== 'ascii') {
                await sharedSkinManager.switchSkin(savedSkin);
            }
            renderStartBackground();
        });
        startSkinSelect.addEventListener('change', async () => {
            const skinName = startSkinSelect.value;
            if (await sharedSkinManager.switchSkin(skinName)) localStorage.setItem('convocation_skin', skinName);
            _startDitherCache.clear();
            renderStartBackground();
            refreshColonistPanelSprites();
        });
    } else {
        sharedSkinManager.init().then(() => renderStartBackground());
    }
    window.addEventListener('resize', renderStartBackground);

    if (hasSave()) {
        exportBtn.disabled = false;
    }

    const glossaryPanel = document.getElementById('glossary-panel');
    const creditsPanel = document.getElementById('credits-panel');
    const changelogPanel = document.getElementById('changelog-panel');
    const modalBackdrop = document.getElementById('modal-backdrop');
    const glossaryBody = document.getElementById('glossary-body');
    if (glossaryBody) {
        glossaryBody.innerHTML = renderGlossaryHTML();
        initGlossaryInteraction();
    }
    const creditsBody = document.getElementById('credits-body');
    if (creditsBody) {
        creditsBody.innerHTML = renderCreditsHTML();
    }
    const changelogBody = document.getElementById('changelog-body');
    if (changelogBody) {
        changelogBody.innerHTML = renderChangelogHTML();
        initChangelogInteraction();
    }

    function closeModals() {
        settingsPanel.style.display = 'none';
        glossaryPanel.style.display = 'none';
        creditsPanel.style.display = 'none';
        changelogPanel.style.display = 'none';
        const colonistsPanelEl = document.getElementById('colonists-panel');
        if (colonistsPanelEl) colonistsPanelEl.style.display = 'none';
        saveSlotsPanel.style.display = 'none';
        const modsPanelEl = document.getElementById('mods-panel');
        if (modsPanelEl) modsPanelEl.style.display = 'none';
        modalBackdrop.style.display = 'none';
    }

    async function updateStartGdriveStatus() {
        const section = document.getElementById('start-gdrive-section');
        const row = document.getElementById('start-gdrive-status-row');
        if (!section || !row) return;
        section.style.display = '';
        const connected = await getGdriveAPI().enabled().catch(() => false);
        if (connected) {
            const ts = getLastSyncTime();
            const syncLabel = ts ? new Date(ts).toLocaleString() : t('ui.start.gdrive_never');
            row.innerHTML = `<span style="color:#66ff99;font-size:11px;">&#10003; ${escapeHtml(t('ui.start.gdrive_connected'))}</span><span style="color:#888;font-size:10px;">${escapeHtml(t('ui.start.gdrive_auto_sync'))}</span><span id="start-gdrive-last-sync" style="color:#aaa;font-size:10px;flex:1;">${escapeHtml(t('ui.start.gdrive_last_synced', { time: syncLabel }))}</span><button id="start-gdrive-sync-now" class="settings-btn settings-btn-blue" style="padding:2px 8px;font-size:11px;">${escapeHtml(t('ui.start.gdrive_sync_now'))}</button><button id="start-gdrive-disconnect" class="settings-btn settings-btn-danger" style="padding:2px 8px;font-size:11px;">${escapeHtml(t('ui.start.gdrive_disconnect'))}</button>`;
            document.getElementById('start-gdrive-sync-now').addEventListener('click', async () => {
                const lbl = document.getElementById('start-gdrive-last-sync');
                const btn = document.getElementById('start-gdrive-sync-now');
                if (lbl) lbl.textContent = t('ui.start.gdrive_syncing');
                if (btn) btn.disabled = true;
                try {
                    await forceSyncNow();
                } catch {
                    // updateStartGdriveStatus below will show current stored timestamp
                }
                await updateStartGdriveStatus();
            });
            document.getElementById('start-gdrive-disconnect').addEventListener('click', async () => {
                if (!confirm(t('ui.dialog.gdrive_disconnect_confirm'))) return;
                await getGdriveAPI().revoke().catch(() => {});
                updateStartGdriveStatus();
            });
        } else {
            row.innerHTML = `<span style="color:#aaa;font-size:11px;flex:1;">${escapeHtml(t('ui.start.gdrive_not_connected'))}</span><button id="start-gdrive-connect" class="settings-btn settings-btn-blue" style="padding:2px 8px;font-size:11px;">${escapeHtml(t('ui.start.gdrive_connect'))}</button>`;
            document.getElementById('start-gdrive-connect').addEventListener('click', async () => {
                row.innerHTML = `<span style="color:#ffcc00;font-size:11px;">${escapeHtml(t('ui.start.gdrive_opening'))}</span>`;
                try {
                    await getGdriveAPI().beginAuth();
                    updateStartGdriveStatus();
                } catch {
                    row.innerHTML = `<span style="color:#ff6666;font-size:11px;">${escapeHtml(t('ui.start.gdrive_failed'))}</span><button id="start-gdrive-retry" class="settings-btn settings-btn-blue" style="padding:2px 8px;font-size:11px;">${escapeHtml(t('ui.start.gdrive_retry'))}</button>`;
                    document.getElementById('start-gdrive-retry').addEventListener('click', () => updateStartGdriveStatus().then(() => document.getElementById('start-gdrive-connect')?.click()));
                }
            });
        }
    }

    document.getElementById('start-settings').addEventListener('click', () => {
        const opening = settingsPanel.style.display === 'none';
        closeModals();
        if (opening) {
            loadStartSettings();
            settingsPanel.style.display = 'block';
            modalBackdrop.style.display = 'block';
            updateStartGdriveStatus();
        }
    });

    document.getElementById('start-glossary').addEventListener('click', () => {
        const opening = glossaryPanel.style.display === 'none';
        closeModals();
        if (opening) {
            glossaryPanel.style.display = 'block';
            modalBackdrop.style.display = 'block';
        }
    });

    document.getElementById('start-credits').addEventListener('click', () => {
        const opening = creditsPanel.style.display === 'none';
        closeModals();
        if (opening) {
            creditsPanel.style.display = 'block';
            modalBackdrop.style.display = 'block';
        }
    });

    document.getElementById('credits-changelog-btn').addEventListener('click', () => {
        creditsPanel.style.display = 'none';
        changelogPanel.style.display = 'block';
    });

    // ── Mods Panel ───────────────────────────────────────────────────────────

    initModsUI();

    // ── Colonist Customization Panel ─────────────────────────────────────────

    const colonistsPanel = document.getElementById('colonists-panel');
    const colonistSlotsContainer = document.getElementById('colonist-slots-container');

    const SKILL_POINT_TOTAL = 18;
    const SKILL_MAX = 8;
    const TRAIT_VALUE_BUDGET = 3;
    const MAX_TRAITS = 3;

    const COLONIST_SLOTS_KEY = 'rifthold_colonist_slots';

    function saveColonistSlots() {
        try {
            localStorage.setItem(COLONIST_SLOTS_KEY, JSON.stringify(colonistSlotStates));
        } catch (e) {}
    }

    function loadColonistSlots() {
        try {
            const saved = JSON.parse(localStorage.getItem(COLONIST_SLOTS_KEY));
            if (!Array.isArray(saved) || saved.length !== 3) return;
            for (let i = 0; i < 3; i++) {
                const s = saved[i];
                if (!s || typeof s !== 'object') continue;
                colonistSlotStates[i].custom = !!s.custom;
                colonistSlotStates[i].name = typeof s.name === 'string' ? s.name : '';
                colonistSlotStates[i].race = typeof s.race === 'string' ? s.race : 'human';
                colonistSlotStates[i].skills = (s.skills && typeof s.skills === 'object') ? { ...s.skills } : {};
                colonistSlotStates[i].traits = Array.isArray(s.traits) ? s.traits.filter(t => TRAITS[t]) : [];
                colonistSlotStates[i].bodyVariant = typeof s.bodyVariant === 'number' ? s.bodyVariant : null;
                colonistSlotStates[i].hairVariant = typeof s.hairVariant === 'number' ? s.hairVariant : null;
                colonistSlotStates[i].shirtVariant = typeof s.shirtVariant === 'number' ? s.shirtVariant : null;
                colonistSlotStates[i].nameColor = typeof s.nameColor === 'string' ? s.nameColor : null;
            }
        } catch (e) {}
    }

    // Holds the 3 slot states. bodyVariant/hairVariant/shirtVariant are explicit
    // appearance choices (null = random at spawn). nameColor is both the ASCII '@'
    // color and the shirt tint color.
    const colonistSlotStates = [
        { custom: false, name: '', skills: {}, traits: [], race: null, bodyVariant: null, hairVariant: null, shirtVariant: null, nameColor: null },
        { custom: false, name: '', skills: {}, traits: [], race: null, bodyVariant: null, hairVariant: null, shirtVariant: null, nameColor: null },
        { custom: false, name: '', skills: {}, traits: [], race: null, bodyVariant: null, hairVariant: null, shirtVariant: null, nameColor: null },
    ];
    loadColonistSlots();

    function initSlotState(idx) {
        const state = colonistSlotStates[idx];
        const skills = {};
        for (const key of Object.keys(SKILLS)) skills[key] = 2;
        state.skills = skills;
        state.traits = [];
        if (!state.name) {
            state.name = COLONIST_NAMES[idx % COLONIST_NAMES.length] || t('ui.start.colonist_default_name', { n: idx + 1 });
        }
    }

    function getSlotTraitValueSum(state) {
        return state.traits.reduce((sum, t) => sum + (TRAITS[t]?.value || 0), 0);
    }

    function getSlotSkillSum(state) {
        return Object.values(state.skills).reduce((s, v) => s + v, 0);
    }

    const COLONIST_COLORS = ['#ff3300', '#00ff00', '#00ffff', '#ffff00', '#a600ff', '#ababab'];

    function renderSlotSprite(canvas, slotIdx, state) {
        const size = canvas.width;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, size, size);
        const color = (state && state.nameColor) || COLONIST_COLORS[slotIdx % COLONIST_COLORS.length];
        if (sharedSkinManager.isActive) {
            const sprite = sharedSkinManager.getColonistSprite(
                slotIdx + 1, false, state.race,
                state?.bodyVariant, state?.hairVariant, state?.shirtVariant, color
            );
            if (sprite) {
                ctx.imageSmoothingEnabled = false;
                ctx.drawImage(sprite, 0, 0, size, size);
                return;
            }
        }
        ctx.fillStyle = color;
        ctx.font = `bold ${Math.floor(size * 0.65)}px monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('@', size / 2, size / 2);
    }

    function renderSlotName(el, state, slotIdx) {
        const color = (state && state.nameColor) || COLONIST_COLORS[slotIdx % COLONIST_COLORS.length];
        const name = (state && state.name) || t('ui.start.colonist_default_name', { n: slotIdx + 1 });
        el.textContent = name;
        el.style.color = color;
        el.style.textShadow = '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000';
    }

    function buildColonistSlotHTML(idx) {
        const state = colonistSlotStates[idx];
        const slotEl = document.createElement('div');
        slotEl.id = `colonist-slot-${idx}`;
        slotEl.style.cssText = 'flex:1; min-width:200px; max-width:220px; border:1px solid #444; border-radius:6px; padding:10px; background:#151528; display:flex; flex-direction:column;';

        const header = document.createElement('div');
        header.style.cssText = 'display:flex; align-items:center; gap:6px; margin-bottom:8px;';

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.id = `slot-custom-${idx}`;
        checkbox.checked = state.custom;
        checkbox.style.cssText = 'cursor:pointer; margin:0;';

        const label = document.createElement('label');
        label.htmlFor = `slot-custom-${idx}`;
        label.textContent = t('ui.start.colonist_slot', { n: idx + 1 });
        label.style.cssText = 'color:#ffcc00; font-weight:bold; cursor:pointer; flex:1;';

        header.appendChild(checkbox);
        header.appendChild(label);
        slotEl.appendChild(header);

        // Random preview (shown when not custom)
        const randomView = document.createElement('div');
        randomView.id = `slot-random-${idx}`;
        randomView.style.cssText = 'text-align:center; padding:12px 0; display:' + (state.custom ? 'none' : 'block') + ';';
        const randomCanvas = document.createElement('canvas');
        randomCanvas.width = 64;//48;
        randomCanvas.height = 64;//48;
        randomCanvas.style.cssText = 'display:block; margin:0 auto; image-rendering:pixelated;';
        const randomHint = document.createElement('div');
        randomHint.style.cssText = 'font-size:11px; color:#666; margin-top:6px;';
        randomHint.textContent = t('ui.start.random');
        randomView.appendChild(randomCanvas);
        randomView.appendChild(randomHint);
        // Draw the ? fallback immediately. Sprite may not exist.
        (function() {
            const ctx = randomCanvas.getContext('2d');
            ctx.fillStyle = '#777';
            ctx.font = 'bold 32px monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('?', 24, 24);
        })();
        slotEl.appendChild(randomView);

        // Custom editor (shown when custom)
        const customView = document.createElement('div');
        customView.id = `slot-custom-view-${idx}`;
        customView.style.display = state.custom ? 'block' : 'none';
        customView.style.flex = '1';
        slotEl.appendChild(customView);

        // Swap arrow row, sits below the card content
        const arrowRow = document.createElement('div');
        arrowRow.style.cssText = 'display:flex; justify-content:space-between; align-items:center; margin-top:10px; gap:4px;';
        const leftArrow = document.createElement('button');
        leftArrow.textContent = '◀';
        leftArrow.title = t('ui.start.shift_left');
        leftArrow.style.cssText = 'flex:1; padding:3px 0; background:#2a2a40; border:1px solid #444; color:#ccc; border-radius:3px; cursor:pointer; font-size:11px;';
        leftArrow.disabled = idx === 0;
        leftArrow.style.opacity = idx === 0 ? '0.3' : '1';
        const rightArrow = document.createElement('button');
        rightArrow.textContent = '▶';
        rightArrow.title = t('ui.start.shift_right');
        rightArrow.style.cssText = 'flex:1; padding:3px 0; background:#2a2a40; border:1px solid #444; color:#ccc; border-radius:3px; cursor:pointer; font-size:11px;';
        rightArrow.disabled = idx === colonistSlotStates.length - 1;
        rightArrow.style.opacity = idx === colonistSlotStates.length - 1 ? '0.3' : '1';
        leftArrow.addEventListener('click', () => {
            if (idx === 0) return;
            [colonistSlotStates[idx - 1], colonistSlotStates[idx]] = [colonistSlotStates[idx], colonistSlotStates[idx - 1]];
            buildColonistSlotsPanel();
        });
        rightArrow.addEventListener('click', () => {
            if (idx === colonistSlotStates.length - 1) return;
            [colonistSlotStates[idx], colonistSlotStates[idx + 1]] = [colonistSlotStates[idx + 1], colonistSlotStates[idx]];
            buildColonistSlotsPanel();
        });
        arrowRow.appendChild(leftArrow);
        arrowRow.appendChild(rightArrow);
        slotEl.appendChild(arrowRow);

        const mkTile = (selected) => {
            const t = document.createElement('div');
            t.style.cssText = 'width:26px; height:26px; border-radius:3px; cursor:pointer; display:flex; align-items:center; justify-content:center; box-sizing:border-box; border:2px solid ' + (selected ? '#ffcc00' : '#444') + ';';
            return t;
        };

        // Build a single variant row (body, hair, or shirt) into `grid`.
        // `field` is 'bodyVariant' | 'hairVariant' | 'shirtVariant'.
        // `count` is the sprite count from the active skin pack.
        // `getSpriteForVariant(v)` returns the sprite to preview (or null).
        function rebuildVariantRow(grid, previewCanvas, field, count, getSpriteForVariant) {
            grid.innerHTML = '';

            const randomTile = mkTile(state[field] == null);
            randomTile.title = t('ui.start.random');
            randomTile.style.cssText += ' background:#1a1a2e; color:#888; font-size:14px;';
            randomTile.textContent = '?';
            randomTile.addEventListener('click', () => {
                state[field] = null;
                renderSlotSprite(previewCanvas, idx, state);
                grid.querySelectorAll('div').forEach((t, i) => {
                    t.style.borderColor = i === 0 ? '#ffcc00' : '#444';
                });
                saveColonistSlots();
            });
            grid.appendChild(randomTile);

            for (let v = 1; v <= count; v++) {
                const selected = state[field] === v;
                const tile = mkTile(selected);
                tile.style.background = '#0d0d1a';
                const cv = document.createElement('canvas');
                cv.width = 32; cv.height = 32;
                cv.style.cssText = 'image-rendering:pixelated;';
                const sprite = getSpriteForVariant(v);
                if (sprite) {
                    const cctx = cv.getContext('2d');
                    cctx.imageSmoothingEnabled = false;
                    cctx.drawImage(sprite, 0, 0, 32, 32);
                }
                tile.appendChild(cv);
                tile.addEventListener('click', () => {
                    state[field] = v;
                    renderSlotSprite(previewCanvas, idx, state);
                    rebuildVariantRow(grid, previewCanvas, field, count, getSpriteForVariant);
                    saveColonistSlots();
                });
                grid.appendChild(tile);
            }
        }

        function rebuildAppearancePickers(container, previewCanvas, nameEl) {
            container.innerHTML = '';
            const usingSprites = sharedSkinManager.isActive;
            const color = state.nameColor || COLONIST_COLORS[idx % COLONIST_COLORS.length];

            // Color picker, always shown. Drives both name color and shirt tint.
            const colorRow = document.createElement('div');
            colorRow.style.cssText = 'margin-bottom:6px;';
            const colorLabel = document.createElement('div');
            colorLabel.style.cssText = 'font-size:10px; color:#888; margin-bottom:3px;';
            colorLabel.textContent = t('ui.start.color_label');
            colorRow.appendChild(colorLabel);
            const colorInputRow = document.createElement('div');
            colorInputRow.style.cssText = 'display:flex; align-items:center; gap:6px;';
            const colorInput = document.createElement('input');
            colorInput.type = 'color';
            colorInput.value = color;
            colorInput.style.cssText = 'width:44px; height:28px; padding:0; border:1px solid #555; border-radius:3px; background:none; cursor:pointer;';
            colorInput.title = t('ui.start.color_title');
            // 'input' fires on every drag. Only update the live preview, no DOM rebuild.
            colorInput.addEventListener('input', () => {
                state.nameColor = colorInput.value;
                renderSlotSprite(previewCanvas, idx, state);
                if (nameEl) renderSlotName(nameEl, state, idx);
            });
            // 'change' fires when the picker closes. Rebuild shirt thumbnails and save.
            colorInput.addEventListener('change', () => {
                state.nameColor = colorInput.value;
                renderSlotSprite(previewCanvas, idx, state);
                if (nameEl) renderSlotName(nameEl, state, idx);
                if (usingSprites) rebuildAppearancePickers(container, previewCanvas, nameEl);
                saveColonistSlots();
            });
            const colorHint = document.createElement('div');
            colorHint.style.cssText = 'font-size:10px; color:#666; line-height:1.3;';
            colorHint.textContent = t('ui.start.color_hint');
            colorHint.style.whiteSpace = 'pre-line';
            colorInputRow.appendChild(colorInput);
            colorInputRow.appendChild(colorHint);
            colorRow.appendChild(colorInputRow);
            container.appendChild(colorRow);

            if (!usingSprites) return;

            // Race picker
            const raceRow = document.createElement('div');
            raceRow.style.cssText = 'margin-bottom:6px;';
            const raceLabel = document.createElement('div');
            raceLabel.style.cssText = 'font-size:10px; color:#888; margin-bottom:3px;';
            raceLabel.textContent = t('ui.start.race');
            raceRow.appendChild(raceLabel);
            const races = ['human', 'nymph', 'ferin', 'kobalos', 'bufos'];
            const raceDropdown = document.createElement('select');
            races.forEach(race => {
                const option = document.createElement('option');
                option.text = raceName(race);
                option.value = race;
                raceDropdown.add(option);
            });

            /*if (EASTER_EGG_COLONISTS[state.name]) {
                const egg = EASTER_EGG_COLONISTS[state.name];
                state.nameColor = egg.nameColor;
                state.race = egg.race;
                state.bodyVariant = egg.bodyVariant;
                state.hairVariant = egg.hairVariant;
                state.shirtVariant = egg.shirtVariant;
                state.skills = { ...egg.skills };
                state.traits = [...egg.traits];
                rebuildCustomView();
            }*/

            state.race = raceDropdown.value;
            raceRow.appendChild(raceDropdown);
            container.appendChild(raceRow);

            // Body picker
            const bodyRow = document.createElement('div');
            bodyRow.style.cssText = 'margin-bottom:6px;';
            const bodyLabel = document.createElement('div');
            bodyLabel.style.cssText = 'font-size:10px; color:#888; margin-bottom:3px;';
            bodyLabel.textContent = t('ui.start.body');
            bodyRow.appendChild(bodyLabel);
            const bodyGrid = document.createElement('div');
            bodyGrid.style.cssText = 'display:flex; flex-wrap:wrap; gap:4px;';
            bodyRow.appendChild(bodyGrid);
            let bodyCount = 1;
            if (state.race === 'nymph') {
                bodyCount = sharedSkinManager.nymphBodyCount;
            }
            else if (state.race === 'ferin') {
                bodyCount = sharedSkinManager.ferinBodyCount;
            }
            else if (state.race === 'kobalos') {
                bodyCount = sharedSkinManager.kobalosBodyCount;
            }
            else if (state.race === 'bufos') {
                bodyCount = sharedSkinManager.bufosBodyCount;
            }
            else {
                bodyCount = sharedSkinManager.humanBodyCount;
            }
            rebuildVariantRow(bodyGrid, previewCanvas, 'bodyVariant', bodyCount,
                v => sharedSkinManager.getColonistSprite(idx + 1, false, state.race, v, 1, 1, color));
            container.appendChild(bodyRow);

            // Hair picker
            const hairRow = document.createElement('div');
            hairRow.style.cssText = 'margin-bottom:6px;';
            const hairLabel = document.createElement('div');
            hairLabel.style.cssText = 'font-size:10px; color:#888; margin-bottom:3px;';
            hairLabel.textContent = t('ui.start.hair');
            hairRow.appendChild(hairLabel);
            const hairGrid = document.createElement('div');
            hairGrid.style.cssText = 'display:flex; flex-wrap:wrap; gap:4px;';
            hairRow.appendChild(hairGrid);
            rebuildVariantRow(hairGrid, previewCanvas, 'hairVariant', sharedSkinManager.hairCount,
                v => sharedSkinManager.getColonistSprite(idx + 1, false, state.race, 1, v, 1, color));
            container.appendChild(hairRow);

            // Shirt picker, previews with current color tint
            const shirtRow = document.createElement('div');
            shirtRow.style.cssText = 'margin-bottom:6px;';
            const shirtLabel = document.createElement('div');
            shirtLabel.style.cssText = 'font-size:10px; color:#888; margin-bottom:3px;';
            shirtLabel.textContent = t('ui.start.shirt');
            shirtRow.appendChild(shirtLabel);
            const shirtGrid = document.createElement('div');
            shirtGrid.style.cssText = 'display:flex; flex-wrap:wrap; gap:4px;';
            shirtRow.appendChild(shirtGrid);
            rebuildVariantRow(shirtGrid, previewCanvas, 'shirtVariant', sharedSkinManager.shirtCount,
                v => sharedSkinManager.getColonistSprite(idx + 1, false, state.race, 1, 1, v, color));
            container.appendChild(shirtRow);

            raceDropdown.addEventListener('change', (event) => {
                state.race = event.target.value;
                let newBodyCount = 1;
                if (state.race === 'nymph') {
                    newBodyCount = sharedSkinManager.nymphBodyCount;
                }
                else if (state.race === 'ferin') {
                    newBodyCount = sharedSkinManager.ferinBodyCount;
                }
                else if (state.race === 'kobalos') {
                    newBodyCount = sharedSkinManager.kobalosBodyCount;
                }
                else if (state.race === 'bufos') {
                    newBodyCount = sharedSkinManager.bufosBodyCount;
                }
                else {
                    newBodyCount = sharedSkinManager.humanBodyCount;
                }
                renderSlotSprite(previewCanvas, idx, state);
                rebuildVariantRow(bodyGrid, previewCanvas, 'bodyVariant', newBodyCount,
                    v => sharedSkinManager.getColonistSprite(idx + 1, false, state.race, v, 1, 1, color));
                rebuildVariantRow(hairGrid, previewCanvas, 'hairVariant', sharedSkinManager.hairCount,
                    v => sharedSkinManager.getColonistSprite(idx + 1, false, state.race, 1, v, 1, color));
                rebuildVariantRow(shirtGrid, previewCanvas, 'shirtVariant', sharedSkinManager.shirtCount,
                    v => sharedSkinManager.getColonistSprite(idx + 1, false, state.race, 1, 1, v, color));
                saveColonistSlots();
            });
        }

        function rebuildCustomView() {
            customView.innerHTML = '';

            // Sprite preview at top of custom view, with colored name above it
            const spriteRow = document.createElement('div');
            spriteRow.style.cssText = 'text-align:center; margin-bottom:8px; background:#ffffff; border:1px solid #ccc; border-radius:6px; padding:10px;';
            const nameDisplay = document.createElement('div');
            nameDisplay.dataset.slotName = idx;
            nameDisplay.style.cssText = 'font-size:12px; font-weight:bold; margin-bottom:4px; font-family:monospace; min-height:16px;';
            renderSlotName(nameDisplay, state, idx);
            const spriteCanvas = document.createElement('canvas');
            spriteCanvas.width = 64;//48;
            spriteCanvas.height = 64;//48;
            spriteCanvas.style.cssText = 'display:block; margin:0 auto; image-rendering:pixelated;';
            spriteCanvas.dataset.slotSprite = idx;
            renderSlotSprite(spriteCanvas, idx, state);
            spriteRow.appendChild(nameDisplay);
            spriteRow.appendChild(spriteCanvas);
            customView.appendChild(spriteRow);

            // Name
            const nameRow = document.createElement('div');
            nameRow.style.cssText = 'margin-bottom:8px;';
            const nameLabel = document.createElement('div');
            nameLabel.textContent = t('ui.start.name');
            nameLabel.style.cssText = 'font-size:10px; color:#888; margin-bottom:2px;';
            const nameInput = document.createElement('input');
            nameInput.type = 'text';
            nameInput.value = state.name;
            nameInput.maxLength = 20;
            nameInput.style.cssText = 'width:100%; box-sizing:border-box; background:#1a1a2e; color:#ccc; border:1px solid #444; border-radius:3px; padding:3px 5px; font-family:inherit; font-size:11px;';
            nameInput.addEventListener('input', () => {
                state.name = nameInput.value.trim() || t('ui.start.colonist_default_name', { n: idx + 1 });
                if (EASTER_EGG_COLONISTS[state.name]) {
                    const egg = EASTER_EGG_COLONISTS[state.name];
                    state.nameColor = egg.nameColor;
                    state.race = egg.race;
                    state.bodyVariant = egg.bodyVariant;
                    state.hairVariant = egg.hairVariant;
                    state.shirtVariant = egg.shirtVariant;
                    state.skills = { ...egg.skills };
                    state.traits = [...egg.traits];
                    rebuildCustomView();
                }
                renderSlotName(nameDisplay, state, idx);
                saveColonistSlots();
            });
            nameRow.appendChild(nameLabel);
            nameRow.appendChild(nameInput);
            customView.appendChild(nameRow);

            // Appearance pickers (color + body/hair/shirt when a sprite pack is active)
            const appearanceSection = document.createElement('div');
            appearanceSection.style.cssText = 'margin-bottom:8px;';
            const appearanceLabel = document.createElement('div');
            appearanceLabel.style.cssText = 'font-size:10px; color:#888; margin-bottom:3px;';
            appearanceLabel.textContent = t('ui.start.appearance');
            appearanceSection.appendChild(appearanceLabel);
            const appearanceContainer = document.createElement('div');
            appearanceContainer.dataset.slotAppearance = idx;
            appearanceSection.appendChild(appearanceContainer);
            rebuildAppearancePickers(appearanceContainer, spriteCanvas, nameDisplay);
            customView.appendChild(appearanceSection);

            // Skills
            const skillsSection = document.createElement('div');
            skillsSection.style.cssText = 'margin-bottom:8px;';
            const skillsHeader = document.createElement('div');
            skillsHeader.style.cssText = 'display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;';
            const skillsLabel = document.createElement('div');
            skillsLabel.textContent = t('ui.start.skills');
            skillsLabel.style.cssText = 'font-size:10px; color:#888;';
            const skillsCount = document.createElement('div');
            skillsCount.id = `slot-skill-count-${idx}`;
            skillsCount.style.cssText = 'font-size:10px; color:#aaa;';
            skillsCount.textContent = `${getSlotSkillSum(state)} / ${SKILL_POINT_TOTAL}`;
            skillsHeader.appendChild(skillsLabel);
            skillsHeader.appendChild(skillsCount);
            skillsSection.appendChild(skillsHeader);

            for (const [skillKey, skillDef] of Object.entries(SKILLS)) {
                const row = document.createElement('div');
                row.style.cssText = 'display:flex; align-items:center; gap:4px; margin-bottom:3px;';
                const sLabel = document.createElement('div');
                sLabel.textContent = skillDef.name;
                sLabel.style.cssText = 'font-size:10px; color:#ccc; flex:1; min-width:0;';
                const decBtn = document.createElement('button');
                decBtn.textContent = '-';
                decBtn.style.cssText = 'width:18px; height:18px; padding:0; font-size:12px; line-height:1; background:#2a2a40; border:1px solid #444; color:#ccc; border-radius:2px; cursor:pointer; flex-shrink:0;';
                const valEl = document.createElement('div');
                valEl.style.cssText = 'width:18px; text-align:center; font-size:11px; color:#fff; flex-shrink:0;';
                valEl.textContent = state.skills[skillKey];
                const incBtn = document.createElement('button');
                incBtn.textContent = '+';
                incBtn.style.cssText = 'width:18px; height:18px; padding:0; font-size:12px; line-height:1; background:#2a2a40; border:1px solid #444; color:#ccc; border-radius:2px; cursor:pointer; flex-shrink:0;';

                decBtn.addEventListener('click', () => {
                    const minBase = SKILLS[skillKey].baseLevel[0];
                    if (state.skills[skillKey] > minBase) {
                        state.skills[skillKey]--;
                        valEl.textContent = state.skills[skillKey];
                        skillsCount.textContent = `${getSlotSkillSum(state)} / ${SKILL_POINT_TOTAL}`;
                        incBtn.disabled = false;
                        saveColonistSlots();
                    }
                    decBtn.disabled = state.skills[skillKey] <= minBase;
                });
                incBtn.addEventListener('click', () => {
                    const remaining = SKILL_POINT_TOTAL - getSlotSkillSum(state);
                    if (remaining > 0 && state.skills[skillKey] < SKILL_MAX) {
                        state.skills[skillKey]++;
                        valEl.textContent = state.skills[skillKey];
                        skillsCount.textContent = `${getSlotSkillSum(state)} / ${SKILL_POINT_TOTAL}`;
                        decBtn.disabled = false;
                        saveColonistSlots();
                    }
                    incBtn.disabled = (SKILL_POINT_TOTAL - getSlotSkillSum(state)) <= 0 || state.skills[skillKey] >= SKILL_MAX;
                });
                decBtn.disabled = state.skills[skillKey] <= SKILLS[skillKey].baseLevel[0];
                incBtn.disabled = (SKILL_POINT_TOTAL - getSlotSkillSum(state)) <= 0 || state.skills[skillKey] >= SKILL_MAX;

                row.appendChild(sLabel);
                row.appendChild(decBtn);
                row.appendChild(valEl);
                row.appendChild(incBtn);
                skillsSection.appendChild(row);
            }
            customView.appendChild(skillsSection);

            // Traits
            const traitsSection = document.createElement('div');
            const traitsHeader = document.createElement('div');
            traitsHeader.style.cssText = 'display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;';
            const traitsLabel = document.createElement('div');
            traitsLabel.textContent = t('ui.start.traits');
            traitsLabel.style.cssText = 'font-size:10px; color:#888;';
            const traitsBudget = document.createElement('div');
            traitsBudget.id = `slot-trait-budget-${idx}`;
            traitsBudget.style.cssText = 'font-size:10px; color:#aaa;';
            function updateTraitBudgetDisplay() {
                const used = getSlotTraitValueSum(state);
                traitsBudget.textContent = t('ui.start.trait_budget', { used, max: TRAIT_VALUE_BUDGET });
                traitsBudget.style.color = used > TRAIT_VALUE_BUDGET ? '#ff6666' : '#aaa';
            }
            updateTraitBudgetDisplay();
            traitsHeader.appendChild(traitsLabel);
            traitsHeader.appendChild(traitsBudget);
            traitsSection.appendChild(traitsHeader);

            // Selected traits
            const selectedTraitsEl = document.createElement('div');
            selectedTraitsEl.id = `slot-selected-traits-${idx}`;
            selectedTraitsEl.style.cssText = 'display:flex; flex-wrap:wrap; gap:3px; min-height:20px; margin-bottom:4px;';

            function rebuildSelectedTraits() {
                selectedTraitsEl.innerHTML = '';
                for (const traitKey of state.traits) {
                    const def = TRAITS[traitKey];
                    if (!def) continue;
                    const chip = document.createElement('span');
                    const col = def.value > 0 ? '#44cc66' : def.value < 0 ? '#ff6666' : '#888';
                    chip.style.cssText = `background:#1a1a2e; border:1px solid ${col}; border-radius:3px; padding:1px 5px; font-size:10px; color:${col}; cursor:pointer; user-select:none;`;
                    chip.title = def.description || '';
                    chip.textContent = def.name + ' ×';
                    chip.addEventListener('click', () => {
                        state.traits = state.traits.filter(t => t !== traitKey);
                        rebuildSelectedTraits();
                        rebuildTraitPicker();
                        updateTraitBudgetDisplay();
                        saveColonistSlots();
                    });
                    selectedTraitsEl.appendChild(chip);
                }
                if (state.traits.length === 0) {
                    const none = document.createElement('span');
                    none.style.cssText = 'font-size:10px; color:#555; font-style:italic;';
                    none.textContent = t('ui.start.no_traits');
                    selectedTraitsEl.appendChild(none);
                }
            }
            rebuildSelectedTraits();
            traitsSection.appendChild(selectedTraitsEl);

            // Trait picker dropdown
            const pickerLabel = document.createElement('div');
            pickerLabel.style.cssText = 'font-size:10px; color:#666; margin-bottom:2px;';
            pickerLabel.textContent = t('ui.start.add_trait');
            traitsSection.appendChild(pickerLabel);

            const pickerSelect = document.createElement('select');
            pickerSelect.style.cssText = 'width:100%; background:#1a1a2e; color:#ccc; border:1px solid #444; border-radius:3px; padding:2px 4px; font-family:inherit; font-size:10px;';

            function rebuildTraitPicker() {
                pickerSelect.innerHTML = '';
                const placeholder = document.createElement('option');
                placeholder.value = '';
                placeholder.textContent = t('ui.start.select_placeholder');
                pickerSelect.appendChild(placeholder);

                const usedBudget = getSlotTraitValueSum(state);
                    for (const [key, def] of Object.entries(TRAITS)) {
                        if (state.traits.includes(key)) continue;
                        if (state.traits.length >= MAX_TRAITS) continue;
                        // Check exclusions
                        const excluded = TRAIT_EXCLUSIONS.some(pair => pair.includes(key) && state.traits.some(t => pair.includes(t)));
                        if (excluded) continue;
                        // Check if adding this would exceed budget (only block strictly positive cost traits)
                        const newBudget = usedBudget + def.value;
                        if (newBudget > TRAIT_VALUE_BUDGET) continue;

                        const opt = document.createElement('option');
                        opt.value = key;
                        const sign = def.value > 0 ? `+${def.value}` : `${def.value}`;
                        const valStr = def.value !== 0 ? ` (${sign})` : ' (0)';
                        opt.textContent = `${def.name}${valStr}`;
                        pickerSelect.appendChild(opt);
                    }
                }
                rebuildTraitPicker();

                pickerSelect.addEventListener('change', () => {
                    const key = pickerSelect.value;
                    if (!key) return;
                    const def = TRAITS[key];
                    if (!def) return;
                    const newBudget = getSlotTraitValueSum(state) + def.value;
                    if (newBudget > TRAIT_VALUE_BUDGET) return;
                    if (state.traits.length >= MAX_TRAITS) return;
                    state.traits.push(key);
                    pickerSelect.value = '';
                    rebuildSelectedTraits();
                    rebuildTraitPicker();
                    updateTraitBudgetDisplay();
                    saveColonistSlots();
                });
                traitsSection.appendChild(pickerSelect);

                customView.appendChild(traitsSection);
        }

        rebuildCustomView();

        // Expose a refresh hook so buildColonistSlotsPanel can update sprites after skin load
        slotEl._refreshSprites = () => {
            renderSlotSprite(randomCanvas, idx, state);
            const sc = customView.querySelector('[data-slot-sprite]');
            if (sc) renderSlotSprite(sc, idx, state);
            // The active pack may have changed. Rebuild the appearance pickers.
            const ac = customView.querySelector('[data-slot-appearance]');
            const nd = customView.querySelector('[data-slot-name]');
            if (ac && sc) rebuildAppearancePickers(ac, sc, nd);
        };

        checkbox.addEventListener('change', () => {
            state.custom = checkbox.checked;
            randomView.style.display = state.custom ? 'none' : 'block';
            customView.style.display = state.custom ? 'block' : 'none';
            if (state.custom) {
                initSlotState(idx);
                rebuildCustomView();
            } else {
                renderSlotSprite(randomCanvas, idx, state);
            }
            saveColonistSlots();
        });

        return slotEl;
    }

    function buildColonistSlotsPanel() {
        colonistSlotsContainer.innerHTML = '';
        for (let i = 0; i < 3; i++) {
            colonistSlotsContainer.appendChild(buildColonistSlotHTML(i));
        }
        saveColonistSlots();
    }

    function refreshColonistPanelSprites() {
        if (colonistsPanel.style.display === 'none') return;
        for (const el of colonistSlotsContainer.children) {
            el._refreshSprites?.();
        }
    }

    function readCustomColonistDefs() {
        const result = [];
        let anyCustom = false;
        for (const state of colonistSlotStates) {
            if (state.custom) {
                anyCustom = true;
                result.push({
                    name: state.name,
                    skills: { ...state.skills },
                    traits: [...state.traits],
                    race: state.race,
                    bodyVariant: state.bodyVariant,
                    hairVariant: state.hairVariant,
                    shirtVariant: state.shirtVariant,
                    nameColor: state.nameColor,
                });
            } else {
                result.push(null);
            }
        }
        return anyCustom ? result : null;
    }

    document.getElementById('start-colonists').addEventListener('click', () => {
        const opening = colonistsPanel.style.display === 'none';
        closeModals();
        if (opening) {
            buildColonistSlotsPanel();
            colonistsPanel.style.display = 'block';
            modalBackdrop.style.display = 'block';
        }
    });

    // Colonist panel: delegate button clicks to button_click, select/change to button_click.
    // data-modal-close (× button) is handled by the start-screen delegated listener.
    colonistsPanel.addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (btn && !btn.hasAttribute('data-modal-close')) {
            SoundManager.playSFXPitched('button_click', 0);
        }
    });
    colonistsPanel.addEventListener('change', (e) => {
        if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') {
            SoundManager.playSFXPitched('button_click', 0);
        }
    });

    modalBackdrop.addEventListener('click', closeModals);

    let _loadingSettings = false;

    function saveStartSettings() {
        if (_loadingSettings) return;
        try {
            const s = JSON.parse(localStorage.getItem('colony_settings') || '{}');
            s.autoPauseHostile = document.getElementById('start-autopause-hostile').checked;
            s.autoPauseEvent = document.getElementById('start-autopause-event').checked;
            s.autoPauseCaravan = document.getElementById('start-autopause-caravan').checked;
            s.pauseOnDeath = document.getElementById('start-pause-death').checked;
            s.pauseOnLowHealth = document.getElementById('start-pause-low-health').checked;
            s.pauseOnResearch = document.getElementById('start-pause-research').checked;
            s.demoMode = document.getElementById('start-demo-mode').checked;
            s.autoCookTarget = parseInt(document.getElementById('start-autocook').value) || 0;
            s.autoSaveInterval = parseInt(document.getElementById('start-autosave').value) || 0;
            s.showOverlays = document.getElementById('start-overlays').checked;
            s.showDamageFlash = document.getElementById('start-damage-flash').checked;
            s.enableScreenShake = document.getElementById('start-screen-shake').checked;
            s.showCombatParticles = document.getElementById('start-combat-particles').checked;
            s.showProjectiles = document.getElementById('start-projectiles').checked;
            s.showEquipmentOverlays = document.getElementById('start-equip-overlays').checked;
            s.showColonistHighlight = document.getElementById('start-colonist-highlight').checked;
            s.showProgressBars = document.getElementById('start-progress-bars').checked;
            s.showPortalPath = document.getElementById('start-portal-path').checked;
            s.showBreathing = document.getElementById('start-breathing').checked;
            s.showWalkSway = document.getElementById('start-walk-sway').checked;
            s.showAttackSwing = document.getElementById('start-attack-swing').checked;
            s.showActionAnimations = document.getElementById('start-action-anims').checked;
            s.showTreeSway = document.getElementById('start-tree-sway').checked;
            s.showTerrainDetail = document.getElementById('start-terrain-detail').checked;
            s.showExpeditionExtras = document.getElementById('start-expedition-extras').checked;
            s.reduceMotion = document.getElementById('start-reduce-motion').checked;
            s.showNightLighting = document.getElementById('start-night').checked;
            s.showWeatherParticles = document.getElementById('start-weather').checked;
            s.particleDensity = parseInt(document.getElementById('start-particle-density').value) || 100;
            s.showMinimap = document.getElementById('start-minimap').checked;
            s.showFps = document.getElementById('start-fps').checked;
            s.fpsCap = document.getElementById('start-fps-cap').checked ? 30 : 60;
            s.enableFullscreen = document.getElementById('start-fullscreen').checked;
            s.showCrtScanlines = document.getElementById('start-crt-scanlines').checked;
            s.showCrtWarp = document.getElementById('start-crt-warp').checked;
            s.ditherDistance = document.getElementById('start-dither-dist').value;
            s.ditherQuality = document.getElementById('start-dither-qual').value;
            s.darkenOnPause = document.getElementById('start-darken-pause').checked;
            s.toolbarMode = document.getElementById('start-toolbar-mode').value;
            s.largeClickTargets = document.getElementById('start-large-clicks').checked;
            s.haptics = document.getElementById('start-haptics').checked;
            s.showObjectives = document.getElementById('start-objectives').checked;
            s.pauseOnFocusLoss = document.getElementById('start-pause-focus').checked;
            s.colorblindMode = document.getElementById('start-colorblind').value;
            s.notificationDuration = parseInt(document.getElementById('start-notif-dur').value) || 100;
            s.layoutMode = document.getElementById('start-layout-mode').value;
            s.temperatureUnit = document.getElementById('start-temp-unit').value;
            s.musicVolume = parseInt(document.getElementById('start-music-vol').value);
            s.sfxVolume = parseInt(document.getElementById('start-sfx-vol').value);
            s.showColonistNames = document.getElementById('start-names').value;
            s.uiFontScale = parseFloat(document.getElementById('start-ui-font-size').value) || 1;
            s.uiFontAuto = document.getElementById('start-ui-font-auto').checked;
            localStorage.setItem('colony_settings', JSON.stringify(s));
            if (SoundManager) {
                SoundManager.setMusicVolume(parseInt(document.getElementById('start-music-vol').value));
                SoundManager.setSFXVolume(parseInt(document.getElementById('start-sfx-vol').value));
            }
            _setFullscreen(s.enableFullscreen);
        } catch (e) {}
    }

    function syncDemoBanner() {
        const demo = document.getElementById('start-demo-mode').checked;
        document.getElementById('demo-banner-start').style.display = demo ? '' : 'none';
        const devTab = document.querySelector('[data-start-tab-btn="devtools"]');
        if (devTab) devTab.style.display = (demo || !isDevMode()) ? 'none' : '';
    }
    document.getElementById('start-demo-mode').addEventListener('change', syncDemoBanner);
    // The Demo Mode toggle is a dev-only control, shown only with ?dev in the URL.
    if (isDevMode()) document.getElementById('start-demo-mode-row').style.display = '';

    function loadStartSettings() {
        _loadingSettings = true;
        try {
            const s = JSON.parse(localStorage.getItem('colony_settings'));
            if (!s) {
                // First run on a phone: match the Game defaults for touch screens.
                if (_isMobileApp || isTouchUI()) _applyTouchStartScreenDefaults();
                return;
            }
            if (s.autoPauseHostile != null) document.getElementById('start-autopause-hostile').checked = s.autoPauseHostile;
            if (s.autoPauseEvent != null) document.getElementById('start-autopause-event').checked = s.autoPauseEvent;
            if (s.autoPauseCaravan != null) document.getElementById('start-autopause-caravan').checked = s.autoPauseCaravan;
            if (s.pauseOnDeath != null) document.getElementById('start-pause-death').checked = s.pauseOnDeath;
            if (s.pauseOnLowHealth != null) document.getElementById('start-pause-low-health').checked = s.pauseOnLowHealth;
            if (s.pauseOnResearch != null) document.getElementById('start-pause-research').checked = s.pauseOnResearch;
            if (s.demoMode != null) document.getElementById('start-demo-mode').checked = s.demoMode;
            if (s.autoCookTarget != null) document.getElementById('start-autocook').value = s.autoCookTarget;
            if (s.autoSaveInterval != null) document.getElementById('start-autosave').value = s.autoSaveInterval;
            if (s.showOverlays != null) document.getElementById('start-overlays').checked = s.showOverlays;
            if (s.showDamageFlash != null) document.getElementById('start-damage-flash').checked = s.showDamageFlash;
            if (s.enableScreenShake != null) document.getElementById('start-screen-shake').checked = s.enableScreenShake;
            if (s.showCombatParticles != null) document.getElementById('start-combat-particles').checked = s.showCombatParticles;
            if (s.showProjectiles != null) document.getElementById('start-projectiles').checked = s.showProjectiles;
            if (s.showEquipmentOverlays != null) document.getElementById('start-equip-overlays').checked = s.showEquipmentOverlays;
            if (s.showColonistHighlight != null) document.getElementById('start-colonist-highlight').checked = s.showColonistHighlight;
            if (s.showProgressBars != null) document.getElementById('start-progress-bars').checked = s.showProgressBars;
            if (s.showPortalPath != null) document.getElementById('start-portal-path').checked = s.showPortalPath;
            if (s.showBreathing != null) document.getElementById('start-breathing').checked = s.showBreathing;
            if (s.showWalkSway != null) document.getElementById('start-walk-sway').checked = s.showWalkSway;
            if (s.showAttackSwing != null) document.getElementById('start-attack-swing').checked = s.showAttackSwing;
            if (s.showActionAnimations != null) document.getElementById('start-action-anims').checked = s.showActionAnimations;
            if (s.showTreeSway != null) document.getElementById('start-tree-sway').checked = s.showTreeSway;
            if (s.showTerrainDetail != null) document.getElementById('start-terrain-detail').checked = s.showTerrainDetail;
            if (s.showExpeditionExtras != null) document.getElementById('start-expedition-extras').checked = s.showExpeditionExtras;
            if (s.reduceMotion != null) document.getElementById('start-reduce-motion').checked = s.reduceMotion;
            if (s.showNightLighting != null) document.getElementById('start-night').checked = s.showNightLighting;
            if (s.showWeatherParticles != null) document.getElementById('start-weather').checked = s.showWeatherParticles;
            if (s.particleDensity != null) { document.getElementById('start-particle-density').value = s.particleDensity; document.getElementById('start-particle-density-val').textContent = s.particleDensity + '%'; }
            if (s.showMinimap != null) document.getElementById('start-minimap').checked = s.showMinimap;
            if (s.showFps != null) document.getElementById('start-fps').checked = s.showFps;
            if (s.fpsCap != null) document.getElementById('start-fps-cap').checked = s.fpsCap === 30;
            if (s.enableFullscreen != null) document.getElementById('start-fullscreen').checked = s.enableFullscreen;
            if (s.showCrtScanlines != null) document.getElementById('start-crt-scanlines').checked = s.showCrtScanlines;
            if (s.showCrtWarp != null) document.getElementById('start-crt-warp').checked = s.showCrtWarp;
            if (s.ditherDistance != null) document.getElementById('start-dither-dist').value = s.ditherDistance;
            if (s.ditherQuality != null) document.getElementById('start-dither-qual').value = s.ditherQuality;
            if (s.darkenOnPause != null) document.getElementById('start-darken-pause').checked = s.darkenOnPause;
            if (s.toolbarMode != null) document.getElementById('start-toolbar-mode').value = s.toolbarMode;
            if (s.largeClickTargets != null) document.getElementById('start-large-clicks').checked = s.largeClickTargets;
            if (s.haptics != null) document.getElementById('start-haptics').checked = s.haptics;
            if (s.showObjectives != null) document.getElementById('start-objectives').checked = s.showObjectives;
            if (s.pauseOnFocusLoss != null) document.getElementById('start-pause-focus').checked = s.pauseOnFocusLoss;
            if (s.colorblindMode != null) document.getElementById('start-colorblind').value = s.colorblindMode;
            if (s.notificationDuration != null) document.getElementById('start-notif-dur').value = s.notificationDuration;
            if (s.layoutMode != null) document.getElementById('start-layout-mode').value = s.layoutMode;
            if (s.temperatureUnit != null) document.getElementById('start-temp-unit').value = s.temperatureUnit;
            if (s.musicVolume != null) { document.getElementById('start-music-vol').value = s.musicVolume; document.getElementById('start-music-vol-val').textContent = s.musicVolume; }
            if (s.sfxVolume != null) { document.getElementById('start-sfx-vol').value = s.sfxVolume; document.getElementById('start-sfx-vol-val').textContent = s.sfxVolume; }
            if (s.showColonistNames != null) document.getElementById('start-names').value = s.showColonistNames;
            if (s.uiFontScale != null) { document.getElementById('start-ui-font-size').value = s.uiFontScale; document.getElementById('start-ui-font-val').textContent = _fontScaleLabel(s.uiFontScale); }
            else if (s.uiFontSize != null) { const sc = s.uiFontSize / 12; document.getElementById('start-ui-font-size').value = sc; document.getElementById('start-ui-font-val').textContent = _fontScaleLabel(sc); }
            // Same migration as the Game constructor: the old default size becomes Auto.
            const fontAuto = s.uiFontAuto ?? [undefined, 1, TOUCH_UI_FONT_SCALE].includes(s.uiFontScale ?? (s.uiFontSize != null ? s.uiFontSize / 12 : undefined));
            document.getElementById('start-ui-font-auto').checked = fontAuto;
            _syncStartFontAuto();
            if (SoundManager) {
                SoundManager.setMusicVolume(parseInt(document.getElementById('start-music-vol').value));
                SoundManager.setSFXVolume(parseInt(document.getElementById('start-sfx-vol').value));
            }
            syncDemoBanner();
        } catch (e) {} finally {
            _loadingSettings = false;
        }
    }

    document.getElementById('start-settings-panel').addEventListener('change', saveStartSettings);
    document.getElementById('start-settings-panel').addEventListener('input', saveStartSettings);

    // Font size: ticking Auto moves the slider to the auto size; moving the slider turns Auto off.
    document.getElementById('start-ui-font-auto').addEventListener('change', _syncStartFontAuto);
    document.getElementById('start-ui-font-size').addEventListener('input', () => {
        document.getElementById('start-ui-font-auto').checked = false;
        applyUIFontSetting(_startFontSettings());
    });

    // Language: the table is loaded once in boot.js, so a change is stored and
    // applies on restart. Nothing is in progress on the start screen, so it
    // offers to restart right away.
    const languageSelect = document.getElementById('start-language');
    const languageNote = document.getElementById('start-language-note');
    languageSelect.innerHTML = _languageOptionsHtml(_storedLanguage());
    languageNote.style.display = _storedLanguage() === getLanguage() ? 'none' : '';
    languageSelect.addEventListener('change', () => {
        setStoredLanguage(languageSelect.value);
        languageNote.style.display = languageSelect.value === getLanguage() ? 'none' : '';
    });
    document.getElementById('start-language-restart').addEventListener('click', () => location.reload());

    function _syncFullscreenState(isFs) {
        const startCb = document.getElementById('start-fullscreen');
        if (startCb) startCb.checked = isFs;
        try {
            const s = JSON.parse(localStorage.getItem('colony_settings') || '{}');
            s.enableFullscreen = isFs;
            localStorage.setItem('colony_settings', JSON.stringify(s));
        } catch (e) {}
        if (window.game) {
            window.game.settings.enableFullscreen = isFs;
            window.game.saveSettingsToStorage();
        }
    }

    if (window.electronAPI?.onFullscreenChanged) {
        window.electronAPI.onFullscreenChanged(_syncFullscreenState);
    }

    if (window.electronAPI?.quit) {
        document.getElementById('start-quit').style.display = '';
        document.getElementById('start-quit').addEventListener('click', () => {
            window.electronAPI.quit();
        });
    }
    document.addEventListener('fullscreenchange', () => {
        _syncFullscreenState(!!document.fullscreenElement);
    });

    // Start-screen settings tabs (General / Graphics / Controls). Sections are
    // tagged with data-start-tab. We toggle visibility rather than re-render.
    function setStartSettingsTab(tab) {
        document.querySelectorAll('#start-settings-panel [data-start-tab]').forEach(el => {
            el.style.display = el.getAttribute('data-start-tab') === tab ? '' : 'none';
        });
        document.querySelectorAll('#start-settings-panel [data-start-tab-btn]').forEach(btn => {
            const active = btn.getAttribute('data-start-tab-btn') === tab;
            btn.classList.toggle('active', active);
            btn.style.background = active ? '#2a2a4e' : '#16162a';
            btn.style.color = active ? '#ffcc00' : '#999';
        });
        if (tab === 'controls') renderStartKeybindings();
        if (tab === 'general') updateStartGdriveStatus();
    }
    document.querySelectorAll('#start-settings-panel [data-start-tab-btn]').forEach(btn => {
        btn.addEventListener('click', () => setStartSettingsTab(btn.getAttribute('data-start-tab-btn')));
    });

    // Render the rebindable-key rows into the start-screen Controls tab. There is
    // no Game instance yet, so binding capture works directly against localStorage
    // via the shared keybindings-ui helper (window.startRebindKey below).
    function renderStartKeybindings() {
        const host = document.getElementById('start-keybindings');
        if (host) host.innerHTML = keybindingRowsHtml('window.startRebindKey', 'window.startResetKey');
    }
    window.startRebindKey = (action, btn) => {
        beginRebindCapture(
            action, btn,
            () => renderStartKeybindings(),
            (key) => { btn.title = t('ui.start.key_reserved', { key: formatKeyLabel(key) }); }
        );
    };
    window.startResetKey = (action) => {
        resetStoredBinding(action);
        renderStartKeybindings();
    };

    document.getElementById('start-reset-keybinds').addEventListener('click', () => {
        clearStoredBindings();
        renderStartKeybindings();
    });

    document.getElementById('start-reset-defaults').addEventListener('click', () => {
        // Back to the sprite skin, and show it in the background preview too.
        const skinSelect = document.getElementById('start-skin');
        if (skinSelect.value !== DEFAULT_SKIN) {
            skinSelect.value = DEFAULT_SKIN;
            skinSelect.dispatchEvent(new Event('change'));
        }
        document.getElementById('start-names').value = 'selected';
        document.getElementById('start-ui-font-size').value = 1;
        document.getElementById('start-ui-font-val').textContent = t('ui.start.font_medium');
        document.getElementById('start-ui-font-auto').checked = true;
        _syncStartFontAuto();
        document.getElementById('start-autopause-hostile').checked = true;
        document.getElementById('start-autopause-event').checked = true;
        document.getElementById('start-autopause-caravan').checked = false;
        document.getElementById('start-pause-death').checked = true;
        document.getElementById('start-pause-low-health').checked = true;
        document.getElementById('start-pause-research').checked = true;
        document.getElementById('start-peaceful-check').checked = false;
        document.getElementById('start-demo-mode').checked = false;
        document.getElementById('start-autocook').value = '0';
        document.getElementById('start-autosave').value = '24';
        document.getElementById('start-overlays').checked = true;
        document.getElementById('start-damage-flash').checked = true;
        document.getElementById('start-screen-shake').checked = true;
        document.getElementById('start-combat-particles').checked = true;
        document.getElementById('start-projectiles').checked = true;
        document.getElementById('start-progress-bars').checked = true;
        document.getElementById('start-portal-path').checked = true;
        document.getElementById('start-breathing').checked = true;
        document.getElementById('start-walk-sway').checked = true;
        document.getElementById('start-attack-swing').checked = true;
        document.getElementById('start-expedition-extras').checked = true;
        document.getElementById('start-reduce-motion').checked = false;
        document.getElementById('start-night').checked = true;
        document.getElementById('start-weather').checked = true;
        document.getElementById('start-particle-density').value = 100;
        document.getElementById('start-particle-density-val').textContent = '100%';
        document.getElementById('start-minimap').checked = true;
        document.getElementById('start-equip-overlays').checked = true;
        document.getElementById('start-fullscreen').checked = false;
        document.getElementById('start-fps').checked = false;
        document.getElementById('start-fps-cap').checked = false;
        document.getElementById('start-crt-scanlines').checked = true;
        document.getElementById('start-crt-warp').checked = true;
        document.getElementById('start-dither-dist').value = 'light';
        document.getElementById('start-dither-qual').value = 'medium';
        document.getElementById('start-darken-pause').checked = true;
        document.getElementById('start-toolbar-mode').value = 'auto';
        document.getElementById('start-large-clicks').checked = false;
        document.getElementById('start-pause-focus').checked = true;
        document.getElementById('start-colorblind').value = 'none';
        document.getElementById('start-notif-dur').value = '100';
        document.getElementById('start-layout-mode').value = 'auto';
        document.getElementById('start-haptics').checked = true;
        document.getElementById('start-objectives').checked = true;
        if (_isMobileApp || isTouchUI()) _applyTouchStartScreenDefaults();
        document.getElementById('start-temp-unit').value = 'F';
        document.getElementById('start-music-vol').value = 50;
        document.getElementById('start-music-vol-val').textContent = '50';
        document.getElementById('start-sfx-vol').value = 50;
        document.getElementById('start-sfx-vol-val').textContent = '50';
        saveStartSettings();
        syncDemoBanner();
        if (SoundManager) {
            SoundManager.setMusicVolume(parseInt(document.getElementById('start-music-vol').value));
            SoundManager.setSFXVolume(parseInt(document.getElementById('start-sfx-vol').value));
        }
    });

    // Return from a game (outro, failed load) to the start screen, discarding it.
    // window.game falls back to the #game element (named access) when unset,
    // hence the instanceof checks.
    function returnToStartScreen() {
        if (window.game instanceof Game) window.game.destroy();
        window.game = null;
        gameContainer.style.display = 'none';
        startScreen.style.display = '';
        window.soundManager?.playMusic('menu_theme');
    }

    // The game shell (footer tabs, panel overlay, resize handles) is static DOM
    // shared by every Game, so its listeners are attached once per page.
    let gameShellInitialized = false;

    // Shared transition from start screen into active game. `setup` may return
    // false to signal a failed load: the Game is discarded and the player is
    // returned to the start screen.
    function launchGame(setup) {
        if (window.game instanceof Game) window.game.destroy();
        startScreen.style.display = 'none';
        gameContainer.style.display = 'grid';
        if (!gameShellInitialized) {
            gameShellInitialized = true;
            initFooterTabs();
            initPanelOverlay();
            initResizeHandles(fitGameFont);
        }
        // A non-auto Layout mode is applied once the game's settings load (setLayoutMode).
        _syncAutoTabbedClass('auto');
        if (_autoWantsTabbed()) setFooterMode(true);
        requestAnimationFrame(async () => {
            fitGameFont();
            const game = new Game();
            // setup may be async (loading a slot now decompresses off the main
            // thread), so await it before start() to avoid starting on unloaded state.
            let ok;
            try {
                ok = await setup(game);
            } catch (e) {
                console.error('Game setup failed:', e);
                ok = false;
            }
            if (ok === false) {
                game.destroy();
                returnToStartScreen();
                alert(t('ui.dialog.save_load_failed'));
                return;
            }
            game._resetTransientState();
            window.soundManager.stopMusic();
            // Pick the track updateMusicState would settle on for this state
            // (season / weather / combat) instead of a fixed one.
            window.soundManager.updateMusicState(game);
            SoundManager.setMusicVolume(game.settings.musicVolume);
            SoundManager.setSFXVolume(game.settings.sfxVolume);
            const tm = game.settings.toolbarMode || (game.settings.alwaysShowToolbar ? 'always' : 'auto');
            game.settings.toolbarMode = tm;
            const toolbar = document.getElementById('touch-toolbar');
            if (tm === 'always') toolbar.style.display = 'flex';
            else if (tm === 'never') toolbar.style.display = 'none';
            document.getElementById('game-container').classList.toggle('large-targets', !!game.settings.largeClickTargets);
            if (game.settings.colorblindMode && game.settings.colorblindMode !== 'none') {
                document.getElementById('game-container').setAttribute('data-colorblind', game.settings.colorblindMode);
            }
            fitGameFont();
            game.start();
        });
    }

    loadStartSettings();
    SoundManager.init();
    window.soundManager = SoundManager;
    window.soundManager.setMusicVolume(parseInt(document.getElementById('start-music-vol').value));
    window.soundManager.setSFXVolume(parseInt(document.getElementById('start-sfx-vol').value));

    function startMenuMusic() {
        window.soundManager.playMusic('menu_theme');
        document.removeEventListener('click', startMenuMusic);
        document.removeEventListener('keydown', startMenuMusic);
        document.removeEventListener('touchstart', startMenuMusic);
    }
    if (SoundManager.ctx && SoundManager.ctx.state === 'running') {
        window.soundManager.playMusic('menu_theme');
    } else {
        document.addEventListener('click', startMenuMusic);
        document.addEventListener('keydown', startMenuMusic);
        document.addEventListener('touchstart', startMenuMusic);
    }

    // Single delegated listener owns all start-screen sounds — no button plays two sounds.
    // data-modal-open  → open_close_click +3 when opening, -3 when toggling closed
    // data-modal-close → open_close_click -3
    // backdrop click   → open_close_click -3  (wired separately on modalBackdrop)
    // credits-changelog-btn → open_close_click +3  (wired separately above)
    // everything else  → button_click 0
    document.getElementById('start-screen').addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;
        if (btn.hasAttribute('data-modal-close')) {
            // Handled by the document-level listener below — don't double-fire.
        } else if (btn.hasAttribute('data-modal-open')) {
            // After the handler runs, check if a modal is now open
            requestAnimationFrame(() => {
                const nowOpen = [settingsPanel, glossaryPanel, creditsPanel, changelogPanel, colonistsPanel]
                    .some(p => p && p.style.display !== 'none');
                SoundManager.playSFXPitched('open_close_click', nowOpen ? 3 : -3);
            });
        } else {
            SoundManager.playSFXPitched('button_click', 0);
        }
    });
    modalBackdrop.addEventListener('click', () => SoundManager.playSFXPitched('open_close_click', -3));
    document.getElementById('credits-changelog-btn').addEventListener('click', () => SoundManager.playSFXPitched('open_close_click', 3));

    // Panels (glossary, credits, colonists etc.) are siblings of #start-screen, not children,
    // so the start-screen delegated listener never sees their × buttons. Catch them here.
    document.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-modal-close]');
        if (btn) SoundManager.playSFXPitched('open_close_click', -3);
    });

    // Asks how familiar the player is with colony sims so the tutorial can fit them.
    // `onChoose(level)` gets 'none' | 'some' | 'veteran', or null to leave tutorial settings as they are.
    const WORLD_PRESETS = {
        small: {
            mapWidth: 128, mapHeight: 128,
            maxAnimals: 30, animalSearchRadius: 20,
            maxNodes: 20000, raiderSearchRadius: 100,
        },
        medium: {
            mapWidth: 256, mapHeight: 256,
            maxAnimals: 80, animalSearchRadius: 30,
            maxNodes: 80000, raiderSearchRadius: 150,
        },
        large: {
            mapWidth: 384, mapHeight: 384,
            maxAnimals: 150, animalSearchRadius: 40,
            maxNodes: 180000, raiderSearchRadius: 200,
        },
    };

    function applyWorldPreset(size) {
        const p = WORLD_PRESETS[size] || WORLD_PRESETS.large;
        CONFIG.MAP_WIDTH           = p.mapWidth;
        CONFIG.MAP_HEIGHT          = p.mapHeight;
        WILDLIFE_CONFIG.maxCount   = p.maxAnimals;
        WILDLIFE_CONFIG.animalSearchRadius = p.animalSearchRadius;
        PATHFINDING_CONFIG.maxNodes         = p.maxNodes;
        PATHFINDING_CONFIG.raiderSearchRadius = p.raiderSearchRadius;
    }

    // Dev tooling (trailer director) starts games from code, skipping the start screens.
    window.__riftholdDev = { launchGame, applyWorldPreset };

    function promptWorldSize(onChoose) {
        const modal = document.getElementById('world-size-modal');
        if (!modal) { onChoose(); return; }

        let stored = {};
        try { stored = JSON.parse(localStorage.getItem('colony_settings')) || {}; } catch (e) { /* ignore */ }
        const current = stored.worldSize || 'large';
        modal.querySelectorAll('[data-world-size]').forEach(btn => {
            btn.classList.toggle('selected', btn.dataset.worldSize === current);
        });

        // Figures come from the same presets, generator params and blueprint library used
        // to build the world, so the dialog cannot drift from what the player actually gets.
        // Every map gets every core ruin, so the core count is the same for all sizes.
        const cores = Object.keys(LANDMARK_BLUEPRINTS).length;
        const ruinParams = MAP_GENERATORS.find(g => g.name === 'ruins')?.params;
        modal.querySelectorAll('[data-world-stats]').forEach(el => {
            const p = WORLD_PRESETS[el.dataset.worldStats];
            if (!p) return;

            // Mirrors generateRuins / generateCrypts in map.js.
            const area = p.mapWidth * p.mapHeight;
            const ruins = ruinParams?.tilesPer
                ? Math.max(ruinParams.minCount ?? 1, Math.round(area / ruinParams.tilesPer))
                : (ruinParams?.count || 1);
            const crypts = CRYPT_CONFIG.anchors.length + (CRYPT_CONFIG.extras[p.mapWidth]?.length
                ?? Math.max(0, Math.round(area / CRYPT_CONFIG.fallbackTilesPer) - CRYPT_CONFIG.anchors.length));
            const rivers = p.mapWidth >= 384 ? 2 : 1;
            const colony = WORLD_SIZE_COLONY[p.mapWidth];

            const lines = [
                t('ui.start.world_max_wildlife', { n: p.maxAnimals }),
                t('ui.start.world_crypts', { n: crypts }),
                t('ui.start.world_core_ruins', { n: cores }),
                t('ui.start.world_other_ruins', { n: ruins }),
                t('ui.start.world_rivers', { n: rivers }),
                t('ui.start.world_max_colonists', { n: colony.capMax, per: colony.capPerMilestone }),
            ];
            el.replaceChildren(...lines.map(text => {
                const row = document.createElement('div');
                row.textContent = text;
                return row;
            }));
        });

        modal.style.display = 'flex';
        const close = () => { modal.style.display = 'none'; modal.onclick = null; };
        modal.onclick = (e) => {
            const choice = e.target.closest('[data-world-size]');
            if (choice) {
                close();
                const size = choice.dataset.worldSize;
                try {
                    const s = JSON.parse(localStorage.getItem('colony_settings') || '{}');
                    s.worldSize = size;
                    localStorage.setItem('colony_settings', JSON.stringify(s));
                } catch (e2) { /* best-effort */ }
                applyWorldPreset(size);
                onChoose();
            } else if (e.target.closest('[data-world-cancel]') || e.target === modal) {
                close();
            }
        };
    }

    function promptTutorialLevel(onChoose) {
        let stored = {};
        try { stored = JSON.parse(localStorage.getItem('colony_settings')) || {}; } catch (e) { /* use defaults */ }
        const modal = document.getElementById('tutorial-level-modal');
        if (stored.showTutorial === false || !modal) {
            onChoose(null);
            return;
        }
        const current = stored.tutorialLevel || 'some';
        modal.querySelectorAll('[data-tut-level]').forEach(btn => {
            btn.classList.toggle('selected', btn.dataset.tutLevel === current);
        });
        modal.style.display = 'flex';
        const close = () => { modal.style.display = 'none'; modal.onclick = null; };
        modal.onclick = (e) => {
            const choice = e.target.closest('[data-tut-level]');
            if (choice) {
                close();
                onChoose(choice.dataset.tutLevel);
            } else if (e.target.closest('[data-tut-skip]')) {
                close();
                onChoose('off');
            } else if (e.target.closest('[data-tut-cancel]') || e.target === modal) {
                close();
            }
        };
    }

    const beginNewGame = (tutorialLevel) => {
        CONFIG.PEACEFUL_MODE = document.getElementById('start-peaceful-check').checked;
        const startSettings = {
            autoPauseHostile: document.getElementById('start-autopause-hostile').checked,
            autoPauseEvent: document.getElementById('start-autopause-event').checked,
            autoPauseCaravan: document.getElementById('start-autopause-caravan').checked,
            pauseOnDeath: document.getElementById('start-pause-death').checked,
            pauseOnLowHealth: document.getElementById('start-pause-low-health').checked,
            pauseOnResearch: document.getElementById('start-pause-research').checked,
            autoCookTarget: parseInt(document.getElementById('start-autocook').value) || 0,
            autoSaveInterval: parseInt(document.getElementById('start-autosave').value) || 0,
            showOverlays: document.getElementById('start-overlays').checked,
            showDamageFlash: document.getElementById('start-damage-flash').checked,
            enableScreenShake: document.getElementById('start-screen-shake').checked,
            showCombatParticles: document.getElementById('start-combat-particles').checked,
            showProjectiles: document.getElementById('start-projectiles').checked,
            showEquipmentOverlays: document.getElementById('start-equip-overlays').checked,
            showProgressBars: document.getElementById('start-progress-bars').checked,
            showPortalPath: document.getElementById('start-portal-path').checked,
            showBreathing: document.getElementById('start-breathing').checked,
            showWalkSway: document.getElementById('start-walk-sway').checked,
            showAttackSwing: document.getElementById('start-attack-swing').checked,
            showActionAnimations: document.getElementById('start-action-anims').checked,
            showTreeSway: document.getElementById('start-tree-sway').checked,
            showTerrainDetail: document.getElementById('start-terrain-detail').checked,
            showExpeditionExtras: document.getElementById('start-expedition-extras').checked,
            reduceMotion: document.getElementById('start-reduce-motion').checked,
            showNightLighting: document.getElementById('start-night').checked,
            showWeatherParticles: document.getElementById('start-weather').checked,
            particleDensity: parseInt(document.getElementById('start-particle-density').value) || 100,
            showMinimap: document.getElementById('start-minimap').checked,
            showFps: document.getElementById('start-fps').checked,
            fpsCap: document.getElementById('start-fps-cap').checked ? 30 : 60,
            enableFullscreen: document.getElementById('start-fullscreen').checked,
            showCrtScanlines: document.getElementById('start-crt-scanlines').checked,
            showCrtWarp: document.getElementById('start-crt-warp').checked,
            ditherDistance: document.getElementById('start-dither-dist').value,
            ditherQuality: document.getElementById('start-dither-qual').value,
            showColonistNames: document.getElementById('start-names').value,
            uiFontScale: parseFloat(document.getElementById('start-ui-font-size').value) || 1,
            uiFontAuto: document.getElementById('start-ui-font-auto').checked,
            activeSkin: document.getElementById('start-skin').value || DEFAULT_SKIN,
            demoMode: document.getElementById('start-demo-mode').checked,
            darkenOnPause: document.getElementById('start-darken-pause').checked,
            toolbarMode: document.getElementById('start-toolbar-mode').value,
            largeClickTargets: document.getElementById('start-large-clicks').checked,
            haptics: document.getElementById('start-haptics').checked,
            showObjectives: document.getElementById('start-objectives').checked,
            pauseOnFocusLoss: document.getElementById('start-pause-focus').checked,
            colorblindMode: document.getElementById('start-colorblind').value,
            notificationDuration: parseInt(document.getElementById('start-notif-dur').value) || 100,
            layoutMode: document.getElementById('start-layout-mode').value,
            musicVolume: parseInt(document.getElementById('start-music-vol').value),// || 50,
            sfxVolume: parseInt(document.getElementById('start-sfx-vol').value),// || 50,
            temperatureUnit: document.getElementById('start-temp-unit').value || 'F',
        };
        if (tutorialLevel === 'off') {
            startSettings.showTutorial = false;
        } else if (tutorialLevel) {
            startSettings.showTutorial = true;
            startSettings.tutorialLevel = tutorialLevel;
            // Walkthrough games start with auto-cook off: the Cook step has the player set it.
        }
        if (tutorialLevel) {
            // Remember the choice so the next New Game pre-selects it.
            try {
                const stored = JSON.parse(localStorage.getItem('colony_settings') || '{}');
                if (startSettings.tutorialLevel) stored.tutorialLevel = startSettings.tutorialLevel;
                stored.showTutorial = startSettings.showTutorial;
                localStorage.setItem('colony_settings', JSON.stringify(stored));
            } catch (e) { /* settings are best-effort */ }
        }
        applyUIFontSetting(startSettings);
        localStorage.setItem('convocation_skin', startSettings.activeSkin);
        RENDER_CONFIG.terrainDithering = document.getElementById('start-dither-dist').value !== 'none';
        const customDefs = readCustomColonistDefs();
        launchGame(game => {
            Object.assign(game.settings, startSettings);
            applyPerSaveSettings(game.settings, { tutorialLevel: game.settings.tutorialLevel, showTutorial: game.settings.showTutorial });
            game.tutorial.setLevel(game.settings.tutorialLevel);
            game.settings.primarySaveSlot = null;
            if (startSettings.colorblindMode !== 'none') {
                document.getElementById('game-container').setAttribute('data-colorblind', startSettings.colorblindMode);
            }
            if (startSettings.layoutMode !== 'auto') {
                game.setLayoutMode(startSettings.layoutMode);
            }
            if (startSettings.enableFullscreen) {
                _setFullscreen(true);
            }
            game._pendingCustomColonists = customDefs;
        });
    };

    document.getElementById('start-game').addEventListener('click', () => {
        promptWorldSize(() => promptTutorialLevel(beginNewGame));
    });

    loadBtn.addEventListener('click', () => {
        openSaveSlotScreen();
    });

    // Editors load on demand. Surface a failed import or launch instead of
    // leaving the button silently dead.
    const openEditor = (path, launch) => {
        import(path).then(launch).catch(err => {
            console.error(err);
            alert(t('ui.dialog.editor_failed', { error: err.message }));
            startScreen.style.display = '';
        });
    };
    const editorButtons = {
        'start-blueprint':            ['../editor/blueprint-editor.js',     m => m.launchBlueprintEditor()],
        'start-skin-editor':          ['../editor/skin-editor.js',          m => m.launchSkinEditor()],
        'start-realm-editor':         ['../editor/realm-editor.js',         m => m.launchRealmEditor()],
        'start-entity-editor':        ['../editor/entity-editor.js',        m => m.launchEntityEditor()],
        'start-equipment-editor':     ['../editor/equipment-editor.js',     m => m.launchEquipmentEditor()],
        'start-spell-editor':         ['../editor/spell-editor.js',         m => m.launchSpellEditor()],
        'start-equipment-editor-pro': ['../editor/equipment-editor-pro.js', m => m.launchEquipmentEditorPro()],
        'start-realm-editor-pro':     ['../editor/realm-editor-pro.js',     m => m.launchRealmEditorPro()],
    };
    for (const [id, [path, launch]] of Object.entries(editorButtons)) {
        document.getElementById(id).addEventListener('click', () => openEditor(path, launch));
    }

    document.getElementById('outro-return-btn').addEventListener('click', () => {
        document.getElementById('outro-overlay').style.display = 'none';
        returnToStartScreen();
    });

    const importFileInput = document.getElementById('import-file');
    document.getElementById('import-game').addEventListener('click', () => {
        importFileInput.click();
    });
    exportBtn.addEventListener('click', () => {
        exportSave();
    });

    importFileInput.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const result = await importSave(file);
        if (typeof result === 'string') {
            exportBtn.disabled = false;
            openSaveSlotScreen();
        } else if (result?.error) {
            alert(t('ui.dialog.import_failed', { error: result.error }));
        } else if (result === false) {
            alert(t('ui.dialog.import_invalid'));
        }
        importFileInput.value = '';
    });

    // The footer folding, the phone button bar hiding and similar layout changes resize
    // the map area without resizing the window, so watch the area itself.
    const gameAreaEl = document.getElementById('game-area');
    // Refit right here, not in a later requestAnimationFrame. Resize observers run
    // after layout and before paint, but after this frame's rAF callbacks. A
    // deferred refit lands in the next frame *after* the game loop has rendered,
    // and resizing a canvas wipes it, so that frame was painted black (seen when a
    // small window's mode bar wraps on entering build mode). Redraw at once when
    // the refit resized the canvas. #game-area has overflow: hidden, so the
    // canvas never feeds back into its size and this can't loop.
    if (gameAreaEl && window.ResizeObserver) {
        new ResizeObserver(() => {
            const canvas = window.game?.renderer?.canvas;
            const before = canvas ? canvas.width + 'x' + canvas.height : '';
            fitGameFont();
            if (canvas && canvas.width + 'x' + canvas.height !== before) window.game.renderer.render(window.game);
        }).observe(gameAreaEl);
    }

    window.addEventListener('resize', () => {
        fitGameFont();
        const footer = document.getElementById('game-footer');
        if (!footer) return;
        const layoutMode = window.game?.settings?.layoutMode || 'auto';
        if (layoutMode !== 'auto') {
            requestAnimationFrame(() => resetMinimapSize());
            return;
        }
        const isTabbed = footer.classList.contains('tabbed');
        const shouldTab = _autoWantsTabbed();
        _syncAutoTabbedClass('auto');
        if (shouldTab && !isTabbed) setFooterMode(true);
        else if (!shouldTab && isTabbed) setFooterMode(false);
        else requestAnimationFrame(() => resetMinimapSize());
    });
});
