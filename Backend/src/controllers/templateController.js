import mongoose from 'mongoose';
import { v4 as uuidv4 } from 'uuid';
import { Template, TEMPLATE_CATEGORIES } from '../models/Template.js';
import { Room } from '../models/Room.js';
import { User } from '../models/User.js';
import { BoardElement } from '../models/BoardElement.js';
import { SYSTEM_TEMPLATES } from '../data/systemTemplates.js';
import {
  memoryStore,
  findUserById,
  findUserByEmail,
  createBoard as createMemoryBoard,
  serializeMemoryBoard,
} from '../store/dataStore.js';

const getUserId = (req) => req.user?.id || req.user?._id || null;

// Board role for a user in the in-memory store.
function getMemoryRole(board, userId) {
  if (!board || !userId) return null;
  const uid = userId.toString();
  if (idOf(board.owner) === uid) return 'owner';
  const member = (board.members || []).find((m) => idOf(m.user) === uid);
  return member?.role || null;
}
const isMongoConnected = () => mongoose.connection.readyState === 1;
const idOf = (value) => {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (value._id) return value._id.toString();
  return value.toString();
};

// ── Element helpers ──────────────────────────────────────────────────────────

/**
 * Convert a stored element payload (template sub-document or BoardElement doc)
 * into the full editable canvas element shape.
 */
function storedElementToFull(data, fallbackId, fallbackType) {
  const d = data && typeof data === 'object' ? data : {};
  const id = d.id || fallbackId || `el-${uuidv4().slice(0, 8)}`;
  const type = d.type || fallbackType || 'rect';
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
    // Curve/connector geometry stored flat ({ path }) goes back inside data.path.
    if (!d.type && (type === 'curve' || d.path)) {
      return { id, type, data: { ...d } };
    }
    return { ...d, id, type };
  }
  // Legacy sticky note stored only { tag, text, author } in data.
  if (type === 'sticky') {
    return {
      id,
      type: 'sticky',
      x: 0,
      y: 0,
      color: '#FFF8F0',
      textColor: '#292323',
      data: { tag: d.tag || 'Sticky Note', text: d.text || '', author: d.author || '' },
    };
  }
  return { ...d, id, type };
}

/** Clean and cap untrusted canvas elements before storing them in a template. */
function sanitizeElements(elements) {
  if (!Array.isArray(elements)) return [];
  return elements
    .slice(0, 600)
    .filter((e) => e && typeof e === 'object' && !Array.isArray(e))
    .map((e, idx) => {
      const elementId = String(e.id || e.elementId || `el-${idx + 1}`).slice(0, 120);
      const type = String(e.type || 'rect').slice(0, 40);
      const data = { ...e, id: elementId, type };
      delete data.elementId;
      return {
        elementId,
        type,
        data: JSON.parse(JSON.stringify(data)),
        zIndex: Number.isFinite(Number(e.zIndex)) ? Number(e.zIndex) : idx,
      };
    });
}

function memoryBoardElements(board) {
  return (board?.elements || [])
    .filter((e) => !e.isDeleted)
    .slice()
    .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0))
    .map((e) => {
      if (e.x !== undefined || e.y !== undefined || e.points || e.radius !== undefined || e.width !== undefined) {
        return e;
      }
      return storedElementToFull(e.data, e.id || e.elementId, e.type);
    });
}

// ── Template access helpers ──────────────────────────────────────────────────

function accessFor(template, userId) {
  if (!template || !userId) return null;
  if (template.isSystem) return 'system';
  const ownerId = idOf(template.owner);
  if (ownerId && ownerId === userId.toString()) return 'owner';
  const shared = (template.sharedWith || []).some((s) => idOf(s) === userId.toString());
  return shared ? 'shared' : null;
}

function templateId(template) {
  return template._id ? template._id.toString() : template.id;
}

async function loadTemplate(id) {
  if (!id) return null;
  if (!isMongoConnected()) {
    return (
      memoryStore.systemTemplates.find((t) => t.id === id) ||
      memoryStore.templates.find((t) => t.id === id) ||
      null
    );
  }
  if (!mongoose.isValidObjectId(id)) return null;
  return Template.findById(id);
}

async function getUserTemplateData(userId) {
  if (!userId) return null;
  if (!isMongoConnected()) {
    const user = findUserById(userId);
    if (user) {
      if (!Array.isArray(user.starredTemplates)) user.starredTemplates = [];
      if (!Array.isArray(user.recentTemplates)) user.recentTemplates = [];
    }
    return user;
  }
  return User.findById(userId).select('starredTemplates recentTemplates');
}

function recentIdsOf(user) {
  return (user?.recentTemplates || [])
    .map((r) => idOf(r?.template || r))
    .filter(Boolean);
}

