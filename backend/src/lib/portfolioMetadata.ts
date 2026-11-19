import {RequestValidationError} from './errors';
/** Setup preferences; financial endpoints disclose their actual reporting currency. */
export function portfolioMetadata(body:{base_currency?:unknown;portfolio_type?:unknown}) {
 const data:{baseCurrency?:string|null;portfolioType?:string|null}={};
 if(body.base_currency !== undefined) {
  if(body.base_currency !== null && (typeof body.base_currency !== 'string' || !['INR','USD','EUR','GBP','AED','JPY'].includes(body.base_currency))) throw new RequestValidationError('Unsupported portfolio base_currency');
  data.baseCurrency=body.base_currency as string|null;
 }
 if(body.portfolio_type !== undefined) {
  if(body.portfolio_type !== null && (typeof body.portfolio_type !== 'string' || !['investment','retirement','trading'].includes(body.portfolio_type))) throw new RequestValidationError('Unsupported portfolio_type');
  data.portfolioType=body.portfolio_type as string|null;
 }
 return data;
}
