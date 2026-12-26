// Feature 1: master data (parties, users, products, warehouses)
const router = require('express').Router();
const { query, transaction } = require('../db');
const { wrap, required, HttpError } = require('../errors');
const { allow } = require('./auth');

const ROLES = ['SUPPLIER', 'BUYER', 'TRANSPORTER'];
const { STAFF_ROLES: USER_ROLES } = require('../permissions');

// Only an owner may create owners or change an owner's account.
function checkRoleChange(actor, targetRole, newRole) {
  if (!USER_ROLES.includes(newRole)) throw new HttpError(400, 'Unknown role.');
  if ((newRole === 'OWNER' || targetRole === 'OWNER') && actor.role !== 'OWNER') {
    throw new HttpError(403, 'Only an owner can give or change the Owner role.');
  }
}

// ---------- Parties ----------
router.get('/parties', allow('view:parties', 'edit:orders', 'edit:shipments'), wrap(async (req, res) => {
  const { role } = req.query; // optional filter, e.g. ?role=SUPPLIER
  const rows = await query(
    `SELECT p.party_id, p.name, p.phone,
            GROUP_CONCAT(r.role ORDER BY r.role) AS roles
     FROM party p
     LEFT JOIN party_role r ON r.party_id = p.party_id
     ${role ? 'WHERE p.party_id IN (SELECT party_id FROM party_role WHERE role = ?)' : ''}
     GROUP BY p.party_id, p.name, p.phone
     ORDER BY p.name`,
    role ? [role] : []
  );
  res.json(rows.map((r) => ({ ...r, roles: r.roles ? r.roles.split(',') : [] })));
}));

router.post('/parties', allow('edit:parties'), wrap(async (req, res) => {
  const name = required(req.body.name, 'Name');
  const phone = req.body.phone || null;
  const roles = Array.isArray(req.body.roles) ? req.body.roles : [];
  if (roles.length === 0) throw new HttpError(400, 'Pick at least one role.');
  if (roles.some((r) => !ROLES.includes(r))) throw new HttpError(400, 'Unknown role.');

  // Insert the party and its roles together, so we never get a party with no roles.
  const id = await transaction(async (conn) => {
    const [result] = await conn.query('INSERT INTO party (name, phone) VALUES (?, ?)', [name, phone]);
    for (const role of roles) {
      await conn.query('INSERT INTO party_role (party_id, role) VALUES (?, ?)', [result.insertId, role]);
    }
    return result.insertId;
  });
  res.status(201).json({ party_id: id });
}));

router.put('/parties/:id', allow('edit:parties'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const name = required(req.body.name, 'Name');
  const phone = req.body.phone || null;
  const roles = Array.isArray(req.body.roles) ? req.body.roles : [];
  if (roles.length === 0) throw new HttpError(400, 'Pick at least one role.');
  if (roles.some((r) => !ROLES.includes(r))) throw new HttpError(400, 'Unknown role.');

  await transaction(async (conn) => {
    const [[party]] = await conn.query('SELECT party_id FROM party WHERE party_id = ? FOR UPDATE', [id]);
    if (!party) throw new HttpError(404, 'Party not found.');
    // Don't remove a role the party's existing records depend on
    const [[use]] = await conn.query(
      `SELECT (SELECT COUNT(*) FROM purchase_order WHERE supplier_id = ?) AS orders,
              (SELECT COUNT(*) FROM shipment WHERE buyer_id = ?) AS shipments,
              (SELECT COUNT(*) FROM sales_order WHERE buyer_id = ?) AS sales,
              (SELECT COUNT(*) FROM users WHERE party_id = ?) AS logins`, [id, id, id, id]);
    if (use.orders && !roles.includes('SUPPLIER')) {
      throw new HttpError(409, `This party has ${use.orders} purchase order(s), so it must stay a supplier.`);
    }
    if (use.shipments && !roles.includes('BUYER')) {
      throw new HttpError(409, `This party has ${use.shipments} shipment(s), so it must stay a buyer.`);
    }
    if ((use.sales || use.logins) && !roles.includes('BUYER')) {
      throw new HttpError(409, 'This party has customer orders or a customer login, so it must stay a buyer.');
    }
    await conn.query('UPDATE party SET name = ?, phone = ? WHERE party_id = ?', [name, phone, id]);
    await conn.query('DELETE FROM party_role WHERE party_id = ?', [id]);
    for (const role of roles) {
      await conn.query('INSERT INTO party_role (party_id, role) VALUES (?, ?)', [id, role]);
    }
  });
  res.json({ ok: true });
}));

