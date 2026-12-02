// Prototype diagnosis: exercise the real worker's port handlers in both delivery orders.
// The reversed order is a controlled scheduling probe, not proof of the live stall's cause.
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
const source = await readFile(new URL('./extension/background.js', import.meta.url), 'utf8');
const event = () => ({listeners: [], addListener(fn) {this.listeners.push(fn);}});
function port(role) {
  return {name: `${role}:experiment-token`, sender: {id: 'own-extension', tab: {id: 7}, url: role === 'card' ? 'chrome-extension://own-extension/card.html' : 'https://example.test/'},
    onMessage: event(), onDisconnect: event(), messages: [],
    postMessage(msg) {this.messages.push(msg);}, disconnect() {for (const fn of this.onDisconnect.listeners) fn();}};
}
let failed = 0;
for (const order of [['host', 'card'], ['card', 'host']]) {
  const chrome = {runtime: {id: 'own-extension', onConnect: event(), onInstalled: event()}, contextMenus: {onClicked: event()}, action: {onClicked: event()}};
  runInNewContext(source, {chrome, URL});
  const ports = {host: port('host'), card: port('card')};
  for (const role of order) chrome.runtime.onConnect.listeners[0](ports[role]);
  try {
    assert.ok(ports.host.messages.some(m => m.type === 'ready'), 'host never received ready; loading notice cannot disappear');
    console.log('PASS', order.join(' -> '));
  } catch (e) {failed++; console.log('FAIL', order.join(' -> '), e.message);}
}
process.exitCode = failed ? 1 : 0;
