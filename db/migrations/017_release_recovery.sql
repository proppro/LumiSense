ALTER TABLE uploads ADD COLUMN validation_retries integer NOT NULL DEFAULT 0;
ALTER TABLE credit_orders ADD COLUMN prepay_started_at timestamptz;
ALTER TABLE credit_orders ADD COLUMN next_reconcile_at timestamptz;
ALTER TABLE credit_orders ADD COLUMN refunded_fen integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN refunded_credit_debt integer NOT NULL DEFAULT 0 CHECK(refunded_credit_debt >= 0);
CREATE INDEX credit_orders_reconcile ON credit_orders(next_reconcile_at,created_at) WHERE provider='wechat' AND status IN ('pending','paid');
CREATE TABLE credit_refunds (id text PRIMARY KEY, order_id uuid NOT NULL REFERENCES credit_orders(id), amount_fen integer NOT NULL CHECK(amount_fen>0), created_at timestamptz NOT NULL DEFAULT now());
