-- ============================================================================
-- HiMitsu L37 重設活動測試——結果表格版
-- 用法：Supabase SQL Editor 整段貼上執行，PASS/FAIL 直接顯示在 Results 表格。
-- 前置：需已執行 migration 20261211000025_event_reset.sql。
-- 安全性：測試資料用 rstest 前綴、函式內自我清除。
-- ============================================================================

CREATE OR REPLACE FUNCTION pg_temp.himitsu_rs_cleanup()
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_ids UUID[];
BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);
  SELECT array_agg(id) INTO v_ids FROM himitsu.organizations WHERE slug = 'rstest';
  IF v_ids IS NOT NULL THEN
    DELETE FROM himitsu.organizations WHERE id = ANY(v_ids);
    DELETE FROM himitsu.audit_log WHERE org_id = ANY(v_ids);
  END IF;
  DELETE FROM auth.users WHERE email LIKE 'rstest-%@test.local';
END $$;

CREATE OR REPLACE FUNCTION pg_temp.himitsu_rs_as(p_user UUID)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
END $$;

CREATE OR REPLACE FUNCTION pg_temp.himitsu_rs_test()
RETURNS TABLE(item TEXT, result TEXT) LANGUAGE plpgsql AS $$
DECLARE
  ORG CONSTANT UUID := '99999999-0000-4000-8000-000000000037';
  U_GEN CONSTANT UUID := 'ffffffff-0000-4000-8000-000000000371';
  U_SEC CONSTANT UUID := 'ffffffff-0000-4000-8000-000000000372';
  U_STAFF CONSTANT UUID := 'ffffffff-0000-4000-8000-000000000373';
  v_event UUID; v_event2 UUID; v_g1 UUID; v_g2 UUID; v_walk UUID; v_other UUID;
  j JSON; r RECORD; v_n INT; v_ok BOOLEAN;
