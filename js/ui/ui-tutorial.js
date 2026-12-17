import { installTutorialPointer } from './ui-tutorial-pointer.js';
import { escapeHtml, isTouchUI, isCompactLayout, touchText } from './ui-utils.js';
import { t } from '../core/i18n.js';
import { CONFIG, REALMS, RESEARCH, BUILDINGS } from '../core/config.js';
import { chainName } from '../systems/ruins.js';
import { getRecommendedObjective } from '../systems/objectives.js';

export function installTutorialPanel(UI) {
    Object.assign(UI.prototype, tutorialMethods);
    installTutorialPointer(UI);
}

// Shows "[F]" style hints as keycaps so they stand out from the sentence.
function withKeycaps(text) {
    return text.replace(/\[([A-Za-z0-9,./<>+-]{1,8})\]/g, '<kbd>$1</kbd>');
}

// Steps are long, so the words that matter are marked **like this** in the locale text.
function withBold(text) {
    return text.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

const formatStepText = (text) => withBold(withKeycaps(text));

// The width the player dragged the note to, in px, kept across sessions.
const NOTE_WIDTH_KEY = 'tutorialNoteWidth';
const NOTE_MIN_WIDTH = 200;



/** Title and description for an objective step (see getRecommendedObjective). */
function objectiveText(step) {
    switch (step.kind) {
        case 'research': {
            const name = RESEARCH[step.research]?.name || step.research;
            return { title: t('ui.objectives.research.title', { name }), desc: t(`ui.objectives.research.desc_${step.purpose}`, { name }) };
        }
        case 'build': {
            const name = BUILDINGS[step.building]?.name || step.building;
            const which = step.building === 'void_nexus' ? 'nexus' : 'gate';
            return { title: t('ui.objectives.build.title', { name }), desc: t(`ui.objectives.build.desc_${which}`, { name }) };
        }
        case 'wave':
            return { title: t('ui.objectives.wave.title', { n: step.wave }), desc: t('ui.objectives.wave.desc') };
        case 'breach': {
            const chain = chainName(step.chain);
            let desc = t(step.discovered ? 'ui.objectives.breach.desc' : 'ui.objectives.breach.desc_unfound', { chain });
            if (!CONFIG.PEACEFUL_MODE) desc += ' ' + t('ui.objectives.breach.guardians');
            return { title: t('ui.objectives.breach.title', { chain }), desc };
        }
        case 'attune': {
            const chain = chainName(step.chain);
            return { title: t('ui.objectives.attune.title', { chain }), desc: t('ui.objectives.attune.desc', { chain }) };
        }
        case 'explore': {
            const realm = REALMS[step.realm].name;
            return { title: t('ui.objectives.explore.title', { realm }), desc: t('ui.objectives.explore.desc', { realm }) };
        }
        case 'boss': {
            const realm = REALMS[step.realm].name;
            const boss = REALMS[step.realm].boss?.name || realm;
            const chain = chainName(step.chain);
            return { title: t('ui.objectives.boss.title', { boss, realm }), desc: t('ui.objectives.boss.desc', { boss, realm, chain }) };
        }
    }
    return { title: '', desc: '' };
}

// Crypt steps only get a button once the crypt is on the map, so the hint never reveals its location.
const objectiveHasGoTo = (step) => step.kind !== 'breach' || step.discovered;

const tutorialMethods = {
    initTutorialNote() {
        this._tutorialExpanded = true;
        this._tutorialEl = document.getElementById('tutorial-note');
        if (!this._tutorialEl) return;
        this._initTutorialResize();
        this._listen(this._tutorialEl, 'click', (e) => {
            const cls = e.target.classList;
            if (cls.contains('tutorial-collapse')) {
                this._tutorialExpanded = false;
                this.updateTutorialNote(this.game);
            } else if (cls.contains('tutorial-expand')) {
                this._tutorialExpanded = true;
                this.updateTutorialNote(this.game);
            } else if (cls.contains('tutorial-goto')) {
                this.game.tutorial.goTo(this.game);
            } else if (cls.contains('tutorial-ack')) {
                this.game.tutorial.acknowledge(this.game);
            } else if (cls.contains('tutorial-skip')) {
                this.game.tutorial.skip(this.game);
            } else if (cls.contains('objective-goto')) {
                this._goToObjective(this.game);
            } else if (cls.contains('objective-hide')) {
                this.game.settings.showObjectives = false;
                this.game.saveSettingsToStorage?.();
                this.updateTutorialNote(this.game);
            }
        });
        this.initTutorialPointer();
    },

    // Dragging the left edge widens the note. The handle is part of the note's HTML,
    // which is rebuilt often, so the listener sits on the note itself.
    _initTutorialResize() {
        const el = this._tutorialEl;
        const saved = parseInt(localStorage.getItem(NOTE_WIDTH_KEY), 10);
        if (saved > 0) el.style.setProperty('--tutorial-note-width', `${saved}px`);
        let startX = 0, startWidth = 0;
        const onMove = (e) => {
            const width = Math.round(Math.max(NOTE_MIN_WIDTH, Math.min(window.innerWidth * 0.5, startWidth + startX - e.clientX)));
            el.style.setProperty('--tutorial-note-width', `${width}px`);
        };
        const onUp = () => {
            el.classList.remove('resizing');
            document.body.style.cursor = '';
            document.removeEventListener('pointermove', onMove);
            document.removeEventListener('pointerup', onUp);
            try { localStorage.setItem(NOTE_WIDTH_KEY, String(el.offsetWidth)); } catch (err) { /* best-effort */ }
        };
        this._listen(el, 'pointerdown', (e) => {
            if (!e.target.classList.contains('tutorial-resize')) return;
            e.preventDefault();
            e.stopPropagation();
            startX = e.clientX;
            startWidth = el.offsetWidth;
            el.classList.add('resizing');
            document.body.style.cursor = 'ew-resize';
            document.addEventListener('pointermove', onMove);
            document.addEventListener('pointerup', onUp);
        });
    },

    // Narrow screens: the card covers much of the map, so touching the map tucks it down
    // to its header (tap + to bring it back).
    onMapTouched() {
        if (!this._tutorialExpanded || !isCompactLayout() || !this._tutorialEl || this._tutorialEl.style.display === 'none') return;
        this._tutorialExpanded = false;
        this.updateTutorialNote(this.game);
    },

    updateTutorialNote(game) {
        const el = this._tutorialEl;
        if (!el) return;

        const tutorial = game.tutorial;
        if (!game.settings.showTutorial || tutorial.isFinished()) {
            this._renderObjectiveNote(game);
            return;
        }

        const toggle = this._tutorialExpanded
            ? '<span class="tutorial-collapse">&minus;</span>'
            : '<span class="tutorial-expand">+</span>';
        let html;

        if (tutorial.isChecklist) {
            const done = tutorial.completedCount;
            html = `<div class="tutorial-header"><span class="tutorial-step">${escapeHtml(t('ui.tutorial_ui.goals', { done, total: tutorial.totalSteps }))}</span>${toggle}</div>`;
            if (this._tutorialExpanded) {
                html += '<ul class="tutorial-goals">';
                for (const goal of tutorial.steps) {
                    const isDone = tutorial.completed.has(goal.id);
                    html += `<li class="${isDone ? 'done' : ''}">${isDone ? '&#10003;' : '&#9744;'} ${formatStepText(touchText(goal.title))}</li>`;
                }
                html += '</ul>';
            }
        } else {
            const task = tutorial.getCurrentTask();
            if (!task) {
                this._hideTutorialNote();
                return;
            }
            const step = tutorial.currentStep + 1;
            const total = tutorial.totalSteps;
            const pct = Math.round((tutorial.currentStep / total) * 100);
            html = `<div class="tutorial-header"><span class="tutorial-step">${escapeHtml(t('ui.tutorial_ui.step', { step, total }))}</span>${toggle}</div>`
                + `<div class="tutorial-progress"><div class="tutorial-progress-fill" style="width:${pct}%"></div></div>`
                + `<div class="tutorial-title">${escapeHtml(touchText(task.title))}</div>`;
            if (this._tutorialExpanded) {
                html += `<div class="tutorial-desc">${formatStepText(touchText(tutorial.getDescription(task, isTouchUI())))}</div>`;
                const help = touchText(tutorial.getHelpText(game));
                if (help) html += `<div class="tutorial-help">${formatStepText(help)}</div>`;
                html += task.manual
                    ? `<button class="tutorial-ack">${escapeHtml(t('ui.tutorial_ui.got_it'))}</button>`
                    : `<button class="tutorial-goto">${escapeHtml(t('ui.tutorial_ui.go_to'))}</button>`;
                if (!task.manual) html += `<div class="tutorial-skip">${escapeHtml(t('ui.tutorial_ui.skip'))}</div>`;
            }
        }

        this._showTutorialNoteHtml(html);
    },

    /** Writes the note's HTML, only touching the DOM when it changed. */
    _showTutorialNoteHtml(html) {
        const el = this._tutorialEl;
        if (this._tutorialExpanded) html += '<div class="tutorial-resize"></div>';

        el.style.display = 'block';
        el.classList.toggle('expanded', this._tutorialExpanded);
        // The note is refreshed on a timer, so only touch the DOM when its content changed.
        // Replacing it every tick would eat clicks that land mid-update.
        if (html !== this._tutorialHtml) {
            this._tutorialHtml = html;
            el.innerHTML = html;
        }
    },

    _hideTutorialNote() {
        this._tutorialEl.style.display = 'none';
        this._tutorialHtml = null;
        this._objective = null;
    },

    // After the tutorial (or with it turned off), the note shows one recommended objective.
    _renderObjectiveNote(game) {
        const step = game.settings.showObjectives !== false ? getRecommendedObjective(game) : null;
        this._objective = step;
        if (!step) {
            this._hideTutorialNote();
            return;
        }
        const text = objectiveText(step);
        const toggle = this._tutorialExpanded
            ? '<span class="tutorial-collapse">&minus;</span>'
            : '<span class="tutorial-expand">+</span>';
        let html = `<div class="tutorial-header"><span class="tutorial-step">${escapeHtml(t('ui.objectives.header'))}</span>${toggle}</div>`
            + `<div class="tutorial-title">${escapeHtml(touchText(text.title))}</div>`;
        if (this._tutorialExpanded) {
            html += `<div class="tutorial-desc">${formatStepText(touchText(text.desc))}</div>`;
            if (step.raisesCap) html += `<div class="tutorial-help">${formatStepText(t('ui.objectives.reward_cap'))}</div>`;
            if (objectiveHasGoTo(step)) html += `<button class="objective-goto">${escapeHtml(t('ui.tutorial_ui.go_to'))}</button>`;
            html += `<div class="objective-hide">${escapeHtml(t('ui.objectives.hide'))}</div>`;
        }
        this._showTutorialNoteHtml(html);
    },

    // Opens the panel (or centers the map on the spot) where the objective is done.
    _goToObjective(game) {
        const step = this._objective;
        if (!step) return;
        switch (step.kind) {
            case 'research':
                if (!this.researchPanelVisible) this.toggleResearchPanel();
                break;
            case 'build':
                game.input.buildType = step.building;
                game.input.setBuildCategory(BUILDINGS[step.building].category);
                game.input.setMode('build');
                break;
            case 'wave':
            case 'explore':
            case 'boss': {
                const tab = step.kind === 'wave' ? 'nexus' : 'expeditions';
                if (this.arcanePanelVisible) {
                    this._arcaneTab = tab;
                    this._lastArcaneHtml = '';
                    this.updateArcanePanel();
                } else {
                    this.toggleArcanePanel(tab);
                }
                break;
            }
            case 'breach':
            case 'attune':
                game.camera.centerOn(step.x, step.y);
                break;
        }
    },
};
