const {chromium}=require('playwright'), assert=require('node:assert/strict'),fs=require('fs');
(async()=>{const b=await chromium.launch({headless:true});try{
 const p=await b.newPage({viewport:{width:1440,height:980}});p.setDefaultTimeout(4000);
 const errors=[];p.on('pageerror',e=>{errors.push(e.message);console.log(e.message)});
 await p.goto('http://127.0.0.1:3150/');
 const el=id=>p.locator('#'+id),click=id=>el(id).click(),to=id=>p.locator('a[href="#'+id+'"]').click();
 const file=(id,data)=>el(id).setInputFiles({name:'data.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
 await to('editor');
 await el('revision').fill('team-1');await el('minimum').fill('80');await el('max_drop').fill('2');
 await click('add-service');const inputs=p.locator('.service-row').last().locator('input');
 await inputs.first().fill('orders');await inputs.last().fill('unit, unit');await click('apply');assert.match(await el('policy-status').textContent(),/distinct/);
 await inputs.last().fill('unit, integration');
 const [download]=await Promise.all([p.waitForEvent('download'),click('export-policy')]);
 const policy=JSON.parse(fs.readFileSync(await download.path()));assert.equal(policy.coverage.minimum,80);
 await click('apply');await el('evaluate').waitFor();assert(await el('use-editor').isChecked());
 const data=JSON.parse(fs.readFileSync('fixtures/catalog-ready.json'));
 for(const [i,c] of [81,84,79,86,89,82].entries()){
  const commit=String(i+1).repeat(40);
  const identity={service:'orders',artifact:data.artifact,commit};
  for(const item of [data,...data.checks,data.rollout,data.rollback])Object.assign(item,identity);
  data.coverage={...identity,percent:c,baseline:85};
  data.checks[0].status=i===2?'failed':'passed';
  await file('evidence-file',data);await click('evaluate');await el('report').waitFor();
  assert.equal(await el('decision').innerText(),[0,2,5].includes(i)?'Blocked':'Ready');
  await click('save');
 }
 await to('history');await el('stats strong'.split(' ')[0]).waitFor();
 assert.equal(await p.locator('#log .stat-line').count(),6);assert.match(await el('diff').textContent(),/Regression/);
 await el('persist').check();await p.reload();await el('history').waitFor();
 assert.equal(await p.locator('#log .stat-line').count(),6);
 for(const width of [320,390,820,1100]){
  await p.setViewportSize({width,height:880});
  for(const tab of ['editor','history','connections','review']){
   await to(tab);await el(tab).waitFor();
   const w=await p.evaluate(()=>document.documentElement.scrollWidth);assert.equal(w,width,tab);
  }
 }
 await to('history');await p.locator('#log button').first().click();await el('report').waitFor();
 assert.equal(await el('service').innerText(),'orders');
 await to('history');await el('persist').uncheck();await p.reload();await el('history').waitFor();assert.equal(await p.locator('#log .stat-line').count(),0);
 await click('demo-history');
 await click('demo-history');
 assert.equal(await p.locator('#log .stat-line').count(),6);
 assert.match(await el('diff').textContent(),/Regression/);
 assert.deepEqual(errors,[]);console.log('Browser workflow passed')
}finally{await b.close()}})()
