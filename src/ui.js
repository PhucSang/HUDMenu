import {
    DEFAULT_KEEP_REPLIES,
    MAX_BARS,
    MAX_EMOJI_LENGTH,
    MAX_KEEP_REPLIES,
    MAX_LABEL_LENGTH,
    MAX_SUBJECTS,
    MAX_TAB_NAME_LENGTH,
    METER_COLORS,
    MODULE_NAME,
} from './config.js';
import {
    createTab,
    createTracker,
    findTab,
    findTracker,
    getSettings,
    isKeyTaken,
    isValidKey,
    saveSettings,
    slugify,
    uid,
} from './store.js';
import { deleteIconFile, prepareIconFile, uploadIconFile } from './icons.js';
import { GRID_COLUMNS, GRID_ROW_HEIGHT, MAX_CARD_ROWS, canPlace, resolveLayout, sanitizeRect } from './layout.js';
import { cardBaseId, cleanSubjectName, subjectCardId, subjectNameKey } from './subjects.js';

const EMPTY_SNAPSHOT = { values: {}, warnings: {}, lastReplyStatus: 'no_reply' };

function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}

function formatNumber(value) {
    if (!Number.isFinite(value)) return '—';
    const rounded = Math.round(value * 100) / 100;
    return rounded.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function formatValueWithUnit(value, unit) {
    const text = typeof value === 'number' && Number.isFinite(value) ? formatNumber(value) : String(value ?? '—');
    const suffix = String(unit ?? '');
    if (!suffix) return text;
    return suffix === '%' ? `${text}%` : `${text} ${suffix}`;
}

function trackerSummary(tracker) {
    if (tracker.type === 'subject') {
        const cfg = tracker.subject ?? {};
        const bars = 1 + (cfg.meters?.length ?? 0);
        const who = cfg.source === 'fixed'
            ? `${cfg.names?.length ?? 0} fixed subject${cfg.names?.length === 1 ? '' : 's'}`
            : 'subjects from story';
        return `Subjects · ${bars} bar${bars === 1 ? '' : 's'} · ${who} · ${tracker.key}`;
    }
    if (tracker.type === 'number') {
        return `Number · ${tracker.display === 'bar' ? 'Progress bar' : 'Value'} · ${tracker.key}`;
    }
    if (tracker.type === 'prose') return `Prose · ${tracker.key}`;
    return `Text · ${tracker.key}`;
}

/**
 * Creates the HUD user interface mounted on the template root element.
 * @param {HTMLElement} root Element containing templates/hud.html markup.
 * @param {{
 *   getSnapshot?: () => { values: Record<string, any>, warnings: Record<string, 'missing' | 'invalid'>, lastReplyStatus: string },
 *   requestRecompute?: () => void,
 *   onTrackersChanged?: () => void,
 * }} [options]
 */
export function createHudUI(root, options = {}) {
    const byId = (id) => root.querySelector(`#${id}`);
    const make = (tag, className, text) => {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (text !== undefined && text !== null) element.textContent = text;
        return element;
    };
    const makeIcon = (className) => {
        const element = document.createElement('i');
        element.className = className;
        element.setAttribute('aria-hidden', 'true');
        return element;
    };
    const setHidden = (element, hidden) => {
        if (element) element.classList.toggle('hud-menu-hidden', Boolean(hidden));
    };

    let snapshot = EMPTY_SNAPSHOT;
    let snapshotJson = '';
    let view = 'main';
    let activeTabId = null;
    let editingTabId = null;
    let sheet = null;
    let confirmResolve = null;
    let suppressClick = false;
    let drag = null;
    let layoutEditing = false;
    let layoutDrag = null;
    let initialized = false;
    const cleanupFns = [];

    function notify(type, message) {
        const toastr = globalThis.toastr;
        if (toastr && typeof toastr[type] === 'function') {
            try {
                toastr[type](message);
            } catch {
                // Notifications are optional.
            }
        }
    }

    function showError(element, message) {
        if (!element) return;
        element.textContent = message;
        setHidden(element, !message);
    }

    function commitTrackerChange() {
        saveSettings();
        options.onTrackersChanged?.();
        options.requestRecompute?.();
    }

    function isOpen() {
        const overlay = byId('hud_menu_overlay');
        return Boolean(overlay) && !overlay.classList.contains('hud-menu-hidden');
    }

    /* ---------- Icons and cards ---------- */

    function appendIcon(container, tracker, defaultIconClass) {
        container.replaceChildren();
        if (tracker.iconPath) {
            const img = document.createElement('img');
            img.src = tracker.iconPath;
            img.alt = '';
            img.loading = 'lazy';
            img.className = 'hud-menu-icon-img';
            container.append(img);
            return;
        }
        if (tracker.emoji) {
            container.append(document.createTextNode(tracker.emoji));
            return;
        }
        container.append(makeIcon(defaultIconClass));
    }

    function buildCard(tracker) {
        const card = make('article', 'hud-menu-card');
        card.dataset.trackerId = tracker.id;

        const head = make('div', 'hud-menu-card-head');
        const icon = make('div', 'hud-menu-card-icon');
        appendIcon(icon, tracker, 'fa-solid fa-chart-simple');
        head.append(icon, make('div', 'hud-menu-card-label', tracker.label));
        card.append(head);

        const valueEl = make('div', 'hud-menu-card-value');
        const rawValue = Object.hasOwn(snapshot.values ?? {}, tracker.key) ? snapshot.values[tracker.key] : null;
        const warning = snapshot.warnings?.[tracker.key];
        let hasValue = false;

        if (tracker.type === 'number') {
            hasValue = typeof rawValue === 'number' && Number.isFinite(rawValue);
            if (tracker.display === 'bar') {
                const span = tracker.max - tracker.min;
                const percent = hasValue && span > 0 ? clamp(((rawValue - tracker.min) / span) * 100, 0, 100) : 0;

                const row = make('div', 'hud-menu-bar-row');
                row.append(make(
                    'div',
                    `hud-menu-number${hasValue ? '' : ' hud-menu-placeholder'}`,
                    hasValue ? formatValueWithUnit(rawValue, tracker.unit) : '—',
                ));
                if (hasValue) {
                    row.append(make('div', 'hud-menu-range', `/ ${formatValueWithUnit(tracker.max, tracker.unit)}`));
                }

                const bar = make('div', 'hud-menu-bar');
                const fill = make('div', 'hud-menu-bar-fill');
                fill.style.width = `${percent}%`;
                fill.style.background = tracker.color;
                bar.append(fill);

                valueEl.append(row, bar);
            } else {
                valueEl.append(make(
                    'div',
                    `hud-menu-number${hasValue ? '' : ' hud-menu-placeholder'}`,
                    hasValue ? formatValueWithUnit(rawValue, tracker.unit) : '—',
                ));
            }
        } else {
            hasValue = typeof rawValue === 'string' && rawValue.length > 0;
            const className = tracker.type === 'prose' ? 'hud-menu-prose' : 'hud-menu-text';
            valueEl.append(make(
                'div',
                `${className}${hasValue ? '' : ' hud-menu-placeholder'}`,
                hasValue ? rawValue : '—',
            ));
        }

        card.append(valueEl);

        if (warning && snapshot.lastReplyStatus !== 'no_reply') {
            card.append(buildWarningElement(warning, hasValue));
        }

        appendResizeGrip(card);

        return card;
    }

    function buildWarningElement(warning, hasValue) {
        const warnEl = make('div', 'hud-menu-card-warn');
        warnEl.append(makeIcon('fa-solid fa-triangle-exclamation'));
        let text;
        if (warning === 'invalid') {
            text = hasValue ? 'Invalid value in last reply — showing previous value' : 'Invalid value in last reply';
        } else {
            text = hasValue ? 'Not updated in last reply — showing previous value' : 'Not updated in last reply';
        }
        warnEl.append(document.createTextNode(text));
        return warnEl;
    }

    function appendResizeGrip(card) {
        const resizeGrip = make('div', 'hud-menu-resize');
        resizeGrip.dataset.resize = '1';
        resizeGrip.setAttribute('aria-hidden', 'true');
        card.append(resizeGrip);
    }

    function buildMeterRow(meter, value, isMain) {
        const block = make('div', `hud-menu-meter${isMain ? ' is-main' : ''}`);
        const head = make('div', 'hud-menu-meter-head');
        const hasValue = typeof value === 'number' && Number.isFinite(value);
        head.append(
            make('span', 'hud-menu-meter-label', meter.label),
            make(
                'span',
                `hud-menu-meter-value${hasValue ? '' : ' hud-menu-placeholder'}`,
                hasValue ? `${formatNumber(value)} / ${formatNumber(meter.max)}` : `— / ${formatNumber(meter.max)}`,
            ),
        );

        const span = meter.max - meter.min;
        const percent = hasValue && span > 0 ? clamp(((value - meter.min) / span) * 100, 0, 100) : 0;
        const bar = make('div', `hud-menu-bar${isMain ? '' : ' hud-menu-bar-thin'}`);
        const fill = make('div', 'hud-menu-bar-fill');
        fill.style.width = `${percent}%`;
        fill.style.background = meter.color;
        bar.append(fill);

        block.append(head, bar);
        return block;
    }

    function buildSubjectCard(item) {
        const { tracker, subject } = item;
        const card = make('article', 'hud-menu-card hud-menu-subject-card');
        card.dataset.trackerId = item.id;
        card.dataset.subjectKey = subject.key;

        const head = make('div', 'hud-menu-card-head');
        const icon = make('div', 'hud-menu-card-icon');
        appendIcon(icon, tracker, 'fa-solid fa-user');
        head.append(icon, make('div', 'hud-menu-card-label', subject.name));
        card.append(head);

        const cfg = tracker.subject ?? {};
        const main = cfg.main ?? { key: 'value', label: 'Value', min: 0, max: 100, color: METER_COLORS[0] };
        const values = subject.values ?? {};

        const bars = make('div', 'hud-menu-card-value hud-menu-subject-bars');
        bars.append(buildMeterRow(main, values[main.key], true));
        for (const meter of cfg.meters ?? []) {
            bars.append(buildMeterRow(meter, values[meter.key], false));
        }
        card.append(bars);

        const warning = snapshot.warnings?.[tracker.key];
        if (item.showWarning && warning && snapshot.lastReplyStatus !== 'no_reply') {
            card.append(buildWarningElement(warning, Boolean(item.hasValue)));
        }
        appendResizeGrip(card);
        return card;
    }

    function buildSubjectEmptyCard(tracker) {
        const card = make('article', 'hud-menu-card hud-menu-subject-empty-card');
        card.dataset.trackerId = `${tracker.id}::__empty`;

        const head = make('div', 'hud-menu-card-head');
        const icon = make('div', 'hud-menu-card-icon');
        appendIcon(icon, tracker, 'fa-solid fa-users');
        head.append(icon, make('div', 'hud-menu-card-label', tracker.label));
        card.append(head);

        card.append(make('div', 'hud-menu-subject-empty-text', 'No subjects yet. They appear here as soon as the AI reports them.'));

        const warning = snapshot.warnings?.[tracker.key];
        if (warning && snapshot.lastReplyStatus !== 'no_reply') {
            card.append(buildWarningElement(warning, false));
        }
        appendResizeGrip(card);
        return card;
    }

    function renderEmpty(title, text, buttonLabel, onClick) {
        const wrap = make('div', 'hud-menu-empty');
        wrap.append(make('h3', 'hud-menu-empty-title', title), make('p', 'hud-menu-empty-text', text));
        if (buttonLabel && onClick) {
            const button = make('button', 'hud-menu-btn interactable', buttonLabel);
            button.type = 'button';
            button.addEventListener('click', onClick);
            wrap.append(button);
        }
        return wrap;
    }

    function getActiveTab() {
        const settings = getSettings();
        let tab = findTab(settings, activeTabId);
        if (!tab && settings.tabs.length > 0) {
            tab = settings.tabs[0];
            activeTabId = tab.id;
        }
        if (!tab) activeTabId = null;
        return tab;
    }

    function renderTabbar() {
        const settings = getSettings();
        const bar = byId('hud_menu_tabbar');
        bar.replaceChildren();
        if (settings.tabs.length === 0) {
            setHidden(bar, true);
            return;
        }
        setHidden(bar, false);
        const active = getActiveTab();

        for (const tab of settings.tabs) {
            const button = make('button', 'hud-menu-tab interactable');
            button.type = 'button';
            button.setAttribute('role', 'tab');
            const isActive = tab.id === active?.id;
            button.classList.toggle('is-active', isActive);
            button.setAttribute('aria-selected', isActive ? 'true' : 'false');
            if (tab.icon) button.append(make('span', 'hud-menu-tab-icon', tab.icon));
            button.append(document.createTextNode(tab.name));
            button.addEventListener('click', () => {
                if (activeTabId === tab.id) return;
                layoutEditing = false;
                cancelLayoutDrag();
                activeTabId = tab.id;
                renderMain();
            });
            bar.append(button);
        }
    }

    /* ---------- Grid layout ---------- */

    function applyCardRect(card, rect) {
        card.style.gridColumn = `${rect.x + 1} / span ${rect.w}`;
        card.style.gridRow = `${rect.y + 1} / span ${rect.h}`;
        card.dataset.x = String(rect.x);
        card.dataset.y = String(rect.y);
        card.dataset.w = String(rect.w);
        card.dataset.h = String(rect.h);
    }

    function readCardRect(card) {
        return sanitizeRect({
            x: card.dataset.x,
            y: card.dataset.y,
            w: card.dataset.w,
            h: card.dataset.h,
        });
    }

    function saveTabLayout(tab, placements) {
        const layout = {};
        const trackerIds = new Set(tab.items.map(item => item.id));
        for (const [cardId, rect] of Object.entries(placements)) {
            if (!trackerIds.has(cardBaseId(cardId))) continue;
            const clean = sanitizeRect(rect);
            if (clean) layout[cardId] = clean;
        }
        tab.layout = layout;
        saveSettings();
    }

    /**
     * Expands the enabled trackers of a tab into the cards that are actually rendered.
     * A subject tracker yields one card per subject (or one placeholder card when empty).
     */
    function buildRenderItems(tab) {
        const items = [];
        for (const tracker of tab.items) {
            if (!tracker.enabled) continue;
            if (tracker.type === 'subject') {
                const state = snapshot.values?.[tracker.key];
                const subjects = Array.isArray(state?.subjects) ? state.subjects : [];
                if (subjects.length === 0) {
                    items.push({ id: `${tracker.id}::__empty`, kind: 'subject-empty', type: 'subject-empty', tracker });
                    continue;
                }
                const hasValue = subjects.some(subject =>
                    Object.values(subject.values ?? {}).some(value => typeof value === 'number' && Number.isFinite(value)),
                );
                subjects.forEach((subject, index) => {
                    items.push({
                        id: subjectCardId(tracker.id, subject.key),
                        kind: 'subject',
                        type: 'subject',
                        tracker,
                        subject,
                        meterCount: tracker.subject?.meters?.length ?? 0,
                        showWarning: index === 0,
                        hasValue,
                    });
                });
            } else {
                items.push({ id: tracker.id, kind: 'tracker', type: tracker.type, display: tracker.display, tracker });
            }
        }
        return items;
    }

    function renderCards() {
        const settings = getSettings();
        const container = byId('hud_menu_cards');
        const scrollTop = container.scrollTop;
        container.replaceChildren();
        container.classList.toggle('is-editing', layoutEditing);

        if (settings.tabs.length === 0) {
            container.append(renderEmpty(
                'No tabs yet',
                'Open Settings to create your first tab, then add trackers to it.',
                'Open Settings',
                () => setView('settings'),
            ));
            return;
        }

        const tab = getActiveTab();
        if (!tab) return;
        const renderItems = buildRenderItems(tab);
        if (renderItems.length === 0) {
            container.append(renderEmpty(
                'No trackers in this tab',
                'Open Settings to add a tracker to this tab.',
                'Open Settings',
                () => {
                    editingTabId = tab.id;
                    setView('tabEditor');
                },
            ));
            return;
        }

        const placements = resolveLayout(renderItems, tab.layout);
        for (const item of renderItems) {
            let card;
            if (item.kind === 'subject') card = buildSubjectCard(item);
            else if (item.kind === 'subject-empty') card = buildSubjectEmptyCard(item.tracker);
            else card = buildCard(item.tracker);

            const rect = placements[item.id];
            if (rect) applyCardRect(card, rect);
            container.append(card);
        }
        container.scrollTop = scrollTop;
    }

    function renderLayoutBar() {
        const tab = getActiveTab();
        const hasItems = Boolean(tab && tab.items.some(item => item.enabled));
        setHidden(byId('hud_menu_layout_bar'), !hasItems);
        setHidden(byId('hud_menu_customize'), layoutEditing);
        setHidden(byId('hud_menu_edit_actions'), !layoutEditing);
        setHidden(byId('hud_menu_edit_hint'), !layoutEditing);
    }

    function renderMain() {
        renderTabbar();
        renderLayoutBar();
        renderCards();
    }

    /* ---------- Layout editing ---------- */

    function getGridMetrics(container) {
        const style = getComputedStyle(container);
        const rect = container.getBoundingClientRect();
        const padLeft = parseFloat(style.paddingLeft) || 0;
        const padRight = parseFloat(style.paddingRight) || 0;
        const padTop = parseFloat(style.paddingTop) || 0;
        const gap = parseFloat(style.columnGap) || 0;
        const rowGap = parseFloat(style.rowGap) || gap;
        const innerWidth = container.clientWidth - padLeft - padRight;
        const colWidth = Math.max(1, (innerWidth - gap * (GRID_COLUMNS - 1)) / GRID_COLUMNS);
        const rowHeight = parseFloat(style.gridAutoRows) || GRID_ROW_HEIGHT;
        return { rect, padLeft, padTop, gap, rowGap, colWidth, rowHeight };
    }

    function cancelLayoutDrag() {
        if (!layoutDrag) return;
        const { card, startRect } = layoutDrag;
        layoutDrag = null;
        card.classList.remove('is-dragging', 'is-resizing', 'is-invalid');
        if (startRect) applyCardRect(card, startRect);
    }

    function enterLayoutEdit() {
        const tab = getActiveTab();
        if (!tab || !tab.items.some(item => item.enabled)) return;
        layoutEditing = true;
        renderMain();
    }

    function exitLayoutEdit() {
        cancelLayoutDrag();
        if (!layoutEditing) return;
        layoutEditing = false;
        renderMain();
    }

    function resetLayout() {
        const tab = getActiveTab();
        if (!tab) return;
        cancelLayoutDrag();
        tab.layout = {};
        saveSettings();
        renderCards();
        notify('success', 'Layout reset');
    }

    function onCardsPointerDown(event) {
        if (!layoutEditing || layoutDrag) return;
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        const container = byId('hud_menu_cards');
        const card = event.target.closest?.('.hud-menu-card');
        if (!card || !container.contains(card)) return;
        const tab = getActiveTab();
        const trackerId = card.dataset.trackerId;
        const startRect = readCardRect(card);
        if (!tab || !trackerId || !startRect) return;

        const placements = resolveLayout(buildRenderItems(tab), tab.layout);
        const others = Object.entries(placements)
            .filter(([id]) => id !== trackerId)
            .map(([, rect]) => rect);
        const maxY = Math.max(
            startRect.y + startRect.h,
            ...others.map(rect => rect.y + rect.h),
        );

        layoutDrag = {
            pointerId: event.pointerId,
            card,
            trackerId,
            tab,
            others,
            startRect,
            rect: startRect,
            valid: true,
            moved: false,
            resizing: Boolean(event.target.closest?.('.hud-menu-resize')),
            startX: event.clientX,
            startY: event.clientY,
            maxY,
        };
        card.classList.add('is-dragging');
        if (layoutDrag.resizing) card.classList.add('is-resizing');
        event.preventDefault();
    }

    function onLayoutPointerMove(event) {
        if (!layoutDrag || event.pointerId !== layoutDrag.pointerId) return;
        const drag = layoutDrag;
        const container = byId('hud_menu_cards');
        if (!container) {
            cancelLayoutDrag();
            return;
        }
        const m = getGridMetrics(container);
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) drag.moved = true;

        const start = drag.startRect;
        const cols = Math.round(dx / (m.colWidth + m.gap));
        const rows = Math.round(dy / (m.rowHeight + m.rowGap));
        let next;
        if (drag.resizing) {
            next = {
                x: start.x,
                y: start.y,
                w: clamp(start.w + cols, 1, GRID_COLUMNS - start.x),
                h: clamp(start.h + rows, 1, MAX_CARD_ROWS),
            };
        } else {
            next = {
                x: clamp(start.x + cols, 0, GRID_COLUMNS - start.w),
                y: clamp(start.y + rows, 0, drag.maxY),
                w: start.w,
                h: start.h,
            };
        }

        drag.rect = next;
        drag.valid = canPlace(drag.others, next, GRID_COLUMNS);
        applyCardRect(drag.card, next);
        drag.card.classList.toggle('is-invalid', !drag.valid);
        event.preventDefault();
    }

    function onLayoutPointerUp(event) {
        if (!layoutDrag || event.pointerId !== layoutDrag.pointerId) return;
        const drag = layoutDrag;
        layoutDrag = null;
        drag.card.classList.remove('is-dragging', 'is-resizing', 'is-invalid');

        const tab = getActiveTab();
        if (!drag.moved || !drag.valid || !tab || tab.id !== drag.tab.id) {
            applyCardRect(drag.card, drag.startRect);
            return;
        }

        const placements = { ...resolveLayout(buildRenderItems(tab), tab.layout) };
        placements[drag.trackerId] = drag.rect;
        saveTabLayout(tab, placements);
        renderCards();
    }

    /* ---------- Settings ---------- */

    function renderSettings() {
        const settings = getSettings();
        const list = byId('hud_menu_settings_tabs');
        list.replaceChildren();

        if (settings.tabs.length === 0) {
            list.append(make('div', 'hud-menu-hint', 'No tabs yet. Add a tab to organize your trackers.'));
        }

        for (const tab of settings.tabs) {
            const row = make('button', 'hud-menu-list-row interactable');
            row.type = 'button';

            const icon = make('span', 'hud-menu-row-icon');
            if (tab.icon) icon.textContent = tab.icon;
            else icon.append(makeIcon('fa-solid fa-folder'));

            const main = make('span', 'hud-menu-row-main');
            main.append(
                make('span', 'hud-menu-row-title', tab.name),
                make('span', 'hud-menu-row-sub', `${tab.items.length} tracker${tab.items.length === 1 ? '' : 's'}`),
            );

            const chevron = makeIcon('fa-solid fa-chevron-right hud-menu-row-chevron');
            row.append(icon, main, chevron);
            row.addEventListener('click', () => {
                editingTabId = tab.id;
                setView('tabEditor');
            });
            list.append(row);
        }

        byId('hud_menu_show_fab').checked = settings.ui.buttonVisible !== false;
    }

    /* ---------- Tab editor ---------- */

    function renderTabEditor() {
        const settings = getSettings();
        const tab = editingTabId ? findTab(settings, editingTabId) : null;
        const isNew = !tab;

        byId('hud_menu_tab_name').value = tab ? tab.name : '';
        byId('hud_menu_tab_icon').value = tab ? tab.icon : '';
        setHidden(byId('hud_menu_tab_delete'), isNew);
        setHidden(byId('hud_menu_tab_trackers_section'), isNew);
        setHidden(byId('hud_menu_tab_new_hint'), !isNew);
        showError(byId('hud_menu_tab_error'), '');

        if (!isNew) renderTabEditorTrackers();
    }

    function renderTabEditorTrackers() {
        const settings = getSettings();
        const tab = findTab(settings, editingTabId);
        const list = byId('hud_menu_tab_trackers');
        list.replaceChildren();
        if (!tab) return;

        if (tab.items.length === 0) {
            list.append(make('div', 'hud-menu-hint', 'No trackers yet. Add one below.'));
        }

        for (const tracker of tab.items) {
            const row = make('div', 'hud-menu-list-row is-static');
            row.classList.toggle('is-disabled', !tracker.enabled);

            const toggle = make('label', 'hud-menu-switch');
            toggle.title = tracker.enabled ? 'Enabled' : 'Disabled';
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.checked = tracker.enabled !== false;
            checkbox.setAttribute('aria-label', `Enable ${tracker.label}`);
            const slider = make('span', 'hud-menu-switch-slider');
            toggle.append(checkbox, slider);
            checkbox.addEventListener('change', () => {
                tracker.enabled = checkbox.checked;
                row.classList.toggle('is-disabled', !checkbox.checked);
                toggle.title = checkbox.checked ? 'Enabled' : 'Disabled';
                commitTrackerChange();
            });

            const icon = make('span', 'hud-menu-row-icon');
            appendIcon(icon, tracker, 'fa-solid fa-chart-simple');

            const main = make('span', 'hud-menu-row-main');
            main.append(
                make('span', 'hud-menu-row-title', tracker.label),
                make('span', 'hud-menu-row-sub', trackerSummary(tracker)),
            );

            const actions = make('span', 'hud-menu-row-actions');

            const editButton = make('button', 'hud-menu-icon-btn interactable');
            editButton.type = 'button';
            editButton.title = 'Edit';
            editButton.setAttribute('aria-label', `Edit ${tracker.label}`);
            editButton.append(makeIcon('fa-solid fa-pen'));
            editButton.addEventListener('click', () => openTrackerSheet(tab.id, tracker.id));

            const deleteButton = make('button', 'hud-menu-icon-btn is-danger interactable');
            deleteButton.type = 'button';
            deleteButton.title = 'Delete';
            deleteButton.setAttribute('aria-label', `Delete ${tracker.label}`);
            deleteButton.append(makeIcon('fa-solid fa-trash'));
            deleteButton.addEventListener('click', () => deleteTracker(tab.id, tracker.id));

            actions.append(editButton, deleteButton);
            row.append(toggle, icon, main, actions);
            list.append(row);
        }
    }

    function saveTab() {
        const settings = getSettings();
        const errorEl = byId('hud_menu_tab_error');
        showError(errorEl, '');

        const name = byId('hud_menu_tab_name').value.trim();
        const icon = byId('hud_menu_tab_icon').value.trim();
        if (!name) {
            showError(errorEl, 'Tab name is required.');
            return;
        }

        const existing = editingTabId ? findTab(settings, editingTabId) : null;
        if (existing) {
            existing.name = name.slice(0, MAX_TAB_NAME_LENGTH);
            existing.icon = icon.slice(0, MAX_EMOJI_LENGTH);
            saveSettings();
            notify('success', 'Tab saved');
            setView('tabEditor');
            return;
        }

        const tab = createTab(name, icon);
        settings.tabs.push(tab);
        editingTabId = tab.id;
        activeTabId = tab.id;
        saveSettings();
        notify('success', 'Tab created');
        setView('tabEditor');
    }

    async function deleteTab() {
        const settings = getSettings();
        const tab = findTab(settings, editingTabId);
        if (!tab) return;

        const count = tab.items.length;
        const ok = await confirmDialog({
            title: 'Delete tab?',
            text: count > 0
                ? `Delete "${tab.name}" and its ${count} tracker${count === 1 ? '' : 's'}?`
                : `Delete "${tab.name}"?`,
            confirmLabel: 'Delete tab',
        });
        if (!ok) return;

        const iconPaths = tab.items.map(item => item.iconPath).filter(Boolean);
        const index = settings.tabs.findIndex(item => item.id === tab.id);
        if (index !== -1) settings.tabs.splice(index, 1);
        if (activeTabId === tab.id) activeTabId = settings.tabs[0]?.id ?? null;
        editingTabId = null;
        saveSettings();
        for (const path of iconPaths) deleteIconFile(path);
        commitTrackerChange();
        notify('success', 'Tab deleted');
        setView('settings');
    }

    async function deleteTracker(tabId, trackerId) {
        const settings = getSettings();
        const found = findTracker(settings, trackerId);
        if (!found) return;

        const ok = await confirmDialog({
            title: 'Delete tracker?',
            text: `Delete "${found.tracker.label}"? Its prompt will no longer be sent to the AI.`,
            confirmLabel: 'Delete',
        });
        if (!ok) return;

        const iconPath = found.tracker.iconPath;
        found.tab.items.splice(found.index, 1);
        saveSettings();
        if (iconPath) deleteIconFile(iconPath);
        commitTrackerChange();
        renderTabEditorTrackers();
        notify('success', 'Tracker deleted');
    }

    /* ---------- Views ---------- */

    function setView(next) {
        if (next !== 'main') {
            cancelLayoutDrag();
            layoutEditing = false;
        }
        view = next;
        const isMain = view === 'main';
        const isSettings = view === 'settings';
        const isEditor = view === 'tabEditor';

        setHidden(byId('hud_menu_main'), !isMain);
        setHidden(byId('hud_menu_settings'), !isSettings);
        setHidden(byId('hud_menu_tab_editor'), !isEditor);
        setHidden(byId('hud_menu_back'), isMain);
        setHidden(byId('hud_menu_settings_btn'), !isMain);

        const title = byId('hud_menu_title');
        if (isMain) {
            title.textContent = 'HUD Menu';
        } else if (isSettings) {
            title.textContent = 'Settings';
        } else {
            const settings = getSettings();
            const tab = editingTabId ? findTab(settings, editingTabId) : null;
            title.textContent = tab ? tab.name : 'New Tab';
        }

        if (isMain) renderMain();
        else if (isSettings) renderSettings();
        else renderTabEditor();
    }

    function openOverlay() {
        options.requestRecompute?.();
        setView('main');
        byId('hud_menu_overlay').classList.remove('hud-menu-hidden');
    }

    function closeOverlay() {
        if (sheet) closeTrackerSheet();
        cancelLayoutDrag();
        layoutEditing = false;
        byId('hud_menu_overlay').classList.add('hud-menu-hidden');
        view = 'main';
    }

    function toggleOverlay() {
        if (isOpen()) closeOverlay();
        else openOverlay();
    }

    /* ---------- Tracker sheet ---------- */

    function setSelectedSeg(containerId, value) {
        const container = byId(containerId);
        for (const button of container.querySelectorAll('.hud-menu-seg-btn')) {
            const isActive = button.dataset.value === value;
            button.classList.toggle('is-active', isActive);
            button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        }
    }

    function getSelectedSeg(containerId) {
        const active = byId(containerId).querySelector('.hud-menu-seg-btn.is-active');
        return active?.dataset.value ?? '';
    }

    function updateSheetVisibility() {
        const type = getSelectedSeg('hud_menu_tr_type');
        const display = getSelectedSeg('hud_menu_tr_display');
        const source = getSelectedSeg('hud_menu_tr_subject_source') || 'dynamic';
        const isSubject = type === 'subject';
        setHidden(byId('hud_menu_tr_number_opts'), type !== 'number');
        setHidden(byId('hud_menu_tr_bar_opts'), !(type === 'number' && display === 'bar'));
        setHidden(byId('hud_menu_tr_subject_opts'), !isSubject);
        setHidden(byId('hud_menu_tr_fixed_opts'), !isSubject || source !== 'fixed');
        setHidden(byId('hud_menu_tr_dynamic_opts'), !isSubject || source !== 'dynamic');

        const hints = {
            number: 'A single numeric value.',
            text: 'A short piece of text.',
            prose: 'A longer paragraph of text, e.g. inner thoughts.',
            subject: 'Progress bars for each subject, e.g. a character and their stats.',
        };
        byId('hud_menu_tr_type_hint').textContent = hints[type] ?? '';
    }

    function makeMeterNumberInput(className, value, label) {
        const input = document.createElement('input');
        input.type = 'number';
        input.step = 'any';
        input.inputMode = 'decimal';
        input.className = className;
        input.value = String(value);
        input.setAttribute('aria-label', label);
        return input;
    }

    function makeMeterField(labelText, input) {
        const label = document.createElement('label');
        label.append(make('span', '', labelText), input);
        return label;
    }

    function createMeterRow(meter = {}, colorIndex = 0) {
        const row = make('div', 'hud-menu-meter-edit');
        if (meter.key) row.dataset.key = meter.key;

        const head = make('div', 'hud-menu-meter-edit-head');
        const labelInput = document.createElement('input');
        labelInput.type = 'text';
        labelInput.maxLength = MAX_LABEL_LENGTH;
        labelInput.autocomplete = 'off';
        labelInput.placeholder = 'Bar name, e.g. Spark';
        labelInput.className = 'hud-menu-meter-label-input';
        labelInput.value = meter.label ?? '';
        labelInput.setAttribute('aria-label', 'Bar name');

        const removeBtn = make('button', 'hud-menu-meter-remove interactable');
        removeBtn.type = 'button';
        removeBtn.title = 'Remove bar';
        removeBtn.setAttribute('aria-label', 'Remove bar');
        removeBtn.append(makeIcon('fa-solid fa-trash'));
        head.append(labelInput, removeBtn);

        const grid = make('div', 'hud-menu-meter-edit-grid');
        const minInput = makeMeterNumberInput('hud-menu-meter-min', meter.min ?? 0, 'Min');
        const maxInput = makeMeterNumberInput('hud-menu-meter-max', meter.max ?? 10, 'Max');
        const colorInput = document.createElement('input');
        colorInput.type = 'color';
        colorInput.className = 'hud-menu-meter-color';
        colorInput.value = meter.color ?? METER_COLORS[colorIndex % METER_COLORS.length];
        colorInput.setAttribute('aria-label', 'Bar color');

        grid.append(
            makeMeterField('Min', minInput),
            makeMeterField('Max', maxInput),
            makeMeterField('Color', colorInput),
        );
        row.append(head, grid);
        return row;
    }

    function renderMeterRows(meters) {
        const list = byId('hud_menu_tr_meters');
        if (!list) return;
        list.replaceChildren();
        (Array.isArray(meters) ? meters : []).forEach((meter, index) => {
            list.append(createMeterRow(meter, index + 1));
        });
    }

    function readMeterRows() {
        const list = byId('hud_menu_tr_meters');
        const rows = [...(list?.querySelectorAll('.hud-menu-meter-edit') ?? [])];
        const meters = [];
        for (const [index, row] of rows.entries()) {
            const label = row.querySelector('.hud-menu-meter-label-input')?.value.trim() ?? '';
            if (!label) return { error: `Bar ${index + 1}: name is required.` };

            const minRaw = row.querySelector('.hud-menu-meter-min')?.value.trim() ?? '';
            const maxRaw = row.querySelector('.hud-menu-meter-max')?.value.trim() ?? '';
            const min = minRaw === '' ? NaN : Number(minRaw);
            const max = maxRaw === '' ? NaN : Number(maxRaw);
            if (!Number.isFinite(min) || !Number.isFinite(max)) {
                return { error: `"${label}": Min and Max must be numbers.` };
            }
            if (max <= min) return { error: `"${label}": Max must be greater than Min.` };

            const color = row.querySelector('.hud-menu-meter-color')?.value ?? METER_COLORS[(index + 1) % METER_COLORS.length];
            const meter = { label: label.slice(0, MAX_LABEL_LENGTH), min, max, color };
            if (row.dataset.key) meter.key = row.dataset.key;
            meters.push(meter);
        }
        return { meters };
    }

    function updateIconPreview() {
        const preview = byId('hud_menu_tr_icon_preview');
        if (!preview) return;
        preview.replaceChildren();
        if (!sheet) return;

        if (sheet.icon.pendingDataUrl || sheet.icon.iconPath) {
            const img = document.createElement('img');
            img.src = sheet.icon.pendingDataUrl || sheet.icon.iconPath;
            img.alt = '';
            img.className = 'hud-menu-icon-img';
            preview.append(img);
        } else if (sheet.icon.emoji) {
            preview.textContent = sheet.icon.emoji;
        } else {
            preview.append(makeIcon('fa-solid fa-image'));
        }
    }

    function updateColorSwatch() {
        const color = byId('hud_menu_tr_color').value.toLowerCase();
        for (const swatch of root.querySelectorAll('.hud-menu-swatch')) {
            swatch.classList.toggle('is-active', swatch.dataset.color.toLowerCase() === color);
        }
    }

    function setSheetError(message) {
        showError(byId('hud_menu_tr_error'), message);
        if (message) byId('hud_menu_tr_error').scrollIntoView({ block: 'nearest' });
    }

    function setSheetBusy(busy) {
        const saveButton = byId('hud_menu_tr_save');
        saveButton.disabled = busy;
        saveButton.textContent = busy ? 'Saving…' : 'Save';
    }

    function openTrackerSheet(tabId, trackerId = null) {
        const settings = getSettings();
        const tab = findTab(settings, tabId);
        if (!tab) return;

        let tracker = null;
        if (trackerId) {
            const found = findTracker(settings, trackerId);
            if (!found) return;
            tracker = found.tracker;
        }

        sheet = {
            mode: tracker ? 'edit' : 'new',
            tabId,
            trackerId: tracker?.id ?? null,
            draftId: tracker?.id ?? uid('tr'),
            keyDirty: Boolean(tracker),
            originalIconPath: tracker?.iconPath ?? '',
            subjectMainKey: tracker?.subject?.main?.key ?? '',
            icon: {
                emoji: tracker?.emoji ?? '',
                iconPath: tracker?.iconPath ?? '',
                pendingBase64: '',
                pendingDataUrl: '',
            },
        };

        byId('hud_menu_tracker_sheet_title').textContent = tracker ? 'Edit Tracker' : 'New Tracker';
        byId('hud_menu_tr_name').value = tracker?.label ?? '';
        byId('hud_menu_tr_prompt').value = tracker?.prompt ?? '';
        byId('hud_menu_tr_min').value = String(tracker?.min ?? 0);
        byId('hud_menu_tr_max').value = String(tracker?.max ?? 100);
        byId('hud_menu_tr_color').value = tracker?.color ?? '#e05252';
        byId('hud_menu_tr_unit').value = tracker?.unit ?? '';
        byId('hud_menu_tr_emoji').value = sheet.icon.emoji;
        byId('hud_menu_tr_key').value = tracker?.key ?? '';
        byId('hud_menu_tr_key').placeholder = 'auto';
        byId('hud_menu_tr_file').value = '';

        const subjectCfg = tracker?.subject ?? {};
        const main = subjectCfg.main ?? {};
        byId('hud_menu_tr_main_label').value = main.label ?? 'Value';
        byId('hud_menu_tr_main_min').value = String(main.min ?? 0);
        byId('hud_menu_tr_main_max').value = String(main.max ?? 100);
        byId('hud_menu_tr_main_color').value = main.color ?? METER_COLORS[0];
        renderMeterRows(subjectCfg.meters ?? []);
        setSelectedSeg('hud_menu_tr_subject_source', subjectCfg.source === 'fixed' ? 'fixed' : 'dynamic');
        byId('hud_menu_tr_subject_names').value = Array.isArray(subjectCfg.names) ? subjectCfg.names.join(', ') : '';
        byId('hud_menu_tr_keep_replies').value = String(subjectCfg.keepReplies ?? DEFAULT_KEEP_REPLIES);

        setSelectedSeg('hud_menu_tr_type', tracker?.type ?? 'number');
        setSelectedSeg('hud_menu_tr_display', tracker?.display === 'bar' ? 'bar' : 'value');
        updateSheetVisibility();
        updateIconPreview();
        updateColorSwatch();
        showError(byId('hud_menu_tr_error'), '');
        setSheetBusy(false);

        const scroll = root.querySelector('.hud-menu-sheet-scroll');
        if (scroll) scroll.scrollTop = 0;

        setHidden(byId('hud_menu_sheet_backdrop'), false);
        setHidden(byId('hud_menu_tracker_sheet'), false);
    }

    function closeTrackerSheet() {
        sheet = null;
        setHidden(byId('hud_menu_sheet_backdrop'), true);
        setHidden(byId('hud_menu_tracker_sheet'), true);
        byId('hud_menu_tr_file').value = '';
        setSheetBusy(false);
    }

    async function saveTracker() {
        if (!sheet) return;
        const currentSheet = sheet;
        const settings = getSettings();
        const tab = findTab(settings, currentSheet.tabId);
        if (!tab) {
            closeTrackerSheet();
            return;
        }

        setSheetError('');

        const name = byId('hud_menu_tr_name').value.trim();
        const prompt = byId('hud_menu_tr_prompt').value.trim();
        const type = getSelectedSeg('hud_menu_tr_type');
        const display = type === 'number' ? getSelectedSeg('hud_menu_tr_display') : 'value';
        const minRaw = byId('hud_menu_tr_min').value.trim();
        const maxRaw = byId('hud_menu_tr_max').value.trim();
        const unit = byId('hud_menu_tr_unit').value.trim();
        const color = byId('hud_menu_tr_color').value;
        const emoji = byId('hud_menu_tr_emoji').value.trim();
        const key = byId('hud_menu_tr_key').value.trim() || slugify(name);

        if (!name) {
            setSheetError('Name is required.');
            return;
        }
        if (!prompt) {
            setSheetError('Prompt is required.');
            return;
        }
        if (!isValidKey(key)) {
            setSheetError('JSON key must start with a letter or underscore and contain only letters, digits and underscores.');
            return;
        }
        if (isKeyTaken(settings, key, currentSheet.trackerId)) {
            setSheetError(`Another tracker already uses the key "${key}". Choose a different key.`);
            return;
        }

        let min = 0;
        let max = 100;
        if (type === 'number') {
            min = minRaw === '' ? NaN : Number(minRaw);
            max = maxRaw === '' ? NaN : Number(maxRaw);
            if (display === 'bar') {
                if (!Number.isFinite(min) || !Number.isFinite(max)) {
                    setSheetError('Min and Max must be numbers.');
                    return;
                }
                if (max <= min) {
                    setSheetError('Max must be greater than Min.');
                    return;
                }
            } else if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
                min = 0;
                max = 100;
            }
        }

        let subjectData;
        if (type === 'subject') {
            const mainLabel = byId('hud_menu_tr_main_label').value.trim();
            const mainMinRaw = byId('hud_menu_tr_main_min').value.trim();
            const mainMaxRaw = byId('hud_menu_tr_main_max').value.trim();
            if (!mainLabel) {
                setSheetError('Main bar label is required.');
                return;
            }
            const mainMin = mainMinRaw === '' ? NaN : Number(mainMinRaw);
            const mainMax = mainMaxRaw === '' ? NaN : Number(mainMaxRaw);
            if (!Number.isFinite(mainMin) || !Number.isFinite(mainMax)) {
                setSheetError('Main bar Min and Max must be numbers.');
                return;
            }
            if (mainMax <= mainMin) {
                setSheetError('Main bar Max must be greater than Min.');
                return;
            }

            const metersResult = readMeterRows();
            if (metersResult.error) {
                setSheetError(metersResult.error);
                return;
            }

            const source = getSelectedSeg('hud_menu_tr_subject_source') === 'fixed' ? 'fixed' : 'dynamic';
            const names = [];
            if (source === 'fixed') {
                const seen = new Set();
                for (const part of byId('hud_menu_tr_subject_names').value.split(/[,\n]/)) {
                    const cleaned = cleanSubjectName(part);
                    const nameKey = subjectNameKey(cleaned);
                    if (!cleaned || !nameKey || seen.has(nameKey)) continue;
                    seen.add(nameKey);
                    names.push(cleaned);
                    if (names.length >= MAX_SUBJECTS) break;
                }
                if (names.length === 0) {
                    setSheetError('Add at least one subject name, or switch to "From story".');
                    return;
                }
            }

            let keepReplies = DEFAULT_KEEP_REPLIES;
            if (source === 'dynamic') {
                const keepRaw = byId('hud_menu_tr_keep_replies').value.trim();
                const keep = keepRaw === '' ? NaN : Number(keepRaw);
                if (!Number.isFinite(keep) || keep < 1) {
                    setSheetError('Keep for must be a whole number of 1 or more.');
                    return;
                }
                keepReplies = Math.min(MAX_KEEP_REPLIES, Math.max(1, Math.round(keep)));
            }

            subjectData = {
                source,
                names,
                keepReplies,
                main: {
                    key: currentSheet.subjectMainKey || undefined,
                    label: mainLabel.slice(0, MAX_LABEL_LENGTH),
                    min: mainMin,
                    max: mainMax,
                    color: byId('hud_menu_tr_main_color').value,
                },
                meters: metersResult.meters,
            };
        }

        let iconPath = currentSheet.icon.iconPath;
        if (currentSheet.icon.pendingBase64) {
            setSheetBusy(true);
            try {
                iconPath = await uploadIconFile(currentSheet.icon.pendingBase64, currentSheet.draftId);
            } catch (error) {
                if (sheet === currentSheet) {
                    setSheetBusy(false);
                    console.error(`[${MODULE_NAME}] Icon upload failed`, error);
                    setSheetError('Could not upload the icon. Please try again.');
                }
                return;
            }
            if (sheet !== currentSheet) return;
            setSheetBusy(false);
        }

        const data = {
            key,
            label: name.slice(0, MAX_LABEL_LENGTH),
            prompt,
            type,
            display,
            min: type === 'number' ? min : 0,
            max: type === 'number' ? max : 100,
            unit: type === 'number' ? unit : '',
            color,
            emoji,
            iconPath,
            subject: subjectData,
        };

        const existing = currentSheet.trackerId ? findTracker(settings, currentSheet.trackerId) : null;
        if (existing) {
            Object.assign(existing.tracker, data);
        } else {
            tab.items.push(createTracker({ ...data, id: currentSheet.draftId, enabled: true }));
        }

        const oldIconPath = currentSheet.originalIconPath;
        saveSettings();
        if (oldIconPath && oldIconPath !== iconPath) deleteIconFile(oldIconPath);
        closeTrackerSheet();
        commitTrackerChange();
        renderTabEditorTrackers();
        notify('success', 'Tracker saved');
    }

    /* ---------- Confirm dialog ---------- */

    function confirmDialog({ title, text, confirmLabel = 'Delete' }) {
        return new Promise(resolve => {
            if (confirmResolve) {
                const previous = confirmResolve;
                confirmResolve = null;
                previous(false);
            }
            confirmResolve = resolve;
            byId('hud_menu_confirm_title').textContent = title;
            byId('hud_menu_confirm_text').textContent = text;
            byId('hud_menu_confirm_ok').textContent = confirmLabel;
            setHidden(byId('hud_menu_confirm'), false);
        });
    }

    function settleConfirm(result) {
        setHidden(byId('hud_menu_confirm'), true);
        const resolve = confirmResolve;
        confirmResolve = null;
        if (resolve) resolve(result);
    }

    /* ---------- Floating button ---------- */

    function clampFabPosition(left, top) {
        const fab = byId('hud_menu_fab');
        const width = fab.offsetWidth || 54;
        const height = fab.offsetHeight || 54;
        const margin = 8;
        const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 360;
        const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 640;
        return {
            left: clamp(left, margin, Math.max(margin, viewportWidth - width - margin)),
            top: clamp(top, margin, Math.max(margin, viewportHeight - height - margin)),
        };
    }

    function applyFabPosition() {
        const settings = getSettings();
        const fab = byId('hud_menu_fab');
        fab.classList.toggle('hud-menu-hidden', settings.ui.buttonVisible === false);

        const { x, y } = settings.ui.button;
        if (Number.isFinite(x) && Number.isFinite(y)) {
            const position = clampFabPosition(x, y);
            fab.style.left = `${Math.round(position.left)}px`;
            fab.style.top = `${Math.round(position.top)}px`;
            fab.classList.add('has-position');
        } else {
            fab.style.left = '';
            fab.style.top = '';
            fab.classList.remove('has-position');
        }
    }

    function bindFab() {
        const fab = byId('hud_menu_fab');

        fab.addEventListener('pointerdown', (event) => {
            if (event.button !== undefined && event.button !== 0) return;
            const rect = fab.getBoundingClientRect();
            drag = {
                pointerId: event.pointerId,
                startX: event.clientX,
                startY: event.clientY,
                left: rect.left,
                top: rect.top,
                moved: false,
            };
            try {
                fab.setPointerCapture(event.pointerId);
            } catch {
                // Pointer capture is optional.
            }
        });

        fab.addEventListener('pointermove', (event) => {
            if (!drag || event.pointerId !== drag.pointerId) return;
            const dx = event.clientX - drag.startX;
            const dy = event.clientY - drag.startY;
            if (!drag.moved && Math.hypot(dx, dy) > 6) {
                drag.moved = true;
                fab.classList.add('is-dragging');
            }
            if (!drag.moved) return;
            event.preventDefault();
            const position = clampFabPosition(drag.left + dx, drag.top + dy);
            fab.style.left = `${Math.round(position.left)}px`;
            fab.style.top = `${Math.round(position.top)}px`;
            fab.classList.add('has-position');
        }, { passive: false });

        const endDrag = (event) => {
            if (!drag) return;
            if (event && event.pointerId !== undefined && event.pointerId !== drag.pointerId) return;
            const moved = drag.moved;
            drag = null;
            fab.classList.remove('is-dragging');
            try {
                fab.releasePointerCapture(event.pointerId);
            } catch {
                // Pointer capture may already be released.
            }
            if (moved) {
                suppressClick = true;
                const rect = fab.getBoundingClientRect();
                const settings = getSettings();
                settings.ui.button = { x: Math.round(rect.left), y: Math.round(rect.top) };
                saveSettings();
                setTimeout(() => {
                    suppressClick = false;
                }, 120);
            }
        };

        fab.addEventListener('pointerup', endDrag);
        fab.addEventListener('pointercancel', endDrag);

        fab.addEventListener('click', () => {
            if (suppressClick) return;
            openOverlay();
        });
    }

    /* ---------- Event wiring ---------- */

    function bindEvents() {
        const on = (id, eventName, handler) => {
            const element = byId(id);
            if (element) element.addEventListener(eventName, handler);
        };

        on('hud_menu_close', 'click', closeOverlay);
        on('hud_menu_settings_btn', 'click', () => setView('settings'));
        on('hud_menu_back', 'click', () => {
            if (view === 'tabEditor') setView('settings');
            else setView('main');
        });

        // Layout editing
        on('hud_menu_customize', 'click', enterLayoutEdit);
        on('hud_menu_layout_done', 'click', exitLayoutEdit);
        on('hud_menu_layout_reset', 'click', resetLayout);

        const cardsEl = byId('hud_menu_cards');
        if (cardsEl) {
            const onDown = (event) => onCardsPointerDown(event);
            cardsEl.addEventListener('pointerdown', onDown);
            cleanupFns.push(() => cardsEl.removeEventListener('pointerdown', onDown));
        }
        document.addEventListener('pointermove', onLayoutPointerMove);
        document.addEventListener('pointerup', onLayoutPointerUp);
        document.addEventListener('pointercancel', onLayoutPointerUp);
        cleanupFns.push(() => {
            document.removeEventListener('pointermove', onLayoutPointerMove);
            document.removeEventListener('pointerup', onLayoutPointerUp);
            document.removeEventListener('pointercancel', onLayoutPointerUp);
        });

        on('hud_menu_add_tab', 'click', () => {
            editingTabId = null;
            setView('tabEditor');
        });
        on('hud_menu_tab_save', 'click', saveTab);
        on('hud_menu_tab_delete', 'click', deleteTab);
        on('hud_menu_add_tracker', 'click', () => {
            if (editingTabId) openTrackerSheet(editingTabId, null);
        });

        on('hud_menu_show_fab', 'change', (event) => {
            const settings = getSettings();
            settings.ui.buttonVisible = Boolean(event.target.checked);
            saveSettings();
            applyFabPosition();
        });
        on('hud_menu_reset_fab', 'click', () => {
            const settings = getSettings();
            settings.ui.button = { x: null, y: null };
            saveSettings();
            applyFabPosition();
            notify('success', 'Button position reset');
        });

        // Tracker sheet
        on('hud_menu_tracker_close', 'click', closeTrackerSheet);
        on('hud_menu_tr_cancel', 'click', closeTrackerSheet);
        on('hud_menu_tr_save', 'click', saveTracker);
        on('hud_menu_sheet_backdrop', 'click', closeTrackerSheet);

        on('hud_menu_tr_type', 'click', (event) => {
            const button = event.target.closest('.hud-menu-seg-btn');
            if (!button || !sheet) return;
            setSelectedSeg('hud_menu_tr_type', button.dataset.value);
            updateSheetVisibility();
        });
        on('hud_menu_tr_display', 'click', (event) => {
            const button = event.target.closest('.hud-menu-seg-btn');
            if (!button || !sheet) return;
            setSelectedSeg('hud_menu_tr_display', button.dataset.value);
            updateSheetVisibility();
        });
        on('hud_menu_tr_subject_source', 'click', (event) => {
            const button = event.target.closest('.hud-menu-seg-btn');
            if (!button || !sheet) return;
            setSelectedSeg('hud_menu_tr_subject_source', button.dataset.value);
            updateSheetVisibility();
        });
        on('hud_menu_tr_add_meter', 'click', () => {
            if (!sheet) return;
            const list = byId('hud_menu_tr_meters');
            if (!list) return;
            const count = list.querySelectorAll('.hud-menu-meter-edit').length;
            if (count >= MAX_BARS) {
                setSheetError(`A subject tracker can have at most ${MAX_BARS} extra bars.`);
                return;
            }
            setSheetError('');
            list.append(createMeterRow({}, count + 1));
            const labels = list.querySelectorAll('.hud-menu-meter-label-input');
            labels[labels.length - 1]?.focus();
        });
        on('hud_menu_tr_meters', 'click', (event) => {
            const button = event.target.closest('.hud-menu-meter-remove');
            if (!button) return;
            const row = button.closest('.hud-menu-meter-edit');
            if (row) row.remove();
        });

        on('hud_menu_tr_name', 'input', (event) => {
            if (!sheet || sheet.keyDirty) return;
            const value = event.target.value.trim();
            byId('hud_menu_tr_key').value = value ? slugify(value) : '';
        });
        on('hud_menu_tr_key', 'input', () => {
            if (sheet) sheet.keyDirty = true;
        });

        on('hud_menu_tr_emoji', 'input', (event) => {
            if (!sheet) return;
            const value = event.target.value.trim();
            sheet.icon.emoji = value;
            if (value) {
                sheet.icon.iconPath = '';
                sheet.icon.pendingBase64 = '';
                sheet.icon.pendingDataUrl = '';
            }
            updateIconPreview();
        });

        on('hud_menu_tr_upload_btn', 'click', () => byId('hud_menu_tr_file').click());
        on('hud_menu_tr_remove_icon', 'click', () => {
            if (!sheet) return;
            sheet.icon.emoji = '';
            sheet.icon.iconPath = '';
            sheet.icon.pendingBase64 = '';
            sheet.icon.pendingDataUrl = '';
            byId('hud_menu_tr_emoji').value = '';
            byId('hud_menu_tr_file').value = '';
            updateIconPreview();
        });

        on('hud_menu_tr_file', 'change', async (event) => {
            const file = event.target.files?.[0];
            if (!file || !sheet) return;
            try {
                const prepared = await prepareIconFile(file);
                if (!sheet) return;
                sheet.icon.pendingBase64 = prepared.base64;
                sheet.icon.pendingDataUrl = prepared.dataUrl;
                sheet.icon.iconPath = '';
                sheet.icon.emoji = '';
                byId('hud_menu_tr_emoji').value = '';
                setSheetError('');
                updateIconPreview();
            } catch (error) {
                setSheetError(error instanceof Error ? error.message : 'Could not read the image.');
            } finally {
                byId('hud_menu_tr_file').value = '';
            }
        });

        const swatchRow = root.querySelector('.hud-menu-swatches');
        if (swatchRow) {
            swatchRow.addEventListener('click', (event) => {
                const swatch = event.target.closest('.hud-menu-swatch');
                if (!swatch) return;
                byId('hud_menu_tr_color').value = swatch.dataset.color;
                updateColorSwatch();
            });
        }
        on('hud_menu_tr_color', 'input', updateColorSwatch);

        // Confirm dialog
        on('hud_menu_confirm_cancel', 'click', () => settleConfirm(false));
        on('hud_menu_confirm_ok', 'click', () => settleConfirm(true));

        // Floating button
        bindFab();

        const onKeyDown = (event) => {
            if (event.key !== 'Escape' || !isOpen()) return;
            if (!byId('hud_menu_confirm').classList.contains('hud-menu-hidden')) {
                settleConfirm(false);
                event.preventDefault();
                return;
            }
            if (sheet) {
                closeTrackerSheet();
                event.preventDefault();
                return;
            }
            if (view === 'tabEditor') {
                setView('settings');
                event.preventDefault();
                return;
            }
            if (view === 'settings') {
                setView('main');
                event.preventDefault();
                return;
            }
            if (layoutEditing) {
                exitLayoutEdit();
                event.preventDefault();
                return;
            }
            closeOverlay();
            event.preventDefault();
        };
        document.addEventListener('keydown', onKeyDown);
        cleanupFns.push(() => document.removeEventListener('keydown', onKeyDown));

        const onResize = () => applyFabPosition();
        window.addEventListener('resize', onResize);
        window.addEventListener('orientationchange', onResize);
        cleanupFns.push(() => {
            window.removeEventListener('resize', onResize);
            window.removeEventListener('orientationchange', onResize);
        });
    }

    function init() {
        if (initialized) return;
        initialized = true;
        snapshot = options.getSnapshot?.() ?? EMPTY_SNAPSHOT;
        snapshotJson = JSON.stringify(snapshot);

        const promptHint = byId('hud_menu_tr_prompt_hint');
        if (promptHint) promptHint.textContent = 'You can use {{char}} and {{user}} in the prompt.';

        bindEvents();
        applyFabPosition();
        renderMain();
    }

    function setSnapshot(next) {
        const normalized = next ?? EMPTY_SNAPSHOT;
        const json = JSON.stringify(normalized);
        if (json === snapshotJson) {
            snapshot = normalized;
            return;
        }
        snapshot = normalized;
        snapshotJson = json;
        if (isOpen() && view === 'main' && !layoutDrag) renderMain();
    }

    function destroy() {
        cancelLayoutDrag();
        layoutEditing = false;
        for (const cleanup of cleanupFns.splice(0)) {
            try {
                cleanup();
            } catch {
                // Ignore cleanup errors.
            }
        }
        settleConfirm(false);
        closeTrackerSheet();
    }

    return {
        init,
        setSnapshot,
        openOverlay,
        closeOverlay,
        toggleOverlay,
        isOpen,
        destroy,
    };
}
