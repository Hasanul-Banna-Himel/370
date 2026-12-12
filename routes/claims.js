// Features 6 and 7: inspections, claims and settlements
const router = require('express').Router();
const { query, transaction } = require('../db');
const { wrap, required, num, HttpError } = require('../errors');
const { allow } = require('./auth');

// ---------- Inspections ----------
router.get('/inspections', allow('view:inspections'), wrap(async (req, res) => {
  res.json(await query(
    `SELECT i.inspection_id, i.shipment_no, i.result, i.photo_url, i.inspected_at, u.name AS inspector
     FROM inspection i JOIN users u ON u.user_id = i.conducted_by
     ORDER BY i.inspected_at DESC`
  ));
}));

router.post('/inspections', allow('edit:inspections'), wrap(async (req, res) => {
  const shipment_no = required(req.body.shipment_no, 'Shipment');
  const conducted_by = req.user.user_id; // the signed-in person is the inspector
  const result = required(req.body.result, 'Result');
  const photo_url = req.body.photo_url ? String(req.body.photo_url).trim() : null;
  if (photo_url && !/^https?:\/\//i.test(photo_url)) {
    throw new HttpError(400, 'Photo link must start with http:// or https://');
  }
  const r = await query(
    'INSERT INTO inspection (shipment_no, conducted_by, result, photo_url) VALUES (?, ?, ?, ?)',
    [shipment_no, conducted_by, result, photo_url]);
  res.status(201).json({ inspection_id: r.insertId });
}));

router.put('/inspections/:id', allow('edit:inspections'), wrap(async (req, res) => {
  const result = required(req.body.result, 'Result');
  const photo_url = req.body.photo_url ? String(req.body.photo_url).trim() : null;
  if (photo_url && !/^https?:\/\//i.test(photo_url)) {
    throw new HttpError(400, 'Photo link must start with http:// or https://');
  }
  const r = await query('UPDATE inspection SET result = ?, photo_url = ? WHERE inspection_id = ?',
    [result, photo_url, req.params.id]);
  if (!r.affectedRows) throw new HttpError(404, 'Inspection not found.');
  res.json({ ok: true });
}));

router.delete('/inspections/:id', allow('delete:records'), wrap(async (req, res) => {
  const r = await query('DELETE FROM inspection WHERE inspection_id = ?', [req.params.id]);
  if (!r.affectedRows) throw new HttpError(404, 'Inspection not found.');
  res.json({ ok: true });
}));

// ---------- Claims ----------
const CLAIM_NEXT = {
  OPEN: ['UNDER_REVIEW', 'REJECTED'],
  UNDER_REVIEW: ['RESOLVED', 'REJECTED'],
  RESOLVED: ['SETTLED'],
  REJECTED: [],
  SETTLED: []
};

router.get('/claims', allow('view:claims'), wrap(async (req, res) => {
  res.json(await query(
    `SELECT c.claim_id, c.shipment_no, c.claim_type, c.disputed_qty, c.status,
            b.name AS buyer, st.amount, st.settled_on
     FROM claim c
     JOIN shipment s ON s.shipment_no = c.shipment_no
     JOIN party b    ON b.party_id = s.buyer_id
     LEFT JOIN settlement st ON st.claim_id = c.claim_id
     ORDER BY c.claim_id DESC`
  ));
}));

router.post('/claims', allow('edit:claims'), wrap(async (req, res) => {
  const shipment_no = required(req.body.shipment_no, 'Shipment');
  const claim_type = required(req.body.claim_type, 'Claim type');
  const disputed_qty = num(req.body.disputed_qty, 'Disputed quantity');

  const [ship] = await query('SELECT status, sent_qty FROM shipment WHERE shipment_no = ?', [shipment_no]);
  if (!ship) throw new HttpError(404, 'Shipment not found.');
  if (!ship.sent_qty) throw new HttpError(409, 'A claim can only be raised after the shipment is dispatched.');
  if (disputed_qty > ship.sent_qty) throw new HttpError(400, 'Disputed quantity cannot be more than was sent.');

  const r = await query(
    "INSERT INTO claim (shipment_no, claim_type, disputed_qty, status) VALUES (?, ?, ?, 'OPEN')",
    [shipment_no, claim_type, disputed_qty]);
  res.status(201).json({ claim_id: r.insertId });
}));

