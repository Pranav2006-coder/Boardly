import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKGROUND_PATTERNS,
  DEFAULT_BACKGROUND,
  SOLID_COLORS,
  backgroundFromBoard,
  drawBoardToCanvas,
  isDarkColor,
  normalizeBackground,
  normalizeHexColor,
  parseColorInput,
  patternColorFor,
  sameBackground,
  toBoardBackgroundPayload,
} from '../src/utils/background.js';
import {
  BACKGROUND_PATCH_ID,
  HISTORY_LIMIT,
  applyPatches,
  createBackgroundPatch,
  makeEntry,
  recordEntry,
  splitHistoryPatches,
  stepRedo,
  stepUndo,
} from '../src/utils/history.js';

function fakeContext() {
  const calls = [];
  const ctx = {
    calls,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    fillRect: (...args) => calls.push({ op: 'fillRect', style: ctx.fillStyle, args }),
    strokeRect: (...args) => calls.push({ op: 'strokeRect', style: ctx.strokeStyle, args }),
    beginPath: () => calls.push({ op: 'beginPath' }),
    arc: (...args) => calls.push({ op: 'arc', style: ctx.fillStyle, args }),
    moveTo: (...args) => calls.push({ op: 'moveTo', args }),
    lineTo: (...args) => calls.push({ op: 'lineTo', args }),
    fill: () => calls.push({ op: 'fill', style: ctx.fillStyle }),
    stroke: () => calls.push({ op: 'stroke', style: ctx.strokeStyle }),
    fillText: (...args) => calls.push({ op: 'fillText', style: ctx.fillStyle, args }),
    setLineDash: () => {},
    save: () => {},
    restore: () => {},
    translate: (...args) => calls.push({ op: 'translate', args }),
  };
  return ctx;
}

function fakeCanvas() {
  const ctx = fakeContext();
  return {
    width: 0,
    height: 0,
    ctx,
    getContext: () => ctx,
  };
}

test('1. Background presets and normalization keep type, color and pattern', () => {
  assert.equal(SOLID_COLORS.length, 9);
  assert.deepEqual(BACKGROUND_PATTERNS.map((p) => p.id), ['plain', 'dots', 'grid', 'lines']);
  assert.deepEqual(normalizeBackground(null), DEFAULT_BACKGROUND);
  assert.equal(normalizeHexColor('#ABC'), '#aabbcc');
  assert.equal(normalizeHexColor('#e0f2fe'), '#e0f2fe');
  assert.equal(normalizeHexColor('not-a-colour'), null);

  const solid = normalizeBackground({ type: 'solid', color: '#000000', pattern: 'dots' });
  assert.deepEqual(solid, { type: 'solid', color: '#000000', pattern: 'plain' });

  const dotted = normalizeBackground({ type: 'pattern', color: '#E0F2FE', pattern: 'dots' });
  assert.deepEqual(dotted, { type: 'pattern', color: '#e0f2fe', pattern: 'dots' });

  assert.equal(sameBackground(dotted, { type: 'pattern', color: '#e0f2fe', pattern: 'dots' }), true);
  assert.equal(sameBackground(dotted, solid), false);
});

test('2. Custom colour input accepts HEX and RGB values', () => {
  assert.equal(parseColorInput('#7F1D3F'), '#7f1d3f');
  assert.equal(parseColorInput('7f1d3f'), '#7f1d3f');
  assert.equal(parseColorInput('#fff'), '#ffffff');
  assert.equal(parseColorInput('rgb(224, 242, 254)'), '#e0f2fe');
  assert.equal(parseColorInput('rgba(17, 17, 17, 0.5)'), '#111111');
  assert.equal(parseColorInput('rgb(300, 0, 0)'), null);
  assert.equal(parseColorInput('hello'), null);
  assert.equal(parseColorInput(''), null);
});

