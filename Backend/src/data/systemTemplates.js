/**
 * Boardly-provided (system) templates.
 * Every template holds real, editable canvas elements that use the same
 * element shapes as the whiteboard canvas:
 *   text, sticky, rect, circle, curve (connector/arrow), stroke
 */

const INK = '#292323';
const BURGUNDY = '#7F1D3F';
const ROSE = '#A63D57';
const STONE = '#786C6C';
const LINE = '#E8DDD8';
const WHITE = '#FFFFFF';
const STICKY_COLORS = {
  cream: '#FFF8F0',
  rose: '#FDECEF',
  blush: '#FCE7EB',
  stone: '#F5EDE7',
  sand: '#F4E8D8',
  white: '#FFFFFF',
  sage: '#EDF3EF',
  sky: '#EAF1F5',
};

const text = (id, x, y, value, opts = {}) => ({
  id,
  type: 'text',
  x,
  y,
  text: value,
  color: opts.color || INK,
  fontSize: opts.fontSize || 18,
});

const sticky = (id, x, y, value, opts = {}) => ({
  id,
  type: 'sticky',
  x,
  y,
  color: opts.color || STICKY_COLORS.cream,
  textColor: INK,
  data: {
    tag: opts.tag || 'Sticky Note',
    text: value,
    author: opts.author || 'Boardly Template',
  },
});

const rect = (id, x, y, width, height, opts = {}) => ({
  id,
  type: 'rect',
  x,
  y,
  width,
  height,
  stroke: opts.stroke || BURGUNDY,
  strokeWidth: opts.strokeWidth || 2,
  dashed: Boolean(opts.dashed),
  fill: opts.fill || STICKY_COLORS.cream,
});

const circle = (id, x, y, radius, opts = {}) => ({
  id,
  type: 'circle',
  x,
  y,
  radius,
  stroke: opts.stroke || BURGUNDY,
  strokeWidth: opts.strokeWidth || 2,
  fill: opts.fill || STICKY_COLORS.cream,
});

const curve = (id, points, opts = {}) => ({
  id,
  type: 'curve',
  data: {
    path: `M ${points.map((p) => `${p[0]} ${p[1]}`).join(' L ')}`,
    stroke: opts.stroke || BURGUNDY,
    strokeWidth: opts.strokeWidth || 2,
    hasArrow: opts.arrow !== false,
  },
});

const title = (p, value, sub) => [
  text(`${p}-title`, 60, 34, value, { fontSize: 28, color: INK }),
  ...(sub ? [text(`${p}-subtitle`, 60, 72, sub, { fontSize: 14, color: STONE })] : []),
];

// ── Reusable template builders ───────────────────────────────────────────────

function brainstormingBoard(p) {
  const els = [
    ...title(p, 'Brainstorming Board', 'Main topic: How might we make onboarding faster and clearer?'),
    rect(`${p}-topic-box`, 360, 120, 460, 90, { fill: STICKY_COLORS.cream, stroke: BURGUNDY }),
    text(`${p}-topic`, 400, 156, 'Central Topic: Better Onboarding', { fontSize: 20, color: BURGUNDY }),
  ];
  const ideas = [
    ['Idea: Guided first project', STICKY_COLORS.cream],
    ['Idea: Sample board to explore', STICKY_COLORS.rose],
    ['Idea: Short 60-second tour', STICKY_COLORS.blush],
    ['Idea: Invite teammates later', STICKY_COLORS.stone],
    ['Idea: Template picker on signup', STICKY_COLORS.sand],
    ['Idea: Progress checklist', STICKY_COLORS.sage],
  ];
  ideas.forEach(([label, color], i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    els.push(sticky(`${p}-idea-${i + 1}`, 100 + col * 360, 300 + row * 190, label, {
      tag: 'Idea',
      color,
    }));
  });
  els.push(curve(`${p}-link-1`, [[590, 210], [228, 300]], { stroke: STONE, strokeWidth: 1.5 }));
  els.push(curve(`${p}-link-2`, [[590, 210], [588, 300]], { stroke: STONE, strokeWidth: 1.5 }));
  els.push(curve(`${p}-link-3`, [[590, 210], [948, 300]], { stroke: STONE, strokeWidth: 1.5 }));
  return els;
}

function crazy8s(p) {
  const els = [...title(p, 'Crazy 8s', 'Sketch 8 quick ideas in 8 minutes. One idea per box.')];
  for (let i = 0; i < 8; i += 1) {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const x = 60 + col * 280;
    const y = 110 + row * 260;
    els.push(rect(`${p}-box-${i + 1}`, x, y, 252, 230, {
      fill: WHITE,
      stroke: LINE,
      dashed: true,
    }));
    els.push(text(`${p}-num-${i + 1}`, x + 18, y + 16, `${i + 1}`, { fontSize: 32, color: ROSE }));
    els.push(text(`${p}-prompt-${i + 1}`, x + 18, y + 78, 'Sketch your idea here', {
      fontSize: 14,
      color: STONE,
    }));
  }
  return els;
}

function ideaPrioritisation(p) {
  const els = [
    ...title(p, 'Idea Prioritisation', 'Place each idea by impact and effort. Start with high impact, low effort.'),
    text(`${p}-impact-hi`, 140, 96, 'HIGH IMPACT', { fontSize: 13, color: STONE }),
    text(`${p}-impact-lo`, 140, 636, 'LOW IMPACT', { fontSize: 13, color: STONE }),
    text(`${p}-effort-lo`, 56, 360, 'LOW\nEFFORT', { fontSize: 13, color: STONE }),
  ];
  const cells = [
    ['Quick Wins', 140, 120, STICKY_COLORS.sage],
    ['Big Bets', 580, 120, STICKY_COLORS.rose],
    ['Fill-ins', 140, 380, STICKY_COLORS.cream],
    ['Thankless Tasks', 580, 380, STICKY_COLORS.stone],
  ];
  cells.forEach(([label, x, y, color], i) => {
    els.push(rect(`${p}-quad-${i + 1}`, x, y, 420, 240, {
      fill: color,
      stroke: LINE,
      strokeWidth: 1.5,
    }));
    els.push(text(`${p}-quad-label-${i + 1}`, x + 18, y + 14, label, {
      fontSize: 15,
      color: BURGUNDY,
    }));
  });
  const notes = [
    ['Add sample board', 156, 190, STICKY_COLORS.white],
    ['Build team workspaces', 596, 190, STICKY_COLORS.white],
    ['Polish empty states', 156, 450, STICKY_COLORS.white],
    ['Rewrite help docs', 596, 450, STICKY_COLORS.white],
  ];
  notes.forEach(([label, x, y, color], i) => {
    els.push(sticky(`${p}-note-${i + 1}`, x, y, label, { tag: 'Idea', color }));
  });
  els.push(text(`${p}-effort-hi`, 1040, 360, 'HIGH\nEFFORT', { fontSize: 13, color: STONE }));
  return els;
}

function affinityMapping(p) {
  const els = [
    ...title(p, 'Affinity Mapping', 'Group related notes into themes, then name each cluster.'),
  ];
  const columns = [
    ['Theme: Speed', STICKY_COLORS.cream],
    ['Theme: Clarity', STICKY_COLORS.rose],
    ['Theme: Trust', STICKY_COLORS.blush],
    ['Theme: Cost', STICKY_COLORS.stone],
  ];
  columns.forEach(([label, color], col) => {
    const x = 60 + col * 280;
    els.push(rect(`${p}-col-${col + 1}`, x, 100, 260, 520, {
      fill: WHITE,
      stroke: LINE,
      dashed: true,
    }));
    els.push(text(`${p}-col-label-${col + 1}`, x + 16, 116, label, {
      fontSize: 16,
      color: BURGUNDY,
    }));
    els.push(sticky(`${p}-note-${col + 1}-a`, x + 2, 170, `Observation about ${label.split(': ')[1].toLowerCase()}`, {
      tag: 'Note',
      color,
    }));
    els.push(sticky(`${p}-note-${col + 1}-b`, x + 2, 360, 'Add another related note', {
      tag: 'Note',
      color: STICKY_COLORS.cream,
    }));
  });
  return els;
}

