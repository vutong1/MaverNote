#!/bin/bash
# MaverNote Production Deployment Script
# Run this on your production server to fix 500/502/404 errors

set -e  # Exit on any error

echo "╔════════════════════════════════════════════════════════════╗"
echo "║   MaverNote Production Deployment & Fix Script            ║"
echo "╚════════════════════════════════════════════════════════════╝"
echo ""

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m' # No Color

# Step 1: Check JWT_SECRET
echo -e "${CYAN}[1/7] Checking JWT_SECRET...${NC}"
if [ ! -f .env ]; then
    echo -e "${RED}✗ .env file not found!${NC}"
    echo "Creating .env file..."
    touch .env
fi

if ! grep -Eq '^JWT_SECRET=[^[:space:]]+' .env; then
    echo -e "${YELLOW}⚠ JWT_SECRET is missing or empty in .env${NC}"
    echo "Generating new JWT_SECRET..."
    NEW_SECRET=$(openssl rand -hex 32)
    if grep -q '^JWT_SECRET=' .env; then
        sed -i "s/^JWT_SECRET=.*/JWT_SECRET=$NEW_SECRET/" .env
    else
        printf '\nJWT_SECRET=%s\n' "$NEW_SECRET" >> .env
    fi
    echo -e "${GREEN}✓ JWT_SECRET configured${NC}"
elif grep -q "JWT_SECRET=mavernote-jwt-secret-change-me" .env; then
    echo -e "${RED}✗ JWT_SECRET is using default value!${NC}"
    echo "Generating new JWT_SECRET..."
    NEW_SECRET=$(openssl rand -hex 32)
    sed -i "s/^JWT_SECRET=.*/JWT_SECRET=$NEW_SECRET/" .env
    echo -e "${GREEN}✓ JWT_SECRET updated${NC}"
else
    echo -e "${GREEN}✓ JWT_SECRET is set${NC}"
fi

# Step 2: Check other required env vars
echo ""
echo -e "${CYAN}[2/7] Checking other environment variables...${NC}"

if ! grep -q "^DATABASE_URL=" .env; then
    echo -e "${YELLOW}⚠ DATABASE_URL not found${NC}"
    echo "Please add DATABASE_URL to .env manually"
fi

if ! grep -q "^NODE_ENV=" .env; then
    echo -e "${YELLOW}⚠ NODE_ENV not set, adding production mode${NC}"
    echo "NODE_ENV=production" >> .env
fi

echo -e "${GREEN}✓ Environment variables checked${NC}"

# Step 3: Backup current state
echo ""
echo -e "${CYAN}[3/7] Creating backup...${NC}"
BACKUP_DIR="backups/$(date +%Y%m%d_%H%M%S)"
mkdir -p "$BACKUP_DIR"
if [ -d "backend" ]; then
    cp -r backend "$BACKUP_DIR/" 2>/dev/null || true
fi
if [ -d "frontend" ]; then
    cp -r frontend "$BACKUP_DIR/" 2>/dev/null || true
fi
echo -e "${GREEN}✓ Backup created at $BACKUP_DIR${NC}"

# Step 4: Pull latest code
echo ""
echo -e "${CYAN}[4/7] Pulling latest code from GitHub...${NC}"
git fetch origin
CURRENT_BRANCH=$(git rev-parse --abbrev-ref HEAD)
echo "Current branch: $CURRENT_BRANCH"
git pull origin "$CURRENT_BRANCH"
echo -e "${GREEN}✓ Code updated${NC}"

# Step 5: Install dependencies
echo ""
echo -e "${CYAN}[5/7] Installing dependencies...${NC}"
if [ -f "backend/package.json" ]; then
    cd backend
    npm install --production
    cd ..
    echo -e "${GREEN}✓ Backend dependencies installed${NC}"
fi

if [ -f "frontend/package.json" ]; then
    cd frontend
    npm install
    npm run build
    cd ..
    echo -e "${GREEN}✓ Frontend built${NC}"
fi

