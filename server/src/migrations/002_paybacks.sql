-- Money you got back (e.g. a friend's Swish) linked to the purchase it pays for. Only your own
-- share of the purchase then counts as spending, and the Swish doesn't count as money in.
CREATE TABLE paybacks (
  id          serial PRIMARY KEY,
  expense_id  bigint NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  incoming_id bigint NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  amount_sek  numeric(14, 2) NOT NULL CHECK (amount_sek > 0),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (expense_id, incoming_id),
  CHECK (expense_id <> incoming_id)
);
CREATE INDEX paybacks_incoming_idx ON paybacks (incoming_id);

-- You choose which money in is real income (salary, CSN…). Swish from friends isn't, by default.
ALTER TABLE categories ADD COLUMN counts_as_income boolean NOT NULL DEFAULT true;
UPDATE categories SET counts_as_income = false WHERE system_key = 'swish_in';

-- Every statistic reads from this view. New columns:
--   net_sek           what the transaction counts as after paybacks (a 600 kr dinner with 300 kr
--                     paid back is −300; a Swish fully used as a payback is 0)
--   counts_as_income  money in from a category you count as income (uncategorised money in counts
--                     until you sort it)
DROP VIEW tx_view;
CREATE VIEW tx_view AS
SELECT
  v.*,
  CASE WHEN v.amount_sek < 0 THEN least(v.amount_sek + v.linked_sek, 0)
       ELSE greatest(v.amount_sek - v.linked_sek, 0) END AS net_sek
FROM (
  SELECT
    t.*,
    round(t.amount * coalesce(fx.rate, 1), 2) AS amount_sek,
    c.name  AS category_name,
    c.icon  AS category_icon,
    c.color AS category_color,
    coalesce(c.kind, CASE WHEN t.amount < 0 THEN 'expense' ELSE 'income' END) AS kind,
    a.bank,
    a.name  AS account_name,
    CASE WHEN c.id IS NULL THEN t.amount >= 0 ELSE c.kind = 'income' AND c.counts_as_income END AS counts_as_income,
    coalesce(pb.amount, 0) AS linked_sek
  FROM transactions t
  JOIN accounts a ON a.id = t.account_id
  LEFT JOIN categories c ON c.id = t.category_id
  LEFT JOIN fx_rates fx ON fx.currency = t.currency
  LEFT JOIN (
    SELECT id, sum(amount_sek) AS amount
      FROM (SELECT expense_id AS id, amount_sek FROM paybacks
            UNION ALL
            SELECT incoming_id, amount_sek FROM paybacks) x
     GROUP BY id
  ) pb ON pb.id = t.id
) v;
