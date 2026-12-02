import crypto from 'node:crypto';
import multer from 'multer';
import { AppError } from '../errors.js';
import { logger } from '../logger.js';

export function notFoundHandler(req, _res, next) {
  next(new AppError(404, 'NOT_FOUND', 'This page or action does not exist.'));
}

// The only place that turns errors into responses. Internal details are logged, never sent.
export function errorHandler(err, req, res, _next) {
  let status = 500;
  let body;

  if (err instanceof AppError) {
    status = err.status;
    body = { code: err.code, message: err.message, ...(err.fields && { fields: err.fields }) };
  } else if (err instanceof multer.MulterError) {
    status = 400;
    const message =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'The picture is too big. Please use a picture under 5 MB.'
        : 'The picture could not be uploaded. Please try again with one JPG or PNG picture.';
    body = { code: 'UPLOAD_FAILED', message, fields: { proof: message } };
  } else if (err?.type === 'entity.too.large') {
    status = 413;
    body = { code: 'TOO_LARGE', message: 'That is too big to save. Try fewer items or a smaller file.' };
  } else if (err?.type === 'entity.parse.failed') {
    status = 400;
    body = { code: 'BAD_REQUEST', message: 'Something was not understood. Please reload the page and try again.' };
  }

  if (!body) {
    const ref = crypto.randomBytes(4).toString('hex').toUpperCase();
    // Path only, like the request log: query strings can hold student names and phone numbers.
    logger.error({ err, ref, method: req.method, path: req.path, user: req.user?.username }, 'Unexpected error');
    body = {
      code: 'SERVER_ERROR',
      message: `Something went wrong on our side. Please try again. If it keeps happening, tell your admin (code ${ref}).`,
    };
  } else if (status >= 500) {
    logger.error({ err, method: req.method, path: req.path }, err.message);
  }

  res.status(status).json({ error: body });
}
