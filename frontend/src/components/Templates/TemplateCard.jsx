import TemplatePreview from './TemplatePreview';
import { categoryLabel } from '../../utils/elements';

/**
 * Gallery card for a template. Shows a live preview of the real canvas
 * elements (or the optional uploaded thumbnail), name, description and actions.
 */
export default function TemplateCard({ template, onOpen, onToggleStar, actions }) {
  const isUserTemplate = !template.isSystem;

  return (
    <div
      onClick={() => onOpen(template)}
      className="group bg-white rounded-2xl overflow-hidden border border-[#E8DDD8] hover:border-[#7F1D3F] shadow-[0_6px_18px_rgba(41,35,35,0.06)] hover:shadow-[0_18px_36px_rgba(127,29,63,0.16)] transition-all duration-200 cursor-pointer flex flex-col hover:-translate-y-1"
    >
      {/* Preview */}
      <div
        className="relative aspect-[16/10] overflow-hidden border-b border-[#E8DDD8]"
        style={{ backgroundColor: template.background || '#ffffff' }}
      >
        {template.thumbnail ? (
          <img
            src={template.thumbnail}
            alt={`${template.name} thumbnail`}
            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
          />
        ) : (
          <div className="w-full h-full p-2 group-hover:scale-[1.03] transition-transform duration-300">
            <TemplatePreview
              elements={template.elements}
              background={template.background}
              showBackground={false}
            />
          </div>
        )}

        {/* Category badge */}
        <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-white/95 backdrop-blur text-[10px] font-bold uppercase tracking-wider text-[#7F1D3F] border border-[#E8DDD8] shadow-xs">
          {categoryLabel(template.category)}
        </span>

        {/* Star button */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleStar(template);
          }}
          className={`absolute top-2.5 right-2.5 w-8 h-8 rounded-full flex items-center justify-center transition-all ${
            template.isStarred
              ? 'text-[#7F1D3F] bg-white shadow-xs scale-105'
              : 'text-[#B8AEA9] bg-white/80 hover:bg-white hover:text-[#7F1D3F]'
          }`}
          title={template.isStarred ? 'Remove from favourites' : 'Add to favourites'}
          aria-label={template.isStarred ? 'Remove from favourites' : 'Add to favourites'}
        >
          <span className="material-symbols-outlined text-[18px]">
            {template.isStarred ? 'star' : 'star_border'}
          </span>
        </button>

        {/* Badges */}
        <div className="absolute bottom-2.5 left-3 flex items-center gap-1.5">
          {template.featured && (
            <span className="px-2 py-0.5 rounded-full bg-[#7F1D3F] text-white text-[10px] font-bold uppercase tracking-wider shadow-xs">
              Featured
            </span>
          )}
          {template.popular && (
            <span className="px-2 py-0.5 rounded-full bg-[#FFF8F0] text-[#7F1D3F] text-[10px] font-bold uppercase tracking-wider border border-[#E8B7C2] shadow-xs">
              Popular
            </span>
          )}
          {isUserTemplate && template.isOwner && (
            <span className="px-2 py-0.5 rounded-full bg-black/85 text-white text-[10px] font-bold uppercase tracking-wider shadow-xs">
              Mine
            </span>
          )}
          {isUserTemplate && template.isShared && (
            <span className="px-2 py-0.5 rounded-full bg-black/85 text-white text-[10px] font-bold uppercase tracking-wider shadow-xs">
              Shared
            </span>
          )}
        </div>
      </div>

      {/* Meta */}
      <div className="p-4 flex flex-col gap-1.5 flex-1">
        <h4 className="font-headline font-bold text-[15px] text-[#292323] group-hover:text-[#7F1D3F] transition-colors leading-snug line-clamp-1">
          {template.name}
        </h4>
        <p className="text-xs text-[#786C6C] leading-relaxed line-clamp-2 min-h-[32px]">
          {template.description || 'No description yet.'}
        </p>

        <div className="mt-auto pt-3 flex items-center justify-between text-[11px] text-[#786C6C] border-t border-[#E8DDD8]">
          <span className="flex items-center gap-1 font-medium">
            <span className="material-symbols-outlined text-[14px]">widgets</span>
            {template.elementCount ?? template.elements?.length ?? 0} elements
          </span>
          <span className="flex items-center gap-1 font-medium">
            <span className="material-symbols-outlined text-[14px]">bolt</span>
            Used {template.usageCount || 0} times
          </span>
        </div>

        {actions && (
          <div
            className="flex items-center gap-1.5 pt-2.5 mt-1 border-t border-[#E8DDD8]"
            onClick={(e) => e.stopPropagation()}
          >
            {actions}
          </div>
        )}
      </div>
    </div>
  );
}