function kanbanBoard(p) {
  const els = [
    ...title(p, 'Kanban Board', 'Move each task across columns as work progresses.'),
  ];
  const columns = [
    ['Backlog', STICKY_COLORS.stone],
    ['To Do', STICKY_COLORS.cream],
    ['In Progress', STICKY_COLORS.rose],
    ['Done', STICKY_COLORS.sage],
  ];
  const tasks = [
    ['Define launch checklist', 'Draft onboarding email'],
    ['Design template gallery', 'Write API docs'],
    ['Build save template flow', 'Test sharing permissions'],
    ['Set up project board', 'Invite the team'],
  ];
  columns.forEach(([label, color], col) => {
    const x = 60 + col * 280;
    els.push(rect(`${p}-col-${col + 1}`, x, 110, 260, 520, {
      fill: WHITE,
      stroke: LINE,
      dashed: true,
    }));
    els.push(text(`${p}-col-label-${col + 1}`, x + 16, 124, label, {
      fontSize: 16,
      color: BURGUNDY,
    }));
    els.push(sticky(`${p}-task-${col + 1}-a`, x + 2, 170, tasks[col][0], {
      tag: 'Task',
      color,
    }));
    els.push(sticky(`${p}-task-${col + 1}-b`, x + 2, 350, tasks[col][1], {
      tag: 'Task',
      color: STICKY_COLORS.white,
    }));
  });
  return els;
}

function projectRoadmap(p) {
  const els = [
    ...title(p, 'Project Roadmap', 'Plan key milestones for each quarter.'),
    curve(`${p}-timeline`, [[80, 400], [1120, 400]], { stroke: BURGUNDY, strokeWidth: 3 }),
  ];
  const quarters = [
    ['Q1', 'Research & discovery', STICKY_COLORS.cream],
    ['Q2', 'Build core features', STICKY_COLORS.rose],
    ['Q3', 'Beta launch', STICKY_COLORS.blush],
    ['Q4', 'Scale & improve', STICKY_COLORS.sage],
  ];
  quarters.forEach(([q, milestone, color], i) => {
    const cx = 190 + i * 290;
    els.push(circle(`${p}-milestone-${i + 1}`, cx, 400, 34, { fill: WHITE, stroke: BURGUNDY }));
    els.push(text(`${p}-q-${i + 1}`, cx - 14, 388, q, { fontSize: 18, color: BURGUNDY }));
    els.push(sticky(`${p}-ms-${i + 1}`, cx - 128, 170, `Milestone: ${milestone}`, {
      tag: q,
      color,
    }));
    els.push(text(`${p}-caption-${i + 1}`, cx - 90, 460, `Key result ${i + 1}`, {
      fontSize: 14,
      color: STONE,
    }));
    els.push(curve(`${p}-drop-${i + 1}`, [[cx, 320], [cx, 366]], { stroke: STONE, strokeWidth: 1.5 }));
  });
  return els;
}

function taskTracker(p) {
  const els = [
    ...title(p, 'Task Tracker', 'Track owner, status and due date for each task.'),
  ];
  const cols = [
    ['Task', 60, 420],
    ['Owner', 480, 200],
    ['Status', 680, 200],
    ['Due', 880, 260],
  ];
  cols.forEach(([label, x, w], i) => {
    els.push(rect(`${p}-head-${i + 1}`, x, 100, w - 8, 52, {
      fill: STICKY_COLORS.cream,
      stroke: LINE,
      strokeWidth: 1,
    }));
    els.push(text(`${p}-head-label-${i + 1}`, x + 16, 116, label, {
      fontSize: 15,
      color: BURGUNDY,
    }));
  });
  const rows = [
    ['Draft project brief', 'Maya', 'In progress', '12 Mar'],
    ['Review design system', 'Arjun', 'To do', '15 Mar'],
    ['Build gallery page', 'Lena', 'In progress', '20 Mar'],
    ['Test permissions', 'Sam', 'Done', '22 Mar'],
    ['Prepare release notes', 'Maya', 'To do', '28 Mar'],
  ];
  rows.forEach((row, r) => {
    const y = 160 + r * 78;
    els.push(rect(`${p}-row-${r + 1}`, 60, y, 1080, 70, {
      fill: r % 2 === 0 ? WHITE : '#FAF6F2',
      stroke: LINE,
      strokeWidth: 1,
    }));
    row.forEach((value, c) => {
      els.push(text(`${p}-cell-${r + 1}-${c + 1}`, cols[c][1] + 16, y + 22, value, {
        fontSize: 14,
        color: c === 2 ? BURGUNDY : INK,
      }));
    });
  });
  return els;
}

function projectTimeline(p) {
  const els = [
    ...title(p, 'Project Timeline', 'Map dates and deliverables along a single timeline.'),
    curve(`${p}-line`, [[80, 280], [1140, 280]], { stroke: BURGUNDY, strokeWidth: 3 }),
  ];
  const steps = [
    ['Week 1', 'Kickoff & scope'],
    ['Week 2', 'Design review'],
    ['Week 4', 'Core build'],
    ['Week 6', 'Testing'],
    ['Week 8', 'Launch'],
  ];
  steps.forEach(([date, deliverable], i) => {
    const cx = 160 + i * 220;
    els.push(circle(`${p}-dot-${i + 1}`, cx, 280, 22, { fill: WHITE, stroke: BURGUNDY }));
    els.push(text(`${p}-date-${i + 1}`, cx - 32, 206, date, { fontSize: 16, color: BURGUNDY }));
    els.push(text(`${p}-del-${i + 1}`, cx - 70, 320, deliverable, { fontSize: 14, color: INK }));
    if (i === 0 || i === 2 || i === 4) {
      els.push(sticky(`${p}-note-${i + 1}`, cx - 70, 390, `Deliverable: ${deliverable}`, {
        tag: date,
        color: i === 4 ? STICKY_COLORS.sage : STICKY_COLORS.cream,
      }));
    }
  });
  return els;
}

function sprintPlanning(p) {
  const els = [
    ...title(p, 'Sprint Planning', 'Agree the sprint goal, capacity and stories for this sprint.'),
    rect(`${p}-goal-box`, 60, 100, 540, 86, { fill: STICKY_COLORS.cream, stroke: BURGUNDY }),
    text(`${p}-goal-label`, 78, 116, 'SPRINT GOAL', { fontSize: 12, color: STONE }),
    text(`${p}-goal`, 78, 142, 'Ship a working template gallery', { fontSize: 18, color: BURGUNDY }),
    rect(`${p}-capacity-box`, 620, 100, 230, 86, { fill: WHITE, stroke: LINE }),
    text(`${p}-capacity-label`, 638, 116, 'TEAM CAPACITY', { fontSize: 12, color: STONE }),
    text(`${p}-capacity`, 638, 142, '40 points', { fontSize: 18, color: INK }),
    rect(`${p}-dod-box`, 870, 100, 290, 200, { fill: STICKY_COLORS.rose, stroke: LINE }),
    text(`${p}-dod`, 888, 116, 'DEFINITION OF DONE\n• Reviewed by a teammate\n• Tests pass\n• Docs updated', {
      fontSize: 13,
      color: INK,
    }),
    text(`${p}-backlog-label`, 60, 226, 'SPRINT BACKLOG', { fontSize: 14, color: STONE }),
  ];
  const stories = [
    ['Story: Template data model (5 pts)', STICKY_COLORS.cream],
    ['Story: Gallery grid (8 pts)', STICKY_COLORS.white],
    ['Story: Preview modal (5 pts)', STICKY_COLORS.cream],
    ['Story: Use template (8 pts)', STICKY_COLORS.white],
    ['Story: Save as template (8 pts)', STICKY_COLORS.rose],
  ];
  stories.forEach(([label, color], i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    els.push(sticky(`${p}-story-${i + 1}`, 60 + col * 280, 270 + row * 190, label, {
      tag: 'Story',
      color,
    }));
  });
  return els;
}

