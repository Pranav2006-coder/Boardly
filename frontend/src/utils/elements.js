/**
 * Shared helpers for canvas elements, used by the whiteboard editor and the
 * template gallery preview.
 */

export const TEMPLATE_CATEGORIES = [
  { id: 'all', label: 'All Templates', icon: 'apps' },
  { id: 'brainstorming', label: 'Brainstorming', icon: 'lightbulb' },
  { id: 'project-management', label: 'Project Management', icon: 'fact_check' },
  { id: 'agile-scrum', label: 'Agile & Scrum', icon: 'sync_alt' },
  { id: 'flowcharts', label: 'Flowcharts', icon: 'account_tree' },
  { id: 'mind-mapping', label: 'Mind Mapping', icon: 'hub' },
  { id: 'ux-ui', label: 'UX / UI Design', icon: 'palette' },
  { id: 'wireframing', label: 'Wireframing', icon: 'web_asset' },
  { id: 'business-strategy', label: 'Business Strategy', icon: 'business_center' },
  { id: 'education', label: 'Education', icon: 'school' },
  { id: 'team-collaboration', label: 'Team Collaboration', icon: 'groups' },
  { id: 'personal-planning', label: 'Personal Planning', icon: 'self_improvement' },
];

export const TEMPLATE_CATEGORY_OPTIONS = TEMPLATE_CATEGORIES.filter((c) => c.id !== 'all');

export const categoryLabel = (id) =>
  TEMPLATE_CATEGORIES.find((c) => c.id === id)?.label || 'Other';

/**
 * Convert a stored BoardElement document (MongoDB shape) into the editable
 * canvas element shape the editor renders. Full canvas elements pass through.
 */
export function normalizeElement(el) {
  if (!el || typeof el !== 'object') return el;

  const hasTopGeometry =
    el.x !== undefined ||
    el.y !== undefined ||
    el.points !== undefined ||
    el.radius !== undefined ||
    el.width !== undefined ||
    el.height !== undefined ||
    el.type === 'curve';

  // Already a full canvas element (memory mode or template payload).
  if (!el.elementId || el.id) {
    if (el.id && !hasTopGeometry && el.data && typeof el.data === 'object') {
      const inner = el.data;
      const innerGeometry =
        inner.x !== undefined ||
        inner.y !== undefined ||
        inner.points !== undefined ||
        inner.radius !== undefined ||
        inner.width !== undefined ||
        inner.height !== undefined;
      if (innerGeometry) {
        return { ...inner, id: el.id, type: el.type || inner.type };
      }
    }
    return el;
  }

  const d = el.data && typeof el.data === 'object' ? el.data : {};
  const type = el.type || d.type || 'rect';
  const id = el.elementId;
  const looksFull =
    d.type ||
    d.x !== undefined ||
    d.y !== undefined ||
    d.points ||
    d.path ||
    d.radius !== undefined ||
    d.width !== undefined ||
    d.height !== undefined;

  if (looksFull) {
    if (!d.type && (type === 'curve' || d.path)) {
      return { ...el, id, type, data: { ...d } };
    }
    return { ...d, id, type };
  }

  if (type === 'sticky') {
    return {
      id,
      type: 'sticky',
      x: 0,
      y: 0,
      color: d.color || '#FFF8F0',
      textColor: '#292323',
      data: {
        tag: d.tag || 'Sticky Note',
        text: d.text || '',
        author: d.author || '',
      },
    };
  }

  return { ...d, id, type };
}

export function normalizeBoardElements(elements) {
  if (!Array.isArray(elements)) return [];
  return elements.map(normalizeElement).filter(Boolean);
}

// ── Element identity and sync helpers ────────────────────────────────────────
export const MAX_DRAFT_POINTS = 4000;

export function makeElementId(prefix = 'el', now = Date.now(), random = Math.random) {
  const safePrefix = String(prefix || 'el').replace(/[^a-z0-9_-]/gi, '') || 'el';
  const rand = Math.floor(Math.abs(Number(random()) || 0) * 0x100000000)
    .toString(36)
    .padStart(6, '0')
    .slice(0, 8);
  return `${safePrefix}-${now}-${rand}`;
}

export function isValidSyncedElement(element) {
  if (!element || typeof element !== 'object') return false;
  const id = element.id ?? element.elementId;
  if (id === undefined || id === null || String(id).trim() === '') return false;
  if (typeof element.type !== 'string' || !element.type.trim()) return false;
  if (element.type === 'stroke') {
    if (!Array.isArray(element.points) || element.points.length < 2) return false;
    if (!element.points.every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))) {
      return false;
    }
  }
  return true;
}

export function upsertBoardElement(elements, element) {
  const list = Array.isArray(elements) ? elements : [];
  if (!element || element.id === undefined || element.id === null) return list;
  const index = list.findIndex((el) => el && String(el.id) === String(element.id));
  if (index >= 0) {
    const next = list.slice();
    next[index] = element;
    return next;
  }
  return [...list, element];
}

