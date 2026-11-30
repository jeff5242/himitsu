-- ============================================================================
-- HiMitsu L30：旺年會後台調整（米屋煜軒 2026-11-30 需求）
-- 執行位置：Supabase SQL Editor 貼上執行一次（需先跑過 L28 invitations）。
-- 鐵律：本檔只建 himitsu schema 內物件，不觸碰 public。
--   1. 名單加「需接駁」needs_shuttle 與工作人員「備註」note（CSV 可帶入）
--   2. CSV 匯入支援「序號」：有序號＝完全覆寫那一列（空白欄位清空），沒序號＝新增
--      會員列（掛會籍身分）不能用 CSV 覆寫，略過並回報筆數
--   3. 邀請卡回覆／公開報名可勾「需要接駁」；邀請卡可放 LINE 官方帳號加好友連結
-- ============================================================================

ALTER TABLE himitsu.event_attendees
  ADD COLUMN IF NOT EXISTS needs_shuttle BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS note TEXT CHECK (note IS NULL OR char_length(note) <= 500);
ALTER TABLE himitsu.event_registrations
  ADD COLUMN IF NOT EXISTS needs_shuttle BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE himitsu.event_invitations
  ADD COLUMN IF NOT EXISTS line_oa_url TEXT
  CHECK (line_oa_url IS NULL OR (line_oa_url ~ '^https://' AND char_length(line_oa_url) <= 500));

-- ── 來賓 CSV 匯入核心：序號覆寫＋接駁＋備註（其餘規則同 L24）──────────────────
CREATE OR REPLACE FUNCTION himitsu.import_guests_core(p_event UUID, p_rows JSONB)
RETURNS JSON LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_org UUID;
  v_row RECORD;
  v_att himitsu.event_attendees%ROWTYPE;
  v_name TEXT; v_org_name TEXT; v_tag TEXT; v_label TEXT;
  v_inserted INT := 0; v_updated INT := 0; v_skipped INT := 0; v_members INT := 0; v_tables INT := 0;
  v_member_seqs INT[] := '{}';
