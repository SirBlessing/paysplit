-- PaySplit schema. Idempotent: safe to run on every boot.
-- All money is BIGINT kobo (1 NGN = 100 kobo). Percentages are basis points (10% = 1000).

-- ───────────── Users & auth ─────────────
CREATE TABLE IF NOT EXISTS users (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  first_name           TEXT NOT NULL,
  last_name            TEXT NOT NULL,
  email                TEXT NOT NULL UNIQUE,
  phone                TEXT,
  country              TEXT NOT NULL DEFAULT 'Nigeria',
  password_hash        TEXT,
  email_verified       BOOLEAN NOT NULL DEFAULT FALSE,
  kyc_status           TEXT NOT NULL DEFAULT 'none'
                       CHECK (kyc_status IN ('none','pending','verified','failed')),
  kyc_tier             SMALLINT NOT NULL DEFAULT 0,
  employer             TEXT,
  monthly_salary_kobo  BIGINT CHECK (monthly_salary_kobo IS NULL OR monthly_salary_kobo >= 0),
  payday_day           SMALLINT CHECK (payday_day IS NULL OR payday_day BETWEEN 1 AND 28),
  onboarding_done      BOOLEAN NOT NULL DEFAULT FALSE,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS email_otps (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email       TEXT NOT NULL,
  purpose     TEXT NOT NULL CHECK (purpose IN ('signup','reset')),
  code_hash   TEXT NOT NULL,
  attempts    SMALLINT NOT NULL DEFAULT 0,
  expires_at  TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_email_otps_email ON email_otps (email, purpose, created_at DESC);

-- ───────────── KYC ─────────────
-- Never store raw BVN/NIN. Keep a hash (dedupe) + last 4 digits (display).
CREATE TABLE IF NOT EXISTS kyc_verifications (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  method            TEXT NOT NULL CHECK (method IN ('bvn','nin')),
  id_hash           TEXT NOT NULL,
  id_last4          TEXT NOT NULL,
  provider_ref      TEXT,
  id_status         TEXT NOT NULL DEFAULT 'pending'
                    CHECK (id_status IN ('pending','verified','failed')),
  liveness_status   TEXT NOT NULL DEFAULT 'pending'
                    CHECK (liveness_status IN ('pending','verified','failed')),
  failure_reason    TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_kyc_user ON kyc_verifications (user_id, created_at DESC);
-- One verified person per identity number.
CREATE UNIQUE INDEX IF NOT EXISTS uq_kyc_verified_id
  ON kyc_verifications (id_hash) WHERE id_status = 'verified' AND liveness_status = 'verified';

-- ───────────── Ledger (double-entry, immutable) ─────────────
-- Account balance convention: balance = credits - debits.
-- User accounts can never go negative. System accounts can.
CREATE TABLE IF NOT EXISTS ledger_accounts (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID REFERENCES users(id) ON DELETE CASCADE,
  type           TEXT NOT NULL CHECK (type IN ('collection','wallet','system_external')),
  code           TEXT UNIQUE,                       -- only for system accounts
  balance_kobo   BIGINT NOT NULL DEFAULT 0,
  allow_negative BOOLEAN NOT NULL DEFAULT FALSE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_non_negative CHECK (allow_negative OR balance_kobo >= 0),
  CONSTRAINT chk_owner CHECK (
    (type = 'system_external' AND user_id IS NULL AND code IS NOT NULL) OR
    (type <> 'system_external' AND user_id IS NOT NULL)
  )
);
-- Exactly one collection account per user.
CREATE UNIQUE INDEX IF NOT EXISTS uq_collection_per_user
  ON ledger_accounts (user_id) WHERE type = 'collection';

INSERT INTO ledger_accounts (type, code, allow_negative)
VALUES ('system_external', 'SYSTEM_EXTERNAL', TRUE)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS ledger_transactions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID REFERENCES users(id),
  kind        TEXT NOT NULL CHECK (kind IN
              ('pay_in','wallet_allocation','wallet_move_back','beneficiary_payout','payout_reversal')),
  reference   TEXT NOT NULL UNIQUE,                 -- idempotency: same reference can never post twice
  description TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ledger_txn_user ON ledger_transactions (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id           BIGSERIAL PRIMARY KEY,
  txn_id       UUID NOT NULL REFERENCES ledger_transactions(id),
  account_id   UUID NOT NULL REFERENCES ledger_accounts(id),
  direction    TEXT NOT NULL CHECK (direction IN ('debit','credit')),
  amount_kobo  BIGINT NOT NULL CHECK (amount_kobo > 0),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_entries_account ON ledger_entries (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_entries_txn ON ledger_entries (txn_id);

-- Every transaction must balance (debits = credits), checked at COMMIT.
CREATE OR REPLACE FUNCTION assert_txn_balanced() RETURNS trigger AS $$
DECLARE d BIGINT; c BIGINT;
BEGIN
  SELECT COALESCE(SUM(amount_kobo) FILTER (WHERE direction = 'debit'), 0),
         COALESCE(SUM(amount_kobo) FILTER (WHERE direction = 'credit'), 0)
    INTO d, c FROM ledger_entries WHERE txn_id = NEW.txn_id;
  IF d <> c THEN
    RAISE EXCEPTION 'Unbalanced ledger transaction % (debit %, credit %)', NEW.txn_id, d, c;
  END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_txn_balanced ON ledger_entries;
CREATE CONSTRAINT TRIGGER trg_txn_balanced
  AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION assert_txn_balanced();

-- Keep cached balance in sync (row lock serialises concurrent writers).
CREATE OR REPLACE FUNCTION apply_entry_to_balance() RETURNS trigger AS $$
BEGIN
  UPDATE ledger_accounts
     SET balance_kobo = balance_kobo + CASE WHEN NEW.direction = 'credit' THEN NEW.amount_kobo ELSE -NEW.amount_kobo END
   WHERE id = NEW.account_id;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_apply_balance ON ledger_entries;
CREATE TRIGGER trg_apply_balance
  AFTER INSERT ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION apply_entry_to_balance();

-- Ledger is append-only.
CREATE OR REPLACE FUNCTION forbid_ledger_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Ledger rows are immutable';
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_entries_immutable ON ledger_entries;
CREATE TRIGGER trg_entries_immutable
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();

DROP TRIGGER IF EXISTS trg_txns_immutable ON ledger_transactions;
CREATE TRIGGER trg_txns_immutable
  BEFORE UPDATE OR DELETE ON ledger_transactions
  FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();

-- ───────────── Dedicated (collection) account ─────────────
CREATE TABLE IF NOT EXISTS dedicated_accounts (
  user_id        UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  account_number TEXT NOT NULL UNIQUE,
  account_name   TEXT NOT NULL,
  bank_name      TEXT NOT NULL,
  provider       TEXT NOT NULL DEFAULT 'paystack',
  provider_ref   TEXT,
  is_simulated   BOOLEAN NOT NULL DEFAULT FALSE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ───────────── Wallets (vaults) & beneficiaries ─────────────
CREATE TABLE IF NOT EXISTS wallets (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id  UUID NOT NULL UNIQUE REFERENCES ledger_accounts(id),
  name        TEXT NOT NULL,
  category    TEXT NOT NULL DEFAULT 'Savings',
  target_kobo BIGINT CHECK (target_kobo IS NULL OR target_kobo > 0),
  color       TEXT NOT NULL DEFAULT 'green',
  archived_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_wallets_user ON wallets (user_id);

CREATE TABLE IF NOT EXISTS beneficiaries (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                 UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bank_code               TEXT NOT NULL,
  bank_name               TEXT NOT NULL,
  account_number          TEXT NOT NULL CHECK (account_number ~ '^[0-9]{10}$'),
  account_name            TEXT NOT NULL,
  category                TEXT NOT NULL DEFAULT 'Family Support',
  narration               TEXT,
  paystack_recipient_code TEXT,
  archived_at             TIMESTAMPTZ,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, bank_code, account_number)
);
CREATE INDEX IF NOT EXISTS idx_beneficiaries_user ON beneficiaries (user_id);

-- ───────────── Split rules ─────────────
-- value = kobo for 'fixed', basis points (1..10000) for 'percent'.
CREATE TABLE IF NOT EXISTS split_rules (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  priority       INT NOT NULL DEFAULT 10,           -- lower runs first
  dest_type      TEXT NOT NULL CHECK (dest_type IN ('wallet','beneficiary')),
  wallet_id      UUID REFERENCES wallets(id),
  beneficiary_id UUID REFERENCES beneficiaries(id),
  method         TEXT NOT NULL CHECK (method IN ('fixed','percent')),
  value          BIGINT NOT NULL CHECK (value > 0),
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused')),
  deleted_at     TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_percent_range CHECK (method <> 'percent' OR value <= 10000),
  CONSTRAINT chk_dest CHECK (
    (dest_type = 'wallet'      AND wallet_id IS NOT NULL AND beneficiary_id IS NULL) OR
    (dest_type = 'beneficiary' AND beneficiary_id IS NOT NULL AND wallet_id IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_rules_user ON split_rules (user_id) WHERE deleted_at IS NULL;

-- ───────────── Pay-ins, split runs, items, transfers ─────────────
CREATE TABLE IF NOT EXISTS pay_ins (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reference      TEXT NOT NULL UNIQUE,              -- provider ref; duplicate webhooks can't double-credit
  amount_kobo    BIGINT NOT NULL CHECK (amount_kobo > 0),
  source         TEXT NOT NULL DEFAULT 'paystack',  -- 'paystack' | 'simulated'
  sender_name    TEXT,
  ledger_txn_id  UUID REFERENCES ledger_transactions(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_payins_user ON pay_ins (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS split_runs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cycle_key       TEXT NOT NULL,                    -- 'cycle:2026-12' (auto) or 'manual:<uuid>'
  trigger         TEXT NOT NULL CHECK (trigger IN ('auto','manual','pay_in')),
  base_kobo       BIGINT NOT NULL CHECK (base_kobo >= 0),
  allocated_kobo  BIGINT NOT NULL DEFAULT 0,
  status          TEXT NOT NULL DEFAULT 'running'
                  CHECK (status IN ('running','completed','partial','failed','skipped')),
  note            TEXT,
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at    TIMESTAMPTZ,
  UNIQUE (user_id, cycle_key)                       -- a cycle can never run twice
);

CREATE TABLE IF NOT EXISTS split_items (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id         UUID NOT NULL REFERENCES split_runs(id) ON DELETE CASCADE,
  rule_id        UUID NOT NULL REFERENCES split_rules(id),
  dest_type      TEXT NOT NULL CHECK (dest_type IN ('wallet','beneficiary')),
  amount_kobo    BIGINT NOT NULL CHECK (amount_kobo > 0),
  status         TEXT NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','success','failed','skipped')),
  failure_reason TEXT,
  ledger_txn_id  UUID REFERENCES ledger_transactions(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (run_id, rule_id)
);

CREATE TABLE IF NOT EXISTS transfers (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  beneficiary_id        UUID NOT NULL REFERENCES beneficiaries(id),
  split_item_id         UUID UNIQUE REFERENCES split_items(id),  -- one transfer per split item
  amount_kobo           BIGINT NOT NULL CHECK (amount_kobo > 0),
  reference             TEXT NOT NULL UNIQUE,       -- idempotency key sent to Paystack
  paystack_transfer_code TEXT,
  status                TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending','processing','success','failed','reversed')),
  failure_reason        TEXT,
  attempts              SMALLINT NOT NULL DEFAULT 0,
  debit_txn_id          UUID REFERENCES ledger_transactions(id), -- funds reserved/debited from collection
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_transfers_user ON transfers (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transfers_status ON transfers (status) WHERE status IN ('pending','processing');

-- ───────────── Webhooks, notifications ─────────────
CREATE TABLE IF NOT EXISTS webhook_events (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider     TEXT NOT NULL,
  event_key    TEXT NOT NULL,                       -- provider event type + reference
  payload      JSONB NOT NULL,
  processed_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, event_key)                      -- replayed webhooks are ignored
);

CREATE TABLE IF NOT EXISTS notifications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, created_at DESC);

-- ───────────── v5: money engine additions ─────────────
-- Pay-ins are attached to the split run that consumed them (NULL = not split yet).
ALTER TABLE pay_ins ADD COLUMN IF NOT EXISTS split_run_id UUID REFERENCES split_runs(id);
CREATE INDEX IF NOT EXISTS idx_payins_unsplit ON pay_ins (user_id) WHERE split_run_id IS NULL;

-- A split item may be retried with a NEW transfer after a definitive failure,
-- but it can never have two live transfers at once (that would pay twice).
ALTER TABLE transfers DROP CONSTRAINT IF EXISTS transfers_split_item_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_transfer_active_per_item
  ON transfers (split_item_id)
  WHERE split_item_id IS NOT NULL AND status NOT IN ('failed', 'reversed');

-- ───────────── v6: profile & settings ─────────────
-- Per-channel notification choices ({} = everything on) and when the password last changed.
ALTER TABLE users ADD COLUMN IF NOT EXISTS notification_prefs JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;

-- ───────────── v7: admin portal ─────────────
-- 'user' = employee/customer, 'admin' = employer-side staff who can see every employee and pay salaries.
ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'user';
DO $$ BEGIN
  ALTER TABLE users ADD CONSTRAINT chk_user_role CHECK (role IN ('user','admin'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS idx_users_role ON users (role);

-- Who did what: every admin action that changes money or data is written here.
CREATE TABLE IF NOT EXISTS admin_audit_log (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id       UUID NOT NULL REFERENCES users(id),
  action         TEXT NOT NULL,
  target_user_id UUID REFERENCES users(id),
  details        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_admin_audit_target ON admin_audit_log (target_user_id, created_at DESC);

-- ───────────── v8: profile photos ─────────────
-- A small (256x256) JPEG, resized in the browser and checked on the server. Stored in the database so no file
-- storage service is needed on the free tier. avatar_updated_at doubles as a cache-busting version number.
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar BYTEA;
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_updated_at TIMESTAMPTZ;

