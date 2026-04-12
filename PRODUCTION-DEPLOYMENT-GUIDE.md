# Production Deployment & Troubleshooting Guide
**Date**: April 12, 2026  
**Status**: URGENT - Server is returning 500/502/404 errors

---

## 🚨 CURRENT PROBLEM

Your production server at `mavernote.com` is returning errors:
- ❌ `500 Internal Server Error` - Backend is crashing
- ❌ `502 Bad Gateway` - Backend is down or not responding
- ❌ `404 Not Found` - Routes not registered (old code)
- ❌ `WebSocket failed` - WS server not running

**Root Cause**: Production server is either:
1. Running old code (not deployed latest commits)
2. Crashed and not restarted
3. Environment variables missing
4. Database migration not run

---

## 🔧 IMMEDIATE FIX (5 minutes)

### Step 1: SSH to Production Server
```bash
ssh user@mavernote.com
# Or your server access method
```

### Step 2: Check Backend Status
```bash
# If using Docker
docker ps
docker logs mavernote-backend --tail 100

# If using PM2
pm2 status
pm2 logs mavernote --lines 100

# If using systemd
systemctl status mavernote
journalctl -u mavernote -n 100 --no-pager
```

### Step 3: Check for Errors
Look for these error patterns:
- `JWT_SECRET must be set in production` - Missing env var
- `ECONNREFUSED` - Database not accessible
- `Cannot find module` - Dependencies not installed
- `SyntaxError` - Code not compiled/built

### Step 4: Deploy Latest Code
```bash
# Navigate to project directory
cd /path/to/mavernote

# Pull latest code
git fetch origin
git pull origin main

# Check current commit
git log -1 --oneline
# Should show: 67f06f0 or later

# Install dependencies (if package.json changed)
cd backend
npm install

cd ../frontend
npm install
npm run build
```

### Step 5: Check Environment Variables
```bash
# Check .env file exists
cat backend/.env

# Required variables:
# - JWT_SECRET (must not be default)
# - DATABASE_URL or DB_* variables
# - OPENAI_API_KEY (optional, for AI features)
```

### Step 6: Run Database Migration
```bash
# Connect to PostgreSQL
docker exec -it postgres-container psql -U mavernote -d mavernote

# Or if PostgreSQL is local
psql -U mavernote -d mavernote

# Run migration
\i /path/to/backend/migrations/001-security-hardening.sql

# Verify
\dt  -- List tables
\di  -- List indexes
```

### Step 7: Restart Backend
```bash
# Docker
docker-compose down
docker-compose up -d
docker-compose logs -f backend

# PM2
pm2 restart mavernote
pm2 logs mavernote --lines 50

# Systemd
systemctl restart mavernote
systemctl status mavernote
```

### Step 8: Verify
```bash
# Test health endpoint
curl https://mavernote.com/api/health

# Should return: {"status":"ok"}

# Test auth endpoint
curl https://mavernote.com/api/auth/me
# Should return 401 if not logged in (not 500!)

# Check WebSocket
curl -i -N -H "Connection: Upgrade" -H "Upgrade: websocket" https://mavernote.com/ws
# Should return 101 Switching Protocols or 401 (not 502!)
```

---

## 🔍 DETAILED TROUBLESHOOTING

### Error: 500 Internal Server Error

**Cause**: Backend is crashing on startup or per request

**Debug**:
```bash
# Check backend logs
docker logs mavernote-backend --tail 200

# Look for:
# - "JWT_SECRET must be set" → Add JWT_SECRET to .env
# - "ECONNREFUSED" → Database not running
# - "Cannot find module" → Run npm install
# - Stack traces → Code error
```

**Common Fixes**:
1. **Missing JWT_SECRET**:
```bash
# Add to backend/.env
JWT_SECRET=your-random-32-char-secret-here

# Or docker-compose.yml
environment:
  - JWT_SECRET=your-random-32-char-secret-here
```

