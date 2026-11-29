import test from 'node:test';
import assert from 'node:assert/strict';
import {parseOrderLine,freshBatchCopy,bulkDiscount,moveRow,dailySummary} from '../workflow-utils.js';
test('explicit clipboard labels and ambiguous inputs',()=>{
 assert.equal(parseOrderLine('Original price: $100.00 Discount: 20%').discount,'20');
 assert.equal(parseOrderLine('Price: $100 Price: $200 Discount: 20%'),null);
 assert.equal(parseOrderLine('Price: $100'),null);
 assert.equal(parseOrderLine('Holiday, 49.99, 15%').name,'Holiday');
});
test('duplicate and bulk changes never copy confirmation',()=>{
 const row={id:1,name:'Test',backer:'100',discount:'20',tax:'6.20',mintedTotal:'86.20',taxEdited:true,amountEdited:true};
 const copy=freshBatchCopy(row,2);
 assert.equal(copy.id,2);assert.equal(copy.taxEdited,false);assert.equal(copy.mintedTotal,'');
 const edited=bulkDiscount([row],'25')[0];assert.equal(edited.taxEdited,false);assert.equal(edited.mintedTotal,'');
 assert.throws(()=>bulkDiscount([row],'101'));
 assert.deepEqual(moveRow([1,2,3],0,2),[2,3,1]);
});
test('daily activity totals use integer cents',()=>assert.deepEqual(dailySummary([{day:'today',cents:8620},{day:'today',cents:100},{day:'yesterday',cents:50}],'today'),{count:2,cents:8720}));
