import { useEffect, useState } from 'react';
import { Modal, Input, Button } from '../common';
import { TEMPLATE_CATEGORY_OPTIONS } from '../../utils/elements';
import { templateApi } from '../../services/api';

/**
 * Save a board as a personal template, or edit an existing personal template.
 * Supports name, description, category and an optional image thumbnail.
 */
export default function SaveTemplateModal({
  isOpen,
  onClose,
  onSaved,
  boardId = null,
  elements = null,
  initialTemplate = null,
}) {
  const isEdit = Boolean(initialTemplate);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('brainstorming');
  const [thumbnail, setThumbnail] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setName(initialTemplate?.name || '');
    setDescription(initialTemplate?.description || '');
    setCategory(initialTemplate?.category || 'brainstorming');
    setThumbnail(initialTemplate?.thumbnail || '');
    setError('');
    setSaving(false);
  }, [isOpen, initialTemplate]);

  const handleThumbnail = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please choose an image file.');
      return;
    }
    if (file.size > 1_100_000) {
      setError('Image is too large. Choose an image under 1 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setThumbnail(typeof reader.result === 'string' ? reader.result : '');
      setError('');
    };
    reader.onerror = () => setError('Could not read the image file.');
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Template name is required.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload = {
        name: name.trim(),
        description: description.trim(),
        category,
        thumbnail,
      };
      let saved;
      if (isEdit) {
        saved = await templateApi.updateTemplate(initialTemplate.id || initialTemplate._id, payload);
      } else {
        saved = await templateApi.createTemplate({
          ...payload,
          ...(boardId ? { boardId } : {}),
          ...(Array.isArray(elements) ? { elements } : {}),
        });
      }
      if (onSaved) onSaved(saved);
      onClose();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not save the template. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isEdit ? 'Edit Template' : 'Save as Template'}
      subtitle={
        isEdit
          ? 'Update the name, description, category or thumbnail of your template.'
          : 'Save the current canvas as a reusable personal template. It stays private to you.'
      }
      maxWidth="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <Input
          label="TEMPLATE NAME"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Product Workshop Board"
          maxLength={80}
          icon={<span className="material-symbols-outlined text-[18px]">bookmark</span>}
        />

        <div>
          <label className="text-xs font-semibold text-[#292323] tracking-wide block mb-1.5">
            DESCRIPTION
          </label>
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What is this template for? How should a team use it?"
            maxLength={600}
            className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DDD8] bg-white text-sm text-[#292323] placeholder:text-[#786C6C]/60 outline-none focus:border-[#7F1D3F] focus:ring-2 focus:ring-[#7F1D3F]/15 transition-all resize-none"
          />
        </div>

        <div>
          <label className="text-xs font-semibold text-[#292323] tracking-wide block mb-1.5">
            CATEGORY
          </label>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full h-10 px-3.5 rounded-xl border border-[#E8DDD8] bg-white text-sm text-[#292323] outline-none focus:border-[#7F1D3F] focus:ring-2 focus:ring-[#7F1D3F]/15 transition-all cursor-pointer"
          >
            {TEMPLATE_CATEGORY_OPTIONS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="text-xs font-semibold text-[#292323] tracking-wide block mb-1.5">
            THUMBNAIL (OPTIONAL)
          </label>
          <div className="flex items-center gap-3">
            <div className="w-28 aspect-[16/10] rounded-xl border border-dashed border-[#E8DDD8] bg-[#FAF6F2] overflow-hidden flex items-center justify-center shrink-0">
              {thumbnail ? (
                <img src={thumbnail} alt="Template thumbnail" className="w-full h-full object-cover" />
              ) : (
                <span className="material-symbols-outlined text-[24px] text-[#B8AEA9]">image</span>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E8DDD8] bg-white hover:bg-[#FFF8F0] text-xs font-semibold text-[#7F1D3F] cursor-pointer transition-colors w-fit">
                <span className="material-symbols-outlined text-[16px]">upload</span>
                Choose image
                <input type="file" accept="image/*" onChange={handleThumbnail} className="hidden" />
              </label>
              {thumbnail && (
                <button
                  type="button"
                  onClick={() => setThumbnail('')}
                  className="text-[11px] text-[#786C6C] hover:text-[#7F1D3F] underline w-fit"
                >
                  Remove thumbnail
                </button>
              )}
              <span className="text-[11px] text-[#786C6C]">
                Without an image, Boardly shows a live preview of the canvas.
              </span>
            </div>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#E8DDD8]">
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={saving}
            icon={<span className="material-symbols-outlined text-[18px]">bookmark_add</span>}
          >
            {isEdit ? 'Save Changes' : 'Save Template'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