function dailyStandup(p) {
  const els = [
    ...title(p, 'Daily Standup', 'Share progress, plans and blockers in 15 minutes.'),
  ];
  const columns = [
    ['Yesterday', ['Finished gallery layout', 'Reviewed pull request'], STICKY_COLORS.cream],
    ['Today', ['Connect template APIs', 'Pair on permissions'], STICKY_COLORS.rose],
    ['Blockers', ['Waiting for design review', 'Need test account'], STICKY_COLORS.stone],
  ];
  columns.forEach(([label, notes, color], col) => {
    const x = 60 + col * 380;
    els.push(rect(`${p}-col-${col + 1}`, x, 110, 350, 500, {
      fill: WHITE,
      stroke: LINE,
      dashed: true,
    }));
    els.push(text(`${p}-col-label-${col + 1}`, x + 18, 126, label, {
      fontSize: 18,
      color: BURGUNDY,
    }));
    notes.forEach((note, i) => {
      els.push(sticky(`${p}-note-${col + 1}-${i + 1}`, x + 47, 180 + i * 170, note, {
        tag: label,
        color,
      }));
    });
  });
  return els;
}

function sprintRetrospective(p) {
  const els = [
    ...title(p, 'Sprint Retrospective', 'Reflect on the sprint and agree on a few action items.'),
  ];
  const columns = [
    ['Went Well', ['Gallery preview felt fast', 'Good team pairing'], STICKY_COLORS.sage],
    ['To Improve', ['Estimate stories earlier', 'Clearer review notes'], STICKY_COLORS.cream],
    ['Action Items', ['Add a story template', 'Demo every Friday'], STICKY_COLORS.rose],
  ];
  columns.forEach(([label, notes, color], col) => {
    const x = 60 + col * 380;
    els.push(rect(`${p}-col-${col + 1}`, x, 110, 350, 500, {
      fill: WHITE,
      stroke: LINE,
      dashed: true,
    }));
    els.push(text(`${p}-col-label-${col + 1}`, x + 18, 126, label, {
      fontSize: 18,
      color: BURGUNDY,
    }));
    notes.forEach((note, i) => {
      els.push(sticky(`${p}-note-${col + 1}-${i + 1}`, x + 47, 180 + i * 170, note, {
        tag: col === 2 ? 'Action' : 'Retro',
        color,
      }));
    });
  });
  return els;
}

function userStoryMapping(p) {
  const els = [
    ...title(p, 'User Story Mapping', 'Arrange steps across the top and stories below each step.'),
  ];
  const steps = ['Sign up', 'Choose template', 'Edit board', 'Share & invite'];
  const stories = [
    ['Create account', 'Pick a template', 'Add sticky notes', 'Invite by email'],
    ['Verify email', 'Preview layout', 'Rename board', 'Set viewer role'],
  ];
  steps.forEach((step, col) => {
    const x = 60 + col * 280;
    els.push(rect(`${p}-step-${col + 1}`, x, 120, 260, 60, {
      fill: STICKY_COLORS.cream,
      stroke: BURGUNDY,
    }));
    els.push(text(`${p}-step-label-${col + 1}`, x + 16, 138, step, {
      fontSize: 16,
      color: BURGUNDY,
    }));
    stories.forEach((row, r) => {
      els.push(sticky(`${p}-story-${col + 1}-${r + 1}`, x + 2, 220 + r * 170, row[col], {
        tag: 'Story',
        color: r === 0 ? STICKY_COLORS.white : STICKY_COLORS.rose,
      }));
    });
  });
  return els;
}

function processFlowchart(p) {
  const els = [
    ...title(p, 'Process Flowchart', 'Map a request from start to finish.'),
    circle(`${p}-start`, 150, 190, 55, { fill: STICKY_COLORS.cream }),
    text(`${p}-start-label`, 124, 182, 'Start', { fontSize: 18, color: BURGUNDY }),
    rect(`${p}-step-1`, 320, 150, 230, 80, { fill: WHITE, stroke: BURGUNDY }),
    text(`${p}-step-1-label`, 344, 182, 'Receive request', { fontSize: 16, color: INK }),
    circle(`${p}-decision`, 720, 190, 72, { fill: STICKY_COLORS.rose }),
    text(`${p}-decision-label`, 674, 182, 'Approved?', { fontSize: 16, color: BURGUNDY }),
    rect(`${p}-step-2`, 860, 150, 240, 80, { fill: STICKY_COLORS.sage, stroke: BURGUNDY }),
    text(`${p}-step-2-label`, 884, 182, 'Ship order', { fontSize: 16, color: INK }),
    rect(`${p}-step-3`, 320, 390, 230, 80, { fill: STICKY_COLORS.stone, stroke: BURGUNDY }),
    text(`${p}-step-3-label`, 344, 422, 'Request changes', { fontSize: 16, color: INK }),
    circle(`${p}-end`, 900, 430, 55, { fill: STICKY_COLORS.cream }),
    text(`${p}-end-label`, 878, 422, 'End', { fontSize: 18, color: BURGUNDY }),
    curve(`${p}-arrow-1`, [[205, 190], [320, 190]]),
    curve(`${p}-arrow-2`, [[550, 190], [648, 190]]),
    curve(`${p}-arrow-3`, [[792, 190], [860, 190]]),
    curve(`${p}-arrow-4`, [[720, 262], [720, 430], [845, 430]]),
    curve(`${p}-arrow-5`, [[720, 262], [550, 430], [550, 430]]),
    curve(`${p}-arrow-6`, [[550, 430], [845, 452]]),
  ];
  els.push(text(`${p}-yes`, 806, 150, 'Yes', { fontSize: 13, color: STONE }));
  els.push(text(`${p}-no`, 700, 330, 'No', { fontSize: 13, color: STONE }));
  return els;
}

function decisionTree(p) {
  const els = [
    ...title(p, 'Decision Tree', 'Walk through a decision and its outcomes.'),
    rect(`${p}-root`, 440, 110, 320, 72, { fill: STICKY_COLORS.cream, stroke: BURGUNDY }),
    text(`${p}-root-label`, 470, 138, 'Should we build it?', { fontSize: 18, color: BURGUNDY }),
    rect(`${p}-yes`, 140, 290, 320, 72, { fill: STICKY_COLORS.sage, stroke: LINE }),
    text(`${p}-yes-label`, 174, 318, 'Yes: validate first', { fontSize: 16, color: INK }),
    rect(`${p}-no`, 740, 290, 320, 72, { fill: STICKY_COLORS.stone, stroke: LINE }),
    text(`${p}-no-label`, 774, 318, 'No: park the idea', { fontSize: 16, color: INK }),
    curve(`${p}-a1`, [[520, 182], [300, 290]]),
    curve(`${p}-a2`, [[680, 182], [900, 290]]),
  ];
  const leaves = [
    ['Prototype in 1 week', 70, STICKY_COLORS.white],
    ['Run user interviews', 330, STICKY_COLORS.white],
    ['Write it in backlog', 720, STICKY_COLORS.white],
    ['Revisit next quarter', 980, STICKY_COLORS.white],
  ];
  leaves.forEach(([label, x, color], i) => {
    els.push(rect(`${p}-leaf-${i + 1}`, x, 470, 240, 72, { fill: color, stroke: LINE }));
    els.push(text(`${p}-leaf-label-${i + 1}`, x + 16, 498, label, { fontSize: 14, color: INK }));
  });
  els.push(curve(`${p}-b1`, [[260, 362], [190, 470]]));
  els.push(curve(`${p}-b2`, [[340, 362], [450, 470]]));
  els.push(curve(`${p}-b3`, [[860, 362], [840, 470]]));
  els.push(curve(`${p}-b4`, [[940, 362], [1100, 470]]));
  return els;
}

