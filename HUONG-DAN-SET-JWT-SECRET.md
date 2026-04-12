# 🔐 HƯỚNG DẪN SET JWT_SECRET CHI TIẾT

## ✅ ĐÃ HOÀN THÀNH CHO LOCAL

Tôi đã thêm `JWT_SECRET` vào file `.env` của bạn:

```
JWT_SECRET=dVLID2qQGeOQOcddRz5zOduRgmDxIewppQ/0Ep2Yu3A=
```

Backend đã restart và hoạt động tốt! ✓

---

## 🚀 BÂY GIỜ CẦN LÀM TRÊN PRODUCTION SERVER

### Bước 1: SSH vào Production Server

```bash
ssh user@mavernote.com
# Hoặc
ssh root@your-server-ip
```

Thay `user` và `mavernote.com` bằng thông tin server của bạn.

### Bước 2: Di chuyển vào thư mục project

```bash
cd /path/to/mavernote
# Ví dụ:
# cd /var/www/mavernote
# cd /home/user/mavernote
# cd /opt/mavernote
```

### Bước 3: Tạo JWT_SECRET mới

**Chọn 1 trong 3 cách:**

#### Cách 1: Dùng OpenSSL (khuyến nghị)
```bash
openssl rand -base64 32
```

Output sẽ giống như:
```
xK9mP2vL8qR4tN6wY1zH5jC3bF7dG0sA9eU4iO8pM=
```

#### Cách 2: Dùng Node.js
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

#### Cách 3: Dùng Python
```bash
python3 -c "import secrets; print(secrets.token_urlsafe(32))"
```

**Sao chép chuỗi này, bạn sẽ cần nó ở bước tiếp theo!**

### Bước 4: Kiểm tra file .env hiện tại

```bash
# Xem file .env
cat .env

# Hoặc chỉ xem JWT_SECRET
cat .env | grep JWT_SECRET
```

### Bước 5: Thêm JWT_SECRET vào .env

**Cách 1: Dùng echo (nhanh nhất)**

```bash
# Thay YOUR_SECRET_HERE bằng chuỗi vừa tạo ở bước 3
echo "JWT_SECRET=YOUR_SECRET_HERE" >> .env
```

Ví dụ:
```bash
echo "JWT_SECRET=xK9mP2vL8qR4tN6wY1zH5jC3bF7dG0sA9eU4iO8pM=" >> .env
```

**Cách 2: Dùng nano (nếu muốn edit thủ công)**

```bash
nano .env
```

Thêm dòng này vào đầu file:
```
JWT_SECRET=xK9mP2vL8qR4tN6wY1zH5jC3bF7dG0sA9eU4iO8pM=
```

Lưu file:
- Nhấn `Ctrl + O` (save)
- Nhấn `Enter` (confirm)
- Nhấn `Ctrl + X` (exit)

**Cách 3: Dùng vi/vim**

```bash
vi .env
```

- Nhấn `i` (insert mode)
- Thêm dòng: `JWT_SECRET=xK9mP2vL8qR4tN6wY1zH5jC3bF7dG0sA9eU4iO8pM=`
- Nhấn `Esc`
- Gõ `:wq` và nhấn `Enter` (save & quit)

### Bước 6: Verify JWT_SECRET đã được thêm

```bash
cat .env | grep JWT_SECRET
```

Bạn phải thấy:
```
JWT_SECRET=xK9mP2vL8qR4tN6wY1zH5jC3bF7dG0sA9eU4iO8pM=
```

### Bước 7: Restart Backend

**Nếu dùng Docker:**
```bash
docker-compose restart backend
# Hoặc
docker restart backend-container-name
```

**Nếu dùng PM2:**
```bash
pm2 restart backend
# Hoặc
pm2 restart all
```

**Nếu dùng systemd:**
```bash
sudo systemctl restart mavernote-backend
# Hoặc
sudo systemctl restart mavernote
```

**Nếu dùng npm/node trực tiếp:**
```bash
# Kill process cũ
pkill -f "node.*server.js"
# Hoặc
pkill -f "node.*cluster.js"

# Start lại
npm start
# Hoặc
node backend/cluster.js
```

### Bước 8: Kiểm tra Backend đã chạy

**Đợi 5 giây, sau đó test:**

```bash
curl http://localhost:4000/api/health
```

Bạn phải thấy:
```json
{"status":"ok"}
```

**Nếu thấy `{"status":"ok"}` → THÀNH CÔNG!** ✅

### Bước 9: Kiểm tra logs

**Docker:**
```bash
docker logs backend-container-name --tail 20
```

**PM2:**
```bash
pm2 logs backend --lines 20
```

**systemd:**
```bash
journalctl -u mavernote-backend -n 20
```

**Tìm xem có dòng này không:**
```
Server running on http://localhost:4000
```

**KHÔNG được thấy lỗi này:**
```
[SECURITY FATAL] JWT_SECRET must be set in production!
```

### Bước 10: Test từ browser

Mở browser và truy cập:
```
https://mavernote.com
```

Tất cả các lỗi `500/502/404` phải biến mất! 🎉

---

## 📋 CHECKLIST HOÀN CHỈNH

- [ ] SSH vào production server
- [ ] `cd /path/to/mavernote`
- [ ] Tạo JWT_SECRET: `openssl rand -base64 32`
- [ ] Thêm vào .env: `echo "JWT_SECRET=..." >> .env`
- [ ] Verify: `cat .env | grep JWT_SECRET`
- [ ] Restart backend: `docker-compose restart backend`
- [ ] Test health: `curl http://localhost:4000/api/health`
- [ ] Check logs: `docker logs backend-container-name --tail 20`
- [ ] Test browser: `https://mavernote.com`