test('3. Board background mapping persists and restores the selected background', () => {
  const saved = {
    backgroundColor: '#fde7ef',
    backgroundType: 'pattern',
    backgroundPattern: 'grid',
    gridType: 'cross',
  };
  assert.deepEqual(backgroundFromBoard(saved), {
    type: 'pattern',
    color: '#fde7ef',
    pattern: 'grid',
  });
  assert.deepEqual(toBoardBackgroundPayload(backgroundFromBoard(saved)), {
    backgroundType: 'pattern',
    backgroundColor: '#fde7ef',
    backgroundPattern: 'grid',
  });

  // Older boards that only have gridType still map to a valid background.
  assert.deepEqual(backgroundFromBoard({ backgroundColor: '#ffffff', gridType: 'dots' }), {
    type: 'pattern',
    color: '#ffffff',
    pattern: 'dots',
  });
  assert.deepEqual(backgroundFromBoard({ backgroundColor: '#ffffff', gridType: 'none' }), {
    type: 'solid',
    color: '#ffffff',
    pattern: 'plain',
  });
});

test('4. Background changes create history actions and undo/redo restore them', () => {
  const elements = [
    { id: 'e1', type: 'sticky', x: 16, y: 16, data: { text: 'Stay' } },
    { id: 'e2', type: 'rect', x: 200, y: 100, width: 80, height: 60 },
  ];
  const before = { type: 'solid', color: '#ffffff', pattern: 'plain' };
  const afterColor = { type: 'solid', color: '#e0f2fe', pattern: 'plain' };
  const afterPattern = { type: 'pattern', color: '#e0f2fe', pattern: 'dots' };

  // Same background creates no patch, so previews/cancelled changes add nothing.
  assert.equal(createBackgroundPatch(before, { ...before }), null);

  let stacks = { undo: [], redo: [] };
  const colorEntry = makeEntry('Change background colour', [createBackgroundPatch(before, afterColor)]);
  const patternEntry = makeEntry(
    'Change background pattern',
    [createBackgroundPatch(afterColor, afterPattern)]
  );
  stacks = recordEntry(stacks.undo, stacks.redo, colorEntry, HISTORY_LIMIT);
  stacks = { undo: stacks.undoStack, redo: stacks.redoStack };
  stacks = recordEntry(stacks.undo, stacks.redo, patternEntry, HISTORY_LIMIT);
  stacks = { undo: stacks.undoStack, redo: stacks.redoStack };

  assert.equal(stacks.undo.length, 2);
  assert.equal(colorEntry.patches[0].id, BACKGROUND_PATCH_ID);
  assert.equal(patternEntry.patches[0].id, BACKGROUND_PATCH_ID);

  // Undo pattern change.
  let step = stepUndo(stacks.undo, stacks.redo);
  const splitPattern = splitHistoryPatches(step.entry.patches);
  assert.equal(splitPattern.elements.length, 0);
  assert.equal(splitPattern.background.id, BACKGROUND_PATCH_ID);
  let bg = normalizeBackground(splitPattern.background.before);
  assert.deepEqual(bg, afterColor);
  assert.equal(step.redoStack.length, 1);

  // Undo colour change.
  step = stepUndo(step.undoStack, step.redoStack);
  bg = normalizeBackground(splitHistoryPatches(step.entry.patches).background.before);
  assert.deepEqual(bg, before);
  assert.equal(step.redoStack.length, 2);

  // Redo colour, then pattern.
  step = stepRedo(step.undoStack, step.redoStack);
  bg = normalizeBackground(splitHistoryPatches(step.entry.patches).background.after);
  assert.deepEqual(bg, afterColor);
  step = stepRedo(step.undoStack, step.redoStack);
  bg = normalizeBackground(splitHistoryPatches(step.entry.patches).background.after);
  assert.deepEqual(bg, afterPattern);

  // Element patches in a mixed entry are applied; the background patch never
  // adds or changes a canvas element.
  const moved = { ...elements[0], x: 96 };
  const mixed = makeEntry('Move sticky note', [
    { id: 'e1', before: elements[0], after: moved },
    createBackgroundPatch(before, afterColor),
  ]);
  const next = applyPatches(elements, mixed.patches, 'after');
  assert.equal(next.length, elements.length);
  assert.deepEqual(next.map((e) => e.id), ['e1', 'e2']);
  assert.equal(next[0].x, 96);
  assert.equal(next[1].x, 200);
  assert.equal(splitHistoryPatches(mixed.patches).elements.length, 1);
  assert.equal(splitHistoryPatches(mixed.patches).background.id, BACKGROUND_PATCH_ID);
});

