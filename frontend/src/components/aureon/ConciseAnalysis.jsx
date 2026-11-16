import React from 'react';
export default function ConciseAnalysis({text = ''}) {
 const words=String(text).replace(/\*\*/g,'').trim().split(/\s+/);
 return <><p style={{lineHeight:1.6,whiteSpace:'pre-wrap'}}>{words.slice(0,70).join(' ')}{words.length>70?'…':''}</p>{words.length>70&&<details><summary>Read full analysis</summary><p style={{whiteSpace:'pre-wrap'}}>{text}</p></details>}</>;
}
