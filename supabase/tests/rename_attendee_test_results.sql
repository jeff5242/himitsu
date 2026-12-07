-- ============================================================================
-- HiMitsu L34 名單改姓名／單位（會員資料一起改）測試——結果表格版
-- 用法：Supabase SQL Editor 整段貼上執行，PASS/FAIL 直接顯示在 Results 表格。
-- 前置：需已執行 migration 20261207000023_rename_attendee.sql。
-- 安全性：測試資料用 rntest 前綴、函式內自我清除。
-- ============================================================================

CREATE OR REPLACE FUNCTION pg_temp.himitsu_rn_cleanup()
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_ids UUID[];
BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);
  SELECT array_agg(id) INTO v_ids FROM himitsu.organizations WHERE slug = 'rntest';
  IF v_ids IS NOT NULL THEN
    DELETE FROM himitsu.organizations WHERE id = ANY(v_ids);
    DELETE FROM himitsu.audit_log WHERE org_id = ANY(v_ids);
  END IF;
  DELETE FROM auth.users WHERE email LIKE 'rntest-%@test.local';
END $$;

CREATE OR REPLACE FUNCTION pg_temp.himitsu_rn_as(p_user UUID)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
END $$;

CREATE OR REPLACE FUNCTION pg_temp.himitsu_rn_test()
RETURNS TABLE(item TEXT, result TEXT) LANGUAGE plpgsql AS $$
DECLARE
  ORG CONSTANT UUID := '99999999-0000-4000-8000-000000000034';
  U_SEC CONSTANT UUID := 'ffffffff-0000-4000-8000-000000000341';
  U_STAFF CONSTANT UUID := 'ffffffff-0000-4000-8000-000000000342';
  v_event UUID; v_guest UUID; v_cat UUID; v_rep UUID;
  v_p_cat UUID; v_p_rep UUID; v_entity UUID; v_identity UUID;
  j JSON; r RECORD; p RECORD;