test('5. Pattern contrast adapts to light and dark backgrounds', () => {
  assert.equal(isDarkColor('#111111'), true);
  assert.equal(isDarkColor('#ffffff'), false);
  assert.notEqual(patternColorFor('#111111'), patternColorFor('#ffffff'));
});

test('6. PNG export draws the selected background first, then canvas elements', () => {
  const elements = [
    { id: 'note-1', type: 'sticky', x: 0, y: 0, color: '#FFF8F0', data: { text: 'Hello' } },
    { id: 'rect-1', type: 'rect', x: 300, y: 20, width: 120, height: 80, stroke: '#7F1D3F' },
    { id: 'stroke-1', type: 'stroke', color: '#111111', width: 4, points: [{ x: 10, y: 200 }, { x: 90, y: 220 }] },
  ];
  const background = { type: 'pattern', color: '#e0f2fe', pattern: 'dots' };
  const canvas = fakeCanvas();
  const result = drawBoardToCanvas(canvas, { background, elements, padding: 40 });

  assert.equal(result.background.color, '#e0f2fe');
  assert.equal(result.background.pattern, 'dots');
  assert.ok(canvas.width > 300 && canvas.height > 200);
  assert.equal(canvas.width, result.width);

  const firstFill = canvas.ctx.calls.find((c) => c.op === 'fillRect');
  assert.equal(firstFill.style, '#e0f2fe', 'Background colour must be filled first');
  assert.equal(firstFill.args[0], 0);
  assert.equal(firstFill.args[1], 0);
  assert.equal(firstFill.args[2], canvas.width);
  assert.equal(firstFill.args[3], canvas.height);

  // Pattern marks exist before any element is drawn.
  const firstDot = canvas.ctx.calls.find((c) => c.op === 'arc');
  assert.ok(firstDot, 'Dots pattern must be drawn for a dotted background');
  assert.equal(firstDot.style, patternColorFor('#e0f2fe'));

  const firstSticky = canvas.ctx.calls.findIndex(
    (c) => c.op === 'fillRect' && c.style === '#FFF8F0'
  );
  assert.ok(firstSticky > 0, 'Sticky note must be drawn on top of the background');
  assert.ok(canvas.ctx.calls.some((c) => c.op === 'fillText' && c.args[0] === 'Hello'));
  assert.ok(canvas.ctx.calls.some((c) => c.op === 'strokeRect' && c.style === '#7F1D3F'));
  assert.ok(canvas.ctx.calls.some((c) => c.op === 'stroke' && c.style === '#111111'));

  // Grid and lines patterns also draw, and plain draws only the fill.
  for (const pattern of ['grid', 'lines']) {
    const c = fakeCanvas();
    drawBoardToCanvas(c, { background: { ...background, pattern }, elements: [] });
    assert.ok(c.ctx.calls.some((call) => call.op === 'stroke'), `${pattern} must draw lines`);
  }
  const plainCanvas = fakeCanvas();
  drawBoardToCanvas(plainCanvas, {
    background: { type: 'solid', color: '#111111', pattern: 'plain' },
    elements: [],
  });
  const fills = plainCanvas.ctx.calls.filter((c) => c.op === 'fillRect');
  assert.equal(fills.length, 1);
  assert.equal(fills[0].style, '#111111');
  assert.ok(!plainCanvas.ctx.calls.some((c) => c.op === 'arc' || c.op === 'stroke'));
});