BEGIN
  SELECT org_id INTO v_org FROM himitsu.events WHERE id = p_event;
  IF v_org IS NULL THEN
    RETURN json_build_object('ok', false, 'error', 'event_not_found');
  END IF;
  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rows) = 0 THEN
    RETURN json_build_object('ok', false, 'error', 'empty');
  END IF;
  IF jsonb_array_length(p_rows) > 1000 THEN
    RETURN json_build_object('ok', false, 'error', 'too_many', 'detail', '一次最多 1000 筆');
  END IF;

  BEGIN
    -- 第 1 步：檢查序號（存在、不重複），並先把要覆寫的列移出桌次，
    --         這樣「甲換到乙的桌、乙換到別桌」不會因為順序先後被誤判爆桌
    FOR v_row IN
      SELECT x.line, x.seq_no, x.ord FROM ROWS FROM (jsonb_to_recordset(p_rows) AS (line INT, seq_no INT))
             WITH ORDINALITY AS x(line, seq_no, ord)
       WHERE x.seq_no IS NOT NULL ORDER BY x.ord
    LOOP
      v_label := format('第 %s 列', COALESCE(v_row.line, v_row.ord + 1));
      IF (SELECT count(*) FROM jsonb_array_elements(p_rows) e WHERE (e->>'seq_no')::int = v_row.seq_no) > 1 THEN
        RAISE EXCEPTION '%：序號 % 在檔案裡出現不只一次', v_label, v_row.seq_no USING ERRCODE = '22023';
      END IF;
      SELECT * INTO v_att FROM himitsu.event_attendees WHERE event_id = p_event AND seq_no = v_row.seq_no;
      IF NOT FOUND THEN
        RAISE EXCEPTION '%：序號 % 不在本活動名單上（要新增請把序號留空）', v_label, v_row.seq_no USING ERRCODE = '22023';
      END IF;
      IF v_att.category = 'member' THEN
        v_member_seqs := v_member_seqs || v_row.seq_no;
        CONTINUE;
      END IF;
      UPDATE himitsu.event_attendees SET table_no = NULL WHERE id = v_att.id;
    END LOOP;

    -- 第 2 步：依檔案順序覆寫或新增
    FOR v_row IN
      SELECT x.* FROM ROWS FROM (jsonb_to_recordset(p_rows)
               AS (line INT, seq_no INT, name TEXT, org TEXT, tag TEXT, table_no INT,
                   title TEXT, mobile TEXT, diet TEXT, companions INT, roll_call BOOLEAN,
                   needs_shuttle BOOLEAN, note TEXT))
             WITH ORDINALITY AS x(line, seq_no, name, org, tag, table_no, title, mobile, diet, companions,
                                  roll_call, needs_shuttle, note, ord)
       ORDER BY x.ord
    LOOP
      v_label := format('第 %s 列', COALESCE(v_row.line, v_row.ord + 1));
      v_name := btrim(COALESCE(v_row.name, ''));
      v_org_name := NULLIF(btrim(COALESCE(v_row.org, '')), '');
      v_tag := NULLIF(btrim(COALESCE(v_row.tag, '')), '');

      IF v_row.seq_no = ANY(v_member_seqs) THEN
        v_members := v_members + 1;
        CONTINUE;
      END IF;
      IF v_name = '' THEN
        RAISE EXCEPTION '%：姓名空白', v_label USING ERRCODE = '22023';
      END IF;
      IF char_length(v_name) > 50 OR char_length(COALESCE(v_org_name, '')) > 100
         OR char_length(COALESCE(v_tag, '')) > 20 THEN
        RAISE EXCEPTION '%：姓名／單位／身分超過長度上限（50／100／20 字）', v_label USING ERRCODE = '22023';
      END IF;
      IF char_length(COALESCE(v_row.note, '')) > 500 THEN
        RAISE EXCEPTION '%：備註超過 500 字', v_label USING ERRCODE = '22023';
      END IF;
      IF v_row.table_no IS NOT NULL AND v_row.table_no <= 0 THEN
        RAISE EXCEPTION '%：桌號必須是正整數', v_label USING ERRCODE = '22023';
      END IF;
      IF COALESCE(v_row.companions, 0) NOT BETWEEN 0 AND 20 THEN
        RAISE EXCEPTION '%：攜伴人數必須是 0～20', v_label USING ERRCODE = '22023';
      END IF;

      -- 新增列：同姓名＋單位已在名單就略過（覆寫列不受此限）
      IF v_row.seq_no IS NULL AND EXISTS (
        SELECT 1 FROM himitsu.event_attendees a
         WHERE a.event_id = p_event AND a.removed_at IS NULL
           AND a.guest_name = v_name AND a.guest_org IS NOT DISTINCT FROM v_org_name
      ) THEN
        v_skipped := v_skipped + 1;
        CONTINUE;
      END IF;

      IF v_row.table_no IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM himitsu.event_tables t WHERE t.event_id = p_event AND t.table_no = v_row.table_no
      ) THEN
        INSERT INTO himitsu.event_tables(org_id, event_id, table_no) VALUES (v_org, p_event, v_row.table_no);
        v_tables := v_tables + 1;
      END IF;

      BEGIN
        IF v_row.seq_no IS NOT NULL THEN
          -- 完全覆寫：檔案空白的欄位就清空；報到、邀請回覆、序號、除名狀態不動
          UPDATE himitsu.event_attendees SET
            guest_name = v_name, guest_org = v_org_name, guest_tag = v_tag, table_no = v_row.table_no,
            guest_title = NULLIF(btrim(COALESCE(v_row.title, '')), ''),
            guest_mobile = NULLIF(btrim(COALESCE(v_row.mobile, '')), ''),
            diet = NULLIF(btrim(COALESCE(v_row.diet, '')), ''),
            companions = COALESCE(v_row.companions, 0),
            roll_call = COALESCE(v_row.roll_call, false),
            needs_shuttle = COALESCE(v_row.needs_shuttle, false),
            note = NULLIF(btrim(COALESCE(v_row.note, '')), '')
          WHERE event_id = p_event AND seq_no = v_row.seq_no;
          v_updated := v_updated + 1;
        ELSE
          INSERT INTO himitsu.event_attendees(org_id, event_id, category, source,
                                              guest_name, guest_org, guest_tag, table_no,
                                              guest_title, guest_mobile, diet, companions, roll_call,
                                              needs_shuttle, note)
          VALUES (v_org, p_event, 'guest', 'import', v_name, v_org_name, v_tag, v_row.table_no,
                  NULLIF(btrim(COALESCE(v_row.title, '')), ''), NULLIF(btrim(COALESCE(v_row.mobile, '')), ''),
                  NULLIF(btrim(COALESCE(v_row.diet, '')), ''), COALESCE(v_row.companions, 0),
                  COALESCE(v_row.roll_call, false), COALESCE(v_row.needs_shuttle, false),
                  NULLIF(btrim(COALESCE(v_row.note, '')), ''));
          v_inserted := v_inserted + 1;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION '%（%）：%', v_label, v_name, SQLERRM USING ERRCODE = SQLSTATE;
      END;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RETURN json_build_object('ok', false, 'error', 'rejected', 'detail', SQLERRM);
  END;

  RETURN json_build_object('ok', true, 'inserted', v_inserted, 'updated', v_updated,
                           'skipped', v_skipped, 'skipped_members', v_members, 'tables_created', v_tables);
