import {readFile,writeFile,mkdir,cp,readdir,rm} from 'node:fs/promises';
import {transform} from 'esbuild';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const pkg=JSON.parse(await readFile('package.json','utf8'));
if(!/^\d+\.\d+\.\d+$/.test(pkg.version))throw new Error('Invalid release version');
const files=['index.html','style.css','script.js','calculator-utils.js','productivity-utils.js','workflow-utils.js','intelligence-utils.js','ui-enhancements.js','update-notifier.js','value-hints.js','pwa.js','sw.js','manifest.webmanifest'];
const source=new Map();
for(const file of files)source.set(file,await readFile(file,'utf8'));
const hash=createHash('sha256');
for(const [file,body] of source)hash.update(file).update(body);
for(const file of (await readdir('fonts')).sort())hash.update(file).update(await readFile('fonts/'+file));
const revision=hash.digest('hex').slice(0,12);
const date=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Manila',month:'short',day:'numeric',year:'numeric'}).format(new Date());
source.set('update-notifier.js',source.get('update-notifier.js').replace(/const APP_VERSION = '[^']+';/,"const APP_VERSION = '"+pkg.version+"';").replace(/const APP_UPDATED = '[^']+';/,"const APP_UPDATED = '"+date+"';"));
source.set('sw.js',source.get('sw.js').replace(/const CACHE = PREFIX \+ '[^']+';/,"const CACHE = PREFIX + 'v"+pkg.version+"-"+revision+"';"));
await rm('_site',{recursive:true,force:true});
await mkdir('_site',{recursive:true});
let before=0,after=0;
for(const [file,body] of source){
 const loader=file.endsWith('.css')?'css':file.endsWith('.js')?'js':null;
 const output=loader?(await transform(body,{loader,minifyWhitespace:true,minifySyntax:true,minifyIdentifiers:false,legalComments:'inline',target:'es2022'})).code:body;
 before+=Buffer.byteLength(body);after+=Buffer.byteLength(output);
 await writeFile('_site/'+file,output);
}
for(const dir of ['fonts','icons','mascots'])await cp(dir,'_site/'+dir,{recursive:true});
// Convert the existing licensed font files without changing glyphs or weights.
let fontBefore=0,fontAfter=0;
for(const file of (await readdir('_site/fonts')).filter(f=>f.endsWith('.woff'))){
 const input='_site/fonts/'+file, output=input+'2';
 fontBefore+=(await readFile(input)).length;
 execFileSync(process.env.FONT_PYTHON||'python3',['-c','from fontTools.ttLib import TTFont; import sys; f=TTFont(sys.argv[1]); f.flavor="woff2"; f.save(sys.argv[2])',input,output],{stdio:'inherit'});
 fontAfter+=(await readFile(output)).length;
}
if(!fontBefore||fontAfter>=fontBefore)throw new Error('Expected WOFF2 font savings');
for(const file of ['index.html','sw.js','fonts/fonts.css']){
 const path='_site/'+file;
 let body=(await readFile(path,'utf8')).replace(/\.woff(?!2)/g,'.woff2').replace(/font\/woff(?!2)/g,'font/woff2').replace(/format\("woff"\)/g,'format("woff2")');
 if(file.endsWith('.css'))body=(await transform(body,{loader:'css',minify:true,legalComments:'inline'})).code;
 await writeFile(path,body);
}
for(const file of (await readdir('_site/fonts')).filter(f=>f.endsWith('.woff')))await rm('_site/fonts/'+file);
console.log(JSON.stringify({fontBefore,fontAfter,fontSaved:fontBefore-fontAfter}));
await writeFile('_site/.nojekyll','');
await writeFile('_site/release.json',JSON.stringify({version:pkg.version,revision,date})+'\n');
console.log(JSON.stringify({version:pkg.version,revision,beforeBytes:before,afterBytes:after,savedBytes:before-after},null,2));
