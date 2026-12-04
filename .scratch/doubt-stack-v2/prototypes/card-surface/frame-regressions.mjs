// Prototype 22: real-browser idle and streaming regressions. Raw CDP deliberately attaches
// only to the page/frame: a debugger attached to the extension worker masks idle shutdown.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const mode = process.argv[2] || 'idle';
const here = new URL('.', import.meta.url).pathname;
const profile = await mkdtemp(join(tmpdir(), 'ds-frame-regression-'));
const server = createServer((req, res) => res.end(`<!doctype html><html><head><style>body {font:16px/1.6 Arial;margin:20px;} aside {float:right;width:150px;height:340px;background:#eee;margin-left:15px;} p {margin:10px 0;}</style></head><body><aside>Floating figure</aside><p>Reading before the passage. This fixture has a floating box like Wikipedia.</p><p id="passage">A hash table maps keys to buckets. A collision needs a key comparison.</p><p id="after">The following paragraph should remain readable while the answer grows above it.</p>${'<p>More source material below. Scroll here while reading the growing answer.</p>'.repeat(120)}</body></html>`));
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const child = spawn(process.env.DS_CHROME || '/usr/bin/google-chrome', [`--user-data-dir=${profile}`, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--headless=new', '--window-size=700,900', '--no-first-run', '--no-default-browser-check', '--disable-sync', 'about:blank'], {stdio:['ignore','ignore','pipe','pipe','pipe']});
let stderr = ''; child.stderr.on('data', d => stderr += d);
child.on('exit', code => {if(code) console.error(stderr.slice(-1600));});
let sequence = 0, buffer = '';
const waiting = new Map();
for(const pipe of [child.stdio[3],child.stdio[4]]) pipe.on('error',error=>{for(const pending of waiting.values()){clearTimeout(pending.timer);pending.reject(error);}waiting.clear();});
child.stdio[4].on('data', chunk => {
  buffer += chunk.toString();
  let end;
  while ((end = buffer.indexOf('\0')) >= 0) {
    const message = buffer.slice(0,end); buffer = buffer.slice(end+1);
    if (!message) continue;
    const msg = JSON.parse(message), pending = waiting.get(msg.id);
    if (!pending) continue;
    clearTimeout(pending.timer); waiting.delete(msg.id);
    if (msg.error) pending.reject(new Error(msg.error.message)); else pending.resolve(msg.result);
  }
});
const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
  const id=++sequence;
  const timer=setTimeout(()=>{waiting.delete(id);reject(new Error('CDP timeout: '+method));},15000);
  waiting.set(id,{resolve,reject,timer});
  child.stdio[3].write(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})})+'\0');
});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const evaluate=async(sessionId,expression)=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},sessionId);if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description||'Evaluation failed');return r.result.value;};
const click=async(sessionId,point,modifiers=0)=>{for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,x:point.x,y:point.y,button:'left',clickCount:1,modifiers},sessionId);};
const results={date:new Date().toISOString(),mode,observations:[],errors:[]};
const note=(name,value)=>{results.observations.push({name,value});console.log(name,JSON.stringify(value));};
try {
  results.browser=(await send('Browser.getVersion')).product;
  await send('Extensions.loadUnpacked',{path:here+'extension'});
  console.log('Extension installed');
  const {targetId}=await send('Target.createTarget',{url:mode.includes('wiki') ? 'https://en.wikipedia.org/wiki/Hash_table' : `http://127.0.0.1:${server.address().port}`});
  const {sessionId:page}=await send('Target.attachToTarget',{targetId,flatten:true});
  await send('Runtime.enable',{},page);
  await sleep(300);
  if(mode.includes('wiki')) {
    for(let i=0;i<60;i++){if(await evaluate(page,`!!document.querySelector('#mw-content-text p')`))break;await sleep(100);}
    await evaluate(page,`(()=>{const ps=[...document.querySelectorAll('#mw-content-text p')];const p=ps.find(el=>el.textContent.toLowerCase().includes('during lookup'))||ps.find(el=>el.textContent.trim().length>100);p.id='passage';let next=p.nextElementSibling;while(next&&next.tagName!=='P')next=next.nextElementSibling;if(!next)next=ps[ps.indexOf(p)+1];next.id='after';p.scrollIntoView({block:'start'});})()`);
  }
  const point=await evaluate(page,`(()=>{const r=document.querySelector('#passage').getBoundingClientRect();return {x:r.x+30,y:r.y+12};})()`);
  await click(page,point,1);
  let iframe;
  for(let i=0;i<30;i++) {
    const targets=(await send('Target.getTargets')).targetInfos;
    iframe=targets.find(t=>t.type==='iframe'&&t.url.includes('/card.html'));
    if(iframe)break;await sleep(100);
  }
  assert.ok(iframe,'No extension frame target');
  const {sessionId:card}=await send('Target.attachToTarget',{targetId:iframe.targetId,flatten:true});
  await send('Runtime.enable',{},card);
  for(let i=0;i<30;i++){if(await evaluate(card,`!!document.querySelector('textarea')`))break;await sleep(100);}
  assert.ok(await evaluate(card,`!!document.querySelector('textarea')`),'Frame did not load');
  if(mode==='idle') {
    await evaluate(card,`document.querySelector('textarea').focus()`);
    await send('Input.insertText',{text:'Idle draft must survive'},page);
    const workerBefore=(await send('Target.getTargets')).targetInfos.filter(t=>t.type==='service_worker').map(t=>t.targetId);
    const start=Date.now();
    note('initial',await evaluate(page,`({notice:document.querySelector('doubt-stack-slot').shadowRoot.querySelector('.loading').hidden,frameLoaded:true})`));
    console.log('Waiting 36 seconds with no extension-worker debugger attached');
    await sleep(36000);
    const state=await evaluate(card,`({text:document.body.innerText.slice(0,160),draft:document.querySelector('textarea')?.value})`);
    note('after idle',{elapsedMs:Date.now()-start,workerBefore,workerAfter:(await send('Target.getTargets')).targetInfos.filter(t=>t.type==='service_worker').map(t=>t.targetId),frameStillPresent:(await send('Target.getTargets')).targetInfos.some(t=>t.targetId===iframe.targetId),...state});
    assert.equal(state.draft,'Idle draft must survive','Idle connection closed and erased the frame editor');
    await send('Input.insertText',{text:' still editable'},page);
    assert.equal(await evaluate(card,`document.querySelector('textarea').value`),'Idle draft must survive still editable');
  } else {
    const point=await evaluate(card,`(()=>{const b=[...document.querySelectorAll('button')].find(el=>el.textContent==='Stream long answer');const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    note('frame geometry',await evaluate(page,`(()=>{const h=document.querySelector('doubt-stack-slot');return {width:h.getBoundingClientRect().width,height:h.getBoundingClientRect().height,viewport:innerWidth};})()`));
    // Input events are dispatched on the frame session using frame-local coordinates.
    await click(card,point);
    await sleep(300);
    await evaluate(page,`document.querySelector('#after').scrollIntoView({block:'center'})`);
    const samples=await evaluate(page,`new Promise(resolve=>{const samples=[];const begin=performance.now();function sample(){const host=document.querySelector('doubt-stack-slot');samples.push({ms:Math.round(performance.now()-begin),y:document.querySelector('#after').getBoundingClientRect().top,scroll:scrollY,height:host.shadowRoot.querySelector('iframe').getBoundingClientRect().height,width:host.getBoundingClientRect().width});if(performance.now()-begin<2200)requestAnimationFrame(sample);else resolve(samples);}requestAnimationFrame(sample);})`);
    const ys=samples.map(s=>s.y),heights=samples.map(s=>s.height);
    const summary={samples:samples.length,readingDrift:Math.max(...ys)-Math.min(...ys),heightGrowth:heights.at(-1)-heights[0],heightShrinks:samples.filter((s,i)=>i&&s.height<samples[i-1].height-1).length,scrollReversals:samples.filter((s,i)=>i&&s.scroll<samples[i-1].scroll-1).length};
    note('streaming',summary); results.samples=samples;
    assert.ok(summary.heightGrowth>400,'Frame failed to grow with the streamed answer');
    assert.ok(summary.readingDrift<4,`Reading position flickered by ${summary.readingDrift}px`);
  }
} catch(e){results.errors.push(e.message);process.exitCode=1;console.error('FAIL',e.message);}
finally {
  await writeFile(here+`frame-${mode}-observations.json`,JSON.stringify(results,null,2)+'\n');
  await send('Browser.close').catch(()=>{});child.kill('SIGKILL');child.stderr.destroy();child.unref();server.closeAllConnections();server.close();
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
