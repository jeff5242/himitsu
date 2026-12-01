-- ============================================================================
-- HiMitsu L31：LINE Login 版邀請卡（LIFF）
-- 執行位置：Supabase SQL Editor 貼上執行一次（需先跑過 L30 banquet_admin）。
-- 鐵律：本檔只建 himitsu schema 內物件，不觸碰 public。
--   1. 邀請卡可設 LIFF ID（米屋大家庭 LINE Login channel 的 LIFF app）
--   2. 貴賓從 LINE 打開專屬連結並登入後，名單那一列記下 LINE userId／名稱／是否已加好友
--   3. 公開報名用 LINE 登入時，同樣記下，確認報名後帶進名單
-- 注意：userId 由瀏覽器端 LIFF 取得、未經伺服器驗證 ID token，只能用來「對照」，
--       日後要拿來推播前，必須改成伺服器驗證 ID token。
-- ============================================================================

ALTER TABLE himitsu.event_invitations
  ADD COLUMN IF NOT EXISTS liff_id TEXT CHECK (liff_id IS NULL OR liff_id ~ '^[0-9]{6,20}-[A-Za-z0-9]{4,20}$');

ALTER TABLE himitsu.event_attendees
  ADD COLUMN IF NOT EXISTS line_user_id      TEXT CHECK (line_user_id IS NULL OR line_user_id ~ '^U[0-9a-f]{32}$'),
  ADD COLUMN IF NOT EXISTS line_display_name TEXT CHECK (line_display_name IS NULL OR char_length(line_display_name) <= 100),
  ADD COLUMN IF NOT EXISTS line_is_friend    BOOLEAN,
  ADD COLUMN IF NOT EXISTS line_linked_at    TIMESTAMPTZ;
ALTER TABLE himitsu.event_registrations
  ADD COLUMN IF NOT EXISTS line_user_id      TEXT CHECK (line_user_id IS NULL OR line_user_id ~ '^U[0-9a-f]{32}$'),
  ADD COLUMN IF NOT EXISTS line_display_name TEXT CHECK (line_display_name IS NULL OR char_length(line_display_name) <= 100),
  ADD COLUMN IF NOT EXISTS line_is_friend    BOOLEAN,
  ADD COLUMN IF NOT EXISTS line_linked_at    TIMESTAMPTZ;

-- LINE userId 格式：U＋32 碼小寫十六進位；不符回 NULL
CREATE OR REPLACE FUNCTION himitsu.valid_line_user_id(p_value TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_value ~ '^U[0-9a-f]{32}$' THEN p_value END;
$$;

-- ── 匿名：專屬連結登入 LINE 後，把 LINE 身分記到名單那一列 ─────────────────────
CREATE OR REPLACE FUNCTION himitsu.link_line(p_token UUID, p_line_user_id TEXT, p_line_name TEXT, p_is_friend BOOLEAN)
RETURNS JSON LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, himitsu AS $$
DECLARE
  v_att    himitsu.event_attendees%ROWTYPE;
  v_inv    himitsu.event_invitations%ROWTYPE;
  v_status TEXT;
  v_id     TEXT := himitsu.valid_line_user_id(p_line_user_id);
BEGIN
  IF v_id IS NULL THEN RETURN json_build_object('ok', false, 'error', 'invalid_line_user'); END IF;
  SELECT * INTO v_att FROM himitsu.event_attendees WHERE invite_token = p_token AND removed_at IS NULL;
  IF NOT FOUND THEN RETURN json_build_object('ok', false, 'error', 'not_found'); END IF;
  SELECT * INTO v_inv FROM himitsu.event_invitations WHERE event_id = v_att.event_id;
  IF v_inv.event_id IS NULL OR NOT v_inv.is_enabled THEN RETURN json_build_object('ok', false, 'error', 'not_open'); END IF;
  SELECT status INTO v_status FROM himitsu.events WHERE id = v_att.event_id;
  IF v_status = 'closed' THEN RETURN json_build_object('ok', false, 'error', 'ended'); END IF;

  UPDATE himitsu.event_attendees SET
    line_user_id = v_id,
    line_display_name = left(NULLIF(btrim(COALESCE(p_line_name, '')), ''), 100),
    line_is_friend = COALESCE(p_is_friend, line_is_friend),
    line_linked_at = NOW()
  WHERE id = v_att.id;
  RETURN json_build_object('ok', true);
END $$;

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
      'line_linked', v_att.line_user_id IS NOT NULL,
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
      'deadline', v_inv.deadline, 'show_table', v_inv.show_table, 'line_oa_url', v_inv.line_oa_url,
      'liff_id', v_inv.liff_id),
    'guest', v_guest);
