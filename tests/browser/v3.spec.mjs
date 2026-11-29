import assert from 'node:assert/strict';
import { chromium, firefox, webkit } from 'playwright';
const engine={chromium,firefox,webkit}[process.env.BROWSER||'chromium'];
const browser=await engine.launch({headless:true});
try {
 for(const width of [1440,375,320]){
  const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'});
  const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(process.env.BASE_URL||'http://127.0.0.1:4173/');
  await page.locator('#v3Tools summary').click();
  await page.locator('#v3Paste').fill('100, 20%');
  await page.locator('#v3Import').click();
  assert.equal(Number(await page.locator('#discount').inputValue()),20);
  assert.equal(Number(await page.locator('#adjAmount').inputValue()),80);
  assert.equal(await page.locator('#copyBtn').isDisabled(),true);
  await page.locator('#adjTax').fill('6.20');
  await page.locator('#adjMintedTotal').fill('86.20');
  assert.equal(await page.locator('#copyBtn').isEnabled(),true);
  await page.locator('#v3SaveHistory').click();
  assert.equal(await page.locator('#v3History option').count(),2);
  await page.locator('#v3SavePreset').click();
  assert.equal(await page.locator('#v3Presets option').count(),2);
  await page.locator('#v3Compact').check();
  await page.locator('#v3Mascot').uncheck();
  assert.equal(await page.locator('#v3MascotPreview').isVisible(),true);
  await page.locator('#v3TemplateName').fill('Test');
  await page.locator('#v3TemplateBody').fill('Fee: {fee}. {taxStatement}');
  await page.locator('#v3SaveTemplate').click();
  await page.locator('#v3ApplyTemplate').click();
  assert.match(await page.locator('#noteText').inputValue(),/86\.20/);
  await page.reload();
  await page.locator('#v3Tools summary').click();
  assert.equal(await page.locator('#v3Compact').isChecked(),true);
  await page.locator('#v3Paste').fill('Holiday, 49.99, 15%\nBirthday, 100, 20%');
  await page.locator('#v3Import').click();
  assert.equal(await page.locator('.batch-row').count(),2);
  assert.equal(await page.locator('#copyAllNotesBtn').isDisabled(),true);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'No horizontal overflow');
  assert.deepEqual(errors,[]);
  await context.close();
 }
} finally {await browser.close();}
