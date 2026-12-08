const express = require('express');
const { createServiceOrders } = require('../services/serviceOrders');
const { generateServiceOrderPdfBuffer } = require('../services/serviceOrderPdf');
module.exports = function serviceOrderRoutes(pool, safeRoute) {
  const router = express.Router();
  const orders = createServiceOrders(pool);
  router.get('/', safeRoute(async (req, res) => {
    const rows = await orders.list();
    return res.json(rows.filter(row => Object.entries(req.query).every(([key, value]) => !(key in row) || String(row[key]) === String(value))));
  }));
  // A narrow catalog response avoids camelCase/snake_case mismatches in generic routes.
  router.get('/catalogo', safeRoute(async (_req, res) => {
    const [[vehicles], [clients], [services], [parts]] = await Promise.all([
      pool.execute('SELECT * FROM veiculos'),
      pool.execute('SELECT id, nome, email, telefone FROM clientes'),
      pool.execute('SELECT id, nome, descricao, valor FROM servicos'),
      pool.execute('SELECT id, nome, codigo, marca, preco, quantidade FROM pecas'),
    ]);
    return res.json({
      veiculos: vehicles.map(row => ({ id: row.id, clienteId: row.cliente_id ?? row.clienteId, marca: row.marca, modelo: row.modelo, placa: row.placa, ano: row.ano })),
      clientes: clients, servicos: services.map(row => ({ ...row, valor: Number(row.valor) })),
      pecas: parts.map(row => ({ ...row, preco: Number(row.preco), quantidade: Number(row.quantidade) })),
    });
  }));
  router.get('/:id/pdf', safeRoute(async (req, res) => {
    const ordem = await orders.list(req.params.id);
    if (!ordem) return res.status(404).json({ message: 'Ordem não encontrada.' });
    const [vehicles] = await pool.execute('SELECT * FROM veiculos WHERE id = ?', [ordem.veiculoId]);
    const veiculo = vehicles[0] || {};
    const customerId = ordem.clienteId || veiculo.cliente_id || veiculo.clienteId;
    const [clients] = customerId ? await pool.execute('SELECT * FROM clientes WHERE id = ?', [customerId]) : [[]];
    const [companies] = await pool.execute('SELECT * FROM configuracoes LIMIT 1');
    const pdf = await generateServiceOrderPdfBuffer({ ordem, veiculo, cliente: clients[0], configuracao: companies[0], idiomas: req.query.idiomas });
    res.type('pdf').set('Content-Disposition', 'inline; filename="ordem-servico.pdf"').send(pdf);
  }));
  router.get('/:id', safeRoute(async (req, res) => {
    const order = await orders.list(req.params.id);
    return order ? res.json(order) : res.status(404).json({ message: 'Ordem não encontrada.' });
  }));
  router.post('/', safeRoute(async (req, res) => res.status(201).json(await orders.save(null, req.body))));
  for (const method of ['put', 'patch']) router[method]('/:id', safeRoute(async (req, res) => res.json(await orders.save(req.params.id, req.body))));
  router.delete('/:id', safeRoute(async (req, res) => { await orders.save(req.params.id, {}, true); return res.status(204).send(); }));
  return router;
};
