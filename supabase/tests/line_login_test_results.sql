-- ============================================================================
-- HiMitsu L31 LINE Login 版邀請卡測試——結果表格版
-- 用法：Supabase SQL Editor 整段貼上執行，PASS/FAIL 直接顯示在 Results 表格。
-- 前置：需已執行 migration 20261201000021_line_login.sql。
-- 安全性：測試資料用 lntest 前綴、函式內自我清除。
-- ============================================================================

CREATE OR REPLACE FUNCTION pg_temp.himitsu_ln_cleanup()
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_ids UUID[];
BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);
  SELECT array_agg(id) INTO v_ids FROM himitsu.organizations WHERE slug = 'lntest';
  IF v_ids IS NOT NULL THEN
    DELETE FROM himitsu.organizations WHERE id = ANY(v_ids);
    DELETE FROM himitsu.audit_log WHERE org_id = ANY(v_ids);
  END IF;
  DELETE FROM auth.users WHERE email LIKE 'lntest-%@test.local';
END $$;

CREATE OR REPLACE FUNCTION pg_temp.himitsu_ln_as(p_user UUID)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE 'RESET ROLE';
  IF p_user IS NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    EXECUTE 'SET LOCAL ROLE anon';
  ELSE
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.himitsu_ln_test()
RETURNS TABLE(item TEXT, result TEXT) LANGUAGE plpgsql AS $$
DECLARE
  ORG CONSTANT UUID := '99999999-0000-4000-8000-000000000031';
  U_SEC CONSTANT UUID := 'ffffffff-0000-4000-8000-000000000311';
  LINE_A CONSTANT TEXT := 'U0123456789abcdef0123456789abcdef';
  LINE_B CONSTANT TEXT := 'Ufedcba9876543210fedcba9876543210';
  v_event UUID; v_a UUID; v_token UUID; v_public UUID; v_reg UUID; j JSON; v_text TEXT;
BEGIN
  PERFORM pg_temp.himitsu_ln_cleanup();
  INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at,
                          confirmation_token, recovery_token, email_change, email_change_token_new)
  VALUES ('00000000-0000-0000-0000-000000000000', U_SEC,'authenticated','authenticated','lntest-sec@test.local','x',NOW(),NOW(),NOW(),'','','','');
  INSERT INTO himitsu.organizations(id, slug, name) VALUES (ORG, 'lntest', 'LINE 登入測試');
  INSERT INTO himitsu.org_users(org_id, user_id, role, email) VALUES (ORG, U_SEC, 'secretary', 'lntest-sec@test.local');
  INSERT INTO himitsu.events(org_id, name, kind) VALUES (ORG, '測試旺年會', 'banquet') RETURNING id INTO v_event;
  INSERT INTO himitsu.event_attendees(org_id, event_id, category, source, guest_name)
  VALUES (ORG, v_event, 'guest', 'import', '王董') RETURNING id, invite_token INTO v_a, v_token;
  INSERT INTO himitsu.event_invitations(event_id, org_id, is_enabled, is_public_open, liff_id)
  VALUES (v_event, ORG, true, true, '2001234567-AbCdEfGh') RETURNING public_token INTO v_public;

  -- N1：LIFF ID 格式檢查
  BEGIN
    UPDATE himitsu.event_invitations SET liff_id = 'not-a-liff' WHERE event_id = v_event;
    item := 'N1'; result := 'FAIL：錯誤的 LIFF ID 竟可存入！';
  EXCEPTION WHEN check_violation THEN
    item := 'N1'; result := 'PASS：LIFF ID 格式不符被擋';
  END;
  RETURN NEXT;

  -- N2：卡片回傳 LIFF ID；尚未綁定
  PERFORM pg_temp.himitsu_ln_as(NULL);
  j := himitsu.get_invitation(v_token);
  IF j->'card'->>'liff_id' = '2001234567-AbCdEfGh' AND (j->'guest'->>'line_linked')::boolean = false THEN
    item := 'N2'; result := 'PASS：卡片帶 LIFF ID、顯示尚未綁定';
  ELSE item := 'N2'; result := format('FAIL：%s', j::text); END IF;
  RETURN NEXT;

  -- N3：匿名用專屬 token 綁定 LINE；格式錯的 userId 被擋
  j := himitsu.link_line(v_token, 'not-a-user', '王董', true);
  v_text := j->>'error';
  j := himitsu.link_line(v_token, LINE_A, '王董 Wang', true);
  EXECUTE 'RESET ROLE';
  IF v_text = 'invalid_line_user' AND (j->>'ok')::boolean AND EXISTS (
       SELECT 1 FROM himitsu.event_attendees WHERE id = v_a AND line_user_id = LINE_A
         AND line_display_name = '王董 Wang' AND line_is_friend AND line_linked_at IS NOT NULL) THEN
    item := 'N3'; result := 'PASS：綁定 LINE 身分與好友狀態；錯誤格式被擋';
  ELSE item := 'N3'; result := format('FAIL：%s／%s', v_text, j::text); END IF;
  RETURN NEXT;

  -- N4：公開報名帶 LINE 身分 → 確認後名單也帶 LINE
  PERFORM pg_temp.himitsu_ln_as(NULL);
  j := himitsu.submit_registration(v_public, '張班長', NULL, NULL, '0933444555', true, 0, NULL, NULL, false,
         json_build_object('user_id', LINE_B, 'name', '阿張', 'is_friend', false)::jsonb);
  PERFORM pg_temp.himitsu_ln_as(U_SEC);
  SELECT id INTO v_reg FROM himitsu.event_registrations WHERE event_id = v_event;
  j := himitsu.approve_registration(v_reg);
  EXECUTE 'RESET ROLE';
  SELECT line_user_id || '/' || line_display_name || '/' || line_is_friend INTO v_text
    FROM himitsu.event_attendees WHERE id = (j->>'attendee_id')::uuid;
  IF (j->>'ok')::boolean AND v_text = LINE_B || '/阿張/false' THEN
    item := 'N4'; result := 'PASS：公開報名的 LINE 身分帶進名單';
  ELSE item := 'N4'; result := format('FAIL：%s／%s', j::text, v_text); END IF;
  RETURN NEXT;

  -- N5：不帶 LINE 的公開報名照常可用（舊呼叫方式相容）
  PERFORM pg_temp.himitsu_ln_as(NULL);
  j := himitsu.submit_registration(v_public, '林組長', NULL, NULL, '0911222333', false, 0, NULL, NULL);
  EXECUTE 'RESET ROLE';
  IF (j->>'ok')::boolean AND EXISTS (SELECT 1 FROM himitsu.event_registrations WHERE name = '林組長' AND line_user_id IS NULL) THEN
    item := 'N5'; result := 'PASS：不用 LINE 登入的報名照常可用';
  ELSE item := 'N5'; result := format('FAIL：%s', j::text); END IF;
  RETURN NEXT;

  PERFORM pg_temp.himitsu_ln_cleanup();
  item := '收尾'; result := 'PASS：測試資料已全部清除'; RETURN NEXT;
END $$;

SELECT * FROM pg_temp.himitsu_ln_test();