// Foreign keys refuse the delete if the party has orders or shipments (shown as a clear message)
router.delete('/parties/:id', allow('delete:records'), wrap(async (req, res) => {
  const r = await query('DELETE FROM party WHERE party_id = ?', [req.params.id]);
  if (!r.affectedRows) throw new HttpError(404, 'Party not found.');
  res.json({ ok: true });
}));

// ---------- Users ----------
router.get('/users', allow('manage:users'), wrap(async (req, res) => {
  res.json(await query(
    `SELECT u.user_id, u.name, u.role, u.email, u.party_id, p.name AS party_name
     FROM users u LEFT JOIN party p ON p.party_id = u.party_id ORDER BY u.user_id`));
}));

router.post('/users', allow('manage:users'), wrap(async (req, res) => {
  const name = required(req.body.name, 'Name');
  const role = required(req.body.role, 'Role');
  checkRoleChange(req.user, null, role);
  // Email + password are optional: without them the user exists but cannot sign in.
  let email = null, hash = null;
  if (req.body.email || req.body.password) {
    const { validEmail, validPassword, hashPassword } = require('./auth');
    email = validEmail(req.body.email);
    hash = hashPassword(validPassword(req.body.password));
  }
  const result = await query('INSERT INTO users (name, role, email, password_hash) VALUES (?, ?, ?, ?)',
    [name, role, email, hash]);
  res.status(201).json({ user_id: result.insertId });
}));

// Edit name, sign-in email, and optionally set a new password
router.put('/users/:id', allow('manage:users'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const name = required(req.body.name, 'Name');
  const [target] = await query('SELECT role, email FROM users WHERE user_id = ?', [id]);
  if (!target) throw new HttpError(404, 'User not found.');
  if (target.role === 'OWNER' && req.user.role !== 'OWNER') {
    throw new HttpError(403, 'Only an owner can edit an owner account.');
  }
  const { validEmail, validPassword, hashPassword } = require('./auth');
  // An address made before the @seafood.test rule may be kept as it is; a new one must follow the rule
  const typed = req.body.email ? String(req.body.email).trim().toLowerCase() : '';
  const email = !typed ? null : typed === target.email ? target.email : validEmail(typed);
  if (req.body.password && !email) throw new HttpError(400, 'Add an email so this user can sign in with the password.');
  if (req.body.password) {
    await query('UPDATE users SET name = ?, email = ?, password_hash = ? WHERE user_id = ?',
      [name, email, hashPassword(validPassword(req.body.password)), id]);
  } else {
    // No email = no login: clear the password too
    await query(`UPDATE users SET name = ?, email = ?, password_hash = IF(? IS NULL, NULL, password_hash)
                 WHERE user_id = ?`, [name, email, email, id]);
  }
  if (!email) await query('DELETE FROM user_session WHERE user_id = ?', [id]);
  res.json({ ok: true });
}));

router.delete('/users/:id', allow('manage:users'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.user_id) throw new HttpError(400, "You can't delete your own account.");
  const [target] = await query('SELECT role FROM users WHERE user_id = ?', [id]);
  if (!target) throw new HttpError(404, 'User not found.');
  if (target.role === 'OWNER' && req.user.role !== 'OWNER') {
    throw new HttpError(403, 'Only an owner can delete an owner account.');
  }
  // Refused by foreign keys if they dispatched, received or inspected anything
  await query('DELETE FROM users WHERE user_id = ?', [id]);
  res.json({ ok: true });
}));

