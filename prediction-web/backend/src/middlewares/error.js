import multer from 'multer';
import { ApiError } from '../utils/ApiError.js';
import { env } from '../config/env.js';

export function notFound(req, _res, next) {
  next(ApiError.notFound(`Route not found: ${req.method} ${req.originalUrl}`));
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  let status = err.statusCode || 500;
  let message = err.message || 'Something went wrong';
  let details = err.details;

  if (err.name === 'ValidationError') {
    status = 422;
    message = 'Please check the highlighted fields';
    details = Object.fromEntries(Object.entries(err.errors).map(([k, v]) => [k, v.message]));
  } else if (err.name === 'CastError') {
    status = 400;
    message = `Invalid ${err.path}`;
  } else if (err.code === 11000) {
    status = 409;
    const field = Object.keys(err.keyValue || {})[0];
    message = field ? `That ${field} is already in use` : 'Duplicate value';
  } else if (err instanceof multer.MulterError) {
    status = 400;
  }

  if (status >= 500) {
    console.error(err);
    // Upstream outages (ML service, exchanges) are reported as 502/503 ApiErrors and alerted
    // by their jobs; unexpected crashes in a request are alerted here.
    if (!(err instanceof ApiError) || status === 500) {
      import('../services/staffAlerts.service.js')
        .then(({ alertError }) => alertError(`Server error: ${req.method} ${req.baseUrl}${req.route?.path || req.path}`, err, { cooldownMinutes: 30 }))
        .catch(() => {});
    }
    if (env.isProd && !(err instanceof ApiError)) message = 'Something went wrong';
  }

  res.status(status).json({
    success: false,
    message,
    ...(err.errorCode && { code: err.errorCode }),
    ...(details && { errors: details }),
  });
}
