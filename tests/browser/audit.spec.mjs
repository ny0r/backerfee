import { chromium } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';
import { mkdir,writeFile } from 'node:fs/promises';
const browser=await chromium.launch({headless:true});
try{
 const findings=[];
 for(const width of [1440,375]){
  const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'});
  const page=await context.newPage();
  await page.goto(process.env.BASE_URL||'http://127.0.0.1:4173/');
  await page.locator('#v31OpenTools').click();
  await page.locator('#w33History summary').click();
  await page.locator('#v4Orders summary').click();
  await page.locator('#v4Dashboard summary').click();
  await page.locator('details:has(#v4Backup) > summary').click();
  await page.locator('.w32-shortcuts summary').click();
  for(const theme of ['light','dark']){
   if(await page.locator('html').getAttribute('data-theme')!==theme)await page.locator('#themeBtn').click();
   for(const mode of ['Single','Batch']){
    await page.locator('#mode'+mode+'Btn').click();
    await page.locator('#mode'+mode+'Btn').blur();
    await page.mouse.move(0,0);
    await page.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{}))));
    const result=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']).analyze();
    findings.push({width,theme,mode,violations:result.violations,incomplete:result.incomplete});
   }
  }
  await context.close();
 }
 await mkdir('artifacts/audit',{recursive:true});
 await writeFile('artifacts/audit/axe.json',JSON.stringify(findings,null,2));
 console.log(JSON.stringify(findings.map(x=>({width:x.width,theme:x.theme,mode:x.mode,violations:x.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>({target:n.target,reason:n.failureSummary}))}))})),null,2));
 if(findings.some(x=>x.violations.length)) process.exitCode=1;
}finally{await browser.close();}
