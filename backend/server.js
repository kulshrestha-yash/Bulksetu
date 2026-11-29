require('dotenv').config();
const express = require('express');
const cookieParser = require('cookie-parser');
const compression = require('compression');
const morgan = require('morgan');

const { connectDB } = require('./config/db');
const {
  helmetMiddleware,
  corsMiddleware,
  globalLimiter,
  hppMiddleware,
  xssSanitizer,
} = require('./middleware/security');
const errorHandler = require('./middleware/errorHandler');

const authRoutes = require('./routes/auth');
const productRoutes = require('./routes/products');
const orderRoutes = require('./routes/orders');
const reviewRoutes = require('./routes/reviews');
const adminRoutes = require('./routes/admin');

const app = express();

// Trust proxy when deployed behind Nginx / Cloudflare / Render / Railway
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Security headers & CORS
app.use(helmetMiddleware);
app.use(corsMiddleware);
app.use(compression());
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));

// Body parsing with strict size limit + rawBody capture for Razorpay webhooks
app.use(
  express.json({
    limit: '250kb',
    verify: (req, _res, buf) => {
      if (req.originalUrl.includes('/webhook/razorpay')) {
        req.rawBody = buf.toString('utf8');
      }
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '100kb' }));
app.use(cookieParser());

// Request sanitization layers
app.use(hppMiddleware);
app.use(xssSanitizer);
app.use('/api', globalLimiter);

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'BulkSetu B2B API', timestamp: new Date().toISOString() });
});

// Mount API routes
app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/admin', adminRoutes);

// 404 handler
app.use((_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Global error handler
app.use(errorHandler);

const PORT = Number(process.env.PORT || 5000);

connectDB().then(() => {
  const server = app.listen(PORT, () => {
    console.log(`[BulkSetu API] Running on port ${PORT} (${process.env.NODE_ENV || 'development'})`);
  });

  process.on('SIGTERM', () => {
    console.log('[BulkSetu API] SIGTERM received, shutting down cleanly...');
    server.close(() => process.exit(0));
  });
});
