import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseFinancialLine,normalizeOrderReference,summarizeActivity,mismatchAdvice} from '../intelligence-utils.js';
test('labeled financial input keeps tax and total as data, not confirmation',()=>{
 assert.deepEqual(parseFinancialLine('Original price: $100 Discount: 20% Shipping: $5.00 Tax: $6.20 Minted Total: $91.20'),{name:'',backer:'100',discount:'20',ship:'5.00',tax:'6.20',mintedTotal:'91.20'});
});
test('legacy import survives',()=>{
 assert.deepEqual(parseFinancialLine('Holiday, 49.99, 15%'),{name:'Holiday',backer:'49.99',discount:'15'});
});
test('ambiguous or malformed extras rejected',()=>{
 for(const tail of ['Tax: 6 Tax: 7','Tax: 6.123','Shipping: -5','Total: abc','Tax: 5%'])assert.equal(parseFinancialLine('Price: 100 Discount: 20% '+tail),null,tail);
});
test('references normalized and restricted',()=>{
 assert.equal(normalizeOrderReference(' ab-123 '),'AB-123');
 assert.equal(normalizeOrderReference('bad reference'),null);
});
test('activity summarized in cents',()=>{
 assert.deepEqual(summarizeActivity([{day:'2026-11-29',cents:100},{day:'2026-11-29',cents:201},{day:'2026-11-28',cents:800}],'2026-11-29','2026-11-29'),{count:2,cents:301,averageCents:151});
 assert.deepEqual(mismatchAdvice(100,101),{differenceCents:1,matches:false});
});
