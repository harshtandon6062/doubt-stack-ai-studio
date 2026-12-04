// Focused check at the card's actual runtime-port disconnect/resume seam. This checks
// data/action retention; the raw-browser idle probe is still required for browser behaviour.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
const source = await readFile(new URL('./extension/card.js', import.meta.url), 'utf8');
const event = () => ({listeners: [], addListener(fn) {this.listeners.push(fn);}});
const ports = [], timers = [];
let emit, paints = 0;
let editor = {values: [], focus: null};
const boot = {isConnected: true, remove() {this.isConnected=false;}};
const chrome = {runtime: {connect() {
  const port = {messages: [], onMessage: event(), onDisconnect: event(), postMessage(msg) {this.messages.push(msg);}};
  ports.push(port); return port;
}}};
runInNewContext(source, {
  chrome, location: {hash:'#test-card'},
  document: {querySelector() {return boot;}, body: {prepend() {boot.isConnected=true;}}},
  DSCardView: {create(root, send) {emit=send;return {wrap: {}, snapshot() {return structuredClone(editor);}, paint(state, keep) {paints++;editor=structuredClone(keep);}, focus() {}, text() {}};}},
  ResizeObserver: class {observe() {}},
  setTimeout(fn) {timers.push(fn);}
});
const deliver = (port, msg) => port.onMessage.listeners.forEach(fn=>fn(msg));
const disconnect = port => port.onDisconnect.listeners.forEach(fn=>fn());
deliver(ports[0], {type:'paint', state:{}, keep:{values:[['draft','Saved before idle']],focus:{key:'draft',s:17,e:17}}});
editor = {values:[['draft','Saved before idle plus unreported input']],focus:{key:'draft',s:8,e:8}};
disconnect(ports[0]);
assert.equal(boot.isConnected,false,'Disconnect must not replace the editor with an error');
emit({type:'action',action:'ask',payload:{q:'Question entered during reconnect'}});
assert.equal(timers.length,1);
timers.shift()();
assert.equal(ports.length,2);
emit({type:'action',action:'approval',payload:{}});
assert.equal(ports[1].messages.length,0,'Actions must wait until both ports are paired, not merely opened');
deliver(ports[1], {type:'paint',state:{},resume:true,keep:{values:[['draft','Stale parent copy']],focus:null}});
assert.equal(editor.values[0][1],'Saved before idle plus unreported input');
assert.equal(editor.focus.s,8);
assert.ok(ports[1].messages.some(msg=>msg.type==='action'&&msg.action==='ask'),'Action entered during reconnect must be delivered');
assert.ok(ports[1].messages.some(msg=>msg.type==='inputs'&&msg.keep.values[0][1]===editor.values[0][1]));
console.log('PASS worker reconnect retains draft, caret and queued action');
disconnect(ports[0]);
assert.equal(timers.length,0,'A stale port must not trigger another reconnect');
disconnect(ports[1]);timers.shift()();
deliver(ports[2],{type:'paint',state:{},resume:true,keep:{values:[],focus:null}});
assert.equal(editor.values[0][1],'Saved before idle plus unreported input');
assert.equal(paints,3);
console.log('PASS repeated reconnect and stale-port guard');
