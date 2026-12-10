#!/usr/bin/env node
import fs from 'node:fs';
const args = process.argv.slice(2);
if (process.env.FAKE_T3_LOG) fs.appendFileSync(process.env.FAKE_T3_LOG, JSON.stringify(args) + '\n');
if (args.length !== 4 || args[0] !== 'thread' || args[1] !== 'show' || args[3] !== '--json' || !/^[a-f0-9-]{36}$/.test(args[2])) process.exit(2);
process.stdout.write(JSON.stringify({ thread: { title: 'Fixture T3 conversation' }, messages: [{ role: 'user', text: 'Earlier unmounted user turn' }, { role: 'assistant', text: 'Full fixture answer' }], error: null }));
