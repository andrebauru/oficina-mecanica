const crypto = require('crypto');
// Inspect schemas without modifying them. migrate.php owns all DDL.
const FIELDS = {
  id: ['id'], veiculoId: ['veiculo_id', 'veiculoId'], clienteId: ['cliente_id', 'clienteId'],
  dataEntrada: ['data_entrada', 'dataEntrada'], dataSaida: ['data_saida', 'dataSaida'],
  status: ['status'], descricao: ['descricao'], servicosIds: ['servicos_ids_json', 'servicosIds'],
  pecasIds: ['pecas_ids_json', 'pecasIds'], valorTotal: ['valor_total', 'valorTotal'],
  valorBase: ['valor_base', 'valorBase'], parcelas: ['parcelas'], juros: ['juros'],
  parcelasStatus: ['parcelas_status_json', 'parcelasStatus'], itens: ['itens_json'],
  relatorioPath: ['relatorioPath', 'relatorio_path'], relatorioGeradoEm: ['relatorioGeradoEm', 'relatorio_gerado_em'],
};
const JSON_FIELDS = ['servicosIds', 'pecasIds', 'parcelasStatus', 'itens'];
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const money = n => Math.round((n + Number.EPSILON) * 100) / 100;
function json(value, fallback) {
  if (value == null) return fallback;
  let parsed;
  try { parsed = typeof value === 'string' ? JSON.parse(value) : value; } catch { throw fail('Dados JSON inválidos.', 409); }
  if (!Array.isArray(parsed)) throw fail('Dados de itens inválidos.', 409);
  return parsed;
}
function decode(row, fields) {
  const order = {};
  for (const [key, column] of Object.entries(fields)) order[key] = JSON_FIELDS.includes(key) ? json(row[column], key === 'itens' ? null : []) : row[column];
  order.servicosIds ||= []; order.pecasIds ||= []; order.parcelasStatus ||= [];
  if (order.itens == null) {
    order.itens = ['servico', 'peca'].flatMap(tipo => order[tipo === 'peca' ? 'pecasIds' : 'servicosIds'].map(referencia => ({
      tipo, referencia, descricao: referencia, quantidade: 1, precoUnitario: null, subtotal: null,
    })));
    order.itensLegados = true;
  }
  for (const key of ['valorTotal', 'valorBase', 'parcelas', 'juros']) if (order[key] != null) order[key] = Number(order[key]);
  return order;
}
function validateItems(items) {
  if (!Array.isArray(items) || items.length > 500) throw fail('Lista de itens inválida.');
  const seen = new Set();
  return items.map(item => {
    if (!item || !['peca', 'servico'].includes(item.tipo) || typeof item.referencia !== 'string' || !item.referencia || item.referencia.length > 50) throw fail('Referência de item inválida.');
    const key = `${item.tipo}:${item.referencia}`;
    if (seen.has(key)) throw fail('Agrupe itens repetidos pela quantidade.');
    seen.add(key);
    if (!Number.isSafeInteger(item.quantidade) || item.quantidade <= 0) throw fail('Quantidade deve ser um inteiro positivo.');
    if (typeof item.descricao !== 'string' || !item.descricao.trim() || item.descricao.length > 2000) throw fail('Descrição do item obrigatória.');
    if (item.precoUnitario !== null && (typeof item.precoUnitario !== 'number' || !Number.isFinite(item.precoUnitario) || item.precoUnitario < 0)) throw fail('Preço unitário inválido.');
    const precoUnitario = item.precoUnitario === null ? null : money(item.precoUnitario);
    const subtotal = precoUnitario === null ? null : money(precoUnitario * item.quantidade);
    if (subtotal !== null && subtotal > 9999999999.99) throw fail('Subtotal excede o limite.');
    return { tipo: item.tipo, referencia: item.referencia, descricao: item.descricao.trim(), quantidade: item.quantidade, precoUnitario, subtotal };
  });
}
function stockQuantities(order) {
  const result = new Map();
  // Old clients consumed one unit per ID, even on canceled orders.
  if (!order || (!order.itensLegados && order.status === 'Cancelado')) return result;
  for (const item of order.itens) if (item.tipo === 'peca') result.set(item.referencia, (result.get(item.referencia) || 0) + item.quantidade);
  return result;
}
function stockDeltas(previous, next) {
  const before = stockQuantities(previous), after = stockQuantities(next);
  return [...new Set([...before.keys(), ...after.keys()])].sort().map(id => [id, (after.get(id) || 0) - (before.get(id) || 0)]).filter(([, delta]) => delta !== 0);
}
function createServiceOrders(pool) {
  async function schema(connection) {
    const [columns] = await connection.execute("SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ordens_servico'");
    const names = new Set(columns.map(c => c.COLUMN_NAME));
    for (const aliases of Object.values(FIELDS)) if (aliases.filter(alias => names.has(alias)).length > 1) throw fail('Colunas duplicadas de ordem de serviço: revisão de compatibilidade necessária.', 503);
    const fields = Object.fromEntries(Object.entries(FIELDS).map(([key, aliases]) => [key, aliases.find(a => names.has(a))]).filter(([, col]) => col));
    for (const key of ['id', 'veiculoId', 'dataEntrada', 'status', 'valorTotal']) if (!fields[key]) throw fail(`Esquema incompatível: ${key}. Execute as migrações autorizadas.`, 503);
    return fields;
  }
  async function hydrateLegacy(connection, orders) {
    const legacy = orders.filter(order => order.itensLegados);
    if (!legacy.length) return orders;
    const [columns] = await connection.execute("SELECT TABLE_NAME, COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('ordem_servico_pecas','ordem_servico_servicos')");
    for (const [tipo, table, reference, field] of [
      ['peca', 'ordem_servico_pecas', 'peca_id', 'pecasIds'],
      ['servico', 'ordem_servico_servicos', 'servico_id', 'servicosIds'],
    ]) {
      const available = columns.filter(column => column.TABLE_NAME === table).map(column => column.COLUMN_NAME);
      if (!available.includes('ordem_servico_id') || !available.includes(reference)) continue;
      const candidates = legacy.filter(order => !order[field].length);
      if (!candidates.length) continue;
      const [rows] = await connection.execute(`SELECT ordem_servico_id, ${reference} AS referencia, ${available.includes('quantidade') ? 'quantidade' : '1'} AS quantidade FROM ${table} WHERE ordem_servico_id IN (${candidates.map(() => '?').join(',')})`, candidates.map(order => order.id));
      for (const order of candidates) for (const row of rows.filter(item => item.ordem_servico_id === order.id)) {
        order[field].push(row.referencia);
        order.itens.push({ tipo, referencia: row.referencia, descricao: row.referencia, quantidade: Number(row.quantidade), precoUnitario: null, subtotal: null });
      }
    }
    return orders;
  }
  async function read(connection, fields, id, lock = false) {
    const [rows] = await connection.execute(`SELECT * FROM ordens_servico WHERE id = ?${lock ? ' FOR UPDATE' : ''}`, [id]);
    return rows[0] ? (await hydrateLegacy(connection, [decode(rows[0], fields)]))[0] : null;
  }
  async function list(id) {
    const connection = await pool.getConnection();
    try {
      const fields = await schema(connection);
      if (id) return await read(connection, fields, id);
      const [rows] = await connection.execute('SELECT * FROM ordens_servico ORDER BY id ASC');
      return await hydrateLegacy(connection, rows.map(row => decode(row, fields)));
    } finally { connection.release(); }
  }
  async function save(id, body, remove = false) {
    const connection = await pool.getConnection();
    try {
      const fields = await schema(connection);
      if (!fields.itens) throw fail('Migração de itens pendente. Execute migrate.php após autorização.', 503);
      const [engines] = await connection.execute("SELECT TABLE_NAME, ENGINE FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('ordens_servico','pecas')");
      if (engines.length !== 2 || engines.some(t => t.ENGINE !== 'InnoDB')) throw fail('Ordens e estoque precisam usar InnoDB.', 503);
      await connection.beginTransaction();
      const previous = id ? await read(connection, fields, id, true) : null;
      if (id && !previous) throw fail('Ordem não encontrada.', 404);
      const next = remove ? null : { ...previous, ...body, id: id || `os${Date.now()}${crypto.randomInt(1000)}` };
      if (next) {
        for (const key of ['veiculoId', 'dataEntrada', 'status']) if (!next[key]) throw fail(`Campo obrigatório: ${key}`);
        for (const key of ['dataEntrada', 'dataSaida']) if (next[key]) {
          const date = new Date(next[key]);
          if (Number.isNaN(date.getTime())) throw fail('Data inválida.');
          next[key] = date.toISOString().slice(0, 19).replace('T', ' ');
        }
        if (body.itens !== undefined) next.itens = validateItems(body.itens);
        else if (!previous) {
          next.itens = [];
          for (const tipo of ['servico', 'peca']) {
            const ids = json(body[tipo === 'peca' ? 'pecasIds' : 'servicosIds'] ?? body[tipo === 'peca' ? 'pecas_ids_json' : 'servicos_ids_json'], []);
            for (const ref of ids) {
              const [rows] = await connection.execute(`SELECT * FROM ${tipo === 'peca' ? 'pecas' : 'servicos'} WHERE id = ?`, [ref]);
              if (!rows[0]) throw fail('Item de catálogo não encontrado.');
              next.itens.push({ tipo, referencia: ref, descricao: rows[0].nome, quantidade: 1, precoUnitario: Number(rows[0][tipo === 'peca' ? 'preco' : 'valor']) });
            }
          }
        } else if (['pecasIds', 'servicosIds', 'pecas_ids_json', 'servicos_ids_json'].some(key => body[key] !== undefined && JSON.stringify(body[key]) !== JSON.stringify(previous[key] ?? previous[key === 'pecas_ids_json' ? 'pecasIds' : 'servicosIds']))) throw fail('Envie os itens completos para alterar peças ou serviços.');
        next.itens = validateItems(next.itens);
        if (next.itens.some(item => item.precoUnitario === null) || (previous?.itensLegados && JSON.stringify(next.itens) === JSON.stringify(previous.itens))) {
          if (!previous || JSON.stringify(next.itens) !== JSON.stringify(previous.itens) || Number(next.juros || 0) !== Number(previous.juros || 0)) throw fail('Informe os preços históricos antes de alterar os itens ou juros legados.');
          next.valorBase = previous.valorBase; next.valorTotal = previous.valorTotal;
        } else {
          next.juros = Number(next.juros || 0);
          if (!Number.isFinite(next.juros) || next.juros < 0) throw fail('Juros inválidos.');
          next.valorBase = money(next.itens.reduce((sum, item) => sum + item.subtotal, 0));
          next.valorTotal = money(next.valorBase * (1 + next.juros / 100));
          if (!Number.isFinite(next.valorTotal) || next.valorTotal > 9999999999.99) throw fail('Total excede o limite.');
        }
        next.parcelas = Number(next.parcelas ?? 1);
        if (!Number.isSafeInteger(next.parcelas) || next.parcelas < 1 || next.parcelas > 600) throw fail('Número de parcelas inválido.');
        next.parcelasStatus = json(body.parcelasStatus ?? body.parcelas_status_json ?? previous?.parcelasStatus, []);
        if (next.parcelasStatus.length > 600 || next.parcelasStatus.some(value => typeof value !== 'boolean')) throw fail('Situação de parcelas inválida.');
        next.servicosIds = next.itens.filter(i => i.tipo === 'servico').map(i => i.referencia);
        next.pecasIds = next.itens.filter(i => i.tipo === 'peca').map(i => i.referencia);
        next.itensLegados = false;
      }
      if (next) for (const item of next.itens) {
        if (previous?.itens.some(old => old.tipo === item.tipo && old.referencia === item.referencia)) continue;
        const [catalog] = await connection.execute(`SELECT id FROM ${item.tipo === 'peca' ? 'pecas' : 'servicos'} WHERE id = ?`, [item.referencia]);
        if (!catalog[0]) throw fail('Referência de catálogo não encontrada.');
      }
      for (const [ref, delta] of stockDeltas(previous, next)) {
        const [rows] = await connection.execute('SELECT quantidade FROM pecas WHERE id = ? FOR UPDATE', [ref]);
        if (!rows[0]) throw fail('Peça não encontrada no estoque.', 409);
        if (Number(rows[0].quantidade) < delta) throw fail(`Estoque insuficiente para ${ref}.`, 409);
        await connection.execute('UPDATE pecas SET quantidade = quantidade - ? WHERE id = ?', [delta, ref]);
      }
      if (remove) await connection.execute('DELETE FROM ordens_servico WHERE id = ?', [id]);
      else {
        const entries = Object.entries(fields).filter(([key]) => next[key] !== undefined && !(key === 'itens' && previous?.itensLegados && previous.itens.length === 0 && next.itens.length === 0));
        const value = key => JSON_FIELDS.includes(key) ? JSON.stringify(next[key]) : next[key];
        if (previous) {
          const updates = entries.filter(([key]) => key !== 'id');
          await connection.execute(`UPDATE ordens_servico SET ${updates.map(([, col]) => `\`${col}\` = ?`).join(', ')} WHERE id = ?`, [...updates.map(([key]) => value(key)), id]);
        } else await connection.execute(`INSERT INTO ordens_servico (${entries.map(([, col]) => `\`${col}\``).join(', ')}) VALUES (${entries.map(() => '?').join(', ')})`, entries.map(([key]) => value(key)));
      }
      const result = remove ? null : await read(connection, fields, next.id);
      await connection.commit(); return result;
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
  }
  return { list, save };
}
module.exports = { createServiceOrders, validateItems, stockDeltas, decode, FIELDS };
