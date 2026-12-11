-- ============================================================================
-- HiMitsu L37：重設活動（米屋 12/11：測試時開放過報到，正式前要回到籌備中）
-- 執行位置：Supabase SQL Editor 貼上執行一次（需先跑過 L8 checkin、L18 greetings、L29 roll_call_sync）。
-- 鐵律：本檔只建 himitsu schema 內物件，不觸碰 public。
--
-- 新權限 events.reset：只給 owner／secretary_general（秘書只有 events.write，不能重設）。
-- reset_event(p_event, p_confirm_name, p_dry_run)：
--   p_dry_run = true  → 只回傳會被清掉的筆數，不寫入
--   p_dry_run = false → p_confirm_name 必須等於活動名稱（去頭尾空白）才執行
-- 清除範圍（只限這一場）：
--   報到紀錄 checkin_log／發放 attendee_pickups → undone_at（append-only，不刪列）
--   名單列 checked_in_at、called_at → NULL
--   祝福與簽名 attendee_greetings → 刪除（若只撤下，正式來賓重送祝福仍會被藏起來）
--   現場報名列 category='walkin' → removed_at（除名留列，序號不回收）
--   活動狀態 → draft（籌備中）
-- 不動：名單、桌次、邀請卡、貴賓回覆 rsvp、公開報名、LINE 綁定。
-- ============================================================================

INSERT INTO himitsu.role_permissions(role, perm) VALUES
  ('owner', 'events.reset'), ('secretary_general', 'events.reset')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION himitsu.reset_event(
  p_event UUID, p_confirm_name TEXT DEFAULT NULL, p_dry_run BOOLEAN DEFAULT true)
RETURNS JSON LANGUAGE plpgsql SECURITY DEFINER SET search_path = himitsu, pg_temp AS $$
DECLARE
  v_ev himitsu.events%ROWTYPE;
  v_counts JSON;
BEGIN
  SELECT * INTO v_ev FROM himitsu.events WHERE id = p_event;
  IF NOT FOUND THEN RETURN json_build_object('ok', false, 'error', 'not_found'); END IF;
  IF NOT himitsu.has_perm(v_ev.org_id, 'events.reset') THEN
    RETURN json_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT json_build_object(
    'status', v_ev.status,
    'checkins', (SELECT count(*) FROM himitsu.event_attendees
                  WHERE event_id = p_event AND checked_in_at IS NOT NULL),
    'pickups', (SELECT count(*) FROM himitsu.attendee_pickups
                 WHERE event_id = p_event AND undone_at IS NULL),
    'called', (SELECT count(*) FROM himitsu.event_attendees
                WHERE event_id = p_event AND called_at IS NOT NULL),
    'greetings', (SELECT count(*) FROM himitsu.attendee_greetings WHERE event_id = p_event),
    'walkins', (SELECT count(*) FROM himitsu.event_attendees
                 WHERE event_id = p_event AND category = 'walkin' AND removed_at IS NULL)
  ) INTO v_counts;

  IF p_dry_run THEN
    RETURN json_build_object('ok', true, 'dry_run', true, 'counts', v_counts);
  END IF;
  IF p_confirm_name IS NULL OR btrim(p_confirm_name) <> btrim(v_ev.name) THEN
    RETURN json_build_object('ok', false, 'error', 'confirm_mismatch');
  END IF;

  UPDATE himitsu.checkin_log SET undone_at = NOW()
   WHERE event_id = p_event AND undone_at IS NULL;
  UPDATE himitsu.attendee_pickups SET undone_at = NOW()
   WHERE event_id = p_event AND undone_at IS NULL;
  UPDATE himitsu.event_attendees SET checked_in_at = NULL, called_at = NULL
   WHERE event_id = p_event AND (checked_in_at IS NOT NULL OR called_at IS NOT NULL);
  DELETE FROM himitsu.attendee_greetings WHERE event_id = p_event;
  UPDATE himitsu.event_attendees SET removed_at = NOW()
   WHERE event_id = p_event AND category = 'walkin' AND removed_at IS NULL;
  UPDATE himitsu.events SET status = 'draft' WHERE id = p_event;

  RETURN json_build_object('ok', true, 'dry_run', false, 'counts', v_counts);
END $$;
REVOKE ALL ON FUNCTION himitsu.reset_event(UUID, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION himitsu.reset_event(UUID, TEXT, BOOLEAN) TO authenticated;
