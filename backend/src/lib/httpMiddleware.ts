import {withOperationEpoch} from "../prisma";
import {recordApiRequest} from './monitoring/apiActivity';
import {randomUUID} from 'node:crypto';
import type {RequestHandler} from 'express';
import {logger} from './logger';
import {requestContext} from './requestContext';

// Keep the matched mount available after Express unwinds to the global error handler.
export const rememberRouteMount:RequestHandler=(req,res,next)=>{res.locals.apiRouteMount=req.baseUrl;next();};

export const requestLogging: RequestHandler = (req, res, next) => {
  const incoming = req.get('x-request-id');
  const requestId = incoming && /^[a-f0-9-]{36}$/i.test(incoming) ? incoming : randomUUID();
  const started = performance.now();
  res.setHeader('X-Request-Id', requestId);

  requestContext.run({requestId}, () => {
    let finished = false;
    const complete = (aborted: boolean) => {
      if (finished) return;
      finished = true;
      const data = {
        event: 'http.completed', request_id: requestId, method: req.method,
        route: req.route ? `${res.locals.apiRouteMount??req.baseUrl}${req.route.path}` : 'unmatched',
        status: res.statusCode, duration_ms: Math.round(performance.now() - started), aborted,
      };
      if(data.route!=='/api/v1/monitoring/api-activity')recordApiRequest({request_id:requestId,timestamp:new Date().toISOString(),method:req.method,route:data.route,status:aborted?null:res.statusCode,duration_ms:data.duration_ms,aborted});
      if (aborted || res.statusCode >= 500) logger.error(data, 'HTTP request failed');
      else if (res.statusCode >= 400) logger.warn(data, 'HTTP request rejected');
      else logger.info(data, 'HTTP request completed');
    };
    res.once('finish', () => complete(false));
    res.once('close', () => complete(!res.writableFinished));
    next();
  });
};

/** Browser origin and Host checks protect the unauthenticated local API. */
export const localApiSecurity: RequestHandler = (req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  });
  const allowed = new Set([
    'http://127.0.0.1:3000', 'http://localhost:3000', process.env.FRONTEND_BASE_URL,
    ...(process.env.CORS_ALLOWED_ORIGINS || '').split(','),
  ].filter((v): v is string => !!v).map(v => v.trim()));
  const hosts = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
  for (const origin of allowed) {
    try { hosts.add(new URL(origin).hostname); }
    catch { /* Invalid configuration is not an allowed host. */ }
  }

  const origin = req.get('origin');
  const oauthCallback = req.method === 'GET' && req.path === '/api/v1/config/providers/zerodha/oauth/callback';
  const invalidHost = !hosts.has(req.hostname);
  const invalidOrigin = !oauthCallback && ((origin && !allowed.has(origin)) || req.get('sec-fetch-site') === 'cross-site');
  if (invalidHost || invalidOrigin) {
    logger.warn({event: 'security.request_blocked', reason: invalidHost ? 'host' : 'origin'}, 'Blocked an untrusted browser request');
    res.status(403).json({detail: 'Request origin is not allowed',code:'REQUEST_ORIGIN_BLOCKED',retryable:false,request_id:res.getHeader('X-Request-Id')});
    return;
  }
  next();
};

// Dependency diagnostics must still respond when PostgreSQL is offline.
export const requestOperation: RequestHandler = (req, _res, next) => {
  if (req.method === "GET" && ["/health", "/health/score", "/monitoring/dependencies", "/monitoring/health/aggregate", "/monitoring/api-activity"].includes(req.path)) return next();
  return withOperationEpoch(next);
};
