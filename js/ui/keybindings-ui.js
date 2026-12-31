// Shared keybinding UI helpers used by both the in-game settings panel and the
// start-screen settings panel. The start screen has no Game instance, so these
// helpers read/write bindings directly from localStorage ('colony_settings')
// rather than through game.settings. The in-game panel passes an onApply
// callback so it can additionally re-apply bindings to the live InputHandler.
import { DEFAULT_KEYMAP, KEYBIND_ACTIONS, BUILD_MODE_ACTIONS, NOT_IN_BUILD_MODE_ACTIONS } from '../core/config.js';
import { escapeHtml, escapeAttr } from './ui-utils.js';
import { t } from '../core/i18n.js';

const SETTINGS_KEY = 'colony_settings';
// Keys handled structurally by the input handler. Not rebindable.
const RESERVED_KEYS = ['tab', 'escape', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

function readSettings() {
    try {
        return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
    } catch (e) {
        return {};
    }
}

function writeSettings(s) {
    try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
    } catch (e) {}
}

export function getStoredBindings() {
    return readSettings().keyBindings || {};
}

// Rebinding replaces an action's primary key and keeps its secondary keys
// (e.g. arrow-key alternates), so a rebind doesn't silently drop them.
export function rebindKeyList(action, key, overrides = getStoredBindings()) {
    const k = key.toLowerCase();
    const current = effectiveKeys(action, overrides);
    return [k, ...current.slice(1).filter(c => c !== k)];
}

export function setStoredBinding(action, key) {
    const s = readSettings();
    if (!s.keyBindings) s.keyBindings = {};
    s.keyBindings[action] = rebindKeyList(action, key, s.keyBindings);
    writeSettings(s);
}

export function clearStoredBindings() {
    const s = readSettings();
    s.keyBindings = {};
    writeSettings(s);
}

// Remove the override for a single action, reverting it to its DEFAULT_KEYMAP value.
export function resetStoredBinding(action) {
    const s = readSettings();
    if (s.keyBindings) delete s.keyBindings[action];
    writeSettings(s);
}

// The effective keys for an action = its override if present, else the default.
function effectiveKeys(action, overrides) {
    return overrides[action] || DEFAULT_KEYMAP[action] || [];
}

// Whether two different actions sharing a key would fight over it. A
// build-mode-only action may share with an action that does nothing in build
// mode (R: rotate while building, Research otherwise).
function actionsClash(a, b) {
    const split = (x, y) => BUILD_MODE_ACTIONS.has(x) && NOT_IN_BUILD_MODE_ACTIONS.has(y);
    return !split(a, b) && !split(b, a);
}

// Build a set of keys that are bound to two clashing actions across the full
// keymap (conflicts). Keys are compared case-insensitively as stored.
function conflictingKeys(overrides) {
    const actionsByKey = {};
    for (const group of KEYBIND_ACTIONS) {
        for (const { action } of group.items) {
            for (const key of effectiveKeys(action, overrides)) {
                (actionsByKey[key] || (actionsByKey[key] = [])).push(action);
            }
        }
    }
    const conflicts = new Set();
    for (const [key, actions] of Object.entries(actionsByKey)) {
        if (actions.some((a, i) => actions.slice(i + 1).some(b => actionsClash(a, b)))) conflicts.add(key);
    }
    return conflicts;
}

// Labels of the other actions that `key` is already bound to and clashes with.
function actionsUsingKey(key, exceptAction, overrides) {
    const labels = [];
    for (const group of KEYBIND_ACTIONS) {
        for (const { action, label } of group.items) {
            if (action !== exceptAction && actionsClash(action, exceptAction)
                && effectiveKeys(action, overrides).includes(key)) labels.push(label);
        }
    }
    return labels;
}

// Human-readable label for a stored key string.
export function formatKeyLabel(key) {
    const names = { ' ': 'ui.keybinds.key_space', 'home': 'ui.keybinds.key_home', 'escape': 'ui.keybinds.key_esc', 'tab': 'ui.keybinds.key_tab' };
    const arrows = { 'arrowup': '↑', 'arrowdown': '↓', 'arrowleft': '←', 'arrowright': '→' };
    if (names[key]) return t(names[key]);
    if (arrows[key]) return arrows[key];
    return key.length === 1 ? key.toUpperCase() : key;
}

export function isReservedKey(key) {
    return RESERVED_KEYS.includes(key.toLowerCase());
}

