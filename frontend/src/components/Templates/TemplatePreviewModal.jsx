import { useState } from 'react';
import TemplatePreview from './TemplatePreview';
import { categoryLabel } from '../../utils/elements';

/**
 * Full template preview with the real layout, description and category.
 * Preview never creates a board; only "Use this template" does.
 */
export default function TemplatePreviewModal({
  template,
  onClose,
  onUse,
  onToggleStar,
  onDuplicate,
  onEdit,
  onDelete,
  busy = false,
  useLabel = 'Use this template',
  useDisabled = false,
}) {
  const [using, setUsing] = useState(false);
  const [duplicating, setDuplicating] = useState(false);

  if (!template) return null;

  const handleUse = async () => {
    setUsing(true);
    try {
      await onUse(template);
    } finally {
      setUsing(false);
    }
  };

  const handleDuplicate = async () => {
    setDuplicating(true);
    try {
      await onDuplicate(template);
    } finally {
      setDuplicating(false);
    }
  };

  const ownerName = template.isSystem
    ? 'Boardly'
    : template.isOwner
      ? 'You'
      : template.owner?.name || 'Shared with you';

  return (
    <div className="fixed inset-0 z-[70] bg-[#292323]/50 backdrop-blur-sm overflow-y-auto p-4 sm:p-6">
      <div className="max-w-6xl mx-auto bg-white rounded-3xl border border-[#E8DDD8] shadow-[0_24px_64px_-12px_rgba(41,35,35,0.35)] overflow-hidden my-2 sm:my-6">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[#E8DDD8] bg-[#FFF8F0]/60">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-[#292323] hover:bg-white border border-transparent hover:border-[#E8DDD8] transition-colors"
          >
            <span className="material-symbols-outlined text-[18px]">arrow_back</span>
            Back to templates
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-[#786C6C] hover:text-[#292323] hover:bg-white transition-colors"
            aria-label="Close preview"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        <div className="grid lg:grid-cols-[1fr_350px]">
          {/* Layout preview */}
          <div className="p-4 sm:p-6 bg-[#FAF6F2]">
            <div
              className="w-full aspect-[16/10] rounded-2xl border border-[#E8DDD8] overflow-hidden shadow-xs"
              style={{ backgroundColor: template.background || '#ffffff' }}
            >
              {template.thumbnail ? (
                <img
                  src={template.thumbnail}
                  alt={`${template.name} thumbnail`}
                  className="w-full h-full object-cover"
                />
              ) : (
                <TemplatePreview
                  elements={template.elements}
                  background={template.background}
                  showBackground={!template.thumbnail}
                />
              )}
            </div>
            <p className="mt-3 text-[11px] text-[#786C6C] flex items-center gap-1.5">
              <span className="material-symbols-outlined text-[14px]">info</span>
              This preview uses the real canvas elements. Every element can be edited after you create the board.
            </p>
          </div>

          {/* Details */}
          <aside className="p-5 sm:p-6 border-t lg:border-t-0 lg:border-l border-[#E8DDD8] flex flex-col gap-4">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2.5 py-1 rounded-full bg-[#FFF8F0] text-[10px] font-bold uppercase tracking-wider text-[#7F1D3F] border border-[#E8B7C2]/60">
                {categoryLabel(template.category)}
              </span>
              {template.featured && (
                <span className="px-2.5 py-1 rounded-full bg-[#7F1D3F] text-white text-[10px] font-bold uppercase tracking-wider">
                  Featured
                </span>
              )}
              {template.popular && (
                <span className="px-2.5 py-1 rounded-full bg-black text-white text-[10px] font-bold uppercase tracking-wider">
                  Popular
                </span>
              )}
            </div>

            <div>
              <h2 className="font-headline font-extrabold text-2xl text-[#292323] tracking-tight leading-tight">
                {template.name}
              </h2>
              <p className="text-sm text-[#786C6C] mt-2 leading-relaxed">
                {template.description || 'No description yet.'}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-[#FAF6F2] border border-[#E8DDD8] px-3 py-2.5">
                <div className="text-[10px] uppercase tracking-wider font-bold text-[#786C6C]">Elements</div>
                <div className="text-sm font-bold text-[#292323] mt-0.5">
                  {template.elementCount ?? template.elements?.length ?? 0}
                </div>
              </div>
              <div className="rounded-xl bg-[#FAF6F2] border border-[#E8DDD8] px-3 py-2.5">
                <div className="text-[10px] uppercase tracking-wider font-bold text-[#786C6C]">Created by</div>
                <div className="text-sm font-bold text-[#292323] mt-0.5 truncate">{ownerName}</div>
              </div>
            </div>

            {template.isShared && template.owner?.name && (
              <div className="rounded-xl bg-[#FFF8F0] border border-[#E8B7C2]/60 px-3 py-2.5 text-xs text-[#7F1D3F] flex items-center gap-2">
                <span className="material-symbols-outlined text-[16px]">group</span>
                Shared with you by {template.owner.name}
              </div>
            )}

            {template.keywords?.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {template.keywords.slice(0, 6).map((k) => (
                  <span
                    key={k}
                    className="px-2 py-0.5 rounded-full bg-[#FAF6F2] border border-[#E8DDD8] text-[10px] text-[#786C6C] font-medium"
                  >
                    #{k}
                  </span>
                ))}
              </div>
            )}

            <div className="flex flex-col gap-2.5 mt-auto pt-2">
              <button
                type="button"
                onClick={handleUse}
                disabled={using || busy || useDisabled}
                title={useDisabled ? 'View-only users cannot replace the canvas' : undefined}
                className="w-full h-12 rounded-xl bg-[#7F1D3F] hover:bg-[#651630] disabled:opacity-60 disabled:cursor-not-allowed text-white font-bold text-sm flex items-center justify-center gap-2 shadow-burgundy-btn transition-colors active:scale-[0.99]"
              >
                {using ? (
                  <span className="material-symbols-outlined text-[20px] animate-spin">progress_activity</span>
                ) : (
                  <span className="material-symbols-outlined text-[20px]">add_box</span>
                )}
                {useLabel}
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onToggleStar(template)}
                  className={`h-10 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                    template.isStarred
                      ? 'bg-[#FFF8F0] border-[#E8B7C2] text-[#7F1D3F]'
                      : 'bg-white border-[#E8DDD8] text-[#786C6C] hover:text-[#7F1D3F] hover:border-[#E8B7C2]'
                  }`}
                >
                  <span className="material-symbols-outlined text-[18px]">
                    {template.isStarred ? 'star' : 'star_border'}
                  </span>
                  {template.isStarred ? 'Favourite' : 'Favourite'}
                </button>
                <button
                  type="button"
                  onClick={handleDuplicate}
                  disabled={duplicating}
                  className="h-10 rounded-xl border border-[#E8DDD8] bg-white hover:bg-[#FFF8F0] hover:border-[#E8B7C2] text-xs font-semibold text-[#292323] hover:text-[#7F1D3F] flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
                >
                  {duplicating ? (
                    <span className="material-symbols-outlined text-[16px] animate-spin">progress_activity</span>
                  ) : (
                    <span className="material-symbols-outlined text-[16px]">content_copy</span>
                  )}
                  Duplicate
                </button>
              </div>

              {template.canEdit && (
                <div className="grid grid-cols-2 gap-2 pt-2 mt-1 border-t border-[#E8DDD8]">
                  <button
                    type="button"
                    onClick={() => onEdit(template)}
                    className="h-9 rounded-xl border border-[#E8DDD8] bg-white hover:bg-[#FAF6F2] text-xs font-semibold text-[#292323] flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <span className="material-symbols-outlined text-[16px]">edit</span>
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(template)}
                    className="h-9 rounded-xl border border-[#E8DDD8] bg-white hover:bg-red-50 hover:border-red-200 hover:text-red-600 text-xs font-semibold text-[#786C6C] flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <span className="material-symbols-outlined text-[16px]">delete</span>
                    Delete
                  </button>
                </div>
              )}

              {template.isSystem && (
                <p className="text-[11px] text-[#786C6C] text-center leading-relaxed">
                  Boardly templates are shared with everyone and cannot be changed.
                  Use <span className="font-semibold text-[#7F1D3F]">Duplicate</span> to keep your own editable copy.
                </p>
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
