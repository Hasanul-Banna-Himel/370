// Features 4 and 5: shipments, stock allocation, dispatch and receipt (handover)
const router = require('express').Router();
const { query, transaction } = require('../db');
const { wrap, required, num, HttpError } = require('../errors');
const { allow } = require('./auth');

// Which status may come next, so the API can explain an invalid step
const NEXT = {
  DRAFT: ['ALLOCATED'],
  ALLOCATED: ['ALLOCATED', 'DISPATCHED'],
  DISPATCHED: ['RECONCILED', 'PENDING_RECONCILIATION'],
  PENDING_RECONCILIATION: ['RECONCILED', 'CLOSED'],
  RECONCILED: ['CLOSED'],
  CLOSED: []
};
function mustBe(current, allowed, action) {
  if (!allowed.includes(current)) {
    throw new HttpError(409, `Cannot ${action} a shipment that is ${current}.`,
      { current, allowed_next: NEXT[current] || [] });
  }
}

router.get('/shipments', allow('view:shipments', 'edit:claims'), wrap(async (req, res) => {
  res.json(await query(
    `SELECT s.shipment_no, s.destination, s.status, b.name AS buyer,
            (SELECT COALESCE(SUM(allocated_qty), 0) FROM shipment_batch WHERE shipment_no = s.shipment_no) AS allocated_qty,
            s.sent_qty, s.received_qty, ss.shortage_qty
     FROM shipment s
     JOIN party b ON b.party_id = s.buyer_id
     LEFT JOIN shipment_shortage ss ON ss.shipment_no = s.shipment_no
     ORDER BY s.shipment_no DESC`
  ));
}));

router.get('/shipments/:no', allow('view:shipments'), wrap(async (req, res) => {
  const no = req.params.no;
  const [shipment] = await query(
    `SELECT s.*, b.name AS buyer, d.name AS dispatched_by_name, r.name AS received_by_name,
            ss.shortage_qty
     FROM shipment s
     JOIN party b ON b.party_id = s.buyer_id
     LEFT JOIN users d ON d.user_id = s.dispatched_by
     LEFT JOIN users r ON r.user_id = s.received_by
     LEFT JOIN shipment_shortage ss ON ss.shipment_no = s.shipment_no
     WHERE s.shipment_no = ?`, [no]);
  if (!shipment) throw new HttpError(404, 'Shipment not found.');

  const allocations = await query(
    `SELECT sb.batch_code, p.name AS product, p.unit, sb.allocated_qty
     FROM shipment_batch sb
     JOIN batch bt  ON bt.batch_code = sb.batch_code
     JOIN product p ON p.product_id = bt.product_id
     WHERE sb.shipment_no = ?`, [no]);
  const inspections = await query(
    `SELECT i.inspection_id, i.result, i.photo_url, i.inspected_at, u.name AS inspector
     FROM inspection i JOIN users u ON u.user_id = i.conducted_by
     WHERE i.shipment_no = ? ORDER BY i.inspected_at DESC`, [no]);
  const claims = await query(
    `SELECT c.claim_id, c.claim_type, c.disputed_qty, c.status, st.amount, st.settled_on
     FROM claim c LEFT JOIN settlement st ON st.claim_id = c.claim_id
     WHERE c.shipment_no = ?`, [no]);

  // Only show what this role may see
  const { permissionsFor } = require('../permissions');
  const perms = permissionsFor(req.user.role);
  res.json({ ...shipment, allocations,
    inspections: perms.includes('view:inspections') ? inspections : null,
    claims: perms.includes('view:claims') ? claims : null });
}));

router.post('/shipments', allow('edit:shipments'), wrap(async (req, res) => {
  const shipment_no = required(req.body.shipment_no, 'Shipment number');
  const buyer_id = num(req.body.buyer_id, 'Buyer');
  const destination = required(req.body.destination, 'Destination');
  const [isBuyer] = await query(
    "SELECT 1 AS ok FROM party_role WHERE party_id = ? AND role = 'BUYER'", [buyer_id]);
  if (!isBuyer) throw new HttpError(400, 'That party is not a buyer.');
  await query(
    "INSERT INTO shipment (shipment_no, buyer_id, destination, status) VALUES (?, ?, ?, 'DRAFT')",
    [shipment_no, buyer_id, destination]);
  res.status(201).json({ shipment_no });
}));