router.post('/claims/:id/status', allow('review:claims'), wrap(async (req, res) => {
  const status = required(req.body.status, 'Status');
  const [claim] = await query('SELECT status FROM claim WHERE claim_id = ?', [req.params.id]);
  if (!claim) throw new HttpError(404, 'Claim not found.');
  if (status === 'SETTLED') throw new HttpError(400, 'Use "Settle" to record a settlement.');
  if (!CLAIM_NEXT[claim.status].includes(status)) {
    throw new HttpError(409, `A ${claim.status} claim cannot move to ${status}.`,
      { allowed_next: CLAIM_NEXT[claim.status] });
  }
  await query('UPDATE claim SET status = ? WHERE claim_id = ?', [status, req.params.id]);
  res.json({ ok: true });
}));

// Settle: insert the settlement and mark the claim SETTLED in one transaction
router.post('/claims/:id/settle', allow('settle:claims'), wrap(async (req, res) => {
  const amount = num(req.body.amount, 'Amount', { allowZero: true });
  const settled_on = required(req.body.settled_on, 'Settlement date');
  await transaction(async (conn) => {
    const [[claim]] = await conn.query('SELECT status FROM claim WHERE claim_id = ? FOR UPDATE', [req.params.id]);
    if (!claim) throw new HttpError(404, 'Claim not found.');
    if (claim.status !== 'RESOLVED') {
      throw new HttpError(409, `Only a RESOLVED claim can be settled (this one is ${claim.status}).`);
    }
    await conn.query('INSERT INTO settlement (claim_id, amount, settled_on) VALUES (?, ?, ?)',
      [req.params.id, amount, settled_on]);
    await conn.query("UPDATE claim SET status = 'SETTLED' WHERE claim_id = ?", [req.params.id]);
  });
  res.json({ ok: true });
}));

// Type and quantity can be corrected while the claim is still OPEN
router.put('/claims/:id', allow('edit:claims'), wrap(async (req, res) => {
  const claim_type = required(req.body.claim_type, 'Claim type');
  const disputed_qty = num(req.body.disputed_qty, 'Disputed quantity');
  const [claim] = await query(
    `SELECT c.status, s.sent_qty FROM claim c JOIN shipment s ON s.shipment_no = c.shipment_no
     WHERE c.claim_id = ?`, [req.params.id]);
  if (!claim) throw new HttpError(404, 'Claim not found.');
  if (claim.status !== 'OPEN') throw new HttpError(409, `Only an OPEN claim can be edited (this one is ${claim.status}).`);
  if (disputed_qty > claim.sent_qty) throw new HttpError(400, 'Disputed quantity cannot be more than was sent.');
  await query('UPDATE claim SET claim_type = ?, disputed_qty = ? WHERE claim_id = ?',
    [claim_type, disputed_qty, req.params.id]);
  res.json({ ok: true });
}));

// Settled or in-progress claims are part of the money trail, so only OPEN or REJECTED ones can go
router.delete('/claims/:id', allow('delete:records'), wrap(async (req, res) => {
  const [claim] = await query('SELECT status FROM claim WHERE claim_id = ?', [req.params.id]);
  if (!claim) throw new HttpError(404, 'Claim not found.');
  if (!['OPEN', 'REJECTED'].includes(claim.status)) {
    throw new HttpError(409, `A ${claim.status} claim can't be deleted. Only OPEN or REJECTED claims can.`);
  }
  await query('DELETE FROM claim WHERE claim_id = ?', [req.params.id]);
  res.json({ ok: true });
}));

module.exports = router;
