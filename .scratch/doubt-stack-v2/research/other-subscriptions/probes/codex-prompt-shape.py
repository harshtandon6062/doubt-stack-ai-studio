# Summarises `codex debug prompt-input ... > out.json`: total size, tool names, nested exec tools, prompt parts.
# usage: python3 codex-prompt-shape.py out.json
import json,sys,re
try: d=json.load(open(sys.argv[1]))
except Exception: print('  (no output)'); sys.exit()
tot=sum(len(json.dumps(i)) for i in d)
parts=[]; nested=[]; tools=[]
def walk(ts, pre=''):
    for t in ts:
        nm=t.get('name') or t.get('type')
        if t.get('tools'): walk(t['tools'], pre+nm+'.')
        else: tools.append(pre+nm)
for it in d:
    if it.get('type')=='additional_tools':
        walk(it['tools'])
        for t in it['tools']:
            for u in t.get('tools',[]):
                if u.get('name')=='exec': nested=re.findall(r'### `([^`]+)`', u['description'])
    else:
        txt=json.dumps(it.get('content'))
        m=re.search(r'<([a-z_]+)>', txt); parts.append(f"{it.get('role')}:{m.group(1) if m else txt[30:60]}({len(json.dumps(it))})")
print(f'  total={tot} tools={tools}\n  exec={nested}\n  parts={parts}')
