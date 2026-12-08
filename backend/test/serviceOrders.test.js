const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateItems, stockDeltas, decode, FIELDS } = require('../src/services/serviceOrders');
const { normalizeLanguages } = require('../src/services/documentPdf');
const item = (quantidade = 1, precoUnitario = 125) => ({ tipo: 'peca', referencia: 'p1', descricao: 'Original', quantidade, precoUnitario });
const order = (quantidade, status = 'Em andamento') => ({ status, itens: validateItems([item(quantidade)]) });
test('server derives subtotals from historical unit price and quantity', () => {
  assert.deepEqual(validateItems([{ ...item(3, 12.35), subtotal: 0 }])[0], { ...item(3, 12.35), subtotal: 37.05 });
  assert.equal(validateItems([item(1, null)])[0].subtotal, null);
});
test('invalid quantities, prices and duplicate references are rejected', () => {
  for (const quantidade of [0, -1, 1.5, NaN, '2']) assert.throws(() => validateItems([item(quantidade)]));
  for (const price of [-1, NaN, Infinity, '10', undefined]) assert.throws(() => validateItems([{ ...item(), precoUnitario: price }]));
  assert.throws(() => validateItems([item(), item()]));
});
test('stock deltas: create, unchanged edit, increase, remove, cancel, reopen and delete', () => {
  assert.deepEqual(stockDeltas(null, order(3)), [['p1', 3]]);
  assert.deepEqual(stockDeltas(order(3), order(3)), []);
  assert.deepEqual(stockDeltas(order(3), order(5)), [['p1', 2]]);
  assert.deepEqual(stockDeltas(order(3), { itens: [] }), [['p1', -3]]);
  assert.deepEqual(stockDeltas(order(3), order(3, 'Cancelado')), [['p1', -3]]);
  assert.deepEqual(stockDeltas(order(3, 'Cancelado'), order(3, 'Cancelado')), []);
  assert.deepEqual(stockDeltas(order(3, 'Cancelado'), order(3)), [['p1', 3]]);
  assert.deepEqual(stockDeltas(order(3), null), [['p1', -3]]);
  assert.deepEqual(stockDeltas({ ...order(1, 'Cancelado'), itensLegados: true }, order(1, 'Cancelado')), [['p1', -1]]);
});
test('legacy IDs retain unknown prices and original totals', () => {
  const result = decode({ id: 'os123', valor_total: '4321.00', pecas_ids_json: '["p1"]' }, { id: 'id', valorTotal: 'valor_total', pecasIds: 'pecas_ids_json' });
  assert.equal(result.valorTotal, 4321);
  assert.equal(result.itens[0].precoUnitario, null);
  assert.equal(result.itensLegados, true);
  assert.deepEqual(FIELDS.veiculoId, ['veiculo_id', 'veiculoId']);
});
test('Japanese is mandatory and first; defaults and arbitrary subsets are independent of panel language', () => {
  assert.deepEqual(normalizeLanguages(), ['ja', 'pt']);
  assert.deepEqual(normalizeLanguages([]), ['ja']);
  assert.deepEqual(normalizeLanguages(['ja']), ['ja']);
  assert.deepEqual(normalizeLanguages(['vi', 'en', 'ja', 'vi']), ['ja', 'vi', 'en']);
  for (let mask = 0; mask < 32; mask++) {
    const selected = ['pt','en','fil','vi','id'].filter((_, i) => mask & (1 << i));
    assert.deepEqual(normalizeLanguages(selected), ['ja', ...selected]);
  }
  assert.throws(() => normalizeLanguages(['xx']));
});
