import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { LANGUAGE_KEY, LANGUAGES, translationRows, t, getLanguage, setLanguage, restoreLanguage, saveLanguage, formatDate } from '../i18n.js';
import { STORAGE_KEY, initialState, demoSession, validateState, validateEntry, quantity, toCSV, statusOf } from '../core.js';
import { buildAuditWorkbook } from '../excel.js';

afterEach(() => setLanguage('en'));
const context = vm.createContext({ console, Uint8Array, ArrayBuffer, Buffer, TextEncoder, TextDecoder });
vm.runInContext(readFileSync(new URL('../assets/vendor/xlsx.mini.min.js', import.meta.url), 'utf8'), context);
const XLSX = context.XLSX;

test('every translation retains the same interpolation fields in Spanish and Haitian Creole', () => {
  const seen = new Set();
  const fields = text => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]))].sort();
  for (const [en, es, ht] of translationRows) {
    assert.ok(!seen.has(en), `Duplicate English message: ${en}`); seen.add(en);
    assert.ok(es && ht, `Missing translation: ${en}`);
    assert.deepEqual(fields(es), fields(en), `Spanish fields: ${en}`);
    assert.deepEqual(fields(ht), fields(en), `Haitian Creole fields: ${en}`);
  }
});

test('language preference persists separately without changing saved audit data', () => {
  const state = initialState(), raw = JSON.stringify(state);
  const values = new Map([[STORAGE_KEY, raw]]);
  const storage = { getItem:key=>values.get(key) ?? null, setItem:(key,value)=>values.set(key,value) };
  for (const code of LANGUAGES) {
    setLanguage(code); assert.equal(saveLanguage(storage), true);
    setLanguage('en'); assert.equal(restoreLanguage(storage), code);
    assert.equal(values.get(STORAGE_KEY), raw);
    assert.equal(values.get(LANGUAGE_KEY), code);
  }
  assert.equal(values.size, 2);
});

test('invalid preferences and unavailable storage cannot block the audit tool', () => {
  const unavailable = { getItem(){throw new Error('Blocked');}, setItem(){throw new Error('Full');} };
  assert.equal(restoreLanguage(unavailable), 'en');
  setLanguage('ht'); assert.equal(saveLanguage(unavailable), false); assert.equal(getLanguage(), 'ht');
  assert.equal(restoreLanguage({ getItem:()=> '__proto__' }), 'en');
  assert.equal(setLanguage('fr'), 'en');
});

test('language changes preserve audit names, notes, barcodes, draft inputs, and numeric counts', () => {
  const state = initialState(), demo = demoSession();
  state.sessions[0].name = 'Cancel'; state.sessions.push(demo.session); state.records = demo.records;
  state.records[0].notes = 'Notes {count} <b>literal</b>';
  state.draft = { location:'A-01', editingId:null, entries:[{ upc:'00123', found:'', expected:'4', notes:'Notes' }] };
  for (const code of LANGUAGES) {
    setLanguage(code);
    assert.deepEqual(validateState(JSON.parse(JSON.stringify(state))), state);
    assert.equal(statusOf(state.records[1]), 'shortage');
    assert.equal(validateEntry({upc:'00123',found:'0',expected:'4',notes:'Notes'},'A').notes,'Notes');
  }
});

test('required quantities and confirmation instructions are understandable in each language', () => {
  setLanguage('es'); assert.throws(()=>quantity('', 'Physical quantity'), /Cantidad física debe ser un número entero/);
  assert.equal(t('Type {word} to confirm',{word:'CLEAR'}),'Escribe CLEAR para confirmar');
  setLanguage('ht'); assert.throws(()=>quantity('', 'Physical quantity'), /Kantite fizik dwe yon nonb antye/);
  assert.equal(t('Type {word} to confirm',{word:'RESTORE'}),'Tape RESTORE pou konfime');
  assert.equal(formatDate(new Date(2026,10,28,12)), '28 nov. 2026');
  assert.equal(t('Delete all {count} counts and the draft in “{name}”? Keep a backup if you may need them.', {count:4,name:'{count}'}).includes('“{count}”'), true);
});

test('CSV and Excel translate headings and statuses while keeping report data exact', () => {
  const {records,session}=demoSession(); session.name='Cancel'; records[0].notes='Notes'; records[1].notes='=SUM(1,2)';
  for (const [code,audit,log,summary,difference,shortage] of [
    ['en','Audit','Count Log','Summary','Difference','Shortage'],
    ['es','Auditoría','Registro de conteos','Resumen','Diferencia','Faltante'],
    ['ht','Odit','Rejis kontaj','Rezime','Diferans','Mank']
  ]) {
    setLanguage(code);
    const csv=toCSV(records,[session]);
    assert.ok(csv.startsWith('\uFEFF"'+audit+'"')); assert.ok(csv.includes('"'+difference+'"')); assert.ok(csv.includes('"'+shortage+'"'));
    assert.ok(csv.includes('"Cancel"')); assert.ok(csv.includes('"Notes"')); assert.ok(csv.includes('"\'000001234501"'));
    const workbook=buildAuditWorkbook(XLSX,records,[session],session.name);
    const bytes=XLSX.write(workbook,{bookType:'xlsx',type:'array',compression:true});
    const restored=XLSX.read(bytes,{type:'array'});
    assert.equal(restored.SheetNames.join(','),log+','+summary);
    const sheet=restored.Sheets[log], totals=restored.Sheets[summary];
    assert.equal(sheet.A1.v,audit); assert.equal(sheet.H1.v,difference); assert.equal(sheet.I3.v,shortage);
    assert.equal(sheet.A2.v,'Cancel'); assert.equal(sheet.E2.v,'000001234501'); assert.equal(sheet.J2.v,'Notes');
    assert.equal(sheet.J3.v,'=SUM(1,2)'); assert.equal(sheet.J3.f,undefined); assert.equal(sheet.E2.t,'s');
    assert.equal(sheet.F2.t,'n'); assert.equal(sheet.H3.v,-4); assert.equal(sheet.C2.v,records[0].updatedAt);
    assert.equal(totals.B6.v,6); assert.equal(totals.B9.v,7); assert.equal(totals.B11.v,.5);
  }
});
