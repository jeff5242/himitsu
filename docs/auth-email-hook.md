# 登入驗證信改由我們的 EC2 寄出

Supabase Auth 的「Send Email Hook」：Supabase 產生驗證碼後不自己寄信，改 POST 到
`server/mailer`（berth 專案 `himitsu-mailer`），由 EC2 經 Google Workspace SMTP 轉發服務寄出。

```
登入頁 signInWithOtp ─▶ Supabase Auth（產生 6 位數驗證碼）
                          │ POST https://himitsu-mail.sakilu-dev.uk/hooks/send-email
                          │      （Standard Webhooks 簽章）
                          ▼
                    himitsu-mailer 容器（EC2 52.197.254.244）
                          │ SMTP 587 + STARTTLS，不登入
                          ▼
                    smtp-relay.gmail.com ─▶ 收件人
                    （轉發規則只放行 EC2 IP、寄件人限 @milkidea.com）
```

為什麼：Supabase 內建寄信每小時上限很低（米屋 12/1 全員登不進去）；Supabase 的出口 IP
不固定，不能直接用 Workspace 轉發規則；也不想在 Supabase 存任何 Google 密碼。
和雙鴻訂餐的通知信共用同一條轉發規則（見該 repo `docs/寄信改走Workspace轉發_處理紀錄.md`）。

## 設定（一次）

1. admin.google.com 建群組 `himitsu-notice@milkidea.com`（寄件地址；不必有人收信）。
2. Supabase → Authentication → Hooks → Add hook → Send Email → HTTPS：
   URL `https://himitsu-mail.sakilu-dev.uk/hooks/send-email`，按 Generate secret。
3. 把秘密寫進 `server/mailer/.env`（從 `.env.example` 複製；`.env` 已被 gitignore）。
4. 部署（berth，在 `server/mailer` 目錄）：
   `project_name=himitsu-mailer`、`domain=himitsu-mail.sakilu-dev.uk`、`deploy_type=docker`、
   `route=cloudflare`、`app_port=8080`。
5. `curl https://himitsu-mail.sakilu-dev.uk/health` 回 `{"ok": true}` 後，到 Supabase 打開 hook。
6. 用登入頁寄一次驗證碼，確認收到、寄件人是 HiMitsu。

秘密會跟著映像檔進 ECR（berth 不注入環境變數，與訂餐系統相同做法）。換秘密＝Supabase 重新產生、
改 `.env`、重新部署。

## 行為

- 只寄「登入驗證碼」：`signup`／`magiclink`／`email`／`invite`／`recovery`／`reauthentication`。
- `*_notification` 類回 200 不寄；`email_change` 回 400（HiMitsu 沒有改 Email 功能）。
- 簽章錯、時間差超過 5 分鐘 → 401，不寄。SMTP 失敗 → 500，登入頁顯示寄送失敗。
- log 只記類型與遮罩後的 Email，不記驗證碼。
- 測試：`python3 -m unittest discover -s server/mailer`（CI 也會跑）。

## 錯誤對照

| 現象 | 原因 | 處理 |
|---|---|---|
| 登入頁「寄送失敗」，mailer log `530 Authentication Required` | 轉發規則要求 SMTP 驗證 | admin.google.com 關掉該規則的「需要 SMTP 驗證」 |
| log `550 Mail relay denied` | 容器出口 IP 不是 52.197.254.244 | `docker exec mcp-jeff-himitsu-mailer wget -qO- checkip.amazonaws.com` |
| log `550 Invalid credentials for relay` | 寄件人不是 @milkidea.com 或群組不存在 | 檢查 `MAIL_FROM` 與群組 |
| Supabase 回 hook 錯誤、mailer 沒有 log | 網址打不到或簽章錯（401） | 檢查 `/health`、重貼秘密並重新部署 |
