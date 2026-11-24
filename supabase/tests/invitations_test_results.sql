-- ============================================================================
-- HiMitsu L28 邀請卡＋貴賓回覆＋公開報名測試——結果表格版
-- 用法：Supabase SQL Editor 整段貼上執行，PASS/FAIL 直接顯示在 Results 表格。
-- 前置：需已執行 migration 20261124000018_invitations.sql。
-- 安全性：測試資料用 invtest 前綴、函式內自我清除。
-- ============================================================================

CREATE OR REPLACE FUNCTION pg_temp.himitsu_inv_cleanup()
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_ids UUID[];
BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);
  SELECT array_agg(id) INTO v_ids FROM himitsu.organizations WHERE slug = 'invtest';
  IF v_ids IS NOT NULL THEN
    DELETE FROM himitsu.organizations WHERE id = ANY(v_ids);
    DELETE FROM himitsu.audit_log WHERE org_id = ANY(v_ids);
  END IF;
  DELETE FROM auth.users WHERE email LIKE 'invtest-%@test.local';
END $$;

CREATE OR REPLACE FUNCTION pg_temp.himitsu_inv_as(p_user UUID)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE 'RESET ROLE';
  IF p_user IS NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    EXECUTE 'SET LOCAL ROLE anon';
  ELSE
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.himitsu_inv_test()
RETURNS TABLE(item TEXT, result TEXT) LANGUAGE plpgsql AS $$
DECLARE
  ORG CONSTANT UUID := '99999999-0000-4000-8000-000000000028';
  U_SEC CONSTANT UUID := 'ffffffff-0000-4000-8000-000000000281';
  U_VIEW CONSTANT UUID := 'ffffffff-0000-4000-8000-000000000282';
  v_event UUID; v_a UUID; v_token UUID; v_public UUID; v_reg UUID; j JSON; v_text TEXT; n INT;
