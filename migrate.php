<?php
declare(strict_types=1);

/** Additive migrations only. No schema.sql import and no historical price backfill. */
function migrationConfig(string $root): array
{
    $values = [];
    foreach ([$root . '/.env', $root . '/backend/.env'] as $file) {
        if (!is_file($file)) continue;
        foreach (file($file, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
            if (!preg_match('/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/', $line, $match)) continue;
            $value = trim($match[2]);
            if (strlen($value) >= 2 && (($value[0] === '"' && substr($value, -1) === '"') || ($value[0] === "'" && substr($value, -1) === "'"))) $value = substr($value, 1, -1);
            else $value = preg_replace('/\s+#.*$/', '', $value);
            $values[$match[1]] = $value;
        }
    }
    foreach (['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'DB_PASS', 'DB_CHARSET'] as $key) {
        $value = getenv($key);
        if ($value !== false) $values[$key] = $value;
    }
    foreach (['DB_HOST', 'DB_NAME', 'DB_USER'] as $key) if (empty($values[$key])) throw new RuntimeException('Configuração ausente: ' . $key);
    $values['DB_PASSWORD'] = $values['DB_PASSWORD'] ?? $values['DB_PASS'] ?? '';
    return $values;
}

function migrationPlan(array $tables): array
{
    if (!isset($tables['ordens_servico'])) throw new RuntimeException('Tabela ordens_servico ausente; inicialização deve ser revisada pelo responsável.');
    $columns = $tables['ordens_servico'];
    $definitions = [
        'itens_json' => [['itens_json'], 'JSON NULL'],
        'valor_base' => [['valor_base', 'valorBase'], 'DECIMAL(12,2) NULL'],
        'parcelas' => [['parcelas'], 'INT NULL'],
        'juros' => [['juros'], 'DECIMAL(8,2) NULL'],
        'parcelas_status_json' => [['parcelas_status_json', 'parcelasStatus'], 'JSON NULL'],
        'servicos_ids_json' => [['servicos_ids_json', 'servicosIds'], 'JSON NULL'],
        'pecas_ids_json' => [['pecas_ids_json', 'pecasIds'], 'JSON NULL'],
        'cliente_id' => [['cliente_id', 'clienteId'], 'VARCHAR(50) NULL'],
        'data_saida' => [['data_saida', 'dataSaida'], 'DATETIME NULL'],
    ];
    foreach ([['id'], ['veiculo_id','veiculoId'], ['data_entrada','dataEntrada'], ['status'], ['valor_total','valorTotal']] as $aliases) {
        if (!array_intersect($aliases, $columns)) throw new RuntimeException('Coluna essencial ausente: ' . $aliases[0] . '; revisão manual necessária.');
    }
    foreach ($definitions as [$aliases]) {
        if (count(array_intersect($aliases, $columns)) > 1) throw new RuntimeException('Aliases duplicados; revisão manual necessária: ' . implode(', ', $aliases));
    }
    foreach ([['veiculo_id','veiculoId'], ['data_entrada','dataEntrada'], ['valor_total','valorTotal']] as $aliases) {
        if (count(array_intersect($aliases, $columns)) > 1) throw new RuntimeException('Aliases duplicados; revisão manual necessária: ' . implode(', ', $aliases));
    }
    $steps = [];
    foreach ($definitions as $name => [$aliases, $definition]) {
        if (!array_intersect($aliases, $columns)) $steps['os_add_' . $name . '_v1'] = 'ALTER TABLE `ordens_servico` ADD COLUMN `' . $name . '` ' . $definition;
    }
    return $steps;
}

function runMigrations(array $argv): int
{
    $dryRun = in_array('--dry-run', $argv, true);
    if (array_diff(array_slice($argv, 1), ['--dry-run'])) throw new RuntimeException('Uso: php migrate.php [--dry-run]');
    $config = migrationConfig(__DIR__);
    $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', $config['DB_HOST'], (int)($config['DB_PORT'] ?? 3306), $config['DB_NAME']);
    $db = new PDO($dsn, $config['DB_USER'], $config['DB_PASSWORD'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC, PDO::ATTR_EMULATE_PREPARES => false]);
    $locked = false;
    try {
        if (!$dryRun) {
            $locked = (int)$db->query("SELECT GET_LOCK(CONCAT('hirata_migrate_', DATABASE()), 10)")->fetchColumn() === 1;
            if (!$locked) throw new RuntimeException('Outra migração está em execução.');
        }
        $tables = [];
        foreach ($db->query('SELECT TABLE_NAME, COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE()') as $row) $tables[$row['TABLE_NAME']][] = $row['COLUMN_NAME'];
        $steps = migrationPlan($tables); // Validate before creating even the tracking table.
        $controlSql = 'CREATE TABLE `hirata_migrations` (`version` VARCHAR(100) PRIMARY KEY, `applied_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB';
        if (!isset($tables['hirata_migrations'])) {
            echo ($dryRun ? '[dry-run] ' : '') . $controlSql . PHP_EOL;
            if (!$dryRun) $db->exec($controlSql);
        }
        $applied = isset($tables['hirata_migrations']) ? $db->query('SELECT version FROM hirata_migrations')->fetchAll(PDO::FETCH_COLUMN) : [];
        foreach ($steps as $version => $sql) {
            // DDL autocommits in MySQL. Re-inspection makes interrupted runs resumable.
            if (in_array($version, $applied, true)) throw new RuntimeException('Divergência entre esquema e histórico: ' . $version);
            echo ($dryRun ? '[dry-run] ' : '') . $sql . PHP_EOL;
            if (!$dryRun) {
                $db->exec($sql);
                $record = $db->prepare('INSERT INTO hirata_migrations (version) VALUES (?)');
                $record->execute([$version]);
            }
        }
        // Recover tracking after an interruption between successful DDL and INSERT.
        if (!$dryRun && !in_array('os_items_storage_v1', $applied, true)) {
            $db->exec("INSERT IGNORE INTO hirata_migrations (version) VALUES ('os_items_storage_v1')");
        }
        echo $dryRun ? "Simulação concluída. Nenhuma escrita executada.\n" : "Migrações concluídas. Dados legados preservados; preços históricos não inferidos.\n";
        return 0;
    } finally {
        if ($locked) $db->query("SELECT RELEASE_LOCK(CONCAT('hirata_migrate_', DATABASE()))");
    }
}

if (PHP_SAPI === 'cli' && realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    try { exit(runMigrations($argv)); }
    catch (Throwable $error) {
        // Connection exceptions can contain sensitive configuration. Never echo them.
        fwrite(STDERR, $error instanceof PDOException ? "Falha MySQL. Verifique conectividade, permissões e configuração.\n" : $error->getMessage() . PHP_EOL);
        exit(1);
    }
}
