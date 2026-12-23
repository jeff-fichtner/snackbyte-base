import { STATUS_CODES } from 'node:http';
import { finished } from 'node:stream';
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

/**
 * The status to answer with, chosen as Express does: the one the error carries, else the one the
 * endpoint had set, else 500.
 */
function statusOf(error: unknown, set: number): number {
  const { status, statusCode } = Object(error) as { status?: unknown; statusCode?: unknown };
  const found = [status, statusCode, set].find(
    (candidate) =>
      Number.isInteger(candidate) && Number(candidate) >= 400 && Number(candidate) < 600,
  );
  return found === undefined ? 500 : Number(found);
}

/** The headers an error carries for its answer, such as `Retry-After` or `Content-Range`. */
function headersOf(error: unknown): Record<string, string> {
  const { headers } = Object(error) as { headers?: unknown };
  return typeof headers === 'object' ? { ...(headers as Record<string, string>) } : {};
}

/**
 * Where in the request Express refused the input, and why: `body: Unexpected end of JSON input`.
 * Undefined for any other error: its message can hold a file path or an upstream service's reply,
 * which is not for the client.
 */
function describeRefusal(error: unknown): string | undefined {
  // Express gives what it refuses a status. An error without one is a bug in an endpoint's own code.
  if (!(error instanceof Error) || !('status' in error)) return undefined;
  if ('type' in error && bodyRefusals.has(error.type)) return `body: ${error.message}`;
  // A compressed body that does not decompress: zlib's error, which has a number and, unlike a file
  // system error, no system call.
  if (error.status === 400 && 'errno' in error && !('syscall' in error)) {
    return `body: ${error.message}`;
  }
  if (error instanceof URIError) return `path: ${error.message}`;
  return undefined;
}

/**
 * Answers an error raised under `/api` with the `{ error }` body an unknown API path gets, where
 * Express would send an HTML page that, outside production, shows the stack trace.
 *
 * Input Express refuses says where and why. Any other error is answered with its status's name
 * alone, and its stack trace is logged. Express recognises an error handler by its four parameters.
 */
export const answerError: ErrorRequestHandler = (error: unknown, req, res, next) => {
  // Too late for an answer of its own: Express logs the error and closes the connection.
  if (res.headersSent) {
    next(error);
    return;
  }

  const status = statusOf(error, res.statusCode);
  const refusal = describeRefusal(error);
  if (refusal === undefined) {
    // The stack alone: an error's other properties can hold credentials or the request's body.
    console.error(error instanceof Error ? error.stack : String(error));
  }

  // Answer once the request has all been read, as Express does. A client still sending its body can
  // miss an answer that comes, with the connection's close, before it is done.
  finished(req, () => {
    // The endpoint may have answered after it passed the error on.
    if (res.headersSent) return;

    // What the endpoint said about the body it did not get to send.
    for (const header of ['Content-Encoding', 'Content-Language', 'Content-Range']) {
      res.removeHeader(header);
    }
    res
      .status(status)
      .set(headersOf(error))
      .type('json')
      .json({ error: refusal ?? STATUS_CODES[status] ?? String(status) });
  });
  req.unpipe();
  req.resume();
};
