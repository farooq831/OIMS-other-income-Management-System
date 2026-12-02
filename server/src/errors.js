// Errors the UI can show as-is. Every API error has the shape
// { error: { code, message, fields? } } where message is plain English for staff.
export class AppError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export const badRequest = (message, fields) => new AppError(400, 'BAD_REQUEST', message, fields);
export const unauthorized = (message = 'Please sign in.') => new AppError(401, 'NOT_SIGNED_IN', message);
export const forbidden = (message = 'You do not have permission to do this.') =>
  new AppError(403, 'FORBIDDEN', message);
export const notFound = (message = 'We could not find that.') => new AppError(404, 'NOT_FOUND', message);
export const conflict = (message, fields) => new AppError(409, 'CONFLICT', message, fields);
export const tooMany = (message) => new AppError(429, 'TOO_MANY_ATTEMPTS', message);

export const PG_UNIQUE_VIOLATION = '23505';
export const PG_CHECK_VIOLATION = '23514';
