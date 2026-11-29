// Baja todos los comprobantes del bucket con el nombre de cada corredor.
//
//   npm run receipts:download -- [carpeta]
//
// Lee las inscripciones de Supabase y los objetos del bucket con las mismas
// credenciales que usa el sitio (.env.local). Solo lee: no cambia nada en
// Supabase ni en el bucket. Lo que ya esta en la carpeta no se vuelve a bajar,
// asi que si se corta se puede correr de nuevo.
//
// Necesita Node 22.18 o mas nuevo: importa un modulo .ts de src/ sin compilar.
import { createClient } from '@supabase/supabase-js';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { accessToken, readServiceAccount } from '../src/lib/google/service-account.ts';
import { INDEX_HEADER, indexRow, planReceiptExport } from '../src/lib/gcs/receipt-export.ts';
import { readSupabaseConfig } from '../src/lib/supabase/config.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = 'https://storage.googleapis.com/storage/v1';
const PREFIX = 'pendientes/';
const PARALLEL = 8;

function fail(message) {
  console.error(`\n✗ ${message}\n`);
  process.exit(1);
}

const out = path.resolve(
  process.argv[2] ?? path.join(homedir(), 'Downloads', 'comprobantes-corre-y-liberate'),
);
// Son fotos con cedulas y montos: dentro del repositorio quedan a un `git add`
// de publicarse, asi que la carpeta tiene que estar afuera.
if (out === REPO || out.startsWith(REPO + path.sep)) {
  fail(`La carpeta ${out} esta dentro del repositorio (${REPO}). Elige una afuera.`);
}

const bucket = process.env.GCS_RECEIPTS_BUCKET?.trim();
if (!bucket) fail('Falta GCS_RECEIPTS_BUCKET. Corre el script con npm run receipts:download.');
const account = readServiceAccount(process.env);
if (!account) fail('Faltan GOOGLE_SERVICE_ACCOUNT_EMAIL y GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY.');
const supabase = readSupabaseConfig(process.env);
if (!supabase) fail('Faltan SUPABASE_URL y SUPABASE_SECRET_KEY.');

async function listRegistrations() {
  const db = createClient(supabase.url, supabase.secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from('registrations')
      .select('cedula, first_name, last_name, payment_status, receipt_path, created_at, total')
      .order('created_at', { ascending: true })
      .range(from, from + 999);
    if (error) fail(`Supabase no devolvio las inscripciones: ${error.message}`);
    rows.push(...data);
    if (data.length < 1000) break;
  }
  return rows.map((row) => ({
    cedula: row.cedula,
    firstName: row.first_name,
    lastName: row.last_name,
    paymentStatus: row.payment_status,
    receiptPath: row.receipt_path,
    createdAt: row.created_at,
    total: row.total,
  }));
}

async function listObjects(token) {
  const names = [];
  let pageToken = '';
  do {
    const url = `${API}/b/${encodeURIComponent(bucket)}/o?prefix=${encodeURIComponent(PREFIX)}&fields=items(name),nextPageToken${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok)
      fail(`Cloud Storage respondio ${response.status} al listar: ${await response.text()}`);
    const body = await response.json();
    names.push(...(body.items ?? []).map((item) => item.name));
    pageToken = body.nextPageToken ?? '';
  } while (pageToken);
  return names;
}

async function exists(file) {
  return stat(file).then(
    () => true,
    () => false,
  );
}

async function download(token, item) {
  const file = path.resolve(out, item.target);
  if (!file.startsWith(out + path.sep)) return { item, result: 'fuera-de-carpeta' };
  if (await exists(file)) return { item, result: 'ya-estaba' };
  const url = `${API}/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(item.objectName)}?alt=media`;
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (response.status === 404) return { item, result: 'no-esta-en-bucket' };
  if (!response.ok) return { item, result: `error-${response.status}` };
  await mkdir(path.dirname(file), { recursive: true });
  // `wx`: si otro proceso lo escribio mientras tanto, no se pisa.
  await writeFile(file, Buffer.from(await response.arrayBuffer()), { flag: 'wx' });
  return { item, result: 'bajado' };
}

const token = await accessToken(account, ['https://www.googleapis.com/auth/devstorage.read_only']);
const [registrations, objectNames] = await Promise.all([listRegistrations(), listObjects(token)]);
const plan = planReceiptExport(registrations, objectNames);
console.warn(
  `${registrations.length} inscripciones, ${objectNames.length} archivos en el bucket. Bajando a ${out}`,
);

await mkdir(out, { recursive: true });
const results = [];
for (let i = 0; i < plan.length; i += PARALLEL) {
  results.push(
    ...(await Promise.all(plan.slice(i, i + PARALLEL).map((item) => download(token, item)))),
  );
  process.stdout.write(`\r${results.length}/${plan.length}`);
}
process.stdout.write('\n');

const ok = new Set(['bajado', 'ya-estaba']);
const index = [INDEX_HEADER, ...results.map(({ item, result }) => indexRow(item, ok.has(result)))];
await writeFile(path.join(out, 'indice.csv'), '﻿' + index.join('\n') + '\n');

const tally = {};
for (const { result } of results) tally[result] = (tally[result] ?? 0) + 1;
console.warn(tally);
const problems = results.filter(({ result }) => !ok.has(result));
for (const { item, result } of problems)
  console.error(`  ${result}: ${item.objectName} → ${item.target}`);
console.warn(`Indice: ${path.join(out, 'indice.csv')}`);
if (problems.length > 0) process.exit(1);
