-- ============================================================================
-- HiMitsu L28：活動邀請卡＋貴賓回覆（RSVP）＋公開報名
-- 執行位置：Supabase SQL Editor 貼上執行一次（需先跑過 L7～L24）。
-- 鐵律：本檔只建 himitsu schema 內物件，不觸碰 public。
-- 來源：TADA rsvp/confirm/invitation 多租戶重寫。TADA 的教訓：
--   1. 一條公開連結＋靠姓名找人 → 168 筆裡大量重複、人數與餐點重算
--      → 這裡每位來賓一個專屬 token（invite_token），回覆直接寫回名單那一列。
--   2. tada_rsvp 對 anon 全開 select/update（任何人可讀全部手機）
--      → 這裡不開任何 anon 表格權限，只開三支以 token 為範圍的 SECURITY DEFINER RPC。
--   3. 截止是寫死在程式的旗標 → 這裡每個活動一個 deadline 欄位。
-- 公開報名不直接進名單（序號終身制、不可刪列），先進 event_registrations 待確認。
-- ============================================================================

-- ── 邀請卡內容（每個活動一張；活動名稱、時間、地點沿用 events）──────────────
CREATE TABLE IF NOT EXISTS himitsu.event_invitations (
  event_id       UUID PRIMARY KEY REFERENCES himitsu.events(id) ON DELETE CASCADE,
  org_id         UUID NOT NULL REFERENCES himitsu.organizations(id) ON DELETE CASCADE,
  is_enabled     BOOLEAN NOT NULL DEFAULT false,          -- 關閉時所有邀請連結都打不開
  is_public_open BOOLEAN NOT NULL DEFAULT false,          -- 公開報名連結是否開放
  public_token   UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  headline       TEXT CHECK (headline IS NULL OR char_length(headline) <= 60),
  greeting       TEXT CHECK (greeting IS NULL OR char_length(greeting) <= 1000),
  hero_image_url TEXT CHECK (hero_image_url IS NULL OR (hero_image_url ~ '^https://' AND char_length(hero_image_url) <= 1000)),
  map_url        TEXT CHECK (map_url IS NULL OR (map_url ~ '^https://' AND char_length(map_url) <= 1000)),
  agenda         TEXT CHECK (agenda IS NULL OR char_length(agenda) <= 2000),
  contact        TEXT CHECK (contact IS NULL OR char_length(contact) <= 200),
  deadline       TIMESTAMPTZ,                             -- 回覆截止；NULL＝不截止
  show_table     BOOLEAN NOT NULL DEFAULT false,          -- 桌次排定後才打開，避免來賓看到暫定桌號
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE himitsu.event_invitations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS invitations_card_read ON himitsu.event_invitations;
CREATE POLICY invitations_card_read ON himitsu.event_invitations FOR SELECT TO authenticated
  USING (himitsu.is_org_member(org_id));
DROP POLICY IF EXISTS invitations_card_insert ON himitsu.event_invitations;
CREATE POLICY invitations_card_insert ON himitsu.event_invitations FOR INSERT TO authenticated
  WITH CHECK (himitsu.has_perm(org_id, 'events.write')
    AND EXISTS (SELECT 1 FROM himitsu.events e WHERE e.id = event_id AND e.org_id = event_invitations.org_id));
DROP POLICY IF EXISTS invitations_card_update ON himitsu.event_invitations;
CREATE POLICY invitations_card_update ON himitsu.event_invitations FOR UPDATE TO authenticated
  USING (himitsu.has_perm(org_id, 'events.write'))
  WITH CHECK (himitsu.has_perm(org_id, 'events.write')
    AND EXISTS (SELECT 1 FROM himitsu.events e WHERE e.id = event_id AND e.org_id = event_invitations.org_id));
GRANT SELECT, INSERT, UPDATE ON himitsu.event_invitations TO authenticated;

DROP TRIGGER IF EXISTS trg_audit_event_invitations ON himitsu.event_invitations;
CREATE TRIGGER trg_audit_event_invitations AFTER INSERT OR UPDATE OR DELETE ON himitsu.event_invitations
  FOR EACH ROW EXECUTE FUNCTION himitsu.audit();

-- ── 名單：專屬邀請 token＋回覆狀態（NULL＝尚未回覆）─────────────────────────
ALTER TABLE himitsu.event_attendees
  ADD COLUMN IF NOT EXISTS invite_token UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS rsvp_status  TEXT CHECK (rsvp_status IS NULL OR rsvp_status IN ('attending','declined')),
  ADD COLUMN IF NOT EXISTS rsvp_at      TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rsvp_note    TEXT CHECK (rsvp_note IS NULL OR char_length(rsvp_note) <= 500);
CREATE UNIQUE INDEX IF NOT EXISTS ux_attendee_invite_token ON himitsu.event_attendees(invite_token);

-- ── 公開報名（待確認；確認後才進名單）────────────────────────────────────
CREATE TABLE IF NOT EXISTS himitsu.event_registrations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID NOT NULL REFERENCES himitsu.organizations(id) ON DELETE CASCADE,
  event_id    UUID NOT NULL REFERENCES himitsu.events(id) ON DELETE CASCADE,
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 50),
  org_name    TEXT CHECK (org_name IS NULL OR char_length(org_name) <= 100),
  title       TEXT CHECK (title IS NULL OR char_length(title) <= 50),
  mobile      TEXT NOT NULL CHECK (char_length(mobile) BETWEEN 8 AND 20),
  attending   BOOLEAN NOT NULL,
  companions  INT NOT NULL DEFAULT 0 CHECK (companions BETWEEN 0 AND 20),
  diet        TEXT CHECK (diet IS NULL OR char_length(diet) BETWEEN 1 AND 10),
  note        TEXT CHECK (note IS NULL OR char_length(note) <= 500),
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  attendee_id UUID REFERENCES himitsu.event_attendees(id),
  decided_by  UUID,
  decided_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_registrations_event ON himitsu.event_registrations(event_id, status, created_at);