export function removeElementById(elements, id) {
  const list = Array.isArray(elements) ? elements : [];
  if (id === undefined || id === null) return list;
  const target = String(id);
  const next = list.filter((el) => !el || String(el.id) !== target);
  return next.length === list.length ? list : next;
}

export function normalizeDraftStroke(draft) {
  if (!draft || typeof draft !== 'object') return null;
  const id = typeof draft.id === 'string' ? draft.id.trim() : '';
  if (!id || id.length > 128) return null;
  if (draft.type && draft.type !== 'stroke') return null;
  if (!Array.isArray(draft.points) || draft.points.length === 0) return null;
  const points = [];
  for (const raw of draft.points) {
    if (!raw || !Number.isFinite(raw.x) || !Number.isFinite(raw.y)) continue;
    const point = { x: raw.x, y: raw.y };
    if (Number.isFinite(raw.pressure)) {
      point.pressure = Math.max(0, Math.min(1, raw.pressure));
    }
    points.push(point);
  }
  if (!points.length) return null;
  const trimmed = points.length > MAX_DRAFT_POINTS ? points.slice(-MAX_DRAFT_POINTS) : points;
  const rawWidth = Number(draft.width);
  return {
    id,
    type: 'stroke',
    color: typeof draft.color === 'string' && draft.color && draft.color.length <= 40 ? draft.color : '#7F1D3F',
    width: Number.isFinite(rawWidth) ? Math.max(0.5, Math.min(64, rawWidth)) : 3,
    dashed: Boolean(draft.dashed),
    points: trimmed,
  };
}

export function applyElementPatchPayload(elements, payload) {
  let next = Array.isArray(elements) ? elements.slice() : [];
  const deletedIds = Array.isArray(payload?.deletes)
    ? payload.deletes.map((id) => String(id))
    : [];
  if (deletedIds.length) {
    const deletedSet = new Set(deletedIds);
    next = next.filter((el) => !deletedSet.has(String(el.id)));
  }
  const rawUpserts = Array.isArray(payload?.upserts) ? payload.upserts : [];
  const upserts = normalizeBoardElements(rawUpserts).filter(isValidSyncedElement);
  if (upserts.length) {
    const byId = new Map(next.map((el) => [String(el.id), el]));
    upserts.forEach((el) => {
      if (el && el.id !== undefined) byId.set(String(el.id), el);
    });
    next = Array.from(byId.values());
  }
  return next;
}

// ── Preview geometry helpers ─────────────────────────────────────────────────

export function wrapText(text, maxChars) {
  const raw = String(text ?? '');
  const out = [];
  for (const paragraph of raw.split('\n')) {
    if (!paragraph.trim()) {
      out.push('');
      continue;
    }
    const words = paragraph.split(/\s+/);
    let line = '';
    for (const word of words) {
      if (!line) {
        line = word;
      } else if (`${line} ${word}`.length <= maxChars) {
        line = `${line} ${word}`;
      } else {
        out.push(line);
        line = word;
      }
    }
    if (line) out.push(line);
  }
  return out.length ? out : [''];
}

export const STICKY_WIDTH = 256;

export function stickyLines(el) {
  return wrapText(el?.data?.text || '', 30);
}

export function stickyHeight(el) {
  const lines = stickyLines(el).length;
  return Math.max(128, 86 + lines * 16);
}

export function parsePathNumbers(path) {
  const nums = String(path || '').match(/-?\d+(\.\d+)?/g) || [];
  const pairs = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    pairs.push([Number(nums[i]), Number(nums[i + 1])]);
  }
  return pairs;
}

