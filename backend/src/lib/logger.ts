import pino from 'pino';
import {mkdirSync, openSync, closeSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {requestContext} from './requestContext';

const sensitiveFields = [
  'password', 'secret', 'token', 'api_key', 'apiKey', 'api_secret', 'apiSecret',
  'access_token', 'accessToken', 'refresh_token', 'refreshToken', 'authorization', 'cookie',
  'encryptedKeys', 'encrypted_keys', 'DATABASE_URL', 'REDIS_URL', 'SECRET_KEY',
  'images', 'statement_rows', 'raw_text', 'prompt', 'prompt_text', 'question', 'answer', 'responseText', 'response_text',
  'data', 'evidence', 'payload', 'context_payload', 'retrieval_metadata', 'history', 'headers', 'body',
];
export const logOptions: pino.LoggerOptions = {
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'production' ? 'info' : 'debug'),
  redact: {paths: sensitiveFields.flatMap(key => [key, `*.${key}`, `*.*.${key}`, `*.*.*.${key}`]), censor: '[REDACTED]'},
  serializers: {
    // Error messages may contain provider URLs or user content. Keep type,
    // code and source frames; exclude even multiline exception messages.
    err: (err: Error & {code?: string}) => {
      // A multiline message can impersonate a frame. Strip its entire exact
      // header first; unknown stack formats omit frames rather than leaking it.
      const header=err instanceof Error?Error.prototype.toString.call(err)+'\n':null;
      const frames=header && typeof err.stack==='string' && err.stack.startsWith(header)
        ?err.stack.slice(header.length).split('\n').filter(line=>/^\s+at\s/.test(line)).slice(0,8).join('\n'):undefined;
      return {type:err?.name||'Error',code:err?.code,frames};
    },
  },
  mixin: () => {
    const context = requestContext.getStore();
    return context ? {request_id: context.requestId, job_id: context.jobId} : {};
  },
};

// One append-only structured file per process; console remains readable locally.
// Runtime logs are ignored by git. Tests use stdout only.
let transport: pino.TransportMultiOptions | undefined;
if (!process.env.VITEST) {
  const file = resolve(process.env.LOG_DIR || 'logs', `aureon-${process.pid}.jsonl`);
  mkdirSync(dirname(file), {recursive: true, mode: 0o700});
  closeSync(openSync(file, 'a', 0o600));
  transport = {targets: [
    {target: 'pino/file', options: {destination: file}},
    process.env.NODE_ENV === 'production'
      ? {target: 'pino/file', options: {destination: 1}}
      : {target: 'pino-pretty', options: {colorize: true, translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname'}},
  ]};
}
export const logger = pino({...logOptions, ...(transport ? {transport} : {})});
