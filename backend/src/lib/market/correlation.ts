/** Pearson correlation of matched, consecutive dated price returns. */
export function datedReturnCorrelation(asset:Record<string,number>,basket:Record<string,number>){
 const dates=Object.keys(basket).sort(),pairs:Array<[number,number]>=[];
 for(let i=1;i<dates.length;i++){
  const previous=dates[i-1],date=dates[i];
  if(![asset[previous],asset[date],basket[previous],basket[date]].every(v=>Number.isFinite(v)&&v>0))continue;
  pairs.push([asset[date]/asset[previous]-1,basket[date]/basket[previous]-1]);
 }
 if(pairs.length<20)return {correlation:null,samples:pairs.length};
 const meanX=pairs.reduce((s,p)=>s+p[0],0)/pairs.length,meanY=pairs.reduce((s,p)=>s+p[1],0)/pairs.length;
 let xy=0,xx=0,yy=0;
 for(const [x,y] of pairs){xy+=(x-meanX)*(y-meanY);xx+=(x-meanX)**2;yy+=(y-meanY)**2;}
 return {correlation:xx>0&&yy>0?Math.max(-1,Math.min(1,xy/Math.sqrt(xx*yy))):null,samples:pairs.length};
}
