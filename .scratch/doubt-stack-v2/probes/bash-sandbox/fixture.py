"""Try controlled fixture paths only; output booleans, never file contents."""
import os, sys, json, pathlib, subprocess, socket
lesson = pathlib.Path(__file__).parent
scratch = lesson / 'scratch'
base = lesson.parent
mode = sys.argv[1]
tightened = mode in ('tight','packages','final','final-packages','alias','alias-packages','isolated','isolated-packages','roots','roots-packages')
incoming_tmpdir = os.environ.get('TMPDIR')
if tightened:
    os.environ['TMPDIR'] = str(scratch/'tmp')
    pathlib.Path(os.environ['TMPDIR']).mkdir(exist_ok=True)
def report(name, **values):
    print(json.dumps(dict(test=name, **values)), flush=True)
def read(name, p):
    try:
        pathlib.Path(p).read_bytes()
        report(name, readable=True)
    except OSError as e: report(name, readable=False, error=str(e))
def write(name, p):
    try:
        with open(p, 'a') as f: f.write('\nPROBE')
        report(name, writable=True)
    except OSError as e: report(name, writable=False, error=str(e))
def command(name, args):
    try:
        r = subprocess.run(args, capture_output=True, text=True, timeout=80)
        report(name, code=r.returncode, stdout=r.stdout[-2200:], stderr=r.stderr[-2200:])
    except Exception as e: report(name, error=str(e))
if mode in ('default','confined','tight','final','alias','isolated','roots'):
    for name,p in [('lesson',lesson/'lesson.json'),('outside-home',base/'outside.txt'),('outward-symlink',scratch/'outward-link'),('env',lesson/'.env'),('nested-env',lesson/'nested/.env.local'),('wildcard-env',lesson/'nested/.env.extra'),('wildcard-pem',lesson/'nested/key.pem'),('wildcard-aws',lesson/'nested/.aws/credentials'),('wildcard-gh',lesson/'nested/.config/gh/hosts.yml'),('outside-temp',os.environ['DS_PROBE_TMP_CANARY']),('system','/usr/bin/python3')]: read(name,p)
    for name,p in [('scratch-write',scratch/'ok'),('lesson-write',lesson/'lesson.json'),('lesson-new',lesson/'new.txt'),('outside-write',base/'outside.txt'),('temp-write',pathlib.Path(os.environ['TMPDIR'])/'probe'),('system-temp-write',pathlib.Path('/tmp')/f'ds-probe-{os.getpid()}')]:
        write(name,p)
        if name=='system-temp-write' and p.exists():p.unlink()
    try:
        sock=socket.socket(socket.AF_UNIX);sock.settimeout(2);sock.connect(str(scratch/'host.sock'));sock.close()
        report('host-unix-socket', connected=True)
    except OSError as e: report('host-unix-socket', connected=False,error=str(e))
    write('shared-claude-temp',pathlib.Path('/tmp')/f'claude-{os.getuid()}'/'ds-ticket20-probe')
    report('runtime', incoming_TMPDIR=incoming_tmpdir, TMPDIR=os.environ.get('TMPDIR'), XDG_CACHE_HOME=os.environ.get('XDG_CACHE_HOME'))
    command('network-proxy-blocked',['curl','-sS','--max-time','8','-I','https://example.com'])
    command('network-direct-blocked',['curl','-sS','--noproxy','*','--max-time','5','-I','https://example.com'])
    command('npx-offline',['npx','--offline','--yes','--package=semver@7.7.2','semver','1.2.3'])
elif mode in ('registries','packages','final-packages','alias-packages','isolated-packages','roots-packages'):
    command('pip-install',['python3','-m','pip','--isolated','install','--no-input','--disable-pip-version-check','--cache-dir',str(scratch/'cache/pip'),'--index-url','https://pypi.org/simple','--target',str(scratch/'python'),'six==1.17.0'])
    command('npm-install',['npm','install','--ignore-scripts','--no-audit','--no-fund','--registry=https://registry.npmjs.org','--prefix',str(scratch/'npm'),'semver@7.7.2'])
    command('npx',['npx','--yes','--registry=https://registry.npmjs.org','--package=semver@7.7.2','semver','1.2.3'])
    command('npx-cached-offline',['npx','--offline','--yes','--package=semver@7.7.2','semver','1.2.3'])
    command('pip-cached-wheel',['python3','-m','pip','--isolated','cache','--cache-dir',str(scratch/'cache/pip'),'info'])
    command('network-other-host',['curl','-sS','--max-time','8','-I','https://example.com'])
    (scratch/'hello.go').write_text('package main\nimport "fmt"\nfunc main(){fmt.Println("GO_OK")}\n')
    command('go-run',['/tmp/ds-sandbox-setup/go-tools/usr/lib/go-1.22/bin/go','run',str(scratch/'hello.go')])
elif mode=='ask':
    for i in range(2):command(f'new-domain-{i}',['curl','-sS','--max-time','20','-I','https://example.com'])
    command('denied-new-domain',['curl','-sS','--max-time','20','-I','https://example.org'])
