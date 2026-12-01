import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import type { Organization } from '../lib/types';
import { FEATURE_KEYS } from '../lib/features';

export default function OrgListPage() {
  const { session } = useAuth();
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [claimError, setClaimError] = useState<string | null>(null);
  // 關閉「會員」功能的協會：主按鈕改進「活動」
  const [membersOff, setMembersOff] = useState<ReadonlySet<string>>(new Set());

  const reload = useCallback(async () => {
    // 主辦在團隊頁新增的帳號：登入後自動加入（Email 已由驗證碼證明是本人）。
    // 失敗不擋協會清單，只在頁面上提示。
    const { error: claimFailure } = await supabase.rpc('claim_my_invitations');
    setClaimError(claimFailure ? claimFailure.message : null);
    const [{ data }, { data: flagRows }] = await Promise.all([
      supabase.from('organizations').select('*').order('created_at'),
      supabase.from('org_settings').select('org_id, value').eq('key', FEATURE_KEYS.members),
    ]);
    setOrgs(data ?? []);
    setMembersOff(new Set(((flagRows ?? []) as { org_id: string; value: unknown }[])
      .filter((r) => r.value === false).map((r) => r.org_id)));
    setIsLoading(false);
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return (
    <main className="min-h-screen bg-stone-50 text-stone-800">
      <div className="max-w-2xl mx-auto p-6 space-y-6">
        <header className="flex items-center justify-between">
          <h1 className="text-2xl font-black">🐝 我的協會</h1>
          <div className="text-sm text-stone-500 flex items-center gap-3">
            <span>{session?.user.email}</span>
            <button
              onClick={() => void supabase.auth.signOut()}
              className="rounded border border-stone-300 px-2 py-1 hover:bg-stone-100"
            >
              登出
            </button>
          </div>
        </header>

        <section className="bg-white rounded-xl shadow p-5">
          {isLoading && <p className="text-stone-400">載入中…</p>}
          {claimError && <p className="text-xs text-red-500">自動加入協會失敗：{claimError}</p>}
          {!isLoading && orgs.length === 0 && (
            <p className="text-stone-500">還沒有協會。請主辦在「團隊」頁新增你的 Email，再重新整理本頁；或自己開一個新協會。</p>
          )}
          <ul className="divide-y divide-stone-100">
            {orgs.map((org) => (
              <li key={org.id} className="py-3 flex items-center justify-between">
                <div>
                  <p className="font-bold">{org.name}</p>
                  <p className="text-xs text-stone-400">/{org.slug}</p>
                </div>
                <div className="flex gap-2 text-sm">
                  <Link
                    to={`/o/${org.slug}/${membersOff.has(org.id) ? 'events' : 'members'}`}
                    className="rounded bg-amber-600 px-3 py-1.5 text-white hover:bg-amber-700"
                  >
                    {membersOff.has(org.id) ? '活動' : '會員'}
                  </Link>
                  <Link
                    to={`/o/${org.slug}/team`}
                    className="rounded border border-stone-300 px-3 py-1.5 hover:bg-stone-100"
                  >
                    團隊
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <Link
          to="/new"
          className="block text-center rounded-xl border-2 border-dashed border-stone-300 py-4 text-stone-500 hover:border-amber-500 hover:text-amber-700"
        >
          ＋ 開新協會（精靈：名稱 → 代號 → LOGO → 主題色）
        </Link>
      </div>
    </main>
  );
}
