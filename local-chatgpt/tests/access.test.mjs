import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { phoneConfig, requestAccess } from '../src/access.mjs';
import { createApp } from '../src/server.mjs';

const origin = 'https://study.example-tailnet.ts.net';
const login = 'owner@example.com';
const config = phoneConfig({ origin, login });
const request = (headers, url='/api/status') => ({headers,url,socket:{remoteAddress:'127.0.0.1'}});
const remote = {host:new URL(origin).host,'tailscale-user-login':login};

test('only the configured Tailscale identity and exact HTTPS origin have phone access', () => {
  assert.equal(requestAccess(request(remote),3210,config).local,false);
  for (const headers of [{host:remote.host},{...remote,'tailscale-user-login':'other@example.com'},{...remote,origin:'https://evil.example'},{...remote,host:'evil.example'}]) {
    assert.throws(() => requestAccess(request(headers),3210,config), e => e.status===403);
  }
  assert.throws(() => requestAccess(request(remote),3210,null), e => e.status===403);
  assert.throws(() => phoneConfig({origin:'http://study.example-tailnet.ts.net',login}));
});
test('proxied requests cannot use localhost or reach ChatGPT account-management routes', () => {
  const local = request({host:'127.0.0.1:3210'});
  assert.equal(requestAccess(local,3210,config).local,true);
  for (const header of ['tailscale-user-login','x-forwarded-for','forwarded']) {
    assert.throws(() => requestAccess(request({...local.headers,[header]:'anything'}),3210,config), e=>e.status===403);
  }
  for (const route of ['/auth/callback','/api/auth/start','/api/signout','/api/account','/api/phone-access']) {
    assert.throws(() => requestAccess(request(remote,route),3210,config),e=>e.status===403);
  }
  assert.throws(() => requestAccess({...local,socket:{remoteAddress:'100.64.0.10'}},3210,config),e=>e.status===403);
});
test('remote API access shares saved topics while account actions and missing identity are blocked',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'ds-phone-'));
  const app=await createApp({directory,port:0});
  t.after(async()=>{await app.close();fs.rmSync(directory,{recursive:true,force:true});});
  app.storage.write('phone-access.json',config);
  const call=(route,headers=remote,data)=>new Promise((resolve,reject)=>{
    const req=http.request(app.origin+route,{method:data===undefined?'GET':'POST',headers:{...headers,'X-Doubt-Stack':'1','Content-Type':'application/json'}},res=>{
      let text='';res.on('data',chunk=>text+=chunk);res.on('end',()=>resolve({status:res.statusCode,data:JSON.parse(text)}));
    });req.on('error',reject);req.end(data===undefined?undefined:JSON.stringify(data));
  });
  assert.equal((await call('/api/status')).data.access.local,false);
  assert.equal((await call('/api/status',{host:remote.host})).status,403);
  assert.equal((await call('/api/auth/start',remote,{})).status,403);
  const topic={title:'Shared phone lesson',updated:1};
  assert.equal((await call('/api/db',remote,{op:'set',path:'data/users/local/sphone123',data:topic})).status,200);
  const local={host:new URL(app.origin).host};
  assert.equal((await call('/api/db',local,{op:'get',path:'data/users/local/sphone123'})).data.data.title,topic.title);
  assert.equal((await call('/api/phone-access',local,{enabled:false})).status,200);
  assert.equal((await call('/api/status')).status,403);
});
