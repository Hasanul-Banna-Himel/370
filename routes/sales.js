// Feature 8: customer (sales) orders
// Customers browse products, place and track orders, and confirm receipt of their deliveries.
// Staff confirm or reject orders, turn confirmed ones into shipments, and mark them completed.
const router = require('express').Router();
const { query, transaction } = require('../db');
const { wrap, required, num, HttpError } = require('../errors');
const { allow } = require('./auth');
const { recordReceipt } = require('./shipments');

// Order list with value and quantity, optionally only one buyer's orders
const ORDER_LIST = (where) => `
  SELECT so.so_id, so.order_date, so.status, so.delivery_address, b.name AS buyer,
         (SELECT SUM(qty * unit_price) FROM sales_order_line WHERE so_id = so.so_id) AS order_value,
         (SELECT SUM(qty) FROM sales_order_line WHERE so_id = so.so_id) AS ordered_qty,
         (SELECT COUNT(*) FROM shipment WHERE so_id = so.so_id) AS shipments
  FROM sales_order so
  JOIN party b ON b.party_id = so.buyer_id
  ${where}
  ORDER BY so.order_date DESC, so.so_id DESC`;

// One order with its lines and the shipments that fill it
async function loadOrder(so_id, buyerId = null) {
  const [order] = await query(
    `SELECT so.*, b.name AS buyer, b.phone AS buyer_phone, u.name AS placed_by_name
     FROM sales_order so
     JOIN party b ON b.party_id = so.buyer_id
     JOIN users u ON u.user_id = so.placed_by
     WHERE so.so_id = ?`, [so_id]);
  // A customer asking for someone else's order gets the same answer as a missing one
  if (!order || (buyerId !== null && order.buyer_id !== buyerId)) throw new HttpError(404, 'Order not found.');

  const lines = await query(
    `SELECT l.product_id, p.name AS product, p.unit, l.qty, l.unit_price,
            COALESCE((SELECT SUM(quantity) FROM batch
                      WHERE product_id = l.product_id AND status = 'ACTIVE'), 0) AS in_stock
     FROM sales_order_line l JOIN product p ON p.product_id = l.product_id
     WHERE l.so_id = ?`, [so_id]);
  const shipments = await query(
    `SELECT s.shipment_no, s.status, s.destination, s.sent_qty, s.sent_at, s.received_qty,
            ss.shortage_qty,
            (SELECT COALESCE(SUM(allocated_qty), 0) FROM shipment_batch WHERE shipment_no = s.shipment_no) AS allocated_qty
     FROM shipment s
     LEFT JOIN shipment_shortage ss ON ss.shipment_no = s.shipment_no
     WHERE s.so_id = ?
     ORDER BY s.shipment_no`, [so_id]);
  return { ...order, lines, shipments };
}

// ===================== Customer side =====================

// Products a customer can order: those with a price, with how much is in stock now
router.get('/shop/products', allow('place:orders'), wrap(async (req, res) => {
  res.json(await query(
    `SELECT p.product_id, p.name, p.unit, p.sale_price,
            COALESCE(SUM(CASE WHEN b.status = 'ACTIVE' THEN b.quantity END), 0) AS in_stock
     FROM product p
     LEFT JOIN batch b ON b.product_id = p.product_id
     WHERE p.sale_price IS NOT NULL
     GROUP BY p.product_id, p.name, p.unit, p.sale_price
     ORDER BY p.name`
  ));
}));

router.get('/my/orders', allow('place:orders'), wrap(async (req, res) => {
  res.json(await query(ORDER_LIST('WHERE so.buyer_id = ?'), [req.user.party_id]));
}));

router.get('/my/orders/:id', allow('place:orders'), wrap(async (req, res) => {
  res.json(await loadOrder(Number(req.params.id), req.user.party_id));
}));

// Place an order. Prices come from the product table, never from the browser.
router.post('/my/orders', allow('place:orders'), wrap(async (req, res) => {
  const buyer_id = req.user.party_id;
  if (!buyer_id) throw new HttpError(400, 'Your account is not linked to a business.');
  const delivery_address = required(req.body.delivery_address, 'Delivery address');
  const note = req.body.note ? String(req.body.note).trim().slice(0, 255) : null;
  const lines = (Array.isArray(req.body.lines) ? req.body.lines : [])
    .filter((l) => l && l.qty !== '' && l.qty !== undefined && Number(l.qty) !== 0);
  if (lines.length === 0) throw new HttpError(400, 'Enter a quantity for at least one product.');
  const ids = lines.map((l) => String(l.product_id));
  if (new Set(ids).size !== ids.length) throw new HttpError(400, 'Each product can appear only once on an order.');

  const so_id = await transaction(async (conn) => {
    const [ins] = await conn.query(
      "INSERT INTO sales_order (buyer_id, placed_by, delivery_address, note, status) VALUES (?, ?, ?, ?, 'PLACED')",
      [buyer_id, req.user.user_id, delivery_address, note]);
    for (const line of lines) {
      const product_id = num(line.product_id, 'Product');
      const qty = num(line.qty, 'Quantity');
      const [[p]] = await conn.query(
        `SELECT p.name, p.unit, p.sale_price,
                COALESCE((SELECT SUM(quantity) FROM batch WHERE product_id = p.product_id AND status = 'ACTIVE'), 0) AS in_stock
         FROM product p WHERE p.product_id = ?`, [product_id]);
      if (!p || p.sale_price === null) throw new HttpError(400, 'That product is not for sale.');
      if (qty > p.in_stock) {
        throw new HttpError(409, `Only ${p.in_stock} ${p.unit} of ${p.name} is in stock right now.`, { available: p.in_stock });
      }
      await conn.query('INSERT INTO sales_order_line (so_id, product_id, qty, unit_price) VALUES (?, ?, ?, ?)',
        [ins.insertId, product_id, qty, p.sale_price]);
    }
    return ins.insertId;
  });
  res.status(201).json({ so_id });
}));

