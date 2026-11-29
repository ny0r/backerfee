import {readFile,writeFile,mkdir,cp} from 'node:fs/promises';
import {transform} from 'esbuild';
import {createHash} from 'node:crypto';
const pkg=JSON.parse(await readFile('package.json','utf8'));
if(!/^\d+\.\d+\.\d+$/.test(pkg.version))throw new Error('Invalid release version');
const files=['index.html','style.css','script.js','calculator-utils.js','productivity-utils.js','workflow-utils.js','ui-enhancements.js','update-notifier.js','value-hints.js','pwa.js','sw.js','manifest.webmanifest'];
const source=new Map();
for(const file of files)source.set(file,await readFile(file,'utf8'));
const hash=createHash('sha256');
for(const [file,body] of source)hash.update(file).update(body);
const revision=hash.digest('hex').slice(0,12);
const date=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Manila',month:'short',day:'numeric',year:'numeric'}).format(new Date());
source.set('update-notifier.js',source.get('update-notifier.js').replace(/const APP_VERSION = '[^']+';/,"const APP_VERSION = '"+pkg.version+"';").replace(/const APP_UPDATED = '[^']+';/,"const APP_UPDATED = '"+date+"';"));
source.set('sw.js',source.get('sw.js').replace(/const CACHE = PREFIX \+ '[^']+';/,"const CACHE = PREFIX + 'v"+pkg.version+"-"+revision+"';"));
await mkdir('_site',{recursive:true});
let before=0,after=0;
for(const [file,body] of source){
 const loader=file.endsWith('.css')?'css':file.endsWith('.js')?'js':null;
 const output=loader?(await transform(body,{loader,minifyWhitespace:true,minifySyntax:true,minifyIdentifiers:false,legalComments:'inline',target:'es2022'})).code:body;
 before+=Buffer.byteLength(body);after+=Buffer.byteLength(output);
 await writeFile('_site/'+file,output);
}
for(const dir of ['fonts','icons','mascots'])await cp(dir,'_site/'+dir,{recursive:true});
await writeFile('_site/.nojekyll','');
await writeFile('_site/release.json',JSON.stringify({version:pkg.version,revision,date})+'\n');
console.log(JSON.stringify({version:pkg.version,revision,beforeBytes:before,afterBytes:after,savedBytes:before-after},null,2));
