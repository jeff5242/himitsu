-- ============================================================================
-- HiMitsu L35：會員改名時，其他活動名單上的同一個人一起改
-- 執行位置：Supabase SQL Editor 貼上執行一次（需先跑過 20261207000023_rename_attendee）。
-- 鐵律：本檔只建 himitsu schema 內物件，不觸碰 public。
--
-- 米屋 12/7：L34 只改當場名單列；依人員分類匯入的列在匯入當下抄了一份姓名、單位，
-- 其他活動名單仍顯示舊資料。改成：同一個成員（persons）在同協會所有活動名單上的列，
-- 跟當場名單列用同一套規則一起改（含不出席、已結束的活動）。
--   * 依人員分類匯入的列（person_id）：guest_name／guest_org 改成新值。
--   * 同一個會員身分（identity_id 相同）的列：guest_name 清空；單位跟所屬法人不同才存 guest_org。
--   * 同一人的其他會員身分（代表別的法人）：只清空 guest_name（姓名跟著成員），
--     單位是那個身分的法人，不動。
--   * 沒有連到成員的來賓列：只改當場這一列（無法判斷是不是同一個人）。
-- 回傳 other_events：當場以外，一起改到的活動數。
-- ============================================================================

CREATE OR REPLACE FUNCTION himitsu.rename_attendee(p_attendee UUID, p_name TEXT, p_org TEXT)
RETURNS JSON LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, himitsu AS $$
DECLARE
  v_att himitsu.event_attendees%ROWTYPE;
  v_name TEXT := NULLIF(btrim(COALESCE(p_name, '')), '');
  v_org TEXT := NULLIF(btrim(COALESCE(p_org, '')), '');
  v_person UUID;
  v_entity_name TEXT;
  v_other_events INT := 0;
BEGIN
  SELECT * INTO v_att FROM himitsu.event_attendees WHERE id = p_attendee;
  IF NOT FOUND THEN RETURN json_build_object('ok', false, 'error', 'not_found'); END IF;
  IF NOT himitsu.has_perm(v_att.org_id, 'events.write') THEN
    RETURN json_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF v_name IS NULL THEN RETURN json_build_object('ok', false, 'error', 'name_required'); END IF;
  IF char_length(v_name) > 100 THEN RETURN json_build_object('ok', false, 'error', 'name_too_long'); END IF;

  IF v_att.identity_id IS NOT NULL THEN
    SELECT i.person_id, le.name INTO v_person, v_entity_name
      FROM himitsu.identities i
      LEFT JOIN himitsu.legal_entities le ON le.id = i.entity_id
     WHERE i.id = v_att.identity_id;
  ELSE
    v_person := v_att.person_id;
  END IF;

  IF v_person IS NOT NULL THEN
    IF NOT himitsu.has_perm(v_att.org_id, 'persons.write') THEN
      RETURN json_build_object('ok', false, 'error', 'forbidden_persons');
    END IF;
    -- persons.affiliation 有 100 字上限
    IF v_org IS NOT NULL AND char_length(v_org) > 100 THEN
      RETURN json_build_object('ok', false, 'error', 'org_too_long');
    END IF;
    UPDATE himitsu.persons
       SET name = v_name,
           -- 單位就是所屬法人名稱時，不把法人名稱抄進成員的單位
           affiliation = CASE WHEN v_entity_name IS NOT NULL AND v_org IS NOT DISTINCT FROM v_entity_name
                              THEN affiliation ELSE v_org END
     WHERE id = v_person AND org_id = v_att.org_id;
  END IF;

  -- 當場這一列＋同一個成員在同協會所有名單上的列
  WITH updated AS (
    UPDATE himitsu.event_attendees a
       SET guest_name = CASE WHEN a.identity_id IS NULL THEN v_name END,
           guest_org = CASE
             WHEN a.identity_id IS NULL THEN v_org
             WHEN a.identity_id IS NOT DISTINCT FROM v_att.identity_id THEN
               CASE WHEN v_org IS DISTINCT FROM v_entity_name THEN v_org END
             ELSE a.guest_org
           END
     WHERE a.id = p_attendee
        OR (v_person IS NOT NULL
            AND a.org_id = v_att.org_id
            AND (a.person_id = v_person
                 OR a.identity_id IN (SELECT i.id FROM himitsu.identities i
                                       WHERE i.person_id = v_person AND i.org_id = v_att.org_id)))
    RETURNING a.event_id
  )
  SELECT count(DISTINCT event_id) FILTER (WHERE event_id <> v_att.event_id)
    INTO v_other_events FROM updated;

  RETURN json_build_object('ok', true, 'person_updated', v_person IS NOT NULL,
                           'other_events', v_other_events);
END $$;

REVOKE EXECUTE ON FUNCTION himitsu.rename_attendee(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION himitsu.rename_attendee(UUID, TEXT, TEXT) TO authenticated;
