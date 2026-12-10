import { useState } from 'react';
import { INVITABLE_ROLES, ROLE_LABELS } from '../../lib/roles';
import type { Role } from '../../lib/roles';
import type { OrgUser } from '../../lib/types';

interface TeamMemberRowProps {
  member: OrgUser;
  isEditable: boolean;
  onSaveRole: (member: OrgUser, role: Role) => Promise<void>;
}

/** 團隊帳號一列：可改身分時顯示下拉選單，選了不同身分才出現「儲存」 */
export default function TeamMemberRow({ member, isEditable, onSaveRole }: TeamMemberRowProps) {
  const [draft, setDraft] = useState<Role>(member.role);
  const [isSaving, setIsSaving] = useState(false);
  const name = member.email ?? member.user_id.slice(0, 8);

  const handleSave = async () => {
    setIsSaving(true);
    await onSaveRole(member, draft);
    setIsSaving(false);
  };

  return (
    <div className="p-3 flex flex-wrap items-center gap-3">
      <span className="font-medium">{name}</span>
      {isEditable ? (
        <select
          value={draft}
          onChange={(e) => setDraft(e.target.value as Role)}
          aria-label={`${name} 的身分`}
          className="rounded border border-stone-300 px-2 py-0.5 text-xs"
        >
          {INVITABLE_ROLES.map((r) => (
            <option key={r} value={r}>{ROLE_LABELS[r]}</option>
          ))}
        </select>
      ) : (
        <span className="text-xs rounded-full bg-stone-100 px-2 py-0.5 text-stone-500">{ROLE_LABELS[member.role]}</span>
      )}
      {isEditable && draft !== member.role && (
        <>
          <button type="button" onClick={() => void handleSave()} disabled={isSaving}
            className="rounded bg-amber-600 px-3 py-0.5 text-xs font-bold text-white disabled:opacity-50">
            儲存
          </button>
          <button type="button" onClick={() => setDraft(member.role)} className="text-xs text-stone-500">取消</button>
        </>
      )}
      {member.status !== 'active' && <span className="text-xs text-red-500">{member.status}</span>}
    </div>
  );
}
