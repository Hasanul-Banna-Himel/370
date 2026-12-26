// Entry point: serves the API under /api and the frontend from /public
const express = require('express');
const path = require('path');
require('dotenv').config();
const { pool } = require('./db');
const { errorHandler } = require('./errors');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Sign in / sign up are open; everything else under /api needs a session.
const auth = require('./routes/auth');
app.use('/api', auth.router);
app.use('/api', auth.requireAuth);

app.use('/api', require('./routes/dashboard'));
app.use('/api', require('./routes/master'));
app.use('/api', require('./routes/purchasing'));
app.use('/api', require('./routes/shipments'));
app.use('/api', require('./routes/claims'));
app.use('/api', require('./routes/sales'));

app.use('/api', (req, res) => res.status(404).json({ error: 'No such API route.' }));
app.use(errorHandler);

const PORT = Number(process.env.PORT || 3000);
const server = app.listen(PORT, async () => {
  try {
    await pool.query('SELECT 1');
    console.log(`Connected to MySQL database "${process.env.DB_NAME || 'seafood_supply_chain'}"`);
    try {
      await pool.query('SELECT email, password_hash FROM users LIMIT 1');
      await pool.query('SELECT token FROM user_session LIMIT 1');
    } catch {
      console.error('Sign-in tables are missing. Run database/add_auth.sql (keeps data) or re-run schema.sql + seed.sql.');
    }
    try {
      await pool.query('SELECT so_id FROM sales_order LIMIT 1');
    } catch {
      console.error('Customer order tables are missing. Run database/add_customers.sql (keeps data) or re-run schema.sql + seed.sql.');
    }
  } catch (err) {
    console.error('Could not connect to MySQL:', err.message);
    console.error('Check that MySQL is running and the details in .env are correct.');
  }
  console.log(`Seafood Supply Chain app running at http://localhost:${PORT}`);
});

// A friendly message instead of a stack trace when the port is taken.
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. The app is probably already running in another terminal.`);
    console.error(`Stop it with Ctrl+C there, or set PORT=${PORT + 1} in .env.`);
    process.exit(1);
  }
  throw err;
});
