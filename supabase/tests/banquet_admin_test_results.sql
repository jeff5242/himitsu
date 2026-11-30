-- ============================================================================
-- HiMitsu L30 旺年會後台調整測試——結果表格版
-- 用法：Supabase SQL Editor 整段貼上執行，PASS/FAIL 直接顯示在 Results 表格。
-- 前置：需已執行 migration 20261130000020_banquet_admin.sql。
-- 安全性：測試資料用 bqtest 前綴、函式內自我清除。
-- ============================================================================

CREATE OR REPLACE FUNCTION pg_temp.himitsu_bq_cleanup()
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_ids UUID[];
BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);
  SELECT array_agg(id) INTO v_ids FROM himitsu.organizations WHERE slug = 'bqtest';
  IF v_ids IS NOT NULL THEN
    DELETE FROM himitsu.organizations WHERE id = ANY(v_ids);
    DELETE FROM himitsu.audit_log WHERE org_id = ANY(v_ids);
  END IF;
  DELETE FROM auth.users WHERE email LIKE 'bqtest-%@test.local';
END $$;

CREATE OR REPLACE FUNCTION pg_temp.himitsu_bq_as(p_user UUID)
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

CREATE OR REPLACE FUNCTION pg_temp.himitsu_bq_test()
RETURNS TABLE(item TEXT, result TEXT) LANGUAGE plpgsql AS $$
DECLARE
  ORG CONSTANT UUID := '99999999-0000-4000-8000-000000000030';
  U_SEC CONSTANT UUID := 'ffffffff-0000-4000-8000-000000000301';
  v_event UUID; v_person UUID; v_identity UUID; v_a UUID; v_b UUID; v_token UUID; v_public UUID; v_reg UUID;
  j JSON; v_text TEXT; n INT;