// Allocate stock from a batch. Row locks (FOR UPDATE) stop two users from
// taking the same stock: the second one waits, then sees the reduced quantity.
router.post('/shipments/:no/allocate', allow('edit:shipments'), wrap(async (req, res) => {
  const no = req.params.no;
  const batch_code = required(req.body.batch_code, 'Batch');
  const qty = num(req.body.qty, 'Quantity');

  await transaction(async (conn) => {
    const [[ship]] = await conn.query('SELECT status FROM shipment WHERE shipment_no = ? FOR UPDATE', [no]);
    if (!ship) throw new HttpError(404, 'Shipment not found.');
    mustBe(ship.status, ['DRAFT', 'ALLOCATED'], 'allocate stock to');

    const [[batch]] = await conn.query(
      'SELECT quantity, status FROM batch WHERE batch_code = ? FOR UPDATE', [batch_code]);
    if (!batch) throw new HttpError(404, 'Batch not found.');
    if (batch.status !== 'ACTIVE' || batch.quantity < qty) {
      throw new HttpError(409, `Not enough stock. Only ${batch.quantity} available in ${batch_code}.`,
        { available: batch.quantity });
    }

    await conn.query(
      `INSERT INTO shipment_batch (shipment_no, batch_code, allocated_qty) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE allocated_qty = allocated_qty + VALUES(allocated_qty)`,
      [no, batch_code, qty]);
    await conn.query(
      `UPDATE batch SET quantity = quantity - ?,
              status = IF(quantity = 0, 'DEPLETED', status)
       WHERE batch_code = ?`, [qty, batch_code]);
    await conn.query("UPDATE shipment SET status = 'ALLOCATED' WHERE shipment_no = ?", [no]);
  });
  res.json({ ok: true });
}));

// Sender's side of the handover
router.post('/shipments/:no/dispatch', allow('dispatch:shipments'), wrap(async (req, res) => {
  const no = req.params.no;
  const user_id = req.user.user_id; // the signed-in person is the dispatcher

  await transaction(async (conn) => {
    const [[ship]] = await conn.query('SELECT status FROM shipment WHERE shipment_no = ? FOR UPDATE', [no]);
    if (!ship) throw new HttpError(404, 'Shipment not found.');
    mustBe(ship.status, ['ALLOCATED'], 'dispatch');

    const [[alloc]] = await conn.query(
      'SELECT COALESCE(SUM(allocated_qty), 0) AS q FROM shipment_batch WHERE shipment_no = ?', [no]);
    const sent = req.body.sent_qty ? num(req.body.sent_qty, 'Sent quantity') : alloc.q;
    if (sent > alloc.q) throw new HttpError(400, `Cannot send more than the ${alloc.q} allocated.`);

    await conn.query(
      `UPDATE shipment SET dispatched_by = ?, sent_qty = ?, sent_at = NOW(), status = 'DISPATCHED'
       WHERE shipment_no = ?`, [user_id, sent, no]);
  });
  res.json({ ok: true });
}));

// Receiver's side of the handover. Stored in separate columns, so it never
// overwrites what the sender recorded. CHECK constraints block a negative
// shortage and the same person confirming both sides.
// Shared by staff receivers and by customers confirming their own delivery.
// onlyBuyer: a customer may only confirm shipments addressed to their own party.
async function recordReceipt(no, user_id, receivedQty, onlyBuyer = null) {
  const received = num(receivedQty, 'Received quantity', { allowZero: true });
  await transaction(async (conn) => {
    const [[ship]] = await conn.query(
      'SELECT status, sent_qty, dispatched_by, buyer_id FROM shipment WHERE shipment_no = ? FOR UPDATE', [no]);
    // Same "not found" for someone else's shipment, so customers can't probe other buyers' numbers
    if (!ship || (onlyBuyer !== null && ship.buyer_id !== onlyBuyer)) throw new HttpError(404, 'Shipment not found.');
    mustBe(ship.status, ['DISPATCHED'], 'confirm receipt of');
    if (received > ship.sent_qty) {
      throw new HttpError(400, `Received (${received}) cannot be more than sent (${ship.sent_qty}). ` +
        'Rule: sent = received + shortage.');
    }
    if (user_id === ship.dispatched_by) {
      throw new HttpError(400, 'You dispatched this shipment, so someone else must confirm receipt.');
    }
    const status = received === ship.sent_qty ? 'RECONCILED' : 'PENDING_RECONCILIATION';
    await conn.query(
      'UPDATE shipment SET received_by = ?, received_qty = ?, status = ? WHERE shipment_no = ?',
      [user_id, received, status, no]);
  });
}

router.post('/shipments/:no/receive', allow('receive:shipments'), wrap(async (req, res) => {
  // the signed-in person is the receiver
  await recordReceipt(req.params.no, req.user.user_id, req.body.received_qty);
  res.json({ ok: true });
}));

