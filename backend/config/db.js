const { Pool } = require('pg');

function getPoolConfig() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL must be set.');

  const url = new URL(process.env.DATABASE_URL);
  const preferTls = url.searchParams.get('sslmode') === 'prefer';
  if (preferTls) url.searchParams.delete('sslmode');

  return {
    connectionString: url.toString(),
    ...(preferTls ? { ssl: { rejectUnauthorized: false } } : {}),
    max: 10,
    connectionTimeoutMillis: 10000,
  };
}

const pool = new Pool(getPoolConfig());

const schema = `
  CREATE TABLE IF NOT EXISTS app_users (
    id varchar(24) PRIMARY KEY,
    data jsonb NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS app_users_email_uq ON app_users ((data->>'email'));

  CREATE TABLE IF NOT EXISTS app_products (
    id varchar(24) PRIMARY KEY,
    data jsonb NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS app_products_sku_uq ON app_products ((data->>'sku'));
  CREATE UNIQUE INDEX IF NOT EXISTS app_products_slug_uq ON app_products ((data->>'slug'));

  CREATE TABLE IF NOT EXISTS app_reviews (
    id varchar(24) PRIMARY KEY,
    data jsonb NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS app_reviews_product_user_uq
    ON app_reviews ((data->>'product'), (data->>'user'));

  CREATE TABLE IF NOT EXISTS app_orders (
    id varchar(24) PRIMARY KEY,
    data jsonb NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS app_orders_number_uq ON app_orders ((data->>'orderNumber'));
  CREATE UNIQUE INDEX IF NOT EXISTS app_orders_invoice_uq ON app_orders ((data->>'invoiceNumber'));

  CREATE TABLE IF NOT EXISTS app_store_settings (
    id varchar(24) PRIMARY KEY,
    data jsonb NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS app_store_settings_key_uq
    ON app_store_settings ((data->>'singletonKey'));
`;

async function connectDB() {
  try {
    const client = await pool.connect();
    try {
      await client.query(schema);
      const result = await client.query('select current_database() as name');
      console.log(`[PostgreSQL] Connected: ${result.rows[0].name}`);
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('[PostgreSQL] Connection failed:', err.message);
    throw err;
  }
}

module.exports = { pool, connectDB };
