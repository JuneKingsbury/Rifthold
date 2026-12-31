import { CONFIG, CROPS, FARMABLE_TERRAIN, UNBUILDABLE_TERRAIN, BUILDINGS, PLANT_STRUCTURES, BUILD_CATEGORIES, DRAG_BUILD_TYPES, SPELLS, ALL_ITEMS, DEFAULT_KEYMAP, BUILD_MODE_ACTIONS, COMPLEX_STRUCTURES } from '../core/config.js';
import { getTilePedestalStats } from '../systems/artifacts.js';
import { designateBuild, designateChop, designateMine, cancelDesignation, getMoveSourceError, isRotatable, turnFacing, FACINGS } from '../systems/building.js';
import { designateFarmZone, removeFarmZone, CROP_RESEARCH_REQS } from '../systems/farming.js';
import { isPassable, isDraftBreakableWall, isDraftInteractable } from '../world/map.js';
import { manhattanDist } from '../world/pathfinding.js';
import { getSpellCooldownMult } from '../systems/complexBuildings.js';
import { haptic } from './ui-utils.js';
import { t as tr, tp } from '../core/i18n.js';
import { buildingName, entityName } from '../core/names.js';

// Minimum cursor travel (px) in normal mode before a mouse gesture counts as a
// box-select rather than a click. Guards clicks near a tile boundary, where
// sub-tile jitter would otherwise cross into the next tile and read as a drag.
const DRAG_SELECT_PX = 4;

// Wheel/trackpad zoom: the first wheel event after a pause (or a direction
// reversal) zooms one step at once, so a single mouse-wheel notch always counts.
// Within a continuing gesture, deltas accumulate and each WHEEL_STEP_PX of
// travel is one more step, so a trackpad's stream of small events doesn't jump
// straight to min/max zoom.
const WHEEL_STEP_PX = 100;
// Keys a focused <select> uses itself (single characters are its type-ahead).
const SELECT_KEYS = new Set(['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' ', 'enter',
    'home', 'end', 'pageup', 'pagedown', 'tab']);
// Shared empty set for previews with no "unaffordable" tiles (never mutated).
const EMPTY_SET = new Set();
// Notification labels for the order kinds a "do first" toggle can name.
const DESIGNATION_LABELS = {
    build: 'ui.input.task_build', chop: 'ui.input.task_chop', mine: 'ui.input.task_mine',
    deconstruct: 'ui.input.task_deconstruct', attune_anchor: 'ui.input.task_attune_anchor', loot_chest: 'ui.input.task_loot_chest',
};
const WHEEL_GESTURE_GAP_MS = 200;

// Held WASD/arrow-key panning. Speed scales with the visible width so it feels
// the same at every zoom level, with a floor for very zoomed-in views. EASE is
// the exponential rate (1/s) at which velocity approaches its target, which
// gives a short ramp-up on press and a short glide on release.
const KEY_PAN_VIEWPORTS_PER_SEC = 0.6;
const KEY_PAN_MIN_TILES_PER_SEC = 14;
const KEY_PAN_EASE = 14;
// Recording-mode cinematic pan: slow, soft-edged glide for trailer footage.
const KEY_PAN_CINEMATIC_TILES_PER_SEC = 4;
const KEY_PAN_CINEMATIC_EASE = 3;

// Touch: how far (px) a finger may wander before a touch stops counting as a tap or
// long press, and how long it must be held to count as a long press (a right-click).
const TOUCH_SLOP_PX = 8;
const LONG_PRESS_MS = 450;
// A tap this close (px) to a colonist selects it, since tiles are smaller than a fingertip.
const TAP_SNAP_PX = 22;
// Dragging a selection within this many px of the map's edge scrolls the map, up to
// EDGE_PAN_MAX_TILES_PER_SEC when the finger is right at the edge.
const EDGE_PAN_ZONE_PX = 36;
const EDGE_PAN_MAX_TILES_PER_SEC = 18;
// How many touch placements Undo remembers, and how far (tiles) around a placement to look
// for what it added (multi-tile buildings and chalk patterns reach past the tapped tile).
const UNDO_LIMIT = 20;
const UNDO_MARGIN = 6;

// <input> types that take typed text. Other inputs (checkboxes, sliders,
// buttons, colour pickers) keep focus after a click but don't consume keys, so
// they must not swallow hotkeys or Esc.
const TEXT_INPUT_TYPES = new Set(['text', 'search', 'email', 'password', 'number', 'tel', 'url',
    'date', 'datetime-local', 'month', 'time', 'week']);