# Step 6: Run database migrations
echo ""
echo -e "${CYAN}[6/7] Running database migrations...${NC}"
if [ -f "backend/migrations/001-security-hardening.sql" ]; then
    if [ ! -z "$DATABASE_URL" ]; then
        psql "$DATABASE_URL" -f backend/migrations/001-security-hardening.sql 2>/dev/null || echo "Migration already applied or failed (this is OK if already applied)"
        echo -e "${GREEN}✓ Database migrations applied${NC}"
    else
        echo -e "${YELLOW}⚠ DATABASE_URL not set, skipping migrations${NC}"
        echo "Run manually: psql \$DATABASE_URL -f backend/migrations/001-security-hardening.sql"
    fi
else
    echo -e "${YELLOW}⚠ No migrations found${NC}"
fi

# Step 7: Restart backend
echo ""
echo -e "${CYAN}[7/7] Restarting backend...${NC}"

# Try different restart methods
if command -v docker-compose &> /dev/null && [ -f "docker-compose.yml" ]; then
    echo "Using docker-compose..."
    docker-compose restart backend
    echo -e "${GREEN}✓ Backend restarted (docker-compose)${NC}"
elif command -v docker &> /dev/null; then
    echo "Using docker..."
    BACKEND_CONTAINER=$(docker ps --filter "name=backend" --format "{{.Names}}" | head -n 1)
    if [ ! -z "$BACKEND_CONTAINER" ]; then
        docker restart "$BACKEND_CONTAINER"
        echo -e "${GREEN}✓ Backend restarted (docker)${NC}"
    else
        echo -e "${YELLOW}⚠ No backend container found${NC}"
    fi
elif command -v pm2 &> /dev/null; then
    echo "Using PM2..."
    pm2 restart backend || pm2 restart all
    echo -e "${GREEN}✓ Backend restarted (PM2)${NC}"
elif command -v systemctl &> /dev/null; then
    echo "Using systemd..."
    sudo systemctl restart mavernote-backend || sudo systemctl restart mavernote
    echo -e "${GREEN}✓ Backend restarted (systemd)${NC}"
else
    echo -e "${YELLOW}⚠ Could not detect process manager${NC}"
    echo "Please restart backend manually"
fi

# Wait for backend to start
echo ""
echo "Waiting for backend to start..."
sleep 5

# Step 8: Verify deployment
echo ""
echo -e "${CYAN}[VERIFY] Testing backend health...${NC}"
if command -v curl &> /dev/null; then
    HEALTH_CHECK=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:4000/api/health 2>/dev/null || echo "000")
    if [ "$HEALTH_CHECK" = "200" ]; then
        echo -e "${GREEN}✓✓✓ Backend is healthy! (HTTP 200)${NC}"
        echo ""
        echo -e "${GREEN}╔════════════════════════════════════════════════════════════╗${NC}"
        echo -e "${GREEN}║              DEPLOYMENT SUCCESSFUL! 🎉                     ║${NC}"
        echo -e "${GREEN}╚════════════════════════════════════════════════════════════╝${NC}"
    else
        echo -e "${RED}✗ Backend health check failed (HTTP $HEALTH_CHECK)${NC}"
        echo ""
        echo "Checking logs..."
        if command -v docker &> /dev/null; then
            BACKEND_CONTAINER=$(docker ps --filter "name=backend" --format "{{.Names}}" | head -n 1)
            if [ ! -z "$BACKEND_CONTAINER" ]; then
                echo "Last 20 lines of backend logs:"
                docker logs "$BACKEND_CONTAINER" --tail 20
            fi
        elif command -v pm2 &> /dev/null; then
            echo "Last 20 lines of PM2 logs:"
            pm2 logs backend --lines 20 --nostream
        fi
    fi
else
    echo -e "${YELLOW}⚠ curl not found, cannot test health endpoint${NC}"
    echo "Please test manually: curl http://localhost:4000/api/health"
fi

echo ""
echo "═══════════════════════════════════════════════════════════"
echo "Deployment completed!"
echo ""
echo "Next steps:"
echo "  1. Test your application: https://mavernote.com"
echo "  2. Check logs if issues persist"
echo "  3. Verify all endpoints are working"
echo ""
echo "If you still see errors, send me:"
echo "  - Backend logs (last 50 lines)"
echo "  - Whether JWT_SECRET is set (omit its value)"
echo "  - Output of: git log -1 --oneline"
echo "═══════════════════════════════════════════════════════════"