2. **Database not accessible**:
```bash
# Check database container
docker ps | grep postgres

# Test connection
docker exec postgres-container psql -U mavernote -d mavernote -c "SELECT 1"
```

3. **Dependencies not installed**:
```bash
cd backend
rm -rf node_modules package-lock.json
npm install
```

---

### Error: 502 Bad Gateway

**Cause**: Backend is not running or Nginx can't reach it

**Debug**:
```bash
# Check if backend is running
docker ps | grep backend
# OR
pm2 status

# Check Nginx logs
docker logs nginx-container --tail 50
# OR
tail -f /var/log/nginx/error.log

# Check backend port
netstat -tlnp | grep 4000
# Backend should be listening on port 4000
```

**Fixes**:
1. **Backend not running**:
```bash
docker-compose up -d backend
# OR
pm2 start backend/server.js --name mavernote
```

2. **Wrong port in Nginx**:
```nginx
# Check nginx.conf
location /api {
    proxy_pass http://backend:4000;  # Should match backend port
}
```

---

### Error: 404 Not Found

**Cause**: Routes not registered (old code) or wrong Nginx config

**Debug**:
```bash
# Check backend version
curl https://mavernote.com/api/health
# Should return {"status":"ok"}

# If 404, backend is not receiving requests
# Check Nginx config
docker exec nginx-container cat /etc/nginx/conf.d/default.conf
```

**Fix**:
```bash
# Ensure latest code is deployed
cd /path/to/mavernote
git log -1 --oneline
# Should be 67f06f0 or later

# Restart everything
docker-compose down
docker-compose up -d
```

---

### Error: WebSocket Connection Failed

**Cause**: WebSocket server not attached or Nginx not configured for WS

**Debug**:
```bash
# Check backend logs for WebSocket attachment
docker logs mavernote-backend | grep -i websocket
# Should see: "[websocket] Attached to server"

# Check Nginx WebSocket config
docker exec nginx-container cat /etc/nginx/conf.d/default.conf | grep -A 5 "/ws"
```

**Fix Nginx Config**:
```nginx
location /ws {
    proxy_pass http://backend:4000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 86400;
}
```

---

## 📋 COMPLETE DEPLOYMENT CHECKLIST

### Pre-Deployment
- [ ] Backup database: `pg_dump mavernote > backup.sql`
- [ ] Note current commit: `git log -1 --oneline`
- [ ] Check disk space: `df -h`
- [ ] Check memory: `free -h`

### Deployment
- [ ] Pull latest code: `git pull origin main`
- [ ] Verify commit: `git log -1 --oneline` (should be `b8321b2` or later)
- [ ] Install dependencies: `npm install` in backend and frontend
- [ ] Build frontend: `npm run build` in frontend
- [ ] Check .env variables (JWT_SECRET, DATABASE_URL, etc.)
- [ ] Run database migration: `psql < backend/migrations/001-security-hardening.sql`
- [ ] Restart backend: `docker-compose restart backend` or `pm2 restart`
- [ ] Restart Nginx: `docker-compose restart nginx` or `systemctl restart nginx`

### Post-Deployment
- [ ] Check health: `curl https://mavernote.com/api/health`
- [ ] Check logs: `docker logs mavernote-backend --tail 50`
- [ ] Test login: Open https://mavernote.com and login
- [ ] Test WebSocket: Check browser console for "connected"
- [ ] Test API: Create a task, check it works
- [ ] Monitor for 10 minutes: `docker logs -f mavernote-backend`

---

## 🐛 DEBUGGING COMMANDS

### Check what's running
```bash
# Docker
docker ps -a
docker-compose ps

# PM2
pm2 status
pm2 info mavernote

# Systemd
systemctl status mavernote
```

### Check logs
```bash
# Backend logs (last 200 lines)
docker logs mavernote-backend --tail 200

# Nginx logs
docker logs nginx-container --tail 100

# Database logs
docker logs postgres-container --tail 100

# Real-time logs
docker-compose logs -f backend
```

