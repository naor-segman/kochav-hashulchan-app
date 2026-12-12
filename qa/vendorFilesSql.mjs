// 169 — the vendor-files bucket's policies, driven on a real Postgres 16.
//
// The events table is the REAL one, cut out of supabase/setup_full.sql at run
// time — with its `name` column. That is the column an unqualified `name` in a
// storage policy binds to (20260816010000): a stub `events(id, user_id)` lets
// the broken policy pass. storage.foldername is Supabase's own definition.
//
// What it proves, as the owner, as another signed-up account and as anon:
//   write only into <own event>/<vendor>/<file>, read (= signed URL) and delete
//   only the own event's files, nothing for anon, and the 200-file ceiling.
//
// Usage: a cluster on a socket dir, then
//   PGHOST=/tmp/pgvf-5759 PGPORT=5759 node qa/vendorFilesSql.mjs [migration.sql]
// Pass a migration file to drive THAT one instead (how the broken variants
// are shown to fail).
import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';

const HOST = process.env.PGHOST || '/tmp/pgvf-5759';
const PORT = process.env.PGPORT || '5759';
const DB = 'vendorfiles';
const MIG = process.argv[2] || 'supabase/migrations/20261212000169_vendor_files.sql';

const psql = (sql, { db = DB } = {}) =>
  execFileSync('psql', ['-h', HOST, '-p', PORT, '-U', 'postgres', '-d', db, '-tAq', '-v', 'ON_ERROR_STOP=1', '-c', sql],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const attempt = (sql) => { try { return { ok: true, out: psql(sql) }; } catch (e) { return { ok: false, out: String(e.stderr || e).trim() }; } };

let fails = 0;
const check = (what, cond, detail = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${what}${detail ? '  — ' + detail : ''}`); };

const ddl = readFileSync('supabase/setup_full.sql', 'utf8').match(/^CREATE TABLE public\.events \([\s\S]*?^\);/m)[0];

psql(`drop database if exists ${DB}`, { db: 'postgres' });
psql(`create database ${DB}`, { db: 'postgres' });
psql(`
  create extension if not exists pgcrypto;
  do $$ begin create role anon;          exception when duplicate_object then null; end $$;
  do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as
    $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id),
                                name text, owner uuid, created_at timestamptz default now());
  create function storage.foldername(name text) returns text[] language plpgsql as $f$
    declare _parts text[];
    begin
      select string_to_array(name, '/') into _parts;
      return _parts[1:array_length(_parts,1)-1];
    end $f$;
  alter table storage.objects enable row level security;
  grant usage on schema storage, auth to anon, authenticated;
  grant select, insert, update, delete on storage.objects to anon, authenticated;
  grant select on storage.buckets to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  create table public.profiles (id uuid primary key);
  ${ddl}
`);
execFileSync('psql', ['-h', HOST, '-p', PORT, '-U', 'postgres', '-d', DB, '-q', '-v', 'ON_ERROR_STOP=1', '-f', MIG]);
psql(`grant usage on schema public to anon, authenticated; grant select on public.events to authenticated;`);

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';
psql(`insert into public.profiles (id) values ('${A}'), ('${B}')`);
// Event names with no '/', like a real one — the trap needs a name column with
// a value, not a NULL.
const evA = psql(`insert into public.events (user_id, name, date, payload, version) values ('${A}', 'החתונה של דנה', '2027-06-01', '{}', 1) returning id::text`);
const evB = psql(`insert into public.events (user_id, name, date, payload, version) values ('${B}', 'בר המצווה של עידו', '2027-07-01', '{}', 1) returning id::text`);

const as = (who, sql) => attempt(`
  begin;
  ${who === 'anon' ? 'set local role anon;' : `set local role authenticated; set local request.jwt.claim.sub = '${who}';`}
  ${sql};
  commit;`);
const put = (who, path) => as(who, `insert into storage.objects (bucket_id, name) values ('vendor-files', '${path}')`);
const count = (who, prefix) => Number((as(who, `select count(*) from storage.objects where bucket_id = 'vendor-files' and name like '${prefix}%'`).out || '').split('\n').filter(Boolean).pop() || -1);

const bucket = psql(`select public::text || ' ' || file_size_limit || ' ' || array_to_string(allowed_mime_types, ',') from storage.buckets where id = 'vendor-files'`);
check('the bucket is private, 10MB, PDFs and images only', bucket === 'false 10485760 application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif', bucket);

check('the owner writes into <own event>/<vendor>/<file>', put(A, `${evA}/v1/1-a.pdf`).ok);
check('the owner cannot write loose in the event folder', !put(A, `${evA}/a.pdf`).ok);
check('the owner cannot write deeper than <vendor>/<file>', !put(A, `${evA}/v1/x/a.pdf`).ok);
check("another account cannot write into this event's folder", !put(B, `${evA}/v1/2-b.pdf`).ok);
check('anon cannot write', !put('anon', `${evA}/v1/3-c.pdf`).ok);
check('the other account writes into its own event', put(B, `${evB}/v9/1-z.pdf`).ok);

check('the owner sees their file (a signed URL needs this)', count(A, `${evA}/`) === 1, `saw ${count(A, `${evA}/`)}`);
check("another account sees none of this event's files", count(B, `${evA}/`) === 0, `saw ${count(B, `${evA}/`)}`);
check('anon sees nothing at all', count('anon', '') === 0, `saw ${count('anon', '')}`);

const delB = as(B, `delete from storage.objects where bucket_id = 'vendor-files' and name like '${evA}/%' returning 1`);
check("another account cannot delete this event's files", psql(`select count(*) from storage.objects where name like '${evA}/%'`) === '1', delB.out);
as(A, `delete from storage.objects where bucket_id = 'vendor-files' and name = '${evA}/v1/1-a.pdf'`);
check('the owner deletes their file', psql(`select count(*) from storage.objects where name like '${evA}/%'`) === '0');
check("…and the other event's file is untouched", psql(`select count(*) from storage.objects where name like '${evB}/%'`) === '1');

// The ceiling: 200 objects in the event's folder.
psql(`insert into storage.objects (bucket_id, name) select 'vendor-files', '${evA}/v2/' || g || '.pdf' from generate_series(1, 199) g`);
check('the 200th file is accepted', put(A, `${evA}/v2/200.pdf`).ok);
check('the 201st is refused', !put(A, `${evA}/v2/201.pdf`).ok);
check('anon cannot call the ceiling function', !as('anon', `select public.vendor_folder_has_room('${evA}')`).ok);

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
