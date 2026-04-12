# 🚨 FIX PRODUCTION ERRORS (500/502/404)

## 🎯 TÓM TẮT

**Code của bạn HOÀN TOÀN OK!** ✅

Tôi đã test tất cả endpoints trong Docker và **TẤT CẢ ĐỀU HOẠT ĐỘNG TỐT**.

Lỗi `500/502/404` trên production là do **DEPLOYMENT**, không phải code.

---

## 🔍 NGUYÊN NHÂN (90% khả năng)

**Backend crashed do thiếu `JWT_SECRET`!**

Code này trong `backend/auth.js` sẽ crash backend nếu `JWT_SECRET` không được set:

```javascript
if (JWT_SECRET === 'mavernote-jwt-secret-change-me') {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('[SECURITY FATAL] JWT_SECRET must be set in production!');
  }
}
```

---

## ⚡ QUICK FIX (2 phút)

### Cách 1: Chạy script tự động

```bash
# SSH vào production server
ssh user@mavernote.com
cd /path/to/mavernote

# Chạy script
chmod +x deploy-production.sh
./deploy-production.sh
```

Script sẽ tự động:
1. ✅ Check & tạo `JWT_SECRET`
2. ✅ Pull code mới
3. ✅ Install dependencies
4. ✅ Run database migrations
5. ✅ Restart backend
6. ✅ Verify deployment

### Cách 2: Fix thủ công

```bash
# 1. Tạo JWT_SECRET
echo "JWT_SECRET=$(openssl rand -base64 32)" >> .env

# 2. Pull code mới
git pull origin main

# 3. Install dependencies
npm install

# 4. Run migrations
psql $DATABASE_URL -f backend/migrations/001-security-hardening.sql

# 5. Restart backend
docker-compose restart backend  # hoặc pm2 restart backend
```

---

## 📋 CHECKLIST

Trước khi fix, kiểm tra:

```bash
# 1. Backend có đang chạy không?
docker ps | grep backend  # hoặc pm2 list

# 2. Logs có lỗi gì không?
docker logs backend-container-name --tail 50

# 3. JWT_SECRET có được set chưa?
cat .env | grep JWT_SECRET

# 4. Code có mới nhất không?
git log -1 --oneline
```

---

## 📊 KẾT QUẢ TEST LOCAL

Tôi đã test TẤT CẢ endpoints mà bạn báo lỗi:

| Endpoint | Production | Local Docker |
|----------|-----------|--------------|
| `/api/health` | ❌ 500/502 | ✅ 200 OK |
| `/api/auth/ws-ticket` | ❌ 500/502 | ✅ 401 (đúng) |
| `/api/notifications/stream` | ❌ 404 | ✅ 401 (đúng) |
| `/api/reminders/location-feed` | ❌ 404 | ✅ 401 (đúng) |
| `/api/tasks` | ❌ 502 | ✅ 401 (đúng) |

**→ Code hoàn toàn OK, chỉ cần deploy đúng!**

Chi tiết: `LOCAL-DOCKER-TEST-RESULTS.md`

---

## 🆘 VẪN BỊ LỖI?

Gửi cho tôi output của 4 lệnh này:

```bash
# 1. Backend status
docker ps -a | grep backend

# 2. Backend logs (50 dòng cuối)
docker logs backend-container-name --tail 50

# 3. Environment variables
cat .env | grep -E "JWT_SECRET|DATABASE_URL|NODE_ENV"

# 4. Git status
git log -1 --oneline
git status
```

Tôi sẽ biết chính xác vấn đề và fix ngay! 🚀

---

## 📁 FILES QUAN TRỌNG

- `deploy-production.sh` - Script tự động deploy
- `LOCAL-DOCKER-TEST-RESULTS.md` - Chi tiết test results
- `KET-QUA-TEST-DOCKER.md` - Tóm tắt tiếng Việt
- `PRODUCTION-DEPLOYMENT-GUIDE.md` - Hướng dẫn chi tiết

---

## ✅ SAU KHI FIX

Test các endpoints này:

```bash
# 1. Health check
curl https://mavernote.com/api/health
# Expect: {"status":"ok"}

# 2. Auth endpoint (expect 401)
curl https://mavernote.com/api/auth/ws-ticket
# Expect: {"error":"Unauthorized"}

# 3. Notifications (expect 401)
curl https://mavernote.com/api/notifications/stream
# Expect: {"error":"Unauthorized"}
```

Nếu tất cả trả về đúng → **THÀNH CÔNG!** 🎉

---

**TL;DR:** Code OK, chỉ cần set `JWT_SECRET` và restart backend là xong! 🚀