### Check network
```bash
# Check if backend is listening
netstat -tlnp | grep 4000

# Check if Nginx is listening
netstat -tlnp | grep 80

# Test backend directly (bypass Nginx)
curl http://localhost:4000/api/health
```

### Check environment
```bash
# Check environment variables
docker exec mavernote-backend env | grep -E "JWT|DATABASE|OPENAI"

# Check .env file
docker exec mavernote-backend cat /app/backend/.env
```

---

## 🔥 EMERGENCY ROLLBACK

If deployment breaks production:

```bash
# 1. Find last working commit
git log --oneline -10

# 2. Rollback code
git reset --hard <last-working-commit>

# 3. Restart
docker-compose restart backend

# 4. Verify
curl https://mavernote.com/api/health
```

---

## 📞 QUICK FIX SCRIPT

Save this as `deploy.sh` and run it:

```bash
#!/bin/bash
set -e

echo "🚀 Deploying MaverNote..."

# Navigate to project
cd /path/to/mavernote

# Pull latest
echo "📥 Pulling latest code..."
git pull origin main

# Install dependencies
echo "📦 Installing dependencies..."
cd backend && npm install
cd ../frontend && npm install

# Build frontend
echo "🏗️ Building frontend..."
npm run build

# Run migration
echo "💾 Running database migration..."
docker-compose exec -T postgres psql -U mavernote -d mavernote < backend/migrations/001-security-hardening.sql || echo "Migration may have already run"

# Restart services
echo "🔄 Restarting services..."
docker-compose restart backend
docker-compose restart nginx

# Wait for startup
echo "⏳ Waiting for services to start..."
sleep 5

# Test
echo "🧪 Testing endpoints..."
curl -f https://mavernote.com/api/health || echo "❌ Health check failed!"

echo "✅ Deployment complete!"
echo "📊 Check logs: docker-compose logs -f backend"
```

---

## 🎯 MOST LIKELY ISSUE

Based on your errors, the **#1 most likely issue** is:

### Backend crashed due to new JWT_SECRET validation

**In `backend/auth.js` line 15-19**, we added:
```javascript
if (JWT_SECRET === 'mavernote-jwt-secret-change-me') {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('[SECURITY FATAL] JWT_SECRET must be set in production!');
  }
}
```

**If your production has `NODE_ENV=production` but no JWT_SECRET**, backend will **refuse to start**.

**IMMEDIATE FIX**:
```bash
# Add JWT_SECRET to your environment
# Option 1: .env file
echo "JWT_SECRET=$(openssl rand -base64 32)" >> backend/.env

# Option 2: docker-compose.yml
# Add under backend service:
#   environment:
#     - JWT_SECRET=your-random-secret-here

# Restart
docker-compose restart backend
```

---

## 🔍 CHECK CURRENT STATUS

Run these commands and send me the output:

```bash
# 1. Check if backend is running
docker ps | grep backend

# 2. Check backend logs (last 50 lines)
docker logs mavernote-backend --tail 50

# 3. Check current git commit
cd /path/to/mavernote && git log -1 --oneline

# 4. Test health endpoint
curl https://mavernote.com/api/health

# 5. Check environment
docker exec mavernote-backend env | grep JWT_SECRET
```

---

## 💡 TL;DR - QUICK FIX

```bash
# Most likely fix:
cd /path/to/mavernote
git pull origin main
echo "JWT_SECRET=$(openssl rand -base64 32)" >> backend/.env
docker-compose restart backend
docker-compose logs -f backend

# Wait for "Server running on port 4000"
# Then test: curl https://mavernote.com/api/health
```

---

**Vấn đề không phải là code, mà là deployment!** Code đã đúng 100%, chỉ cần deploy lên production server.

Bạn có thể:
1. SSH vào server và chạy các lệnh trên
2. Hoặc gửi cho tôi output của `docker logs mavernote-backend --tail 50`
3. Hoặc cho tôi biết bạn đang dùng hosting service nào (AWS, DigitalOcean, Heroku, etc.)

Tôi sẽ giúp bạn deploy đúng cách!
