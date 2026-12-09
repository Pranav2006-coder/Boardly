const COLOR_SWATCHES = [
  { color: '#111111', name: 'Black' },
  { color: '#FFFFFF', name: 'White' },
  { color: '#EF4444', name: 'Red' },
  { color: '#F97316', name: 'Orange' },
  { color: '#EAB308', name: 'Yellow' },
  { color: '#22C55E', name: 'Green' },
  { color: '#14B8A6', name: 'Teal' },
  { color: '#0EA5E9', name: 'Sky Blue' },
  { color: '#3B82F6', name: 'Blue' },
  { color: '#8B5CF6', name: 'Violet' },
  { color: '#EC4899', name: 'Pink' },
  { color: '#A855F7', name: 'Purple' },
];

/**
 * Reusable Color & Stroke Palette for Whiteboard
 * Dark Charcoal surface (#292524)
 */
export default function ColorPicker({
  activeColor,
  onChangeColor,
  strokeWidth,
  onChangeStrokeWidth,
  isDashed,
  onToggleDashed,
  className = '',
}) {

  return (
    <div
      className={`
        bg-[#292524]/95 backdrop-blur-xl px-4 py-2 rounded-2xl
        shadow-[0_12px_40px_rgba(0,0,0,0.35)] flex items-center gap-3
        border border-stone-700/60
        ${className}
      `}
    >
      {/* Swatches */}
      <div className="flex items-center gap-1.5">
        {COLOR_SWATCHES.map((s) => (
          <button
            key={s.color}
            type="button"
            onClick={() => onChangeColor(s.color)}
            style={{ backgroundColor: s.color }}
            className={`w-6 h-6 rounded-full transition-transform ${
              activeColor === s.color
                ? 'ring-2 ring-offset-2 ring-offset-[#292524] ring-[#E8B7C2] scale-110 shadow-xs'
                : 'hover:scale-110'
            }`}
            title={s.name}
          />
        ))}

        <input
          type="color"
          value={activeColor}
          onChange={(e) => onChangeColor(e.target.value)}
          className="w-6 h-6 rounded-full overflow-hidden cursor-pointer border-0 p-0 ring-1 ring-stone-600 bg-transparent"
          title="Custom Color"
        />
      </div>

      <span className="w-px h-5 bg-stone-700" />

      {/* Continuous Stroke Width Slider */}
      <div className="flex items-center gap-2 min-w-[150px]">
        <input
          type="range"
          min="1"
          max="20"
          step="0.5"
          value={strokeWidth}
          onChange={(e) => onChangeStrokeWidth(Number(e.target.value))}
          className="w-24 h-1.5 cursor-pointer accent-white"
          title="Pen tip size"
          aria-label="Pen tip size"
        />
        <span className="min-w-[34px] text-right text-[11px] font-mono font-bold text-white">
          {strokeWidth}px
        </span>
      </div>

      <span className="w-px h-5 bg-stone-700" />

      {/* Solid vs Dashed */}
      <div className="flex items-center gap-1 text-[#D6CECA]">
        <button
          type="button"
          onClick={() => onToggleDashed(false)}
          className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors ${
            !isDashed ? 'bg-[#7F1D3F] text-white font-bold' : 'text-[#D6CECA] hover:text-white hover:bg-stone-800'
          }`}
          title="Solid line"
        >
          <span className="material-symbols-outlined text-[18px]">horizontal_rule</span>
        </button>
        <button
          type="button"
          onClick={() => onToggleDashed(true)}
          className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors ${
            isDashed ? 'bg-[#7F1D3F] text-white font-bold' : 'text-[#D6CECA] hover:text-white hover:bg-stone-800'
          }`}
          title="Dashed line"
        >
          <span className="material-symbols-outlined text-[18px]">line_style</span>
        </button>
      </div>
    </div>
  );
}