function mindMap(p) {
  const els = [
    ...title(p, 'Mind Map', 'Start with one central idea and branch out.'),
    circle(`${p}-center`, 600, 360, 86, { fill: STICKY_COLORS.cream, stroke: BURGUNDY }),
    text(`${p}-center-label`, 540, 352, 'Product Idea', { fontSize: 20, color: BURGUNDY }),
  ];
  const branches = [
    ['Users', 'Who is it for?', 60, 130, STICKY_COLORS.rose],
    ['Features', 'What does it do?', 880, 130, STICKY_COLORS.cream],
    ['Pricing', 'How do we charge?', 60, 470, STICKY_COLORS.blush],
    ['Channels', 'How do we reach them?', 880, 470, STICKY_COLORS.stone],
    ['Team', 'Who builds it?', 470, 610, STICKY_COLORS.sage],
  ];
  branches.forEach(([label, prompt, x, y, color], i) => {
    els.push(sticky(`${p}-branch-${i + 1}`, x, y, `${label}: ${prompt}`, {
      tag: label,
      color,
    }));
    els.push(curve(`${p}-line-${i + 1}`, [[600, 360], [x + 128, y + 80]], {
      stroke: STONE,
      strokeWidth: 1.5,
      arrow: false,
    }));
  });
  return els;
}

function goalMindMap(p) {
  const els = [
    ...title(p, 'Goal Mind Map', 'Break one big goal into clear focus areas.'),
    circle(`${p}-center`, 600, 360, 82, { fill: STICKY_COLORS.cream, stroke: BURGUNDY }),
    text(`${p}-center-label`, 544, 352, '2027 Goals', { fontSize: 20, color: BURGUNDY }),
  ];
  const nodes = [
    ['Career', 240, 170, 'Lead one big project', STICKY_COLORS.rose],
    ['Health', 930, 170, 'Exercise three times a week', STICKY_COLORS.sage],
    ['Learning', 240, 540, 'Finish a design course', STICKY_COLORS.cream],
    ['Finance', 930, 540, 'Build a six-month fund', STICKY_COLORS.stone],
  ];
  nodes.forEach(([label, cx, cy, action, color], i) => {
    els.push(circle(`${p}-node-${i + 1}`, cx, cy, 55, { fill: WHITE, stroke: BURGUNDY }));
    els.push(text(`${p}-node-label-${i + 1}`, cx - 28, cy - 10, label, {
      fontSize: 15,
      color: BURGUNDY,
    }));
    els.push(sticky(`${p}-action-${i + 1}`, cx - 128, cy + 85, action, {
      tag: 'Action',
      color,
    }));
    els.push(curve(`${p}-link-${i + 1}`, [[600, 360], [cx, cy]], {
      stroke: STONE,
      strokeWidth: 1.5,
      arrow: false,
    }));
  });
  return els;
}

function userJourneyMap(p) {
  const els = [
    ...title(p, 'User Journey Map', 'Map each stage of the experience across actions, feelings and pain points.'),
    text(`${p}-row-actions`, 50, 176, 'Actions', { fontSize: 14, color: BURGUNDY }),
    text(`${p}-row-feelings`, 50, 326, 'Feelings', { fontSize: 14, color: BURGUNDY }),
    text(`${p}-row-pains`, 50, 476, 'Pain points', { fontSize: 14, color: BURGUNDY }),
    rect(`${p}-lane-actions`, 190, 150, 980, 110, { fill: WHITE, stroke: LINE, strokeWidth: 1 }),
    rect(`${p}-lane-feelings`, 190, 300, 980, 110, { fill: STICKY_COLORS.cream, stroke: LINE, strokeWidth: 1 }),
    rect(`${p}-lane-pains`, 190, 450, 980, 130, { fill: STICKY_COLORS.rose, stroke: LINE, strokeWidth: 1 }),
  ];
  const stages = ['Discover', 'Evaluate', 'Sign up', 'First use', 'Return'];
  const actions = ['Sees a shared board', 'Compares tools', 'Creates account', 'Picks a template', 'Invites team'];
  const feelings = ['Curious', 'Cautious', 'Hopeful', 'Delighted', 'Confident'];
  const pains = ['Unclear pricing', 'Too many options', 'Long signup form', 'Empty canvas', 'Hard to find boards'];
  stages.forEach((stage, i) => {
    const x = 190 + i * 196;
    els.push(rect(`${p}-head-${i + 1}`, x + 4, 96, 188, 46, {
      fill: STICKY_COLORS.cream,
      stroke: LINE,
      strokeWidth: 1,
    }));
    els.push(text(`${p}-stage-${i + 1}`, x + 18, 110, stage, { fontSize: 15, color: BURGUNDY }));
    els.push(text(`${p}-action-${i + 1}`, x + 14, 196, actions[i], { fontSize: 12, color: INK }));
    els.push(text(`${p}-feeling-${i + 1}`, x + 14, 356, feelings[i], { fontSize: 12, color: INK }));
    els.push(text(`${p}-pain-${i + 1}`, x + 14, 506, pains[i], { fontSize: 12, color: INK }));
  });
  els.push(curve(`${p}-emotion`, [[260, 380], [450, 370], [650, 360], [850, 345], [1040, 330]], {
    stroke: ROSE,
    strokeWidth: 2.5,
    arrow: false,
  }));
  return els;
}

function userFlow(p) {
  const els = [
    ...title(p, 'User Flow', 'Map the screens a user sees and the decisions between them.'),
    circle(`${p}-start`, 120, 240, 46, { fill: STICKY_COLORS.cream }),
    text(`${p}-start-label`, 96, 232, 'Start', { fontSize: 16, color: BURGUNDY }),
    rect(`${p}-landing`, 230, 200, 210, 80, { fill: WHITE, stroke: BURGUNDY }),
    text(`${p}-landing-label`, 254, 232, 'Landing page', { fontSize: 15, color: INK }),
    rect(`${p}-signup`, 500, 200, 210, 80, { fill: WHITE, stroke: BURGUNDY }),
    text(`${p}-signup-label`, 540, 232, 'Sign up', { fontSize: 15, color: INK }),
    circle(`${p}-decision`, 810, 240, 58, { fill: STICKY_COLORS.rose }),
    text(`${p}-decision-label`, 770, 232, 'Success?', { fontSize: 15, color: BURGUNDY }),
    rect(`${p}-dashboard`, 930, 130, 230, 80, { fill: STICKY_COLORS.sage, stroke: BURGUNDY }),
    text(`${p}-dashboard-label`, 950, 162, 'Dashboard', { fontSize: 15, color: INK }),
    rect(`${p}-error`, 900, 370, 260, 80, { fill: STICKY_COLORS.stone, stroke: BURGUNDY }),
    text(`${p}-error-label`, 922, 402, 'Show error message', { fontSize: 15, color: INK }),
    curve(`${p}-a1`, [[166, 240], [230, 240]]),
    curve(`${p}-a2`, [[440, 240], [500, 240]]),
    curve(`${p}-a3`, [[710, 240], [752, 240]]),
    curve(`${p}-a4`, [[842, 180], [930, 170]]),
    curve(`${p}-a5`, [[810, 298], [900, 410]]),
    curve(`${p}-a6`, [[1030, 370], [1030, 310], [620, 310], [620, 280]]),
  ];
  els.push(text(`${p}-yes`, 870, 130, 'Yes', { fontSize: 13, color: STONE }));
  els.push(text(`${p}-no`, 820, 340, 'No', { fontSize: 13, color: STONE }));
  return els;
}

