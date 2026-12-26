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
  'view:sales', 'edit:sales',   
  'delete:records'   
];

const ROLE_PERMISSIONS = {
  OWNER: ALL,
  MANAGER: ALL,
  
  CLERK: ['view:dashboard', 'view:parties', 'edit:parties', 'view:catalog', 'edit:catalog',
    'view:orders', 'edit:orders', 'receive:orders', 'view:stock', 'view:sales', 'edit:sales'],
  
  DISPATCHER: ['view:dashboard', 'view:stock', 'view:sales',
    'view:shipments', 'edit:shipments', 'dispatch:shipments'],
  
  RECEIVER: ['view:dashboard', 'view:shipments', 'receive:shipments', 'view:inspections'],
  
  INSPECTOR: ['view:dashboard', 'view:shipments', 'view:inspections', 'edit:inspections',
    'view:claims', 'edit:claims'],
  
  FINANCE: ['view:dashboard', 'view:orders', 'view:sales', 'view:shipments', 'view:inspections',
    'view:claims', 'edit:claims', 'review:claims', 'settle:claims'],
  
  CUSTOMER: ['place:orders'],
  
  PENDING: []
};

const STAFF_ROLES = ['OWNER', 'MANAGER', 'CLERK', 'DISPATCHER', 'RECEIVER', 'INSPECTOR', 'FINANCE'];

function permissionsFor(role) {
  return ROLE_PERMISSIONS[role] || [];
}

module.exports = { ROLE_PERMISSIONS, STAFF_ROLES, permissionsFor };
