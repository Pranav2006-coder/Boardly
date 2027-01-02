import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canEditRole,
  canToggleViewOnly,
  deriveBoardRole,
  isViewerRole,
  resolveViewOnly,
} from '../src/utils/access.js';
import {
  buildLoginRedirect,
  readRedirectTarget,
  sanitizeRedirectPath,
  PENDING_REDIRECT_KEY,
} from '../src/utils/navigation.js';
import {
  findElementAtPoint,
  hitTestElement,
  parsePathNumbers,
} from '../src/utils/elements.js';

test('1. Board role comes from API role, members and owner data', () => {
  assert.equal(deriveBoardRole({ role: 'viewer' }), 'viewer');
  assert.equal(deriveBoardRole({ userRole: 'editor' }), 'editor');
  assert.equal(deriveBoardRole({ role: 'owner' }), 'owner');

  const board = {
    owner: { _id: 'owner-1' },
    members: [
      { user: { _id: 'user-2' }, role: 'viewer' },
      { user: { _id: 'user-3' }, role: 'editor' },
    ],
  };
  assert.equal(deriveBoardRole(board, { id: 'owner-1' }), 'owner');
  assert.equal(deriveBoardRole(board, { id: 'user-2' }), 'viewer');
  assert.equal(deriveBoardRole(board, { id: 'user-3' }), 'editor');
  assert.equal(deriveBoardRole(board, { id: 'other-user' }), null);
});

test('2. Viewers cannot leave view-only mode; editors keep the manual preview', () => {
  assert.equal(isViewerRole('viewer'), true);
  assert.equal(isViewerRole('editor'), false);
  assert.equal(canEditRole('viewer'), false);
  assert.equal(canEditRole('editor'), true);
  assert.equal(canEditRole('owner'), true);

  assert.equal(resolveViewOnly({ boardRole: 'viewer', manualViewOnly: false }), true);
  assert.equal(resolveViewOnly({ boardRole: 'viewer', manualViewOnly: true }), true);
  assert.equal(resolveViewOnly({ boardRole: 'editor', manualViewOnly: false }), false);
  assert.equal(resolveViewOnly({ boardRole: 'editor', manualViewOnly: true }), true);
  assert.equal(resolveViewOnly({ boardRole: 'owner', manualViewOnly: true }), true);

  assert.equal(canToggleViewOnly('viewer'), false);
  assert.equal(canToggleViewOnly('editor'), true);
  assert.equal(canToggleViewOnly('owner'), true);
});

test('3. Logged-out invitation links keep the full path, query and room code', () => {
  const original = '/w/board-123?code=ABC234&utm=email';
  const loginPath = buildLoginRedirect(original);
  assert.ok(loginPath.startsWith('/login?redirect='));

  const search = loginPath.slice('/login'.length);
  assert.equal(readRedirectTarget(search), original, 'Login query keeps the destination');
  assert.equal(
    readRedirectTarget('', original),
    original,
    'Session storage fallback keeps the destination'
  );

  // Accept-invitation token survives the login redirect.
  const invite = '/accept-invitation?token=deadbeef';
  assert.equal(
    readRedirectTarget(buildLoginRedirect(invite).slice('/login'.length)),
    invite
  );

  // External or looping destinations are rejected.
  assert.equal(sanitizeRedirectPath('https://evil.example/x'), '');
  assert.equal(sanitizeRedirectPath('//evil.example/x'), '');
  assert.equal(sanitizeRedirectPath('/login?redirect=/w/1'), '');
  assert.equal(sanitizeRedirectPath(''), '');
  assert.ok(PENDING_REDIRECT_KEY.length > 0);
});

test('4. Eraser hit-testing matches the element geometry for every type', () => {
  const rect = { id: 'r1', type: 'rect', x: 0, y: 0, width: 100, height: 80 };
  assert.equal(hitTestElement(rect, 50, 40), true);
  assert.equal(hitTestElement(rect, 200, 40), false);

  const circle = { id: 'c1', type: 'circle', x: 100, y: 100, radius: 50 };
  assert.equal(hitTestElement(circle, 145, 100), true);
  assert.equal(hitTestElement(circle, 200, 200), false);

  const sticky = {
    id: 's1',
    type: 'sticky',
    x: 10,
    y: 10,
    data: { text: 'Hi' },
  };
  assert.equal(hitTestElement(sticky, 100, 60), true);
  assert.equal(hitTestElement(sticky, 400, 400), false);

  const stroke = {
    id: 'st1',
    type: 'stroke',
    points: [{ x: 0, y: 0 }, { x: 100, y: 0 }],
    width: 4,
  };
  assert.equal(hitTestElement(stroke, 50, 5), true);
  assert.equal(hitTestElement(stroke, 50, 40), false);

  const curve = {
    id: 'cv1',
    type: 'curve',
    data: { path: 'M 0 0 L 100 100', strokeWidth: 4 },
  };
  assert.equal(parsePathNumbers(curve.data.path).length, 2);
  assert.equal(hitTestElement(curve, 50, 50), true);
  assert.equal(hitTestElement(curve, 150, 40), false);

  const line = { id: 'ln1', type: 'line', data: { path: 'M 0 0 L 0 100' } };
  assert.equal(hitTestElement(line, 2, 50), true);
  assert.equal(hitTestElement(line, 60, 50), false);

  const arrow = { id: 'ar1', type: 'arrow', data: { path: 'M 0 0 L 100 0' } };
  assert.equal(hitTestElement(arrow, 50, 0), true);
  assert.equal(hitTestElement(arrow, 50, 60), false);

  const text = { id: 't1', type: 'text', x: 0, y: 0, text: 'Hello', fontSize: 16 };
  assert.equal(hitTestElement(text, 10, 8), true);
  assert.equal(hitTestElement(text, 500, 300), false);

  const node = { id: 'n1', type: 'system-node', x: 0, y: 0 };
  assert.equal(hitTestElement(node, 300, 200), true);
  assert.equal(hitTestElement(node, 400, 200), false);
});

test('5. Eraser picks one topmost element and does not touch nearby elements', () => {
  const left = { id: 'left', type: 'rect', x: 0, y: 0, width: 100, height: 100 };
  const right = { id: 'right', type: 'rect', x: 140, y: 0, width: 100, height: 100 };
  const elements = [left, right];

  const hitLeft = findElementAtPoint(elements, 50, 50);
  assert.equal(hitLeft.id, 'left');
  const remaining = elements.filter((el) => el.id !== hitLeft.id);
  assert.deepEqual(remaining.map((el) => el.id), ['right'], 'Nearby element stays');

  // The gap between elements matches nothing.
  assert.equal(findElementAtPoint(elements, 110, 50), null);

  // Overlapping elements: only the topmost one is returned.
  const bottom = { id: 'bottom', type: 'rect', x: 0, y: 0, width: 100, height: 100 };
  const top = { id: 'top', type: 'rect', x: 50, y: 50, width: 100, height: 100 };
  assert.equal(findElementAtPoint([bottom, top], 75, 75).id, 'top');
  assert.equal(findElementAtPoint([bottom, top], 20, 20).id, 'bottom');

  // Clicking empty canvas returns null.
  assert.equal(findElementAtPoint(elements, 1000, 1000), null);
});
