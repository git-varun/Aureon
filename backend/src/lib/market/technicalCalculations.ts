import {computeMacd,computeRsi,computeVolatility,ewmSkipNaN} from '../marketProviders/yahoo';
import type {ChartPoint} from '../marketProviders/chart';

/** Daily close calculations reuse the existing RSI/EMA/MACD implementation. */
export function calculateCloseIndicators(closes:number[]) {
 const n=closes.length;
 const sma=(period:number)=>n>=period?closes.slice(-period).reduce((a,b)=>a+b,0)/period:null;
 const ema=(period:number)=>n>=period?ewmSkipNaN(closes,2/(period+1)).at(-1)??null:null;
 const macd=n>=35?computeMacd(closes):null;
 const rawRsi=n>=15?computeRsi(closes):null;
 const rsi=rawRsi!=null&&Number.isFinite(rawRsi)?rawRsi:null;
 const middle=sma(20);
 const deviation=middle==null?null:Math.sqrt(closes.slice(-20).reduce((s,v)=>s+(v-middle)**2,0)/20);
 const requirements:Record<string,number>={rsi:15,macd:35,sma_20:20,sma_50:50,sma_200:200,ema_20:20,bollinger:20,volatility:3};
 const unavailable:Record<string,string>=Object.fromEntries(Object.entries(requirements).filter(([,required])=>n<required).map(([key,required])=>[key,`Needs ${required} daily closes; ${n} available`]));
 if(n>=15 && rsi==null)unavailable.rsi='RSI undefined for a flat price history';
 return {
  rsi,macd:macd?.[0]??null,macd_signal:macd?.[1]??null,
  macd_histogram:macd?macd[0]-macd[1]:null,
  sma_20:sma(20),sma_50:sma(50),sma_200:sma(200),ema_20:ema(20),
  bollinger:middle==null||deviation==null?null:{middle,upper:middle+2*deviation,lower:middle-2*deviation},
  volatility:n>=3?computeVolatility(closes):null,
  unavailable,
 };
}

/** Wilder ATR(14): actual high/low and previous close, SMA seed then 1/14 smoothing.
 * Method reference: https://ta-lib.org/functions/ (ATR). No manufactured wicks. */
export function calculateAtr(bars:ChartPoint[],period=14):number|null {
 if(bars.length<period+1)return null;
 // Use only the uninterrupted trailing run of valid OHLC bars.
 let start=bars.length;
 for(let i=bars.length-1;i>=0;i--){
  const b=bars[i];
  if(b.high==null||b.low==null||!Number.isFinite(b.high)||!Number.isFinite(b.low)||!Number.isFinite(b.close)||b.low<=0||b.low>b.close||b.high<b.close)break;
  start=i;
 }
 const valid=bars.slice(start);
 if(valid.length<period+1)return null;
 const ranges=valid.slice(1).map((b,i)=>Math.max(b.high!-b.low!,Math.abs(b.high!-valid[i].close),Math.abs(b.low!-valid[i].close)));
 let atr=ranges.slice(0,period).reduce((a,b)=>a+b,0)/period;
 for(const tr of ranges.slice(period))atr=(atr*(period-1)+tr)/period;
 return atr;
}
