// Features 2 and 3: purchase orders, receiving goods into batches, stock
const router = require('express').Router();
const { query, transaction } = require('../db');
const { wrap, required, num, HttpError } = require('../errors');
const { allow } = require('./auth');

// List purchase orders with value, ordered and received totals
router.get('/purchase-orders', allow('view:orders'), wrap(async (req, res) => {
  res.json(await query(
    `SELECT po.po_no, po.order_date, po.status, s.name AS supplier,
            (SELECT SUM(qty * unit_cost) FROM order_line WHERE po_no = po.po_no) AS order_value,
            (SELECT SUM(qty) FROM order_line WHERE po_no = po.po_no) AS ordered_qty,
            (SELECT COALESCE(SUM(accepted_qty + rejected_qty), 0) FROM batch WHERE po_no = po.po_no) AS received_qty
     FROM purchase_order po
     JOIN party s ON s.party_id = po.supplier_id
     ORDER BY po.order_date DESC, po.po_no DESC`
  ));
}));

// One purchase order with its lines and the batches received against it
router.get('/purchase-orders/:po', allow('view:orders'), wrap(async (req, res) => {
  const [order] = await query(
    `SELECT po.*, s.name AS supplier
     FROM purchase_order po JOIN party s ON s.party_id = po.supplier_id
     WHERE po.po_no = ?`, [req.params.po]);
  if (!order) throw new HttpError(404, 'Purchase order not found.');

  const lines = await query(
    `SELECT ol.product_id, p.name AS product, p.unit, ol.qty, ol.unit_cost,
            COALESCE((SELECT SUM(b.accepted_qty + b.rejected_qty) FROM batch b
                      WHERE b.po_no = ol.po_no AND b.product_id = ol.product_id), 0) AS received_qty
     FROM order_line ol JOIN product p ON p.product_id = ol.product_id
     WHERE ol.po_no = ?`, [req.params.po]);

  const batches = await query(
    `SELECT b.batch_code, p.name AS product, w.name AS warehouse,
            b.accepted_qty, b.rejected_qty, b.quantity, b.status
     FROM batch b
     JOIN product p   ON p.product_id = b.product_id
     JOIN warehouse w ON w.warehouse_id = b.warehouse_id
     WHERE b.po_no = ?`, [req.params.po]);

  res.json({ ...order, lines, batches });
}));

// Create a purchase order with its lines (one transaction)
router.post('/purchase-orders', allow('edit:orders'), wrap(async (req, res) => {
  const po_no = required(req.body.po_no, 'PO number');
  const supplier_id = num(req.body.supplier_id, 'Supplier');
  const order_date = required(req.body.order_date, 'Order date');
  const lines = Array.isArray(req.body.lines) ? req.body.lines : [];
  if (lines.length === 0) throw new HttpError(400, 'Add at least one product line.');

  const [isSupplier] = await query(
    "SELECT 1 AS ok FROM party_role WHERE party_id = ? AND role = 'SUPPLIER'", [supplier_id]);
  if (!isSupplier) throw new HttpError(400, 'That party is not a supplier.');

  await transaction(async (conn) => {
    await conn.query(
      "INSERT INTO purchase_order (po_no, supplier_id, order_date, status) VALUES (?, ?, ?, 'SUBMITTED')",
      [po_no, supplier_id, order_date]);
    for (const line of lines) {
      await conn.query(
        'INSERT INTO order_line (po_no, product_id, qty, unit_cost) VALUES (?, ?, ?, ?)',
        [po_no, num(line.product_id, 'Product'), num(line.qty, 'Quantity'),
         num(line.unit_cost, 'Unit cost', { allowZero: true })]);
    }
  });
  res.status(201).json({ po_no });
}));