function websiteWireframe(p) {
  const els = [
    ...title(p, 'Website Wireframe', 'Sketch the layout of a landing page.'),
    rect(`${p}-frame`, 60, 100, 1080, 560, { fill: WHITE, stroke: STONE, strokeWidth: 2 }),
    rect(`${p}-bar`, 60, 100, 1080, 50, { fill: STICKY_COLORS.cream, stroke: LINE, strokeWidth: 1 }),
    circle(`${p}-dot-1`, 90, 125, 6, { fill: ROSE, stroke: ROSE }),
    circle(`${p}-dot-2`, 112, 125, 6, { fill: STICKY_COLORS.sand, stroke: STONE }),
    circle(`${p}-dot-3`, 134, 125, 6, { fill: STICKY_COLORS.sage, stroke: STONE }),
    text(`${p}-logo`, 170, 118, 'BRAND', { fontSize: 14, color: BURGUNDY }),
    text(`${p}-nav`, 860, 118, 'Home   Features   Pricing', { fontSize: 12, color: STONE }),
    rect(`${p}-hero`, 100, 180, 470, 230, { fill: STICKY_COLORS.rose, stroke: LINE }),
    text(`${p}-headline`, 128, 212, 'Headline goes here', { fontSize: 26, color: INK }),
    text(`${p}-sub`, 128, 260, 'A short supporting line about the product.', { fontSize: 14, color: STONE }),
    rect(`${p}-cta`, 128, 310, 170, 48, { fill: BURGUNDY, stroke: BURGUNDY }),
    text(`${p}-cta-label`, 156, 322, 'Get started', { fontSize: 15, color: WHITE }),
    rect(`${p}-image`, 620, 180, 480, 230, { fill: STICKY_COLORS.cream, stroke: LINE, dashed: true }),
    text(`${p}-image-label`, 800, 290, 'Image / video', { fontSize: 16, color: STONE }),
  ];
  const cards = [
    ['Feature one', 'Short benefit statement'],
    ['Feature two', 'Short benefit statement'],
    ['Feature three', 'Short benefit statement'],
  ];
  cards.forEach(([head, copy], i) => {
    const x = 100 + i * 360;
    els.push(rect(`${p}-card-${i + 1}`, x, 450, 320, 160, { fill: WHITE, stroke: LINE }));
    els.push(text(`${p}-card-head-${i + 1}`, x + 20, 480, head, { fontSize: 18, color: BURGUNDY }));
    els.push(text(`${p}-card-copy-${i + 1}`, x + 20, 522, copy, { fontSize: 14, color: STONE }));
  });
  return els;
}

function appWireframe(p) {
  const els = [
    ...title(p, 'App Wireframe', 'Sketch the main screens of a mobile app.'),
    rect(`${p}-phone`, 440, 90, 360, 610, { fill: WHITE, stroke: INK, strokeWidth: 3 }),
    text(`${p}-status`, 470, 112, '9:41', { fontSize: 13, color: INK }),
    rect(`${p}-header`, 466, 150, 308, 64, { fill: STICKY_COLORS.cream, stroke: LINE }),
    text(`${p}-header-label`, 486, 172, 'App title', { fontSize: 18, color: BURGUNDY }),
    rect(`${p}-nav`, 466, 596, 308, 68, { fill: STICKY_COLORS.cream, stroke: LINE }),
  ];
  for (let i = 0; i < 3; i += 1) {
    els.push(rect(`${p}-card-${i + 1}`, 466, 236 + i * 100, 308, 82, {
      fill: WHITE,
      stroke: LINE,
      dashed: true,
    }));
    els.push(text(`${p}-card-label-${i + 1}`, 486, 262 + i * 100, `List item ${i + 1}`, {
      fontSize: 15,
      color: INK,
    }));
    els.push(text(`${p}-card-sub-${i + 1}`, 486, 288 + i * 100, 'Short supporting text', {
      fontSize: 12,
      color: STONE,
    }));
  }
  [520, 600, 680, 740].forEach((x, i) => {
    els.push(circle(`${p}-tab-${i + 1}`, x, 630, 13, {
      fill: i === 0 ? BURGUNDY : WHITE,
      stroke: BURGUNDY,
    }));
  });
  return els;
}

function swotAnalysis(p) {
  const els = [
    ...title(p, 'SWOT Analysis', 'List strengths, weaknesses, opportunities and threats.'),
  ];
  const quads = [
    ['Strengths', 60, 110, STICKY_COLORS.sage, 'Fast real-time canvas'],
    ['Weaknesses', 600, 110, STICKY_COLORS.rose, 'Small template library'],
    ['Opportunities', 60, 380, STICKY_COLORS.cream, 'Remote team workshops'],
    ['Threats', 600, 380, STICKY_COLORS.stone, 'Free whiteboard tools'],
  ];
  quads.forEach(([label, x, y, color, note], i) => {
    els.push(rect(`${p}-quad-${i + 1}`, x, y, 520, 240, {
      fill: color,
      stroke: LINE,
      strokeWidth: 1.5,
    }));
    els.push(text(`${p}-label-${i + 1}`, x + 20, y + 18, label, {
      fontSize: 18,
      color: BURGUNDY,
    }));
    els.push(sticky(`${p}-note-${i + 1}`, x + 20, y + 65, note, {
      tag: label,
      color: WHITE,
    }));
  });
  return els;
}

function businessModelCanvas(p) {
  const els = [
    ...title(p, 'Business Model Canvas', 'Describe how the business creates, delivers and captures value.'),
  ];
  const boxes = [
    ['Key Partners', 60, 90, 180, 390],
    ['Key Activities', 250, 90, 170, 185],
    ['Key Resources', 250, 285, 170, 195],
    ['Value Propositions', 430, 90, 210, 390],
    ['Customer Relationships', 650, 90, 170, 185],
    ['Channels', 650, 285, 170, 195],
    ['Customer Segments', 830, 90, 280, 390],
    ['Cost Structure', 60, 495, 520, 130],
    ['Revenue Streams', 590, 495, 520, 130],
  ];
  boxes.forEach(([label, x, y, w, h], i) => {
    els.push(rect(`${p}-box-${i + 1}`, x, y, w, h, {
      fill: i === 3 ? STICKY_COLORS.rose : i % 2 === 0 ? STICKY_COLORS.cream : WHITE,
      stroke: LINE,
      strokeWidth: 1.5,
    }));
    els.push(text(`${p}-label-${i + 1}`, x + 12, y + 14, label, {
      fontSize: 13,
      color: BURGUNDY,
    }));
  });
  els.push(text(`${p}-vp-sample`, 446, 130, 'Ready-made templates\nfor fast workshops', {
    fontSize: 14,
    color: INK,
  }));
  els.push(text(`${p}-cs-sample`, 72, 540, 'Team subscriptions · Education plans', {
    fontSize: 13,
    color: STONE,
  }));
  els.push(text(`${p}-rs-sample`, 602, 540, 'Monthly plans · Annual billing', {
    fontSize: 13,
    color: STONE,
  }));
  return els;
}

