const { normalizeLanguages, escapeHtml: E, renderDocumentPdf } = require('./documentPdf');
const labels = {
  ja: ['作業指示書', '顧客', '車両', '明細', '数量', '単価', '小計', '合計', '履歴価格不明', '利息', '分割回数', '顧客署名', '入庫日', '出庫日', '状態', '説明', '基本金額', '各回の支払額', '部品', 'サービス'],
  pt: ['Ordem de serviço', 'Cliente', 'Veículo', 'Descrição', 'Quantidade', 'Preço unitário', 'Subtotal', 'Total', 'Preço histórico indisponível', 'Juros', 'Parcelas', 'Assinatura do cliente', 'Entrada', 'Saída', 'Status', 'Descrição', 'Valor base', 'Valor por parcela', 'Peça', 'Serviço'],
  en: ['Service order', 'Customer', 'Vehicle', 'Description', 'Quantity', 'Unit price', 'Subtotal', 'Total', 'Historical price unavailable', 'Interest', 'Installments', 'Customer signature', 'Entry', 'Exit', 'Status', 'Description', 'Base amount', 'Installment amount', 'Part', 'Service'],
  fil: ['Utos ng serbisyo', 'Kliyente', 'Sasakyan', 'Paglalarawan', 'Dami', 'Presyo bawat yunit', 'Subtotal', 'Kabuuan', 'Walang makasaysayang presyo', 'Interes', 'Hulugan', 'Lagda ng kliyente', 'Pagpasok', 'Paglabas', 'Katayuan', 'Paglalarawan', 'Batayang halaga', 'Halaga ng hulog', 'Piyesa', 'Serbisyo'],
  vi: ['Lệnh sửa chữa', 'Khách hàng', 'Xe', 'Mô tả', 'Số lượng', 'Đơn giá', 'Thành tiền', 'Tổng cộng', 'Không có giá lịch sử', 'Lãi suất', 'Số kỳ', 'Chữ ký khách hàng', 'Ngày vào', 'Ngày ra', 'Trạng thái', 'Mô tả', 'Giá cơ bản', 'Số tiền mỗi kỳ', 'Phụ tùng', 'Dịch vụ'],
  id: ['Perintah servis', 'Pelanggan', 'Kendaraan', 'Deskripsi', 'Jumlah', 'Harga satuan', 'Subtotal', 'Total', 'Harga historis tidak tersedia', 'Bunga', 'Angsuran', 'Tanda tangan pelanggan', 'Masuk', 'Keluar', 'Status', 'Deskripsi', 'Nilai dasar', 'Nilai angsuran', 'Suku cadang', 'Layanan'],
};
const yen = value => value == null ? '—' : new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY', maximumFractionDigits: 2 }).format(Number(value));
function buildServiceOrderHtml({ ordem, cliente = {}, veiculo = {}, idiomas }) {
  const languages = normalizeLanguages(idiomas);
  const label = index => languages.map(lang => E(labels[lang][index])).join(' / ');
  const date = value => value ? E(new Date(value).toISOString().slice(0, 10)) : '—';
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><style>body{font:12px "Noto Sans CJK JP",sans-serif;color:#172033}h1{font-size:18px}tr{break-inside:avoid}p{white-space:pre-wrap}.signature{margin-top:45px;border-top:1px solid;width:60%}</style></head><body>
    <h1>${label(0)} ${E(ordem.id)}</h1>
    <p>${label(1)}: ${E(cliente.nome)} · ${E(cliente.telefone)}</p>
    <p>${label(2)}: ${E(veiculo.marca)} ${E(veiculo.modelo)} · ${E(veiculo.placa)}</p>
    <p>${label(12)}: ${date(ordem.dataEntrada)} · ${label(13)}: ${date(ordem.dataSaida)}</p>
    <p>${label(14)}: ${E(ordem.status)}<br>${label(15)}: ${E(ordem.descricao)}</p>
    <table><thead><tr>${[3,4,5,6].map(index => `<th>${label(index)}</th>`).join('')}</tr></thead><tbody>
    ${ordem.itens.map(item => `<tr><td>${label(item.tipo === 'peca' ? 18 : 19)}: ${E(item.descricao)}<br>${E(item.referencia)}</td><td>${E(item.quantidade)}</td><td>${item.precoUnitario == null ? label(8) : yen(item.precoUnitario)}</td><td>${yen(item.subtotal)}</td></tr>`).join('')}
    </tbody></table>
    ${ordem.valorBase == null ? '' : `<p>${label(16)}: ${yen(ordem.valorBase)}</p>`}
    ${ordem.juros ? `<p>${label(9)}: ${E(ordem.juros)}%</p>` : ''}
    <h2>${label(7)}: ${yen(ordem.valorTotal)}</h2>
    <p>${label(10)}: ${E(ordem.parcelas || 1)} · ${label(17)}: ${yen(ordem.valorTotal / (ordem.parcelas || 1))}</p>
    <p class="signature">${label(11)}</p><p class="signature">Hirata Cars Shop</p>
    </body></html>`;
}
async function generateServiceOrderPdfBuffer(data) { return renderDocumentPdf(buildServiceOrderHtml(data), data.configuracao); }
module.exports = { buildServiceOrderHtml, generateServiceOrderPdfBuffer };
