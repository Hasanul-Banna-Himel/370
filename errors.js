// Small helpers for clear error messages.

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

// Wrap async route handlers so thrown errors reach the error handler.
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

// Turn database errors into messages a user can understand.
function errorHandler(err, req, res, next) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, ...err.extra });
  }
  switch (err.code) {
    case 'ER_DUP_ENTRY':
      return res.status(409).json({ error: 'That ID, number or email already exists.' });
    case 'ER_NO_REFERENCED_ROW_2':
      return res.status(400).json({ error: 'A linked record does not exist (foreign key check failed).' });
    case 'ER_ROW_IS_REFERENCED_2':
      return res.status(409).json({ error: 'This record is still used by other records (orders, shipments, batches, inspections…), so it cannot be deleted.' });
    case 'ER_CHECK_CONSTRAINT_VIOLATED': // MySQL 8
    case 'ER_CONSTRAINT_FAILED':         // MariaDB
      return res.status(400).json({ error: 'A database rule was broken (CHECK constraint). ' + err.sqlMessage });
    case 'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD':
    case 'WARN_DATA_TRUNCATED':
    case 'ER_BAD_NULL_ERROR':
      return res.status(400).json({ error: 'Invalid or missing value: ' + err.sqlMessage });
  }
  // Setup problems: say exactly what to fix instead of a generic server error.
  const setup = {
    ER_ACCESS_DENIED_ERROR: 'The app cannot log in to MySQL. Put your MySQL password in DB_PASSWORD in the .env file, then restart the server.',
    ECONNREFUSED: 'MySQL is not running. Start it (e.g. in XAMPP), then try again.',
    ER_BAD_DB_ERROR: 'The database does not exist yet. Run database/schema.sql and database/seed.sql.',
    ER_NO_SUCH_TABLE: 'A table is missing (sign-in needs user_session). Run database/add_auth.sql, or re-run schema.sql and seed.sql.',
    ER_BAD_FIELD_ERROR: 'The database is older than this code (sign-in needs users.email). Run database/add_auth.sql, or re-run schema.sql and seed.sql.'
  };
  if (setup[err.code]) {
    console.error(err.code + ': ' + err.message);
    return res.status(500).json({ error: setup[err.code] });
  }
  console.error(err);
  res.status(500).json({ error: 'Server error: ' + err.message });
}

// Read a required positive number from a request body.
function num(value, field, { min = 0, allowZero = false } = {}) {
  const n = Number(value);
  if (value === '' || value === null || value === undefined || Number.isNaN(n)) {
    throw new HttpError(400, `${field} must be a number.`);
  }
  if (allowZero ? n < min : n <= min) {
    throw new HttpError(400, `${field} must be ${allowZero ? 'zero or more' : 'greater than zero'}.`);
  }
  return n;
}

function required(value, field) {
  if (value === undefined || value === null || String(value).trim() === '') {
    throw new HttpError(400, `${field} is required.`);
  }
  return String(value).trim();
}

module.exports = { HttpError, wrap, errorHandler, num, required };