export class InputHandler {
    constructor(game, preElement) {
        this.game = game;
        this.pre = preElement;
        this.mode = 'normal';
        this.buildType = 'wood_wall';
        // FACINGS index new furniture is placed facing (R / Shift+R in build mode).
        // Kept across build types and mode switches, so a row of chairs can all
        // face the same way.
        this.buildFacing = 0;
        this.cropType = 'wheat';
        this.dragStart = null;
        this.dragEnd = null;
        this.dragging = false;
        this.keysDown = new Set();
        this.touchPanMode = false;
        this._undoStack = [];
        this._gesturePanning = false;
        this._gesturePanLast = null;
        this._gestureDecided = false;

        this.buildCategories = BUILD_CATEGORIES;
        this.buildCategory = BUILD_CATEGORIES[0];
        this.buildOptions = this._listBuildOptions(this.buildCategory);
        this.dragBuildTypes = DRAG_BUILD_TYPES;
        this.cropOptions = Object.keys(CROPS);
        this.designateMode = 'chop';
        this.deconstructMode = false;
        this.destroyMode = false;
        this.rallyMode = false;
        this.spellTargeting = null;
        this.guardPointTargeting = null;
        // { x, y, type } of furniture being moved: the next left click picks its new tile.
        this.moveTargeting = null;

        this.actions = this.buildActions();
        this.keyToAction = {};
        this.applyKeyBindings();

        this.charWidth = 0;
        this.charHeight = 0;
        this.measureCharSize();

        // Listeners on document/window outlive this handler (a new one is built
        // per game), so they are kept here for destroy() to remove. Canvas
        // listeners go away with the canvas, which the renderer recreates.
        this._onDocKeyDown = (e) => this.onKeyDown(e);
        this._onDocKeyUp = (e) => this.onKeyUp(e);
        this._onWindowMouseUp = (e) => { if (e.target !== preElement) this.cancelPointerDrag(e.button); };
        // Keyups are missed while the window is unfocused, so forget held keys
        // or a pan key would stay "held" and drift the camera.
        this._onWindowBlur = () => { this.cancelPointerDrag(); this.keysDown.clear(); };
        document.addEventListener('keydown', this._onDocKeyDown);
        document.addEventListener('keyup', this._onDocKeyUp);
        preElement.addEventListener('mousedown', (e) => this.onMouseDown(e));
        preElement.addEventListener('mousemove', (e) => this.onMouseMove(e));
        preElement.addEventListener('mouseup', (e) => this.onMouseUp(e));
        // A button released over the UI (or outside the window) never reaches the
        // canvas, which would leave a middle-drag pan or a build/right drag stuck.
        window.addEventListener('mouseup', this._onWindowMouseUp);
        window.addEventListener('blur', this._onWindowBlur);
        preElement.addEventListener('contextmenu', (e) => e.preventDefault());

        preElement.addEventListener('touchstart', (e) => this.onTouchStart(e), { passive: false });
        preElement.addEventListener('touchmove', (e) => this.onTouchMove(e), { passive: false });
        preElement.addEventListener('touchend', (e) => this.onTouchEnd(e), { passive: false });
        preElement.addEventListener('touchcancel', () => this.onTouchCancel(), { passive: true });

        this._pinch = null;
        preElement.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
        preElement.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false });

        this._wheelAccum = 0;
        this._wheelDir = 0;
        this._wheelLastTime = -Infinity;
        preElement.addEventListener('wheel', (e) => {
            e.preventDefault();
            this.onWheel(e);
        }, { passive: false });
    }

    onWheel(e) {
        // Normalise to pixels: deltaMode 1 is lines, 2 is pages.
        let dy = e.deltaY;
        if (e.deltaMode === 1) dy *= 16;
        else if (e.deltaMode === 2) dy *= window.innerHeight;
        if (dy === 0) return;
        const now = performance.now();
        const dir = dy < 0 ? -1 : 1;
        const newGesture = now - this._wheelLastTime > WHEEL_GESTURE_GAP_MS || dir !== this._wheelDir;
        this._wheelLastTime = now;
        let steps = 0;
        if (newGesture) {
            this._wheelDir = dir;
            this._wheelAccum = 0;
            steps = 1;
        } else {
            this._wheelAccum += Math.abs(dy);
            while (this._wheelAccum >= WHEEL_STEP_PX) {
                this._wheelAccum -= WHEEL_STEP_PX;
                steps++;
            }
        }
        for (let i = 0; i < steps; i++) {
            if (dir < 0) window.zoomIn?.();
            else window.zoomOut?.();
        }
    }

    // Ends any in-progress pointer drag without applying it. Used when the button
    // is released off the canvas or the window loses focus. `button` limits it
    // to that button's drag (middle = pan); omit to cancel everything.
    cancelPointerDrag(button) {
        if (button === undefined || button === 1) this._middleDrag = false;
        if (button === 1) return;
        if (this.dragging || this._rightDrag) {
            this.dragStart = null;
            this.dragEnd = null;
            this.dragging = false;
            this._clickPos = null;
            this._rightDrag = false;
            this._downClient = null;
        }
    }

    // Detaches the document/window listeners so a discarded game (return to
    // menu, relaunch) stops reacting to input. Called from Game.destroy().
    destroy() {
        document.removeEventListener('keydown', this._onDocKeyDown);
        document.removeEventListener('keyup', this._onDocKeyUp);
        window.removeEventListener('mouseup', this._onWindowMouseUp);
        window.removeEventListener('blur', this._onWindowBlur);
        this._cancelLongPress();
        this.cancelPointerDrag();
    }

    measureCharSize() {
        const renderer = this.game.renderer;
        if (renderer && renderer.charWidth > 0) {
            //const canvas = renderer.canvas;
            //const rect = canvas.getBoundingClientRect();
            this.charWidth = renderer.charWidth;//rect.width / CONFIG.VIEWPORT_WIDTH;
            this.charHeight = renderer.charHeight;//rect.height / CONFIG.VIEWPORT_HEIGHT;
        } else {
            const gameEl = document.getElementById('game');
            const computedSize = gameEl
                ? getComputedStyle(gameEl).fontSize
                : '14px';

            const pre = document.createElement('pre');
            pre.style.fontFamily = "'Courier New', monospace";
            pre.style.fontSize = computedSize;
            pre.style.lineHeight = '1.15';
            pre.style.position = 'absolute';
            pre.style.visibility = 'hidden';
            pre.style.padding = '0';
            pre.style.margin = '0';
            pre.innerHTML = '<span>X</span>';
            document.body.appendChild(pre);
            const span = pre.querySelector('span');
            this.charWidth = span.getBoundingClientRect().width;
            this.charHeight = pre.getBoundingClientRect().height;
            document.body.removeChild(pre);
        }
        if (this.charWidth === 0) this.charWidth = 8.4;
        if (this.charHeight === 0) this.charHeight = 16.1;
    }

    getMouseTile(e) {
        const rect = this.pre.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        return {
            x: Math.max(0, Math.floor(this.game.camera.x + px / this.charWidth)),
            y: Math.max(0, Math.floor(this.game.camera.y + py / this.charHeight)),
        };
    }

    getSelectionRect() {
        if (!this.dragging || !this.dragStart || !this.dragEnd) return null;
        return {
            x1: Math.min(this.dragStart.x, this.dragEnd.x),
            y1: Math.min(this.dragStart.y, this.dragEnd.y),
            x2: Math.max(this.dragStart.x, this.dragEnd.x),
            y2: Math.max(this.dragStart.y, this.dragEnd.y),
        };
    }

    // Affordable/blocked tile sets for the drag rectangle, drawn by the renderer
    // every frame. The result only depends on the rectangle, the build/zone
    // choice and the map/stockpile (which change as the simulation ticks), so it
    // is cached on those and rebuilt only when one changes. Every new drag
    // starts uncached (onMouseDown/onTouchStart), which covers blueprints placed
    // while paused, when the tick doesn't advance.
    getBuildDragPreview() {
        if (!this.dragging) return null;
        const rect = this.getSelectionRect();
        if (!rect) return null;
        if (this.mode !== 'zone' && (this.mode !== 'build' || !this.buildType || !BUILDINGS[this.buildType])) return null;

        const key = `${this.mode}|${this.buildType}|${!!this._rightDrag}|${rect.x1},${rect.y1},${rect.x2},${rect.y2}|${this.game.tick}`;
        if (key === this._dragPreviewKey) return this._dragPreview;
        this._dragPreviewKey = key;
        this._dragPreview = this.mode === 'zone' ? this._getZoneDragPreview(rect) : this._computeBuildDragPreview(rect);
        return this._dragPreview;
    }

    _computeBuildDragPreview(rect) {
        const def = BUILDINGS[this.buildType];
        const affordable = new Set();
        const unaffordable = new Set();
        const blocked = new Set();
        const costEntries = Object.entries(def.cost);
        const remaining = {};
        for (const [k, v] of Object.entries(this.game.resources.stockpile)) {
            remaining[k] = v;
        }
        for (let y = rect.y1; y <= rect.y2; y++) {
            for (let x = rect.x1; x <= rect.x2; x++) {
                if (x < 0 || x >= CONFIG.MAP_WIDTH || y < 0 || y >= CONFIG.MAP_HEIGHT) continue;
                const tile = this.game.map[y][x];
                const key = y * CONFIG.MAP_WIDTH + x;
                // World-generation-only pieces can never be designated (designateBuild refuses them).
                if (def.noBuild || tile.resource || UNBUILDABLE_TERRAIN.has(tile.terrain) || !tile.passable) {
                    blocked.add(key);
                    continue;
                }
                if (def.structureType === 'floor') {
                    if (tile.floor) { blocked.add(key); continue; }
                } else {
                    // Plants are replaced by the build, like any other structure
                    // designateBuild accepts; only show real obstacles as blocked.
                    if (tile.structure && !PLANT_STRUCTURES.has(tile.structure)) { blocked.add(key); continue; }
                    // Furniture can't go on farm tiles (designateBuild refuses them).
                    if (def.structureType === 'furniture' && tile.zone) { blocked.add(key); continue; }
                }
                let canAfford = true;
                for (const [res, amt] of costEntries) {
                    if ((remaining[res] || 0) < amt) { canAfford = false; break; }
                }
                if (canAfford) {
                    for (const [res, amt] of costEntries) remaining[res] -= amt;
                    affordable.add(key);
                } else {
                    unaffordable.add(key);
                }
            }
        }
        return { affordable, unaffordable, blocked };
    }

    _getZoneDragPreview(rect) {
        const affordable = new Set();
        const blocked = new Set();
        for (let y = rect.y1; y <= rect.y2; y++) {
            for (let x = rect.x1; x <= rect.x2; x++) {
                if (x < 0 || x >= CONFIG.MAP_WIDTH || y < 0 || y >= CONFIG.MAP_HEIGHT) continue;
                const tile = this.game.map[y][x];
                const key = y * CONFIG.MAP_WIDTH + x;
                if (this._rightDrag) {
                    // Right-drag removes farm zones: flag existing zones as the removal target.
                    if (tile.zone) blocked.add(key);
                } else if (!FARMABLE_TERRAIN.has(tile.terrain) || (tile.structure && !PLANT_STRUCTURES.has(tile.structure)) || tile.resource || tile.zone
                    || tile.designation?.type === 'build') {
                    // A pending build order blocks zoning (designateFarmZone refuses it).
                    blocked.add(key);
                } else {
                    affordable.add(key);
                }
            }
        }
        return { affordable, unaffordable: EMPTY_SET, blocked };
    }

    // Named action handlers, keyed by the action names in DEFAULT_KEYMAP.
    // Each receives the KeyboardEvent so it can preventDefault where needed.
    // Rebinding maps keys onto these action names. The handlers never change.
    buildActions() {
        return {
            // Panning is continuous while a pan key is held (see updateKeyPan,
            // driven by the frame loop), so the keydown itself only stops the
            // browser from scrolling the page with the arrow keys.
            panUp: (e) => e?.preventDefault(),
            panDown: (e) => e?.preventDefault(),
            panLeft: (e) => e?.preventDefault(),
            panRight: (e) => e?.preventDefault(),

            toggleBuild: () => this.setMode(this.mode === 'build' ? 'normal' : 'build'),
            toggleZone: () => this.setMode(this.mode === 'zone' ? 'normal' : 'zone'),
            toggleDesignate: () => this.setMode(this.mode === 'designate' ? 'normal' : 'designate'),
            deconstruct: () => { if (this.mode === 'build') this.toggleDeconstructMode(); },
            rotateBuild: (e) => this.rotateBuildFacing(e?.shiftKey ? -1 : 1),

            togglePriority: () => this.game.ui.togglePriorityPanel(),
            toggleCraft: () => this.game.ui.toggleCraftPanel(),
            toggleResearch: () => { if (this.mode === 'normal') this.game.ui.toggleResearchPanel(); },
            toggleInventory: () => this.game.ui.toggleInventoryPanel(),
            toggleArcane: () => {
                if (this._recordingMode) {
                    // In recording mode, toggle the arcane panel as a float overlay.
                    const arcaneEl = document.getElementById('arcane-panel');
                    if (!arcaneEl) return;
                    const visible = arcaneEl.style.visibility !== 'hidden';
                    arcaneEl.style.visibility = visible ? 'hidden' : 'visible';
                    if (!visible) {
                        this.game.ui._lastArcaneHtml = '';
                        this.game.ui.updateArcanePanel();
                    }
                } else {
                    this.game.ui.toggleArcanePanel();
                }
            },
            toggleStory: () => this.game.ui.toggleStoryPanel(),
            toggleMap: () => this.game.ui.toggleMapPanel(),
            toggleWarmthOverlay: () => {
                this.game.settings.showWarmthOverlay = !this.game.settings.showWarmthOverlay;
                this.game.notifications.push({ text: tr(this.game.settings.showWarmthOverlay ? 'ui.input.warmth_on' : 'ui.input.warmth_off'), tick: this.game.tick, type: 'info' });
            },
            toggleDefenseOverlay: () => {
                this.game.settings.showDefenseOverlay = !this.game.settings.showDefenseOverlay;
                this.game.notifications.push({ text: tr(this.game.settings.showDefenseOverlay ? 'ui.input.defense_on' : 'ui.input.defense_off'), tick: this.game.tick, type: 'info' });
            },
            toggleRoomOverlay: () => {
                this.game.settings.showRoomOverlay = !this.game.settings.showRoomOverlay;
                this.game.notifications.push({ text: tr(this.game.settings.showRoomOverlay ? 'ui.input.room_on' : 'ui.input.room_off'), tick: this.game.tick, type: 'info' });
            },
            toggleAuraOverlay: () => {
                this.game.settings.showAuraOverlay = !this.game.settings.showAuraOverlay;
                this.game.notifications.push({ text: tr(this.game.settings.showAuraOverlay ? 'ui.input.aura_on' : 'ui.input.aura_off'), tick: this.game.tick, type: 'info' });
            },

            pause: (e) => { e.preventDefault(); this.game.togglePause(); },
            speedUp: () => this.game.speedUp(),
            speedDown: () => this.game.speedDown(),
            zoomIn: () => window.zoomIn?.(),
            zoomOut: () => window.zoomOut?.(),
            resetMinimap: () => window.resetMinimapSize?.(),

            cyclePrev: () => this.game.cycleColonist(-1),
            cycleNext: () => this.game.cycleColonist(1),
            draftToggle: () => this.toggleDraftSelected(),
            selectAll: () => this.selectAllColonists(),
            nextIdle: () => this.game.cycleIdleColonist(),
            centerSelection: () => this.centerOnSelection(),

            toggleRecordingMode: (e) => { e?.preventDefault(); this._toggleRecordingMode(); },

            timelapseToggle: () => {
                if (!this._recordingMode) return;
                if (this.game.speed >= 15) {
                    this.game.speed = 1;
                    this.game.notifications.push({ text: tr('ui.input.timelapse_off'), tick: this.game.tick, type: 'info' });
                } else {
                    this.game.speed = 15;
                    if (this.game.paused) this.game.togglePause();
                    this.game.notifications.push({ text: tr('ui.input.timelapse_on'), tick: this.game.tick, type: 'info' });
                }
            },
        };
    }

    _toggleRecordingMode() {
        this._recordingMode = !this._recordingMode;
        const hide = this._recordingMode;

        // Elements to show/hide: all UI chrome outside the game canvas.
        // arcane-panel is excluded here and handled separately as a float overlay.
        const uiIds = [
            'status-bar', 'game-footer', 'bottom-bar', 'build-panel',
            'info-panel', 'panel-overlay', 'notifications', 'touch-toolbar',
            'priority-panel', 'craft-panel', 'event-panel', 'research-panel',
            'inventory-panel', 'settings-panel', 'story-panel', 'map-panel',
        ];
        for (const id of uiIds) {
            const el = document.getElementById(id);
            if (el) el.style.visibility = hide ? 'hidden' : '';
        }

        if (hide) {
            this.game.cursor = null;
            this.game.ui.hideTileTooltip();
            // If already paused, clear the visual indicators immediately.
            if (this.game.paused) {
                document.getElementById('game')?.classList.remove('paused');
                document.getElementById('pause-overlay').style.display = 'none';
            }
            // Hide selected colonist name tag.
            this._savedColonistNames = this.game.settings.showColonistNames;
            this.game.settings.showColonistNames = 'never';
            // Mute music by zeroing both the gain node and soundManager.musicVolume
            // so crossfades during track swaps also fade in silently.
            // game.settings.musicVolume is left untouched as the restore value.
            this._savedMusicVolume = this.game.settings.musicVolume;
            this.game.settings.musicVolume = 0;
            window.soundManager?.setMusicVolume(0);
            // Raise the speed cap for timelapse use.
            this._savedDebugMaxSpeed = this.game.debugMaxSpeed;
            this.game.debugMaxSpeed = 20;
            // Put arcane panel in float-overlay mode (hidden by default, shown via V).
            const arcaneEl = document.getElementById('arcane-panel');
            if (arcaneEl) {
                this._savedArcaneDisplay = arcaneEl.style.display;
                arcaneEl.classList.add('recording-arcane-float');
                arcaneEl.style.visibility = 'hidden';
                arcaneEl.style.display = 'block';
            }
            this._applyRecordingLayout();
        } else {
            // Restore pause visuals if still paused.
            if (this.game.paused) {
                document.getElementById('game')?.classList.toggle('paused', this.game.settings.darkenOnPause);
                document.getElementById('pause-overlay').style.display = 'block';
            }
            // Restore colonist name display.
            if (this._savedColonistNames !== undefined) {
                this.game.settings.showColonistNames = this._savedColonistNames;
                this._savedColonistNames = undefined;
            }
            // Restore music volume to both settings and the gain node.
            if (this._savedMusicVolume !== undefined) {
                this.game.settings.musicVolume = this._savedMusicVolume;
                window.soundManager?.setMusicVolume(this._savedMusicVolume);
                this._savedMusicVolume = undefined;
            }
            // Restore speed cap and clamp current speed.
            this.game.debugMaxSpeed = this._savedDebugMaxSpeed;
            this._savedDebugMaxSpeed = undefined;
            if (this.game.speed > (this.game.debugMaxSpeed || 3)) this.game.speed = this.game.debugMaxSpeed || 3;
            // Restore arcane panel from float-overlay mode.
            const arcaneEl = document.getElementById('arcane-panel');
            if (arcaneEl) {
                arcaneEl.classList.remove('recording-arcane-float');
                arcaneEl.style.visibility = '';
                arcaneEl.style.display = this._savedArcaneDisplay || '';
                this._savedArcaneDisplay = undefined;
            }
            // Reset cinematic pan mode and ghost visibility.
            this._cinematicPanMode = false;
            this._hideGhosts = false;
            this._restoreRecordingLayout();
        }
    }

    _applyRecordingLayout() {
        const container = document.getElementById('game-container');
        const statusBar = document.getElementById('status-bar');
        const gameFooter = document.getElementById('game-footer');
        const bottomBar = document.getElementById('bottom-bar');
        const infoPanelEl = document.getElementById('info-panel');
        if (!container || !statusBar || !gameFooter || !bottomBar || !infoPanelEl) return;

        const totalW = container.clientWidth;
        const totalH = container.clientHeight;
        const statusH = statusBar.offsetHeight;
        const bottomH = bottomBar.offsetHeight;

        // Height available for game-area + footer combined.
        const midH = totalH - statusH - bottomH;

        // Find the largest game-area height that is 16:9 relative to the full
        // container width (info-panel will be collapsed to 0).
        // gameAreaH / totalW = 9/16  →  gameAreaH = totalW * 9/16
        const idealGameH = Math.round(totalW * 9 / 16);
        const footerH = Math.max(0, midH - idealGameH);

        // Save current inline sizes so we can restore them exactly.
        this._savedRecordingStyles = {
            footerHeight: gameFooter.style.height,
            infoPanelWidth: container.style.gridTemplateColumns,
        };

        gameFooter.style.height = footerH + 'px';
        // Collapse the info-panel column to 0 so game-area spans full width.
        container.style.gridTemplateColumns = '1fr 0px';

        window.fitGameFont?.();
    }

    _restoreRecordingLayout() {
        const container = document.getElementById('game-container');
        const gameFooter = document.getElementById('game-footer');
        if (!container || !gameFooter || !this._savedRecordingStyles) return;

        gameFooter.style.height = this._savedRecordingStyles.footerHeight;
        container.style.gridTemplateColumns = this._savedRecordingStyles.infoPanelWidth;
        this._savedRecordingStyles = null;

        window.fitGameFont?.();
    }

    // Rebuild the key->action lookup from DEFAULT_KEYMAP merged with any
    // per-user overrides stored in game.settings.keyBindings. Called on
    // construction and whenever the player changes a binding.
    applyKeyBindings() {
        const overrides = (this.game.settings && this.game.settings.keyBindings) || {};
        const map = { ...DEFAULT_KEYMAP, ...overrides };
        this.keyToAction = {};
        // Build-mode-only actions live in their own layer, checked first while
        // building, so R can rotate there and open Research everywhere else.
        this.buildKeyToAction = {};
        for (const [action, keys] of Object.entries(map)) {
            if (!this.actions[action]) continue; // ignore stale/unknown actions
            const layer = BUILD_MODE_ACTIONS.has(action) ? this.buildKeyToAction : this.keyToAction;
            for (const key of keys) {
                layer[key] = action;
            }
        }
    }

    // True when the user is typing into a text field, so gameplay hotkeys
    // should not fire (e.g. naming a colony, editor text inputs).
    // A focused <select> is handled separately (see onKeyDown): it only owns
    // its navigation keys, so it isn't a typing target.
    _isTypingTarget() {
        const el = document.activeElement;
        if (!el) return false;
        if (el.isContentEditable || el.tagName === 'TEXTAREA') return true;
        return el.tagName === 'INPUT' && TEXT_INPUT_TYPES.has((el.type || 'text').toLowerCase());
    }

    onKeyDown(e) {
        if (this._isTypingTarget()) return;

        const key = e.key.toLowerCase();
        // A focused <select> (settings dropdowns, colonist group) keeps focus after
        // a change. Leave it the keys it uses (navigation, open/confirm, letter
        // type-ahead); Esc blurs it and then works as usual, and other hotkeys pass.
        const active = document.activeElement;
        if (active && active.tagName === 'SELECT') {
            if (key === 'escape') active.blur();
            else if (SELECT_KEYS.has(key) || key.length === 1) return;
        }
        // Shortcut chords (Cmd/Ctrl+key) aren't held movement keys.
        if (!e.metaKey && !e.ctrlKey) this.keysDown.add(key);

        // Structural keys handled outside the rebindable keymap.
        if (key === 'escape') { this.handleEscape(); return; }
        if (key === 'tab') { this.handleTab(e); return; }
        if (key.length === 1 && key >= '0' && key <= '9') {
            this.handleNumberKey(key === '0' ? 10 : parseInt(key));
            return;
        }

        // Recording-mode-only hotkeys that bypass the rebindable action map.
        if (this._recordingMode) {
            if (key === 'c') {
                this._cinematicPanMode = !this._cinematicPanMode;
                this.game.notifications.push({ text: tr(this._cinematicPanMode ? 'ui.input.cinematic_on' : 'ui.input.cinematic_off'), tick: this.game.tick, type: 'info' });
                return;
            }
            if (key === 'g') {
                const c = this.game.selectedColonist;
                if (c) this.game.autoEquipNextItem(c.id);
                return;
            }
            if (key === 'h') {
                this._hideGhosts = !this._hideGhosts;
                this.game.notifications.push({ text: tr(this._hideGhosts ? 'ui.input.ghosts_hidden' : 'ui.input.ghosts_visible'), tick: this.game.tick, type: 'info' });
                return;
            }
        }

        // The research panel uses Left/Right to switch tabs (its own document
        // keydown listener), so those keys must not also pan the camera.
        if ((key === 'arrowleft' || key === 'arrowright') && this.game.ui?.researchPanelVisible) return;

        const action = (this.mode === 'build' && this.buildKeyToAction[key]) || this.keyToAction[key];
        if (action) this.actions[action](e);
    }

    handleEscape() {
        if (this.spellTargeting) { this.cancelSpellTargeting(); return; }
        if (this.guardPointTargeting) { this.cancelGuardPointTargeting(); return; }
        if (this.penReassignTargeting) { this.cancelPenReassignTargeting(); return; }
        if (this.moveTargeting) { this.cancelMoveTargeting(); return; }
        const ui = this.game.ui;
        if (ui.closeMoreMenu?.()) return;
        const hadPanel = ui.priorityPanelVisible || ui.craftPanelVisible ||
            ui.researchPanelVisible || ui.inventoryVisible ||
            ui.settingsPanelVisible || ui.saveSlotPanelVisible ||
            ui.arcanePanelVisible || ui.storyPanelVisible || ui.mapPanelVisible;
        if (hadPanel) {
            if (ui.priorityPanelVisible) ui.togglePriorityPanel();
            if (ui.craftPanelVisible) ui.toggleCraftPanel();
            if (ui.researchPanelVisible) ui.toggleResearchPanel();
            if (ui.inventoryVisible) ui.toggleInventoryPanel();
            if (ui.settingsPanelVisible) ui.toggleSettingsPanel();
            if (ui.saveSlotPanelVisible) ui.toggleSaveSlotPanel();
            if (ui.arcanePanelVisible) ui.toggleArcanePanel();
            if (ui.storyPanelVisible) ui.toggleStoryPanel();
            if (ui.mapPanelVisible) ui.toggleMapPanel();
        } else if (this.mode !== 'normal') {
            this.setMode('normal');
        } else {
            ui.toggleSettingsPanel();
        }
    }

    handleTab(e) {
        e.preventDefault();
        const dir = e.shiftKey ? -1 : 1;
        // An open tabbed panel sits over the map, so it gets Tab before the map mode does.
        if (this.game.ui?.cycleOpenPanelTab(dir)) return;
        if (this.mode === 'build') {
            this.cycleBuildCategory(dir);
        } else if (this.mode === 'designate') {
            this.designateMode = this.designateMode === 'chop' ? 'mine' : 'chop';
            this.game.ui.updateModeDisplay(this);
        }
    }

    onKeyUp(e) {
        const key = e.key.toLowerCase();
        // macOS sends no keyup for keys released while Cmd is held, so a
        // Cmd+S style chord would leave "s" stuck down and the camera drifting.
        if (key === 'meta') this.keysDown.clear();
        else this.keysDown.delete(key);
    }

    // Called once per rendered frame. Glides the camera while pan keys are held,
    // easing in and out so starts and stops don't jerk. dt is in seconds.
    updateKeyPan(dt) {
        const held = new Set();
        const researchOpen = this.game.ui?.researchPanelVisible;
        for (const key of this.keysDown) {
            // The research panel owns Left/Right (tab switching).
            if (researchOpen && (key === 'arrowleft' || key === 'arrowright')) continue;
            const action = this.keyToAction[key];
            if (action) held.add(action);
        }
        // Opposite directions held together cancel out.
        let ix = (held.has('panRight') ? 1 : 0) - (held.has('panLeft') ? 1 : 0);
        let iy = (held.has('panDown') ? 1 : 0) - (held.has('panUp') ? 1 : 0);
        if (ix && iy) { ix *= Math.SQRT1_2; iy *= Math.SQRT1_2; }

        const speed = this._cinematicPanMode ? KEY_PAN_CINEMATIC_TILES_PER_SEC
            : Math.max(KEY_PAN_MIN_TILES_PER_SEC, CONFIG.VIEWPORT_WIDTH * KEY_PAN_VIEWPORTS_PER_SEC);
        const accel = this._cinematicPanMode ? KEY_PAN_CINEMATIC_EASE : KEY_PAN_EASE;
        const v = this._keyPanV || (this._keyPanV = { x: 0, y: 0 });
        const k = 1 - Math.exp(-accel * dt);
        v.x += (ix * speed - v.x) * k;
        v.y += (iy * speed - v.y) * k;
        if (!ix && !iy && Math.abs(v.x) < 0.05 && Math.abs(v.y) < 0.05) { v.x = 0; v.y = 0; return; }
        // A followed colonist re-centers the camera every frame, so manual
        // panning takes over from following.
        if (ix || iy) this.game.followingColonist = null;
        this.game.camera.panContinuous(v.x * dt, v.y * dt);
    }

    toggleDraftSelected() {
        const selected = this.game.selectedColonists || [];
        if (selected.length === 0) return;
        const anyUndrafted = selected.some(c => c.hp > 0 && !c.drafted);
        if (anyUndrafted) this.game.draftAllSelected();
        else this.game.undraftAllSelected();
    }

    selectAllColonists() {
        const alive = this.game.colonists.filter(c => c.hp > 0 && !c.golem);
        if (alive.length === 0) return;
        this.game.selectedColonist = alive[0];
        this.game.selectedColonists = alive;
        if (alive.length > 1) {
            this.game.ui.showMultiColonistInfo(alive);
        } else {
            this.game.ui.showColonistInfo(alive[0]);
        }
        this.game.notifications.push({ text: tp('ui.input.selected_colonists', alive.length), tick: this.game.tick, type: 'success' });
    }

    centerOnSelection() {
        const c = this.game.selectedColonist;
        if (c && c.hp > 0) this.game.camera.centerOn(c.x, c.y);
    }

    handleNumberKey(num) {
        if (this.mode === 'normal') {
            this.castSelectedColonistSpell(num);
            return;
        }
        if (this.mode === 'build') {
            const idx = num - 1;
            if (idx < this.buildOptions.length) {
                this.buildType = this.buildOptions[idx];
                this.game.ui.updateModeDisplay(this);
            }
        } else if (this.mode === 'zone') {
            const idx = num - 1;
            if (idx < this.cropOptions.length) {
                const crop = this.cropOptions[idx];
                const req = CROP_RESEARCH_REQS[crop];
                if (req && !this.game.research.isResearched(req)) return;
                this.cropType = crop;
                this.game.ui.updateModeDisplay(this);
            }
        } else if (this.mode === 'designate') {
            const modes = ['chop', 'mine'];
            if (num >= 1 && num <= modes.length) {
                this.designateMode = modes[num - 1];
                this.game.ui.updateModeDisplay(this);
            }
        }
    }

    cycleBuildCategory(dir) {
        const idx = this.buildCategories.indexOf(this.buildCategory);
        const next = (idx + dir + this.buildCategories.length) % this.buildCategories.length;
        this.setBuildCategory(this.buildCategories[next]);
    }

    // Buildable types in a category. The legacy Rift Gate drops out once every realm
    // chain has a rift anchor (see RuinSystem.needsLegacyGate).
    _listBuildOptions(cat) {
        return Object.keys(BUILDINGS).filter(k => BUILDINGS[k].category === cat && !BUILDINGS[k].noBuild
            && !(BUILDINGS[k].legacy && !this.game.ruins.needsLegacyGate()));
    }

    // Rebuilds the current category's list, e.g. after a save replaces the ruin registry.
    refreshBuildOptions() {
        this.buildOptions = this._listBuildOptions(this.buildCategory);
        if (!this.buildOptions.includes(this.buildType)) this.buildType = this.buildOptions[0] ?? null;
    }

    setBuildCategory(cat) {
        this.buildCategory = cat;
        this.buildOptions = this._listBuildOptions(cat);
        if (this.buildOptions.length > 0 && !this.buildOptions.includes(this.buildType)) {
            this.buildType = this.buildOptions[0];
        }
        this.game.ui.updateModeDisplay(this);
    }

    setMode(mode) {
        this.mode = mode;
        this.moveTargeting = null;
        this.deconstructMode = false;
        this.touchPanMode = false;
        this.dragStart = null;
        this.dragEnd = null;
        this.dragging = false;
        this._gesturePanning = false;
        this._gestureDecided = false;
        this.game.ui.updateModeDisplay(this);
        window.soundManager?.playSFXPitched('open_close_click', mode === 'normal' ? -3 : 3);
    }

    onMouseDown(e) {
        // A new gesture may follow placements made while paused (same tick), so
        // never reuse the previous drag's preview.
        this._dragPreviewKey = null;
        if (e.button === 1) {
            e.preventDefault();
            this._middleDrag = true;
            this._middleLast = { x: e.clientX, y: e.clientY };
            return;
        }

        const pos = this.getMouseTile(e);
        if (pos.x < 0 || pos.x >= CONFIG.MAP_WIDTH || pos.y < 0 || pos.y >= CONFIG.MAP_HEIGHT) return;

        if (this.spellTargeting) {
            if (e.button === 0) {
                this.executeSpellTarget(pos);
            } else {
                this.cancelSpellTargeting();
            }
            return;
        }

        if (this.guardPointTargeting) {
            if (e.button === 0) {
                this.executeGuardPointTarget(pos);
            } else {
                this.cancelGuardPointTargeting();
            }
            return;
        }

        if (this.moveTargeting) {
            if (e.button === 0) {
                this.executeMoveTarget(pos);
            } else {
                this.cancelMoveTargeting();
            }
            return;
        }

        if (e.button === 2) {
            if (this.mode === 'build' || this.mode === 'zone') {
                this.dragStart = pos;
                this.dragEnd = pos;
                this.dragging = true;
                this._rightDrag = true;
                return;
            }
            this.handleRightClick(pos);
            return;
        }

        if (this.destroyMode) {
            this.dragStart = pos;
            this.dragEnd = pos;
            this.dragging = true;
            this._clickPos = pos;
            return;
        }

        if (this.mode === 'zone' || this.mode === 'designate') {
            this.dragStart = pos;
            this.dragEnd = pos;
            this.dragging = true;
            return;
        }

        if (this.mode === 'build' && this.dragBuildTypes.has(this.buildType)) {
            this.dragStart = pos;
            this.dragEnd = pos;
            this.dragging = true;
            return;
        }

        if (this.mode === 'normal') {
            this.dragStart = pos;
            this.dragEnd = pos;
            this.dragging = true;
            this._clickPos = pos;
            this._downClient = { x: e.clientX, y: e.clientY };
            return;
        }

        this.handleLeftClick(pos);
    }

    onMouseMove(e) {
        // Middle button no longer held (released somewhere we didn't see): stop panning.
        if (this._middleDrag && !(e.buttons & 4)) this._middleDrag = false;
        if (this._middleDrag) {
            const dx = e.clientX - this._middleLast.x;
            const dy = e.clientY - this._middleLast.y;
            this.game.camera.pan(-dx / this.charWidth, -dy / this.charHeight);
            this._middleLast = { x: e.clientX, y: e.clientY };
            return;
        }

        const pos = this.getMouseTile(e);
        if (pos.x >= 0 && pos.x < CONFIG.MAP_WIDTH && pos.y >= 0 && pos.y < CONFIG.MAP_HEIGHT) {
            if (!this._recordingMode) {
                this.game.cursor = pos;
                this.game.ui.updateTileTooltip(pos.x, pos.y, e);
            }
            if (this.dragging) {
                this.dragEnd = pos;
            }
            if (this.mode === 'build' && this.buildType === 'arcane_core' && this._complexStructurePreview) {
                this._updateComplexPreviewTiles(pos.x, pos.y);
            } else if (this._complexPreviewTiles) {
                this._complexPreviewTiles = null;
            }
        } else {
            if (!this._recordingMode) this.game.ui.hideTileTooltip();
            if (this._complexPreviewTiles) this._complexPreviewTiles = null;
        }
    }

    _updateComplexPreviewTiles(cx, cy) {
        const def = COMPLEX_STRUCTURES[this._complexStructurePreview];
        if (!def) { this._complexPreviewTiles = null; return; }
        const tiles = [];
        for (const { dx, dy, req } of def.layout) {
            const tx = cx + dx, ty = cy + dy;
            if (tx < 0 || ty < 0 || tx >= CONFIG.MAP_WIDTH || ty >= CONFIG.MAP_HEIGHT) {
                tiles.push({ x: tx, y: ty, blocked: true });
                continue;
            }
            const tile = this.game.map[ty]?.[tx];
            const blocked = !tile || tile.structure !== undefined || tile.resource !== undefined;
            tiles.push({ x: tx, y: ty, blocked });
        }
        this._complexPreviewTiles = tiles;
    }

    onMouseUp(e) {
        if (e.button === 1) {
            this._middleDrag = false;
            return;
        }

        if (this.dragging && this.dragStart) {
            const pos = this.getMouseTile(e);
            if (this.destroyMode) {
                const wasDrag = this.dragStart.x !== pos.x || this.dragStart.y !== pos.y;
                if (wasDrag) {
                    this.destroyArea(this.dragStart, pos);
                } else {
                    this.handleLeftClick(this._clickPos || pos);
                }
            } else if (this._rightDrag && this.mode === 'build') {
                this.deconstructArea(this.dragStart, pos);
            } else if (this._rightDrag && this.mode === 'zone') {
                this.removeFarmZoneArea(this.dragStart, pos);
            } else if (this.mode === 'build' && this.dragBuildTypes.has(this.buildType)) {
                this.buildArea(this.dragStart, pos);
            } else if (this.mode === 'zone') {
                designateFarmZone(this.game, this.dragStart.x, this.dragStart.y, pos.x, pos.y, this.cropType);
            } else if (this.mode === 'designate') {
                this.designateArea(this.dragStart, pos);
            } else if (this.mode === 'normal') {
                // Require real pixel movement (not just crossing a tile edge) to
                // count as a box-select, so a click with sub-tile jitter near a
                // tile boundary stays a click. Mirrors the touch path's _touchMoved.
                const dpx = this._downClient ? Math.abs(e.clientX - this._downClient.x) : 0;
                const dpy = this._downClient ? Math.abs(e.clientY - this._downClient.y) : 0;
                const movedFar = Math.max(dpx, dpy) > DRAG_SELECT_PX;
                const wasDrag = movedFar && (this.dragStart.x !== pos.x || this.dragStart.y !== pos.y);
                if (wasDrag) {
                    this.selectColonistsInRect(this.dragStart, pos);
                } else {
                    this.selectAt(this._clickPos);
                }
            }
            this.dragStart = null;
            this.dragEnd = null;
            this.dragging = false;
            this._clickPos = null;
            this._rightDrag = false;
            this._downClient = null;
        }
    }

    getTouchTile(touch) {
        const rect = this.pre.getBoundingClientRect();
        const px = touch.clientX - rect.left;
        const py = touch.clientY - rect.top;
        return {
            x: Math.max(0, Math.floor(this.game.camera.x + px / this.charWidth)),
            y: Math.max(0, Math.floor(this.game.camera.y + py / this.charHeight)),
        };
    }

    onTouchStart(e) {
        this._dragPreviewKey = null;
        e.preventDefault();
        this.game.ui.dismissTouchTooltips?.();
        if (e.touches.length === 2) {
            this._cancelLongPress();
            this._beginPinch(e.touches[0], e.touches[1]);
            this._touchPanning = false;
            this._gesturePanning = false;
            this.dragging = false;
            this.dragStart = null;
            this.dragEnd = null;
            return;
        }
        if (e.touches.length !== 1) return;
        this._isPinching = false;
        this._longPressFired = false;
        this._touchStartPos = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        this._touchMoved = false;

        if (this.touchPanMode) {
            this._touchPanning = true;
            this._touchPanLast = { x: e.touches[0].clientX, y: e.touches[0].clientY };
            return;
        }

        const pos = this.getTouchTile(e.touches[0]);
        if (pos.x < 0 || pos.x >= CONFIG.MAP_WIDTH || pos.y < 0 || pos.y >= CONFIG.MAP_HEIGHT) return;

        this.game.cursor = pos;
        this.game.ui.onMapTouched?.();
        this._startLongPress(pos, e.touches[0]);
        if (this.mode === 'normal') {
            this._gesturePanning = false;
            this._gestureDecided = false;
            this._clickPos = pos;
            return;
        }
        if (this.destroyMode || this.mode === 'zone' || this.mode === 'designate' ||
            (this.mode === 'build' && (this.deconstructMode || this.dragBuildTypes.has(this.buildType)))) {
            this.dragStart = pos;
            this.dragEnd = pos;
            this.dragging = true;
            this._clickPos = pos;
        }
    }

    onTouchMove(e) {
        e.preventDefault();
        if (e.touches.length === 2) {
            if (!this._isPinching) this._beginPinch(e.touches[0], e.touches[1]);
            this._movePinch(e.touches[0], e.touches[1]);
            return;
        }
        if (e.touches.length !== 1 || this._isPinching) return;

        const t = e.touches[0];
        if (Math.hypot(t.clientX - this._touchStartPos.x, t.clientY - this._touchStartPos.y) > TOUCH_SLOP_PX) {
            this._cancelLongPress();
        }
        if (this._longPressFired) return;
        this._touchMoved = true;

        if (this._touchPanning) {
            const dx = t.clientX - this._touchPanLast.x;
            const dy = t.clientY - this._touchPanLast.y;
            this.game.camera.pan(-dx / this.charWidth, -dy / this.charHeight);
            this._touchPanLast = { x: t.clientX, y: t.clientY };
            return;
        }

        if (this.mode === 'normal') {
            if (!this._gestureDecided) {
                const dx = t.clientX - this._touchStartPos.x;
                const dy = t.clientY - this._touchStartPos.y;
                if (Math.hypot(dx, dy) > TOUCH_SLOP_PX) {
                    this._gestureDecided = true;
                    this._gesturePanning = true;
                    this._gesturePanLast = { x: t.clientX, y: t.clientY };
                }
            }
            if (this._gesturePanning) {
                const dx = t.clientX - this._gesturePanLast.x;
                const dy = t.clientY - this._gesturePanLast.y;
                this.game.camera.pan(-dx / this.charWidth, -dy / this.charHeight);
                this._gesturePanLast = { x: t.clientX, y: t.clientY };
            }
            return;
        }

        const pos = this.getTouchTile(t);
        if (pos.x >= 0 && pos.x < CONFIG.MAP_WIDTH && pos.y >= 0 && pos.y < CONFIG.MAP_HEIGHT) {
            this.game.cursor = pos;
            if (this.dragging) {
                this.dragEnd = pos;
            }
        }
        if (this.dragging) {
            this._lastTouch = { clientX: t.clientX, clientY: t.clientY };
            this._updateEdgePan();
        }
    }

    onTouchEnd(e) {
        e.preventDefault();
        this._cancelLongPress();
        this._stopEdgePan();
        if (this._isPinching) {
            if (e.touches.length === 0) {
                this._isPinching = false;
                this._pinch = null;
            }
            return;
        }

        // The long press already acted (right-click or tile info), so lifting the finger does nothing.
        if (this._longPressFired) {
            this._longPressFired = false;
            this.dragStart = null;
            this.dragEnd = null;
            this.dragging = false;
            this._clickPos = null;
            this._gestureDecided = false;
            this._gesturePanning = false;
            return;
        }

        if (this._touchPanning) {
            this._touchPanning = false;
            return;
        }

        if (this.mode === 'normal') {
            if (this._gesturePanning) {
                this._gesturePanning = false;
                this._gestureDecided = false;
                this._touchMoved = false;
                return;
            }
            const tapPos = this._clickPos || this.game.cursor;
            const snapped = this._snapTapToColonist(tapPos);
            if (snapped) this.handleLeftClick(snapped);
            else if (this._tapMovesDrafted(tapPos)) this.handleRightClick(tapPos);
            else this.handleLeftClick(tapPos);
            this._gestureDecided = false;
            this._touchMoved = false;
            this._clickPos = null;
            return;
        }

        const pos = this.game.cursor;
        if (!pos) return;

        // Build, farm and gather placements go on the Undo stack.
        const from = this.dragging && this.dragStart ? this.dragStart : pos;
        this._trackPlacement(from, pos, () => this._finishTouchPlacement(pos));
    }

    _finishTouchPlacement(pos) {
        if (this.dragging && this.dragStart) {
            const wasDrag = this._touchMoved && (this.dragStart.x !== pos.x || this.dragStart.y !== pos.y);
            if (wasDrag) {
                if (this.destroyMode) {
                    this.destroyArea(this.dragStart, pos);
                } else if (this.mode === 'build' && this.deconstructMode) {
                    this.deconstructArea(this.dragStart, pos);
                } else if (this.mode === 'build' && this.dragBuildTypes.has(this.buildType)) {
                    this.buildArea(this.dragStart, pos);
                } else if (this.mode === 'zone') {
                    designateFarmZone(this.game, this.dragStart.x, this.dragStart.y, pos.x, pos.y, this.cropType);
                } else if (this.mode === 'designate') {
                    this.designateArea(this.dragStart, pos);
                } else if (this.mode === 'normal') {
                    this.selectColonistsInRect(this.dragStart, pos);
                }
            } else {
                this.handleLeftClick(this._clickPos || pos);
            }
            this.dragStart = null;
            this.dragEnd = null;
            this.dragging = false;
            this._clickPos = null;
        } else {
            this.handleLeftClick(pos);
        }
    }

    // The OS took the touch (a system gesture or a dialog), so drop it without acting on it.
    onTouchCancel() {
        this._cancelLongPress();
        this._stopEdgePan();
        this._longPressFired = false;
        this._isPinching = false;
        this._pinch = null;
        this._touchPanning = false;
        this._gesturePanning = false;
        this._gestureDecided = false;
        this.dragging = false;
        this.dragStart = null;
        this.dragEnd = null;
        this._clickPos = null;
    }

    // Two fingers zoom and pan together: the map point between the fingers stays under them,
    // so spreading zooms toward that point and moving both fingers drags the map. Works in
    // every mode, since one finger draws the selection box in build, farm and gather modes.
    _beginPinch(a, b) {
        const rect = this.pre.getBoundingClientRect();
        const mx = (a.clientX + b.clientX) / 2 - rect.left;
        const my = (a.clientY + b.clientY) / 2 - rect.top;
        const cam = this.game.camera;
        this._isPinching = true;
        this._pinch = {
            dist: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
            font: window.getZoomFont?.() ?? 14,
            worldX: cam.x + mx / this.charWidth,
            worldY: cam.y + my / this.charHeight,
        };
    }

    _movePinch(a, b) {
        const p = this._pinch;
        if (!p) { this._beginPinch(a, b); return; }
        const dist = Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
        const font = p.font * dist / p.dist;
        if (Math.abs(font - (window.getZoomFont?.() ?? font)) >= 0.25) window.setZoomFont?.(font);
        const rect = this.pre.getBoundingClientRect();
        const mx = (a.clientX + b.clientX) / 2 - rect.left;
        const my = (a.clientY + b.clientY) / 2 - rect.top;
        const cam = this.game.camera;
        cam.x = p.worldX - mx / this.charWidth;
        cam.y = p.worldY - my / this.charHeight;
        cam.clamp();
        cam.targetX = cam.x;
        cam.targetY = cam.y;
    }

    // A finger held still stands in for the right mouse button: it cancels a designation,
    // removes a farm zone, toggles "do first", or orders drafted colonists. On a tile with
    // nothing to act on it shows the tile's info instead, as hovering does with a mouse.
    _startLongPress(pos, touch) {
        this._cancelLongPress();
        const rect = this.pre.getBoundingClientRect();
        const at = { x: touch.clientX - rect.left, y: touch.clientY - rect.top };
        this._longPressTimer = setTimeout(() => {
            this._longPressTimer = null;
            this._longPressFired = true;
            this.dragging = false;
            this.dragStart = null;
            this.dragEnd = null;
            haptic(15);
            // A long press is the touch right-click, which backs out of a move.
            if (this.moveTargeting) { this.cancelMoveTargeting(); return; }
            const tile = this.game.map[pos.y]?.[pos.x];
            const anyDrafted = this.game.colonists.some(c => c.drafted && c.hp > 0);
            if (this.mode === 'normal' && !this.rallyMode && !anyDrafted && !tile?.designation) {
                this.game.ui.showTileTooltipAt?.(pos.x, pos.y, at.x, at.y);
            } else {
                this.handleRightClick(pos);
            }
        }, LONG_PRESS_MS);
    }

    _cancelLongPress() {
        clearTimeout(this._longPressTimer);
        this._longPressTimer = null;
    }

    // A tap that just misses a colonist (by up to TAP_SNAP_PX) selects the nearest one.
    // Returns that colonist's tile, or null when the tap already hit one or none is near.
    // Off while drafted colonists are selected: then a tap is a move order, often right
    // beside other colonists.
    _snapTapToColonist(pos) {
        if (!pos || !this._touchStartPos || this.spellTargeting || this.guardPointTargeting ||
            this.penReassignTargeting || this.moveTargeting || this.rallyMode || this.destroyMode) return null;
        if ((this.game.selectedColonists || []).some(c => c.drafted && c.hp > 0)) return null;
        const live = this.game.colonists.filter(c => c.hp > 0 && !c.onExpedition);
        if (live.some(c => c.x === pos.x && c.y === pos.y)) return null;
        const rect = this.pre.getBoundingClientRect();
        const cam = this.game.camera;
        let best = null;
        let bestDist = TAP_SNAP_PX;
        for (const c of live) {
            const cx = rect.left + (c.x - cam.x + 0.5) * this.charWidth;
            const cy = rect.top + (c.y - cam.y + 0.5) * this.charHeight;
            const d = Math.hypot(cx - this._touchStartPos.x, cy - this._touchStartPos.y);
            if (d < bestDist) { bestDist = d; best = c; }
        }
        return best ? { x: best.x, y: best.y } : null;
    }

    // While a selection drag sits near the map's edge, keep scrolling that way and stretch
    // the selection to the tile under the finger, so one drag can cover more than a screen.
    _updateEdgePan() {
        const v = this._edgePanVelocity();
        if (!v) { this._stopEdgePan(); return; }
        this._edgePanV = v;
        if (this._edgePanRaf) return;
        let last = performance.now();
        const step = (now) => {
            if (!this.dragging || !this._edgePanV || !this._lastTouch) { this._edgePanRaf = null; return; }
            const dt = Math.min(0.05, (now - last) / 1000);
            last = now;
            this.game.camera.pan(this._edgePanV.x * dt, this._edgePanV.y * dt);
            const pos = this.getTouchTile(this._lastTouch);
            if (pos.x < CONFIG.MAP_WIDTH && pos.y < CONFIG.MAP_HEIGHT) {
                this.game.cursor = pos;
                this.dragEnd = pos;
            }
            this._edgePanRaf = requestAnimationFrame(step);
        };
        this._edgePanRaf = requestAnimationFrame(step);
    }

    // Tiles per second to scroll for the finger's current spot, or null away from the edges.
    // The bottom edge is the top of the build panel, which covers the lower map.
    _edgePanVelocity() {
        const t = this._lastTouch;
        if (!t) return null;
        const r = this.pre.getBoundingClientRect();
        let bottom = r.bottom;
        const panel = document.getElementById('build-panel');
        if (panel && panel.style.display !== 'none') bottom = Math.min(bottom, panel.getBoundingClientRect().top);
        const push = (dist) => (dist < EDGE_PAN_ZONE_PX ? (1 - Math.max(0, dist) / EDGE_PAN_ZONE_PX) * EDGE_PAN_MAX_TILES_PER_SEC : 0);
        const x = push(t.clientX - r.left) > 0 ? -push(t.clientX - r.left) : push(r.right - t.clientX);
        const y = push(t.clientY - r.top) > 0 ? -push(t.clientY - r.top) : push(bottom - t.clientY);
        return x || y ? { x, y } : null;
    }

    _stopEdgePan() {
        if (this._edgePanRaf) cancelAnimationFrame(this._edgePanRaf);
        this._edgePanRaf = null;
        this._edgePanV = null;
        this._lastTouch = null;
    }

    // Runs a touch placement and records what it added (designations and farm tiles) as one
    // Undo step, by comparing the tiles around the placement before and after.
    _trackPlacement(from, to, act) {
        const minX = Math.max(0, Math.min(from.x, to.x) - UNDO_MARGIN);
        const maxX = Math.min(CONFIG.MAP_WIDTH - 1, Math.max(from.x, to.x) + UNDO_MARGIN);
        const minY = Math.max(0, Math.min(from.y, to.y) - UNDO_MARGIN);
        const maxY = Math.min(CONFIG.MAP_HEIGHT - 1, Math.max(from.y, to.y) + UNDO_MARGIN);
        const map = this.game.map;
        const before = [];
        for (let y = minY; y <= maxY; y++) {
            for (let x = minX; x <= maxX; x++) before.push(map[y][x].designation, map[y][x].zone);
        }
        act();
        const added = [];
        let i = 0;
        for (let y = minY; y <= maxY; y++) {
            for (let x = minX; x <= maxX; x++, i += 2) {
                const tile = map[y][x];
                const designation = tile.designation && tile.designation !== before[i] ? tile.designation : null;
                const zone = tile.zone && !before[i + 1] ? tile.zone : null;
                if (designation || zone) added.push({ x, y, designation, zone });
            }
        }
        if (added.length === 0) return;
        this._undoStack.push(added);
        if (this._undoStack.length > UNDO_LIMIT) this._undoStack.shift();
        haptic(12);
        this.game.ui.updateBuildPanel(this);
    }

    // Removes what the last touch placement added, unless colonists already finished it.
    // Build designations refund their cost, as cancelling them by hand does.
    undoLastPlacement() {
        const added = this._undoStack.pop();
        if (!added) return;
        let undone = 0;
        for (const { x, y, designation, zone } of added) {
            const tile = this.game.map[y][x];
            if (designation && tile.designation === designation) { cancelDesignation(this.game, x, y); undone++; }
            if (zone && tile.zone === zone) { removeFarmZone(this.game, x, y); undone++; }
        }
        this.game.notifications.push({ text: undone ? tp('ui.input.undid', undone) : tr('ui.input.nothing_to_undo'), tick: this.game.tick, type: 'info' });
        this.game.ui.updateBuildPanel(this);
    }

    get canUndoPlacement() {
        return this._undoStack.length > 0;
    }

    // On touch there is no right button, so with drafted colonists selected a tap on
    // anything but a colonist sends them there (a tap on a colonist still selects it).
    _tapMovesDrafted(pos) {
        if (!pos || this.spellTargeting || this.guardPointTargeting || this.penReassignTargeting ||
            this.moveTargeting || this.rallyMode || this.destroyMode) return false;
        const selected = this.game.selectedColonists || [];
        if (!selected.some(c => c.drafted && c.hp > 0)) return false;
        return !this.game.colonists.some(c => c.x === pos.x && c.y === pos.y && c.hp > 0);
    }

    toggleDeconstructMode() {
        this.deconstructMode = !this.deconstructMode;
        this.game.ui.updateModeDisplay(this);
    }

    toggleDestroyMode() {
        this.destroyMode = !this.destroyMode;
        const btn = document.getElementById('touch-destroy-btn');
        if (btn) btn.classList.toggle('active', this.destroyMode);
    }

    toggleTouchPanMode() {
        this.touchPanMode = !this.touchPanMode;
        for (const btn of document.querySelectorAll('#touch-pan-btn, [data-mode-action="pan"]')) {
            btn.classList.toggle('active', this.touchPanMode);
        }
    }

    toggleRallyMode() {
        this.rallyMode = !this.rallyMode;
        const btn = document.getElementById('touch-rally-btn');
        if (btn) btn.classList.toggle('active', this.rallyMode);
    }

    designateArea(start, end) {
        const minX = Math.min(start.x, end.x), maxX = Math.max(start.x, end.x);
        const minY = Math.min(start.y, end.y), maxY = Math.max(start.y, end.y);

        for (let y = minY; y <= maxY; y++) {
            for (let x = minX; x <= maxX; x++) {
                if (x < 0 || x >= CONFIG.MAP_WIDTH || y < 0 || y >= CONFIG.MAP_HEIGHT) continue;
                if (this.designateMode === 'chop') {
                    designateChop(this.game, x, y);
                } else {
                    designateMine(this.game, x, y);
                }
            }
        }
    }

    buildArea(start, end) {
        if (!this.buildType) return;
        const minX = Math.min(start.x, end.x), maxX = Math.max(start.x, end.x);
        const minY = Math.min(start.y, end.y), maxY = Math.max(start.y, end.y);

        for (let y = minY; y <= maxY; y++) {
            for (let x = minX; x <= maxX; x++) {
                if (x < 0 || x >= CONFIG.MAP_WIDTH || y < 0 || y >= CONFIG.MAP_HEIGHT) continue;
                designateBuild(this.game, x, y, this.buildType, this.buildFacing);
            }
        }
        this.game.ui.updateBuildPanel(this);
    }

    deconstructArea(start, end) {
        const minX = Math.min(start.x, end.x), maxX = Math.max(start.x, end.x);
        const minY = Math.min(start.y, end.y), maxY = Math.max(start.y, end.y);

        for (let y = minY; y <= maxY; y++) {
            for (let x = minX; x <= maxX; x++) {
                if (x < 0 || x >= CONFIG.MAP_WIDTH || y < 0 || y >= CONFIG.MAP_HEIGHT) continue;
                cancelDesignation(this.game, x, y);
            }
        }
    }

    removeFarmZoneArea(start, end) {
        const minX = Math.min(start.x, end.x), maxX = Math.max(start.x, end.x);
        const minY = Math.min(start.y, end.y), maxY = Math.max(start.y, end.y);

        for (let y = minY; y <= maxY; y++) {
            for (let x = minX; x <= maxX; x++) {
                if (x < 0 || x >= CONFIG.MAP_WIDTH || y < 0 || y >= CONFIG.MAP_HEIGHT) continue;
                if (this.game.map[y][x].zone) removeFarmZone(this.game, x, y);
            }
        }
    }

    destroyArea(start, end) {
        const minX = Math.min(start.x, end.x), maxX = Math.max(start.x, end.x);
        const minY = Math.min(start.y, end.y), maxY = Math.max(start.y, end.y);

        for (let y = minY; y <= maxY; y++) {
            for (let x = minX; x <= maxX; x++) {
                if (x < 0 || x >= CONFIG.MAP_WIDTH || y < 0 || y >= CONFIG.MAP_HEIGHT) continue;
                const tile = this.game.map[y][x];
                if (tile.zone) {
                    removeFarmZone(this.game, x, y);
                } else {
                    cancelDesignation(this.game, x, y);
                }
            }
        }
    }

    handleLeftClick(pos) {
        if (this.spellTargeting) {
            this.executeSpellTarget(pos);
            return;
        }
        if (this.guardPointTargeting) {
            this.executeGuardPointTarget(pos);
            return;
        }
        if (this.penReassignTargeting) {
            this.executePenReassignTarget(pos);
            return;
        }
        if (this.moveTargeting) {
            this.executeMoveTarget(pos);
            return;
        }
        if (this.rallyMode) {
            this.handleRightClick(pos);
            return;
        }
        if (this.destroyMode) {
            const tile = this.game.map[pos.y][pos.x];
            if (tile.zone) {
                removeFarmZone(this.game, pos.x, pos.y);
            } else {
                cancelDesignation(this.game, pos.x, pos.y);
            }
            return;
        }
        switch (this.mode) {
            case 'normal':
                this.selectAt(pos);
                break;
            case 'build':
                if (this.deconstructMode) {
                    cancelDesignation(this.game, pos.x, pos.y);
                    break;
                }
                if (!this.buildType) break;
                if (designateBuild(this.game, pos.x, pos.y, this.buildType, this.buildFacing)) {
                    if (this.buildType === 'arcane_core' && this._complexStructurePreview) {
                        const def = COMPLEX_STRUCTURES[this._complexStructurePreview];
                        if (def) {
                            for (const { dx, dy, req } of def.layout) {
                                if (req === 'ritual_chalk') {
                                    const tx = pos.x + dx, ty = pos.y + dy;
                                    if (tx >= 0 && ty >= 0 && tx < CONFIG.MAP_WIDTH && ty < CONFIG.MAP_HEIGHT) {
                                        const tile = this.game.map[ty]?.[tx];
                                        if (tile && (!tile.structure || PLANT_STRUCTURES.has(tile.structure)) && !tile.designation) {
                                            designateBuild(this.game, tx, ty, 'ritual_chalk');
                                        }
                                    }
                                }
                            }
                        }
                    }
                    this.game.ui.updateBuildPanel(this);
                }
                break;
        }
    }

    // Number-key spell casting in normal mode: 1-9 map to the selected
    // colonist's known spells (in listed order). Only targeted spells enter
    // targeting. Auto spells are passive toggles and are skipped.
    castSelectedColonistSpell(num) {
        const colonist = this.game.selectedColonist;
        if (!colonist || colonist.hp <= 0) return;
        const known = colonist.knownSpells;
        if (!known || known.length === 0) return;
        const spellKey = known[num - 1];
        if (!spellKey) return;
        const spell = SPELLS[spellKey];
        if (!spell || spell.castType !== 'targeted') return;

        if (colonist.mana < spell.manaCost) {
            this.game.notifications.push({ text: tr('ui.input.no_mana_for', { name: colonist.name, spell: spell.name }), tick: this.game.tick, type: 'danger' });
            return;
        }
        if (colonist._spellCooldowns && colonist._spellCooldowns[spellKey] &&
            this.game.tick - colonist._spellCooldowns[spellKey] < spell.cooldown * getSpellCooldownMult(this.game)) {
            this.game.notifications.push({ text: tr('ui.input.on_cooldown', { spell: spell.name }), tick: this.game.tick, type: 'danger' });
            return;
        }
        this.startSpellTargeting(colonist.id, spellKey);
    }

    startSpellTargeting(colonistId, spellKey) {
        const spell = SPELLS[spellKey];
        if (!spell || spell.castType !== 'targeted') return;
        this.moveTargeting = null;
        this.spellTargeting = { colonistId, spellKey, spell };
        this.game.notifications.push({ text: tr('ui.input.spell_target', { spell: spell.name }), tick: this.game.tick, type: 'event' });
        this.game.ui.updateModeDisplay(this);
    }

    cancelSpellTargeting() {
        this.spellTargeting = null;
        this.game.notifications.push({ text: tr('ui.input.spell_cancelled'), tick: this.game.tick, type: 'event' });
        this.game.ui.updateModeDisplay(this);
    }

    startPenReassignTargeting(animalId) {
        this.moveTargeting = null;
        this.penReassignTargeting = { animalId };
        this.game.notifications.push({ text: tr('ui.input.pen_target', { building: buildingName('beast_circle') }), tick: this.game.tick, type: 'event' });
        this.game.ui.updateModeDisplay(this);
    }

    cancelPenReassignTargeting() {
        this.penReassignTargeting = null;
        this.game.notifications.push({ text: tr('ui.input.pen_cancelled'), tick: this.game.tick, type: 'event' });
        this.game.ui.updateModeDisplay(this);
    }

    executePenReassignTarget(pos) {
        const tile = this.game.map[pos.y]?.[pos.x];
        if (!tile || tile.structure !== 'beast_circle') {
            this.game.notifications.push({ text: tr('ui.input.pen_need_circle', { building: buildingName('beast_circle') }), tick: this.game.tick, type: 'warning' });
            return;
        }
        const { animalId } = this.penReassignTargeting;
        const animal = this.game.entities.find(a => a.id === animalId && a.tamed);
        if (animal) {
            animal.penX = pos.x;
            animal.penY = pos.y;
            // Cancel any existing feed_animal task for this animal so it gets
            // re-queued at the new pen location.
            for (const t of this.game.taskQueue.getAll()) {
                if (t.type === 'feed_animal' && t.targetAnimalId === animalId) {
                    this.game.taskQueue.remove(t.id);
                    break;
                }
            }
            if (animal._feedTaskQueued !== undefined) animal._feedTaskQueued = false;
            this.game.notifications.push({ text: tr('ui.input.pen_reassigned', { name: entityName(animal.type) }), tick: this.game.tick, type: 'success' });
        }
        this.penReassignTargeting = null;
        this.game.ui.updateModeDisplay(this);
    }

    // Whether the piece selected in build mode can be rotated before placing.
    canRotateBuild() {
        return this.mode === 'build' && !this.deconstructMode && !!this.buildType && isRotatable(this.buildType);
    }

    // Turns the piece about to be placed a quarter turn (dir 1 clockwise, -1
    // counterclockwise). Does nothing for pieces that always face south.
    rotateBuildFacing(dir = 1) {
        if (!this.canRotateBuild()) return;
        this.buildFacing = turnFacing(this.buildFacing, dir);
        haptic(10);
        this.game.ui.updateModeDisplay(this);
    }

    // The FACINGS name for the piece about to be placed.
    get buildFacingName() {
        return FACINGS[this.buildFacing];
    }

    startMoveTargeting(x, y) {
        this.spellTargeting = null;
        this.guardPointTargeting = null;
        this.penReassignTargeting = null;
        if (this.mode !== 'normal') this.setMode('normal');
        // Pan mode turns taps into drags, so a tap could never place the piece.
        if (this.touchPanMode) this.toggleTouchPanMode();
        const type = this.game.map[y][x].structure;
        this.moveTargeting = { x, y, type };
        const name = buildingName(type);
        this.game.notifications.push({ text: tr('ui.input.move_target', { name }), tick: this.game.tick, type: 'event' });
        this.game.ui.updateModeDisplay(this);
    }

    cancelMoveTargeting() {
        this.moveTargeting = null;
        this.game.notifications.push({ text: tr('ui.input.move_cancelled'), tick: this.game.tick, type: 'event' });
        this.game.ui.updateModeDisplay(this);
    }

    // Clicking the piece itself again backs out. A bad tile keeps targeting
    // active (with the reason) so the player can pick another one.
    executeMoveTarget(pos) {
        const { x, y, type } = this.moveTargeting;
        // The piece was destroyed or swapped (a raid, a save load) since targeting began.
        if (this.game.map[y]?.[x]?.structure !== type) {
            this.moveTargeting = null;
            this.game.notifications.push({ text: tr('msg.move.not_movable'), tick: this.game.tick, type: 'warning' });
            this.game.ui.updateModeDisplay(this);
            return;
        }
        if (pos.x === x && pos.y === y) { this.cancelMoveTargeting(); return; }
        if (!this.game.moveStructureTo(x, y, pos.x, pos.y)) {
            // The piece itself is gone or now has an order on it: stop targeting.
            if (getMoveSourceError(this.game, x, y)) {
                this.moveTargeting = null;
                this.game.ui.updateModeDisplay(this);
            }
            return;
        }
        this.moveTargeting = null;
        haptic(15);
        this.game.ui.updateModeDisplay(this);
    }

    startGuardPointTargeting(colonistId) {
        this.moveTargeting = null;
        this.guardPointTargeting = { colonistId };
        const colonist = this.game.getColonist(colonistId);
        this.game.notifications.push({ text: tr('ui.input.guard_target', { name: colonist.name }), tick: this.game.tick, type: 'event' });
        this.game.ui.updateModeDisplay(this);
    }

    cancelGuardPointTargeting() {
        this.guardPointTargeting = null;
        this.game.notifications.push({ text: tr('ui.input.guard_cancelled'), tick: this.game.tick, type: 'event' });
        this.game.ui.updateModeDisplay(this);
    }

    executeGuardPointTarget(pos) {
        const { colonistId } = this.guardPointTargeting;
        const colonist = this.game.getColonist(colonistId);
        if (!colonist || colonist.hp <= 0) {
            this.guardPointTargeting = null;
            return;
        }

        if (!isPassable(this.game.map, pos.x, pos.y)) {
            this.game.notifications.push({ text: tr('ui.input.guard_impassable'), tick: this.game.tick, type: 'danger' });
            return;
        }

        this.game.setGuardPost(colonistId, pos);
        this.guardPointTargeting = null;
        this.game.ui.updateModeDisplay(this);
    }

    executeSpellTarget(pos) {
        const { colonistId, spellKey, spell } = this.spellTargeting;
        const colonist = this.game.getColonist(colonistId);
        if (!colonist || colonist.hp <= 0) {
            this.spellTargeting = null;
            return;
        }

        if (colonist.mana < spell.manaCost) {
            this.game.notifications.push({ text: tr('ui.input.no_mana', { name: colonist.name }), tick: this.game.tick, type: 'danger' });
            this.spellTargeting = null;
            return;
        }

        if (!colonist._spellCooldowns) colonist._spellCooldowns = {};
        if (colonist._spellCooldowns[spellKey] && this.game.tick - colonist._spellCooldowns[spellKey] < spell.cooldown * getSpellCooldownMult(this.game)) {
            this.game.notifications.push({ text: tr('ui.input.on_cooldown', { spell: spell.name }), tick: this.game.tick, type: 'danger' });
            this.spellTargeting = null;
            return;
        }

        const dist = manhattanDist(colonist.x, colonist.y, pos.x, pos.y);
        if (spell.range && dist > spell.range) {
            this.game.notifications.push({ text: tr('ui.input.out_of_range', { range: spell.range }), tick: this.game.tick, type: 'danger' });
            return;
        }

        colonist.mana -= spell.manaCost;
        colonist._spellCooldowns[spellKey] = this.game.tick;
        this.game.castTargetedSpell(colonist, spell, pos);
        this.spellTargeting = null;
        this.game.ui.updateModeDisplay(this);
    }

    handleRightClick(pos) {
        if (this.mode === 'build' || this.mode === 'designate') {
            cancelDesignation(this.game, pos.x, pos.y);
        } else if (this.mode === 'zone') {
            removeFarmZone(this.game, pos.x, pos.y);
        } else if (this.mode === 'normal') {
            const drafted = this.game.colonists.filter(c => c.drafted && c.hp > 0);
            // With nobody drafted, right-clicking an order toggles "do first", so a far
            // job (a crypt wall, a distant mine) isn't starved by nearer work of the same kind.
            if (drafted.length === 0) {
                this.toggleDoFirst(pos);
                return;
            }
            // Right-clicking a breakable wall orders the drafted colonists to bash it down.
            if (drafted.length > 0 && isDraftBreakableWall(this.game.map, pos.x, pos.y)) {
                for (const c of drafted) {
                    c.draftBreakTarget = { x: pos.x, y: pos.y };
                    c.draftInteractTarget = null;
                    c.draftTarget = null;
                    c.path = [];
                }
                const text = drafted.length === 1
                    ? tr('ui.input.order_break_one', { name: drafted[0].name })
                    : tp('ui.input.order_break_many', drafted.length);
                this.game.notifications.push({ text, tick: this.game.tick, type: 'success' });
                return;
            }
            // Right-clicking an ancient chest or dormant rift anchor orders them to loot or attune it.
            if (drafted.length > 0 && isDraftInteractable(this.game.map, pos.x, pos.y)) {
                for (const c of drafted) {
                    c.draftInteractTarget = { x: pos.x, y: pos.y, work: 0 };
                    c.draftBreakTarget = null;
                    c.draftTarget = null;
                    c.path = [];
                }
                const anchor = this.game.map[pos.y][pos.x].structure === 'rift_anchor';
                const text = drafted.length === 1
                    ? tr(anchor ? 'ui.input.order_attune_one' : 'ui.input.order_loot_one', { name: drafted[0].name })
                    : tp(anchor ? 'ui.input.order_attune_many' : 'ui.input.order_loot_many', drafted.length);
                this.game.notifications.push({ text, tick: this.game.tick, type: 'success' });
                return;
            }
            for (const c of drafted) {
                c.draftBreakTarget = null;
                c.draftInteractTarget = null;
            }
            if (drafted.length <= 1) {
                for (const c of drafted) {
                    c.draftTarget = { x: pos.x, y: pos.y };
                    c.path = [];
                }
            } else {
                const targets = this.getSpreadPositions(pos.x, pos.y, drafted.length);
                for (let i = 0; i < drafted.length; i++) {
                    drafted[i].draftTarget = targets[i];
                    drafted[i].path = [];
                }
            }
        }
    }

    toggleDoFirst(pos) {
        const tile = this.game.map[pos.y]?.[pos.x];
        if (!tile?.designation) return;
        const task = this.game.taskQueue.getAllByPosition(pos.x, pos.y).find(t => t.type === tile.designation.type);
        if (!task) return;
        task.doFirst = !task.doFirst;
        const label = DESIGNATION_LABELS[tile.designation.type] ? tr(DESIGNATION_LABELS[tile.designation.type]) : tile.designation.type.replace(/_/g, ' ');
        this.game.notifications.push({ text: tr(task.doFirst ? 'ui.input.do_first_on' : 'ui.input.do_first_off', { task: label }), tick: this.game.tick, type: 'success' });
    }

    getSpreadPositions(cx, cy, count) {
        const positions = [{ x: cx, y: cy }];
        let radius = 1;
        while (positions.length < count) {
            for (let dx = -radius; dx <= radius && positions.length < count; dx++) {
                for (let dy = -radius; dy <= radius && positions.length < count; dy++) {
                    if (dx === 0 && dy === 0) continue;
                    if (Math.abs(dx) !== radius && Math.abs(dy) !== radius) continue;
                    const nx = cx + dx, ny = cy + dy;
                    if (isPassable(this.game.map, nx, ny)) {
                        positions.push({ x: nx, y: ny });
                    }
                }
            }
            radius++;
            if (radius > 5) break;
        }
        return positions;
    }

    selectColonistsInRect(start, end) {
        const minX = Math.min(start.x, end.x), maxX = Math.max(start.x, end.x);
        const minY = Math.min(start.y, end.y), maxY = Math.max(start.y, end.y);
        const inRect = (e) => e.hp > 0 && e.x >= minX && e.x <= maxX && e.y >= minY && e.y <= maxY;

        const colonists = this.game.colonists.filter(inRect);
        const animals = this.game.entities.filter(e => inRect(e) && e.category === 'animal' && !e.tamed);
        const tamed = this.game.entities.filter(e => inRect(e) && e.tamed);
        const summons = this.game.entities.filter(e => inRect(e) && e.category === 'summon');
        const raiders = this.game.raiders.filter(inRect);
        const waveEnemies = this.game.waves ? this.game.waves.enemies.filter(inRect) : [];

        if (colonists.length === 0 && animals.length === 0 && tamed.length === 0 && raiders.length === 0 && waveEnemies.length === 0 && summons.length === 0) {
            this.game.selectedColonist = null;
            this.game.selectedColonists = [];
            this.game.ui.showColonyOverview();
            return;
        }

        if (colonists.length > 0) {
            this.game.selectedColonist = colonists[0];
            this.game.selectedColonists = colonists;
            if (colonists.length > 1 && animals.length === 0 && tamed.length === 0 && raiders.length === 0 && waveEnemies.length === 0 && summons.length === 0) {
                this.game.ui.showMultiColonistInfo(colonists);
                this.game.notifications.push({ text: tp('ui.input.selected_colonists', colonists.length), tick: this.game.tick, type: 'success' });
                return;
            }
        } else {
            this.game.selectedColonist = null;
            this.game.selectedColonists = [];
        }

        const cx = Math.floor((minX + maxX) / 2);
        const cy = Math.floor((minY + maxY) / 2);
        const tile = this.game.map[cy][cx];
        this.game.ui.showTileEntities(tile, cx, cy, colonists, animals, [...raiders, ...waveEnemies], tamed, summons);
    }

    selectAt(pos) {
        const colonistsHere = this.game.colonists.filter(c => c.x === pos.x && c.y === pos.y && c.hp > 0);
        const atPos = (e) => e.x === pos.x && e.y === pos.y && e.hp > 0;
        const animalsHere = this.game.entities.filter(e => atPos(e) && e.category === 'animal' && !e.tamed);
        const tamedHere = this.game.entities.filter(e => atPos(e) && e.tamed);
        const summonsHere = this.game.entities.filter(e => atPos(e) && e.category === 'summon');
        const raidersHere = this.game.raiders.filter(atPos);
        const waveEnemiesHere = this.game.waves ? this.game.waves.enemies.filter(atPos) : [];
        const tile = this.game.map[pos.y][pos.x];

        if (colonistsHere.length > 0) {
            this.game.selectedColonist = colonistsHere[0];
            this.game.selectedColonists = colonistsHere;
        } else {
            this.game.selectedColonist = null;
            this.game.selectedColonists = [];
        }

        // Clicking bare terrain (nothing on it, no feature worth inspecting)
        // clears the info panel so only the persistent Colony Summary shows,
        // rather than a near-empty "Terrain: grass" tile block above it.
        const nothingHere = colonistsHere.length === 0 && animalsHere.length === 0 && tamedHere.length === 0
            && summonsHere.length === 0 && raidersHere.length === 0 && waveEnemiesHere.length === 0;
        const bareTile = !tile.structure && !tile.floor && !tile.resource && !tile.zone
            && tile.roomId === null;
        if (nothingHere && bareTile) {
            this.game.radiusHighlight = null;
            this.game.ui.showColonyOverview();
            return;
        }

        this.game.radiusHighlight = this._getRadiusHighlight(pos, tile, colonistsHere);
        this.game.ui.showTileEntities(tile, pos.x, pos.y, colonistsHere, animalsHere, [...raidersHere, ...waveEnemiesHere], tamedHere, summonsHere);
    }

    _getRadiusHighlight(pos, tile, colonistsHere) {
        if (tile.structure === 'artifact_pedestal' && tile.pedestalArtifact) {
            const stats = getTilePedestalStats(tile);
            if (stats?.radius && stats.radius !== 'global') {
                return { x: pos.x, y: pos.y, radius: stats.radius, color: '#ccaa4466' };
            }
        }
        if (colonistsHere.length > 0) {
            const c = colonistsHere[0];
            if (c.trinket && !c.trinketBroken && c.trinket.pedestal?.radius && c.trinket.pedestal.radius !== 'global') {
                return { x: pos.x, y: pos.y, radius: c.trinket.pedestal.radius, color: '#ccaa4466' };
            }
        }
        const bDef = BUILDINGS[tile.structure];
        if (bDef?.power?.damage && bDef.power.warmRadius) {
            return { x: pos.x, y: pos.y, radius: bDef.power.warmRadius, color: '#ff444466' };
        }
        if (bDef?.power?.damage && bDef.power.range) {
            return { x: pos.x, y: pos.y, radius: bDef.power.range, color: '#ff444466' };
        }
        if (bDef?.power?.warmRadius) {
            return { x: pos.x, y: pos.y, radius: bDef.power.warmRadius, color: '#ff884466' };
        }
        if (bDef?.lightRadius) {
            return { x: pos.x, y: pos.y, radius: bDef.lightRadius, color: '#ffff4444' };
        }
        if (bDef?.power?.radius) {
            return { x: pos.x, y: pos.y, radius: bDef.power.radius, color: '#aa88ff44' };
        }
        return null;
    }
}
