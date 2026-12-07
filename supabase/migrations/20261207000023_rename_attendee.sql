-- ============================================================================
-- HiMitsu L34：名單上改姓名、單位，會員資料一起改
-- 執行位置：Supabase SQL Editor 貼上執行一次（需先跑過 L21 person_categories）。
-- 鐵律：本檔只建 himitsu schema 內物件，不觸碰 public。
--
-- 米屋 12/7：秘書在活動名單改了會員的姓名、單位，「會員」頁也要跟著改。
-- 名單列與成員（persons）兩邊在同一個交易裡更新，任一邊被擋就都不改。
--   * 來賓列（沒有連到成員）：只改名單列 guest_name／guest_org。
--   * 依人員分類匯入的列（person_id）：名單列＋persons.name／affiliation。
--   * 會員身分列（identity_id）：persons.name／affiliation；名單列 guest_name 清空
--     （顯示改回成員姓名）；單位跟所屬法人同名或空白時 guest_org 清空，不同時存在
--     guest_org（法人名稱是多位代表共用的資料，不在這裡改）。
-- 改成員資料需要 persons.write，改名單需要 events.write。
-- 只改這一場的名單列；成員在其他活動名單上的列不動。
-- ============================================================================

CREATE OR REPLACE FUNCTION himitsu.rename_attendee(p_attendee UUID, p_name TEXT, p_org TEXT)
RETURNS JSON LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, himitsu AS $$
DECLARE
  v_att himitsu.event_attendees%ROWTYPE;
  v_name TEXT := NULLIF(btrim(COALESCE(p_name, '')), '');
  v_org TEXT := NULLIF(btrim(COALESCE(p_org, '')), '');
  v_person UUID;
  v_entity_name TEXT;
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

  UPDATE himitsu.event_attendees
     SET guest_name = CASE WHEN identity_id IS NULL THEN v_name END,
         guest_org = CASE WHEN identity_id IS NULL THEN v_org
                          WHEN v_org IS DISTINCT FROM v_entity_name THEN v_org END
   WHERE id = p_attendee;

  RETURN json_build_object('ok', true, 'person_updated', v_person IS NOT NULL);
END $$;

REVOKE EXECUTE ON FUNCTION himitsu.rename_attendee(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION himitsu.rename_attendee(UUID, TEXT, TEXT) TO authenticated;
