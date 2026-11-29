const errorHandler = (err, _req, res, _next) => {
  const statusCode = err.statusCode || (err.name === 'ValidationError' ? 400 : 500);
  const isProd = process.env.NODE_ENV === 'production';

  if (err.code === 11000 || err.code === '23505') {
    return res.status(409).json({ error: 'Duplicate value for a unique field.' });
  }
  if (err.name === 'CastError') {
    return res.status(400).json({ error: 'Invalid resource identifier.' });
  }

  console.error(`[Error ${statusCode}]`, err.message);
  return res.status(statusCode).json({
    error: isProd && statusCode === 500 ? 'Internal server error' : err.message,
  });
};

module.exports = errorHandler;
