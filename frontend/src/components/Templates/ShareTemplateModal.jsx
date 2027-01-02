import { useState } from 'react';
import { Modal, Input, Button } from '../common';
import { templateApi } from '../../services/api';

/**
 * Share a personal template with another Boardly user by email.
 * Only the owner can change sharing; the backend enforces this too.
 */
export default function ShareTemplateModal({ isOpen, onClose, template, onChanged }) {
  const [email, setEmail] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  if (!isOpen || !template) return null;

  const sharedWith = template.sharedWith || [];

  const handleShare = async (e) => {
    e.preventDefault();
    const target = email.trim().toLowerCase();
    if (!target) {
      setError('Enter the email of a Boardly user.');
      return;
    }
    setWorking(true);
    setError('');
    setNotice('');
    try {
      const res = await templateApi.shareTemplate(template.id || template._id, target);
      setEmail('');
      setNotice(`Shared with ${res.sharedWithUser?.email || target}.`);
      if (onChanged) onChanged(res.template);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not share the template.');
    } finally {
      setWorking(false);
    }
  };

  const handleRemove = async (userEmail) => {
    setWorking(true);
    setError('');
    setNotice('');
    try {
      const updated = await templateApi.unshareTemplate(template.id || template._id, userEmail);
      setNotice('Access removed.');
      if (onChanged) onChanged(updated);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not remove access.');
    } finally {
      setWorking(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Share Template"
      subtitle={`Share "${template.name}" with another Boardly user. They can preview, star, duplicate and use it. They cannot edit or delete it.`}
      maxWidth="md"
    >
      <form onSubmit={handleShare} className="space-y-3">
        <Input
          label="EMAIL ADDRESS"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="teammate@example.com"
          icon={<span className="material-symbols-outlined text-[18px]">person_add</span>}
        />
        <div className="flex justify-end">
          <Button
            type="submit"
            variant="primary"
            size="sm"
            loading={working}
            icon={<span className="material-symbols-outlined text-[16px]">share</span>}
          >
            Share Template
          </Button>
        </div>
      </form>

      {error && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}
      {notice && (
        <div className="p-3 rounded-xl bg-[#FFF8F0] border border-[#E8B7C2]/60 text-xs text-[#7F1D3F]">
          {notice}
        </div>
      )}

      <div className="pt-1">
        <div className="text-xs font-bold uppercase tracking-wider text-[#786C6C] mb-2">
          Shared with ({sharedWith.length})
        </div>
        {sharedWith.length === 0 ? (
          <div className="text-xs text-[#786C6C] bg-[#FAF6F2] border border-[#E8DDD8] rounded-xl px-3 py-3">
            This template is private. Only you can see it right now.
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {sharedWith.map((u) => (
              <div
                key={u.id}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-[#E8DDD8] bg-white"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#292323] truncate">{u.name || 'Boardly user'}</div>
                  <div className="text-[11px] text-[#786C6C] truncate">{u.email || u.id}</div>
                </div>
                <button
                  type="button"
                  onClick={() => handleRemove(u.email)}
                  disabled={working || !u.email}
                  className="text-[11px] font-semibold text-[#786C6C] hover:text-red-600 px-2 py-1 rounded-lg hover:bg-red-50 transition-colors"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
