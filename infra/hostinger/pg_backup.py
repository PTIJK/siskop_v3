"""SISKOP snapshot and restore checks, using the existing CMS backup format."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
from datetime import datetime, timezone


def digest(path):
    value = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            value.update(chunk)
    return value.hexdigest()


def pg_command(container, user, password):
    env = {key: value for key, value in os.environ.items() if not key.startswith('PG')}
    env.update(PGPASSWORD=password, PGOPTIONS='-c timezone=UTC -c datestyle=ISO,YMD -c statement_timeout=120000 -c lock_timeout=10000')
    return ['docker', 'exec', '-i', '-e', 'PGPASSWORD', '-e', 'PGOPTIONS', container], env


def table_hash_query(table):
    ident = '"' + table.replace('"', '""') + '"'
    return ("SELECT json_build_object('rows',count(*),'content_md5',"
            "md5(coalesce(string_agg(h,'' ORDER BY h),''))) FROM "
            f'(SELECT md5(to_jsonb(t)::text) h FROM public.{ident} t) hashes;')


def query(container, database, user, password, sql):
    prefix, env = pg_command(container, user, password)
    result = subprocess.run(prefix + ['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', database],
                            input=sql, text=True, capture_output=True, env=env, timeout=150)
    if result.returncode:
        raise RuntimeError('PostgreSQL operation failed; SQL/data diagnostics withheld')
    return result.stdout.strip()


def export(container, database, user, password, recipient, output):
    if database != 'siskop_staging' or user != 'siskop_backup':
        raise ValueError('Only the dedicated SISKOP backup identity may export')
    output = Path(output)
    if output.exists():
        raise ValueError('Backup output already exists')
    output.mkdir(mode=0o700, parents=True)
    prefix, env = pg_command(container, user, password)
    process = subprocess.Popen(prefix + ['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', database],
                               stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                               text=True, env=env)

    def ask(sql):
        process.stdin.write(sql + '\n')
        process.stdin.flush()
        answer = process.stdout.readline()
        if not answer:
            raise RuntimeError('Read-only backup snapshot connection failed')
        return answer.strip()

    try:
        snapshot = ask('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT pg_export_snapshot();')
        if ask('SELECT current_database();') != database or ask('SELECT current_user;') != user:
            raise ValueError('Unexpected backup identity')
        unsafe = ask("""SELECT count(*) FROM pg_tables t JOIN pg_class c ON c.oid=format('%I.%I',t.schemaname,t.tablename)::regclass
WHERE t.schemaname='public' AND c.relrowsecurity AND (
 NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=t.tablename AND p.policyname='siskop_backup_read' AND p.cmd='SELECT' AND p.qual='true' AND p.roles=ARRAY['siskop_backup']::name[])
 OR EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=t.tablename AND p.permissive='RESTRICTIVE' AND p.cmd IN ('SELECT','ALL') AND (p.roles @> ARRAY['siskop_backup']::name[] OR p.roles @> ARRAY['public']::name[]))
);""")
        if unsafe != '0':
            raise ValueError('Backup RLS coverage is incomplete')
        tables = json.loads(ask("SELECT json_agg(tablename ORDER BY tablename) FROM pg_tables WHERE schemaname='public';"))
        if not {'Tenant', 'User', '_prisma_migrations'}.issubset(tables):
            raise ValueError('Unexpected backup schema')
        manifest = {'application': 'siskop', 'database': database,
                    'created_utc': datetime.now(timezone.utc).isoformat(), 'tables': {}}
        for table in tables:
            manifest['tables'][table] = json.loads(ask(table_hash_query(table)))
        with tempfile.TemporaryDirectory(prefix='plain-', dir=output) as temporary:
            dump = Path(temporary) / 'siskop.dump'
            with dump.open('wb') as stream:
                result = subprocess.run(prefix + ['pg_dump', '-U', user, '-d', database, '--no-password',
                    '--schema=public', '--enable-row-security', '--no-acl', '--format=custom',
                    '--lock-wait-timeout=10s', '--snapshot=' + snapshot], env=env,
                    stdout=stream, stderr=subprocess.PIPE, timeout=240)
            if result.returncode:
                raise RuntimeError('Snapshot dump failed; data diagnostics withheld')
            process.stdin.write('COMMIT;\n\\q\n')
            process.stdin.flush()
            process.wait(timeout=15)
            if process.returncode:
                raise RuntimeError('Snapshot did not finish successfully')
            manifest['dump_sha256'] = digest(dump)
            plain_manifest = Path(temporary) / 'manifest.json'
            plain_manifest.write_text(json.dumps(manifest, indent=2) + '\n')
            for source in [dump, plain_manifest]:
                subprocess.run(['openssl', 'cms', '-encrypt', '-aes-256-gcm', '-binary', '-outform', 'DER',
                                '-in', str(source), '-out', str(output / (source.name + '.cms')), str(recipient)],
                               check=True, capture_output=True, timeout=60)
        checksums = {name: digest(output / name) for name in ['siskop.dump.cms', 'manifest.json.cms']}
        (output / 'checksums.json').write_text(json.dumps(checksums, indent=2) + '\n')
        return {'tables': len(tables), 'rows': sum(item['rows'] for item in manifest['tables'].values()),
                'dump_sha256': manifest['dump_sha256'], 'created_utc': manifest['created_utc']}
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()


def verify(container, database, user, password, manifest):
    if manifest.get('application') != 'siskop' or not {'Tenant', 'User', '_prisma_migrations'}.issubset(manifest.get('tables', {})):
        raise ValueError('Unexpected restore manifest')
    tables = json.loads(query(container, database, user, password,
        "SELECT json_agg(tablename ORDER BY tablename) FROM pg_tables WHERE schemaname='public';"))
    if set(tables) != set(manifest['tables']):
        raise ValueError('Restored table set differs')
    for table in tables:
        actual = json.loads(query(container, database, user, password, table_hash_query(table)))
        if actual != manifest['tables'][table]:
            raise ValueError('Restored table contents differ: ' + table)
    return {'verified': True, 'tables': len(tables), 'rows': sum(item['rows'] for item in manifest['tables'].values()),
            'dump_sha256': manifest['dump_sha256']}
