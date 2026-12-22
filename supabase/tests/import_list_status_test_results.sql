-- ============================================================================
-- HiMitsu L38 CSV 匯入「名單狀態」測試——結果表格版
-- 用法：Supabase SQL Editor 整段貼上執行，PASS/FAIL 直接顯示在 Results 表格。
-- 前置：需已執行 migration 20261222000026_import_list_status.sql。
-- 安全性：測試資料用 lstest 前綴、函式內自我清除。
-- ============================================================================

CREATE OR REPLACE FUNCTION pg_temp.himitsu_ls_cleanup()
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_ids UUID[];
BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);
  SELECT array_agg(id) INTO v_ids FROM himitsu.organizations WHERE slug = 'lstest';
  IF v_ids IS NOT NULL THEN
    DELETE FROM himitsu.organizations WHERE id = ANY(v_ids);
    DELETE FROM himitsu.audit_log WHERE org_id = ANY(v_ids);
  END IF;
  DELETE FROM auth.users WHERE email LIKE 'lstest-%@test.local';
END $$;

CREATE OR REPLACE FUNCTION pg_temp.himitsu_ls_as(p_user UUID)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
END $$;

CREATE OR REPLACE FUNCTION pg_temp.himitsu_ls_test()
RETURNS TABLE(item TEXT, result TEXT) LANGUAGE plpgsql AS $$
DECLARE
  ORG CONSTANT UUID := '99999999-0000-4000-8000-000000000038';
  U_SEC CONSTANT UUID := 'ffffffff-0000-4000-8000-000000000381';
  v_event UUID; v_a UUID; v_b UUID; v_c UUID; v_d UUID; v_new UUID;
  j JSON; v_text TEXT; n INT;