BEGIN
  PERFORM pg_temp.himitsu_rn_cleanup();
  INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at,
                          confirmation_token, recovery_token, email_change, email_change_token_new)
  VALUES ('00000000-0000-0000-0000-000000000000', U_SEC,'authenticated','authenticated','rntest-sec@test.local','x',NOW(),NOW(),NOW(),'','','',''),
         ('00000000-0000-0000-0000-000000000000', U_STAFF,'authenticated','authenticated','rntest-staff@test.local','x',NOW(),NOW(),NOW(),'','','','');
  INSERT INTO himitsu.organizations(id, slug, name) VALUES (ORG, 'rntest', '改名測試');
  INSERT INTO himitsu.org_users(org_id, user_id, role, email) VALUES
    (ORG, U_SEC, 'secretary', 'rntest-sec@test.local'), (ORG, U_STAFF, 'staff', 'rntest-staff@test.local');
  INSERT INTO himitsu.events(org_id, name, kind) VALUES (ORG, '測試旺年會', 'banquet') RETURNING id INTO v_event;

  INSERT INTO himitsu.persons(org_id, name, affiliation) VALUES (ORG, '陳農友', '二林鎮') RETURNING id INTO v_p_cat;
  INSERT INTO himitsu.persons(org_id, name, affiliation) VALUES (ORG, '林代表', '舊單位') RETURNING id INTO v_p_rep;
  INSERT INTO himitsu.legal_entities(org_id, name) VALUES (ORG, '彰化農產') RETURNING id INTO v_entity;
  INSERT INTO himitsu.identities(org_id, person_id, entity_id, kind, title)
  VALUES (ORG, v_p_rep, v_entity, 'group_rep', '總經理') RETURNING id INTO v_identity;

  INSERT INTO himitsu.event_attendees(org_id, event_id, category, source, guest_name, guest_org)
  VALUES (ORG, v_event, 'guest', 'import', '王董', '米屋') RETURNING id INTO v_guest;
  INSERT INTO himitsu.event_attendees(org_id, event_id, category, source, person_id, guest_name, guest_org)
  VALUES (ORG, v_event, 'guest', 'import', v_p_cat, '陳農友', '二林鎮') RETURNING id INTO v_cat;
  INSERT INTO himitsu.event_attendees(org_id, event_id, category, source, identity_id)
  VALUES (ORG, v_event, 'member', 'import', v_identity) RETURNING id INTO v_rep;

  -- N1：工作人員（沒有 events.write）不能改
  PERFORM pg_temp.himitsu_rn_as(U_STAFF);
  j := himitsu.rename_attendee(v_cat, '偷改', '偷改');
  EXECUTE 'RESET ROLE';
  SELECT name INTO p FROM himitsu.persons WHERE id = v_p_cat;
  IF j->>'error' = 'forbidden' AND p.name = '陳農友' THEN item := 'N1'; result := 'PASS：工作人員改名被擋，成員資料不變';
  ELSE item := 'N1'; result := format('FAIL：%s／%s', j::text, p.name); END IF;
  RETURN NEXT;

  -- N2：來賓列（沒有連到成員）只改名單列
  PERFORM pg_temp.himitsu_rn_as(U_SEC);
  j := himitsu.rename_attendee(v_guest, ' 王大董 ', ' ');
  EXECUTE 'RESET ROLE';
  SELECT guest_name, guest_org INTO r FROM himitsu.event_attendees WHERE id = v_guest;
  IF (j->>'ok')::boolean AND NOT (j->>'person_updated')::boolean AND r.guest_name = '王大董' AND r.guest_org IS NULL THEN
    item := 'N2'; result := 'PASS：來賓列改姓名、清空單位，沒有動成員';
  ELSE item := 'N2'; result := format('FAIL：%s／%s／%s', j::text, r.guest_name, r.guest_org); END IF;
  RETURN NEXT;

  -- N3：依人員分類匯入的列 → 名單列與成員一起改
  PERFORM pg_temp.himitsu_rn_as(U_SEC);
  j := himitsu.rename_attendee(v_cat, '陳大農友', '芳苑鄉');
  EXECUTE 'RESET ROLE';
  SELECT guest_name, guest_org INTO r FROM himitsu.event_attendees WHERE id = v_cat;
  SELECT name, affiliation INTO p FROM himitsu.persons WHERE id = v_p_cat;
  IF (j->>'person_updated')::boolean AND r.guest_name = '陳大農友' AND r.guest_org = '芳苑鄉'
     AND p.name = '陳大農友' AND p.affiliation = '芳苑鄉' THEN
    item := 'N3'; result := 'PASS：分類匯入的列，名單與會員頁一起改';
  ELSE item := 'N3'; result := format('FAIL：%s／%s／%s／%s／%s', j::text, r.guest_name, r.guest_org, p.name, p.affiliation); END IF;
  RETURN NEXT;

  -- N4：會員身分列，單位＝所屬法人 → 成員改名、單位不抄法人；名單列不留覆寫
  PERFORM pg_temp.himitsu_rn_as(U_SEC);
  j := himitsu.rename_attendee(v_rep, '林大代表', '彰化農產');
  EXECUTE 'RESET ROLE';
  SELECT guest_name, guest_org INTO r FROM himitsu.event_attendees WHERE id = v_rep;
  SELECT name, affiliation INTO p FROM himitsu.persons WHERE id = v_p_rep;
  IF (j->>'ok')::boolean AND r.guest_name IS NULL AND r.guest_org IS NULL
     AND p.name = '林大代表' AND p.affiliation = '舊單位' THEN
    item := 'N4'; result := 'PASS：會員列改名寫進成員，單位同法人時不覆寫';
  ELSE item := 'N4'; result := format('FAIL：%s／%s／%s／%s／%s', j::text, r.guest_name, r.guest_org, p.name, p.affiliation); END IF;
  RETURN NEXT;

  -- N5：會員身分列，單位跟法人不同 → 成員單位改、名單列顯示新單位；法人名稱不動
  PERFORM pg_temp.himitsu_rn_as(U_SEC);
  j := himitsu.rename_attendee(v_rep, '林大代表', '彰化農產二廠');
  EXECUTE 'RESET ROLE';
  SELECT guest_org INTO r FROM himitsu.event_attendees WHERE id = v_rep;
  SELECT affiliation INTO p FROM himitsu.persons WHERE id = v_p_rep;
  IF (j->>'ok')::boolean AND r.guest_org = '彰化農產二廠' AND p.affiliation = '彰化農產二廠'
     AND (SELECT name FROM himitsu.legal_entities WHERE id = v_entity) = '彰化農產' THEN
    item := 'N5'; result := 'PASS：會員列改單位寫進成員與名單，法人名稱不動';
  ELSE item := 'N5'; result := format('FAIL：%s／%s／%s', j::text, r.guest_org, p.affiliation); END IF;
  RETURN NEXT;

  -- N6：姓名空白、單位超過 100 字 → 擋下，兩邊都不改
  PERFORM pg_temp.himitsu_rn_as(U_SEC);
  j := himitsu.rename_attendee(v_cat, '   ', '芳苑鄉');
  IF j->>'error' = 'name_required' THEN
    j := himitsu.rename_attendee(v_cat, '陳農友', repeat('長', 101));
  END IF;
  EXECUTE 'RESET ROLE';
  SELECT guest_name, guest_org INTO r FROM himitsu.event_attendees WHERE id = v_cat;
  SELECT name, affiliation INTO p FROM himitsu.persons WHERE id = v_p_cat;
  IF j->>'error' = 'org_too_long' AND r.guest_name = '陳大農友' AND p.name = '陳大農友' AND p.affiliation = '芳苑鄉' THEN
    item := 'N6'; result := 'PASS：姓名空白、單位過長都擋下，資料不變';
  ELSE item := 'N6'; result := format('FAIL：%s／%s／%s', j::text, r.guest_name, p.name); END IF;
  RETURN NEXT;

  PERFORM pg_temp.himitsu_rn_cleanup();
  item := '收尾'; result := 'PASS：測試資料已全部清除'; RETURN NEXT;
END $$;

SELECT * FROM pg_temp.himitsu_rn_test();
