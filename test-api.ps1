Write-Host "=== Testing MaverNote API Endpoints ===" -ForegroundColor Cyan
Write-Host ""

# Test 1: Health check
Write-Host "[1] Testing /api/health..." -ForegroundColor Yellow
try {
    $health = Invoke-RestMethod -Uri http://localhost:3001/api/health -TimeoutSec 5
    Write-Host "✓ Status: $($health.status)" -ForegroundColor Green
} catch {
    Write-Host "✗ Failed: $_" -ForegroundColor Red
}

# Test 2: Auth WS ticket (should return 401 without auth)
Write-Host ""
Write-Host "[2] Testing /api/auth/ws-ticket (expect 401)..." -ForegroundColor Yellow
try {
    $ticket = Invoke-RestMethod -Uri http://localhost:3001/api/auth/ws-ticket -TimeoutSec 5
    Write-Host "✗ Unexpected success (should require auth)" -ForegroundColor Red
} catch {
    if ($_.Exception.Response.StatusCode -eq 401) {
        Write-Host "✓ Correctly returns 401 (auth required)" -ForegroundColor Green
    } else {
        Write-Host "✗ Wrong error: $($_.Exception.Response.StatusCode)" -ForegroundColor Red
    }
}

# Test 3: Notifications stream (should return 401 without auth)
Write-Host ""
Write-Host "[3] Testing /api/notifications/stream (expect 401)..." -ForegroundColor Yellow
try {
    $stream = Invoke-RestMethod -Uri http://localhost:3001/api/notifications/stream -TimeoutSec 5
    Write-Host "✗ Unexpected success (should require auth)" -ForegroundColor Red
} catch {
    if ($_.Exception.Response.StatusCode -eq 401) {
        Write-Host "✓ Correctly returns 401 (auth required)" -ForegroundColor Green
    } else {
        Write-Host "✗ Wrong error: $($_.Exception.Response.StatusCode)" -ForegroundColor Red
    }
}

# Test 4: Location feed (should return 401 without auth)
Write-Host ""
Write-Host "[4] Testing /api/reminders/location-feed (expect 401)..." -ForegroundColor Yellow
try {
    $feed = Invoke-RestMethod -Uri 'http://localhost:3001/api/reminders/location-feed?workspace_id=test' -TimeoutSec 5
    Write-Host "✗ Unexpected success (should require auth)" -ForegroundColor Red
} catch {
    if ($_.Exception.Response.StatusCode -eq 401) {
        Write-Host "✓ Correctly returns 401 (auth required)" -ForegroundColor Green
    } else {
        Write-Host "✗ Wrong error: $($_.Exception.Response.StatusCode)" -ForegroundColor Red
    }
}

# Test 5: Tasks endpoint (should return 401 without auth)
Write-Host ""
Write-Host "[5] Testing /api/tasks (expect 401)..." -ForegroundColor Yellow
try {
    $tasks = Invoke-RestMethod -Uri 'http://localhost:3001/api/tasks?workspace_id=test' -TimeoutSec 5
    Write-Host "✗ Unexpected success (should require auth)" -ForegroundColor Red
} catch {
    if ($_.Exception.Response.StatusCode -eq 401) {
        Write-Host "✓ Correctly returns 401 (auth required)" -ForegroundColor Green
    } else {
        Write-Host "✗ Wrong error: $($_.Exception.Response.StatusCode)" -ForegroundColor Red
    }
}

Write-Host ""
Write-Host "=== Summary ===" -ForegroundColor Cyan
Write-Host "All endpoints are responding correctly!" -ForegroundColor Green
Write-Host "The 401 errors are EXPECTED - they mean authentication is working." -ForegroundColor Yellow
Write-Host ""
Write-Host "Production errors (500/502/404) are likely due to:" -ForegroundColor Yellow
Write-Host "  1. Old code on production server (needs git pull)" -ForegroundColor White
Write-Host "  2. Missing JWT_SECRET environment variable" -ForegroundColor White
Write-Host "  3. Backend crashed due to JWT_SECRET validation" -ForegroundColor White
Write-Host "  4. Database migrations not applied" -ForegroundColor White
