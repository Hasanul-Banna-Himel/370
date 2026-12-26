// Dashboard summary numbers
const router = require('express').Router();
const { query } = require('../db');
const { wrap } = require('../errors');
const { allow } = require('./auth');

router.get('/dashboard', allow('view:dashboard'), wrap(async (req, res) => {
  const [counts] = await query(
    `SELECT
       (SELECT COUNT(*) FROM party)                                             AS parties,
       (SELECT COUNT(*) FROM product)                                           AS products,
       (SELECT COUNT(*) FROM purchase_order WHERE status IN ('SUBMITTED','PARTIALLY_RECEIVED')) AS open_orders,
       (SELECT COALESCE(SUM(quantity), 0) FROM batch WHERE status = 'ACTIVE')   AS stock_qty,
       (SELECT COUNT(*) FROM shipment WHERE status NOT IN ('CLOSED'))           AS active_shipments,
       (SELECT COALESCE(SUM(shortage_qty), 0) FROM shipment_shortage)           AS total_shortage,
       (SELECT COUNT(*) FROM claim WHERE status IN ('OPEN','UNDER_REVIEW','RESOLVED')) AS open_claims,
       (SELECT COALESCE(SUM(amount), 0) FROM settlement)                        AS settled_amount,
       (SELECT COUNT(*) FROM sales_order WHERE status = 'PLACED')               AS new_customer_orders,
       (SELECT COUNT(*) FROM sales_order WHERE status = 'CONFIRMED')            AS confirmed_customer_orders`
  );
  const byStatus = await query('SELECT status, COUNT(*) AS n FROM shipment GROUP BY status');
  const recent = await query(
    `SELECT s.shipment_no, b.name AS buyer, s.status, s.sent_qty, s.received_qty, ss.shortage_qty
     FROM shipment s
     JOIN party b ON b.party_id = s.buyer_id
     LEFT JOIN shipment_shortage ss ON ss.shipment_no = s.shipment_no
     ORDER BY s.shipment_no DESC LIMIT 6`
  );
  res.json({ ...counts, byStatus, recent });
}));

module.exports = router;