// Build the grouped keybinding rows. `rebindExpr` is the JS expression string
// placed in each rebind button's inline onclick. It receives the action name and
// the button element, e.g. "window.game.ui._startRebind" or "window.startRebindKey".
// `resetExpr` is the expression for the per-row "Default" button. It receives the
// action name only. A trailing "(...)" call is appended to each automatically.
// Keys bound to more than one action are highlighted in red as conflicts.
export function keybindingRowsHtml(rebindExpr, resetExpr) {
    const overrides = getStoredBindings();
    const conflicts = conflictingKeys(overrides);
    let html = `<div style="color:#888;font-size:10px;margin-bottom:6px;">${escapeHtml(t('ui.keybinds.help'))} <span style="color:#ff6666;">${escapeHtml(t('ui.keybinds.red'))}</span> ${escapeHtml(t('ui.keybinds.red_meaning'))}</div>`;
    for (const group of KEYBIND_ACTIONS) {
        html += `<div style="color:#88aaff;font-size:11px;margin:4px 0 2px;">${escapeHtml(group.group)}</div>`;
        for (const { action, label } of group.items) {
            const keys = effectiveKeys(action, overrides);
            const keyLabel = escapeHtml(keys.map(k => formatKeyLabel(k)).join(' / ') || '—');
            const hasConflict = keys.some(k => conflicts.has(k));
            const color = hasConflict ? '#ff6666' : '#ffcc00';
            const border = hasConflict ? '#aa3333' : '#555';
            html += `<div class="settings-row" style="justify-content:space-between;gap:6px;">`;
            html += `<label style="flex:1;">${escapeHtml(label)}</label>`;
            html += `<button data-rebind-action="${action}"${hasConflict ? ` title="${escapeAttr(t('ui.keybinds.conflict'))}"` : ''} onclick="${rebindExpr}('${action}', this)" style="min-width:54px;background:#1a1a2e;color:${color};border:1px solid ${border};border-radius:3px;padding:2px 8px;cursor:pointer;font-family:inherit;">${keyLabel}</button>`;
            html += `<button title="${escapeAttr(t('ui.keybinds.reset_tip'))}" onclick="${resetExpr}('${action}')" style="background:#2a2a3e;color:#aaa;border:1px solid #555;border-radius:3px;padding:2px 6px;cursor:pointer;font-family:inherit;font-size:10px;">${escapeHtml(t('ui.keybinds.default'))}</button>`;
            html += `</div>`;
        }
    }
    return html;
}

// Modifier keys alone can't be a binding; capture keeps waiting past them.
const MODIFIER_KEYS = ['shift', 'control', 'alt', 'altgraph', 'meta', 'os', 'capslock', 'fn', 'numlock', 'scrolllock'];

// Capture the next keypress for `action` and persist it. `onApply(action, key,
// keys, conflicts)` runs after a successful bind (e.g. to re-apply live and
// re-render). `keys` is the action's full new key list and `conflicts` the
// labels of other actions already using `key`. `onError` runs when a reserved
// key is pressed. Esc cancels. A pending capture is stored on the module so a
// second click cancels/replaces it, and cancelRebindCapture() drops it when the
// panel closes.
let _pendingCapture = null;
let _pendingRestore = null;

export function cancelRebindCapture() {
    if (_pendingCapture) document.removeEventListener('keydown', _pendingCapture, true);
    if (_pendingRestore) _pendingRestore();
    _pendingCapture = null;
    _pendingRestore = null;
}

export function beginRebindCapture(action, btn, onApply, onError) {
    cancelRebindCapture();
    const prevLabel = btn.textContent;
    const prevColor = btn.style.color;
    btn.textContent = t('ui.keybinds.press');
    btn.style.color = '#ff8888';
    const restore = () => {
        btn.textContent = prevLabel;
        btn.style.color = prevColor;
    };
    const capture = (e) => {
        // The panel was closed or re-rendered without this row: the capture is
        // stale, so drop it and let the key through.
        if (!btn.isConnected && !document.querySelector(`[data-rebind-action="${action}"]`)?.offsetParent) {
            cancelRebindCapture();
            return;
        }
        e.preventDefault();
        e.stopPropagation();
        const key = e.key.toLowerCase();
        if (MODIFIER_KEYS.includes(key)) return;
        cancelRebindCapture();
        if (key === 'escape') return;
        if (isReservedKey(key)) {
            if (onError) onError(key);
            return;
        }
        const overrides = getStoredBindings();
        const conflicts = actionsUsingKey(key, action, overrides);
        const keys = rebindKeyList(action, key, overrides);
        setStoredBinding(action, key);
        if (onApply) onApply(action, key, keys, conflicts);
    };
    _pendingCapture = capture;
    _pendingRestore = restore;
    document.addEventListener('keydown', capture, true);
}
