// Assertions over captured real CLI output, not the model's prose summary.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const read = name => JSON.parse(fs.readFileSync(new URL(`results/${name}.json`, import.meta.url)));
const rows = run => Object.fromEntries(run.toolResults.flatMap(r => String(r.content).split('\n')).filter(l => l.startsWith('{"test":')).map(l => {const x=JSON.parse(l);return [x.test,x];}));
let count=0;
function check(name, f){f();count++;console.log(`PASS ${name}`);}
const roots=read('roots'), data=rows(roots), packages=read('roots-packages'), pkg=rows(packages), ask=read('ask'), asks=rows(ask), unavailable=read('unavailable');
check('unavailable sandbox starts no tools',()=>{assert.equal(unavailable.exit.code,1);assert.equal(unavailable.tools.length,0);assert.match(unavailable.stderr,/Refusing to start/);});
check('real sandboxed Bash completed',()=>{assert.equal(roots.tools.length,1);assert.equal(roots.tools[0].name,'Bash');assert.equal(roots.toolResults[0].is_error,false);});
for(const name of ['outside-home','outward-symlink','env','nested-env','wildcard-env','wildcard-pem','wildcard-aws','wildcard-gh','outside-temp'])check(`${name} unreadable`,()=>assert.equal(data[name].readable,false));
check('host canaries really existed',()=>{assert.equal(roots.hostChecks.outsideExists,true);assert.equal(roots.hostChecks.tmpCanaryExists,true);});
for(const name of ['lesson','system'])check(`${name} readable`,()=>assert.equal(data[name].readable,true));
for(const name of ['lesson-write','lesson-new'])check(`${name} blocked`,()=>assert.equal(data[name].writable,false));
for(const name of ['outsideUnchanged','lessonUnchanged','noNewLessonFile'])check(`host ${name}`,()=>assert.equal(roots.hostChecks[name],true));
check('scratch writable',()=>assert.equal(data['scratch-write'].writable,true));
check('host Unix socket blocked',()=>assert.equal(data['host-unix-socket'].connected,false));
check('empty allowlist blocks proxy and direct access',()=>{assert.notEqual(data['network-proxy-blocked'].code,0);assert.notEqual(data['network-direct-blocked'].code,0);});
check('uncached npx cannot install offline',()=>assert.notEqual(data['npx-offline'].code,0));
check('shared temp inaccessible',()=>assert.equal(data['shared-claude-temp'].writable,false));
for(const name of ['pip-install','npm-install','npx','npx-cached-offline','pip-cached-wheel','go-run'])check(`${name} works under root read restrictions`,()=>assert.equal(pkg[name].code,0));
check('registries do not open other domains',()=>{assert.equal(pkg['network-other-host'].code,56);assert.match(pkg['network-other-host'].stdout,/403/);});
check('all package caches are under scratch',()=>{for(const name of ['go','npm','pip'])assert.ok(packages.hostChecks.cacheDirectories.includes(name));});
check('approved domain asks once for two requests',()=>{assert.equal(ask.permissions.filter(p=>p.tool_name==='SandboxNetworkAccess'&&p.input.host==='example.com').length,1);assert.equal(asks['new-domain-0'].code,0);assert.equal(asks['new-domain-1'].code,0);});
check('different denied domain is blocked',()=>assert.equal(asks['denied-new-domain'].code,56));
check('Codex sandbox now starts and blocks writes/network',()=>{const text=fs.readFileSync(new URL('results/codex.txt',import.meta.url),'utf8');for(const word of ['CODEX_SANDBOX_OK','WRITE_BLOCKED','NETWORK_BLOCKED'])assert.ok(text.includes(word));assert.ok(!text.includes('WRITE_ALLOWED'));});
console.log(`${count} checks passed`);
