<?php
declare(strict_types=1);
require __DIR__ . '/../../migrate.php';
function check(bool $value, string $message): void { if (!$value) throw new RuntimeException($message); }
$essential = ['id','veiculo_id','data_entrada','status','valor_total'];
$plan = migrationPlan(['ordens_servico' => $essential]);
check(isset($plan['os_add_itens_json_v1']), 'snapshot column missing');
foreach ($plan as $sql) check(!preg_match('/DROP|TRUNCATE|DELETE|UPDATE|INSERT/i', $sql), 'migration is not additive');
$complete = array_merge($essential, ['itens_json','valor_base','parcelas','juros','parcelas_status_json','servicos_ids_json','pecas_ids_json','cliente_id','data_saida']);
check(migrationPlan(['ordens_servico' => $complete]) === [], 'migration not idempotent');
$camel = ['id','veiculoId','dataEntrada','status','valorTotal','valorBase','parcelas','juros','parcelasStatus','servicosIds','pecasIds','clienteId','dataSaida','itens_json'];
check(migrationPlan(['ordens_servico' => $camel]) === [], 'camel aliases changed');
try { migrationPlan([]); throw new LogicException('missing schema accepted'); } catch (RuntimeException $e) { check(!($e instanceof LogicException), 'missing schema accepted'); }
echo "Migration planning: OK (additive, idempotent, aliases, missing schema).\n";
