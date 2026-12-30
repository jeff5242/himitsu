# HiMitsu 專案守則

公協會 AI 秘書處作業系統。多租戶產品，源於 TADA 2026 會員大會實戰。

## 鐵律（違反即停手）
1. **只操作 `himitsu` schema**。同一個 Supabase 專案裡有 TADA 正式系統（public schema、`tada_*` 表）——任何 SQL、migration、查詢都不得觸碰 public schema；`DROP`/`ALTER` 前必確認 schema 前綴。
2. **連線資訊只走環境變數**（.env.local）；`npm run check:no-hardcode` 是 CI 防線，禁止寫死任何 supabase.co 位址或金鑰。
3. **不碰 TADA repo**（~/CodeRepository/tada-association-manager）——那是另一個 session 的地盤。

## 技術棧
- Vite + React 18 + TypeScript + Tailwind CSS v4
- Supabase：REST 走 `Accept-Profile: himitsu`（client 已在 src/lib/supabase.ts 固定 db.schema）
- Migration：supabase/migrations/*.sql，目前由使用者貼 SQL Editor 執行
- 部署：himitsu.milkidea.com → GoDaddy CNAME → CloudFront E1T70Y1UHDSN（jeff 帳號，掛現成 *.milkidea.com ACM 憑證，CachingDisabled＋AllViewer）→ HTTP → pony ALB（brian 帳號，*.sakilu.com 憑證不涵蓋本域，故 TLS 在 CloudFront 終結）→ berth EC2 docker（nginx serve 本機 build 的 dist，SPA fallback）。重佈：npm run build 後 berth deploy（type=docker、route=alb）即可，CloudFront 不快取 HTML 無需 invalidation

## 規格文件
- 產品規劃 v1.1（含加值服務層/定價草案）：https://claude.ai/code/artifact/e668187e-a3f1-4f04-911d-b0426c1c8a15
- EPIC-0 地基規格（AC-1~7，已全數驗收）：https://claude.ai/code/artifact/1eb7c3e7-0b50-4749-8fb3-7b49b80cb383
- EPIC-1 現場與會費規格（AC-8~13）：https://claude.ai/code/artifact/ee40a33a-00bd-46b4-ad78-a55cd426ad77
- EPIC-2 離線報到機規格（AC-14~19）：https://claude.ai/code/artifact/88d78a72-647a-495c-8973-945bb88b722b
- EPIC-3 選舉計票規格（AC-20~27，待放行）：https://claude.ai/artifact/1b85XvPEG76AAy8LEwy7ST
- 大會實戰檢討（需求源頭）：https://claude.ai/code/artifact/3d363730-c3a4-4bad-8e8a-6c6f761964b7

## 進度
- [x] L1 鷹架（CI／no-hardcode／init migration）
- [x] L2 六表 Schema＋RLS —— migration `20260905000002_core_tables.sql`（待使用者貼 SQL Editor 執行）＋隔離測試 `supabase/tests/rls_isolation_test.sql`（含 AC-1/AC-4/AC-6 自動驗證，全程 ROLLBACK）
- [x] L3 Auth＋角色＋審計 —— migration `20260905000003_auth_roles.sql`（權限矩陣 role_permissions＋has_perm RLS 細分＋邀請流程 invitations/invite_user/accept_invitation＋owner 守衛；待使用者貼 SQL Editor 執行）＋測試 `supabase/tests/role_matrix_test.sql`（AC-3/AC-4 全自動驗證）＋前端（magic link＋密碼備援登入、協會清單、成員頁含審計歷史、團隊頁邀請流程、受邀頁 /invite/:token）
- [x] L4 租戶精靈＋設定中心 —— migration `20260905000004_wizard_settings.sql`（settings_catalog 目錄＝預設值單一來源、get_setting fallback、next_member_no 併發安全產號、create_organization 改 4 參數帶 LOGO/主題色；待使用者貼 SQL Editor 執行）＋測試 `supabase/tests/settings_test.sql`（AC-7 自動驗證）＋前端（/new 四步精靈、/o/:slug/settings 設定中心含編號規則卡＋分類設定、OrgLayout 主題色/LOGO）
- [x] L5 種子資料＋成員清單（雙身分聚合）—— 種子 `supabase/seed/demo_org.sql`（pg_temp 函式、80 會籍含全部地雷型態：雙身分/榮譽/永久/團體5代表/同名/隱藏籍/待審核/待續會/退會/除籍；可重複執行；`npm run seed` 複製到剪貼簿；使用者需改最後一行 email 再貼 SQL Editor）＋成員清單頁改為自然人聚合（身分徽章＋會籍狀態 chip＋搜尋＋統計列）
- [x] L6 收尾 —— Vitest 單元測試（memberNo/settingsValue，12 tests）＋Playwright 煙霧 E2E（未登入 5 條，`npm run test:e2e`）＋README 重寫（從零 ≤15 分鐘含 Supabase 步驟與部署手冊）＋`docs/tada-field-mapping.md` 欄位對照表＋CI 加 npm test

EPIC-0 完成（AC-1~7 全數驗收）＋正式站上線 himitsu.milkidea.com（真人驗收過）。

### EPIC-1 現場與會費（AC-8~13，規格見上；SQL 測試一律用 pg_temp 結果表格版）
- [x] L7 活動引擎 —— migration `20260906000005_events.sql`（序號終身制 trigger）＋活動頁/名單
- [x] L8 報到與領取 —— `20260906000006_checkin.sql`（check_in/undo/add_walkin RPC、append-only）＋報到台/儀表板
- [x] L9 宴會桌次 —— `20260906000007_tables.sql`（容量/桌數 DB 防線）＋桌次分頁/投影頁
- [x] L10 會費金流 —— `20260906000008_fees.sql`（開繳/回報/確認 RPC、require_paid 領取鎖）＋會費頁/報到警示
- [x] L11 離線報到 —— IndexedDB 佇列＋回網自動同步（AC-13 拔網線人工驗）
- [x] L12 收尾 —— 合併測試 `supabase/tests/epic1_test_results.sql`（AC-8~12）、種子加示範大會＋年度會費、README

EPIC-1 已全數驗收（SQL 測試全 PASS＋正式站人工實測；桌次追加：換桌/兩桌互換/桌名編輯/三種檢視＋平面圖）。

### EPIC-2 離線報到機（AC-14~19，規格見上；裝置＝kiosk 專用帳號，不用 Edge Function）
- [x] L13 裝置地基 —— migration `20260907000010_devices.sql`（kiosk 角色/註冊碼/register_device 建帳號/device_heartbeat 遙控）＋後台「裝置」分頁
- [x] L14 agent 核心 —— `scripts/kiosk/kiosk-agent.py`（stdlib+SQLite；同步迴圈/快照+SPA 資產快取/佇列回放 merge/KIOSK_OFFLINE_FLAG 可覆寫的強制離線開關）
- [x] L15 kiosk 模式 —— `/kiosk` 免登入路由＋agentClient（觸控大按鈕、離線橫幅、未繳鎖）
- [x] L16 merge＋佈署包 —— `merge_test.py` 兩實例對打（AC-18 自動 PASS/FAIL）、`kiosk-start.sh`、`docs/kiosk-deploy.md`（雙螢幕/低電壓血淚教訓）、SQL 測試 `epic2_test_results.sql`（AC-14/17）

待使用者：貼 migration `..._devices.sql`＋測試 `epic2_test_results.sql`；本機雙終端實測 AC-15/16/18（步驟見 docs/kiosk-deploy.md）。

### 客戶案：米屋智農 2026 忘年會（餐廳報到帶位）
- [x] L17 來賓 CSV 匯入 —— migration `20261120000011_guest_import.sql`（event_attendees.guest_tag 身分標籤＋`import_guests` RPC 整批原子：同姓名＋單位略過、缺桌自動建、爆桌整批回滾；`import_guests_core` 只給 SQL Editor）＋測試 `supabase/tests/guest_import_test_results.sql`＋前端「名單」分頁 CSV 匯入卡（UTF-8/Big5 自動判斷、先預覽再匯入）＋`scripts/guests-to-sql.py`（Excel/CSV → 一次性匯入 SQL）
- [x] L18 貴賓報到（TADA guest/blessing 多租戶重寫）—— migration `20261120000012_vip_greetings.sql`（attendee_greetings 獨立表存祝福詞＋簽名 data URL、submit_greeting 需已報到、set_greeting_hidden 撤下、設定 vip.greeting_phrases）＋測試 `supabase/tests/vip_greetings_test_results.sql`＋前端 `/o/:slug/events/:id/vip`（iPad：身分/單位/姓氏篩選、歡迎卡大字桌號、祝福＋簽名板）與 `/blessings` 祝福牆（15 秒增量輪詢、管理模式撤下）＋E2E `e2e/vip.spec.ts`（全攔截假資料，不碰真後端）
- [x] L19 報到練習模式 —— `/o/:slug/events/:id/practice`（同貴賓報到畫面、`mode="practice"`：不呼叫任何寫入 RPC、不受活動狀態限制、名單空白改用 10 位範例來賓、↺ 重新練習）；`src/lib/practice.ts`＋E2E 斷言零寫入
- [x] L20 報到台練習 —— 報到台拆成共用畫面 `CheckinDesk`（動作以回呼注入）＋正式 `CheckinTab`（Supabase＋離線佇列）＋`/o/:slug/events/:id/checkin-practice`（本機記憶體：報到／發放／現場報名／撤銷、範例領取項目伴手禮/摸彩券）；E2E 練習零寫入＋正式回歸寫入；CI 補 package-lock.json 後轉綠
- [x] L21 會員庫人員分類 —— migration `20261121000013_person_categories.sql`（person_categories＝org_settings.write、person_category_links＝persons.write＋同協會守衛、persons.affiliation 單位、event_attendees.person_id＋防重複索引、import_people_by_category 依分類匯入：一人多分類取排序最前、單位 fallback 法人名、略過已在名單）＋測試 `person_categories_test_results.sql`（C1~C8）＋設定頁「人員分類」卡、成員頁分類勾選/篩選/單位/登入提示、名單頁「依人員分類匯入」＋E2E 共用假後端 `e2e/support/supabaseMock.ts`
- [x] L22 會員 CSV 匯入 —— migration `20261121000014_member_import.sql`（import_members：同姓名＋單位合併只補空白手機、缺分類自動建立需設定權、整批原子）＋測試 `member_import_test_results.sql`（M1~M6）＋會員頁「CSV 匯入會員」卡（Excel 掉前導 0 的手機自動補回、分類多值、先預覽）
- [x] L23 功能開關 —— migration `20261123000015_feature_switches.sql`（features.members／features.devices 入冊、features.fees 說明更新、未接畫面的 voting/checkin/line_notify 標註「切換沒有作用」）＋`useOrgFeatures`：關閉後隱藏選單、會員/會費/裝置頁顯示關閉說明、名單頁會員匯入卡、報到卡未繳提示、設定頁會員編號/人員分類/會費項目；協會清單主按鈕改「活動」；米屋三項已關（貼 SQL 時一併設定）
- [x] L24 來賓詳細欄位＋唱名 —— migration `20261123000016_guest_details.sql`（event_attendees 加 guest_title/guest_mobile/diet/companions/roll_call；座位＝1＋攜伴：table_seats_used、滿桌/縮桌/互換守衛改座位數；import_guests_core 帶新欄位）＋測試 `guest_details_test_results.sql`（D1~D8）＋CSV 新欄位（任職單位/職稱/聯絡手機/葷素/攜伴人數/唱名）、加來賓表單、名單編輯與★唱名、報到卡/貴賓卡/歡迎卡顯示、桌次含攜伴座位與素食份數、`/roll-call` 唱名名單（已報到＋有資格、依序號、已唱名記本機）
- [x] L25 桌次每排桌數＋貴賓畫面隱藏唱名 —— migration `20261123000017_tables_per_row.sql`（設定 assembly.tables_per_row，0＝自動、1～12）＋`useTablesPerRow`／`tableGridStyle` 套用圓桌卡、平面圖、現場投影頁；貴賓報到畫面（給貴賓看）不顯示 ★唱名
- [x] L26 唱名名單練習預覽 —— `rollCallList(…, { preview })` 全部有唱名資格者當已到；預覽的已唱名只在記憶體、不碰正式紀錄、零寫入（E2E）
- [x] L27 活動頁全版寬 —— `OrgLayout` 加 `isWide`，活動頁（名單、桌次平面圖）左右拉滿；其他頁維持 max-w-4xl；E2E 驗證 1600px 寬時每排 6 桌不需左右捲動
- [x] L28 邀請卡＋貴賓回覆＋公開報名（TADA rsvp 多租戶重寫）—— migration `20261124000018_invitations.sql`（event_invitations 卡片＝events.write、event_attendees.invite_token 專屬連結＋rsvp_status/rsvp_at/rsvp_note、event_registrations 公開報名待確認；anon 只開 `get_invitation`／`submit_rsvp`／`submit_registration` 三支 token 範圍 RPC，不開任何表格；不克出席保留桌次只標示；攜伴坐不下回 table_full；截止與活動結束擋寫入；`approve_registration` 同姓名＋單位併入）＋測試 `invitations_test_results.sql`（I1~I12）＋活動頁「邀請卡」分頁（編輯＋即時預覽、公開報名連結、每位來賓複製／LINE／Email、回覆進度篩選、待確認）＋免登入貴賓頁 `/i/:token`＋名單／桌次顯示回覆狀態；團隊邀請頁加密碼登入（Supabase 內建寄信每小時額度用完時改用）
- [x] L29 唱名進度同步＋名單全欄位搜尋 —— migration `20261124000019_roll_call_sync.sql`（event_attendees.called_at＋`set_called` RPC 需報到權）＋測試 `roll_call_sync_test_results.sql`（R1~R3）；唱名名單改讀資料庫、每 5 秒更新，多台裝置同進度（練習預覽仍只在記憶體）；「👀 只看不按」開關（記在該裝置 localStorage，隱藏標記按鈕，給主持人平板／投影用）；`src/lib/attendeeSearch.ts` 名單／報到台共用搜尋：手機（含連字號、末 3 碼以上）、葷素、攜伴、唱名、桌號（第3桌）、報到、回覆狀態，空白分隔＝全部符合
- [x] L30 旺年會後台調整（米屋煜軒 11/30 需求）—— migration `20261130000020_banquet_admin.sql`（event_attendees.needs_shuttle 需接駁＋note 備註；import_guests_core 支援序號：有序號＝完全覆寫該列、空白清空、報到與回覆不動、先把覆寫列移出桌次避免互換誤判爆桌、會員列略過；submit_rsvp／submit_registration 加 p_shuttle、approve 帶接駁；邀請卡 line_oa_url）＋測試 `banquet_admin_test_results.sql`（T1~T8）＋名單「出席名單／不出席」頁籤（不出席＝除名＋回覆不克出席，可恢復，回覆不克出席先保留桌次）、🚌 接駁按鈕、備註、`⬇ 匯出名單 CSV`（`src/lib/guestExport.ts`：欄位＝匯入欄位＋序號，可改完匯回；BOM／CRLF／公式防護）、匯入預覽逐欄差異、`/shuttle` 接駁名單（可列印）、邀請卡可勾接駁／LINE 官方帳號按鈕／公開報名全部確認
- [x] L31 LINE Login 版邀請卡（LIFF）—— migration `20261201000021_line_login.sql`（event_invitations.liff_id、event_attendees／event_registrations 加 line_user_id／line_display_name／line_is_friend／line_linked_at；anon `link_line` 以專屬 token 綁定；submit_registration 加 p_line；approve 帶 LINE 身分；userId 未經伺服器驗證 ID token，推播前必須補驗證）＋測試 `line_login_test_results.sql`（N1~N5）＋`src/lib/liff.ts`（CDN 載入官方 SDK、redirectUri 只用 origin＋pathname、登入迴圈防呆、liff.state 取 token）＋路由 `/line`、`/line/:token`（LIFF endpoint）＋卡片設定 LIFF ID 與 Console 設定說明、LINE 分享改用 liff.line.me 連結、名單顯示 LINE 好友
- [x] L32 Email 驗證碼登入＋團隊頁新增帳號（米屋 12/1 秘書登不進後台：密碼從沒設過、登入信額度用完）—— migration `20261201000022_otp_login.sql`（invitations 預設 30 天；`claim_my_invitations` 登入後接受寄給自己 Email 的全部待處理邀請，不寫 auth schema）＋測試 `otp_login_test_results.sql`（P1~P6）＋`EmailCodeLogin`（寄送驗證碼→同頁輸入→verifyOtp type=email，60 秒重寄、中文錯誤 `src/lib/authErrors.ts`）用在登入頁與邀請頁；密碼登入只留登入頁備援、移除首頁「密碼備援」；首頁載入先 claim；團隊頁改「新增帳號」＋可轉傳登入說明。**前提**：Supabase Email 範本要含 `{{ .Token }}`，且要設自訂 SMTP（內建每小時寄信上限很低）
- [x] L33 登入驗證信改由 EC2 寄出 —— `server/mailer/mailer.py`（stdlib；Supabase Send Email Hook 接收端：Standard Webhooks 驗簽、只寄登入驗證碼、經 Workspace SMTP 轉發服務 smtp-relay.gmail.com 不登入寄出，寄件人 `himitsu-notice@milkidea.com` 群組）＋測試 `server/mailer/test_mailer.py`（CI 跑）＋berth 專案 `himitsu-mailer`（`himitsu-mail.sakilu-dev.uk`，route=cloudflare，秘密放 `server/mailer/.env` 隨映像檔）。設定與錯誤對照見 `docs/auth-email-hook.md`；Supabase Email 範本不再使用
- [x] L34 名單改姓名／單位＋唱名順序（米屋 12/7 需求）—— `GuestDetailEditor` 來賓／現場報名列可改姓名與單位（姓名不可空白），沿用 events.write 的 UPDATE、不需 SQL；連到會員的列（identity_id 或 person_id）改姓名、單位時會員資料一起改：migration `20261207000023_rename_attendee.sql`（`rename_attendee` 同一交易改名單列＋persons.name／affiliation，需 events.write＋persons.write；會員身分列 guest_name 清空、單位跟所屬法人不同才存 guest_org，法人名稱不動；只改這一場的名單列）＋測試 `rename_attendee_test_results.sql`（N1~N6）；`attendeeName`／`attendeeAffiliation` 覆寫優先（與 get_invitation 的 COALESCE(guest_name, p.name) 一致）；唱名名單改依唸法排「單位 → 職稱 → 姓名」（米屋 12/7 更正）（`rollCallParts`，名單職稱優先、其次會員身分職稱）
- [x] L35 會員改名同步所有活動名單（米屋 12/7）—— migration `20261207000024_rename_attendee_all_events.sql`（`rename_attendee` 改為同一個成員在同協會所有名單列一起改，含不出席與已結束活動：分類匯入列寫 guest_name／guest_org、同一會員身分列套 L34 規則、同一人的其他會員身分只清 guest_name；沒連到成員的來賓列只改當場；回傳 other_events）＋測試 N7／N8
- [x] L36 團隊頁改身分（米屋 12/11：會務人員要能自己改設定）—— 不需 SQL：沿用 orgusers_update RLS（org_users.manage＝負責人／秘書長）與 guard_org_users（負責人的帳號只有負責人能動）；`TeamMemberRow` 下拉選單＋「儲存」直接 UPDATE org_users.role，負責人與自己的帳號不顯示選單（`canChangeRole`）；E2E `team-roles.spec.ts`
- [x] L37 重設活動（米屋 12/11：測試時開放過報到，要回到籌備中）—— migration `20261211000025_event_reset.sql`（新權限 events.reset 只給負責人／秘書長；`reset_event(p_event, p_confirm_name, p_dry_run)` 預設只回筆數，執行時活動名稱必須相符：報到與發放紀錄標 undone_at、checked_in_at／called_at 清空、祝福刪除、現場報名除名、狀態回 draft；名單／桌次／邀請卡／rsvp 不動）＋測試 `event_reset_test_results.sql`（E1~E8）＋活動頁「↺ 重設活動」`EventResetPanel`（先預覽筆數、輸入活動名稱才能按）＋E2E `event-reset.spec.ts`
- [x] L38 匯入讀「名單狀態」＋Tab 分隔（米屋 12/22：Excel 標「除名」的人匯入後不用再手動除名）—— migration `20261222000026_import_list_status.sql`（import_guests_core 每列加 list_status：out＝新增列直接除名、覆寫列除名（已不出席的人不動）；attend＝恢復並清掉不克出席，同名單頁「恢復」；空白＝維持 L30 行為；恢復到滿桌由桌次守衛整批擋下）＋測試 `import_list_status_test_results.sql`（L1~L7）；`parseCsv` 自動判斷逗號／Tab（Excel「文字檔（Tab 字元分隔）」存成 .csv 也能讀，會員 CSV 一起受惠）；名單狀態欄認「出席名單／出席／除名／已除名／不出席／不克出席」，匯出檔可原樣匯回；預覽標出不出席人數與狀態差異；範本加名單狀態欄
- [x] L39 貴賓報到手機搜尋＋桌次找人（米屋 12/28）—— 不需 SQL；貴賓報到畫面搜尋框可輸入手機（≥3 碼、末碼、帶連字號／空白，`filterVip` 沿用 `attendeeMobiles`）；桌次圓桌卡「安排入座」改為可輸入關鍵字的選人清單 `SeatPicker`（沿用名單搜尋 `matchesAttendeeQuery`，最多列 30 筆、坐不下的人不能選），圓桌卡／清單顯示「職稱・單位」、平面圖滑鼠提示也帶（`titleAndOrg`）＋E2E `seat-picker.spec.ts`
- [x] L40 桌次依身分劃位（米屋 12/28）—— 不需 SQL；桌次頁上方「未排桌身分」篩選（`UnassignedTagFilter`，身分沿用貴賓報到的 `vipTagOf`：來賓看身分標籤、未填＝來賓、會員看身分種類、現場報名），點一個身分列出這類未排桌的人（最多 100 位）、圓桌卡「安排入座」也只找這類人；安排入座清單、圓桌卡已入座的人、清單檢視都顯示身分膠囊（`TagChip`）；只有一種身分時篩選列照樣顯示並附說明（米屋會以為壞掉）；`tagCounts`／`filterByTag` 在 `src/lib/seatPicker.ts`
- [x] L41 貴賓報到卡片清楚顯示身分、單位、職稱（米屋 12/28）—— 不需 SQL；`VipCard` 身分膠囊加大加粗，單位與職稱分兩行、標籤＋深色字（沒填顯示「—」），單位改用 `attendeeOrgName`（不再帶會員職稱重複）；上方「身分」篩選列只有一種身分也顯示（`FacetRow` 的 `alwaysShow`，單位、姓氏列維持兩種以上才顯示）
- [x] L42 報到台卡片顯示手機末 3 碼（米屋 12/28：方便工作人員核對）—— 不需 SQL；`mobileTail`（`src/lib/attendeeSearch.ts`，來賓聯絡手機優先、其次會員手機、去連字號）取代原本只對會員顯示的完整手機；練習報到台共用 `CheckinDesk` 一起生效；貴賓報到卡片也加「手機　末 3 碼 678」一列（沒填顯示「—」）
- [x] L43 手機搜尋只比末碼（米屋 12/29：輸入末 3 碼 059 卻跑出手機中間有 059 的人）—— 不需 SQL；`mobileMatchesDigits`（`src/lib/attendeeSearch.ts`）：09 開頭從號碼開頭比、其他只比末碼，不再比號碼中間；貴賓報到、報到台、名單、安排入座共用
- [x] L44 桌次顯示序號、清單一人一列（米屋 12/30）—— 不需 SQL；圓桌卡與清單名字前加灰色「#序號」（`SeqNo`），平面圖滑鼠提示改「#序號 姓名（職稱・單位）」（`seqName`）；清單檢視從頓號連成一串改為每桌一個清單、一人一列
- [x] L45 現場投影頁列表顯示序號（米屋 12/30）—— 不需 SQL；`/screen` 列表每人一列、名字前加「#序號」，找桌框改「輸入姓名或序號找桌…」，序號完全相同才標亮（`matchesScreenQuery`，`src/lib/tableScreen.ts`）＋E2E
- [x] L46 名單編輯可改身分（米屋 12/30）—— 不需 SQL（沿用 events.write 的 UPDATE，guest_tag 上限 20 字）；`GuestDetailEditor` 加「身分」欄，只有來賓列顯示（`canEditGuestTag`：會員列顯示會籍種類、現場報名固定），下拉建議名單上已有的身分、用得多的排前面（`guestTagOptions`），清空＝顯示「來賓」＋E2E
- SQL 測試可在本機跑：docker 起 `public.ecr.aws/supabase/postgres` 後須補 GoTrue 欄位與新版 auth.uid()（讀 request.jwt.claims），否則權限檢查全失敗
