const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { generateContractPdfBuffer } = require('../src/services/contractPdf');
const { generateRentalPdfBuffer } = require('../src/services/rentalPdf');
const { generateServiceOrderPdfBuffer, buildServiceOrderHtml } = require('../src/services/serviceOrderPdf');
const { decorateHtml } = require('../src/services/documentPdf');
const ordem = { id: 'os1234', dataEntrada: '2026-01-01', status: 'Em andamento', descricao: '<script>bad</script>', itens: [{ tipo: 'peca', referencia: 'p1', descricao: 'Peça histórica', quantidade: 3, precoUnitario: 100, subtotal: 300 }], valorBase: 300, valorTotal: 330, juros: 10, parcelas: 3 };
test('OS HTML escapes client data and uses historical snapshots, amounts and Japanese first', () => {
  const html = buildServiceOrderHtml({ ordem, idiomas: ['en', 'pt'] });
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.indexOf('作業指示書') < html.indexOf('Service order'));
  assert.ok(html.includes('Peça histórica'));
  assert.ok(html.includes('330'));
  const legacy = buildServiceOrderHtml({ ordem: { ...ordem, itens: [{ ...ordem.itens[0], precoUnitario: null, subtotal: null }] } });
  assert.ok(legacy.includes('Preço histórico indisponível'));
  const decorated = decorateHtml(html);
  assert.ok(decorated.includes('position:fixed'));
  assert.ok(decorated.includes('opacity:.07'));
  assert.ok(decorated.includes('data:image/svg+xml;base64,'));
});
test('real PDFs: sale, rental and multi-page order; JA alone and all optional languages', { skip: !process.env.HIRATA_TEST_PDF, timeout: 180000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hirata-pdf-'));
  const all = ['ja', 'pt', 'en', 'fil', 'vi', 'id'];
  for (const idiomas of [['ja'], all]) {
    const only = idiomas.length === 1;
    const inputs = [
      ['sale', () => generateContractPdfBuffer({ idiomas, isBlank: true, configuracao: { nome_empresa: 'Empresa Teste', endereco: 'Endereço Teste', numero_autorizacao: 'License-Test' } }), '自動車売買契約書'],
      ['rental', () => generateRentalPdfBuffer({ idiomas, isBlank: true, configuracao: { nomeEmpresa: 'Empresa Teste' } }), '自動車貸渡証'],
      ['order', () => generateServiceOrderPdfBuffer({ idiomas, ordem: { ...ordem, itens: Array.from({ length: 75 }, (_, i) => ({ ...ordem.itens[0], referencia: `p${i}`, descricao: `Historical item ${i}` })) }, configuracao: { nomeEmpresa: 'Empresa Teste' } }), '作業指示書'],
    ];
    for (const [name, generate, japanese] of inputs) {
      const pdf = await generate();
      assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
      const file = path.join(directory, `${name}-${only ? 'ja' : 'all'}.pdf`);
      fs.writeFileSync(file, pdf);
      const text = execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' });
      assert.ok(text.includes(japanese), `${name}: Japanese text missing`);
      assert.ok(text.includes('Empresa Teste'), `${name}: company header missing`);
      if (name === 'sale') assert.ok(text.includes('License-Test'), 'company schema aliases missing');
      const pages = text.split('\f').filter(part => part.trim());
      if (name === 'order') assert.ok(pages.length > 1);
      for (const [index, page] of pages.entries()) assert.ok(new RegExp(`${index + 1}\\s*/\\s*${pages.length}`).test(page), `${name}: page footer missing`);
      const images = execFileSync('pdfimages', ['-list', file], { encoding: 'utf8' });
      // The original logo contains a PNG. It must occur on each page, including overflow pages.
      for (let page = 1; page <= pages.length; page++) assert.ok((images.match(new RegExp(`^\\s*${page}\\s+\\d+\\s+image`, 'gm')) || []).length >= 2, `${name}: header or watermark absent from page ${page}`);
      if (only) assert.ok(!text.includes(name === 'rental' ? 'CERTIFICADO DE LOCAÇÃO' : name === 'sale' ? 'Por estarem de acordo' : 'Ordem de serviço'));
    }
  }
  // A populated sale must retain signatures and its existing installment booklet.
  const sale = await generateContractPdfBuffer({ idiomas: ['ja'], cliente: { nome: 'Cliente Teste', endereco: 'Endereco Preservado', telefone: '000' }, venda: { valor: 1000, valorTotal: 1000, parcelas: 2 }, parcelasParaCarne: [{ numero: 1, data_vencimento: '2026-02-01', valor: 500 }, { numero: 2, data_vencimento: '2026-03-01', valor: 500 }] });
  const saleFile = path.join(directory, 'sale-populated-ja.pdf'); fs.writeFileSync(saleFile, sale);
  const saleText = execFileSync('pdftotext', ['-layout', saleFile, '-'], { encoding: 'utf8' });
  assert.ok(saleText.includes('Endereco Preservado'));
  assert.ok(saleText.includes('分割払い手帳'));
  assert.ok(saleText.includes('署名'));
  assert.ok(!saleText.includes('Este carnê'));
  console.log(`PDF fixtures: ${directory}`);
});