-- 同一人重送只更新待確認那一筆
CREATE UNIQUE INDEX IF NOT EXISTS ux_registration_pending
  ON himitsu.event_registrations(event_id, name, mobile) WHERE status = 'pending';

ALTER TABLE himitsu.event_registrations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS registrations_read ON himitsu.event_registrations;
CREATE POLICY registrations_read ON himitsu.event_registrations FOR SELECT TO authenticated
  USING (himitsu.is_org_member(org_id));
GRANT SELECT ON himitsu.event_registrations TO authenticated;   -- 寫入只走 RPC

-- ── 共用：手機正規化（去空白與連字號；格式不符回 NULL）──────────────────────
CREATE OR REPLACE FUNCTION himitsu.normalize_rsvp_mobile(p_mobile TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN v ~ '^\+?[0-9]{8,15}$' THEN v END
    FROM (SELECT regexp_replace(COALESCE(p_mobile, ''), '[\s-]', '', 'g') AS v) s;
$$;

-- ── 匿名：讀邀請卡（專屬 token 或公開 token）───────────────────────────────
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
      'deadline', v_inv.deadline, 'show_table', v_inv.show_table),
    'guest', v_guest);
END $$;

-- ── 匿名：專屬連結回覆（寫回名單那一列；不改姓名與單位）────────────────────
CREATE OR REPLACE FUNCTION himitsu.submit_rsvp(
  p_token UUID, p_attending BOOLEAN, p_companions INT, p_diet TEXT,
  p_mobile TEXT, p_title TEXT, p_note TEXT)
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
      guest_mobile = COALESCE(v_mobile, guest_mobile),
      guest_title  = COALESCE(v_title, guest_title)
    WHERE id = v_att.id;
  EXCEPTION WHEN raise_exception THEN
    -- 攜伴變多、桌子坐不下（guard_table_assignment）：不改資料，請來賓聯絡主辦
    RETURN json_build_object('ok', false, 'error', 'table_full');
  END;
  RETURN json_build_object('ok', true);
