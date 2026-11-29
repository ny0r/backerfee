import {v3Parse} from './productivity-utils.js';

export function parseOrderLine(text) {
 const line=String(text).trim();
 if(!line || line.length>500) return null;
 // Explicit labels take precedence; unrelated numbers are never guessed.
 const priceMatches=[...line.matchAll(/(?:original\s+price|backer\s+(?:fee|price)|price)\s*[:=]\s*\$?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?![\d.,])/gi)];
 const discountMatches=[...line.matchAll(/discount\s*[:=]\s*(\d+(?:\.\d{1,2})?)\s*%(?!\d)/gi)];
 if(priceMatches.length || discountMatches.length){
  if(priceMatches.length!==1 || discountMatches.length!==1)return null;
  return v3Parse(priceMatches[0][1].replaceAll(',','')+', '+discountMatches[0][1]+'%');
 }
 return v3Parse(line);
}
export function freshBatchCopy(row,id) {
 return {id,name:row.name,backer:row.backer,discount:row.discount,amount:'',ship:'',tax:'',mintedTotal:'',taxEdited:false,useTax:row.useTax!==false,amountEdited:false};
}
export function bulkDiscount(rows,discount) {
 const raw=String(discount).trim();
 if(!/^\d+(?:\.\d{1,2})?$/.test(raw)||Number(raw)>100)throw new RangeError('Invalid discount');
 return rows.map(row=>row.backer.trim()&&row.discount!==raw?{...row,discount:raw,amount:'',tax:'',mintedTotal:'',amountEdited:false,taxEdited:false}:row);
}
export function moveRow(rows,from,to) {
 if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<0||from>=rows.length||to>=rows.length)return rows;
 const copy=rows.slice();copy.splice(to,0,copy.splice(from,1)[0]);return copy;
}
export function dailySummary(records,day) {
 const today=records.filter(r=>r&&r.day===day&&Number.isSafeInteger(r.cents)&&r.cents>=0);
 return {count:today.length,cents:today.reduce((n,r)=>n+r.cents,0)};
}