END $$;

-- 參數多了 p_line：先刪舊版，避免同名多版本讓 PostgREST 選錯
DROP FUNCTION IF EXISTS himitsu.submit_registration(UUID, TEXT, TEXT, TEXT, TEXT, BOOLEAN, INT, TEXT, TEXT, BOOLEAN);

CREATE OR REPLACE FUNCTION himitsu.submit_registration(
  p_token UUID, p_name TEXT, p_org TEXT, p_title TEXT, p_mobile TEXT,
  p_attending BOOLEAN, p_companions INT, p_diet TEXT, p_note TEXT, p_shuttle BOOLEAN DEFAULT NULL,
  p_line JSONB DEFAULT NULL)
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
  v_line_id   TEXT := himitsu.valid_line_user_id(p_line->>'user_id');
  v_line_name TEXT := left(NULLIF(btrim(COALESCE(p_line->>'name', '')), ''), 100);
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
                                          attending, companions, diet, note, needs_shuttle,
                                          line_user_id, line_display_name, line_is_friend, line_linked_at)
  VALUES (v_inv.org_id, v_inv.event_id, v_name, v_org, v_title, v_mobile,
          p_attending, CASE WHEN p_attending THEN p_companions ELSE 0 END,
          CASE WHEN p_attending THEN v_diet END, v_note, p_attending AND COALESCE(p_shuttle, false),
          v_line_id, CASE WHEN v_line_id IS NOT NULL THEN v_line_name END,
          CASE WHEN v_line_id IS NOT NULL THEN (p_line->>'is_friend')::boolean END,
          CASE WHEN v_line_id IS NOT NULL THEN NOW() END)
  ON CONFLICT (event_id, name, mobile) WHERE status = 'pending' DO UPDATE SET
    org_name = EXCLUDED.org_name, title = EXCLUDED.title, attending = EXCLUDED.attending,
    companions = EXCLUDED.companions, diet = EXCLUDED.diet, note = EXCLUDED.note,
    needs_shuttle = EXCLUDED.needs_shuttle,
    line_user_id = COALESCE(EXCLUDED.line_user_id, event_registrations.line_user_id),
    line_display_name = COALESCE(EXCLUDED.line_display_name, event_registrations.line_display_name),
    line_is_friend = COALESCE(EXCLUDED.line_is_friend, event_registrations.line_is_friend),
    line_linked_at = COALESCE(EXCLUDED.line_linked_at, event_registrations.line_linked_at),
    updated_at = NOW();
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
      line_user_id = COALESCE(v_reg.line_user_id, line_user_id),
      line_display_name = COALESCE(v_reg.line_display_name, line_display_name),
      line_is_friend = COALESCE(v_reg.line_is_friend, line_is_friend),
      line_linked_at = COALESCE(v_reg.line_linked_at, line_linked_at),
      guest_mobile = v_reg.mobile,
      guest_title  = COALESCE(v_reg.title, guest_title)
    WHERE id = v_attendee;
  ELSE
    INSERT INTO himitsu.event_attendees(org_id, event_id, category, source, guest_name, guest_org,
                                        guest_title, guest_mobile, diet, companions, needs_shuttle,
                                        rsvp_status, rsvp_at, rsvp_note,
                                        line_user_id, line_display_name, line_is_friend, line_linked_at)
    VALUES (v_reg.org_id, v_reg.event_id, 'guest', 'manual', v_reg.name, v_reg.org_name,
            v_reg.title, v_reg.mobile, v_reg.diet, v_reg.companions, v_reg.needs_shuttle,
            CASE WHEN v_reg.attending THEN 'attending' ELSE 'declined' END, NOW(), v_reg.note,
            v_reg.line_user_id, v_reg.line_display_name, v_reg.line_is_friend, v_reg.line_linked_at)
    RETURNING id INTO v_attendee;
  END IF;

  UPDATE himitsu.event_registrations
     SET status = 'approved', attendee_id = v_attendee, decided_by = auth.uid(), decided_at = NOW(), updated_at = NOW()
   WHERE id = p_id;
  RETURN json_build_object('ok', true, 'attendee_id', v_attendee, 'merged', v_merged);
END $$;

GRANT EXECUTE ON FUNCTION himitsu.get_invitation(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION himitsu.link_line(UUID, TEXT, TEXT, BOOLEAN) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION himitsu.submit_registration(UUID, TEXT, TEXT, TEXT, TEXT, BOOLEAN, INT, TEXT, TEXT, BOOLEAN, JSONB) TO anon, authenticated;
REVOKE EXECUTE ON FUNCTION himitsu.approve_registration(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION himitsu.approve_registration(UUID) TO authenticated;