BEGIN
  PERFORM pg_temp.himitsu_inv_cleanup();

  INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at,
                          confirmation_token, recovery_token, email_change, email_change_token_new)
  VALUES ('00000000-0000-0000-0000-000000000000', U_SEC,'authenticated','authenticated','invtest-sec@test.local','x',NOW(),NOW(),NOW(),'','','',''),
         ('00000000-0000-0000-0000-000000000000', U_VIEW,'authenticated','authenticated','invtest-view@test.local','x',NOW(),NOW(),NOW(),'','','','');
  INSERT INTO himitsu.organizations(id, slug, name) VALUES (ORG, 'invtest', '邀請卡測試');
  INSERT INTO himitsu.org_users(org_id, user_id, role, email) VALUES
    (ORG, U_SEC, 'secretary', 'invtest-sec@test.local'),
    (ORG, U_VIEW, 'viewer', 'invtest-view@test.local');
  INSERT INTO himitsu.events(org_id, name, kind, venue) VALUES (ORG, '測試旺年會', 'banquet', '尚將美食會館')
    RETURNING id INTO v_event;
  INSERT INTO himitsu.event_tables(org_id, event_id, table_no, capacity) VALUES (ORG, v_event, 1, 3);
  INSERT INTO himitsu.event_attendees(org_id, event_id, category, source, guest_name, guest_org,
                                      guest_mobile, table_no)
  VALUES (ORG, v_event, 'guest', 'import', '王董', '米屋智農', '0912345678', 1)
  RETURNING id, invite_token INTO v_a, v_token;

  -- I1：既有與新增名單都自動有專屬 token，且互不相同
  SELECT count(*) INTO n FROM himitsu.event_attendees WHERE invite_token IS NULL;
  IF v_token IS NOT NULL AND n = 0 THEN item := 'I1'; result := 'PASS：名單每列都有專屬邀請 token';
  ELSE item := 'I1'; result := format('FAIL：token=%s、空白 %s 列', v_token, n); END IF;
  RETURN NEXT;

  -- I2：邀請卡尚未建立／未開啟 → 連結打不開
  PERFORM pg_temp.himitsu_inv_as(NULL);
  j := himitsu.get_invitation(v_token);
  IF j->>'error' = 'not_found' THEN item := 'I2'; result := 'PASS：未建邀請卡時連結打不開';
  ELSE item := 'I2'; result := format('FAIL：%s', j::text); END IF;
  RETURN NEXT;

  -- I3：viewer 不能建邀請卡；秘書可以
  PERFORM pg_temp.himitsu_inv_as(U_VIEW);
  BEGIN
    INSERT INTO himitsu.event_invitations(event_id, org_id, is_enabled) VALUES (v_event, ORG, true);
    item := 'I3'; result := 'FAIL：viewer 竟可建邀請卡！';
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM pg_temp.himitsu_inv_as(U_SEC);
    INSERT INTO himitsu.event_invitations(event_id, org_id, is_enabled, greeting, show_table)
    VALUES (v_event, ORG, true, '敬邀蒞臨', false) RETURNING public_token INTO v_public;
    item := 'I3'; result := 'PASS：viewer 被擋、秘書建立邀請卡';
  END;
  RETURN NEXT;

  -- I4：匿名用專屬 token 讀卡：看到自己的名字、手機遮罩、桌號未公開
  PERFORM pg_temp.himitsu_inv_as(NULL);
  j := himitsu.get_invitation(v_token);
  IF (j->>'ok')::boolean AND j->>'kind' = 'personal' AND j->'guest'->>'name' = '王董'
     AND j->'guest'->>'mobile_masked' = '0912***678' AND j->'guest'->>'table_no' IS NULL
     AND j->'event'->>'venue' = '尚將美食會館' THEN
    item := 'I4'; result := 'PASS：專屬連結顯示本人資料、手機遮罩、桌號未公開';
  ELSE item := 'I4'; result := format('FAIL：%s', j::text); END IF;
  RETURN NEXT;

  -- I5：匿名不能直接讀名單表（TADA 的 anon 全開問題）
  BEGIN
    SELECT count(*) INTO n FROM himitsu.event_attendees;
    item := 'I5'; result := format('FAIL：匿名竟可讀名單（%s 列）', n);
  EXCEPTION WHEN insufficient_privilege THEN
    item := 'I5'; result := 'PASS：匿名直接讀名單被拒';
  END;
  RETURN NEXT;

  -- I6：回覆出席＋攜伴 1＋素＋改手機 → 寫回同一列，不新增列
  j := himitsu.submit_rsvp(v_token, true, 1, '素', '0922-111-222', '董事長', '會準時到');
  PERFORM pg_temp.himitsu_inv_as(NULL); EXECUTE 'RESET ROLE';
  SELECT rsvp_status || '/' || companions || '/' || diet || '/' || guest_mobile || '/' || guest_title
    INTO v_text FROM himitsu.event_attendees WHERE id = v_a;
  SELECT count(*) INTO n FROM himitsu.event_attendees WHERE event_id = v_event;
  IF (j->>'ok')::boolean AND v_text = 'attending/1/素/0922111222/董事長' AND n = 1 THEN
    item := 'I6'; result := 'PASS：回覆寫回名單同一列（出席/攜伴/素/手機/職稱）';
  ELSE item := 'I6'; result := format('FAIL：%s／%s／%s 列', j::text, v_text, n); END IF;
  RETURN NEXT;

  -- I7：攜伴變多坐不下 → table_full，資料不變
  PERFORM pg_temp.himitsu_inv_as(NULL);
  j := himitsu.submit_rsvp(v_token, true, 5, NULL, NULL, NULL, NULL);
  EXECUTE 'RESET ROLE';
  SELECT companions INTO n FROM himitsu.event_attendees WHERE id = v_a;
  IF j->>'error' = 'table_full' AND n = 1 THEN item := 'I7'; result := 'PASS：坐不下時回 table_full、攜伴不變';
  ELSE item := 'I7'; result := format('FAIL：%s／companions=%s', j::text, n); END IF;
  RETURN NEXT;

  -- I8：回覆不克出席 → 保留桌號與攜伴，只改狀態
  PERFORM pg_temp.himitsu_inv_as(NULL);
  j := himitsu.submit_rsvp(v_token, false, NULL, NULL, NULL, NULL, '臨時出國');
  EXECUTE 'RESET ROLE';
  SELECT rsvp_status || '/' || table_no || '/' || companions INTO v_text FROM himitsu.event_attendees WHERE id = v_a;
  IF (j->>'ok')::boolean AND v_text = 'declined/1/1' THEN item := 'I8'; result := 'PASS：不克出席保留桌次，只標示';
  ELSE item := 'I8'; result := format('FAIL：%s／%s', j::text, v_text); END IF;
  RETURN NEXT;

  -- I9：公開連結未開放 → 打不開；開放後可報名，重送只更新同一筆
  PERFORM pg_temp.himitsu_inv_as(NULL);
  j := himitsu.get_invitation(v_public);
  IF j->>'error' <> 'not_found' THEN
    item := 'I9'; result := format('FAIL：未開放竟可讀：%s', j::text);
  ELSE
    PERFORM pg_temp.himitsu_inv_as(U_SEC);
    UPDATE himitsu.event_invitations SET is_public_open = true WHERE event_id = v_event;
    PERFORM pg_temp.himitsu_inv_as(NULL);
    j := himitsu.get_invitation(v_public);
    PERFORM himitsu.submit_registration(v_public, '李總', '大橋產銷班', '班長', '0933 444 555', true, 2, NULL, NULL);
    PERFORM himitsu.submit_registration(v_public, '李總', '大橋產銷班', '班長', '0933444555', true, 0, '素', '改一人');
    EXECUTE 'RESET ROLE';
    SELECT count(*) INTO n FROM himitsu.event_registrations WHERE event_id = v_event;
    SELECT id, companions || '/' || diet INTO v_reg, v_text FROM himitsu.event_registrations WHERE event_id = v_event;
    IF j->>'kind' = 'public' AND j->>'guest' IS NULL AND n = 1 AND v_text = '0/素' THEN
      item := 'I9'; result := 'PASS：公開連結開放後可報名，重送只更新同一筆待確認';
    ELSE item := 'I9'; result := format('FAIL：%s／%s 筆／%s', j::text, n, v_text); END IF;
  END IF;
  RETURN NEXT;

  -- I10：公開報名檢查：手機格式錯、已在名單者被擋
  PERFORM pg_temp.himitsu_inv_as(NULL);
  j := himitsu.submit_registration(v_public, '張三', NULL, NULL, '123', true, 0, NULL, NULL);
  v_text := j->>'error';
  j := himitsu.submit_registration(v_public, '王董', '米屋智農', NULL, '0922111222', true, 0, NULL, NULL);
  IF v_text = 'invalid_mobile' AND j->>'error' = 'already_on_list' THEN
    item := 'I10'; result := 'PASS：手機格式錯、已在名單者被擋';
  ELSE item := 'I10'; result := format('FAIL：%s／%s', v_text, j::text); END IF;
  RETURN NEXT;

  -- I11：viewer 不能確認報名；秘書確認後加入名單（來賓、出席、攜伴與葷素帶入）
  PERFORM pg_temp.himitsu_inv_as(U_VIEW);
  j := himitsu.approve_registration(v_reg);
  IF j->>'error' <> 'forbidden' THEN
    item := 'I11'; result := format('FAIL：viewer 竟可確認：%s', j::text);
  ELSE
    PERFORM pg_temp.himitsu_inv_as(U_SEC);
    j := himitsu.approve_registration(v_reg);
    EXECUTE 'RESET ROLE';
    SELECT category || '/' || rsvp_status || '/' || companions || '/' || diet || '/' || guest_mobile
      INTO v_text FROM himitsu.event_attendees WHERE id = (j->>'attendee_id')::uuid;
    IF (j->>'ok')::boolean AND v_text = 'guest/attending/0/素/0933444555'
       AND (SELECT status FROM himitsu.event_registrations WHERE id = v_reg) = 'approved' THEN
      item := 'I11'; result := 'PASS：viewer 被擋；秘書確認後加入名單';
    ELSE item := 'I11'; result := format('FAIL：%s／%s', j::text, v_text); END IF;
  END IF;
  RETURN NEXT;

  -- I12：截止後不能回覆；活動結束後連結打不開
  PERFORM pg_temp.himitsu_inv_as(U_SEC);
  UPDATE himitsu.event_invitations SET deadline = NOW() - INTERVAL '1 minute' WHERE event_id = v_event;
  PERFORM pg_temp.himitsu_inv_as(NULL);
  j := himitsu.submit_rsvp(v_token, true, 0, NULL, NULL, NULL, NULL);
  v_text := j->>'error';
  PERFORM pg_temp.himitsu_inv_as(U_SEC);
  UPDATE himitsu.events SET status = 'closed' WHERE id = v_event;
  PERFORM pg_temp.himitsu_inv_as(NULL);
  j := himitsu.get_invitation(v_token);
  IF v_text = 'deadline_passed' AND j->>'error' = 'ended' THEN
    item := 'I12'; result := 'PASS：截止後回覆被擋、活動結束後連結關閉';
  ELSE item := 'I12'; result := format('FAIL：%s／%s', v_text, j::text); END IF;
  RETURN NEXT;

  PERFORM pg_temp.himitsu_inv_cleanup();
  item := '收尾'; result := 'PASS：測試資料已全部清除'; RETURN NEXT;
END $$;

SELECT * FROM pg_temp.himitsu_inv_test();