export function pointsToPath(points = []) {
  return points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`)
    .join(' ');
}

export function getElementsBounds(elements = []) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const add = (x1, y1, x2, y2) => {
    minX = Math.min(minX, x1, x2);
    minY = Math.min(minY, y1, y2);
    maxX = Math.max(maxX, x1, x2);
    maxY = Math.max(maxY, y1, y2);
  };

  elements.forEach((el) => {
    if (!el || !el.type) return;
    switch (el.type) {
      case 'sticky': {
        const x = el.x || 0;
        const y = el.y || 0;
        add(x, y, x + STICKY_WIDTH, y + stickyHeight(el));
        break;
      }
      case 'rect': {
        const x = el.x || 0;
        const y = el.y || 0;
        add(x, y, x + (el.width || 120), y + (el.height || 80));
        break;
      }
      case 'circle': {
        const x = el.x || 0;
        const y = el.y || 0;
        const r = el.radius || 40;
        add(x - r, y - r, x + r, y + r);
        break;
      }
      case 'text': {
        const x = el.x || 0;
        const y = el.y || 0;
        const size = el.fontSize || 16;
        const lines = wrapText(el.text || '', 70);
        const width = Math.max(40, ...lines.map((l) => l.length)) * size * 0.56;
        add(x, y, x + width, y + size * 1.5 * lines.length);
        break;
      }
      case 'curve': {
        const pairs = parsePathNumbers(el.data?.path);
        pairs.forEach(([px, py]) => add(px, py, px, py));
        break;
      }
      case 'stroke': {
        (el.points || []).forEach((p) => add(p.x, p.y, p.x, p.y));
        break;
      }
      case 'system-node': {
        const x = el.x || 0;
        const y = el.y || 0;
        add(x, y, x + 330, y + 220);
        break;
      }
      default:
        break;
    }
  });

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return { minX: 0, minY: 0, width: 1000, height: 625 };
  }
  return { minX, minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
}

/**
 * Fit bounds into a fixed aspect ratio (default 16:10) so every thumbnail
 * and preview has the same proportions.
 */
export function fitBoundsToRatio(elements = [], ratio = 16 / 10, padding = 70) {
  const b = getElementsBounds(elements);
  let minX = b.minX - padding;
  let minY = b.minY - padding;
  let width = b.width + padding * 2;
  let height = b.height + padding * 2;

  if (width / height > ratio) {
    const nextHeight = width / ratio;
    minY -= (nextHeight - height) / 2;
    height = nextHeight;
  } else {
    const nextWidth = height * ratio;
    minX -= (nextWidth - width) / 2;
    width = nextWidth;
  }
  return { minX, minY, width, height };
}

// ── Eraser hit-testing helpers ───────────────────────────────────────────────

export const ERASER_TOLERANCE = 8;

export function distancePointToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lengthSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function pointNearBox(px, py, left, top, width, height, tolerance) {
  return (
    px >= left - tolerance &&
    px <= left + width + tolerance &&
    py >= top - tolerance &&
    py <= top + height + tolerance
  );
}

function pointNearPolyline(px, py, points, tolerance) {
  if (!Array.isArray(points) || points.length === 0) return false;
  if (points.length === 1) {
    return Math.hypot(px - points[0].x, py - points[0].y) <= tolerance;
  }
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    if (distancePointToSegment(px, py, a.x, a.y, b.x, b.y) <= tolerance) return true;
  }
  return false;
}

/**
 * Return true when a canvas point hits this element's own geometry.
 * The hit area is tight so nearby unrelated elements are not matched.
 */
export function hitTestElement(el, x, y, tolerance = ERASER_TOLERANCE) {
  if (!el || typeof el !== 'object') return false;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  const tol = Math.max(0, Number(tolerance) || 0);

  switch (el.type) {
    case 'sticky': {
      const left = el.x || 0;
      const top = el.y || 0;
      return pointNearBox(x, y, left, top, STICKY_WIDTH, stickyHeight(el), tol);
    }
    case 'rect':
    case 'rectangle': {
      const left = el.x || 0;
      const top = el.y || 0;
      const width = Number.isFinite(el.width) ? el.width : 120;
      const height = Number.isFinite(el.height) ? el.height : 80;
      return pointNearBox(x, y, left, top, width, height, tol);
    }
    case 'circle': {
      const cx = el.x || 0;
      const cy = el.y || 0;
      const radius = Number.isFinite(el.radius) ? el.radius : 60;
      return Math.hypot(x - cx, y - cy) <= radius + tol;
    }
    case 'system-node': {
      const left = el.x || 0;
      const top = el.y || 0;
      return pointNearBox(x, y, left, top, 330, 250, tol);
    }
    case 'text': {
      const left = el.x || 0;
      const top = el.y || 0;
      const size = el.fontSize || 16;
      const lines = wrapText(el.text || '', 70);
      const width = Math.max(40, ...lines.map((line) => line.length)) * size * 0.56;
      return pointNearBox(x, y, left, top, width, size * 1.5 * lines.length, tol);
    }
    case 'stroke': {
      const points = Array.isArray(el.points) ? el.points : [];
      const half = (Number.isFinite(el.width) ? el.width : 3) / 2;
      return pointNearPolyline(x, y, points, half + tol);
    }
    case 'curve':
    case 'line':
    case 'arrow': {
      const data = el.data && typeof el.data === 'object' ? el.data : {};
      const strokeWidth = data.strokeWidth || el.strokeWidth || el.width || 3;
      const half = strokeWidth / 2;
      const points = Array.isArray(el.points) && el.points.length
        ? el.points
        : Array.isArray(data.points) && data.points.length
          ? data.points
          : null;
      if (points) {
        return pointNearPolyline(x, y, points, half + tol);
      }
      const pairs = parsePathNumbers(data.path);
      if (!pairs.length) return false;
      if (pairs.length === 1) {
        return Math.hypot(x - pairs[0][0], y - pairs[0][1]) <= half + tol;
      }
      for (let i = 0; i < pairs.length - 1; i += 1) {
        const [x1, y1] = pairs[i];
        const [x2, y2] = pairs[i + 1];
        if (distancePointToSegment(x, y, x1, y1, x2, y2) <= half + tol) return true;
      }
      return false;
    }
    default:
      return false;
  }
}

/**
 * Find the topmost element under a canvas point.
 * Only one element is returned, so one eraser hit deletes one element.
 */
export function findElementAtPoint(elements, x, y, tolerance = ERASER_TOLERANCE) {
  if (!Array.isArray(elements)) return null;
  for (let i = elements.length - 1; i >= 0; i -= 1) {
    const el = elements[i];
    if (hitTestElement(el, x, y, tolerance)) return el;
  }
  return null;
}

