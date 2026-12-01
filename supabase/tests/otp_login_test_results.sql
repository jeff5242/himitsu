-- ============================================================================
-- HiMitsu L32 Email 驗證碼登入：登入後自動接受邀請——結果表格版
-- 用法：Supabase SQL Editor 整段貼上執行，PASS/FAIL 直接顯示在 Results 表格。
-- 前置：需已執行 migration 20261201000022_otp_login.sql。
-- 安全性：測試資料用 otptest 前綴、函式內自我清除。
-- ============================================================================

CREATE OR REPLACE FUNCTION pg_temp.himitsu_otp_cleanup()
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_ids UUID[];
BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);
  SELECT array_agg(id) INTO v_ids FROM himitsu.organizations WHERE slug IN ('otptest-a', 'otptest-b');
  IF v_ids IS NOT NULL THEN
    DELETE FROM himitsu.invitations WHERE org_id = ANY(v_ids);
    DELETE FROM himitsu.organizations WHERE id = ANY(v_ids);
    DELETE FROM himitsu.audit_log WHERE org_id = ANY(v_ids);
  END IF;
  DELETE FROM auth.users WHERE email LIKE 'otptest-%@test.local';
END $$;

CREATE OR REPLACE FUNCTION pg_temp.himitsu_otp_as(p_user UUID, p_email TEXT)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'email', p_email)::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
END $$;

CREATE OR REPLACE FUNCTION pg_temp.himitsu_otp_test()
RETURNS TABLE(item TEXT, result TEXT) LANGUAGE plpgsql AS $$
DECLARE
  ORG_A CONSTANT UUID := '99999999-0000-4000-8000-000000000321';
  ORG_B CONSTANT UUID := '99999999-0000-4000-8000-000000000322';
  U_NEW CONSTANT UUID := 'ffffffff-0000-4000-8000-000000000321';
  U_OLD CONSTANT UUID := 'ffffffff-0000-4000-8000-000000000322';
  U_OTHER CONSTANT UUID := 'ffffffff-0000-4000-8000-000000000323';
  j JSON; v_n INT; v_role TEXT; v_status TEXT; v_days NUMERIC;
