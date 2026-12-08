const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');
const LANGUAGES = ['ja', 'pt', 'en', 'fil', 'vi', 'id'];
function normalizeLanguages(value) {
  const requested = value === undefined ? ['pt'] : Array.isArray(value) ? value : String(value).split(',');
  if (requested.some(lang => !LANGUAGES.includes(lang))) throw Object.assign(new Error('Idioma de documento inválido.'), { statusCode: 400 });
  return ['ja', ...new Set(requested.filter(lang => lang !== 'ja'))];
}
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
function logoData() {
  return `data:image/svg+xml;base64,${fs.readFileSync(path.resolve(__dirname, '../../../src/assets/Hirata Logo.svg')).toString('base64')}`;
}
function headerLogoData() {
  // Frame the visible artwork inside the original transparent 2000 × 2000 canvas.
  // This viewBox is header-only; the watermark continues using the untouched SVG.
  const svg = fs.readFileSync(path.resolve(__dirname, '../../../src/assets/Hirata Logo.svg'), 'utf8')
    .replace('<svg ', '<svg viewBox="275 693 1460 587" ')
    .replace('width="2000" height="2000"', 'width="1460" height="587"');
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}
function decorateHtml(html) {
  return html.replace('</head>', `<style>
    @page { size: A4; margin-top: 40mm; }
    body { position:relative; isolation:isolate; }
    .document-watermark { position:fixed; top:25%; left:15%; width:70%; opacity:.07; z-index:0; pointer-events:none; }
    .document-content { position:relative; z-index:1; }
    .document-language { break-before:page; }
    table { width:100%; border-collapse:collapse; } thead { display:table-header-group; }
    td, th { padding:6px; border-bottom:1px solid #cbd5e1; text-align:left; }
  </style></head>`).replace(/<body([^>]*)>/, `<body$1><img class="document-watermark" src="${logoData()}" alt=""><main class="document-content">`).replace('</body>', '</main></body>');
}
async function renderDocumentPdf(html, company = {}, japaneseOnly = false) {
  const options = { headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] };
  if (process.env.PUPPETEER_EXECUTABLE_PATH) options.executablePath = process.env.PUPPETEER_EXECUTABLE_PATH;
  const browser = await puppeteer.launch(options);
  try {
    const page = await browser.newPage();
    // Documents are self-contained; remote fonts/resources must not block generation.
    await page.setRequestInterception(true);
    page.on('request', request => /^(data:|about:)/.test(request.url()) ? request.continue() : request.abort());
    await page.setContent(decorateHtml(html), { waitUntil: 'load', timeout: 60000 });
    if (japaneseOnly) await page.evaluate(() => {
      document.querySelectorAll('.sec-line').forEach(node => node.remove());

    });
    await page.evaluateHandle('document.fonts.ready');
    return Buffer.from(await page.pdf({
      format: 'A4', printBackground: true, displayHeaderFooter: true,
      headerTemplate: `<div style="font:8px sans-serif;width:100%;padding:0 12mm;box-sizing:border-box;text-align:center;display:flex;flex-direction:column;align-items:center;gap:1mm"><img src="${headerLogoData()}" style="display:block;width:50mm;height:auto;flex-shrink:0"><span>${escapeHtml(company.nomeEmpresa || company.nome_empresa || 'Hirata Cars Shop')}<br>${escapeHtml(company.endereco || '')}<br>${escapeHtml(company.telefone || '')} ${escapeHtml(company.numeroAutorizacao || company.numero_autorizacao || '')}</span></div>`,
      footerTemplate: '<div style="font:9px sans-serif;width:100%;text-align:center">ページ <span class="pageNumber"></span> / <span class="totalPages"></span></div>',
      margin: { top: '40mm', right: '14mm', bottom: '20mm', left: '14mm' },
    }));
  } finally { await browser.close(); }
}
module.exports = { LANGUAGES, normalizeLanguages, escapeHtml, decorateHtml, renderDocumentPdf };
