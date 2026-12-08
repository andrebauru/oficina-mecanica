// Run only against a disposable MariaDB/MySQL instance explicitly selected by test port.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const mysql = require('mysql2/promise');
const { createServiceOrders } = require('../src/services/serviceOrders');
const part = (quantidade = 2) => ({ tipo: 'peca', referencia: 'p1', descricao: 'Peça histórica', quantidade, precoUnitario: 100 });
async function fixture(convention) {
  const admin = await mysql.createConnection({ host: '127.0.0.1', port: Number(process.env.HIRATA_TEST_MYSQL_PORT), user: 'root' });
  const database = `hirata_codex_test_${convention}_${Date.now()}`;
  await admin.execute(`CREATE DATABASE IF NOT EXISTS ${database}`);
  await admin.end();
  const pool = mysql.createPool({ host: '127.0.0.1', port: Number(process.env.HIRATA_TEST_MYSQL_PORT), user: 'root', database, decimalNumbers: true });
  const col = (snake, camel) => convention === 'snake' ? snake : camel;
  await pool.execute(`CREATE TABLE IF NOT EXISTS ordens_servico (
    id VARCHAR(50) PRIMARY KEY, ${col('veiculo_id','veiculoId')} VARCHAR(50) NOT NULL,
    ${col('data_entrada','dataEntrada')} DATETIME NOT NULL, ${col('data_saida','dataSaida')} DATETIME NULL,
    status VARCHAR(60), descricao TEXT, servicos_ids_json JSON NULL, pecas_ids_json JSON NULL,
    ${col('valor_total','valorTotal')} DECIMAL(12,2) NOT NULL, valor_base DECIMAL(12,2), parcelas INT, juros DECIMAL(8,2), parcelas_status_json JSON,
    itens_json JSON NULL) ENGINE=InnoDB`);
  await pool.execute('CREATE TABLE IF NOT EXISTS pecas (id VARCHAR(50) PRIMARY KEY, nome TEXT, preco DECIMAL(12,2), quantidade INT) ENGINE=InnoDB');
  await pool.execute('CREATE TABLE IF NOT EXISTS servicos (id VARCHAR(50) PRIMARY KEY, nome TEXT, valor DECIMAL(12,2)) ENGINE=InnoDB');
  await pool.execute("INSERT IGNORE INTO pecas VALUES ('p1','Catálogo',999,20)");
  return { pool, col, orders: createServiceOrders(pool) };
}
for (const convention of ['snake','camel']) test(`MySQL ${convention}: persistence, stock, rollback, legacy and concurrency`, { skip: !process.env.HIRATA_TEST_MYSQL_PORT }, async () => {
  const { pool, col, orders } = await fixture(convention);
  const stock = async () => (await pool.execute("SELECT quantidade FROM pecas WHERE id='p1'"))[0][0].quantidade;
  const body = { veiculoId: 'v1', dataEntrada: '2026-01-02T03:00:00Z', status: 'Em andamento', itens: [part()], juros: 10, parcelas: 2 };
  try {
    const initialStock = await stock();
    const created = await orders.save(null, body);
    assert.match(created.id, /^os\d+$/);
    assert.equal(created.valorTotal, 220);
    assert.equal(await stock(), initialStock - 2);
    await pool.execute("UPDATE pecas SET preco=5555, nome='Novo catálogo' WHERE id='p1'");
    const unchanged = await orders.save(created.id, { descricao: 'Somente descrição' });
    assert.equal(unchanged.itens[0].precoUnitario, 100);
    assert.equal(unchanged.itens[0].descricao, 'Peça histórica');
    assert.equal(await stock(), initialStock - 2);
    await assert.rejects(orders.save(created.id, { itens: [part(999)] }), /Estoque insuficiente/);
    assert.equal((await orders.list(created.id)).itens[0].quantidade, 2);
    assert.equal(await stock(), initialStock - 2);
    await orders.save(created.id, { itens: [part(5)] });
    assert.equal(await stock(), initialStock - 5);
    await orders.save(created.id, { status: 'Cancelado' });
    await orders.save(created.id, { status: 'Cancelado' });
    assert.equal(await stock(), initialStock);
    await orders.save(created.id, { status: 'Em andamento' });
    assert.equal(await stock(), initialStock - 5);
    await orders.save(created.id, {}, true);
    assert.equal(await stock(), initialStock);
    const oldId = `oslegacy_${Date.now()}`;
    await pool.execute(`INSERT INTO ordens_servico (id, ${col('veiculo_id','veiculoId')}, ${col('data_entrada','dataEntrada')}, status, pecas_ids_json, ${col('valor_total','valorTotal')}, parcelas) VALUES (?, 'v1', NOW(), 'Em andamento', '["p1"]', 456, 1)`, [oldId]);
    const legacy = await orders.save(oldId, { descricao: 'Preservar total' });
    assert.equal(legacy.valorTotal, 456);
    assert.equal(legacy.itens[0].precoUnitario, null);
    assert.equal(await stock(), initialStock);
    const emptyId = `oslegacy_empty_${Date.now()}`;
    await pool.execute(`INSERT INTO ordens_servico (id, ${col('veiculo_id','veiculoId')}, ${col('data_entrada','dataEntrada')}, status, ${col('valor_total','valorTotal')}, parcelas) VALUES (?, 'v1', NOW(), 'Entregue', 789, 1)`, [emptyId]);
    assert.equal((await orders.save(emptyId, { descricao: 'Sem itens detalhados' })).valorTotal, 789);
    assert.equal((await orders.save(emptyId, { parcelasStatus: [true] })).valorTotal, 789);
    await pool.execute('CREATE TABLE ordem_servico_servicos (ordem_servico_id VARCHAR(50), servico_id VARCHAR(50)) ENGINE=InnoDB');
    await pool.execute('INSERT INTO ordem_servico_servicos VALUES (?, ?)', [emptyId, 'srv-old']);
    const relational = await orders.list(emptyId);
    assert.equal(relational.itens[0].referencia, 'srv-old');
    assert.equal(relational.itens[0].precoUnitario, null);
    assert.equal((await orders.save(emptyId, { parcelasStatus: [true] })).valorTotal, 789);
    // Two concurrent creations cannot both consume the final units.
    const available = await stock();
    const outcomes = await Promise.allSettled([orders.save(null, { ...body, itens: [part(available)] }), orders.save(null, { ...body, itens: [part(available)] })]);
    assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(await stock(), 0);
  } finally { await pool.end(); }
});
test('MySQL: reads work before migration; writes fail safely without items storage', { skip: !process.env.HIRATA_TEST_MYSQL_PORT }, async () => {
  const connection = await mysql.createConnection({ host: '127.0.0.1', port: Number(process.env.HIRATA_TEST_MYSQL_PORT), user: 'root' });
  const name = `hirata_codex_test_unmigrated_${Date.now()}`;
  let pool;
  try {
    await connection.execute(`CREATE DATABASE ${name}`);
    await connection.query(`USE ${name}`);
    await connection.execute('CREATE TABLE ordens_servico (id VARCHAR(50) PRIMARY KEY, veiculo_id VARCHAR(50), data_entrada DATETIME, status VARCHAR(60), valor_total DECIMAL(12,2)) ENGINE=InnoDB');
    await connection.execute("INSERT INTO ordens_servico VALUES ('osold', 'v1', NOW(), 'Entregue', 123)");
    pool = mysql.createPool({ host: '127.0.0.1', port: Number(process.env.HIRATA_TEST_MYSQL_PORT), user: 'root', database: name });
    const orders = createServiceOrders(pool);
    assert.equal((await orders.list('osold')).valorTotal, 123);
    await assert.rejects(orders.save('osold', { descricao: 'Teste' }), error => error.statusCode === 503);
    assert.equal((await orders.list('osold')).valorTotal, 123);
  } finally { if (pool) await pool.end(); await connection.end(); }
});
