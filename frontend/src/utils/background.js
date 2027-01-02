/**
 * Whiteboard background helpers: colours, patterns, board persistence shape
 * and PNG export rendering. Kept pure so tests can run them in Node.
 */

export const DEFAULT_BACKGROUND = { type: 'solid', color: '#ffffff', pattern: 'plain' };

export const SOLID_COLORS = [
  { id: 'white', label: 'White', color: '#ffffff' },
  { id: 'light-grey', label: 'Light grey', color: '#f5f5f4' },
  { id: 'dark-grey', label: 'Dark grey', color: '#44403c' },
  { id: 'black', label: 'Black', color: '#111111' },
  { id: 'cream', label: 'Cream', color: '#faf6f2' },
  { id: 'light-blue', label: 'Light blue', color: '#e0f2fe' },
  { id: 'light-pink', label: 'Light pink', color: '#fde7ef' },
  { id: 'light-green', label: 'Light green', color: '#dcfce7' },
  { id: 'lavender', label: 'Lavender', color: '#ede9fe' },
];

export const BACKGROUND_PATTERNS = [
  { id: 'plain', label: 'Plain' },
  { id: 'dots', label: 'Dots' },
  { id: 'grid', label: 'Grid' },
  { id: 'lines', label: 'Lines' },
];

const PATTERN_IDS = new Set(BACKGROUND_PATTERNS.map((p) => p.id));

export function isValidHexColor(value) {
  return typeof value === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim());
}

export function normalizeHexColor(value) {
  if (!isValidHexColor(value)) return null;
  let hex = value.trim().toLowerCase();
  if (hex.length === 4) {
    hex = `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`;
  }
  return hex;
}

export function rgbToHex(r, g, b) {
  const clamp = (n) => Math.min(255, Math.max(0, Math.round(Number(n) || 0)));
  const toHex = (n) => clamp(n).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function hexToRgb(hex) {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return null;
  return {
    r: parseInt(normalized.slice(1, 3), 16),
    g: parseInt(normalized.slice(3, 5), 16),
    b: parseInt(normalized.slice(5, 7), 16),
  };
}

/** Parse "HEX" (with or without #) or "rgb(r, g, b)" / "rgba(...)" into #rrggbb. */
export function parseColorInput(input) {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw) return null;

  const hex = normalizeHexColor(raw.startsWith('#') ? raw : `#${raw}`);
  if (hex) return hex;

  const rgbMatch = raw.match(
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i
  );
  if (rgbMatch) {
    const [r, g, b] = rgbMatch.slice(1, 4).map(Number);
    if ([r, g, b].every((n) => n >= 0 && n <= 255)) return rgbToHex(r, g, b);
  }
  return null;
}