function strategicPlanning(p) {
  const els = [
    ...title(p, 'Strategic Planning', 'Set the vision, goals and actions for the next quarter.'),
    rect(`${p}-vision`, 60, 100, 1080, 80, { fill: STICKY_COLORS.cream, stroke: BURGUNDY }),
    text(`${p}-vision-label`, 80, 114, 'VISION', { fontSize: 12, color: STONE }),
    text(`${p}-vision-text`, 80, 140, 'Make whiteboard workshops fast and simple for every team', {
      fontSize: 18,
      color: BURGUNDY,
    }),
  ];
  const goals = [
    ['Goal 1: Launch templates', 'Ship 30 ready-made templates', STICKY_COLORS.rose],
    ['Goal 2: Grow teams', 'Reach 500 active teams', STICKY_COLORS.cream],
    ['Goal 3: Improve retention', 'Raise week-4 return rate', STICKY_COLORS.blush],
  ];
  goals.forEach(([head, note, color], i) => {
    const x = 60 + i * 366;
    els.push(rect(`${p}-goal-${i + 1}`, x, 210, 348, 220, {
      fill: WHITE,
      stroke: LINE,
      dashed: true,
    }));
    els.push(text(`${p}-goal-head-${i + 1}`, x + 18, 226, head, {
      fontSize: 16,
      color: BURGUNDY,
    }));
    els.push(sticky(`${p}-goal-note-${i + 1}`, x + 46, 264, note, { tag: 'Goal', color }));
    els.push(rect(`${p}-action-${i + 1}`, x, 450, 348, 140, {
      fill: STICKY_COLORS.cream,
      stroke: LINE,
    }));
    els.push(text(`${p}-action-label-${i + 1}`, x + 18, 470, 'Action steps', {
      fontSize: 14,
      color: BURGUNDY,
    }));
    els.push(text(`${p}-action-text-${i + 1}`, x + 18, 506, '• Owner: Team\n• Deadline: End of quarter', {
      fontSize: 13,
      color: INK,
    }));
  });
  return els;
}

function lessonPlan(p) {
  const els = [
    ...title(p, 'Lesson Plan', 'Plan objectives, activities and assessment for one lesson.'),
  ];
  const headers = [
    ['Topic', 'Introduction to fractions', 60],
    ['Grade', 'Grade 5', 440],
    ['Duration', '45 minutes', 820],
  ];
  headers.forEach(([label, value, x], i) => {
    els.push(rect(`${p}-info-${i + 1}`, x, 100, 360, 76, {
      fill: STICKY_COLORS.cream,
      stroke: LINE,
    }));
    els.push(text(`${p}-info-label-${i + 1}`, x + 16, 114, label, { fontSize: 12, color: STONE }));
    els.push(text(`${p}-info-value-${i + 1}`, x + 16, 140, value, { fontSize: 16, color: BURGUNDY }));
  });
  const cols = [
    ['Objectives', ['Understand equal parts', 'Compare simple fractions'], STICKY_COLORS.sage],
    ['Activities', ['Pizza paper folding', 'Fraction matching game'], STICKY_COLORS.rose],
    ['Assessment', ['Exit ticket question', 'Quick quiz'], STICKY_COLORS.cream],
  ];
  cols.forEach(([label, notes, color], col) => {
    const x = 60 + col * 380;
    els.push(rect(`${p}-col-${col + 1}`, x, 200, 360, 450, {
      fill: WHITE,
      stroke: LINE,
      dashed: true,
    }));
    els.push(text(`${p}-col-label-${col + 1}`, x + 18, 216, label, {
      fontSize: 18,
      color: BURGUNDY,
    }));
    notes.forEach((note, i) => {
      els.push(sticky(`${p}-note-${col + 1}-${i + 1}`, x + 52, 260 + i * 180, note, {
        tag: label,
        color,
      }));
    });
  });
  return els;
}

function studyPlanner(p) {
  const els = [
    ...title(p, 'Study Planner', 'Plan what to study for each day of the week.'),
  ];
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const plan = [
    ['Algebra', 'Read notes'],
    ['History', 'Flashcards'],
    ['Biology', 'Diagram'],
    ['Algebra', 'Practice'],
    ['English', 'Essay plan'],
    ['Review', 'Mock test'],
    ['Rest', 'Light review'],
  ];
  days.forEach((day, i) => {
    const x = 60 + i * 158;
    els.push(text(`${p}-day-${i + 1}`, x + 34, 96, day, { fontSize: 16, color: BURGUNDY }));
    els.push(rect(`${p}-col-${i + 1}`, x, 120, 148, 440, {
      fill: WHITE,
      stroke: LINE,
      dashed: true,
    }));
    plan[i].forEach((item, j) => {
      els.push(text(`${p}-item-${i + 1}-${j + 1}`, x + 12, 160 + j * 60, item, {
        fontSize: 12,
        color: INK,
      }));
    });
  });
  els.push(rect(`${p}-priority`, 60, 585, 1080, 80, {
    fill: STICKY_COLORS.cream,
    stroke: LINE,
  }));
  els.push(text(`${p}-priority-label`, 80, 604, 'TOP PRIORITIES', { fontSize: 12, color: STONE }));
  els.push(text(`${p}-priority-text`, 80, 630, '1. Finish chapter 4  2. Practice maths  3. Review flashcards', {
    fontSize: 15,
    color: BURGUNDY,
  }));
  return els;
}

function teamCharter(p) {
  const els = [
    ...title(p, 'Team Charter', 'Agree how the team works together.'),
  ];
  const sections = [
    ['Purpose', ['Ship simple tools', 'Help teams decide'], 60, 100, STICKY_COLORS.cream],
    ['Roles', ['Owner: Priya', 'Design: Leo'], 600, 100, STICKY_COLORS.rose],
    ['Norms', ['Be on time', 'Ask early'], 60, 380, STICKY_COLORS.blush],
    ['Decisions', ['Write it down', 'Review weekly'], 600, 380, STICKY_COLORS.stone],
  ];
  sections.forEach(([label, notes, x, y, color], i) => {
    els.push(rect(`${p}-section-${i + 1}`, x, y, 520, 250, {
      fill: WHITE,
      stroke: LINE,
      dashed: true,
    }));
    els.push(text(`${p}-label-${i + 1}`, x + 18, y + 16, label, {
      fontSize: 18,
      color: BURGUNDY,
    }));
    notes.forEach((note, j) => {
      els.push(sticky(`${p}-note-${i + 1}-${j + 1}`, x + 8 + j * 254, y + 65, note, {
        tag: label,
        color,
      }));
    });
  });
  return els;
}

