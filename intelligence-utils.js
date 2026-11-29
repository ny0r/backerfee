import {parseOrderLine} from './workflow-utils.js';

export function parseFinancialLine(text){
 const line=String(text).trim();
 if(!line||line.length>500)return null;
 const extras={};
 const labels=[['tax','(?:actual\\s+minted\\s+tax|minted\\s+tax|tax)'],['ship','(?:shipping|ship)'],['mintedTotal','(?:minted\\s+total|total)']];
 let remaining=line;
 for(const [key,label] of labels){
  const pattern=new RegExp('(?:^|[\\s,;|])'+label+'\\s*[:=]\\s*\\$?((?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d{1,2})?)(?![\\d.,%])','gi');
  const matches=[...remaining.matchAll(pattern)];
  if(matches.length>1)return null;
  if(matches.length){
   const raw=matches[0][1].replaceAll(',','');
   if(Number(raw)>999999999.99)return null;
   extras[key]=raw;
   remaining=remaining.replace(matches[0][0],' ');
  }
 }
 if(/\b(?:tax|shipping|ship|total)\s*[:=]/i.test(remaining))return null;
 const base=parseOrderLine(remaining.trim().replace(/[,;|]+$/,'').trim());
 if(!base)return null;
 return {...base,...extras};
}
export function normalizeOrderReference(value){
 const ref=String(value).trim().toUpperCase();
 return /^[A-Z0-9][A-Z0-9_-]{0,63}$/.test(ref)?ref:null;
}
export function summarizeActivity(records,from,to){
 const valid=records.filter(r=>r&&typeof r.day==='string'&&r.day>=from&&r.day<=to&&Number.isSafeInteger(r.cents)&&r.cents>=0);
 const cents=valid.reduce((sum,r)=>sum+r.cents,0);
 return {count:valid.length,cents,averageCents:valid.length?Math.round(cents/valid.length):0};
}
export function mismatchAdvice(expected,entered){
 if(!Number.isSafeInteger(expected)||!Number.isSafeInteger(entered))return null;
 return {differenceCents:entered-expected, matches:expected===entered};
}
