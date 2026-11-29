"""Build two transcripts of one T3 Code thread from T3's own database (read-only):
text only (user and assistant messages) and full (plus thinking, commands, tool calls, web searches, edits).
Usage: python3 t3-transcript.py <threadId> <out-dir>
T3's schema is internal and changes often; this matched T3 v0.1.13 (29 Nov 2026)."""
import json, os, sqlite3, sys

tid, out = sys.argv[1], sys.argv[2]
db = os.path.expanduser('~/.t3/userdata/statev2.sqlite')
con = sqlite3.connect(f'file:{db}?mode=ro', uri=True)
rows = con.execute("""select ti.type, ti.payload_json from orchestration_v2_projection_turn_items ti
  join orchestration_v2_turn_item_positions p on p.thread_id = ti.thread_id and p.turn_item_id = ti.turn_item_id
  where ti.thread_id = ? order by p.ordinal""", (tid,)).fetchall()
text, full, sizes = [], [], {}
for t, pl in rows:
    p = json.loads(pl)
    if t == 'user_message': s = 'Student: ' + p.get('text', ''); text.append(s)
    elif t == 'assistant_message': s = 'Assistant: ' + p.get('text', ''); text.append(s)
    elif t == 'reasoning': s = '[thinking] ' + p.get('text', '')
    elif t == 'command_execution': s = f"[command] {p.get('input')}\n{p.get('output') or ''}"
    elif t == 'dynamic_tool': s = f"[tool {p.get('toolName')}] {json.dumps(p.get('input'))}\n{json.dumps(p.get('output'))}"
    elif t == 'web_search': s = f"[web search] {p.get('patterns')} {json.dumps(p.get('results'))}"
    elif t == 'file_change': s = f"[edit {p.get('fileName')}]\n{p.get('diffStr') or ''}"
    else: continue
    full.append(s)
    sizes[t] = sizes.get(t, 0) + len(s)
os.makedirs(out, exist_ok=True)
open(os.path.join(out, 't3_text.txt'), 'w').write('\n\n'.join(text))
open(os.path.join(out, 't3_full.txt'), 'w').write('\n\n'.join(full))
print('items', len(rows), 'text chars', sum(map(len, text)), 'full chars', sum(map(len, full)))
print('chars by item type', sizes)

# Which native log holds this thread, per provider.
for prov, pl in con.execute("select provider, payload_json from orchestration_v2_projection_provider_threads where thread_id = ?", (tid,)):
    print(prov, 'nativeId', (json.loads(pl).get('nativeThreadRef') or {}).get('nativeId'))
