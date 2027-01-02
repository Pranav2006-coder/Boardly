import { useEffect, useState } from 'react';
import {
  BACKGROUND_PATTERNS,
  DEFAULT_BACKGROUND,
  SOLID_COLORS,
  normalizeBackground,
  normalizeHexColor,
  parseColorInput,
} from '../../utils/background';

/**
 * Background customization popover. Reuses the existing Boardly panel style.
 * The draft is previewed live on the canvas; nothing is saved until Apply.
 */
export default function BackgroundPanel({
  isOpen,
  onClose,
  background,
  onPreview,
  onApply,
  recentColors = [],
  disabled = false,
}) {
  const [draft, setDraft] = useState(background);
  const [colorInput, setColorInput] = useState(background?.color || '#ffffff');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    const next = normalizeBackground(background);
    setDraft(next);
    setColorInput(next.color);
    setError('');
  }, [isOpen, background]);

  if (!isOpen) return null;

  const updateDraft = (patch) => {
    if (disabled) return;
    const next = normalizeBackground({ ...draft, ...patch }, draft);
    setDraft(next);
    setColorInput(next.color);
    onPreview?.(next);
  };

  const handleColorText = (raw) => {
    setColorInput(raw);
    const parsed = parseColorInput(raw);
    if (parsed) {
      setError('');
      updateDraft({ color: parsed });
    } else {
      setError('Enter a HEX (#ffffff) or RGB (rgb(255, 255, 255)) colour.');
    }
  };

  const handleNativeColor = (value) => {
    const hex = normalizeHexColor(value);
    if (hex) {
      setError('');
      updateDraft({ color: hex });
    }
  };

  const handlePattern = (patternId) => {
    updateDraft({
      pattern: patternId,
      type: patternId === 'plain' ? 'solid' : 'pattern',
    });
  };

  const handleCancel = () => {
    onPreview?.(normalizeBackground(background));
    onClose?.();
  };

  const handleApply = () => {
    if (disabled) return;
    onApply?.(draft);
    onClose?.();
  };

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={handleCancel} />
      <aside
        className="fixed top-16 right-4 z-50 w-[340px] max-h-[calc(100vh-5rem)] overflow-y-auto bg-white rounded-2xl shadow-[0_12px_40px_rgba(41,35,35,0.12)] p-5 border border-[#E8DDD8] animate-fade-in-up"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[#E8DDD8] mb-4">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-[#FFF8F0] flex items-center justify-center border border-[#E8DDD8]">
              <span className="material-symbols-outlined text-[#7F1D3F] text-[16px]">palette</span>
            </div>
            <h2 className="font-headline text-base text-[#292323] font-bold tracking-tight">
              Background
            </h2>
          </div>
          <button
            type="button"
            onClick={handleCancel}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#786C6C] hover:text-[#292323] hover:bg-[#FAF6F2] transition-colors"
            title="Close"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        {/* Live preview */}
        <div className="mb-4">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#786C6C] block mb-2">
            Preview
          </span>
          <div
            className="h-20 rounded-xl border border-[#E8DDD8] relative overflow-hidden"
            style={{ backgroundColor: draft.color }}
            data-pattern={draft.pattern}
          >
            {draft.pattern === 'dots' && (
              <div
                className="absolute inset-0 opacity-70"
                style={{
                  backgroundImage: `radial-gradient(circle, #8a7d79 1.2px, transparent 1.2px)`,
                  backgroundSize: '16px 16px',
                }}
              />
            )}
            {draft.pattern === 'grid' && (
              <div
                className="absolute inset-0 opacity-50"
                style={{
                  backgroundImage:
                    'linear-gradient(to right, #b8ada8 1px, transparent 1px), linear-gradient(to bottom, #b8ada8 1px, transparent 1px)',
                  backgroundSize: '16px 16px',
                }}
              />
            )}
            {draft.pattern === 'lines' && (
              <div
                className="absolute inset-0 opacity-50"
                style={{
                  backgroundImage: 'linear-gradient(to bottom, #b8ada8 1px, transparent 1px)',
                  backgroundSize: '16px 16px',
                }}
              />
            )}
            <span className="absolute bottom-1.5 right-2 text-[10px] font-mono text-[#786C6C]">
              {draft.color}
            </span>
          </div>
        </div>

        {/* Solid colours */}
        <div className="mb-4">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#786C6C] block mb-2">
            Solid Colours
          </span>
          <div className="grid grid-cols-5 gap-2">
            {SOLID_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => updateDraft({ color: c.color })}
                disabled={disabled}
                title={`${c.label} (${c.color})`}
                className={`h-8 rounded-lg border-2 transition-all disabled:opacity-50 ${
                  draft.color === c.color
                    ? 'border-[#7F1D3F] ring-2 ring-[#7F1D3F]/20'
                    : 'border-[#E8DDD8] hover:border-[#B8AEA9]'
                }`}
                style={{ backgroundColor: c.color }}
              >
                <span className="sr-only">{c.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Custom colour picker */}
        <div className="mb-4">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#786C6C] block mb-2">
            Custom Colour
          </span>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={draft.color}
              onChange={(e) => handleNativeColor(e.target.value)}
              disabled={disabled}
              className="w-9 h-9 rounded-lg border border-[#E8DDD8] bg-white p-0.5 cursor-pointer disabled:opacity-50"
              title="Pick a colour"
            />
            <input
              type="text"
              value={colorInput}
              onChange={(e) => handleColorText(e.target.value)}
              disabled={disabled}
              placeholder="#ffffff or rgb(255, 255, 255)"
              className="flex-1 h-9 px-2.5 rounded-lg border border-[#E8DDD8] bg-[#FAF6F2] text-xs font-mono text-[#292323] outline-none focus:border-[#7F1D3F] disabled:opacity-50"
            />
          </div>
          {error && <p className="text-[10px] text-[#7F1D3F] mt-1.5">{error}</p>}
        </div>

        {/* Recent colours */}
        {recentColors.length > 0 && (
          <div className="mb-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#786C6C] block mb-2">
              Recent
            </span>
            <div className="flex flex-wrap gap-1.5">
              {recentColors.slice(0, 8).map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() => updateDraft({ color })}
                  disabled={disabled}
                  title={color}
                  className="w-6 h-6 rounded-md border border-[#E8DDD8] hover:border-[#7F1D3F] disabled:opacity-50"
                  style={{ backgroundColor: color }}
                />
              ))}
            </div>
          </div>
        )}

        {/* Patterns */}
        <div className="mb-4">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#786C6C] block mb-2">
            Background Style
          </span>
          <div className="grid grid-cols-4 gap-1.5 bg-[#FAF6F2] p-1 rounded-xl border border-[#E8DDD8]">
            {BACKGROUND_PATTERNS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handlePattern(p.id)}
                disabled={disabled}
                className={`py-1.5 text-xs font-semibold rounded-lg transition-all disabled:opacity-50 ${
                  draft.pattern === p.id
                    ? 'bg-white text-[#7F1D3F] shadow-xs font-bold'
                    : 'text-[#786C6C] hover:text-[#292323]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {disabled && (
          <p className="text-[11px] text-[#7F1D3F] bg-[#FFF8F0] border border-[#E8B7C2] rounded-xl px-3 py-2 mb-3">
            View-only or locked canvas: background changes are disabled.
          </p>
        )}

        <div className="flex items-center gap-2 pt-3 border-t border-[#E8DDD8]">
          <button
            type="button"
            onClick={() => {
              setError('');
              updateDraft(DEFAULT_BACKGROUND);
            }}
            disabled={disabled}
            className="h-9 px-3 rounded-xl bg-[#FAF6F2] hover:bg-[#FFF8F0] border border-[#E8DDD8] text-xs font-semibold text-[#292323] disabled:opacity-50"
            title="Reset to default white background"
          >
            Reset
          </button>
          <button
            type="button"
            onClick={handleCancel}
            className="flex-1 h-9 px-3 rounded-xl bg-[#FAF6F2] hover:bg-[#FFF8F0] border border-[#E8DDD8] text-xs font-semibold text-[#292323]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleApply}
            disabled={disabled}
            className="flex-1 h-9 px-3 rounded-xl bg-[#7F1D3F] hover:bg-[#651630] text-white text-xs font-semibold disabled:opacity-50"
          >
            Apply
          </button>
        </div>
      </aside>
    </>
  );
}
