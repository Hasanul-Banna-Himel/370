// Role-based access: which role may see and do what.
// The server checks these on every request; the browser uses the same list
// only to hide menus and buttons a user can't use.

const ALL = [
  'view:dashboard',
  'view:parties', 'edit:parties',
  'view:catalog', 'edit:catalog',
  'manage:users',
  'view:orders', 'edit:orders', 'receive:orders',
  'view:stock',
  'view:shipments', 'edit:shipments', 'dispatch:shipments', 'receive:shipments',
  'view:inspections', 'edit:inspections',
  'view:claims', 'edit:claims', 'review:claims', 'settle:claims',
  'delete:records'   // deleting anything: owners and managers only
];

const ROLE_PERMISSIONS = {
  OWNER: ALL,
  MANAGER: ALL,
  // Office clerk: suppliers, buyers, products, purchase orders, receiving goods in
  CLERK: ['view:dashboard', 'view:parties', 'edit:parties', 'view:catalog', 'edit:catalog',
    'view:orders', 'edit:orders', 'receive:orders', 'view:stock'],
  // Sends goods out: creates shipments, allocates stock, dispatches
  DISPATCHER: ['view:dashboard', 'view:stock',
    'view:shipments', 'edit:shipments', 'dispatch:shipments'],
  // At the buyer's end: counts what arrived
  RECEIVER: ['view:dashboard', 'view:shipments', 'receive:shipments', 'view:inspections'],
  // Checks condition, records evidence, can raise a claim
  INSPECTOR: ['view:dashboard', 'view:shipments', 'view:inspections', 'edit:inspections',
    'view:claims', 'edit:claims'],
  // Money: sees orders and shipments, reviews and settles claims
  FINANCE: ['view:dashboard', 'view:orders', 'view:shipments', 'view:inspections',
    'view:claims', 'edit:claims', 'review:claims', 'settle:claims'],
  // Signed up but not approved yet: can't see anything until an owner/manager gives a role
  PENDING: []
};

const STAFF_ROLES = ['OWNER', 'MANAGER', 'CLERK', 'DISPATCHER', 'RECEIVER', 'INSPECTOR', 'FINANCE'];

function permissionsFor(role) {
  return ROLE_PERMISSIONS[role] || [];
}

module.exports = { ROLE_PERMISSIONS, STAFF_ROLES, permissionsFor };
