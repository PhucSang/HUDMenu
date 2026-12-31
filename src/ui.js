import { MODULE_NAME } from './config.js';
import { clampPosition, isStoredPosition, EDGE_MARGIN } from './position.js';

const HIDDEN_CLASS = 'hud-menu-hidden';
const POSITIONED_CLASS = 'has-position';
const DRAGGING_CLASS = 'is-dragging';
const DRAG_THRESHOLD = 6;
const CLICK_AFTER_DRAG_MS = 350;
const OPEN_GUARD_MS = 350;
const FALLBACK_FAB_SIZE = 52;

/**
 * Builds the HUD UI controller: floating button drag/open, overlay open/close.
 * The DOM is a sanitized template rendered by SillyTavern, so it contains no
 * user, character or model text.
 * @param {HTMLElement} root Root element of the HUD
 * @param {{ getStoredPosition: () => { x: number | null, y: number | null }, onPositionChange: (position: { x: number, y: number }) => void }} options Callbacks
 * @returns {{ init: () => void, destroy: () => void, open: () => void, close: () => void }}
 */
export function createHudUI(root, { getStoredPosition, onPositionChange }) {
    const fab = root.querySelector('#hud_menu_fab');
    const overlay = root.querySelector('#hud_menu_overlay');
    const closeButton = root.querySelector('#hud_menu_close');

    if (!fab || !overlay || !closeButton) {
        throw new Error('The HUD Menu template is missing a required element.');
    }

    let isOpen = false;
    let drag = null;
    let lastPointerUpAt = 0;
    let openedAt = 0;
    let position = null;

    function getFabSize() {
        const rect = fab.getBoundingClientRect();
        return {
            width: rect.width || FALLBACK_FAB_SIZE,
            height: rect.height || FALLBACK_FAB_SIZE,
        };
    }

    function applyPosition(left, top) {
        const size = getFabSize();
        const clamped = clampPosition({
            left,
            top,
            width: size.width,
            height: size.height,
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            margin: EDGE_MARGIN,
        });

        fab.style.left = `${clamped.left}px`;
        fab.style.top = `${clamped.top}px`;
        fab.classList.add(POSITIONED_CLASS);
        position = { x: clamped.left, y: clamped.top };
    }

    function restorePosition() {
        const stored = getStoredPosition();
        if (!isStoredPosition(stored)) {
            position = null;
            return;
        }
        applyPosition(stored.x, stored.y);
    }

    function open() {
        if (isOpen) return;
        isOpen = true;
        openedAt = Date.now();
        overlay.classList.remove(HIDDEN_CLASS);
        overlay.setAttribute('aria-hidden', 'false');
        fab.setAttribute('aria-expanded', 'true');
        closeButton.focus({ preventScroll: true });
    }

    function close() {
        if (!isOpen) return;
        isOpen = false;
        overlay.classList.add(HIDDEN_CLASS);
        overlay.setAttribute('aria-hidden', 'true');
        fab.setAttribute('aria-expanded', 'false');
        fab.focus({ preventScroll: true });
    }

    function onFabClick(event) {
        // Keyboard activation (Enter/Space) fires a click without pointer events.
        if (event.detail === 0) {
            open();
            return;
        }
        // Pointer taps are handled on pointerup; a click right after it is the same gesture.
        if (Date.now() - lastPointerUpAt < CLICK_AFTER_DRAG_MS) return;
        open();
    }

    function onOverlayClick(event) {
        if (event.target !== overlay) return;
        // A click that ends a tap on the button can land on the overlay that just appeared.
        if (Date.now() - openedAt < OPEN_GUARD_MS) return;
        close();
    }

    function onKeyDown(event) {
        if (event.key === 'Escape' && isOpen) close();
    }

    function onPointerDown(event) {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        if (drag) return;

        const rect = fab.getBoundingClientRect();
        drag = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            originLeft: rect.left,
            originTop: rect.top,
            moved: false,
        };

        try {
            fab.setPointerCapture(event.pointerId);
        } catch (error) {
            console.debug(`[${MODULE_NAME}] Pointer capture is not available.`, error);
        }
    }

    function onPointerMove(event) {
        if (!drag || event.pointerId !== drag.pointerId) return;

        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;

        if (!drag.moved) {
            if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
            drag.moved = true;
            fab.classList.add(DRAGGING_CLASS);
        }

        event.preventDefault();
        applyPosition(drag.originLeft + dx, drag.originTop + dy);
    }

    function onPointerUp(event) {
        if (!drag || event.pointerId !== drag.pointerId) return;

        const moved = drag.moved;
        drag = null;
        lastPointerUpAt = Date.now();
        fab.classList.remove(DRAGGING_CLASS);

        if (fab.hasPointerCapture(event.pointerId)) {
            fab.releasePointerCapture(event.pointerId);
        }

        if (moved) {
            if (position) onPositionChange({ x: position.x, y: position.y });
        } else {
            open();
        }
    }

    function onPointerCancel(event) {
        if (!drag || event.pointerId !== drag.pointerId) return;

        drag = null;
        fab.classList.remove(DRAGGING_CLASS);
        if (fab.hasPointerCapture(event.pointerId)) {
            fab.releasePointerCapture(event.pointerId);
        }
    }

    function onResize() {
        if (position) applyPosition(position.x, position.y);
    }

    function init() {
        restorePosition();
        fab.addEventListener('click', onFabClick);
        fab.addEventListener('pointerdown', onPointerDown);
        fab.addEventListener('pointermove', onPointerMove);
        fab.addEventListener('pointerup', onPointerUp);
        fab.addEventListener('pointercancel', onPointerCancel);
        closeButton.addEventListener('click', close);
        overlay.addEventListener('click', onOverlayClick);
        document.addEventListener('keydown', onKeyDown);
        window.addEventListener('resize', onResize);
    }

    function destroy() {
        fab.removeEventListener('click', onFabClick);
        fab.removeEventListener('pointerdown', onPointerDown);
        fab.removeEventListener('pointermove', onPointerMove);
        fab.removeEventListener('pointerup', onPointerUp);
        fab.removeEventListener('pointercancel', onPointerCancel);
        closeButton.removeEventListener('click', close);
        overlay.removeEventListener('click', onOverlayClick);
        document.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('resize', onResize);
        drag = null;
    }

    return { init, destroy, open, close };
}
