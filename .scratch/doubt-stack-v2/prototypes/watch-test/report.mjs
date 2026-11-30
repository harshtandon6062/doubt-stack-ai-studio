// Regenerate the review sheet from the experiment's local results; no model calls.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here=dirname(fileURLToPath(import.meta.url)), runs=join(here,'runs');
const manifest=JSON.parse(await readFile(join(runs,'manifest.json'),'utf8'));
const read=async name=>{try{return JSON.parse(await readFile(join(runs,name+'.json'),'utf8'));}catch{return null;}};
const tokens=r=>{const u=r?.usage||{};return `${(u.input_tokens||0)+(u.cache_creation_input_tokens||0)+(u.cache_read_input_tokens||0)} / ${u.output_tokens||0}`;};
const secs=r=>r?(r.elapsedMs/1000).toFixed(1):'—';
let grades={}; try { grades=JSON.parse(await readFile(join(here,'grades.json'),'utf8')).grades; } catch(e) { if(e.code!=='ENOENT') throw e; }
const names=['Haiku claims','Opus judge','Sonnet judge'];
const rows=[], flags=[], metrics=[]; let n=0, incomplete=0;
for(const l of manifest){
 const records=await Promise.all(['extract','claude-opus-5-5','claude-sonnet-5-5'].map(s=>read(l.id+'--'+s)));
 rows.push(`## ${l.title.replace(/ - [^ ]+@gmail.com - Gmail/,' - Gmail')}\n\nSaved ${l.captured}; ${l.units.length-1} tutor answer(s).\n\n| Stage | Input / output tokens | Seconds | Shown / rejected flags |\n|---|---:|---:|---:|`);
 for(let i=0;i<records.length;i++){
  const r=records[i], model=i===1?'claude-opus-5-5':'claude-sonnet-5-5';
  if(!r?.ok)incomplete++;
  const shown=i?await read(l.id+'--'+model+'--shown'):null;
  metrics.push({lesson:l.id,stage:names[i],model:r?.actualModel,ok:!!r?.ok,inputTokens:r?Number(tokens(r).split(' / ')[0]):null,outputTokens:r?.usage?.output_tokens,elapsedMs:r?.elapsedMs,costUsd:r?.costUsd,toolCalls:r?.events?.filter(e=>e.type==='assistant').flatMap(e=>e.message.content).filter(c=>c.type==='tool_use').length,shown:shown?.flags.length,rejected:shown?.rejected.length});
  rows.push(`| ${names[i]} | ${r?tokens(r):'pending'} | ${secs(r)} | ${i?`${shown?.flags.length??'pending'} / ${shown?.rejected.length??'pending'}`:'—'} |`);
  for(const f of shown?.flags||[])flags.push({id:`F${String(++n).padStart(2,'0')}`,lesson:l.id,title:l.title,judge:model,...f});
 }
 if(records.slice(1).every(r=>r?.ok&&r.data.flags.length===0))rows.push('\nBoth judges returned no flags. No human grade requested for this Lesson.');
}
const graded=flags.length>0&&flags.every(f=>['real catch','false flag','too trivial'].includes(grades[f.id]));
let s=`# Watch test — review sheet\n\nStatus: ${incomplete?'scan incomplete':graded?'graded by Harsh, 30 Nov 2026':'awaiting Harsh’s grades'}. This is a throwaway experiment, not a v2 feature decision.\n\n${graded?'All nine grades are recorded in grades.json; the verdict follows the flags.':'Grade each flag **real catch**, **false flag**, or **too trivial**. You can reply here using the F IDs.'} Judge identity is recorded for the comparison; duplicate flags from the two judges can share a grade if they make the same claim with equivalent evidence. Zero flags does not prove a page correct.\n\n## Method and limits\n\nThe original 11 Lessons (28–29 Nov) are read from ~/DoubtStack, including every saved tutor answer, without modifying them. The two Lessons added on 30 Nov are excluded. Haiku 5.5 extracts at most 12 candidates per Lesson. Each judge receives identical full page text, all tutor answers and those candidates, in an independent call; Opus 5.5 and Sonnet 5.5 cannot see each other’s verdict. Actual model IDs are checked. The cap is three flags per entire Lesson, stricter than the ticket’s per-page/response cap. No GPT arm.\n\nWebSearch/WebFetch are the only judge tools; extraction has none. Connectors, local reads, shell and writes are unavailable to the models. External evidence must appear verbatim with its URL in this run’s web tool output; contradictory quotes must match supplied units (whitespace normalized); code/calculation evidence must be complete with expected output. These are structural checks, not proof of truth. Rejected evidence is retained in local raw results and not shown as a flag. Human grading still decides truth and usefulness.\n\nTiming includes CLI startup, model reasoning and tools, excluding queue time. Input tokens include cache creation and cache reads; output includes thinking. Extraction is shared once by both arms. CLI dollar estimates describe API equivalents, not a charge to the Pro plan. The small, unlabelled corpus and 12-candidate cap cannot measure recall or missed errors. A good precision score on very few flags is inconclusive. One response included prose before fenced JSON; the original fenced object was recovered without a new model call, and the scan resumed from completed-call caches. Any interrupted call without a saved result is excluded from the measured totals (unmeasured experiment overhead). Full private captures and tool traces remain in ignored runs/.\n\n## Grading criteria\n\nStarting bar: strictly more than half the flags must be real catches, and no Lesson may have more than one false flag. “Too trivial” does not count as a real catch. Apply the same grades to each arm; compare useful catches, false flags, tokens and latency, with the shared extraction cost counted once per proposed deployment. Do not decide Watch’s inclusion before the grades arrive.\n\n`;
s+=rows.join('\n')+`\n\n## ${graded?'Graded flags':'Flags to grade'}\n`;
for(const f of flags){
 s+=`\n### ${f.id}: ${f.title.replace(/ - [^ ]+@gmail.com - Gmail/,' - Gmail')}\n\nJudge: ${f.judge}; passage: ${f.unit}.\n\n**Tutor disagrees**\n\n> ${f.quote.replace(/\n/g,'\n> ')}\n\n${f.explanation}\n\nEvidence (${f.evidence.kind}):\n\n`;
 const e=f.evidence;
 if(e.kind==='external')s+=`> ${e.quote.replace(/\n/g,'\n> ')}\n\n[Evidence source](${e.url})\n`;
 else if(e.kind==='contradiction')s+=`${e.unit1}:\n\n> ${e.quote1.replace(/\n/g,'\n> ')}\n\n${e.unit2}:\n\n> ${e.quote2.replace(/\n/g,'\n> ')}\n`;
 else s+=`\`\`\`\n${e.full}\n\`\`\`\n\nExpected: ${e.expected}\n`;
 s+=`\nHarsh’s grade: **${grades[f.id]||'pending'}**\n`;
}
if(!flags.length)s+='\nNo evidence-valid flags yet.\n';
const total=stage=>metrics.filter(m=>m.stage===stage).reduce((a,m)=>({input:a.input+(m.inputTokens||0),output:a.output+(m.outputTokens||0),ms:a.ms+(m.elapsedMs||0),usd:a.usd+(m.costUsd||0),shown:a.shown+(m.shown||0)}),{input:0,output:0,ms:0,usd:0,shown:0});
s+='\n## Arm totals (judge stages only)\n\n| Stage | Input / output tokens | Sum of call seconds | API-equivalent USD | Shown flags |\n|---|---:|---:|---:|---:|\n';
for(const stage of names){const t=total(stage);s+=`| ${stage} | ${t.input} / ${t.output} | ${(t.ms/1000).toFixed(1)} | ${t.usd.toFixed(4)} | ${stage===names[0]?'—':t.shown} |\n`;}
s+='\nThese are sums across calls, not wall-clock runtime or Pro charges. Each deployment arm also needs the shared Haiku extraction. Grades and the interpretation of this comparison follow below when all flags have been graded.\n';
const counts=model=>{const fs=flags.filter(f=>f.judge===model);return {total:fs.length,real:fs.filter(f=>grades[f.id]==='real catch').length,trivial:fs.filter(f=>grades[f.id]==='too trivial').length,false:fs.filter(f=>grades[f.id]==='false flag').length};};
if(graded){
 s+='\n## Harsh’s grades and verdict\n\nHarsh graded F01, F02, F03, F04 and F09 as real catches; F05, F06, F07 and F08 as too trivial. No false flags. His “34” was interpreted as F03 and F04.\n\n| Judge | Real catches | Too trivial | False flags | Real / all flags |\n|---|---:|---:|---:|---:|\n';
 for(const model of ['claude-opus-5-5','claude-sonnet-5-5']){const c=counts(model);s+=`| ${model} | ${c.real} | ${c.trivial} | ${c.false} | ${c.real}/${c.total} (${(100*c.real/c.total).toFixed(1)}%) |\n`;}
 s+='\nSonnet meets the starting bar: 5/8 flags are real catches, with no false flags on any Lesson. Opus does not: its only flag is too trivial. Sonnet’s five real flag instances cover four distinct issues: F02 and F03 repeat the same Claude-on-Mac issue in the Source and a tutor answer. Both judges’ WhatsApp flags (F07/F08) were too trivial. Overall: five real and four trivial flags, zero false flags.\n\nThe cheaper split worked better on this corpus: Haiku → Sonnet found all the useful catches; Haiku → Opus found none. Keep Watch eligible as an opt-in v2 feature, using Haiku → Sonnet as the tested candidate. Ticket 10 still owns the release scope. Do not mandate Opus as the checker on the assumption that it will be better. This resolves ticket 19’s experiment, not the final release decision.\n\nThe evidence is limited to one run on 11 saved Lessons: it does not establish missed-error rates, general model superiority or consistent performance on future Sources. Three of Sonnet’s eight flags were still trivial, so relevance and repeat suppression remain concerns for the spec.\n';
}
await writeFile(join(here,'metrics.json'),JSON.stringify(metrics,null,2)+'\n');
await writeFile(join(here,'review.md'),s);
await writeFile(join(runs,'flags-to-grade.json'),JSON.stringify(flags,null,2));
const arms=['claude-opus-5-5','claude-sonnet-5-5'].map(model=>({name:model.split('-')[1]+' 5.5',...counts(model)}));
const max=Math.max(1,...arms.map(a=>a.total));
const html=`<!doctype html><meta charset="utf-8"><style>.note{color:var(--muted-foreground);font-size:13px;margin-bottom:16px}.row{display:grid;grid-template-columns:90px 1fr 90px;gap:12px;align-items:center;margin:16px 0}.track{height:22px;background:var(--secondary);border-radius:var(--radius);display:flex;overflow:hidden}.bar{height:22px}.count{text-align:right;font-variant-numeric:tabular-nums;font-size:13px}</style><div class="note">${graded?'Graded by Harsh':'Awaiting grades'} · 11 Lessons · <span style="color:var(--chart-1)">■ Real catch</span> · <span style="color:var(--chart-2)">■ Too trivial</span></div>${arms.map(a=>`<div class="row"><span>${a.name}</span><div class="track"><div class="bar" style="width:${100*a.real/max}%;background:var(--chart-1)"></div><div class="bar" style="width:${100*a.trivial/max}%;background:var(--chart-2)"></div></div><span class="count">${a.real} real / ${a.trivial} trivial</span></div>`).join('')}<div class="note">No false flags. Counts include one useful issue repeated in the page and a tutor answer. Missed mistakes were not measured.</div>`;
await writeFile(join(here,'comparison.html'),html);
console.log(`${manifest.length} Lessons; ${flags.length} flags; ${incomplete} incomplete stages. Review: ${join(here,'review.md')}`);