BEGIN
  PERFORM pg_temp.himitsu_ls_cleanup();
  INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at,
                          confirmation_token, recovery_token, email_change, email_change_token_new)
  VALUES ('00000000-0000-0000-0000-000000000000', U_SEC,'authenticated','authenticated','lstest-sec@test.local','x',NOW(),NOW(),NOW(),'','','','');
  INSERT INTO himitsu.organizations(id, slug, name) VALUES (ORG, 'lstest', '名單狀態測試');
  INSERT INTO himitsu.org_users(org_id, user_id, role, email) VALUES (ORG, U_SEC, 'secretary', 'lstest-sec@test.local');
  INSERT INTO himitsu.events(org_id, name, kind) VALUES (ORG, '測試旺年會', 'banquet') RETURNING id INTO v_event;
  INSERT INTO himitsu.event_tables(org_id, event_id, table_no, capacity) VALUES (ORG, v_event, 1, 2), (ORG, v_event, 2, 2);
  -- 序號 1：王董＋1 攜伴，桌 1 坐滿（2/2）
  INSERT INTO himitsu.event_attendees(org_id, event_id, category, source, guest_name, companions, table_no)
  VALUES (ORG, v_event, 'guest', 'import', '王董', 1, 1) RETURNING id INTO v_a;
  -- 序號 2：李總回覆不克出席（沒除名，桌 2 佔 1 位）
  INSERT INTO himitsu.event_attendees(org_id, event_id, category, source, guest_name, table_no, rsvp_status)
  VALUES (ORG, v_event, 'guest', 'import', '李總', 2, 'declined') RETURNING id INTO v_b;
  -- 序號 3：陳總已除名＋不克出席
  INSERT INTO himitsu.event_attendees(org_id, event_id, category, source, guest_name, removed_at, rsvp_status)
  VALUES (ORG, v_event, 'guest', 'import', '陳總', NOW(), 'declined') RETURNING id INTO v_c;
  -- 序號 4：林總已除名，原本在桌 1（＋1 攜伴）
  INSERT INTO himitsu.event_attendees(org_id, event_id, category, source, guest_name, companions, table_no, removed_at)
  VALUES (ORG, v_event, 'guest', 'import', '林總', 1, 1, NOW()) RETURNING id INTO v_d;

  PERFORM pg_temp.himitsu_ls_as(U_SEC);

  -- L1：新增列標 out＝直接除名、不佔座位（桌 1 已滿也能匯入）
  j := himitsu.import_guests(v_event, '[{"line":2,"name":"甲","table_no":1,"list_status":"out"}]'::jsonb);
  SELECT id INTO v_new FROM himitsu.event_attendees WHERE event_id = v_event AND guest_name = '甲' AND removed_at IS NOT NULL;
  IF (j->>'ok')::boolean AND (j->>'inserted_out')::int = 1 AND v_new IS NOT NULL THEN
    item := 'L1'; result := 'PASS：新增列「除名」直接進不出席、不佔座位';
  ELSE item := 'L1'; result := format('FAIL：%s', j::text); END IF;
  RETURN NEXT;

  -- L2：恢復到滿桌＝整批擋下，林總仍是除名
  j := himitsu.import_guests(v_event, '[{"line":2,"seq_no":4,"name":"林總","table_no":1,"companions":1,"list_status":"attend"}]'::jsonb);
  SELECT count(*) INTO n FROM himitsu.event_attendees WHERE id = v_d AND removed_at IS NOT NULL;
  IF NOT (j->>'ok')::boolean AND n = 1 THEN
    item := 'L2'; result := 'PASS：恢復到滿桌被擋下，資料不變';
  ELSE item := 'L2'; result := format('FAIL：%s／仍除名=%s', j::text, n); END IF;
  RETURN NEXT;

  -- L3：覆寫列標 out＝除名，桌 1 的座位空出來
  j := himitsu.import_guests(v_event, '[{"line":2,"seq_no":1,"name":"王董","table_no":1,"companions":1,"list_status":"out"}]'::jsonb);
  SELECT count(*) INTO n FROM himitsu.event_attendees WHERE id = v_a AND removed_at IS NOT NULL;
  IF (j->>'ok')::boolean AND n = 1 AND himitsu.table_seats_used(v_event, 1) = 0 THEN
    item := 'L3'; result := 'PASS：覆寫列「除名」→ 除名、空出座位';
  ELSE item := 'L3'; result := format('FAIL：%s／除名=%s／桌1=%s', j::text, n, himitsu.table_seats_used(v_event, 1)); END IF;
  RETURN NEXT;

  -- L4：已在「不出席」（不克出席、沒除名）的人標 out＝不動
  j := himitsu.import_guests(v_event, '[{"line":2,"seq_no":2,"name":"李總","table_no":2,"list_status":"out"}]'::jsonb);
  SELECT COALESCE(removed_at::text, '∅') || '/' || rsvp_status INTO v_text FROM himitsu.event_attendees WHERE id = v_b;
  IF (j->>'ok')::boolean AND v_text = '∅/declined' THEN
    item := 'L4'; result := 'PASS：不克出席的人標「不出席」，狀態不變';
  ELSE item := 'L4'; result := format('FAIL：%s／%s', j::text, v_text); END IF;
  RETURN NEXT;

  -- L5：覆寫列標 attend＝恢復，並清掉「不克出席」（同名單頁「恢復」）
  j := himitsu.import_guests(v_event, '[{"line":2,"seq_no":3,"name":"陳總","table_no":2,"list_status":"attend"}]'::jsonb);
  SELECT COALESCE(removed_at::text, '∅') || '/' || COALESCE(rsvp_status, '∅') || '/' || table_no
    INTO v_text FROM himitsu.event_attendees WHERE id = v_c;
  IF (j->>'ok')::boolean AND v_text = '∅/∅/2' THEN
    item := 'L5'; result := 'PASS：「出席名單」恢復除名的人、清掉不克出席';
  ELSE item := 'L5'; result := format('FAIL：%s／%s', j::text, v_text); END IF;
  RETURN NEXT;

  -- L6：沒寫名單狀態＝維持原狀（L30 行為）
  j := himitsu.import_guests(v_event, '[{"line":2,"seq_no":4,"name":"林總經理","table_no":1,"companions":1}]'::jsonb);
  SELECT guest_name || '/' || (removed_at IS NOT NULL) INTO v_text FROM himitsu.event_attendees WHERE id = v_d;
  IF (j->>'ok')::boolean AND v_text = '林總經理/true' THEN
    item := 'L6'; result := 'PASS：沒寫名單狀態，除名的人維持除名';
  ELSE item := 'L6'; result := format('FAIL：%s／%s', j::text, v_text); END IF;
  RETURN NEXT;

  -- L7：不認得的名單狀態＝整批擋下
  j := himitsu.import_guests(v_event, '[{"line":2,"name":"乙"},{"line":3,"name":"丙","list_status":"maybe"}]'::jsonb);
  SELECT count(*) INTO n FROM himitsu.event_attendees WHERE event_id = v_event AND guest_name IN ('乙', '丙');
  IF NOT (j->>'ok')::boolean AND n = 0 THEN
    item := 'L7'; result := 'PASS：名單狀態不認得，整批不匯入';
  ELSE item := 'L7'; result := format('FAIL：%s／寫入 %s 筆', j::text, n); END IF;
  RETURN NEXT;

  PERFORM pg_temp.himitsu_ls_cleanup();
  item := '收尾'; result := '測試資料已清除'; RETURN NEXT;
EXCEPTION WHEN OTHERS THEN
  PERFORM pg_temp.himitsu_ls_cleanup();
  item := 'ERROR'; result := SQLERRM; RETURN NEXT;
END $$;

SELECT * FROM pg_temp.himitsu_ls_test();