router.post('/shipments/:no/close', allow('edit:shipments'), wrap(async (req, res) => {
  const [ship] = await query('SELECT status FROM shipment WHERE shipment_no = ?', [req.params.no]);
  if (!ship) throw new HttpError(404, 'Shipment not found.');
  mustBe(ship.status, ['RECONCILED', 'PENDING_RECONCILIATION'], 'close');
  await query("UPDATE shipment SET status = 'CLOSED' WHERE shipment_no = ?", [req.params.no]);
  res.json({ ok: true });
}));

// Buyer and destination can change until the goods leave
router.put('/shipments/:no', allow('edit:shipments'), wrap(async (req, res) => {
  const buyer_id = num(req.body.buyer_id, 'Buyer');
  const destination = required(req.body.destination, 'Destination');
  const [ship] = await query('SELECT status, buyer_id, so_id FROM shipment WHERE shipment_no = ?', [req.params.no]);
  if (!ship) throw new HttpError(404, 'Shipment not found.');
  if (!['DRAFT', 'ALLOCATED'].includes(ship.status)) {
    throw new HttpError(409, `This shipment is already ${ship.status}, so it can't be edited.`);
  }
  if (ship.so_id && buyer_id !== ship.buyer_id) {
    throw new HttpError(409, `This shipment fills customer order SO-${ship.so_id}, so its buyer can't change.`);
  }
  const [isBuyer] = await query(
    "SELECT 1 AS ok FROM party_role WHERE party_id = ? AND role = 'BUYER'", [buyer_id]);
  if (!isBuyer) throw new HttpError(400, 'That party is not a buyer.');
  await query('UPDATE shipment SET buyer_id = ?, destination = ? WHERE shipment_no = ?',
    [buyer_id, destination, req.params.no]);
  res.json({ ok: true });
}));

// Put allocated stock back into its batches (used by "remove allocation" and "delete shipment")
async function releaseStock(conn, no, batchCode = null) {
  const [allocs] = await conn.query(
    `SELECT batch_code, allocated_qty FROM shipment_batch
     WHERE shipment_no = ? ${batchCode ? 'AND batch_code = ?' : ''} FOR UPDATE`,
    batchCode ? [no, batchCode] : [no]);
  for (const a of allocs) {
    await conn.query(
      "UPDATE batch SET quantity = quantity + ?, status = IF(status = 'DEPLETED', 'ACTIVE', status) WHERE batch_code = ?",
      [a.allocated_qty, a.batch_code]);
  }
  await conn.query(
    `DELETE FROM shipment_batch WHERE shipment_no = ? ${batchCode ? 'AND batch_code = ?' : ''}`,
    batchCode ? [no, batchCode] : [no]);
  return allocs.length;
}

// Undo one allocation before dispatch; the stock goes back to the batch
router.delete('/shipments/:no/allocations/:batch', allow('edit:shipments'), wrap(async (req, res) => {
  const no = req.params.no;
  await transaction(async (conn) => {
    const [[ship]] = await conn.query('SELECT status FROM shipment WHERE shipment_no = ? FOR UPDATE', [no]);
    if (!ship) throw new HttpError(404, 'Shipment not found.');
    if (ship.status !== 'ALLOCATED') {
      throw new HttpError(409, `Stock can only be removed before dispatch (this shipment is ${ship.status}).`);
    }
    if (!(await releaseStock(conn, no, req.params.batch))) throw new HttpError(404, 'That batch is not on this shipment.');
    const [[left]] = await conn.query('SELECT COUNT(*) AS n FROM shipment_batch WHERE shipment_no = ?', [no]);
    if (!left.n) await conn.query("UPDATE shipment SET status = 'DRAFT' WHERE shipment_no = ?", [no]);
  });
  res.json({ ok: true });
}));

// Delete a shipment that hasn't left yet; any allocated stock is returned
router.delete('/shipments/:no', allow('delete:records'), wrap(async (req, res) => {
  const no = req.params.no;
  await transaction(async (conn) => {
    const [[ship]] = await conn.query('SELECT status FROM shipment WHERE shipment_no = ? FOR UPDATE', [no]);
    if (!ship) throw new HttpError(404, 'Shipment not found.');
    if (!['DRAFT', 'ALLOCATED'].includes(ship.status)) {
      throw new HttpError(409, `This shipment is already ${ship.status}, so it can't be deleted.`);
    }
    await releaseStock(conn, no);
    await conn.query('DELETE FROM shipment WHERE shipment_no = ?', [no]);
  });
  res.json({ ok: true });
}));

module.exports = router;
module.exports.recordReceipt = recordReceipt;