BEGIN
  PERFORM pg_temp.himitsu_rs_cleanup();
  INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at,
                          confirmation_token, recovery_token, email_change, email_change_token_new)
  VALUES ('00000000-0000-0000-0000-000000000000', U_GEN,'authenticated','authenticated','rstest-gen@test.local','x',NOW(),NOW(),NOW(),'','','',''),
         ('00000000-0000-0000-0000-000000000000', U_SEC,'authenticated','authenticated','rstest-sec@test.local','x',NOW(),NOW(),NOW(),'','','',''),
         ('00000000-0000-0000-0000-000000000000', U_STAFF,'authenticated','authenticated','rstest-staff@test.local','x',NOW(),NOW(),NOW(),'','','','');
  INSERT INTO himitsu.organizations(id, slug, name) VALUES (ORG, 'rstest', '重設測試');
  INSERT INTO himitsu.org_users(org_id, user_id, role, email) VALUES
    (ORG, U_GEN, 'secretary_general', 'rstest-gen@test.local'),
    (ORG, U_SEC, 'secretary', 'rstest-sec@test.local'),
    (ORG, U_STAFF, 'staff', 'rstest-staff@test.local');
  INSERT INTO himitsu.events(org_id, name, kind, status) VALUES (ORG, '測試旺年會', 'banquet', 'open') RETURNING id INTO v_event;
  INSERT INTO himitsu.events(org_id, name, kind, status) VALUES (ORG, '另一場', 'banquet', 'open') RETURNING id INTO v_event2;
  INSERT INTO himitsu.pickup_items(org_id, event_id, key, label) VALUES (ORG, v_event, 'gift', '伴手禮');

  INSERT INTO himitsu.event_attendees(org_id, event_id, category, source, guest_name, guest_org, rsvp_status)
  VALUES (ORG, v_event, 'guest', 'import', '王董', '米屋', 'attending') RETURNING id INTO v_g1;
  INSERT INTO himitsu.event_attendees(org_id, event_id, category, source, guest_name, guest_org)
  VALUES (ORG, v_event, 'guest', 'import', '李總', '農會') RETURNING id INTO v_g2;
  INSERT INTO himitsu.event_attendees(org_id, event_id, category, source, guest_name)
  VALUES (ORG, v_event, 'walkin', 'walkin', '測試現場') RETURNING id INTO v_walk;
  INSERT INTO himitsu.event_attendees(org_id, event_id, category, source, guest_name)
  VALUES (ORG, v_event2, 'guest', 'import', '別場來賓') RETURNING id INTO v_other;

  -- 測試時留下的資料：工作人員報到、發放、唱名、祝福
  PERFORM pg_temp.himitsu_rs_as(U_STAFF);
  PERFORM himitsu.check_in(v_g1, 'assist');
  PERFORM himitsu.check_in(v_walk, 'assist');
  PERFORM himitsu.check_in(v_other, 'assist');
  PERFORM himitsu.submit_greeting(v_g1, '恭喜發財', NULL);
  PERFORM himitsu.set_called(v_g1, true);
  EXECUTE 'RESET ROLE';
  INSERT INTO himitsu.attendee_pickups(org_id, event_id, attendee_id, item_key) VALUES (ORG, v_event, v_g1, 'gift');

  -- E1：秘書（只有 events.write）不能重設
  PERFORM pg_temp.himitsu_rs_as(U_SEC);
  j := himitsu.reset_event(v_event, '測試旺年會', false);
  EXECUTE 'RESET ROLE';
  SELECT status INTO r FROM himitsu.events WHERE id = v_event;
  item := 'E1';
  result := CASE WHEN j->>'error' = 'forbidden' AND r.status = 'open'
    THEN 'PASS：秘書重設被擋，活動仍是開放報到' ELSE format('FAIL：%s／%s', j::text, r.status) END;
  RETURN NEXT;

  -- E2：秘書長預覽只回筆數，不寫入
  PERFORM pg_temp.himitsu_rs_as(U_GEN);
  j := himitsu.reset_event(v_event);
  EXECUTE 'RESET ROLE';
  SELECT count(*) INTO v_n FROM himitsu.event_attendees WHERE event_id = v_event AND checked_in_at IS NOT NULL;
  item := 'E2';
  result := CASE WHEN (j->>'dry_run')::boolean AND (j->'counts'->>'checkins')::int = 2
      AND (j->'counts'->>'pickups')::int = 1 AND (j->'counts'->>'called')::int = 1
      AND (j->'counts'->>'greetings')::int = 1 AND (j->'counts'->>'walkins')::int = 1 AND v_n = 2
    THEN 'PASS：預覽筆數正確（報到 2、發放 1、唱名 1、祝福 1、現場報名 1），資料未動'
    ELSE format('FAIL：%s／仍報到 %s', j::text, v_n) END;
  RETURN NEXT;

  -- E3：活動名稱打錯不執行
  PERFORM pg_temp.himitsu_rs_as(U_GEN);
  j := himitsu.reset_event(v_event, '測試忘年會', false);
  EXECUTE 'RESET ROLE';
  SELECT status INTO r FROM himitsu.events WHERE id = v_event;
  item := 'E3';
  result := CASE WHEN j->>'error' = 'confirm_mismatch' AND r.status = 'open'
    THEN 'PASS：名稱不符被擋，活動不變' ELSE format('FAIL：%s／%s', j::text, r.status) END;
  RETURN NEXT;

  -- E4：秘書長輸入正確名稱 → 清除測試資料、回到籌備中
  PERFORM pg_temp.himitsu_rs_as(U_GEN);
  j := himitsu.reset_event(v_event, ' 測試旺年會 ', false);
  EXECUTE 'RESET ROLE';
  SELECT status INTO r FROM himitsu.events WHERE id = v_event;
  v_ok := (j->>'ok')::boolean AND r.status = 'draft'
    AND NOT EXISTS (SELECT 1 FROM himitsu.event_attendees WHERE event_id = v_event AND (checked_in_at IS NOT NULL OR called_at IS NOT NULL))
    AND NOT EXISTS (SELECT 1 FROM himitsu.checkin_log WHERE event_id = v_event AND undone_at IS NULL)
    AND (SELECT count(*) FROM himitsu.checkin_log WHERE event_id = v_event) = 2
    AND NOT EXISTS (SELECT 1 FROM himitsu.attendee_pickups WHERE event_id = v_event AND undone_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM himitsu.attendee_greetings WHERE event_id = v_event)
    AND (SELECT removed_at IS NOT NULL FROM himitsu.event_attendees WHERE id = v_walk);
  item := 'E4';
  result := CASE WHEN v_ok THEN 'PASS：報到／發放／唱名／祝福清除、現場報名除名、回到籌備中；報到紀錄留列（undone_at）'
    ELSE format('FAIL：%s／%s', j::text, r.status) END;
  RETURN NEXT;

  -- E5：名單、回覆不動
  SELECT count(*) INTO v_n FROM himitsu.event_attendees WHERE event_id = v_event AND category = 'guest' AND removed_at IS NULL;
  SELECT rsvp_status INTO r FROM himitsu.event_attendees WHERE id = v_g1;
  item := 'E5';
  result := CASE WHEN v_n = 2 AND r.rsvp_status = 'attending'
    THEN 'PASS：來賓名單 2 位與回覆「出席」保留' ELSE format('FAIL：來賓 %s／%s', v_n, r.rsvp_status) END;
  RETURN NEXT;

  -- E6：別場活動不受影響
  SELECT e.status, a.checked_in_at INTO r FROM himitsu.events e JOIN himitsu.event_attendees a ON a.event_id = e.id WHERE a.id = v_other;
  item := 'E6';
  result := CASE WHEN r.status = 'open' AND r.checked_in_at IS NOT NULL
    THEN 'PASS：另一場的報到與狀態不變' ELSE format('FAIL：%s／%s', r.status, r.checked_in_at) END;
  RETURN NEXT;

  -- E7：重設後，離線裝置補送的舊報到會被擋（活動不是開放報到）
  PERFORM pg_temp.himitsu_rs_as(U_STAFF);
  j := himitsu.check_in(v_g2, 'assist');
  EXECUTE 'RESET ROLE';
  item := 'E7';
  result := CASE WHEN j->>'error' = 'event_not_open'
    THEN 'PASS：籌備中的活動不能報到' ELSE format('FAIL：%s', j::text) END;
  RETURN NEXT;

  -- E8：匿名沒有執行權（查權限表；在函式裡切到 anon 再接例外會讓部分環境的連線中斷）
  item := 'E8';
  result := CASE WHEN NOT has_function_privilege('anon', 'himitsu.reset_event(uuid,text,boolean)', 'EXECUTE')
    THEN 'PASS：匿名沒有執行權' ELSE 'FAIL：匿名可以呼叫' END;
  RETURN NEXT;

  PERFORM pg_temp.himitsu_rs_cleanup();
  item := '收尾'; result := 'PASS：測試資料已清除';
  RETURN NEXT;
END $$;

SELECT * FROM pg_temp.himitsu_rs_test();
