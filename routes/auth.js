// Sign up, sign in, sign out, and the guard that protects every other /api route.
// Passwords are hashed with Node's built-in scrypt; sessions live in the user_session table.
const router = require('express').Router();
const crypto = require('crypto');
const { query, transaction } = require('../db');
const { wrap, required, HttpError } = require('../errors');
const { permissionsFor } = require('../permissions');

const COOKIE = 'sid';
const SESSION_DAYS = 7;

// What the browser gets back about the signed-in user
const publicUser = (u) => ({ user_id: u.user_id, name: u.name, role: u.role, email: u.email,
  party_id: u.party_id ?? null, party_name: u.party_name ?? null,
  permissions: permissionsFor(u.role) });

// Every place that loads a user reads the same columns (customers also get their business name)
const USER_COLS = `u.user_id, u.name, u.role, u.email, u.party_id, p.name AS party_name
  FROM users u LEFT JOIN party p ON p.party_id = u.party_id`;

// ---------- password helpers ----------
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(password, salt, 64).toString('hex');
}

function checkPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const expected = Buffer.from(hash, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

// Every account (staff and customers) must use an @seafood.test address
const EMAIL_DOMAIN = '@seafood.test';

function validEmail(value) {
  const email = required(value, 'Email').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email address.');
  if (!email.endsWith(EMAIL_DOMAIN) || email.length === EMAIL_DOMAIN.length) {
    throw new HttpError(400, `Email must end with ${EMAIL_DOMAIN} (for example name${EMAIL_DOMAIN}).`);
  }
  return email;
}

function validPassword(value) {
  const password = String(value ?? '');
  if (password.length < 6) throw new HttpError(400, 'Password must be at least 6 characters.');
  return password;
}

// ---------- cookie helpers ----------
function readToken(req) {
  const header = req.headers.cookie || '';
  const match = header.split(';').map((c) => c.trim()).find((c) => c.startsWith(COOKIE + '='));
  return match ? decodeURIComponent(match.slice(COOKIE.length + 1)) : null;
}

async function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  await query(
    'INSERT INTO user_session (token, user_id, expires_at) VALUES (?, ?, NOW() + INTERVAL ? DAY)',
    [token, userId, SESSION_DAYS]
  );
  res.setHeader('Set-Cookie',
    `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}`);
}

// ---------- routes ----------
router.post('/auth/signup', wrap(async (req, res) => {
  const name = required(req.body.name, 'Name');
  const email = validEmail(req.body.email);
  const password = validPassword(req.body.password);
  const isCustomer = req.body.account_type === 'customer';

  const taken = await query('SELECT 1 FROM users WHERE email = ?', [email]);
  if (taken.length) throw new HttpError(409, 'An account with this email already exists. Sign in instead.');

  let user;
  if (isCustomer) {
    // Customers can start ordering at once: their business becomes a new BUYER party,
    // and every order still has to be confirmed by staff before anything is shipped.
    const business = required(req.body.business_name, 'Business name');
    const phone = req.body.phone ? String(req.body.phone).trim() : null;
    user = await transaction(async (conn) => {
      const [party] = await conn.query('INSERT INTO party (name, phone) VALUES (?, ?)', [business, phone]);
      await conn.query("INSERT INTO party_role (party_id, role) VALUES (?, 'BUYER')", [party.insertId]);
      const [u] = await conn.query(
        "INSERT INTO users (name, role, email, password_hash, party_id) VALUES (?, 'CUSTOMER', ?, ?, ?)",
        [name, email, hashPassword(password), party.insertId]);
      return { user_id: u.insertId, name, role: 'CUSTOMER', email, party_id: party.insertId, party_name: business };
    });
  } else {
    // Staff can't pick their own role: an owner or manager approves them.
    const result = await query(
      "INSERT INTO users (name, role, email, password_hash) VALUES (?, 'PENDING', ?, ?)",
      [name, email, hashPassword(password)]);
    user = { user_id: result.insertId, name, role: 'PENDING', email };
  }
  await startSession(res, user.user_id);
  res.status(201).json(publicUser(user));
}));

router.post('/auth/login', wrap(async (req, res) => {
  const email = required(req.body.email, 'Email').toLowerCase();
  const password = String(req.body.password ?? '');
  const [user] = await query(`SELECT u.password_hash, ${USER_COLS} WHERE u.email = ?`, [email]);
  // Same message for "no such email" and "wrong password", so emails can't be guessed.
  if (!user || !checkPassword(password, user.password_hash)) {
    throw new HttpError(401, 'Wrong email or password.');
  }
  await startSession(res, user.user_id);
  res.json(publicUser(user));
}));

router.post('/auth/logout', wrap(async (req, res) => {
  const token = readToken(req);
  if (token) await query('DELETE FROM user_session WHERE token = ?', [token]);
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
  res.json({ ok: true });
}));

// Guard: every route registered after this needs a valid, unexpired session.
const requireAuth = wrap(async (req, res, next) => {
  const token = readToken(req);
  if (token) {
    const [user] = await query(
      `SELECT ${USER_COLS}
       JOIN user_session s ON s.user_id = u.user_id
       WHERE s.token = ? AND s.expires_at > NOW()`,
      [token]
    );
    if (user) {
      req.user = user;
      return next();
    }
  }
  throw new HttpError(401, 'Please sign in.');
});

router.get('/auth/me', requireAuth, (req, res) => res.json(publicUser(req.user)));

// allow('view:orders', 'edit:shipments') -> passes if the user's role has ANY of them.
// The role is read from the database on every request, so a role change applies at once.
function allow(...perms) {
  return (req, res, next) => {
    const mine = permissionsFor(req.user && req.user.role);
    if (perms.some((p) => mine.includes(p))) return next();
    const msg = req.user && req.user.role === 'PENDING'
      ? 'Your account is waiting for an owner or manager to give you a role.'
      : `Your role (${req.user ? req.user.role : 'none'}) is not allowed to do this.`;
    next(new HttpError(403, msg));
  };
}

module.exports = { router, requireAuth, allow, hashPassword, validEmail, validPassword, EMAIL_DOMAIN };
