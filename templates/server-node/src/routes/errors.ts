import { STATUS_CODES, validateHeaderValue } from 'node:http';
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
  'request.aborted',
  'request.size.invalid',
]);

/** The error status a value holds, if it is one. */
function errorStatus(value: unknown): number | undefined {
  return Number.isInteger(value) && Number(value) >= 400 && Number(value) < 600
    ? Number(value)
    : undefined;
}

/**
 * The headers an error can send with its answer. The error of an upstream service's client carries
 * that service's whole reply: its cookies, its encoding, its sign-in challenge. An endpoint that needs
 * another header sets it on the answer (`res.set`) before it fails, and it is kept.
 */
const errorHeaders = new Set(['content-range', 'retry-after']);

/** The headers of an error to send. One that Node refuses is left out: setting it would throw. */
function headersToSend(headers: unknown): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(Object(headers) as Record<string, unknown>)) {
    if (!errorHeaders.has(name.toLowerCase())) continue;
    if (typeof value !== 'string' && typeof value !== 'number') continue;
    try {
      validateHeaderValue(name, String(value));
      kept[name] = String(value);
    } catch {
      // Not a value HTTP can carry.
    }
  }
  return kept;
}

/**
 * The status and headers to answer with. An error that carries a status is one meant as an answer.
 * For any other it is the status the endpoint had set, or 500.
 */
function answerFor(
  error: unknown,
  set: number,
): { status: number; headers: Record<string, string> } {
  const { status, statusCode, headers } = Object(error) as Record<string, unknown>;
  const own = errorStatus(status) ?? errorStatus(statusCode);
  if (own === undefined) return { status: errorStatus(set) ?? 500, headers: {} };
  return { status: own, headers: headersToSend(headers) };
}

/**
 * What to log of an error: its stack trace, then its cause's, which is where `fetch` says why it
 * failed. Its other properties can hold credentials or the request's body.
 */
function trace(error: unknown, depth = 0): string {
  if (!(error instanceof Error)) {
    if (typeof error !== 'object' || error === null) return String(error);
    const { message } = error as { message?: unknown };
    return `Not an Error: ${typeof message === 'string' ? message : 'an object with no message'}`;
  }
  const own = error.stack || `${error.name}: ${error.message}`;
  return error.cause instanceof Error && depth < 5
    ? `${own}\nCaused by: ${trace(error.cause, depth + 1)}`
    : own;
}

/** The `code` of an error from zlib: gzip and deflate, brotli, zstd. */
const zlibCode = /^(Z_|ERR__|ZSTD_error_)/;

/**
 * Where in the request Express refused the input, and why: `body: Unexpected end of JSON input`.
 * Undefined for any other error: its message can hold a file path or an upstream service's reply,
 * which is not for the client.
 */
function describeRefusal(error: unknown): string | undefined {
  // Express gives what it refuses a status. An error without one is a bug in an endpoint's own code.
  if (!(error instanceof Error) || !('status' in error)) return undefined;
  if ('type' in error && bodyRefusals.has(error.type)) return `body: ${error.message}`;
  // A compressed body that does not decompress. An endpoint's own failure to unpack something can
  // have the same code, but Express gives a body it refuses a 400.
  if (error.status === 400 && 'code' in error && zlibCode.test(String(error.code))) {
    return `body: ${error.message}`;
  }
  if (error instanceof URIError) return `path: ${error.message}`;
  return undefined;
}

/** What an endpoint says about the body it is about to send, and an error's answer does not have. */
const aboutTheBody = [
  'Content-Disposition',
  'Content-Encoding',
  'Content-Language',
  'Content-Range',
  'ETag',
  'Expires',
  'Last-Modified',
  'Transfer-Encoding',
];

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

  const { status, headers } = answerFor(error, res.statusCode);
  const refusal = describeRefusal(error);
  if (refusal === undefined) {
    console.error(trace(error));
  }

  // Answer once the request has all been read, as Express does. A client still sending its body can
  // miss an answer that comes, with the connection's close, before it is done.
  finished(req, () => {
    // The endpoint may have answered after it passed the error on.
    if (res.headersSent) return;

    // What the endpoint said about the body it did not get to send.
    for (const header of aboutTheBody) res.removeHeader(header);
    // How long to keep that body is not how long to keep an error.
    if (res.hasHeader('Cache-Control')) res.set('Cache-Control', 'no-store');
    res.statusMessage = STATUS_CODES[status] ?? '';
    res
      .status(status)
      .set(headers)
      .type('json')
      .json({ error: refusal ?? STATUS_CODES[status] ?? String(status) });
  });
  req.unpipe();
  // `fetch`, given the request as its body, leaves listeners behind that keep it from being read. Only
  // when there are any: taking none away can pause a request that is being read already.
  for (const event of ['readable', 'data']) {
    if (req.listenerCount(event) > 0) req.removeAllListeners(event);
  }
  req.resume();
};