/** True for colours that need light pattern marks and text. */
export function isDarkColor(color) {
  const rgb = hexToRgb(color);
  if (!rgb) return false;
  const luminance = (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
  return luminance < 0.45;
}

export function patternColorFor(color) {
  return isDarkColor(color) ? '#6B5F5C' : '#D6CECA';
}

/**
 * Normalize any background input into { type, color, pattern }.
 * type is "solid" for plain backgrounds and "pattern" for patterned ones.
 */
export function normalizeBackground(input, fallback = DEFAULT_BACKGROUND) {
  const base = fallback && typeof fallback === 'object' ? fallback : DEFAULT_BACKGROUND;
  const raw = input && typeof input === 'object' ? input : {};

  const rawColor = raw.color ?? raw.backgroundColor;
  const color =
    normalizeHexColor(rawColor) ||
    normalizeHexColor(base.color) ||
    DEFAULT_BACKGROUND.color;

  let pattern = raw.pattern ?? raw.backgroundPattern;
  if (!PATTERN_IDS.has(pattern)) {
    pattern = PATTERN_IDS.has(base.pattern) ? base.pattern : 'plain';
  }

  let type = raw.type ?? raw.backgroundType;
  if (type !== 'solid' && type !== 'pattern') {
    type = pattern === 'plain' ? 'solid' : 'pattern';
  }
  if (type === 'solid') {
    pattern = 'plain';
  } else if (pattern === 'plain') {
    type = 'solid';
  }

  return { type, color, pattern };
}

/** Map a saved board document to a normalized background. */
export function backgroundFromBoard(board) {
  if (!board || typeof board !== 'object') return { ...DEFAULT_BACKGROUND };
  const raw =
    board.background && typeof board.background === 'object'
      ? board.background
      : {
          type: board.backgroundType,
          color: board.backgroundColor,
          pattern: board.backgroundPattern,
        };

  let pattern = raw.pattern;
  if (!PATTERN_IDS.has(pattern)) {
    const grid = board.gridType || board.gridStyle;
    const gridMap = {
      dots: 'dots',
      lines: 'lines',
      cross: 'grid',
      none: 'plain',
      major: 'lines',
      blank: 'plain',
    };
    pattern = gridMap[grid] || 'plain';
  }

  return normalizeBackground({ type: raw.type, color: raw.color, pattern });
}

export function sameBackground(a, b) {
  const x = normalizeBackground(a);
  const y = normalizeBackground(b);
  return x.type === y.type && x.color === y.color && x.pattern === y.pattern;
}

/** Payload shape expected by the API and board model. */
export function toBoardBackgroundPayload(background) {
  const bg = normalizeBackground(background);
  return {
    backgroundType: bg.type,
    backgroundColor: bg.color,
    backgroundPattern: bg.pattern,
  };
}

/** True when a pattern needs a light mark colour on a dark background. */
export function patternContrastColor(background) {
  const bg = normalizeBackground(background);
  return patternColorFor(bg.color);
}

/**
 * Draw the background colour and pattern on a 2D canvas context.
 * offsetX/offsetY move the pattern origin (screen pan or export padding).
 * zoom scales pattern spacing and mark size together.
 */
export function drawBackground(ctx, { width, height, background, offsetX = 0, offsetY = 0, zoom = 1 }) {
  const bg = normalizeBackground(background);
  ctx.fillStyle = bg.color;
  ctx.fillRect(0, 0, width, height);

  if (bg.pattern === 'plain') return bg;

  const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const spacing = 24 * scale;
  const markColor = patternColorFor(bg.color);
  ctx.strokeStyle = markColor;
  ctx.fillStyle = markColor;

  const startX = ((offsetX % spacing) + spacing) % spacing;
  const startY = ((offsetY % spacing) + spacing) % spacing;

  if (bg.pattern === 'dots') {
    const radius = Math.max(0.8, 1.25 * scale);
    for (let y = startY; y <= height + spacing; y += spacing) {
      for (let x = startX; x <= width + spacing; x += spacing) {
        if (typeof ctx.beginPath === 'function' && typeof ctx.arc === 'function') {
          ctx.beginPath();
          ctx.arc(x, y, radius, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
        }
      }
    }
    return bg;
  }

  if (typeof ctx.lineWidth === 'number' || ctx.lineWidth === undefined) {
    ctx.lineWidth = Math.max(0.5, 1 * scale);
  }

  const drawLine = (x1, y1, x2, y2) => {
    if (typeof ctx.beginPath === 'function') ctx.beginPath();
    if (typeof ctx.moveTo === 'function') ctx.moveTo(x1, y1);
    if (typeof ctx.lineTo === 'function') ctx.lineTo(x2, y2);
    if (typeof ctx.stroke === 'function') ctx.stroke();
  };

  if (bg.pattern === 'grid') {
    for (let x = startX; x <= width + spacing; x += spacing) drawLine(x, 0, x, height);
    for (let y = startY; y <= height + spacing; y += spacing) drawLine(0, y, width, y);
  } else if (bg.pattern === 'lines') {
    for (let y = startY; y <= height + spacing; y += spacing) drawLine(0, y, width, y);
  }

  return bg;
}

function elementBounds(el) {
  if (!el) return null;
  const points = Array.isArray(el.points) ? el.points : [];
  if (points.length) {
    const xs = points.map((p) => Number(p.x) || 0);
    const ys = points.map((p) => Number(p.y) || 0);
    const pad = Number(el.width) || 3;
    return {
      minX: Math.min(...xs) - pad,
      minY: Math.min(...ys) - pad,
      maxX: Math.max(...xs) + pad,
      maxY: Math.max(...ys) + pad,
    };
  }
  const x = Number(el.x) || 0;
  const y = Number(el.y) || 0;
  if (el.type === 'circle') {
    const r = Number(el.radius) || 60;
    return { minX: x - r, minY: y - r, maxX: x + r, maxY: y + r };
  }
  if (el.type === 'sticky') {
    return { minX: x, minY: y, maxX: x + 256, maxY: y + 160 };
  }
  if (el.type === 'system-node') {
    return { minX: x, minY: y, maxX: x + 330, maxY: y + 220 };
  }
  if (el.type === 'text') {
    const text = String(el.text || '');
    const width = Math.max(60, text.length * (Number(el.fontSize) || 16) * 0.6);
    const height = (Number(el.fontSize) || 16) * 1.5;
    return { minX: x, minY: y, maxX: x + width, maxY: y + height };
  }
  return {
    minX: x,
    minY: y,
    maxX: x + (Number(el.width) || 100),
    maxY: y + (Number(el.height) || 80),
  };
}

export function computeExportBounds(elements, padding = 80) {
  const list = Array.isArray(elements) ? elements : [];
  const boxes = list.map(elementBounds).filter(Boolean);
  if (!boxes.length) {
    return { minX: 0, minY: 0, maxX: 1200, maxY: 800, width: 1200 + padding * 2, height: 800 + padding * 2 };
  }
  const minX = Math.min(...boxes.map((b) => b.minX));
  const minY = Math.min(...boxes.map((b) => b.minY));
  const maxX = Math.max(...boxes.map((b) => b.maxX));
  const maxY = Math.max(...boxes.map((b) => b.maxY));
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1, Math.ceil(maxX - minX + padding * 2)),
    height: Math.max(1, Math.ceil(maxY - minY + padding * 2)),
  };
}