BEGIN
  PERFORM pg_temp.himitsu_otp_cleanup();
  INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at,
                          confirmation_token, recovery_token, email_change, email_change_token_new)
  VALUES ('00000000-0000-0000-0000-000000000000', U_NEW,'authenticated','authenticated','otptest-new@test.local','',NOW(),NOW(),NOW(),'','','',''),
         ('00000000-0000-0000-0000-000000000000', U_OLD,'authenticated','authenticated','otptest-old@test.local','',NOW(),NOW(),NOW(),'','','',''),
         ('00000000-0000-0000-0000-000000000000', U_OTHER,'authenticated','authenticated','otptest-other@test.local','',NOW(),NOW(),NOW(),'','','','');
  INSERT INTO himitsu.organizations(id, slug, name) VALUES (ORG_A, 'otptest-a', '驗證碼測試甲'), (ORG_B, 'otptest-b', '驗證碼測試乙');
  INSERT INTO himitsu.org_users(org_id, user_id, role, email) VALUES (ORG_A, U_OLD, 'viewer', 'otptest-old@test.local');

  -- 邀請：新人在甲、乙各一張（Email 大小寫不同）；舊成員在甲一張（不得改角色）；一張已過期
  INSERT INTO himitsu.invitations(org_id, email, role) VALUES
    (ORG_A, 'OTPTEST-new@test.local', 'secretary'),
    (ORG_B, 'otptest-new@test.local', 'staff'),
    (ORG_A, 'otptest-old@test.local', 'secretary');
  INSERT INTO himitsu.invitations(org_id, email, role, expires_at) VALUES
    (ORG_B, 'otptest-old@test.local', 'staff', NOW() - INTERVAL '1 day');

  -- P1：新增帳號的有效期預設 30 天
  SELECT round(extract(epoch FROM (expires_at - created_at)) / 86400) INTO v_days
    FROM himitsu.invitations WHERE org_id = ORG_B AND email = 'otptest-new@test.local';
  IF v_days = 30 THEN item := 'P1'; result := 'PASS：新增帳號 30 天內有效';
  ELSE item := 'P1'; result := format('FAIL：%s 天', v_days); END IF;
  RETURN NEXT;

  -- P2：未登入不得呼叫
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);
  j := himitsu.claim_my_invitations();
  IF j->>'error' = 'not_authenticated' THEN item := 'P2'; result := 'PASS：未登入被擋';
  ELSE item := 'P2'; result := format('FAIL：%s', j::text); END IF;
  RETURN NEXT;

  -- P3：新人登入 → 甲、乙都加入，角色照邀請；邀請標成 accepted
  PERFORM pg_temp.himitsu_otp_as(U_NEW, 'otptest-new@test.local');
  j := himitsu.claim_my_invitations();
  EXECUTE 'RESET ROLE';
  SELECT count(*) INTO v_n FROM himitsu.org_users
   WHERE user_id = U_NEW AND ((org_id = ORG_A AND role = 'secretary') OR (org_id = ORG_B AND role = 'staff'));
  IF (j->>'ok')::boolean AND json_array_length(j->'joined') = 2 AND v_n = 2
     AND NOT EXISTS (SELECT 1 FROM himitsu.invitations WHERE lower(email) = 'otptest-new@test.local' AND status <> 'accepted') THEN
    item := 'P3'; result := 'PASS：登入後兩個協會都加入，角色照邀請';
  ELSE item := 'P3'; result := format('FAIL：%s／%s', j::text, v_n); END IF;
  RETURN NEXT;

  -- P4：再呼叫一次不重複加入
  PERFORM pg_temp.himitsu_otp_as(U_NEW, 'otptest-new@test.local');
  j := himitsu.claim_my_invitations();
  EXECUTE 'RESET ROLE';
  SELECT count(*) INTO v_n FROM himitsu.org_users WHERE user_id = U_NEW;
  IF json_array_length(j->'joined') = 0 AND v_n = 2 THEN item := 'P4'; result := 'PASS：重複呼叫不重複加入';
  ELSE item := 'P4'; result := format('FAIL：%s／%s', j::text, v_n); END IF;
  RETURN NEXT;

  -- P5：已在籍者不改角色；過期邀請不加入並標成 expired
  PERFORM pg_temp.himitsu_otp_as(U_OLD, 'otptest-old@test.local');
  j := himitsu.claim_my_invitations();
  EXECUTE 'RESET ROLE';
  SELECT role INTO v_role FROM himitsu.org_users WHERE user_id = U_OLD AND org_id = ORG_A;
  SELECT status INTO v_status FROM himitsu.invitations WHERE org_id = ORG_B AND email = 'otptest-old@test.local';
  IF v_role = 'viewer' AND v_status = 'expired'
     AND NOT EXISTS (SELECT 1 FROM himitsu.org_users WHERE user_id = U_OLD AND org_id = ORG_B) THEN
    item := 'P5'; result := 'PASS：已在籍者角色不變，過期邀請不加入';
  ELSE item := 'P5'; result := format('FAIL：%s／%s／%s', j::text, v_role, v_status); END IF;
  RETURN NEXT;

  -- P6：別人登入拿不到不是寄給他的邀請
  INSERT INTO himitsu.invitations(org_id, email, role) VALUES (ORG_B, 'otptest-someone@test.local', 'staff');
  PERFORM pg_temp.himitsu_otp_as(U_OTHER, 'otptest-other@test.local');
  j := himitsu.claim_my_invitations();
  EXECUTE 'RESET ROLE';
  IF json_array_length(j->'joined') = 0
     AND NOT EXISTS (SELECT 1 FROM himitsu.org_users WHERE user_id = U_OTHER) THEN
    item := 'P6'; result := 'PASS：只接受寄給自己 Email 的邀請';
  ELSE item := 'P6'; result := format('FAIL：%s', j::text); END IF;
  RETURN NEXT;

  PERFORM pg_temp.himitsu_otp_cleanup();
  item := '收尾'; result := 'PASS：測試資料已全部清除'; RETURN NEXT;
END $$;

SELECT * FROM pg_temp.himitsu_otp_test();