// Receive goods: creates a batch and updates the order status (one transaction)
router.post('/purchase-orders/:po/receive', allow('receive:orders'), wrap(async (req, res) => {
  const po_no = req.params.po;
  const batch_code = required(req.body.batch_code, 'Batch code');
  const product_id = num(req.body.product_id, 'Product');
  const warehouse_id = num(req.body.warehouse_id, 'Warehouse');
  const accepted = num(req.body.accepted_qty, 'Accepted quantity', { allowZero: true });
  const rejected = num(req.body.rejected_qty || 0, 'Rejected quantity', { allowZero: true });
  if (accepted + rejected <= 0) throw new HttpError(400, 'Received quantity must be more than zero.');

  await transaction(async (conn) => {
    // Lock the order row so two people cannot receive against it at the same time
    const [[order]] = await conn.query(
      'SELECT status FROM purchase_order WHERE po_no = ? FOR UPDATE', [po_no]);
    if (!order) throw new HttpError(404, 'Purchase order not found.');
    if (!['SUBMITTED', 'PARTIALLY_RECEIVED'].includes(order.status)) {
      throw new HttpError(409, `Cannot receive against an order that is ${order.status}.`);
    }

    const [[line]] = await conn.query(
      'SELECT qty FROM order_line WHERE po_no = ? AND product_id = ?', [po_no, product_id]);
    if (!line) throw new HttpError(400, 'This product is not on the order.');

    const [[got]] = await conn.query(
      'SELECT COALESCE(SUM(accepted_qty + rejected_qty), 0) AS q FROM batch WHERE po_no = ? AND product_id = ?',
      [po_no, product_id]);
    const remaining = line.qty - got.q;
    if (accepted + rejected > remaining) {
      throw new HttpError(409, `Only ${remaining} is still expected for this product.`, { remaining });
    }

    // Accepted stock becomes available; rejected stock is recorded but not available
    await conn.query(
      `INSERT INTO batch (batch_code, po_no, product_id, warehouse_id, accepted_qty, rejected_qty, quantity, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [batch_code, po_no, product_id, warehouse_id, accepted, rejected, accepted,
       accepted > 0 ? 'ACTIVE' : 'DEPLETED']);

    // Fully received when every line has been received in full
    const [[totals]] = await conn.query(
      `SELECT SUM(ol.qty) AS ordered,
              (SELECT COALESCE(SUM(accepted_qty + rejected_qty), 0) FROM batch WHERE po_no = ?) AS received
       FROM order_line ol WHERE ol.po_no = ?`, [po_no, po_no]);
    const newStatus = totals.received >= totals.ordered ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
    await conn.query('UPDATE purchase_order SET status = ? WHERE po_no = ?', [newStatus, po_no]);
  });
  res.status(201).json({ batch_code });
}));

// An order can be edited or deleted only before any goods arrive against it
async function mustBeUntouched(conn, po_no, action) {
  const [[order]] = await conn.query('SELECT status FROM purchase_order WHERE po_no = ? FOR UPDATE', [po_no]);
  if (!order) throw new HttpError(404, 'Purchase order not found.');
  const [[got]] = await conn.query('SELECT COUNT(*) AS n FROM batch WHERE po_no = ?', [po_no]);
  if (got.n > 0) throw new HttpError(409, `Goods have already been received on this order, so it can't be ${action}.`);
  return order;
}

// Edit supplier, date and lines (one transaction: lines are replaced as a set)
router.put('/purchase-orders/:po', allow('edit:orders'), wrap(async (req, res) => {
  const po_no = req.params.po;
  const supplier_id = num(req.body.supplier_id, 'Supplier');
  const order_date = required(req.body.order_date, 'Order date');
  const lines = Array.isArray(req.body.lines) ? req.body.lines : [];
  if (lines.length === 0) throw new HttpError(400, 'Add at least one product line.');
  const ids = lines.map((l) => String(l.product_id));
  if (new Set(ids).size !== ids.length) throw new HttpError(400, 'Each product can appear only once on an order.');

  const [isSupplier] = await query(
    "SELECT 1 AS ok FROM party_role WHERE party_id = ? AND role = 'SUPPLIER'", [supplier_id]);
  if (!isSupplier) throw new HttpError(400, 'That party is not a supplier.');

  await transaction(async (conn) => {
    const order = await mustBeUntouched(conn, po_no, 'edited');
    if (order.status !== 'SUBMITTED') throw new HttpError(409, `A ${order.status} order can't be edited.`);
    await conn.query('UPDATE purchase_order SET supplier_id = ?, order_date = ? WHERE po_no = ?',
      [supplier_id, order_date, po_no]);
    await conn.query('DELETE FROM order_line WHERE po_no = ?', [po_no]);
    for (const line of lines) {
      await conn.query(
        'INSERT INTO order_line (po_no, product_id, qty, unit_cost) VALUES (?, ?, ?, ?)',
        [po_no, num(line.product_id, 'Product'), num(line.qty, 'Quantity'),
         num(line.unit_cost, 'Unit cost', { allowZero: true })]);
    }
  });
  res.json({ ok: true });
}));

router.delete('/purchase-orders/:po', allow('delete:records'), wrap(async (req, res) => {
  await transaction(async (conn) => {
    await mustBeUntouched(conn, req.params.po, 'deleted');
    await conn.query('DELETE FROM purchase_order WHERE po_no = ?', [req.params.po]); // lines cascade
  });
  res.json({ ok: true });
}));

// Close or cancel an order
router.post('/purchase-orders/:po/status', allow('edit:orders'), wrap(async (req, res) => {
  const status = required(req.body.status, 'Status');
  if (!['CLOSED', 'CANCELLED'].includes(status)) throw new HttpError(400, 'Status must be CLOSED or CANCELLED.');
  const result = await query('UPDATE purchase_order SET status = ? WHERE po_no = ?', [status, req.params.po]);
  if (result.affectedRows === 0) throw new HttpError(404, 'Purchase order not found.');
  res.json({ ok: true });
}));

// Stock: every batch with product and warehouse
router.get('/batches', allow('view:stock', 'edit:shipments'), wrap(async (req, res) => {
  const activeOnly = req.query.active === '1';
  res.json(await query(
    `SELECT b.batch_code, b.po_no, b.product_id, p.name AS product, p.unit,
            w.name AS warehouse, b.accepted_qty, b.rejected_qty, b.quantity, b.status
     FROM batch b
     JOIN product p   ON p.product_id = b.product_id
     JOIN warehouse w ON w.warehouse_id = b.warehouse_id
     ${activeOnly ? "WHERE b.status = 'ACTIVE' AND b.quantity > 0" : ''}
     ORDER BY b.batch_code`
  ));
}));

module.exports = router;
