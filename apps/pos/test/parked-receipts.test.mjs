import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultParkedLabel, maxParkedReceipts, parkReceipt, readParked, writeParked } from '../src/parked-receipts.ts';

const memory = () => { const data = new Map(); return { getItem: name => data.get(name) ?? null, setItem: (name, value) => data.set(name, value), removeItem: name => data.delete(name), data }; };

test('parked receipts are kept per store and till and removed when empty', () => {
  const storage = memory();
  const parked = parkReceipt([], { label: 'Чек 1', lines: [{ id: 'p1', quantity: 2 }], customer: null }, new Date('2026-11-02T10:00:00Z'), 'r1');
  writeParked(storage, 'store', 'POS-1', parked);
  assert.deepEqual(readParked(storage, 'store', 'POS-1'), parked);
  assert.deepEqual(readParked(storage, 'store', 'POS-2'), []);
  writeParked(storage, 'store', 'POS-1', []);
  assert.equal(storage.data.size, 0);
});

test('parking refuses more than the limit and broken storage reads as empty', () => {
  const full = Array.from({ length: maxParkedReceipts }, (_, index) => ({ id: String(index), label: '', createdAt: '', lines: [], customer: null }));
  assert.throws(() => parkReceipt(full, { label: 'x', lines: [], customer: null }));
  assert.deepEqual(readParked({ getItem: () => '{broken' }, 'store', 'POS-1'), []);
  assert.equal(defaultParkedLabel(2, 'Анна'), 'Чек 3 · Анна');
});

test('switching two sales preserves customer, quantities, prices, discounts and return mode', async () => {
  const { switchReceipt } = await import('../src/parked-receipts.ts');
  const a={id:'a',label:'Чек 1',createdAt:'now',lines:[{productId:'one',quantity:2,priceMinor:'100',discountMinor:'10'}],customer:{id:'anna'},discount:'15',returnMode:false};
  const b={id:'b',label:'Чек 2',createdAt:'now',lines:[{productId:'two',quantity:1,priceMinor:'200',discountMinor:'0'}],customer:{id:'maria'},discount:'20',returnMode:true};
  const result=switchReceipt([b],'b',a);
  assert.deepEqual(result.target,b); assert.deepEqual(result.remaining,[a]);
  const back=switchReceipt(result.remaining,'a',result.target);
  assert.deepEqual(back.target,a); assert.deepEqual(back.remaining,[b]);
  const storage=memory(); writeParked(storage,'store','till',back.remaining);
  assert.deepEqual(readParked(storage,'store','till'),[b]);
  assert.throws(()=>switchReceipt([], 'absent', a));
});

test('empty sales remain open and the tab order does not change when switching', async () => {
  const { switchReceipt, orderedReceipts } = await import('../src/parked-receipts.ts');
  const empty=(n)=>({id:`draft-${n}`,label:`Чек ${n}`,createdAt:`2026-12-11T10:00:0${n}Z`,lines:[],customer:null,discount:'0'});
  const one=empty(1), two=empty(2), three=empty(3);
    const switched=switchReceipt([two,three],two.id,one);
  assert.deepEqual(switched.remaining,[three,one]);
  assert.deepEqual(orderedReceipts([...switched.remaining,switched.target]).map(tab=>tab.label),['Чек 1','Чек 2','Чек 3']);
  const back=switchReceipt(switched.remaining,one.id,switched.target);
  assert.deepEqual(orderedReceipts([...back.remaining,back.target]).map(tab=>tab.id),[one.id,two.id,three.id]);
  const storage=memory(); writeParked(storage,'store','phone',back.remaining);
  assert.equal(readParked(storage,'store','phone').length,2);
});
