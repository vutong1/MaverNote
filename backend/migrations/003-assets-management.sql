-- Assets Management Migration
-- Comprehensive personal/business asset tracking

-- ============================================================================
-- 1. USER ASSETS TABLE
-- ============================================================================

CREATE TABLE IF NOT EXISTS user_assets (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  category        TEXT NOT NULL DEFAULT 'other'
                    CHECK (category IN (
                      'real_estate','vehicle','investment','cash','crypto',
                      'business','collectible','equipment','intellectual_property','other'
                    )),
  status          TEXT NOT NULL DEFAULT 'active'
                    CHECK (status IN ('active','sold','disposed','transferred')),
  current_value   NUMERIC(20,2) NOT NULL DEFAULT 0,
  purchase_value  NUMERIC(20,2),
  purchase_date   DATE,
  sold_value      NUMERIC(20,2),
  sold_date       DATE,
  currency        VARCHAR(10) NOT NULL DEFAULT 'USD',
  location        TEXT,
  serial_number   TEXT,
  insurance_info  TEXT,
  depreciation_rate NUMERIC(5,2),   -- annual % e.g. 10.00 means 10%
  tags            TEXT[] DEFAULT '{}',
  notes           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_assets_user_id   ON user_assets(user_id);
CREATE INDEX IF NOT EXISTS idx_user_assets_category  ON user_assets(category);
CREATE INDEX IF NOT EXISTS idx_user_assets_status    ON user_assets(status);

-- ============================================================================
-- 2. ASSET VALUATIONS TABLE (historical value tracking)
-- ============================================================================

CREATE TABLE IF NOT EXISTS user_asset_valuations (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id       UUID NOT NULL REFERENCES user_assets(id) ON DELETE CASCADE,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  value          NUMERIC(20,2) NOT NULL,
  note           TEXT,
  valuation_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_asset_valuations_asset_id ON user_asset_valuations(asset_id);
CREATE INDEX IF NOT EXISTS idx_asset_valuations_user_id  ON user_asset_valuations(user_id);