END $$;
REVOKE ALL ON FUNCTION himitsu.import_guests_core(UUID, JSONB) FROM PUBLIC, anon, authenticated;

-- ── 邀請卡：回覆可勾接駁、卡片帶 LINE 官方帳號連結 ─────────────────────────
CREATE OR REPLACE FUNCTION himitsu.get_invitation(p_token UUID)
RETURNS JSON LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, himitsu AS $$
DECLARE
  v_att   himitsu.event_attendees%ROWTYPE;
  v_inv   himitsu.event_invitations%ROWTYPE;
  v_event himitsu.events%ROWTYPE;
  v_org   himitsu.organizations%ROWTYPE;
  v_kind  TEXT;
  v_guest JSON;
BEGIN
  SELECT * INTO v_att FROM himitsu.event_attendees WHERE invite_token = p_token AND removed_at IS NULL;
  IF FOUND THEN
    v_kind := 'personal';
    SELECT * INTO v_inv FROM himitsu.event_invitations WHERE event_id = v_att.event_id;
  ELSE
    v_kind := 'public';
    SELECT * INTO v_inv FROM himitsu.event_invitations WHERE public_token = p_token AND is_public_open;
  END IF;
  IF v_inv.event_id IS NULL THEN RETURN json_build_object('ok', false, 'error', 'not_found'); END IF;
  IF NOT v_inv.is_enabled THEN RETURN json_build_object('ok', false, 'error', 'not_open'); END IF;

  SELECT * INTO v_event FROM himitsu.events WHERE id = v_inv.event_id;
  IF v_event.status = 'closed' THEN RETURN json_build_object('ok', false, 'error', 'ended'); END IF;
  SELECT * INTO v_org FROM himitsu.organizations WHERE id = v_inv.org_id;

  IF v_kind = 'personal' THEN
    SELECT json_build_object(
      'name', COALESCE(v_att.guest_name, p.name),
      'org', COALESCE(v_att.guest_org, le.name),
      'title', COALESCE(v_att.guest_title, i.title),
      'mobile_masked', CASE
        WHEN char_length(COALESCE(v_att.guest_mobile, p.mobile, '')) >= 7
          THEN left(COALESCE(v_att.guest_mobile, p.mobile), 4) || '***' || right(COALESCE(v_att.guest_mobile, p.mobile), 3)
        END,
      'diet', v_att.diet,
      'companions', v_att.companions,
      'rsvp_status', v_att.rsvp_status,
      'rsvp_note', v_att.rsvp_note,
      'needs_shuttle', v_att.needs_shuttle,
      'table_no', CASE WHEN v_inv.show_table THEN v_att.table_no END)
    INTO v_guest
    FROM (SELECT 1) one
    LEFT JOIN himitsu.identities i ON i.id = v_att.identity_id
    LEFT JOIN himitsu.persons p ON p.id = i.person_id
    LEFT JOIN himitsu.legal_entities le ON le.id = i.entity_id;
  END IF;

  RETURN json_build_object(
    'ok', true,
    'kind', v_kind,
    'is_closed', v_inv.deadline IS NOT NULL AND v_inv.deadline < NOW(),
    'org', json_build_object('name', v_org.name, 'logo_url', v_org.logo_url, 'theme', v_org.theme),
    'event', json_build_object('name', v_event.name, 'starts_at', v_event.starts_at, 'venue', v_event.venue),
    'card', json_build_object(
      'headline', v_inv.headline, 'greeting', v_inv.greeting, 'hero_image_url', v_inv.hero_image_url,
      'map_url', v_inv.map_url, 'agenda', v_inv.agenda, 'contact', v_inv.contact,
      'deadline', v_inv.deadline, 'show_table', v_inv.show_table, 'line_oa_url', v_inv.line_oa_url),
    'guest', v_guest);