END $$;

-- ── 匿名：公開報名（進待確認清單）────────────────────────────────────────
CREATE OR REPLACE FUNCTION himitsu.submit_registration(
  p_token UUID, p_name TEXT, p_org TEXT, p_title TEXT, p_mobile TEXT,
  p_attending BOOLEAN, p_companions INT, p_diet TEXT, p_note TEXT)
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
                                          attending, companions, diet, note)
  VALUES (v_inv.org_id, v_inv.event_id, v_name, v_org, v_title, v_mobile,
          p_attending, CASE WHEN p_attending THEN p_companions ELSE 0 END,
          CASE WHEN p_attending THEN v_diet END, v_note)
  ON CONFLICT (event_id, name, mobile) WHERE status = 'pending' DO UPDATE SET
    org_name = EXCLUDED.org_name, title = EXCLUDED.title, attending = EXCLUDED.attending,
    companions = EXCLUDED.companions, diet = EXCLUDED.diet, note = EXCLUDED.note, updated_at = NOW();
  RETURN json_build_object('ok', true);
END $$;

-- ── 工作人員：確認公開報名 → 加入名單（同姓名＋單位已在名單就合併）────────────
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
      guest_mobile = v_reg.mobile,
      guest_title  = COALESCE(v_reg.title, guest_title)
    WHERE id = v_attendee;
  ELSE
    INSERT INTO himitsu.event_attendees(org_id, event_id, category, source, guest_name, guest_org,
                                        guest_title, guest_mobile, diet, companions,
                                        rsvp_status, rsvp_at, rsvp_note)
    VALUES (v_reg.org_id, v_reg.event_id, 'guest', 'manual', v_reg.name, v_reg.org_name,
            v_reg.title, v_reg.mobile, v_reg.diet, v_reg.companions,
            CASE WHEN v_reg.attending THEN 'attending' ELSE 'declined' END, NOW(), v_reg.note)
    RETURNING id INTO v_attendee;
  END IF;

  UPDATE himitsu.event_registrations
     SET status = 'approved', attendee_id = v_attendee, decided_by = auth.uid(), decided_at = NOW(), updated_at = NOW()
   WHERE id = p_id;
  RETURN json_build_object('ok', true, 'attendee_id', v_attendee, 'merged', v_merged);
END $$;

CREATE OR REPLACE FUNCTION himitsu.reject_registration(p_id UUID)
RETURNS JSON LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, himitsu AS $$
DECLARE
  v_reg himitsu.event_registrations%ROWTYPE;
BEGIN
  SELECT * INTO v_reg FROM himitsu.event_registrations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN json_build_object('ok', false, 'error', 'not_found'); END IF;
  IF NOT himitsu.has_perm(v_reg.org_id, 'events.write') THEN
    RETURN json_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF v_reg.status <> 'pending' THEN RETURN json_build_object('ok', false, 'error', 'already_decided'); END IF;
  UPDATE himitsu.event_registrations
     SET status = 'rejected', decided_by = auth.uid(), decided_at = NOW(), updated_at = NOW()
   WHERE id = p_id;
  RETURN json_build_object('ok', true);
END $$;

REVOKE EXECUTE ON FUNCTION himitsu.approve_registration(UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION himitsu.reject_registration(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION himitsu.approve_registration(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION himitsu.reject_registration(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION himitsu.get_invitation(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION himitsu.submit_rsvp(UUID, BOOLEAN, INT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION himitsu.submit_registration(UUID, TEXT, TEXT, TEXT, TEXT, BOOLEAN, INT, TEXT, TEXT) TO anon, authenticated;
