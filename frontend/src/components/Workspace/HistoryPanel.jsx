function formatTime(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

/**
 * Canvas History panel. Reuses the existing dropdown style (Canvas Settings).
 * Lists completed actions with name and time. Selecting an entry restores the
 * canvas state right after that action.
 */
export default function HistoryPanel({
  isOpen,
  onClose,
  undoEntries = [],
  redoEntries = [],
  onUndo,
  onRedo,
  onJump,
  canUndo = false,
  canRedo = false,
  busy = false,
  disabled = false,
}) {
  if (!isOpen) return null;
  const actionsDisabled = disabled || busy;

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <aside
        className="fixed top-16 right-4 z-50 w-[320px] bg-white rounded-2xl shadow-[0_12px_40px_rgba(41,35,35,0.12)] p-5 border border-[#E8DDD8] animate-fade-in-up"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[#E8DDD8] mb-4">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-[#FFF8F0] flex items-center justify-center border border-[#E8DDD8]">
              <span className="material-symbols-outlined text-[#7F1D3F] text-[16px]">history</span>
            </div>
            <h2 className="font-headline text-base text-[#292323] font-bold tracking-tight">
              History
            </h2>
          </div>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#786C6C] hover:text-[#292323] hover:bg-[#FAF6F2] transition-colors"
            title="Close"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        <div className="flex items-center gap-2 mb-4">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo || actionsDisabled}
            className="flex-1 h-9 px-3 rounded-xl bg-[#FAF6F2] hover:bg-[#FFF8F0] border border-[#E8DDD8] text-xs font-semibold text-[#292323] disabled:opacity-45 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 transition-colors"
          >
            <span className="material-symbols-outlined text-[16px]">undo</span>
            Undo
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo || actionsDisabled}
            className="flex-1 h-9 px-3 rounded-xl bg-[#FAF6F2] hover:bg-[#FFF8F0] border border-[#E8DDD8] text-xs font-semibold text-[#292323] disabled:opacity-45 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 transition-colors"
          >
            <span className="material-symbols-outlined text-[16px]">redo</span>
            Redo
          </button>
        </div>

        {disabled && (
          <p className="text-[11px] text-[#7F1D3F] bg-[#FFF8F0] border border-[#E8B7C2] rounded-xl px-3 py-2 mb-3">
            View-only or locked canvas: history actions are disabled.
          </p>
        )}

        <div className="max-h-[340px] overflow-y-auto -mx-1 px-1">
          {undoEntries.length === 0 && redoEntries.length === 0 && (
            <p className="text-xs text-[#786C6C] text-center py-6">
              No history yet. Canvas actions will appear here.
            </p>
          )}

          {undoEntries.length > 0 && (
            <ul className="space-y-1">
              {undoEntries
                .map((entry, index) => ({ entry, index }))
                .reverse()
                .map(({ entry, index }) => (
                  <li key={entry.id}>
                    <button
                      type="button"
                      onClick={() => onJump && onJump(index)}
                      disabled={actionsDisabled}
                      title="Restore canvas to this point"
                      className="w-full text-left px-2.5 py-2 rounded-xl hover:bg-[#FFF8F0] border border-transparent hover:border-[#E8DDD8] transition-colors disabled:opacity-45 disabled:cursor-not-allowed flex items-center justify-between gap-2"
                    >
                      <span className="text-xs font-semibold text-[#292323] truncate">
                        {entry.label}
                      </span>
                      <span className="text-[10px] font-mono text-[#786C6C] shrink-0">
                        {formatTime(entry.timestamp)}
                      </span>
                    </button>
                  </li>
                ))}
            </ul>
          )}

          {redoEntries.length > 0 && (
            <div className="mt-3 pt-3 border-t border-[#E8DDD8]">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#786C6C] mb-1.5 px-2.5">
                Undone (use Redo)
              </p>
              <ul className="space-y-1">
                {redoEntries
                  .slice()
                  .reverse()
                  .map((entry) => (
                    <li
                      key={entry.id}
                      className="px-2.5 py-2 rounded-xl opacity-55 flex items-center justify-between gap-2"
                    >
                      <span className="text-xs font-semibold text-[#786C6C] truncate">
                        {entry.label}
                      </span>
                      <span className="text-[10px] font-mono text-[#786C6C] shrink-0">
                        {formatTime(entry.timestamp)}
                      </span>
                    </li>
                  ))}
              </ul>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
