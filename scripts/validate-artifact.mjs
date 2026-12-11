import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const root = new URL('../', import.meta.url);
const rootPath = (path) => fileURLToPath(new URL(path, root));
const config = JSON.parse(readFileSync(new URL('wrangler.jsonc', root), 'utf8'));
assert.equal(config.name, 'contact-vendas-online');
assert.equal(config.assets.binding, 'ASSETS');
assert.ok(statSync(new URL(config.assets.directory + '/', root)).isDirectory());
execFileSync(process.execPath, ['--check', rootPath(config.main)]);
execFileSync(process.execPath, ['--check', rootPath('public/cobrancas-central.js')]);
for (const file of ['atendimentos-teste.js', 'campaign-finalizer.js', 'campanhas.js', 'campaign-progress.js', 'campaign-live-monitor.js', 'birth-date-mask.js', 'script.js', 'billing-automation.js', 'billing-schedule.js', 'billing-numbers.js', 'billing-test.js', 'agentes-ia.js', 'finance-fpd.js', 'finance-fpd-data.js', 'fpd-data.js', 'fpd-grid.js', 'fpd.js', 'vendor/xlsx-0.20.3.full.min.js']) {
  execFileSync(process.execPath, ['--check', rootPath('public/' + file)]);
}
execFileSync(process.execPath, ['--test', rootPath('tests/attendance-ai.test.js'), rootPath('tests/billing-schedule.test.js'), rootPath('tests/billing-numbers.test.js'), rootPath('tests/billing-test.test.js'), rootPath('tests/billing-dispatch.test.js'), rootPath('scripts/tests/finance-fpd.test.mjs'), rootPath('scripts/tests/fpd.test.mjs'), rootPath('scripts/tests/birth-date.test.mjs'), rootPath('scripts/tests/campaign-progress.test.mjs'), rootPath('scripts/tests/attendance-preview.test.mjs')]);
const html = readFileSync(new URL('public/cobrancas.html', root), 'utf8');
assert.match(html, /data-collections-tab="historico"[^>]*>Histórico<\/button><button[^>]*data-collections-tab="fpd"/);
assert.match(html, /id="collectionsFpd"/);
for (const match of html.matchAll(/(?:src|href)="([^"?#]+)(?:[?#][^"]*)?"/g)) {
  const path = match[1];
  if (/^(?:https?:|data:|#|\/)/.test(path)) continue;
  assert.ok(statSync(new URL('public/' + path, root)).isFile(), `Missing asset: ${path}`);
}
execFileSync(process.execPath, [rootPath('scripts/tests/sidebar-compact.test.cjs')], {stdio:'inherit'});
console.log('Validated Worker configuration, syntax, collections assets and FPD entry.');