// A customer can cancel only while staff haven't confirmed it yet
router.post('/my/orders/:id/cancel', allow('place:orders'), wrap(async (req, res) => {
  const so_id = Number(req.params.id);
  await transaction(async (conn) => {
    const [[o]] = await conn.query('SELECT status, buyer_id FROM sales_order WHERE so_id = ? FOR UPDATE', [so_id]);
    if (!o || o.buyer_id !== req.user.party_id) throw new HttpError(404, 'Order not found.');
    if (o.status !== 'PLACED') {
      throw new HttpError(409, `This order is already ${o.status}. Contact us to change it.`);
    }
    await conn.query("UPDATE sales_order SET status = 'CANCELLED' WHERE so_id = ?", [so_id]);
  });
  res.json({ ok: true });
}));

// The customer counts what arrived: their own side of the handover
router.post('/my/shipments/:no/receive', allow('place:orders'), wrap(async (req, res) => {
  await recordReceipt(req.params.no, req.user.user_id, req.body.received_qty, req.user.party_id);
  res.json({ ok: true });
}));

// ===================== Staff side =====================

router.get('/sales-orders', allow('view:sales'), wrap(async (req, res) => {
  res.json(await query(ORDER_LIST('')));
}));

router.get('/sales-orders/:id', allow('view:sales'), wrap(async (req, res) => {
  res.json(await loadOrder(Number(req.params.id)));
}));

// Which status may come next for staff
const NEXT = {
  PLACED: ['CONFIRMED', 'REJECTED', 'CANCELLED'],
  CONFIRMED: ['COMPLETED', 'CANCELLED']
};

router.post('/sales-orders/:id/status', allow('edit:sales'), wrap(async (req, res) => {
  const so_id = Number(req.params.id);
  const status = required(req.body.status, 'Status');
  await transaction(async (conn) => {
    const [[o]] = await conn.query('SELECT status FROM sales_order WHERE so_id = ? FOR UPDATE', [so_id]);
    if (!o) throw new HttpError(404, 'Order not found.');
    if (!(NEXT[o.status] || []).includes(status)) {
      throw new HttpError(409, `A ${o.status} order can't become ${status}.`,
        { current: o.status, allowed_next: NEXT[o.status] || [] });
    }
    const [[ships]] = await conn.query(
      `SELECT COUNT(*) AS n,
              SUM(status IN ('RECONCILED', 'PENDING_RECONCILIATION', 'CLOSED')) AS delivered
       FROM shipment WHERE so_id = ?`, [so_id]);
    if (status === 'CANCELLED' && ships.n > 0) {
      throw new HttpError(409, 'This order already has a shipment. Delete the shipment first, or complete the order.');
    }
    if (status === 'COMPLETED' && !ships.delivered) {
      throw new HttpError(409, 'Nothing has been delivered for this order yet.');
    }
    await conn.query('UPDATE sales_order SET status = ? WHERE so_id = ?', [status, so_id]);
  });
  res.json({ ok: true });
}));

// Turn a confirmed order into a shipment: buyer and destination come from the order
router.post('/sales-orders/:id/shipments', allow('edit:shipments'), wrap(async (req, res) => {
  const so_id = Number(req.params.id);
  const shipment_no = required(req.body.shipment_no, 'Shipment number');
  await transaction(async (conn) => {
    const [[o]] = await conn.query(
      'SELECT status, buyer_id, delivery_address FROM sales_order WHERE so_id = ? FOR UPDATE', [so_id]);
    if (!o) throw new HttpError(404, 'Order not found.');
    if (o.status !== 'CONFIRMED') {
      throw new HttpError(409, `Only a CONFIRMED order can be shipped (this one is ${o.status}).`);
    }
    await conn.query(
      "INSERT INTO shipment (shipment_no, buyer_id, destination, status, so_id) VALUES (?, ?, ?, 'DRAFT', ?)",
      [shipment_no, o.buyer_id, o.delivery_address, so_id]);
  });
  res.status(201).json({ shipment_no });
}));

router.delete('/sales-orders/:id', allow('delete:records'), wrap(async (req, res) => {
  const so_id = Number(req.params.id);
  await transaction(async (conn) => {
    const [[o]] = await conn.query('SELECT so_id FROM sales_order WHERE so_id = ? FOR UPDATE', [so_id]);
    if (!o) throw new HttpError(404, 'Order not found.');
    const [[ships]] = await conn.query('SELECT COUNT(*) AS n FROM shipment WHERE so_id = ?', [so_id]);
    if (ships.n) throw new HttpError(409, 'This order has shipments, so it can\'t be deleted.');
    await conn.query('DELETE FROM sales_order WHERE so_id = ?', [so_id]); // lines cascade
  });
  res.json({ ok: true });
}));

module.exports = router;
