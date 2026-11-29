const { createModel } = require('./store');

module.exports = createModel('Product', 'app_products', (data) => ({
  ...data,
  sku: String(data.sku || '').trim().toUpperCase(),
  slug: String(data.slug || '').trim().toLowerCase(),
}));