function meetingNotes(p) {
  const els = [
    ...title(p, 'Meeting Notes', 'Capture attendees, agenda, notes and action items.'),
    rect(`${p}-attendees`, 60, 100, 340, 540, {
      fill: STICKY_COLORS.cream,
      stroke: LINE,
    }),
    text(`${p}-attendees-label`, 80, 118, 'ATTENDEES', { fontSize: 13, color: BURGUNDY }),
    text(`${p}-attendees-names`, 80, 154, '• Priya (lead)\n• Leo (design)\n• Sam (engineering)\n• Maya (product)', {
      fontSize: 14,
      color: INK,
    }),
    rect(`${p}-agenda`, 430, 100, 710, 150, { fill: WHITE, stroke: LINE }),
    text(`${p}-agenda-label`, 450, 118, 'AGENDA', { fontSize: 13, color: BURGUNDY }),
    text(`${p}-agenda-text`, 450, 150, '1. Review template gallery\n2. Agree launch date\n3. Assign owners', {
      fontSize: 14,
      color: INK,
    }),
    rect(`${p}-notes`, 430, 270, 710, 170, { fill: WHITE, stroke: LINE, dashed: true }),
    text(`${p}-notes-label`, 450, 288, 'NOTES', { fontSize: 13, color: BURGUNDY }),
    text(`${p}-notes-text`, 450, 320, 'Write key points and decisions here...', {
      fontSize: 14,
      color: STONE,
    }),
    rect(`${p}-actions`, 430, 460, 710, 180, { fill: STICKY_COLORS.rose, stroke: LINE }),
    text(`${p}-actions-label`, 450, 478, 'ACTION ITEMS', { fontSize: 13, color: BURGUNDY }),
  ];
  const actions = ['Leo: finalize template previews', 'Sam: test sharing permissions'];
  actions.forEach((action, i) => {
    els.push(sticky(`${p}-action-${i + 1}`, 446 + i * 280, 506, action, {
      tag: 'Action',
      color: STICKY_COLORS.white,
    }));
  });
  return els;
}

function weeklyPlanner(p) {
  const els = [
    ...title(p, 'Weekly Planner', 'Plan the week and keep your top priorities visible.'),
  ];
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const tasks = [
    ['Deep work', 'Team sync'],
    ['Client call', 'Write report'],
    ['Design review', 'Gym'],
    ['Deep work', 'Planning'],
    ['Demo day', 'Review week'],
    ['Family time', 'Walk'],
    ['Rest', 'Read'],
  ];
  days.forEach((day, i) => {
    const x = 60 + i * 158;
    els.push(text(`${p}-day-${i + 1}`, x + 34, 96, day, { fontSize: 16, color: BURGUNDY }));
    els.push(rect(`${p}-col-${i + 1}`, x, 120, 148, 360, {
      fill: WHITE,
      stroke: LINE,
      dashed: true,
    }));
    tasks[i].forEach((task, j) => {
      els.push(text(`${p}-task-${i + 1}-${j + 1}`, x + 12, 165 + j * 70, task, {
        fontSize: 12,
        color: INK,
      }));
    });
  });
  els.push(rect(`${p}-priorities`, 60, 505, 1080, 130, {
    fill: STICKY_COLORS.cream,
    stroke: BURGUNDY,
  }));
  els.push(text(`${p}-priorities-label`, 80, 522, 'TOP 3 PRIORITIES', { fontSize: 13, color: BURGUNDY }));
  els.push(text(`${p}-priorities-text`, 80, 556, '1. Finish the template gallery\n2. Plan the team workshop\n3. Book two deep-work blocks', {
    fontSize: 15,
    color: INK,
  }));
  return els;
}

function goalSetting(p) {
  const els = [
    ...title(p, 'SMART Goal Setting', 'Turn a goal into a clear, achievable plan.'),
  ];
  const boxes = [
    ['S · Specific', 'What exactly will you do?', 60, 110, STICKY_COLORS.cream],
    ['M · Measurable', 'How will you track progress?', 440, 110, STICKY_COLORS.rose],
    ['A · Achievable', 'What makes it possible?', 820, 110, STICKY_COLORS.blush],
    ['R · Relevant', 'Why does this goal matter?', 250, 410, STICKY_COLORS.stone],
    ['T · Time-bound', 'When is the deadline?', 720, 410, STICKY_COLORS.sage],
  ];
  boxes.forEach(([label, prompt, x, y, color], i) => {
    els.push(rect(`${p}-box-${i + 1}`, x, y, 340, 250, {
      fill: WHITE,
      stroke: LINE,
      dashed: true,
    }));
    els.push(text(`${p}-label-${i + 1}`, x + 18, y + 16, label, {
      fontSize: 16,
      color: BURGUNDY,
    }));
    els.push(sticky(`${p}-note-${i + 1}`, x + 42, y + 75, prompt, {
      tag: label.split(' · ')[0],
      color,
    }));
  });
  return els;
}

function habitTracker(p) {
  const els = [
    ...title(p, 'Habit Tracker', 'Tick each circle when you complete a habit.'),
    text(`${p}-habit-head`, 80, 100, 'HABIT', { fontSize: 13, color: STONE }),
  ];
  const days = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  days.forEach((day, i) => {
    els.push(text(`${p}-day-${i + 1}`, 410 + i * 84, 100, day, { fontSize: 13, color: STONE }));
  });
  const habits = ['Drink 8 glasses of water', 'Walk 30 minutes', 'Read 10 pages', 'Sleep before 11 pm', 'Journal'];
  habits.forEach((habit, row) => {
    const y = 140 + row * 90;
    els.push(rect(`${p}-row-${row + 1}`, 60, y, 1080, 72, {
      fill: row % 2 === 0 ? WHITE : '#FAF6F2',
      stroke: LINE,
      strokeWidth: 1,
    }));
    els.push(text(`${p}-habit-${row + 1}`, 80, y + 24, habit, { fontSize: 15, color: INK }));
    days.forEach((_, col) => {
      els.push(circle(`${p}-tick-${row + 1}-${col + 1}`, 420 + col * 84, y + 36, 16, {
        fill: WHITE,
        stroke: BURGUNDY,
        strokeWidth: 1.5,
      }));
    });
  });
  return els;
}

