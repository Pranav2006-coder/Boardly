/**
 * Pointer Events helpers for the whiteboard canvas.
 * Keeps coordinate math and single-pointer rules in one testable place.
 */

export const DEFAULT_PEN_PRESSURE = 0.5;

export function isPrimaryPointer(event, activePointerId = null) {
  if (!event || event.isPrimary === false) return false;
  if (activePointerId !== null && activePointerId !== undefined) {
    return event.pointerId === activePointerId;
  }
  return true;
}

/**
 * True for the main button of a mouse, touch contact or stylus contact.
 * Secondary mouse buttons and non-primary pointers must not draw.
 */
export function isPrimaryPointerButton(event) {
  if (!event) return false;
  if (event.pointerType === 'mouse') return event.button === 0;
  if (event.button === undefined || event.button === null) return true;
  return event.button === 0;
}

export function isMiddleButtonPointer(event) {
  return Boolean(event && event.pointerType === 'mouse' && event.button === 1);
}

/**
 * Convert client (screen) coordinates to canvas/world coordinates for the
 * current pan and zoom. Used by drawing, erasing, dragging and cursors.
 */
export function toCanvasPoint(event, rect, pan = { x: 0, y: 0 }, zoom = 1) {
  if (!event || !rect) return { x: NaN, y: NaN };
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const panX = Number.isFinite(pan?.x) ? pan.x : 0;
  const panY = Number.isFinite(pan?.y) ? pan.y : 0;
  const left = Number.isFinite(rect.left) ? rect.left : 0;
  const top = Number.isFinite(rect.top) ? rect.top : 0;
  const clientX = Number(event.clientX);
  const clientY = Number(event.clientY);
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) {
    return { x: NaN, y: NaN };
  }
  return {
    x: (clientX - left - panX) / safeZoom,
    y: (clientY - top - panY) / safeZoom,
  };
}

/**
 * Pen pressure is optional. Mouse and touch return null so they keep the
 * regular stroke width. Pen pressure is clamped to a usable range.
 */
export function getPointerPressure(event, fallbackPointerType = 'mouse') {
  const pointerType = event?.pointerType || fallbackPointerType;
  if (pointerType !== 'pen') return null;
  const raw = Number(event?.pressure);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_PEN_PRESSURE;
  return Math.max(0.1, Math.min(1, raw));
}

export function pressureWidth(baseWidth, pressure) {
  const base = Number.isFinite(Number(baseWidth)) ? Math.max(0.5, Number(baseWidth)) : 3;
  if (pressure === null || pressure === undefined || pressure === '') return base;
  if (!Number.isFinite(Number(pressure))) return base;
  const p = Math.max(0, Math.min(1, Number(pressure)));
  // 0.5 pressure keeps the chosen width; light strokes are thinner and firm strokes thicker.
  return Math.max(1, base * (0.4 + p * 1.2));
}
