<?php
declare(strict_types=1);
// This script refuses all database names except a dedicated disposable fixture.
if (getenv('DB_NAME') !== 'hirata_codex_test_migration') throw new RuntimeException('Use only the disposable migration fixture.');
require __DIR__ . '/../../migrate.php';
function check(bool $value, string $message): void { if (!$value) throw new RuntimeException($message); }
$config = migrationConfig(dirname(__DIR__, 2));
$db = new PDO('mysql:host=' . $config['DB_HOST'] . ';port=' . ($config['DB_PORT'] ?? '3306') . ';charset=utf8mb4', $config['DB_USER'], $config['DB_PASSWORD'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$db->exec('CREATE DATABASE hirata_codex_test_migration');
$db->exec('USE hirata_codex_test_migration');
$db->exec('CREATE TABLE ordens_servico (id VARCHAR(50) PRIMARY KEY, veiculoId VARCHAR(50), dataEntrada DATETIME, status VARCHAR(60), valorTotal DECIMAL(12,2)) ENGINE=InnoDB');
$db->exec("INSERT INTO ordens_servico VALUES ('osold', 'v1', NOW(), 'Entregue', 9876)");
$before = $db->query('SHOW CREATE TABLE ordens_servico')->fetch(PDO::FETCH_NUM)[1];
ob_start(); runMigrations(['migrate.php', '--dry-run']); $output = ob_get_clean();
check(str_contains($output, '[dry-run]'), 'dry-run output missing');
check($before === $db->query('SHOW CREATE TABLE ordens_servico')->fetch(PDO::FETCH_NUM)[1], 'dry-run changed schema');
check((int)$db->query("SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='hirata_migrations'")->fetchColumn() === 0, 'dry-run created control table');
runMigrations(['migrate.php']);
$first = $db->query('SHOW CREATE TABLE ordens_servico')->fetch(PDO::FETCH_NUM)[1];
runMigrations(['migrate.php']);
check($first === $db->query('SHOW CREATE TABLE ordens_servico')->fetch(PDO::FETCH_NUM)[1], 'second run changed schema');
check((float)$db->query("SELECT valorTotal FROM ordens_servico WHERE id='osold'")->fetchColumn() === 9876.0, 'legacy total changed');
check($db->query("SELECT itens_json FROM ordens_servico WHERE id='osold'")->fetchColumn() === null, 'invented historical data');
check((int)$db->query('SELECT COUNT(*) FROM hirata_migrations')->fetchColumn() > 0, 'migrations untracked');
echo "MySQL migration: OK (dry-run read-only, incremental, idempotent, tracked, legacy preserved).\n";