function drawElements(ctx, elements) {
  (Array.isArray(elements) ? elements : []).forEach((el) => {
    if (!el) return;
    if (el.type === 'stroke' || el.type === 'curve') {
      const points = Array.isArray(el.points) ? el.points : [];
      if (points.length < 2) return;
      ctx.strokeStyle = el.color || el.stroke || '#7F1D3F';
      ctx.lineWidth = el.width || el.strokeWidth || 3;
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash(el.dashed ? [6, 6] : []);
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      points.slice(1).forEach((p) => ctx.lineTo(p.x, p.y));
      ctx.stroke();
      return;
    }
    if (el.type === 'sticky') {
      ctx.fillStyle = el.color || '#FFF8F0';
      ctx.fillRect(el.x, el.y, 256, 160);
      ctx.fillStyle = el.textColor || '#292323';
      ctx.font = '14px sans-serif';
      const text = String(el.data?.text || el.text || '');
      if (typeof ctx.fillText === 'function') {
        text.split('\n').slice(0, 8).forEach((line, i) => {
          if (ctx.fillText) ctx.fillText(line.slice(0, 34), el.x + 16, el.y + 32 + i * 20);
        });
      }
      return;
    }
    if (el.type === 'rect') {
      ctx.fillStyle = el.fill || 'transparent';
      ctx.fillRect(el.x, el.y, el.width || 0, el.height || 0);
      ctx.strokeStyle = el.stroke || '#7F1D3F';
      ctx.lineWidth = el.strokeWidth || 2;
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash(el.dashed ? [6, 6] : []);
      ctx.strokeRect(el.x, el.y, el.width || 0, el.height || 0);
      return;
    }
    if (el.type === 'circle') {
      const r = Number(el.radius) || 60;
      ctx.fillStyle = el.fill || 'transparent';
      ctx.beginPath();
      ctx.arc(el.x, el.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = el.stroke || '#7F1D3F';
      ctx.lineWidth = el.strokeWidth || 2;
      ctx.stroke();
      return;
    }
    if (el.type === 'text') {
      ctx.fillStyle = el.color || '#292323';
      ctx.font = `bold ${Number(el.fontSize) || 16}px sans-serif`;
      if (typeof ctx.fillText === 'function') ctx.fillText(String(el.text || ''), el.x, el.y + (Number(el.fontSize) || 16));
      return;
    }
    if (el.type === 'system-node') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(el.x, el.y, 330, 220);
      ctx.strokeStyle = '#E8DDD8';
      ctx.lineWidth = 1;
      ctx.strokeRect(el.x, el.y, 330, 220);
      ctx.fillStyle = '#292323';
      ctx.font = 'bold 15px sans-serif';
      if (typeof ctx.fillText === 'function') {
        ctx.fillText(String(el.data?.title || 'Architecture node'), el.x + 20, el.y + 50);
      }
    }
  });
}

/**
 * Render the board (background first, then elements) onto a 2D canvas.
 * Returns { width, height, background } so callers can export it as PNG.
 */
export function drawBoardToCanvas(canvas, { background, elements, padding = 80, zoom = 1 } = {}) {
  const bg = normalizeBackground(background);
  const bounds = computeExportBounds(elements, padding);
  const width = bounds.width;
  const height = bounds.height;

  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  drawBackground(ctx, {
    width,
    height,
    background: bg,
    offsetX: padding - bounds.minX,
    offsetY: padding - bounds.minY,
    zoom,
  });

  if (typeof ctx.save === 'function') ctx.save();
  if (typeof ctx.translate === 'function') {
    ctx.translate(padding - bounds.minX, padding - bounds.minY);
  }
  drawElements(ctx, elements);
  if (typeof ctx.restore === 'function') ctx.restore();

  return { width, height, background: bg };
}
