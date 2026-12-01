-- ============================================================================
-- HiMitsu L32 Email 驗證碼登入＋團隊頁新增帳號（米屋 12/1：秘書登不進後台）
--
-- 改成「主辦在團隊頁新增 Email＋身分 → 對方到登入頁收 Email 驗證碼登入」：
--   * 不用密碼，也不用點邀請連結。
--   * 帳號本身由 Supabase Auth 在第一次收驗證碼時建立；本 migration 不寫 auth schema。
--   * 登入後前端呼叫 claim_my_invitations()：把寄給「目前登入 Email」的待處理邀請
--     全部接受。Email 已由驗證碼證明是本人，所以不必再比對 token。
--   * 新增帳號的有效期由 7 天改為 30 天（離活動還久，先建好帳號）。
-- 只動 himitsu schema。
-- ============================================================================

ALTER TABLE himitsu.invitations
  ALTER COLUMN expires_at SET DEFAULT NOW() + INTERVAL '30 days';

-- 接受寄給目前登入 Email 的全部待處理邀請；過期的標成 expired。
-- 回傳加入的協會清單（前端用來決定要不要重新載入協會清單）。
CREATE OR REPLACE FUNCTION himitsu.claim_my_invitations()
RETURNS JSON LANGUAGE plpgsql SECURITY DEFINER SET search_path = himitsu, pg_temp AS $$
DECLARE
  v_email TEXT := lower(COALESCE(auth.jwt()->>'email', ''));
  v_inv himitsu.invitations%ROWTYPE;
  v_joined JSON[] := ARRAY[]::JSON[];
BEGIN
  IF auth.uid() IS NULL OR v_email = '' THEN
    RETURN json_build_object('ok', false, 'error', 'not_authenticated');
  END IF;

  UPDATE himitsu.invitations SET status = 'expired'
   WHERE lower(email) = v_email AND status = 'pending' AND expires_at < NOW();

  FOR v_inv IN
    SELECT * FROM himitsu.invitations
     WHERE lower(email) = v_email AND status = 'pending'
     ORDER BY created_at
     FOR UPDATE
  LOOP
    INSERT INTO himitsu.org_users(org_id, user_id, role, status, invited_by, email)
    VALUES (v_inv.org_id, auth.uid(), v_inv.role, 'active', v_inv.invited_by, v_email)
    ON CONFLICT (org_id, user_id)
      DO UPDATE SET status = 'active', email = EXCLUDED.email;  -- 已在籍者不改角色

    UPDATE himitsu.invitations SET status = 'accepted', accepted_at = NOW()
     WHERE id = v_inv.id;

    v_joined := v_joined || (SELECT json_build_object('slug', o.slug, 'name', o.name, 'role', v_inv.role)
                               FROM himitsu.organizations o WHERE o.id = v_inv.org_id);
  END LOOP;

  RETURN json_build_object('ok', true, 'joined', to_json(v_joined));
END $$;

REVOKE ALL ON FUNCTION himitsu.claim_my_invitations() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION himitsu.claim_my_invitations() TO authenticated;
