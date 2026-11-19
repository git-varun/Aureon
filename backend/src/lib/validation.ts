import { RequestValidationError } from "./errors";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Guards a route's :id param before it reaches Prisma. Without this, a
 * malformed UUID hits Postgres as raw input, throws an unhandled
 * PrismaClientKnownRequestError, and falls through to errorHandler's generic
 * 500 — where FastAPI's `uuid.UUID`-typed path params 422 instead (confirmed
 * live against the Python backend). */
export function requireUuidParam(value: string, paramName: string): void {
  if (!UUID_RE.test(value)) {
    throw new RequestValidationError(`${paramName} must be a valid UUID`);
  }
}

/** Guards a route's required (FastAPI `Query(...)`) query param before it's
 * treated as data. An *absent* param (Express gives `undefined`) must 422,
 * same as FastAPI's required Query param — but a *present, empty-string*
 * param (`?q=`) is valid input and must NOT be rejected here, since Python's
 * `Query(...)` only requires the param to exist, not be non-empty. Returns
 * the value narrowed to `string` so callers don't need their own `?? ""`. */
export function requireQueryParam(value: unknown, paramName: string): string {
  if (value === undefined) {
    throw new RequestValidationError(`${paramName} is required`);
  }
  if(typeof value!=="string")throw new RequestValidationError(`${paramName} must be a single text value`);
  return value;
}

/** Reject malformed query shapes before they become Prisma pagination/date inputs. */
export function integerQuery(value: unknown, name: string, fallback: number, min = 0, max = 1000000): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) throw new RequestValidationError(`${name} must be an integer between ${min} and ${max}`);
  const number=Number(value);
  if (!Number.isSafeInteger(number) || number<min || number>max) throw new RequestValidationError(`${name} must be an integer between ${min} and ${max}`);
  return number;
}

export function objectBody(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RequestValidationError('Request body must be a JSON object');
  return value as Record<string, unknown>;
}

/** Calendar validation precedes Date parsing so 30 February cannot roll into March.
 * Date-only and offset-less legacy timestamps use UTC; explicit offsets are honored. */
export function parseApiDate(value:unknown,name:string):Date {
  if(typeof value!=="string")throw new RequestValidationError(`${name} must be a valid ISO date or timestamp`);
  const match=value.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})?)?$/);
  const day=value.slice(0,10),calendar=new Date(day+'T00:00:00Z');
  if(!match || !Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0,10)!==day || (match[4]!==undefined && (Number(match[4])>23 || Number(match[5])>59 || Number(match[6]??0)>59)))throw new RequestValidationError(`${name} must be a valid ISO date or timestamp`);
  const result=new Date(value.length===10 || match[7]?value:value.replace(' ','T')+'Z');
  if(!Number.isFinite(result.getTime()))throw new RequestValidationError(`${name} must be a valid ISO date or timestamp`);
  return result;
}
export function dateQuery(value: unknown, name: string): Date | undefined {
  return value===undefined?undefined:parseApiDate(value,name);
}
