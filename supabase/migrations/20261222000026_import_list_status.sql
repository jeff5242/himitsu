-- ============================================================================
-- HiMitsu L38：CSV 匯入讀「名單狀態」（米屋煜軒 2026-12-22 需求）
-- 執行位置：Supabase SQL Editor 貼上執行一次（需先跑過 L30 banquet_admin）。
-- 鐵律：本檔只改 himitsu schema 內物件，不觸碰 public。
--   每列多一個 list_status：
--     'out'    ＝除名／不出席：新增列直接除名（不佔座位）；覆寫列設除名，已在「不出席」的人不動
--     'attend' ＝出席名單：覆寫列恢復（清除名，「不克出席」回覆一併清掉，同名單頁「恢復」）
--     NULL     ＝沒寫：新增列在出席名單；覆寫列的除名狀態與邀請回覆不動（同 L30）
--   恢復到滿桌時由 guard_table_assignment 擋下，整批回滾
-- ============================================================================

CREATE OR REPLACE FUNCTION himitsu.import_guests_core(p_event UUID, p_rows JSONB)
RETURNS JSON LANGUAGE plpgsql SECURITY DEFINER SET search_path = himitsu, pg_temp AS $$
DECLARE
  v_org UUID;
  v_row RECORD;
  v_att himitsu.event_attendees%ROWTYPE;
  v_name TEXT; v_org_name TEXT; v_tag TEXT; v_label TEXT;
  v_inserted INT := 0; v_updated INT := 0; v_skipped INT := 0; v_members INT := 0; v_tables INT := 0;
  v_out INT := 0;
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
                   needs_shuttle BOOLEAN, note TEXT, list_status TEXT))
             WITH ORDINALITY AS x(line, seq_no, name, org, tag, table_no, title, mobile, diet, companions,
                                  roll_call, needs_shuttle, note, list_status, ord)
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
      IF v_row.list_status IS NOT NULL AND v_row.list_status NOT IN ('attend', 'out') THEN
        RAISE EXCEPTION '%：名單狀態只能是 attend／out／空白', v_label USING ERRCODE = '22023';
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
          -- 完全覆寫：檔案空白的欄位就清空；報到、序號不動
          -- 名單狀態（L38）：out＝除名（已在「不出席」的人不動）；attend＝恢復（同畫面「恢復」：
          -- 清除名並清掉「不克出席」回覆）；空白＝除名狀態與邀請回覆都不動
          UPDATE himitsu.event_attendees SET
            removed_at = CASE
              WHEN v_row.list_status = 'out' AND removed_at IS NULL AND rsvp_status IS DISTINCT FROM 'declined' THEN NOW()
              WHEN v_row.list_status = 'attend' THEN NULL
              ELSE removed_at END,
            rsvp_status = CASE
              WHEN v_row.list_status = 'attend' AND rsvp_status = 'declined' THEN NULL
              ELSE rsvp_status END,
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
                                              needs_shuttle, note, removed_at)
          VALUES (v_org, p_event, 'guest', 'import', v_name, v_org_name, v_tag, v_row.table_no,
                  NULLIF(btrim(COALESCE(v_row.title, '')), ''), NULLIF(btrim(COALESCE(v_row.mobile, '')), ''),
                  NULLIF(btrim(COALESCE(v_row.diet, '')), ''), COALESCE(v_row.companions, 0),
                  COALESCE(v_row.roll_call, false), COALESCE(v_row.needs_shuttle, false),
                  NULLIF(btrim(COALESCE(v_row.note, '')), ''),
                  CASE WHEN v_row.list_status = 'out' THEN NOW() END);
          v_inserted := v_inserted + 1;
          IF v_row.list_status = 'out' THEN v_out := v_out + 1; END IF;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION '%（%）：%', v_label, v_name, SQLERRM USING ERRCODE = SQLSTATE;
      END;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RETURN json_build_object('ok', false, 'error', 'rejected', 'detail', SQLERRM);
  END;

  RETURN json_build_object('ok', true, 'inserted', v_inserted, 'updated', v_updated,
                           'skipped', v_skipped, 'skipped_members', v_members, 'tables_created', v_tables,
                           'inserted_out', v_out);
END $$;
REVOKE ALL ON FUNCTION himitsu.import_guests_core(UUID, JSONB) FROM PUBLIC, anon, authenticated;
