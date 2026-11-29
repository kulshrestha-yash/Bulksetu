const { createModel } = require('./store');

module.exports = createModel('User', 'app_users', (data) => ({
  ...data,
  email: String(data.email || '').trim().toLowerCase(),
  gstin: String(data.gstin || '').trim().toUpperCase(),
}));