const definitions = [
  {
    slug: 'brainstorming-board',
    name: 'Brainstorming Board',
    description: 'Capture ideas around one central topic with space for quick sticky notes.',
    category: 'brainstorming',
    keywords: ['ideas', 'sticky notes', 'brainstorm'],
    featured: true,
    popular: true,
    gridType: 'dots',
    build: brainstormingBoard,
  },
  {
    slug: 'crazy-8s',
    name: 'Crazy 8s',
    description: 'Eight quick sketch boxes to generate many ideas in a short time.',
    category: 'brainstorming',
    keywords: ['sketch', 'ideation', 'eight ideas'],
    popular: true,
    gridType: 'dots',
    build: crazy8s,
  },
  {
    slug: 'idea-prioritisation',
    name: 'Idea Prioritisation',
    description: 'Place ideas on an impact and effort matrix to find quick wins.',
    category: 'brainstorming',
    keywords: ['matrix', 'impact', 'effort', 'priority'],
    gridType: 'dots',
    build: ideaPrioritisation,
  },
  {
    slug: 'affinity-mapping',
    name: 'Affinity Mapping',
    description: 'Group observations into themes and give each cluster a clear name.',
    category: 'brainstorming',
    keywords: ['themes', 'cluster', 'research', 'notes'],
    gridType: 'dots',
    build: affinityMapping,
  },
  {
    slug: 'kanban-board',
    name: 'Kanban Board',
    description: 'Track tasks across Backlog, To Do, In Progress and Done columns.',
    category: 'project-management',
    keywords: ['tasks', 'workflow', 'board'],
    featured: true,
    popular: true,
    gridType: 'dots',
    build: kanbanBoard,
  },
  {
    slug: 'project-roadmap',
    name: 'Project Roadmap',
    description: 'Show quarterly milestones and key results along a timeline.',
    category: 'project-management',
    keywords: ['roadmap', 'milestones', 'quarters', 'plan'],
    featured: true,
    gridType: 'lines',
    build: projectRoadmap,
  },
  {
    slug: 'task-tracker',
    name: 'Task Tracker',
    description: 'A simple table to track task, owner, status and due date.',
    category: 'project-management',
    keywords: ['table', 'owner', 'status', 'due date'],
    gridType: 'dots',
    build: taskTracker,
  },
  {
    slug: 'project-timeline',
    name: 'Project Timeline',
    description: 'Map dates and deliverables on one clear horizontal timeline.',
    category: 'project-management',
    keywords: ['timeline', 'dates', 'deliverables', 'schedule'],
    gridType: 'dots',
    build: projectTimeline,
  },
  {
    slug: 'sprint-planning',
    name: 'Sprint Planning',
    description: 'Set the sprint goal, team capacity, backlog stories and definition of done.',
    category: 'agile-scrum',
    keywords: ['sprint', 'story points', 'capacity', 'agile'],
    featured: true,
    gridType: 'dots',
    build: sprintPlanning,
  },
  {
    slug: 'daily-standup',
    name: 'Daily Standup',
    description: 'Share yesterday, today and blockers in a quick daily sync.',
    category: 'agile-scrum',
    keywords: ['standup', 'daily', 'blockers', 'sync'],
    popular: true,
    gridType: 'dots',
    build: dailyStandup,
  },
  {
    slug: 'sprint-retrospective',
    name: 'Sprint Retrospective',
    description: 'Reflect on what went well, what to improve and agree on action items.',
    category: 'agile-scrum',
    keywords: ['retro', 'retrospective', 'improve', 'actions'],
    featured: true,
    popular: true,
    gridType: 'dots',
    build: sprintRetrospective,
  },
  {
    slug: 'user-story-mapping',
    name: 'User Story Mapping',
    description: 'Arrange user steps across the top and stories below each step.',
    category: 'agile-scrum',
    keywords: ['stories', 'backbone', 'agile', 'mapping'],
    gridType: 'dots',
    build: userStoryMapping,
  },
  {
    slug: 'process-flowchart',
    name: 'Process Flowchart',
    description: 'Map a request from start to decision, action and end.',
    category: 'flowcharts',
    keywords: ['process', 'flowchart', 'decision', 'arrows'],
    featured: true,
    gridType: 'dots',
    build: processFlowchart,
  },
  {
    slug: 'decision-tree',
    name: 'Decision Tree',
    description: 'Walk through a decision, its branches and possible outcomes.',
    category: 'flowcharts',
    keywords: ['decision', 'tree', 'outcomes', 'flow'],
    gridType: 'dots',
    build: decisionTree,
  },
  {
    slug: 'mind-map',
    name: 'Mind Map',
    description: 'Branch out from one central idea into users, features, pricing and more.',
    category: 'mind-mapping',
    keywords: ['mind map', 'branches', 'ideas', 'topic'],
    featured: true,
    popular: true,
    gridType: 'dots',
    build: mindMap,
  },
  {
    slug: 'goal-mind-map',
    name: 'Goal Mind Map',
    description: 'Break one big goal into career, health, learning and finance actions.',
    category: 'mind-mapping',
    keywords: ['goals', 'mind map', 'focus areas', 'actions'],
    gridType: 'dots',
    build: goalMindMap,
  },
  {
    slug: 'user-journey-map',
    name: 'User Journey Map',
    description: 'Map actions, feelings and pain points for each stage of the user experience.',
    category: 'ux-ui',
    keywords: ['journey', 'ux', 'stages', 'emotion'],
    featured: true,
    gridType: 'dots',
    build: userJourneyMap,
  },
  {
    slug: 'user-flow',
    name: 'User Flow',
    description: 'Show screens, decisions and error paths in a simple app flow.',
    category: 'ux-ui',
    keywords: ['flow', 'screens', 'ux', 'app'],
    popular: true,
    gridType: 'dots',
    build: userFlow,
  },
  {
    slug: 'website-wireframe',
    name: 'Website Wireframe',
    description: 'Sketch a landing page with nav, hero, call to action and feature cards.',
    category: 'wireframing',
    keywords: ['website', 'wireframe', 'landing page', 'layout'],
    featured: true,
    gridType: 'none',
    build: websiteWireframe,
  },
  {
    slug: 'app-wireframe',
    name: 'App Wireframe',
    description: 'Sketch a mobile app screen with header, list cards and bottom tabs.',
    category: 'wireframing',
    keywords: ['mobile', 'app', 'wireframe', 'screen'],
    gridType: 'none',
    build: appWireframe,
  },
  {
    slug: 'swot-analysis',
    name: 'SWOT Analysis',
    description: 'List strengths, weaknesses, opportunities and threats in four clear boxes.',
    category: 'business-strategy',
    keywords: ['swot', 'strategy', 'strengths', 'threats'],
    featured: true,
    popular: true,
    gridType: 'dots',
    build: swotAnalysis,
  },
  {
    slug: 'business-model-canvas',
    name: 'Business Model Canvas',
    description: 'Describe partners, activities, value, customers, cost and revenue in one canvas.',
    category: 'business-strategy',
    keywords: ['business model', 'canvas', 'revenue', 'partners'],
    featured: true,
    gridType: 'lines',
    build: businessModelCanvas,
  },
  {
    slug: 'strategic-planning',
    name: 'Strategic Planning',
    description: 'Set a vision, three goals and the action steps to reach them.',
    category: 'business-strategy',
    keywords: ['strategy', 'vision', 'goals', 'plan'],
    gridType: 'dots',
    build: strategicPlanning,
  },
  {
    slug: 'lesson-plan',
    name: 'Lesson Plan',
    description: 'Plan topic, objectives, activities and assessment for one lesson.',
    category: 'education',
    keywords: ['lesson', 'teaching', 'class', 'objectives'],
    gridType: 'dots',
    build: lessonPlan,
  },
  {
    slug: 'study-planner',
    name: 'Study Planner',
    description: 'Plan study tasks for each day of the week and keep top priorities in view.',
    category: 'education',
    keywords: ['study', 'school', 'week', 'planner'],
    gridType: 'dots',
    build: studyPlanner,
  },
  {
    slug: 'team-charter',
    name: 'Team Charter',
    description: 'Agree on purpose, roles, norms and decision rules as a team.',
    category: 'team-collaboration',
    keywords: ['team', 'charter', 'roles', 'norms'],
    gridType: 'dots',
    build: teamCharter,
  },
  {
    slug: 'meeting-notes',
    name: 'Meeting Notes',
    description: 'Capture attendees, agenda, notes and action items in one clear layout.',
    category: 'team-collaboration',
    keywords: ['meeting', 'agenda', 'notes', 'actions'],
    popular: true,
    gridType: 'dots',
    build: meetingNotes,
  },
  {
    slug: 'weekly-planner',
    name: 'Weekly Planner',
    description: 'Plan the week day by day and keep your top three priorities visible.',
    category: 'personal-planning',
    keywords: ['weekly', 'planner', 'schedule', 'priorities'],
    popular: true,
    gridType: 'dots',
    build: weeklyPlanner,
  },
  {
    slug: 'goal-setting',
    name: 'SMART Goal Setting',
    description: 'Turn a goal into a plan with specific, measurable and time-bound steps.',
    category: 'personal-planning',
    keywords: ['smart', 'goals', 'plan', 'personal'],
    gridType: 'dots',
    build: goalSetting,
  },
  {
    slug: 'habit-tracker',
    name: 'Habit Tracker',
    description: 'Track daily habits across the week with a simple circle grid.',
    category: 'personal-planning',
    keywords: ['habits', 'tracker', 'daily', 'routine'],
    gridType: 'dots',
    build: habitTracker,
  },
];

export const SYSTEM_TEMPLATES = definitions.map((def) => {
  const { build, ...meta } = def;
  const elements = build(`sys-${def.slug}`);
  return {
    ...meta,
    background: '#ffffff',
    elements: elements.map((el, index) => ({
      elementId: el.id,
      type: el.type,
      data: el,
      zIndex: index,
    })),
  };
});

export default SYSTEM_TEMPLATES;
