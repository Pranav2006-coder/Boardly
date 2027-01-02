import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { templateApi, boardApi } from '../../services/api';
import { TEMPLATE_CATEGORIES, normalizeBoardElements } from '../../utils/elements';
import TemplateCard from './TemplateCard';
import TemplatePreviewModal from './TemplatePreviewModal';
import SaveTemplateModal from './SaveTemplateModal';
import ShareTemplateModal from './ShareTemplateModal';

const TABS = [
  { id: 'featured', label: 'Featured Templates', icon: 'auto_awesome' },
  { id: 'mine', label: 'My Templates', icon: 'bookmark' },
  { id: 'shared', label: 'Shared Templates', icon: 'group' },
  { id: 'favourites', label: 'Favourites', icon: 'star' },
  { id: 'recent', label: 'Recently Used', icon: 'history' },
];

const EMPTY_SECTIONS = {
  system: [],
  featured: [],
  popular: [],
  mine: [],
  shared: [],
  favourites: [],
  recent: [],
};

/**
 * Boardly Template Gallery.
 * Browse Boardly templates, personal templates, shared templates, favourites
 * and recently used templates. Preview never creates a board.
 */
export default function TemplateGallery({
  onBackToDashboard,
  onOpenBoard,
  onCreateBlankBoard,
  onBoardCreated,
  contextBoardId = null,
  onCanvasReplaced,
}) {
  const { user } = useAuth();
  const isBoardContext = Boolean(contextBoardId);
  const [data, setData] = useState({ templates: [], sections: EMPTY_SECTIONS });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState('featured');
  const [category, setCategory] = useState('all');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('default');
  const [previewId, setPreviewId] = useState(null);
  const [editing, setEditing] = useState(null);
  const [sharing, setSharing] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [creatingBlank, setCreatingBlank] = useState(false);
  const [toast, setToast] = useState(null);
  const [contextBoard, setContextBoard] = useState(null);
  const [contextLoading, setContextLoading] = useState(isBoardContext);
  const [pendingReplace, setPendingReplace] = useState(null);
  const [replacing, setReplacing] = useState(false);

  const sections = data.sections || EMPTY_SECTIONS;

  const showToast = useCallback((type, text) => {
    setToast({ type, text });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 3600);
    return () => clearTimeout(timer);
  }, [toast]);

  const fetchTemplates = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await templateApi.getTemplates();
      setData({
        templates: res.templates || [],
        sections: { ...EMPTY_SECTIONS, ...(res.sections || {}) },
      });
      setError('');
    } catch (err) {
      if (!silent) {
        setError(err?.response?.data?.error || 'Could not load templates. Check your connection and try again.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchTemplates();
  }, [fetchTemplates]);

  // When opened from inside a whiteboard, load that board to show its title
  // and to detect view-only access.
  useEffect(() => {
    if (!contextBoardId) {
      setContextBoard(null);
      setContextLoading(false);
      return undefined;
    }
    let cancelled = false;
    setContextLoading(true);
    boardApi
      .getBoard(contextBoardId)
      .then((b) => {
        if (!cancelled) setContextBoard(b || null);
      })
      .catch(() => {
        if (!cancelled) setContextBoard(null);
      })
      .finally(() => {
        if (!cancelled) setContextLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [contextBoardId]);

  const isViewOnlyContext = contextBoard?.role === 'viewer';

  const allTemplates = useMemo(() => {
    const map = new Map();
    Object.values(sections).forEach((list) => {
      (list || []).forEach((t) => map.set(t.id, t));
    });
    (data.templates || []).forEach((t) => map.set(t.id, t));
    return map;
  }, [sections, data.templates]);

  const previewTemplate = previewId ? allTemplates.get(previewId) || null : null;

  const applyTemplateUpdate = useCallback((updated) => {
    if (!updated) return;
    setData((prev) => {
      const base = { ...EMPTY_SECTIONS, ...(prev.sections || {}) };
      const nextSections = {};
      Object.entries(base).forEach(([key, list]) => {
        nextSections[key] = (list || []).map((t) => (t.id === updated.id ? updated : t));
      });

      // Keep membership lists in sync without waiting for a reload.
      nextSections.favourites = (nextSections.favourites || []).filter((t) => t.id !== updated.id);
      if (updated.isStarred) nextSections.favourites.unshift(updated);

      nextSections.shared = (nextSections.shared || []).filter((t) => t.id !== updated.id);
      if (updated.isShared) nextSections.shared.unshift(updated);

      const inBase = (nextSections.templates || []).some((t) => t.id === updated.id);
      const nextTemplates = inBase
        ? (nextSections.templates || []).map((t) => (t.id === updated.id ? updated : t))
        : [updated, ...(nextSections.templates || [])];

      return {
        ...prev,
        templates: nextTemplates,
        sections: nextSections,
      };
    });
  }, []);

  const removeTemplateLocal = useCallback((id) => {
    setData((prev) => {
      const nextSections = {};
      Object.entries({ ...EMPTY_SECTIONS, ...(prev.sections || {}) }).forEach(([key, list]) => {
        nextSections[key] = (list || []).filter((t) => t.id !== id);
      });
      return {
        ...prev,
        templates: (prev.templates || []).filter((t) => t.id !== id),
        sections: nextSections,
      };
    });
  }, []);

  // ── Actions ────────────────────────────────────────────────────────────────

  const handleToggleStar = async (tpl) => {
    try {
      const updated = await templateApi.starTemplate(tpl.id, !tpl.isStarred);
      applyTemplateUpdate(updated);
    } catch (err) {
      showToast('error', err?.response?.data?.error || 'Could not update favourite.');
    }
  };

  const handleUse = async (tpl) => {
    // Opened from inside an existing whiteboard: replace the current canvas
    // after confirmation. Never create a new board here.
    if (isBoardContext) {
      if (isViewOnlyContext || contextBoard?.role === 'viewer') {
        showToast('error', 'View-only users cannot replace the canvas.');
        return;
      }
      setPreviewId(null);
      setPendingReplace(tpl);
      return;
    }
    setBusyId(tpl.id);
    try {
      const res = await templateApi.useTemplate(tpl.id, { title: tpl.name });
      if (res?.board) {
        setPreviewId(null);
        if (onBoardCreated) {
          onBoardCreated(res.board);
        } else if (onOpenBoard) {
          onOpenBoard(res.board.id || res.board._id);
        }
      }
    } catch (err) {
      showToast('error', err?.response?.data?.error || 'Could not create a board from this template.');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmReplace = async () => {
    if (!pendingReplace || !isBoardContext) return;
    setReplacing(true);
    try {
      const res = await templateApi.applyTemplate(pendingReplace.id, contextBoardId);
      const replacedBoardId = res?.boardId || contextBoardId;
      // Hand the previous canvas to the editor so "Undo" can restore it after
      // the template was applied. The editor consumes this once on mount.
      if (contextBoard && typeof window !== 'undefined' && window.sessionStorage) {
        try {
          const before = normalizeBoardElements(contextBoard.elements || []);
          const after = normalizeBoardElements(res?.elements || []);
          window.sessionStorage.setItem(
            `boardly_pending_history_${replacedBoardId}`,
            JSON.stringify({
              boardId: replacedBoardId,
              label: `Apply template: ${pendingReplace.name || 'Template'}`,
              before,
              after,
              savedAt: Date.now(),
            })
          );
        } catch {
          // Ignore storage quota errors. The canvas change itself is already saved.
        }
      }
      setPendingReplace(null);
      setBusyId(null);
      if (onCanvasReplaced) {
        onCanvasReplaced(replacedBoardId);
      }
    } catch (err) {
      setPendingReplace(null);
      showToast('error', err?.response?.data?.error || 'Could not replace the canvas with this template.');
    } finally {
      setReplacing(false);
    }
  };

  const handleDuplicate = async (tpl) => {
    try {
      await templateApi.duplicateTemplate(tpl.id);
      await fetchTemplates(true);
      setPreviewId(null);
      setActiveTab('mine');
      showToast('success', `Saved a copy of "${tpl.name}" to My Templates.`);
    } catch (err) {
      showToast('error', err?.response?.data?.error || 'Could not duplicate this template.');
    }
  };

  const handleDelete = async (tpl) => {
    if (tpl.isSystem) {
      showToast('error', 'Boardly templates cannot be deleted.');
      return;
    }
    if (!window.confirm(`Delete the template "${tpl.name}"? Boards already created from it are not affected.`)) {
      return;
    }
    try {
      await templateApi.deleteTemplate(tpl.id);
      removeTemplateLocal(tpl.id);
      if (previewId === tpl.id) setPreviewId(null);
      showToast('success', 'Template deleted.');
    } catch (err) {
      showToast('error', err?.response?.data?.error || 'Could not delete this template.');
    }
  };

  const handleRename = async (tpl) => {
    const nextName = window.prompt('Rename template', tpl.name);
    if (nextName === null) return;
    const trimmed = nextName.trim();
    if (!trimmed || trimmed === tpl.name) return;
    try {
      const updated = await templateApi.updateTemplate(tpl.id, { name: trimmed });
      applyTemplateUpdate(updated);
      showToast('success', 'Template renamed.');
    } catch (err) {
      showToast('error', err?.response?.data?.error || 'Could not rename this template.');
    }
  };

  const handleBlank = async () => {
    if (!onCreateBlankBoard) return;
    setCreatingBlank(true);
    try {
      await onCreateBlankBoard();
    } finally {
      setCreatingBlank(false);
    }
  };

  // ── Derived lists ──────────────────────────────────────────────────────────

  // The Featured tab shows a featured rail plus ALL Boardly templates.
  const tabBase =
    activeTab === 'featured' ? sections.system || [] : sections[activeTab] || [];
  const query = search.trim().toLowerCase();

  const filtered = tabBase
    .filter((t) => {
      if (category !== 'all' && t.category !== category) return false;
      if (!query) return true;
      const haystack = `${t.name} ${t.description} ${(t.keywords || []).join(' ')} ${t.category}`.toLowerCase();
      return haystack.includes(query);
    })
    .slice()
    .sort((a, b) => {
      if (sortBy === 'popular') return (b.usageCount || 0) - (a.usageCount || 0);
      if (sortBy === 'name') return (a.name || '').localeCompare(b.name || '');
      if (sortBy === 'elements') return (b.elementCount || 0) - (a.elementCount || 0);
      return 0;
    });

  const showFeaturedRail =
    activeTab === 'featured' && category === 'all' && !query && (sections.featured || []).length > 0;
  const featuredRail = sections.featured || [];

  const tabCounts = {
    featured: sections.system?.length || 0,
    mine: sections.mine?.length || 0,
    shared: sections.shared?.length || 0,
    favourites: sections.favourites?.length || 0,
    recent: sections.recent?.length || 0,
  };

  const renderActions = (tpl) => {
    if (!tpl.isOwner) return null;
    const btn =
      'w-8 h-8 rounded-lg flex items-center justify-center text-[#786C6C] hover:text-[#7F1D3F] hover:bg-[#FFF8F0] transition-colors';
    return (
      <>
        <button type="button" className={btn} title="Edit template" onClick={() => setEditing(tpl)}>
          <span className="material-symbols-outlined text-[17px]">edit</span>
        </button>
        <button type="button" className={btn} title="Rename template" onClick={() => handleRename(tpl)}>
          <span className="material-symbols-outlined text-[17px]">drive_file_rename_outline</span>
        </button>
        <button type="button" className={btn} title="Duplicate template" onClick={() => handleDuplicate(tpl)}>
          <span className="material-symbols-outlined text-[17px]">content_copy</span>
        </button>
        <button type="button" className={btn} title="Share template" onClick={() => setSharing(tpl)}>
          <span className="material-symbols-outlined text-[17px]">share</span>
        </button>
        <button
          type="button"
          className="w-8 h-8 rounded-lg flex items-center justify-center text-[#786C6C] hover:text-red-600 hover:bg-red-50 transition-colors ml-auto"
          title="Delete template"
          onClick={() => handleDelete(tpl)}
        >
          <span className="material-symbols-outlined text-[17px]">delete</span>
        </button>
      </>
    );
  };

  const emptyMessage = () => {
    if (query) {
      return {
        icon: 'search_off',
        title: `No templates match "${search.trim()}"`,
        text: 'Try another search word or choose a different category.',
        action: (
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setCategory('all');
            }}
            className="text-xs font-semibold text-[#7F1D3F] underline"
          >
            Clear search and filters
          </button>
        ),
      };
    }
    if (category !== 'all') {
      return {
        icon: 'filter_alt_off',
        title: 'No templates in this category yet',
        text: 'Choose "All Templates" to see everything, or save your own board as a template in this category.',
        action: (
          <button
            type="button"
            onClick={() => setCategory('all')}
            className="text-xs font-semibold text-[#7F1D3F] underline"
          >
            Show all categories
          </button>
        ),
      };
    }
    switch (activeTab) {
      case 'mine':
        return {
          icon: 'bookmark_add',
          title: 'You have no saved templates yet',
          text: 'Open a whiteboard, design it with the canvas tools, then click "Save as Template" in the board header.',
          action: (
            <button
              type="button"
              onClick={onBackToDashboard}
              className="text-xs font-semibold text-[#7F1D3F] underline"
            >
              Go to my whiteboards
            </button>
          ),
        };
      case 'shared':
        return {
          icon: 'group',
          title: 'No templates are shared with you yet',
          text: 'When another Boardly user shares a personal template with your email, it will appear here.',
        };
      case 'favourites':
        return {
          icon: 'star_border',
          title: 'No favourite templates yet',
          text: 'Click the star on any template card to keep it here for quick access.',
        };
      case 'recent':
        return {
          icon: 'history',
          title: 'No recently used templates yet',
          text: 'Open a template and click "Use this template". It will appear here next time.',
        };
      default:
        return null;
    }
  };

  const empty = emptyMessage();

  return (
    <div className="bg-[#F2F2F2] font-sans text-[#050505] antialiased min-h-screen">
      {/* Top Header */}
      <header className="fixed top-0 left-0 right-0 h-16 z-50 bg-white/95 backdrop-blur-xl border-b border-[#E8DDD8] shadow-xs">
        <div className="h-16 max-w-[1440px] mx-auto px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 sm:gap-5 min-w-0">
            <button
              type="button"
              onClick={onBackToDashboard}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[#786C6C] hover:text-[#292323] hover:bg-[#FAF6F2] transition-colors text-xs font-semibold shrink-0"
            >
              <span className="material-symbols-outlined text-[18px]">arrow_back</span>
              <span className="hidden sm:inline">{isBoardContext ? 'Back to board' : 'Dashboard'}</span>
            </button>
            <div className="h-5 w-px bg-[#E8DDD8] hidden sm:block" />
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#7F1D3F] flex items-center justify-center shadow-burgundy-btn shrink-0">
                <span className="material-symbols-outlined text-white text-[20px]">draw</span>
              </div>
              <span className="font-headline text-[20px] font-bold tracking-tight text-[#292323] truncate">
                Boardly <span className="text-[#7F1D3F]">Templates</span>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <div className="hidden lg:block relative w-64">
              <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-[#786C6C]">
                search
              </span>
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search templates..."
                className="w-full h-9 pl-9 pr-3 rounded-xl border border-[#E8DDD8] bg-white text-sm text-[#292323] placeholder:text-[#786C6C]/60 outline-none focus:border-[#7F1D3F] focus:ring-2 focus:ring-[#7F1D3F]/15 transition-all"
              />
            </div>
            {!isBoardContext && (
              <button
                type="button"
                onClick={handleBlank}
                disabled={creatingBlank}
                className="h-9 px-3 sm:px-4 rounded-xl bg-black hover:bg-[#1A1A1A] text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 shadow-burgundy-btn transition-colors disabled:opacity-60 shrink-0"
              >
                {creatingBlank ? (
                  <span className="material-symbols-outlined text-[18px] animate-spin">progress_activity</span>
                ) : (
                  <span className="material-symbols-outlined text-[18px]">add</span>
                )}
                <span className="hidden sm:inline">Create Blank Whiteboard</span>
                <span className="sm:hidden">Blank</span>
              </button>
            )}
            <div
              className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0"
              style={{ backgroundColor: user?.avatarColor || '#7F1D3F' }}
              title={user?.name || user?.email || 'User'}
            >
              {(user?.name || user?.email || 'U')[0].toUpperCase()}
            </div>
          </div>
        </div>
      </header>

      <main className="pt-16">
        <div className="max-w-[1440px] mx-auto p-4 sm:p-6 lg:p-8">
          {/* Hero */}
          <section className="relative overflow-hidden rounded-2xl border border-black bg-[#050505] text-white p-6 sm:p-8 shadow-burgundy-btn mb-7">
            <div
              className="absolute inset-0 opacity-15 pointer-events-none"
              style={{
                backgroundImage: 'radial-gradient(rgba(255,255,255,0.8) 1px, transparent 1px)',
                backgroundSize: '20px 20px',
              }}
            />
            <div className="absolute top-0 right-0 w-64 h-64 rounded-full bg-white/10 blur-3xl -translate-y-1/2 translate-x-1/4 pointer-events-none" />
            <div className="absolute bottom-0 left-1/3 w-56 h-56 rounded-full bg-[#E8B7C2]/20 blur-2xl pointer-events-none" />

            <div className="relative z-10 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
              <div className="max-w-2xl">
                <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-white/20 text-white text-[11px] uppercase tracking-wider font-semibold border border-white/30">
                  <span className="material-symbols-outlined text-[14px]">auto_awesome</span>
                  Ready-made & personal templates
                </div>
                <h1 className="font-headline text-3xl lg:text-4xl tracking-tight font-extrabold mt-3">
                  Template Gallery
                </h1>
                <p className="text-[#E8B7C2] text-sm sm:text-base mt-2 leading-relaxed">
                  Start fast with a professional board, or save your own layouts and reuse them with your team.
                  Every template opens as a fully editable whiteboard.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row lg:flex-col gap-2.5 w-full lg:w-80 shrink-0">
                <div className="relative flex-1">
                  <span className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-white/60 text-[20px]">
                    search
                  </span>
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search by name or keyword..."
                    className="w-full h-11 pl-11 pr-4 rounded-xl bg-white/15 text-white placeholder:text-white/60 text-sm border border-white/20 focus:outline-none focus:ring-2 focus:ring-[#E8B7C2] focus:bg-white/20 transition-all"
                  />
                </div>
                {!isBoardContext && (
                  <button
                    type="button"
                    onClick={handleBlank}
                    disabled={creatingBlank}
                    className="h-11 px-4 rounded-xl bg-white hover:bg-[#FFF8F0] text-[#7F1D3F] text-sm font-bold flex items-center justify-center gap-2 shadow-sm transition-colors disabled:opacity-60"
                  >
                    {creatingBlank ? (
                      <span className="material-symbols-outlined text-[20px] animate-spin">progress_activity</span>
                    ) : (
                      <span className="material-symbols-outlined text-[20px]">crop_free</span>
                    )}
                    Create Blank Whiteboard
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* Board context banner */}
          {isBoardContext && (
            <div className="mb-6 rounded-2xl border border-[#E8B7C2] bg-[#FFF8F0] px-4 py-3 text-xs text-[#7F1D3F] flex items-start gap-2.5">
              <span className="material-symbols-outlined text-[18px] shrink-0">info</span>
              <div className="leading-relaxed">
                {contextLoading ? (
                  <span>Checking the current whiteboard…</span>
                ) : isViewOnlyContext ? (
                  <span>
                    You have view-only access to this whiteboard. You can preview templates, but you cannot
                    replace the canvas.
                  </span>
                ) : (
                  <span>
                    You opened Templates from inside{' '}
                    <span className="font-bold">{contextBoard?.title || 'your whiteboard'}</span>. Selecting a
                    template replaces the current canvas after you confirm. The board link, name, owner and
                    collaborators stay the same.
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Section tabs */}
          <section className="flex flex-col gap-4 mb-6">
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {TABS.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`shrink-0 inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-semibold transition-colors border ${
                      active
                        ? 'bg-[#FFF8F0] text-[#7F1D3F] border-[#E8B7C2] shadow-xs'
                        : 'bg-white text-[#786C6C] border-[#E8DDD8] hover:text-[#292323] hover:bg-[#FAF6F2]'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[18px]">{tab.icon}</span>
                    {tab.label}
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                        active ? 'bg-[#7F1D3F] text-white' : 'bg-[#F2F2F2] text-[#786C6C]'
                      }`}
                    >
                      {loading ? '·' : tabCounts[tab.id]}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Category chips + sort */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
                {TEMPLATE_CATEGORIES.map((cat) => {
                  const active = category === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setCategory(cat.id)}
                      className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                        active
                          ? 'bg-[#7F1D3F] text-white border-[#7F1D3F] shadow-burgundy-btn'
                          : 'bg-white text-[#786C6C] border-[#E8DDD8] hover:text-[#7F1D3F] hover:border-[#E8B7C2]'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[15px]">{cat.icon}</span>
                      {cat.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-[#786C6C]">
                  Sort
                </label>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  className="h-9 px-3 bg-white border border-[#E8DDD8] rounded-xl text-xs text-[#292323] font-medium outline-none focus:border-[#7F1D3F] cursor-pointer"
                >
                  <option value="default">Recommended</option>
                  <option value="popular">Most used</option>
                  <option value="name">Name (A–Z)</option>
                  <option value="elements">Most elements</option>
                </select>
              </div>
            </div>
          </section>

          {/* Content */}
          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
              {Array.from({ length: 8 }).map((_, i) => (
                <div
                  key={i}
                  className="bg-white rounded-2xl border border-[#E8DDD8] overflow-hidden animate-pulse"
                >
                  <div className="aspect-[16/10] bg-[#FAF6F2]" />
                  <div className="p-4 space-y-2">
                    <div className="h-4 w-2/3 rounded bg-[#F2ECE7]" />
                    <div className="h-3 w-full rounded bg-[#F7F2EE]" />
                    <div className="h-3 w-4/5 rounded bg-[#F7F2EE]" />
                    <div className="h-px bg-[#E8DDD8] my-3" />
                    <div className="h-3 w-1/2 rounded bg-[#F2ECE7]" />
                  </div>
                </div>
              ))}
            </div>
          ) : error ? (
            <div className="text-center py-16 bg-white rounded-3xl border border-dashed border-[#E8DDD8] max-w-xl mx-auto">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-red-50 flex items-center justify-center mb-3 border border-red-100">
                <span className="material-symbols-outlined text-[28px] text-red-500">cloud_off</span>
              </div>
              <h3 className="font-headline font-bold text-lg text-[#292323]">Templates could not load</h3>
              <p className="text-sm text-[#786C6C] mt-1 max-w-sm mx-auto">{error}</p>
              <button
                type="button"
                onClick={() => fetchTemplates()}
                className="mt-4 px-4 py-2 rounded-xl bg-black text-white text-xs font-semibold hover:bg-[#1A1A1A] transition-colors"
              >
                Try again
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-9">
              {showFeaturedRail && (
                <section>
                  <div className="flex items-center gap-2 mb-4">
                    <div className="w-1 h-5 rounded-full bg-[#7F1D3F]" />
                    <h2 className="font-headline font-bold text-lg text-[#292323]">Featured Templates</h2>
                    <span className="text-xs text-[#786C6C]">
                      Hand-picked by Boardly for fast starts
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                    {featuredRail.map((tpl) => (
                      <TemplateCard
                        key={tpl.id}
                        template={tpl}
                        onOpen={(t) => setPreviewId(t.id)}
                        onToggleStar={handleToggleStar}
                      />
                    ))}
                  </div>
                </section>
              )}

              <section>
                <div className="flex items-center justify-between gap-3 mb-4">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-1 h-5 rounded-full bg-[#7F1D3F]" />
                    <h2 className="font-headline font-bold text-lg text-[#292323] truncate">
                      {activeTab === 'featured'
                        ? showFeaturedRail
                          ? 'All Boardly Templates'
                          : 'Boardly Templates'
                        : TABS.find((t) => t.id === activeTab)?.label}
                    </h2>
                    {!loading && (
                      <span className="text-xs text-[#786C6C] shrink-0">
                        {filtered.length} {filtered.length === 1 ? 'template' : 'templates'}
                      </span>
                    )}
                  </div>
                  {category !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setCategory('all')}
                      className="text-[11px] font-semibold text-[#7F1D3F] hover:underline shrink-0"
                    >
                      Clear category
                    </button>
                  )}
                </div>

                {filtered.length === 0 ? (
                  <div className="text-center py-16 bg-white rounded-3xl border border-dashed border-[#E8DDD8] max-w-xl mx-auto shadow-xs animate-fade-in-up">
                    <div className="w-16 h-16 mx-auto rounded-2xl bg-[#FFF8F0] flex items-center justify-center mb-4 border border-[#E8B7C2]/60 shadow-xs">
                      <span className="material-symbols-outlined text-3xl text-[#7F1D3F]">
                        {empty?.icon || 'dashboard_customize'}
                      </span>
                    </div>
                    <h3 className="font-headline font-bold text-lg text-[#292323]">
                      {empty?.title || 'No templates found'}
                    </h3>
                    <p className="text-sm text-[#786C6C] mt-1 max-w-md mx-auto leading-relaxed">
                      {empty?.text || 'Try another search or category.'}
                    </p>
                    {empty?.action && <div className="mt-4">{empty.action}</div>}
                    {!isBoardContext && (
                      <div className="mt-5 flex items-center justify-center gap-3">
                        <button
                          type="button"
                          onClick={handleBlank}
                          className="px-4 py-2 rounded-xl bg-black hover:bg-[#1A1A1A] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                        >
                          <span className="material-symbols-outlined text-[16px]">crop_free</span>
                          Create Blank Whiteboard
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                    {filtered.map((tpl, idx) => (
                      <div
                        key={tpl.id}
                        className="animate-fade-in-up"
                        style={{
                          animationDelay: `${Math.min(idx, 8) * 35}ms`,
                          opacity: 0,
                          animationFillMode: 'forwards',
                        }}
                      >
                        <TemplateCard
                          template={tpl}
                          onOpen={(t) => setPreviewId(t.id)}
                          onToggleStar={handleToggleStar}
                          actions={renderActions(tpl)}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </main>

      {/* Preview */}
      {previewTemplate && (
        <TemplatePreviewModal
          template={previewTemplate}
          onClose={() => setPreviewId(null)}
          onUse={handleUse}
          onToggleStar={handleToggleStar}
          onDuplicate={handleDuplicate}
          onEdit={(tpl) => setEditing(tpl)}
          onDelete={handleDelete}
          busy={busyId === previewTemplate.id}
          useLabel={isBoardContext ? 'Replace canvas with template' : 'Use this template'}
          useDisabled={isBoardContext && isViewOnlyContext}
        />
      )}

      {/* Replace-canvas confirmation (only when opened from inside a board) */}
      {pendingReplace && (
        <div
          className="fixed inset-0 z-[90] bg-[#292323]/50 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="replace-canvas-title"
        >
          <div className="w-full max-w-md bg-white rounded-3xl border border-[#E8DDD8] shadow-[0_24px_64px_-12px_rgba(41,35,35,0.35)] p-6">
            <div className="w-12 h-12 rounded-2xl bg-[#FFF8F0] border border-[#E8B7C2]/60 flex items-center justify-center text-[#7F1D3F] mb-4">
              <span className="material-symbols-outlined text-[24px]">warning</span>
            </div>
            <h3
              id="replace-canvas-title"
              className="font-headline font-bold text-lg text-[#292323]"
            >
              Replace current canvas with this template?
            </h3>
            <p className="text-sm text-[#786C6C] mt-2 leading-relaxed">
              Replacing the canvas removes all current elements from{' '}
              <span className="font-semibold text-[#292323]">
                {contextBoard?.title || 'this whiteboard'}
              </span>{' '}
              and loads the elements from{' '}
              <span className="font-semibold text-[#292323]">“{pendingReplace.name}”</span>. All connected
              collaborators will see the new canvas. The board name, owner and collaborators stay the same.
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingReplace(null)}
                disabled={replacing}
                className="h-10 px-4 rounded-xl border border-[#E8DDD8] bg-white hover:bg-[#FAF6F2] text-xs font-semibold text-[#292323] transition-colors disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmReplace}
                disabled={replacing}
                className="h-10 px-4 rounded-xl bg-[#7F1D3F] hover:bg-[#651630] text-white text-xs font-bold flex items-center gap-1.5 shadow-burgundy-btn transition-colors disabled:opacity-60"
              >
                {replacing ? (
                  <span className="material-symbols-outlined text-[16px] animate-spin">progress_activity</span>
                ) : (
                  <span className="material-symbols-outlined text-[16px]">published_with_changes</span>
                )}
                Replace Canvas
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit / rename metadata modal */}
      <SaveTemplateModal
        isOpen={!!editing}
        onClose={() => setEditing(null)}
        initialTemplate={editing}
        onSaved={async () => {
          await fetchTemplates(true);
          showToast('success', 'Template updated.');
        }}
      />

      {/* Share modal */}
      <ShareTemplateModal
        isOpen={!!sharing}
        onClose={() => setSharing(null)}
        template={sharing}
        onChanged={(updated) => {
          applyTemplateUpdate(updated);
          setSharing(updated);
        }}
      />

      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-6 right-6 z-[80] max-w-sm px-4 py-3 rounded-2xl border shadow-[0_12px_40px_rgba(41,35,35,0.18)] text-xs font-semibold flex items-center gap-2 animate-fade-in-up ${
            toast.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-700'
              : 'bg-white border-[#E8DDD8] text-[#292323]'
          }`}
        >
          <span
            className={`material-symbols-outlined text-[18px] ${
              toast.type === 'error' ? 'text-red-500' : 'text-[#7F1D3F]'
            }`}
          >
            {toast.type === 'error' ? 'error' : 'check_circle'}
          </span>
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}