END $$;

-- 參數多了 p_shuttle：先刪舊版，避免同名多版本讓 PostgREST 選錯
DROP FUNCTION IF EXISTS himitsu.submit_rsvp(UUID, BOOLEAN, INT, TEXT, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS himitsu.submit_registration(UUID, TEXT, TEXT, TEXT, TEXT, BOOLEAN, INT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION himitsu.submit_rsvp(
  p_token UUID, p_attending BOOLEAN, p_companions INT, p_diet TEXT,
  p_mobile TEXT, p_title TEXT, p_note TEXT, p_shuttle BOOLEAN DEFAULT NULL)
RETURNS JSON LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, himitsu AS $$
DECLARE
  v_att    himitsu.event_attendees%ROWTYPE;
  v_inv    himitsu.event_invitations%ROWTYPE;
  v_status TEXT;
  v_diet   TEXT := NULLIF(btrim(COALESCE(p_diet, '')), '');
  v_title  TEXT := NULLIF(btrim(COALESCE(p_title, '')), '');
  v_note   TEXT := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_raw    TEXT := NULLIF(btrim(COALESCE(p_mobile, '')), '');
  v_mobile TEXT;
BEGIN
  SELECT * INTO v_att FROM himitsu.event_attendees WHERE invite_token = p_token AND removed_at IS NULL;
  IF NOT FOUND THEN RETURN json_build_object('ok', false, 'error', 'not_found'); END IF;
  SELECT * INTO v_inv FROM himitsu.event_invitations WHERE event_id = v_att.event_id;
  IF v_inv.event_id IS NULL OR NOT v_inv.is_enabled THEN
    RETURN json_build_object('ok', false, 'error', 'not_open');
  END IF;
  SELECT status INTO v_status FROM himitsu.events WHERE id = v_att.event_id;
  IF v_status = 'closed' THEN RETURN json_build_object('ok', false, 'error', 'ended'); END IF;
  IF v_inv.deadline IS NOT NULL AND v_inv.deadline < NOW() THEN
    RETURN json_build_object('ok', false, 'error', 'deadline_passed');
  END IF;

  IF p_attending IS NULL THEN RETURN json_build_object('ok', false, 'error', 'invalid'); END IF;
  IF p_attending AND (p_companions IS NULL OR p_companions NOT BETWEEN 0 AND 20) THEN
    RETURN json_build_object('ok', false, 'error', 'invalid_companions');
  END IF;
  IF char_length(COALESCE(v_diet, '')) > 10 OR char_length(COALESCE(v_title, '')) > 50
     OR char_length(COALESCE(v_note, '')) > 500 THEN
    RETURN json_build_object('ok', false, 'error', 'too_long');
  END IF;
  IF v_raw IS NOT NULL THEN
    v_mobile := himitsu.normalize_rsvp_mobile(v_raw);
    IF v_mobile IS NULL THEN RETURN json_build_object('ok', false, 'error', 'invalid_mobile'); END IF;
  END IF;

  BEGIN
    UPDATE himitsu.event_attendees SET
      rsvp_status  = CASE WHEN p_attending THEN 'attending' ELSE 'declined' END,
      rsvp_at      = NOW(),
      rsvp_note    = v_note,
      companions   = CASE WHEN p_attending THEN p_companions ELSE companions END,
      diet         = CASE WHEN p_attending THEN v_diet ELSE diet END,
      needs_shuttle = CASE WHEN p_attending AND p_shuttle IS NOT NULL THEN p_shuttle ELSE needs_shuttle END,
      guest_mobile = COALESCE(v_mobile, guest_mobile),
      guest_title  = COALESCE(v_title, guest_title)
    WHERE id = v_att.id;
  EXCEPTION WHEN raise_exception THEN
    -- 攜伴變多、桌子坐不下（guard_table_assignment）：不改資料，請來賓聯絡主辦
    RETURN json_build_object('ok', false, 'error', 'table_full');
  END;
  RETURN json_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION himitsu.submit_registration(
  p_token UUID, p_name TEXT, p_org TEXT, p_title TEXT, p_mobile TEXT,
  p_attending BOOLEAN, p_companions INT, p_diet TEXT, p_note TEXT, p_shuttle BOOLEAN DEFAULT NULL)
RETURNS JSON LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, himitsu AS $$
DECLARE
  v_inv     himitsu.event_invitations%ROWTYPE;
  v_status  TEXT;
  v_name    TEXT := NULLIF(btrim(COALESCE(p_name, '')), '');
  v_org     TEXT := NULLIF(btrim(COALESCE(p_org, '')), '');
  v_title   TEXT := NULLIF(btrim(COALESCE(p_title, '')), '');
  v_diet    TEXT := NULLIF(btrim(COALESCE(p_diet, '')), '');
  v_note    TEXT := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_mobile  TEXT := himitsu.normalize_rsvp_mobile(p_mobile);
  v_pending INT;
BEGIN
  SELECT * INTO v_inv FROM himitsu.event_invitations
   WHERE public_token = p_token AND is_public_open AND is_enabled;
  IF NOT FOUND THEN RETURN json_build_object('ok', false, 'error', 'not_open'); END IF;
  SELECT status INTO v_status FROM himitsu.events WHERE id = v_inv.event_id;
  IF v_status = 'closed' THEN RETURN json_build_object('ok', false, 'error', 'ended'); END IF;
  IF v_inv.deadline IS NOT NULL AND v_inv.deadline < NOW() THEN
    RETURN json_build_object('ok', false, 'error', 'deadline_passed');
  END IF;

  IF v_name IS NULL OR p_attending IS NULL THEN RETURN json_build_object('ok', false, 'error', 'invalid'); END IF;
  IF v_mobile IS NULL THEN RETURN json_build_object('ok', false, 'error', 'invalid_mobile'); END IF;
  IF p_attending AND (p_companions IS NULL OR p_companions NOT BETWEEN 0 AND 20) THEN
    RETURN json_build_object('ok', false, 'error', 'invalid_companions');
  END IF;
  IF char_length(v_name) > 50 OR char_length(COALESCE(v_org, '')) > 100 OR char_length(COALESCE(v_title, '')) > 50
     OR char_length(COALESCE(v_diet, '')) > 10 OR char_length(COALESCE(v_note, '')) > 500 THEN
    RETURN json_build_object('ok', false, 'error', 'too_long');
  END IF;

  -- 已經在名單上（同姓名＋同手機）：不另建報名，請他用專屬連結或聯絡主辦
  IF EXISTS (SELECT 1 FROM himitsu.event_attendees
              WHERE event_id = v_inv.event_id AND removed_at IS NULL
                AND guest_name = v_name AND guest_mobile = v_mobile) THEN
    RETURN json_build_object('ok', false, 'error', 'already_on_list');
  END IF;

  -- 防灌爆：每個活動最多 500 筆待確認
  SELECT count(*) INTO v_pending FROM himitsu.event_registrations
   WHERE event_id = v_inv.event_id AND status = 'pending';
  IF v_pending >= 500 AND NOT EXISTS (
       SELECT 1 FROM himitsu.event_registrations
        WHERE event_id = v_inv.event_id AND status = 'pending' AND name = v_name AND mobile = v_mobile) THEN
    RETURN json_build_object('ok', false, 'error', 'too_many');
  END IF;

  INSERT INTO himitsu.event_registrations(org_id, event_id, name, org_name, title, mobile,
                                          attending, companions, diet, note, needs_shuttle)
  VALUES (v_inv.org_id, v_inv.event_id, v_name, v_org, v_title, v_mobile,
          p_attending, CASE WHEN p_attending THEN p_companions ELSE 0 END,
          CASE WHEN p_attending THEN v_diet END, v_note, p_attending AND COALESCE(p_shuttle, false))
  ON CONFLICT (event_id, name, mobile) WHERE status = 'pending' DO UPDATE SET
    org_name = EXCLUDED.org_name, title = EXCLUDED.title, attending = EXCLUDED.attending,
    companions = EXCLUDED.companions, diet = EXCLUDED.diet, note = EXCLUDED.note,
    needs_shuttle = EXCLUDED.needs_shuttle, updated_at = NOW();
  RETURN json_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION himitsu.approve_registration(p_id UUID)
RETURNS JSON LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, himitsu AS $$
DECLARE
  v_reg      himitsu.event_registrations%ROWTYPE;
  v_attendee UUID;
  v_merged   BOOLEAN := false;
BEGIN
  SELECT * INTO v_reg FROM himitsu.event_registrations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN json_build_object('ok', false, 'error', 'not_found'); END IF;
  IF NOT himitsu.has_perm(v_reg.org_id, 'events.write') THEN
    RETURN json_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF v_reg.status <> 'pending' THEN RETURN json_build_object('ok', false, 'error', 'already_decided'); END IF;

  SELECT id INTO v_attendee FROM himitsu.event_attendees
   WHERE event_id = v_reg.event_id AND removed_at IS NULL
     AND guest_name = v_reg.name AND COALESCE(guest_org, '') = COALESCE(v_reg.org_name, '')
   ORDER BY seq_no LIMIT 1;

  IF v_attendee IS NOT NULL THEN
    v_merged := true;
    UPDATE himitsu.event_attendees SET
      rsvp_status  = CASE WHEN v_reg.attending THEN 'attending' ELSE 'declined' END,
      rsvp_at      = NOW(),
      rsvp_note    = COALESCE(v_reg.note, rsvp_note),
      companions   = CASE WHEN v_reg.attending THEN v_reg.companions ELSE companions END,
      diet         = CASE WHEN v_reg.attending THEN v_reg.diet ELSE diet END,
      needs_shuttle = CASE WHEN v_reg.attending THEN v_reg.needs_shuttle ELSE needs_shuttle END,
      guest_mobile = v_reg.mobile,
      guest_title  = COALESCE(v_reg.title, guest_title)
    WHERE id = v_attendee;
  ELSE
    INSERT INTO himitsu.event_attendees(org_id, event_id, category, source, guest_name, guest_org,
                                        guest_title, guest_mobile, diet, companions, needs_shuttle,
                                        rsvp_status, rsvp_at, rsvp_note)
    VALUES (v_reg.org_id, v_reg.event_id, 'guest', 'manual', v_reg.name, v_reg.org_name,
            v_reg.title, v_reg.mobile, v_reg.diet, v_reg.companions, v_reg.needs_shuttle,
            CASE WHEN v_reg.attending THEN 'attending' ELSE 'declined' END, NOW(), v_reg.note)
    RETURNING id INTO v_attendee;
  END IF;

  UPDATE himitsu.event_registrations
     SET status = 'approved', attendee_id = v_attendee, decided_by = auth.uid(), decided_at = NOW(), updated_at = NOW()
   WHERE id = p_id;
  RETURN json_build_object('ok', true, 'attendee_id', v_attendee, 'merged', v_merged);
END $$;

GRANT EXECUTE ON FUNCTION himitsu.get_invitation(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION himitsu.submit_rsvp(UUID, BOOLEAN, INT, TEXT, TEXT, TEXT, TEXT, BOOLEAN) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION himitsu.submit_registration(UUID, TEXT, TEXT, TEXT, TEXT, BOOLEAN, INT, TEXT, TEXT, BOOLEAN) TO anon, authenticated;
REVOKE EXECUTE ON FUNCTION himitsu.approve_registration(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION himitsu.approve_registration(UUID) TO authenticated;
