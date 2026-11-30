import type {RequestHandler,ErrorRequestHandler} from 'express';
import {Prisma} from '../generated/prisma';
import {ForbiddenError,NotFoundError,ConflictError,ValidationError,RequestValidationError,ConfigurationError,RateLimitError,ProviderError} from './errors';
import {logger} from './logger';
import {requestContext} from './requestContext';

/** One sanitized, correlated failure event and response for every API boundary. */
// Express requires the fourth argument to recognize error middleware.
export const errorHandler:ErrorRequestHandler=(err,req,res,_next)=>{
  if(res.headersSent){_next(err);return;}
  let status=500,code='INTERNAL_ERROR',detail='Internal server error',retryable=false;
  if(err?.name==='MulterError'){status=err.code==='LIMIT_FILE_SIZE'?413:422;code='INVALID_UPLOAD';detail=status===413?'File exceeds the 25 MB limit':'Invalid multipart upload; check the file field and form limits';}
  else if(err?.type==='entity.too.large'){status=413;code='BODY_TOO_LARGE';detail='Request body exceeds the 1 MB limit';}
  else if(err?.type==='entity.parse.failed'){status=400;code='MALFORMED_JSON';detail='Malformed JSON request body';}
  else if(err instanceof NotFoundError){status=404;code='NOT_FOUND';detail=err.message;}
  else if(err instanceof ForbiddenError){status=403;code='FORBIDDEN';detail=err.message;}
  else if(err instanceof ConflictError){status=409;code='CONFLICT';detail=err.message;}
  else if(err instanceof RequestValidationError){status=422;code='INVALID_REQUEST';detail=err.message;}
  else if(err instanceof ConfigurationError){status=400;code='CONFIGURATION_REQUIRED';detail=err.message;}
  else if(err instanceof ValidationError){status=400;code='INVALID_OPERATION';detail=err.message;}
  else if(err instanceof RateLimitError){status=429;code='RATE_LIMITED';detail=err.message;retryable=true;}
  else if(err instanceof ProviderError){status=502;code='PROVIDER_UNAVAILABLE';detail=err.message;retryable=true;}
  else if(err instanceof Prisma.PrismaClientInitializationError){status=503;code='DATABASE_UNAVAILABLE';detail='Database temporarily unavailable';retryable=true;}
  else if(err instanceof Prisma.PrismaClientKnownRequestError){
    const databaseCode=typeof err.meta?.code==='string'?err.meta.code:null;
    if(databaseCode==='AU001'){status=409;code='DATA_CHANGED';detail='Personal data changed during this operation. Start it again with fresh data';retryable=true;}
    else if(err.code==='P2034'||['55P03','40P01','40001'].includes(databaseCode??'')){status=409;code='DATA_BUSY';detail='Another data operation is in progress. Retry after it finishes';retryable=true;}
    else if(err.code==='P2028'){status=503;code='DATABASE_BUSY';detail='The data operation exceeded its transaction deadline. Retry after other work finishes';retryable=true;}
    else if(err.code==='P2002'){status=409;code='CONFLICT';detail='A record with these unique values already exists';}
    else if(err.code==='P2003'){status=409;code='RELATED_RECORD_CONFLICT';detail='The operation conflicts with related records. Refresh and review the dependencies';}
    else if(err.code==='P2025'){status=404;code='NOT_FOUND';detail='The requested record no longer exists';}
    else if(['P1001','P1002','P1017','P2024'].includes(err.code)){status=503;code='DATABASE_UNAVAILABLE';detail='Database temporarily unavailable';retryable=true;}
  }
  const requestId=requestContext.getStore()?.requestId ?? res.getHeader('X-Request-Id');
  logger[status>=500?'error':'warn']({event:status>=500?'request.failed':'request.rejected',status,error_code:code,retryable,route:req.route?`${res.locals.apiRouteMount??req.baseUrl}${req.route.path}`:'unmatched',err},'API operation failed');
  res.status(status).json({detail,code,retryable,...(requestId?{request_id:String(requestId)}:{})});
};

export const apiNotFound:RequestHandler=(_req,_res,next)=>next(new NotFoundError("API route not found"));