BEGIN
  PERFORM pg_temp.himitsu_bq_cleanup();
  INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at,
                          confirmation_token, recovery_token, email_change, email_change_token_new)
  VALUES ('00000000-0000-0000-0000-000000000000', U_SEC,'authenticated','authenticated','bqtest-sec@test.local','x',NOW(),NOW(),NOW(),'','','','');
  INSERT INTO himitsu.organizations(id, slug, name) VALUES (ORG, 'bqtest', '旺年會後台測試');
  INSERT INTO himitsu.org_users(org_id, user_id, role, email) VALUES (ORG, U_SEC, 'secretary', 'bqtest-sec@test.local');
  INSERT INTO himitsu.events(org_id, name, kind) VALUES (ORG, '測試旺年會', 'banquet') RETURNING id INTO v_event;
  INSERT INTO himitsu.event_tables(org_id, event_id, table_no, capacity) VALUES (ORG, v_event, 1, 2), (ORG, v_event, 2, 2);
  INSERT INTO himitsu.event_attendees(org_id, event_id, category, source, guest_name, guest_org, guest_title,
                                      guest_mobile, diet, companions, table_no, rsvp_status, checked_in_at)
  VALUES (ORG, v_event, 'guest', 'import', '王董', '米屋', '董事長', '0912345678', '素', 1, 1, 'attending', NOW())
  RETURNING id, invite_token INTO v_a, v_token;   -- 序號 1，桌 1 坐滿（2/2）
  INSERT INTO himitsu.event_attendees(org_id, event_id, category, source, guest_name, companions, table_no)
  VALUES (ORG, v_event, 'guest', 'import', '李總', 1, 2) RETURNING id INTO v_b;   -- 序號 2，桌 2 坐滿
  INSERT INTO himitsu.persons(org_id, name) VALUES (ORG, '會員甲') RETURNING id INTO v_person;
  INSERT INTO himitsu.identities(org_id, person_id, kind) VALUES (ORG, v_person, 'individual_member') RETURNING id INTO v_identity;
  INSERT INTO himitsu.event_attendees(org_id, event_id, category, source, identity_id)
  VALUES (ORG, v_event, 'member', 'import', v_identity);   -- 序號 3（會員列）

  PERFORM pg_temp.himitsu_bq_as(U_SEC);

  -- T1：有序號＝完全覆寫：空白欄位清空、接駁與備註帶入；報到與邀請回覆不動
  j := himitsu.import_guests(v_event, '[{"line":2,"seq_no":1,"name":"王董事長","org":"米屋智農",
        "table_no":1,"companions":0,"needs_shuttle":true,"note":"坐輪椅"}]'::jsonb);
  SELECT guest_name || '/' || guest_org || '/' || COALESCE(guest_title, '∅') || '/' || COALESCE(guest_mobile, '∅') || '/'
         || COALESCE(diet, '∅') || '/' || companions || '/' || needs_shuttle || '/' || note || '/' || rsvp_status || '/'
         || (checked_in_at IS NOT NULL)
    INTO v_text FROM himitsu.event_attendees WHERE id = v_a;
  IF (j->>'updated')::int = 1 AND v_text = '王董事長/米屋智農/∅/∅/∅/0/true/坐輪椅/attending/true' THEN
    item := 'T1'; result := 'PASS：序號覆寫整列、空白清空、報到與回覆保留';
  ELSE item := 'T1'; result := format('FAIL：%s／%s', j::text, v_text); END IF;
  RETURN NEXT;

  -- T2：同一批互換桌次（兩桌都滿）不會因順序被誤判爆桌
  UPDATE himitsu.event_attendees SET companions = 1 WHERE id = v_a;   -- 桌 1 恢復 2/2
  j := himitsu.import_guests(v_event, '[{"line":2,"seq_no":1,"name":"王董事長","table_no":2,"companions":1},
                                       {"line":3,"seq_no":2,"name":"李總","table_no":1,"companions":1}]'::jsonb);
  SELECT string_agg(guest_name || '@' || table_no, ',' ORDER BY seq_no) INTO v_text
    FROM himitsu.event_attendees WHERE event_id = v_event AND category = 'guest';
  IF (j->>'ok')::boolean AND v_text = '王董事長@2,李總@1' THEN item := 'T2'; result := 'PASS：同批互換滿桌成功';
  ELSE item := 'T2'; result := format('FAIL：%s／%s', j::text, v_text); END IF;
  RETURN NEXT;

  -- T3：序號不存在 → 整批不匯入（前面的新增也不留下）
  j := himitsu.import_guests(v_event, '[{"line":2,"name":"新來賓"},{"line":3,"seq_no":99,"name":"不存在"}]'::jsonb);
  SELECT count(*) INTO n FROM himitsu.event_attendees WHERE event_id = v_event AND guest_name = '新來賓';
  IF j->>'error' = 'rejected' AND j->>'detail' LIKE '%序號 99 不在%' AND n = 0 THEN
    item := 'T3'; result := 'PASS：序號不存在整批退回';
  ELSE item := 'T3'; result := format('FAIL：%s／新來賓 %s 筆', j::text, n); END IF;
  RETURN NEXT;

  -- T4：檔案裡序號重複 → 退回
  j := himitsu.import_guests(v_event, '[{"line":2,"seq_no":2,"name":"李總"},{"line":3,"seq_no":2,"name":"李總2"}]'::jsonb);
  IF j->>'error' = 'rejected' AND j->>'detail' LIKE '%不只一次%' THEN item := 'T4'; result := 'PASS：序號重複被擋';
  ELSE item := 'T4'; result := format('FAIL：%s', j::text); END IF;
  RETURN NEXT;

  -- T5：會員列不能用 CSV 覆寫（略過並回報）；沒序號的新增帶接駁與備註
  j := himitsu.import_guests(v_event, '[{"line":2,"seq_no":3,"name":"亂改"},
        {"line":3,"name":"陳主任","org":"二林鎮","needs_shuttle":true,"note":"高鐵站接"}]'::jsonb);
  SELECT needs_shuttle || '/' || note INTO v_text FROM himitsu.event_attendees WHERE event_id = v_event AND guest_name = '陳主任';
  IF (j->>'skipped_members')::int = 1 AND (j->>'inserted')::int = 1 AND v_text = 'true/高鐵站接'
     AND NOT EXISTS (SELECT 1 FROM himitsu.event_attendees WHERE guest_name = '亂改') THEN
    item := 'T5'; result := 'PASS：會員列略過；新增帶接駁與備註';
  ELSE item := 'T5'; result := format('FAIL：%s／%s', j::text, v_text); END IF;
  RETURN NEXT;

  -- T6：恢復除名的人——桌子滿時被擋，有位子時可恢復
  UPDATE himitsu.event_attendees SET removed_at = NOW() WHERE id = v_b;          -- 李總除名，桌 1 空出
  UPDATE himitsu.event_attendees SET table_no = 1 WHERE guest_name = '陳主任';    -- 陳主任坐桌 1（1/2）
  INSERT INTO himitsu.event_attendees(org_id, event_id, category, source, guest_name, table_no)
  VALUES (ORG, v_event, 'guest', 'manual', '補位', 1);                            -- 桌 1 滿 2/2
  BEGIN
    UPDATE himitsu.event_attendees SET removed_at = NULL WHERE id = v_b;
    item := 'T6'; result := 'FAIL：滿桌竟可恢復！';
  EXCEPTION WHEN raise_exception THEN
    UPDATE himitsu.event_attendees SET removed_at = NULL, table_no = NULL WHERE id = v_b;
    SELECT count(*) INTO n FROM himitsu.event_attendees WHERE id = v_b AND removed_at IS NULL;
    IF n = 1 THEN item := 'T6'; result := 'PASS：滿桌恢復被擋；不排桌可恢復';
    ELSE item := 'T6'; result := 'FAIL：恢復後仍是除名'; END IF;
  END;
  RETURN NEXT;

  -- T7：貴賓回覆可勾接駁；回覆不克出席不改接駁；卡片帶 LINE 官方帳號連結
  INSERT INTO himitsu.event_invitations(event_id, org_id, is_enabled, is_public_open, line_oa_url)
  VALUES (v_event, ORG, true, true, 'https://lin.ee/abcd') RETURNING public_token INTO v_public;
  UPDATE himitsu.event_attendees SET needs_shuttle = false WHERE id = v_a;
  PERFORM pg_temp.himitsu_bq_as(NULL);
  j := himitsu.submit_rsvp(v_token, true, 1, NULL, NULL, NULL, NULL, true);
  PERFORM himitsu.submit_rsvp(v_token, false, NULL, NULL, NULL, NULL, NULL, false);
  j := himitsu.get_invitation(v_token);
  IF (j->'guest'->>'needs_shuttle')::boolean AND j->'card'->>'line_oa_url' = 'https://lin.ee/abcd'
     AND j->'guest'->>'rsvp_status' = 'declined' THEN
    item := 'T7'; result := 'PASS：回覆勾接駁、不出席不清接駁、卡片有 LINE 連結';
  ELSE item := 'T7'; result := format('FAIL：%s', j::text); END IF;
  RETURN NEXT;

  -- T8：公開報名勾接駁 → 確認後名單也是需接駁
  PERFORM himitsu.submit_registration(v_public, '張班長', '大橋產銷班', NULL, '0933444555', true, 0, NULL, NULL, true);
  PERFORM pg_temp.himitsu_bq_as(U_SEC);
  SELECT id INTO v_reg FROM himitsu.event_registrations WHERE event_id = v_event;
  j := himitsu.approve_registration(v_reg);
  EXECUTE 'RESET ROLE';
  SELECT needs_shuttle::text INTO v_text FROM himitsu.event_attendees WHERE id = (j->>'attendee_id')::uuid;
  IF (j->>'ok')::boolean AND v_text = 'true' THEN item := 'T8'; result := 'PASS：公開報名的接駁帶進名單';
  ELSE item := 'T8'; result := format('FAIL：%s／%s', j::text, v_text); END IF;
  RETURN NEXT;

  PERFORM pg_temp.himitsu_bq_cleanup();
  item := '收尾'; result := 'PASS：測試資料已全部清除'; RETURN NEXT;
END $$;

SELECT * FROM pg_temp.himitsu_bq_test();
