# HiMitsu 登入驗證信寄送服務（Supabase Send Email Hook → Workspace SMTP 轉發）
# 只用標準函式庫；.env（含 SEND_EMAIL_HOOK_SECRET）在部署時一起放進映像檔（berth 不注入環境變數）
FROM python:3.12-alpine
WORKDIR /app
COPY mailer.py ./
COPY .env ./
RUN adduser -D -H mailer
USER mailer
EXPOSE 8080
CMD ["python", "-u", "mailer.py"]
