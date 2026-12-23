import { STATUS_CODES } from 'node:http';
import type { ErrorRequestHandler } from 'express';

/**
 * The `type` that Express's body parsers (`express.json()` and the like) give each body they refuse.
 */
const bodyRefusals = new Set<unknown>([
  'charset.unsupported',
  'encoding.unsupported',
  'entity.parse.failed',
  'entity.too.large',
  'parameters.too.many',
  'querystring.parse.rangeError',
  'request.size.invalid',
]);

/** The status an error carries, as Express reads it, or 500 when it carries no error status. */
function statusOf(error: unknown): number {
  const { status, statusCode } = Object(error) as { status?: unknown; statusCode?: unknown };
  for (const candidate of [status, statusCode]) {
    if (typeof candidate === 'number' && candidate >= 400 && candidate in STATUS_CODES) {
      return candidate;
    }
  }
  return 500;
}

/**
 * Where in the request Express refused the input, and why: `body: Unexpected end of JSON input`.
 * Undefined for any other error: its message can hold a file path or an upstream service's reply,
 * which is not for the client.
 */
function describeRefusal(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  if ('type' in error && bodyRefusals.has(error.type)) return `body: ${error.message}`;
  // Express gives a path value it cannot decode a status. A URIError without one is a bug in an
  // endpoint's own code.
  if (error instanceof URIError && 'status' in error) return `path: ${error.message}`;
  return undefined;
}

/**
 * Answers an error raised under `/api` with the `{ error }` body an unknown API path gets, where
 * Express would send an HTML page that, outside production, shows the stack trace.
 *
 * Input Express refuses says where and why. Any other error is answered with its status's name
 * alone and logged whole. Express recognises an error handler by its four parameters.
 */
export const answerError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  // Too late for an answer of its own: Express logs the error and closes the connection.
  if (res.headersSent) {
    next(error);
    return;
  }

  const status = statusOf(error);
  const refusal = describeRefusal(error);
  if (refusal === undefined) console.error(error);

  // What the endpoint said about the body it did not get to send.
  for (const header of ['Content-Encoding', 'Content-Language', 'Content-Range']) {
    res.removeHeader(header);
  }
  res
    .status(status)
    .type('json')
    .json({ error: refusal ?? STATUS_CODES[status] });
};
