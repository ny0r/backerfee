import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {v3Parse,normalizePreferences,readBackup} from '../productivity-utils.js';
test('parses single and named batch rows',()=>{
 assert.deepEqual(v3Parse('100, 20%'),{name:'',backer:'100',discount:'20'});
 assert.deepEqual(v3Parse('Holiday, 49.99, 15%'),{name:'Holiday',backer:'49.99',discount:'15'});
 assert.equal(v3Parse('100, 101%'),null);
 assert.equal(v3Parse('not valid'),null);
});
test('preferences exclude history and drafts and sanitize imported data',()=>{
 assert.deepEqual(normalizePreferences({compact:true,presets:[20,20,101,'25',null],history:[{}],draft:{},mode:'batch'}),{compact:true,mode:'batch',presets:[20]});
 assert.deepEqual(normalizePreferences({templates:[null,{name:'Valid',body:'{fee} {taxStatement}'},{name:'Bad',body:'bad'}]}),{templates:[{name:'Valid',body:'{fee} {taxStatement}'}]});
});
test('backup rejects unknown formats and validates tax rate',()=>{
 assert.throws(()=>readBackup('{}'));
 assert.throws(()=>readBackup('null'));
 const backup=readBackup(JSON.stringify({format:'backerfee-preferences',version:1,preferences:{compact:true},taxRate:'7.75',theme:'dark'}));
 assert.equal(backup.rate,'7.75');assert.equal(backup.theme,'dark');
 assert.throws(()=>readBackup('x'.repeat(300001)));
});
test('release metadata remains synchronized',()=>{
 const pkg=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
 const notifier=readFileSync(new URL('../update-notifier.js',import.meta.url),'utf8');
 const sw=readFileSync(new URL('../sw.js',import.meta.url),'utf8');
 assert.ok(notifier.includes("const APP_VERSION = '"+pkg.version+"'"));
 assert.ok(sw.includes("const CACHE = PREFIX + 'v"+pkg.version+"'"));
 assert.ok(sw.includes("'./productivity-utils.js'"));
});