---

## ⚠️ LƯU Ý QUAN TRỌNG

### 1. JWT_SECRET phải là chuỗi ngẫu nhiên mạnh

❌ **KHÔNG dùng:**
```
JWT_SECRET=123456
JWT_SECRET=mavernote
JWT_SECRET=password
JWT_SECRET=mavernote-jwt-secret-change-me  # Default value - KHÔNG AN TOÀN!
```

✅ **Phải dùng:**
```
JWT_SECRET=xK9mP2vL8qR4tN6wY1zH5jC3bF7dG0sA9eU4iO8pM=  # Random 32+ chars
```

### 2. Không share JWT_SECRET

- ❌ Không commit vào Git
- ❌ Không gửi qua email/chat
- ❌ Không để trong code
- ✅ Chỉ lưu trong file `.env` trên server

### 3. Mỗi môi trường dùng JWT_SECRET khác nhau

- Local development: 1 secret
- Staging server: 1 secret khác
- Production server: 1 secret khác nữa

### 4. Nếu đổi JWT_SECRET

- Tất cả user sẽ bị logout
- Phải login lại
- Không mất data

---

## 🆘 TROUBLESHOOTING

### Vấn đề 1: Backend vẫn crash sau khi set JWT_SECRET

**Kiểm tra:**
```bash
# 1. JWT_SECRET có trong .env không?
cat .env | grep JWT_SECRET

# 2. JWT_SECRET có phải default value không?
cat .env | grep "mavernote-jwt-secret-change-me"

# 3. Backend có đọc được .env không?
docker exec backend-container-name env | grep JWT_SECRET
```

**Fix:**
```bash
# Xóa dòng cũ và thêm mới
sed -i '/^JWT_SECRET=/d' .env
echo "JWT_SECRET=$(openssl rand -base64 32)" >> .env
docker-compose restart backend
```

### Vấn đề 2: curl không có

```bash
# Cài curl
sudo apt install curl  # Ubuntu/Debian
sudo yum install curl  # CentOS/RHEL

# Hoặc dùng wget
wget -qO- http://localhost:4000/api/health
```

### Vấn đề 3: Không biết backend đang chạy bằng gì

```bash
# Kiểm tra Docker
docker ps | grep backend

# Kiểm tra PM2
pm2 list

# Kiểm tra systemd
systemctl list-units | grep mavernote

# Kiểm tra process
ps aux | grep node
```

### Vấn đề 4: Permission denied khi edit .env

```bash
# Kiểm tra owner
ls -la .env

# Đổi owner về user hiện tại
sudo chown $USER:$USER .env

# Hoặc dùng sudo
sudo nano .env
```

---

## 🎯 SCRIPT TỰ ĐỘNG (COPY & PASTE)

Nếu bạn muốn làm tất cả tự động, copy script này và chạy trên production server:

```bash
#!/bin/bash
set -e

echo "=== Setting JWT_SECRET for MaverNote ==="

# 1. Check if .env exists
if [ ! -f .env ]; then
    echo "Creating .env file..."
    touch .env
fi

# 2. Generate JWT_SECRET
NEW_SECRET=$(openssl rand -base64 32)
echo "Generated new JWT_SECRET: $NEW_SECRET"

# 3. Remove old JWT_SECRET if exists
sed -i '/^JWT_SECRET=/d' .env

# 4. Add new JWT_SECRET
echo "JWT_SECRET=$NEW_SECRET" >> .env
echo "✓ JWT_SECRET added to .env"

# 5. Verify
echo ""
echo "Verifying .env:"
cat .env | grep JWT_SECRET

# 6. Restart backend
echo ""
echo "Restarting backend..."
if command -v docker-compose &> /dev/null; then
    docker-compose restart backend
elif command -v pm2 &> /dev/null; then
    pm2 restart backend
elif command -v systemctl &> /dev/null; then
    sudo systemctl restart mavernote-backend
fi

# 7. Wait and test
echo "Waiting 5 seconds for backend to start..."
sleep 5

echo ""
echo "Testing health endpoint..."
curl -f http://localhost:4000/api/health && echo "" && echo "✓✓✓ SUCCESS! Backend is healthy!" || echo "✗ Health check failed"

echo ""
echo "=== Done! ==="
```

**Cách dùng:**

```bash
# Lưu script
nano set-jwt-secret.sh
# Paste script vào, save (Ctrl+O, Enter, Ctrl+X)

# Cho phép chạy
chmod +x set-jwt-secret.sh

# Chạy
./set-jwt-secret.sh
```

---

## 📞 CẦN TRỢ GIÚP?

Nếu vẫn gặp vấn đề, gửi cho tôi:

```bash
# 1. Nội dung .env (che JWT_SECRET)
cat .env | sed 's/JWT_SECRET=.*/JWT_SECRET=***HIDDEN***/'

# 2. Backend logs
docker logs backend-container-name --tail 50

# 3. Backend status
docker ps -a | grep backend

# 4. Environment trong container
docker exec backend-container-name env | grep JWT_SECRET
```

---

## ✅ KẾT QUẢ MONG ĐỢI

Sau khi làm xong các bước trên:

1. ✅ Backend khởi động thành công
2. ✅ `/api/health` trả về `{"status":"ok"}`
3. ✅ Không có lỗi `[SECURITY FATAL]` trong logs
4. ✅ Website https://mavernote.com hoạt động bình thường
5. ✅ Không còn lỗi 500/502/404

**CHÚC MỪNG! BẠN ĐÃ FIX XONG!** 🎉🎊

---

**Model đang sử dụng:** Claude Sonnet 4.5
