// usage: node timed.mjs <outfile> <cwd> -- cmd args...   (stdin closed unless STDIN_FILE is set)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const [out, cwd, dd, cmd, ...args] = process.argv.slice(2);
const t0 = performance.now();
const ws = fs.createWriteStream(out);
const child = spawn(cmd, args, { cwd, stdio: [process.env.STDIN_FILE ? fs.openSync(process.env.STDIN_FILE, 'r') : 'ignore', 'pipe', 'pipe'] });
let buf = '', ebuf = '';
const stamp = () => ((performance.now() - t0) / 1000).toFixed(2);
child.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { ws.write(`${stamp()}\t${buf.slice(0, i)}\n`); buf = buf.slice(i + 1); } });
child.stderr.on('data', d => { ebuf += d; });
child.on('exit', (c, s) => { if (buf) ws.write(`${stamp()}\t${buf}\n`); ws.write(`${stamp()}\tEXIT ${c} ${s}\n`); fs.writeFileSync(out + '.err', ebuf); ws.end(); });
