'use strict';

/**
 * Application error carrying an HTTP status and a stable machine-readable code.
 * Services throw these; the HTTP layer converts them to JSON responses.
 */
class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details || null;
  }
}

const badRequest = (message, details) => new AppError(400, 'VALIDATION_FAILED', message, details);
const unauthorized = (message) => new AppError(401, 'UNAUTHORIZED', message || 'Authentication required');
const forbidden = (message) => new AppError(403, 'FORBIDDEN', message);
const approvalRequired = (message) => new AppError(403, 'APPROVAL_REQUIRED', message);
const notFound = (what) => new AppError(404, 'NOT_FOUND', `${what} was not found`);
const conflict = (message, code = 'CONFLICT') => new AppError(409, code, message);
const unprocessable = (message, code = 'BUSINESS_RULE') => new AppError(422, code, message);

module.exports = {
  AppError,
  badRequest,
  unauthorized,
  forbidden,
  approvalRequired,
  notFound,
  conflict,
  unprocessable,
};