function serializeTemplate(doc, viewerId, user) {
  const t = typeof doc.toObject === 'function' ? doc.toObject({ virtuals: true }) : doc;
  const id = templateId(t);
  const viewer = viewerId ? viewerId.toString() : null;
  const ownerId = idOf(t.owner);
  const ownerPopulated = t.owner && typeof t.owner === 'object' && (t.owner.name !== undefined || t.owner.email !== undefined);
  const sharedIds = (t.sharedWith || []).map((s) => idOf(s));
  const isOwner = Boolean(!t.isSystem && ownerId && viewer && ownerId === viewer);
  const isShared = Boolean(!t.isSystem && sharedIds.includes(viewer));
  const starredIds = (user?.starredTemplates || []).map((s) => idOf(s));
  const elements = (t.elements || []).map((e) => storedElementToFull(e.data, e.elementId, e.type));

  return {
    _id: id,
    id,
    slug: t.slug || null,
    name: t.name,
    description: t.description || '',
    category: t.category,
    keywords: t.keywords || [],
    thumbnail: t.thumbnail || '',
    background: t.background || '#ffffff',
    gridType: t.gridType || 'dots',
    elements,
    elementCount: elements.length,
    isSystem: Boolean(t.isSystem),
    featured: Boolean(t.featured),
    popular: Boolean(t.popular),
    usageCount: t.usageCount || 0,
    owner: ownerId
      ? {
          id: ownerId,
          name: ownerPopulated ? t.owner.name || '' : '',
          email: isOwner && ownerPopulated ? t.owner.email || '' : '',
        }
      : null,
    sharedWith: isOwner
      ? (t.sharedWith || []).map((s) => {
          const sid = idOf(s);
          const populated = s && typeof s === 'object' && (s.name !== undefined || s.email !== undefined);
          return {
            id: sid,
            name: populated ? s.name || '' : '',
            email: populated ? s.email || '' : '',
          };
        })
      : undefined,
    isOwner,
    isShared,
    canEdit: isOwner,
    canDelete: isOwner,
    isStarred: Boolean(viewer && starredIds.includes(id)),
    sourceBoard: idOf(t.sourceBoard),
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

async function populateShared(tpl) {
  if (tpl && typeof tpl.populate === 'function') {
    await tpl.populate('owner', 'name email');
    await tpl.populate('sharedWith', 'name email');
  }
  return tpl;
}

function validateName(name) {
  if (typeof name !== 'string' || !name.trim()) {
    return 'Template name is required';
  }
  if (name.trim().length > 80) return 'Template name must be 80 characters or less';
  return null;
}

function validCategory(category) {
  return TEMPLATE_CATEGORIES.includes(category);
}

function cleanGrid(grid) {
  return ['dots', 'lines', 'cross', 'none'].includes(grid) ? grid : 'dots';
}

function cleanThumbnail(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return null;
  if (value.length > 1_600_000) return null;
  return value;
}

// ── System template seeding ──────────────────────────────────────────────────

export async function ensureSystemTemplates() {
  if (isMongoConnected()) {
    const ops = SYSTEM_TEMPLATES.map((def) => {
      const { usageCount, ...content } = def;
      return {
        updateOne: {
          filter: { slug: def.slug },
          update: {
            $set: {
              ...content,
              isSystem: true,
              owner: null,
            },
            $setOnInsert: {
              usageCount: 0,
              sharedWith: [],
            },
          },
          upsert: true,
        },
      };
    });
    if (ops.length) await Template.bulkWrite(ops);
    return;
  }

  memoryStore.systemTemplates = SYSTEM_TEMPLATES.map((def) => ({
    ...JSON.parse(JSON.stringify(def)),
    id: `sys-${def.slug}`,
    _id: `sys-${def.slug}`,
    isSystem: true,
    owner: null,
    sharedWith: [],
    usageCount: 0,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
  }));
}

// ── Controllers ──────────────────────────────────────────────────────────────

/**
 * GET /api/templates
 * Returns system, personal and shared templates visible to the current user.
 * Supports ?category=, ?q= search and ?section= filters.
 */
export const listTemplates = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });

    const user = await getUserTemplateData(userId);
    const uid = userId.toString();

    let docs;
    if (!isMongoConnected()) {
      docs = [
        ...memoryStore.systemTemplates,
        ...memoryStore.templates.filter(
          (t) => idOf(t.owner) === uid || (t.sharedWith || []).some((s) => idOf(s) === uid)
        ),
      ];
    } else {
      docs = await Template.find({
        $or: [{ isSystem: true }, { owner: userId }, { sharedWith: userId }],
      })
        .populate('owner', 'name email')
        .populate('sharedWith', 'name email')
        .sort({ isSystem: -1, updatedAt: -1 });
    }

    let items = docs.map((doc) => serializeTemplate(doc, userId, user));

    const category = (req.query.category || '').toString();
    const q = (req.query.q || '').toString().trim().toLowerCase();
    const matches = (t) => {
      if (category && category !== 'all' && t.category !== category) return false;
      if (q) {
        const haystack = `${t.name} ${t.description} ${(t.keywords || []).join(' ')} ${t.category}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    };
    items = items.filter(matches);

    const recentIds = recentIdsOf(user);
    const system = items.filter((t) => t.isSystem);
    const featured = system.filter((t) => t.featured);
    const popular = system
      .filter((t) => t.popular)
      .sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0));
    const mine = items.filter((t) => t.isOwner);
    const shared = items.filter((t) => t.isShared);
    const favourites = items.filter((t) => t.isStarred);
    const recent = recentIds
      .map((id) => items.find((t) => t.id === id))
      .filter(Boolean)
      .slice(0, 8);

    let templates = items;
    const section = (req.query.section || '').toString();
    if (section === 'system' || section === 'all-templates') templates = system;
    else if (section === 'featured') templates = featured;
    else if (section === 'popular') templates = popular;
    else if (section === 'mine' || section === 'my') templates = mine;
    else if (section === 'shared') templates = shared;
    else if (section === 'favourites' || section === 'starred') templates = favourites;
    else if (section === 'recent') templates = recent;

    return res.json({
      success: true,
      templates,
      total: items.length,
      sections: { system, featured, popular, mine, shared, favourites, recent },
      categories: TEMPLATE_CATEGORIES,
    });
  } catch (error) {
    console.error('Error in listTemplates controller:', error);
    return res.status(500).json({ error: 'Failed to load templates' });
  }
};

/**
 * GET /api/templates/:id
 * Private templates are visible only to their owner or users they are shared with.
 */
export const getTemplate = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });

    const tpl = await populateShared(await loadTemplate(req.params.id));
    if (!tpl) return res.status(404).json({ error: 'Template not found' });
    if (!accessFor(tpl, userId)) {
      return res.status(403).json({ error: 'Access denied: this template is private' });
    }
    const user = await getUserTemplateData(userId);
    return res.json({ success: true, template: serializeTemplate(tpl, userId, user) });
  } catch (error) {
    console.error('Error in getTemplate controller:', error);
    return res.status(500).json({ error: 'Failed to load template' });
  }
};

/**
 * POST /api/templates
 * Save a board (or raw elements) as a private personal template.
 */
export const createTemplate = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });

    const { name, description, category, keywords, thumbnail, background, gridType, boardId, elements } =
      req.body || {};

    const nameError = validateName(name);
    if (nameError) return res.status(400).json({ error: nameError });

    const chosenCategory = category || 'brainstorming';
    if (!validCategory(chosenCategory)) {
      return res.status(400).json({ error: 'Invalid template category' });
    }

    const cleanThumb = cleanThumbnail(thumbnail);
    if (cleanThumb === null) {
      return res.status(400).json({ error: 'Thumbnail is too large or invalid' });
    }

    let templateElements;
    let sourceBoard = null;

    if (boardId) {
      if (!isMongoConnected()) {
        const board = memoryStore.boards.find((b) => b.id === boardId.toString());
        if (!board) return res.status(404).json({ error: 'Whiteboard not found' });
        const ownerId = idOf(board.owner);
        const member = (board.members || []).find((m) => idOf(m.user) === userId.toString());
        const role = ownerId === userId.toString() ? 'owner' : member?.role;
        if (!role || role === 'viewer') {
          return res.status(403).json({ error: 'Access denied: editor or owner permissions required' });
        }
        templateElements = Array.isArray(elements)
          ? sanitizeElements(elements)
          : sanitizeElements(memoryBoardElements(board));
        sourceBoard = board.id;
      } else {
        if (!mongoose.isValidObjectId(boardId)) {
          return res.status(404).json({ error: 'Whiteboard not found' });
        }
        const board = await Room.findById(boardId);
        if (!board) return res.status(404).json({ error: 'Whiteboard not found' });
        const role = board.getUserRole(userId);
        if (!role || role === 'viewer') {
          return res.status(403).json({ error: 'Access denied: editor or owner permissions required' });
        }
        if (Array.isArray(elements)) {
          templateElements = sanitizeElements(elements);
        } else {
          const docs = await BoardElement.find({ boardId: board._id, isDeleted: false }).sort({
            zIndex: 1,
            createdAt: 1,
          });
          templateElements = sanitizeElements(
            docs.map((d) => storedElementToFull(d.data, d.elementId, d.type))
          );
        }
        sourceBoard = board._id;
      }
    } else {
      if (!Array.isArray(elements)) {
        return res.status(400).json({ error: 'Provide a boardId or an elements array' });
      }
      templateElements = sanitizeElements(elements);
    }

    const cleanKeywords = Array.isArray(keywords)
      ? keywords.filter((k) => typeof k === 'string' && k.trim()).slice(0, 12).map((k) => k.trim())
      : [];

    const payload = {
      name: name.trim(),
      description: typeof description === 'string' ? description.trim() : '',
      category: chosenCategory,
      keywords: cleanKeywords,
      thumbnail: cleanThumb,
      background: typeof background === 'string' && background ? background : '#ffffff',
      gridType: cleanGrid(gridType),
      elements: templateElements,
      isSystem: false,
    };

    if (!isMongoConnected()) {
      const now = new Date().toISOString();
      const tpl = {
        ...payload,
        id: `tpl-${uuidv4().slice(0, 10)}`,
        _id: `tpl-${uuidv4().slice(0, 10)}`,
        owner: userId.toString(),
        sharedWith: [],
        featured: false,
        popular: false,
        usageCount: 0,
        sourceBoard,
        createdAt: now,
        updatedAt: now,
      };
      tpl._id = tpl.id;
      memoryStore.templates.push(tpl);
      const user = await getUserTemplateData(userId);
      return res.status(201).json({ success: true, template: serializeTemplate(tpl, userId, user) });
    }

    const tpl = await Template.create({
      ...payload,
      owner: userId,
      sharedWith: [],
      featured: false,
      popular: false,
      usageCount: 0,
      sourceBoard,
    });
    const user = await getUserTemplateData(userId);
    return res.status(201).json({ success: true, template: serializeTemplate(tpl, userId, user) });
  } catch (error) {
    console.error('Error in createTemplate controller:', error);
    return res.status(500).json({ error: 'Failed to save template' });
  }
};

/**
 * PATCH /api/templates/:id
 * Owner only. System templates can never be changed.
 */
export const updateTemplate = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });

    const tpl = await loadTemplate(req.params.id);
    if (!tpl) return res.status(404).json({ error: 'Template not found' });

    const access = accessFor(tpl, userId);
    if (!access) return res.status(403).json({ error: 'Access denied: this template is private' });
    if (tpl.isSystem) {
      return res.status(403).json({ error: 'Boardly templates cannot be edited' });
    }
    if (access !== 'owner') {
      return res.status(403).json({ error: 'Access denied: only the owner can edit this template' });
    }

    const { name, description, category, keywords, thumbnail, background, gridType, elements } =
      req.body || {};

    if (name !== undefined) {
      const nameError = validateName(name);
      if (nameError) return res.status(400).json({ error: nameError });
    }
    if (category !== undefined && !validCategory(category)) {
      return res.status(400).json({ error: 'Invalid template category' });
    }
    if (thumbnail !== undefined) {
      const cleanThumb = cleanThumbnail(thumbnail);
      if (cleanThumb === null) {
        return res.status(400).json({ error: 'Thumbnail is too large or invalid' });
      }
    }

    const updates = {};
    if (name !== undefined) updates.name = name.trim();
    if (description !== undefined && typeof description === 'string') {
      updates.description = description.trim();
    }
    if (category !== undefined) updates.category = category;
    if (Array.isArray(keywords)) {
      updates.keywords = keywords
        .filter((k) => typeof k === 'string' && k.trim())
        .slice(0, 12)
        .map((k) => k.trim());
    }
    if (thumbnail !== undefined) updates.thumbnail = cleanThumbnail(thumbnail);
    if (background !== undefined && typeof background === 'string' && background) {
      updates.background = background;
    }
    if (gridType !== undefined) updates.gridType = cleanGrid(gridType);
    if (Array.isArray(elements)) updates.elements = sanitizeElements(elements);

    if (!isMongoConnected()) {
      Object.assign(tpl, updates, { updatedAt: new Date().toISOString() });
      const user = await getUserTemplateData(userId);
      return res.json({ success: true, template: serializeTemplate(tpl, userId, user) });
    }

    Object.assign(tpl, updates);
    await tpl.save();
    const user = await getUserTemplateData(userId);
    return res.json({ success: true, template: serializeTemplate(tpl, userId, user) });
  } catch (error) {
    console.error('Error in updateTemplate controller:', error);
    return res.status(500).json({ error: 'Failed to update template' });
  }
};

/**
 * POST /api/templates/:id/duplicate
 * Deep-copies an accessible template into the user's personal templates.
 */
export const duplicateTemplate = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });

    const source = await loadTemplate(req.params.id);
    if (!source) return res.status(404).json({ error: 'Template not found' });
    if (!accessFor(source, userId)) {
      return res.status(403).json({ error: 'Access denied: this template is private' });
    }

    const src = typeof source.toObject === 'function' ? source.toObject({ virtuals: true }) : source;
    const elementsCopy = (src.elements || []).map((e, idx) => ({
      elementId: `${e.elementId || `el-${idx}`}-copy-${uuidv4().slice(0, 4)}`,
      type: e.type,
      data: JSON.parse(JSON.stringify(e.data || {})),
      zIndex: e.zIndex !== undefined ? e.zIndex : idx,
    }));
    // Keep the copied element ids aligned inside their own data payload.
    elementsCopy.forEach((e) => {
      if (e.data && typeof e.data === 'object') e.data.id = e.elementId;
    });

    const baseName = src.name || 'Untitled Template';
    const copyName = `${baseName} (Copy)`.slice(0, 80);
    const payload = {
      name: copyName,
      description: src.description || '',
      category: src.category || 'brainstorming',
      keywords: src.keywords || [],
      thumbnail: src.thumbnail || '',
      background: src.background || '#ffffff',
      gridType: cleanGrid(src.gridType),
      elements: elementsCopy,
      isSystem: false,
      featured: false,
      popular: false,
      usageCount: 0,
      sharedWith: [],
    };

    if (!isMongoConnected()) {
      const now = new Date().toISOString();
      const id = `tpl-${uuidv4().slice(0, 10)}`;
      const tpl = {
        ...payload,
        id,
        _id: id,
        owner: userId.toString(),
        sourceBoard: null,
        createdAt: now,
        updatedAt: now,
      };
      memoryStore.templates.push(tpl);
      const user = await getUserTemplateData(userId);
      return res.status(201).json({ success: true, template: serializeTemplate(tpl, userId, user) });
    }

    const tpl = await Template.create({ ...payload, owner: userId, sourceBoard: null });
    const user = await getUserTemplateData(userId);
    return res.status(201).json({ success: true, template: serializeTemplate(tpl, userId, user) });
  } catch (error) {
    console.error('Error in duplicateTemplate controller:', error);
    return res.status(500).json({ error: 'Failed to duplicate template' });
  }
};

/**
 * DELETE /api/templates/:id
 * Owner only. System templates are protected.
 */
export const deleteTemplate = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });

    const tpl = await loadTemplate(req.params.id);
    if (!tpl) return res.status(404).json({ error: 'Template not found' });
    if (tpl.isSystem) {
      return res.status(403).json({ error: 'Boardly templates cannot be deleted' });
    }
    const access = accessFor(tpl, userId);
    if (!access) return res.status(403).json({ error: 'Access denied: this template is private' });
    if (access !== 'owner') {
      return res.status(403).json({ error: 'Access denied: only the owner can delete this template' });
    }

    const id = templateId(tpl);

    if (!isMongoConnected()) {
      memoryStore.templates = memoryStore.templates.filter((t) => t.id !== id);
      memoryStore.users.forEach((u) => {
        if (Array.isArray(u.starredTemplates)) {
          u.starredTemplates = u.starredTemplates.filter((tId) => idOf(tId) !== id);
        }
        if (Array.isArray(u.recentTemplates)) {
          u.recentTemplates = u.recentTemplates.filter((r) => idOf(r.template || r) !== id);
        }
      });
      return res.json({ success: true, id });
    }

    await User.updateMany(
      { $or: [{ starredTemplates: tpl._id }, { 'recentTemplates.template': tpl._id }] },
      {
        $pull: {
          starredTemplates: tpl._id,
          recentTemplates: { template: tpl._id },
        },
      }
    );
    await Template.deleteOne({ _id: tpl._id });
    return res.json({ success: true, id });
  } catch (error) {
    console.error('Error in deleteTemplate controller:', error);
    return res.status(500).json({ error: 'Failed to delete template' });
  }
};

/**
 * PATCH /api/templates/:id/star
 * Personal favourite toggle. Any template the user can see can be starred.
 */
export const starTemplate = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });

    const tpl = await loadTemplate(req.params.id);
    if (!tpl) return res.status(404).json({ error: 'Template not found' });
    if (!accessFor(tpl, userId)) {
      return res.status(403).json({ error: 'Access denied: this template is private' });
    }

    const id = templateId(tpl);
    const { isStarred } = req.body || {};

    if (!isMongoConnected()) {
      const user = findUserById(userId);
      if (!user) return res.status(401).json({ error: 'Authentication required' });
      if (!Array.isArray(user.starredTemplates)) user.starredTemplates = [];
      const currently = user.starredTemplates.some((t) => idOf(t) === id);
      const next = isStarred === undefined ? !currently : Boolean(isStarred);
      if (next && !currently) user.starredTemplates.push(id);
      if (!next && currently) user.starredTemplates = user.starredTemplates.filter((t) => idOf(t) !== id);
      return res.json({ success: true, template: serializeTemplate(tpl, userId, user) });
    }

    const user = await User.findById(userId).select('starredTemplates recentTemplates');
    if (!user) return res.status(401).json({ error: 'Authentication required' });
    const currently = (user.starredTemplates || []).some((t) => t.toString() === id);
    const next = isStarred === undefined ? !currently : Boolean(isStarred);
    await User.findByIdAndUpdate(
      userId,
      next ? { $addToSet: { starredTemplates: tpl._id } } : { $pull: { starredTemplates: tpl._id } }
    );
    user.starredTemplates = next
      ? [...new Set([...(user.starredTemplates || []).map((t) => t.toString()), id])]
      : (user.starredTemplates || []).filter((t) => t.toString() !== id);
    return res.json({ success: true, template: serializeTemplate(tpl, userId, user) });
  } catch (error) {
    console.error('Error in starTemplate controller:', error);
    return res.status(500).json({ error: 'Failed to update favourite' });
  }
};

/**
 * POST /api/templates/:id/share
 * Owner only. Grants read/use access to another registered user by email.
 */
export const shareTemplate = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });

    const tpl = await loadTemplate(req.params.id);
    if (!tpl) return res.status(404).json({ error: 'Template not found' });
    if (tpl.isSystem) {
      return res.status(403).json({ error: 'Boardly templates are already available to everyone' });
    }
    if (accessFor(tpl, userId) !== 'owner') {
      return res.status(403).json({ error: 'Access denied: only the owner can share this template' });
    }

    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const targetId = req.body?.userId ? req.body.userId.toString() : '';
    if (!email && !targetId) {
      return res.status(400).json({ error: 'Email of the user to share with is required' });
    }

    if (!isMongoConnected()) {
      const target = email ? findUserByEmail(email) : findUserById(targetId);
      if (!target) {
        return res.status(404).json({ error: 'No Boardly account found for this email.' });
      }
      if (target.id === userId.toString()) {
        return res.status(400).json({ error: 'You already own this template' });
      }
      if (!Array.isArray(tpl.sharedWith)) tpl.sharedWith = [];
      if (!tpl.sharedWith.some((s) => idOf(s) === target.id)) {
        tpl.sharedWith.push(target.id);
      }
      tpl.updatedAt = new Date().toISOString();
      const owner = await getUserTemplateData(userId);
      const serialized = serializeTemplate(tpl, userId, owner);
      return res.json({
        success: true,
        template: serialized,
        sharedWithUser: { id: target.id, name: target.name, email: target.email },
      });
    }

    let target = null;
    if (email) {
      target = await User.findOne({ email });
    } else if (mongoose.isValidObjectId(targetId)) {
      target = await User.findById(targetId);
    }
    if (!target) {
      return res.status(404).json({ error: 'No Boardly account found for this email.' });
    }
    if (target._id.toString() === userId.toString()) {
      return res.status(400).json({ error: 'You already own this template' });
    }

    await Template.findByIdAndUpdate(tpl._id, { $addToSet: { sharedWith: target._id } });
    const updated = await populateShared(await Template.findById(tpl._id));
    const owner = await getUserTemplateData(userId);
    return res.json({
      success: true,
      template: serializeTemplate(updated, userId, owner),
      sharedWithUser: { id: target._id.toString(), name: target.name, email: target.email },
    });
  } catch (error) {
    console.error('Error in shareTemplate controller:', error);
    return res.status(500).json({ error: 'Failed to share template' });
  }
};

/**
 * DELETE /api/templates/:id/share
 * Owner only. Removes a user's access to a personal template.
 */
export const unshareTemplate = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });

    const tpl = await loadTemplate(req.params.id);
    if (!tpl) return res.status(404).json({ error: 'Template not found' });
    if (tpl.isSystem) {
      return res.status(403).json({ error: 'Boardly templates cannot be changed' });
    }
    if (accessFor(tpl, userId) !== 'owner') {
      return res.status(403).json({ error: 'Access denied: only the owner can change sharing' });
    }

    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const targetId = req.body?.userId ? req.body.userId.toString() : '';

    if (!isMongoConnected()) {
      const target = email ? findUserByEmail(email) : findUserById(targetId);
      const removeId = target ? target.id : targetId;
      tpl.sharedWith = (tpl.sharedWith || []).filter((s) => idOf(s) !== removeId);
      tpl.updatedAt = new Date().toISOString();
      const owner = await getUserTemplateData(userId);
      return res.json({ success: true, template: serializeTemplate(tpl, userId, owner) });
    }

    let target = null;
    if (email) target = await User.findOne({ email });
    else if (mongoose.isValidObjectId(targetId)) target = await User.findById(targetId);
    if (target) {
      await Template.findByIdAndUpdate(tpl._id, { $pull: { sharedWith: target._id } });
    }
    const updated = await populateShared(await Template.findById(tpl._id));
    const owner = await getUserTemplateData(userId);
    return res.json({ success: true, template: serializeTemplate(updated, userId, owner) });
  } catch (error) {
    console.error('Error in unshareTemplate controller:', error);
    return res.status(500).json({ error: 'Failed to update sharing' });
  }
};

/**
 * POST /api/templates/:id/use
 * Creates a new board for the current user and copies every template element.
 * The original template is never changed.
 */
export const useTemplate = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });

    const tpl = await loadTemplate(req.params.id);
    if (!tpl) return res.status(404).json({ error: 'Template not found' });
    if (!accessFor(tpl, userId)) {
      return res.status(403).json({ error: 'Access denied: this template is private' });
    }

    const src = typeof tpl.toObject === 'function' ? tpl.toObject({ virtuals: true }) : tpl;
    const elements = (src.elements || []).map((e) =>
      storedElementToFull(e.data, e.elementId, e.type)
    );
    const requestedTitle = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const boardTitle = (requestedTitle || src.name || 'Untitled Whiteboard').slice(0, 120);
    const gridType = cleanGrid(src.gridType);
    const backgroundColor = src.background || '#ffffff';
    const templateRef = src.slug || src.name || templateId(src);

    if (!isMongoConnected()) {
      const user = findUserById(userId);
      if (!user) return res.status(401).json({ error: 'Authentication required' });

      const board = createMemoryBoard({
        title: boardTitle,
        description: '',
        isPublic: true,
        defaultRole: 'editor',
        backgroundColor,
        gridType,
        template: templateRef,
        user,
      });
      board.elements = elements.map((el, idx) => ({
        ...el,
        elementId: el.id,
        zIndex: idx,
        createdBy: userId.toString(),
        lastModifiedBy: userId.toString(),
        isDeleted: false,
      }));

      const memoryTpl =
        memoryStore.templates.find((t) => t.id === templateId(src)) ||
        memoryStore.systemTemplates.find((t) => t.id === templateId(src));
      if (memoryTpl) memoryTpl.usageCount = (memoryTpl.usageCount || 0) + 1;

      if (!Array.isArray(user.recentTemplates)) user.recentTemplates = [];
      const tid = templateId(src);
      user.recentTemplates = [
        { template: tid, usedAt: new Date().toISOString() },
        ...user.recentTemplates.filter((r) => idOf(r.template || r) !== tid),
      ].slice(0, 8);

      return res.status(201).json({
        success: true,
        board: serializeMemoryBoard(board, userId),
        elements,
      });
    }

    const roomCode = await Room.generateUniqueRoomCode();
    const room = await Room.create({
      title: boardTitle,
      description: '',
      roomCode,
      owner: userId,
      members: [],
      isPublic: true,
      defaultRole: 'editor',
      backgroundColor,
      gridType,
      template: templateRef,
      isStarred: false,
    });

    if (elements.length > 0) {
      await BoardElement.insertMany(
        elements.map((el, idx) => ({
          boardId: room._id,
          elementId: el.id,
          type: el.type,
          data: el,
          zIndex: idx,
          createdBy: userId,
          lastModifiedBy: userId,
          isDeleted: false,
        }))
      );
    }

    await room.populate('owner', 'name email avatarColor');
    await Template.updateOne({ _id: tpl._id }, { $inc: { usageCount: 1 } });
    await User.updateOne({ _id: userId }, { $pull: { recentTemplates: { template: tpl._id } } });
    await User.updateOne(
      { _id: userId },
      {
        $push: {
          recentTemplates: {
            $each: [{ template: tpl._id, usedAt: new Date() }],
            $position: 0,
            $slice: 8,
          },
        },
      }
    );

    return res.status(201).json({
      success: true,
      board: room,
      elements,
    });
  } catch (error) {
    console.error('Error in useTemplate controller:', error);
    return res.status(500).json({ error: 'Failed to create board from template' });
  }
};

/**
 * POST /api/templates/:id/apply
 * Replaces the canvas of an EXISTING board with the template elements.
 * The board id, title, owner, members and settings do not change.
 * Only editors and the owner may replace the canvas.
 */
export const applyTemplateToBoard = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });

    const boardId = typeof req.body?.boardId === 'string' ? req.body.boardId.trim() : '';
    const boardIdRaw = req.body?.boardId?._id ? req.body.boardId._id.toString() : boardId;
    if (!boardIdRaw) {
      return res.status(400).json({ error: 'Board ID is required' });
    }

    const tpl = await loadTemplate(req.params.id);
    if (!tpl) return res.status(404).json({ error: 'Template not found' });
    if (!accessFor(tpl, userId)) {
      return res.status(403).json({ error: 'Access denied: this template is private' });
    }

    const src = typeof tpl.toObject === 'function' ? tpl.toObject({ virtuals: true }) : tpl;

    // Build a unique set of editable canvas elements from the template.
    const seenIds = new Set();
    const elements = (src.elements || []).map((e, idx) => {
      let el = storedElementToFull(e.data, e.elementId, e.type);
      if (!el.id || seenIds.has(el.id)) {
        el = { ...el, id: `${el.id || 'el'}-${idx}` };
      }
      seenIds.add(el.id);
      return el;
    });

    const io = typeof req.app?.get === 'function' ? req.app.get('io') : null;

    // ── In-memory mode ───────────────────────────────────────────────────────
    if (!isMongoConnected()) {
      const board = memoryStore.boards.find((b) => b.id === boardIdRaw || b._id === boardIdRaw);
      if (!board) return res.status(404).json({ error: 'Whiteboard not found' });
      const role = getMemoryRole(board, userId);
      if (!role) return res.status(403).json({ error: 'Access denied: insufficient board permissions' });
      if (role === 'viewer') {
        return res.status(403).json({ error: 'Access denied: editor or owner permissions required' });
      }

      board.elements = elements.map((el, idx) => ({
        ...el,
        elementId: el.id,
        zIndex: idx,
        createdBy: userId.toString(),
        lastModifiedBy: userId.toString(),
        isDeleted: false,
      }));

      const memoryTpl =
        memoryStore.templates.find((t) => t.id === templateId(src)) ||
        memoryStore.systemTemplates.find((t) => t.id === templateId(src));
      if (memoryTpl) memoryTpl.usageCount = (memoryTpl.usageCount || 0) + 1;
      const user = await getUserTemplateData(userId);
      if (user) {
        if (!Array.isArray(user.recentTemplates)) user.recentTemplates = [];
        const tid = templateId(src);
        user.recentTemplates = [
          { template: tid, usedAt: new Date().toISOString() },
          ...user.recentTemplates.filter((r) => idOf(r.template || r) !== tid),
        ].slice(0, 8);
      }

      if (io) io.to(board.id).emit('board_replaced', { boardId: board.id, elements });
      return res.json({ success: true, boardId: board.id, elements });
    }

    // ── MongoDB mode ─────────────────────────────────────────────────────────
    if (!mongoose.isValidObjectId(boardIdRaw)) {
      return res.status(404).json({ error: 'Whiteboard not found' });
    }
    const board = await Room.findById(boardIdRaw);
    if (!board) return res.status(404).json({ error: 'Whiteboard not found' });

    const role = board.getUserRole(userId);
    if (!role) return res.status(403).json({ error: 'Access denied: insufficient board permissions' });
    if (role === 'viewer') {
      return res.status(403).json({ error: 'Access denied: editor or owner permissions required' });
    }

    // Replace the canvas elements only. The Room document (title, owner,
    // members, settings) is not touched.
    await BoardElement.deleteMany({ boardId: board._id });
    if (elements.length > 0) {
      await BoardElement.insertMany(
        elements.map((el, idx) => ({
          boardId: board._id,
          elementId: el.id,
          type: el.type,
          data: el,
          zIndex: idx,
          createdBy: userId,
          lastModifiedBy: userId,
          isDeleted: false,
        }))
      );
    }

    await Template.updateOne({ _id: tpl._id }, { $inc: { usageCount: 1 } });
    await User.updateOne({ _id: userId }, { $pull: { recentTemplates: { template: tpl._id } } });
    await User.updateOne(
      { _id: userId },
      {
        $push: {
          recentTemplates: {
            $each: [{ template: tpl._id, usedAt: new Date() }],
            $position: 0,
            $slice: 8,
          },
        },
      }
    );

    const boardIdStr = board._id.toString();
    if (io) io.to(boardIdStr).emit('board_replaced', { boardId: boardIdStr, elements });

    return res.json({ success: true, boardId: boardIdStr, elements });
  } catch (error) {
    console.error('Error in applyTemplateToBoard controller:', error);
    return res.status(500).json({ error: 'Failed to apply template to the board' });
  }
};

export default {
  listTemplates,
  getTemplate,
  createTemplate,
  updateTemplate,
  duplicateTemplate,
  deleteTemplate,
  starTemplate,
  shareTemplate,
  unshareTemplate,
  useTemplate,
  applyTemplateToBoard,
  ensureSystemTemplates,
};