// Change someone's role (this is also how a new sign-up gets approved)
router.post('/users/:id/role', allow('manage:users'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const role = required(req.body.role, 'Role');
  if (id === req.user.user_id) throw new HttpError(400, "You can't change your own role.");
  const [target] = await query('SELECT role FROM users WHERE user_id = ?', [id]);
  if (!target) throw new HttpError(404, 'User not found.');
  if (target.role === 'CUSTOMER') throw new HttpError(400, "A customer login can't be given a staff role.");
  checkRoleChange(req.user, target.role, role);
  await query('UPDATE users SET role = ? WHERE user_id = ?', [role, id]);
  res.json({ ok: true });
}));

// ---------- Products ----------
// Selling price is optional: empty means "not for sale to customers"
function salePrice(v) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = Number(v);
  if (Number.isNaN(n) || n < 0) throw new HttpError(400, 'Sale price must be zero or more.');
  return n;
}

router.get('/products', allow('view:catalog', 'edit:orders'), wrap(async (req, res) => {
  res.json(await query(
    `SELECT p.product_id, p.name, p.unit, p.sale_price,
            COALESCE(SUM(CASE WHEN b.status = 'ACTIVE' THEN b.quantity END), 0) AS stock
     FROM product p
     LEFT JOIN batch b ON b.product_id = p.product_id
     GROUP BY p.product_id, p.name, p.unit, p.sale_price
     ORDER BY p.name`
  ));
}));

router.post('/products', allow('edit:catalog'), wrap(async (req, res) => {
  const name = required(req.body.name, 'Name');
  const unit = required(req.body.unit || 'KG', 'Unit');
  const result = await query('INSERT INTO product (name, unit, sale_price) VALUES (?, ?, ?)',
    [name, unit, salePrice(req.body.sale_price)]);
  res.status(201).json({ product_id: result.insertId });
}));

router.put('/products/:id', allow('edit:catalog'), wrap(async (req, res) => {
  const name = required(req.body.name, 'Name');
  const unit = required(req.body.unit || 'KG', 'Unit');
  const r = await query('UPDATE product SET name = ?, unit = ?, sale_price = ? WHERE product_id = ?',
    [name, unit, salePrice(req.body.sale_price), req.params.id]);
  if (!r.affectedRows) throw new HttpError(404, 'Product not found.');
  res.json({ ok: true });
}));

router.delete('/products/:id', allow('delete:records'), wrap(async (req, res) => {
  const r = await query('DELETE FROM product WHERE product_id = ?', [req.params.id]);
  if (!r.affectedRows) throw new HttpError(404, 'Product not found.');
  res.json({ ok: true });
}));

// ---------- Warehouses ----------
router.get('/warehouses', allow('view:catalog', 'receive:orders'), wrap(async (req, res) => {
  res.json(await query(
    `SELECT w.warehouse_id, w.name, w.address, COUNT(b.batch_code) AS batches
     FROM warehouse w
     LEFT JOIN batch b ON b.warehouse_id = w.warehouse_id AND b.status = 'ACTIVE'
     GROUP BY w.warehouse_id, w.name, w.address
     ORDER BY w.name`
  ));
}));

router.post('/warehouses', allow('edit:catalog'), wrap(async (req, res) => {
  const name = required(req.body.name, 'Name');
  const address = req.body.address || null;
  const result = await query('INSERT INTO warehouse (name, address) VALUES (?, ?)', [name, address]);
  res.status(201).json({ warehouse_id: result.insertId });
}));

router.put('/warehouses/:id', allow('edit:catalog'), wrap(async (req, res) => {
  const name = required(req.body.name, 'Name');
  const address = req.body.address || null;
  const r = await query('UPDATE warehouse SET name = ?, address = ? WHERE warehouse_id = ?', [name, address, req.params.id]);
  if (!r.affectedRows) throw new HttpError(404, 'Warehouse not found.');
  res.json({ ok: true });
}));

router.delete('/warehouses/:id', allow('delete:records'), wrap(async (req, res) => {
  const r = await query('DELETE FROM warehouse WHERE warehouse_id = ?', [req.params.id]);
  if (!r.affectedRows) throw new HttpError(404, 'Warehouse not found.');
  res.json({ ok: true });
}));

module.exports = router;
