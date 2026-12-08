# Itens históricos, estoque e documentos

## Antes de ativar

As alterações de esquema são manuais. Este código não executa migrações no startup.
O responsável deve revisar o esquema real, obter autorização e fazer backup antes de
executar `php migrate.php --dry-run` e, somente após aprovação operacional,
`php migrate.php`. O script lê `.env` da raiz e `backend/.env`, com variáveis do
processo tendo precedência; aceita `DB_PASSWORD` e `DB_PASS`. Requer PHP 8+ com
PDO MySQL e permissões para inspecionar o esquema e executar o DDL planejado.
O dry-run não cria sequer a tabela de controle. DDL MySQL tem commit implícito;
cada etapa inspeciona a existência da coluna, permitindo retomar uma interrupção.
Não há rollback destrutivo. Nenhum script importa `backend/schema.sql`.

A aplicação inspeciona os aliases camelCase/snake_case sem renomear colunas.
Aliases duplicados exigem revisão, evitando escolher dados por suposição.
`itens_json` contém, por item: `tipo` (`peca`/`servico`), `referencia`, `descricao`,
`quantidade`, `precoUnitario` e `subtotal`. O subtotal e o total são calculados no
servidor. A regra de juros permanece `base × (1 + juros / 100)`; não foram criados
descontos ou tributos. Ordens/estoque precisam ser InnoDB.

## Compatibilidade

Ordens antigas continuam legíveis sem migração. Escritas exigem `itens_json`.
IDs existentes são preservados; novos IDs mantêm o formato `os` seguido de dígitos.
IDs legados e tabelas associativas existentes podem estabelecer referências e
quantidades, mas não preços/descrições históricos: esses preços ficam `null`,
sem consultar preços atuais para preencher o passado. O total legado permanece
intacto em alterações de metadados/pagamentos. Alterar itens ou juros exige que
o operador forneça todos os preços conhecidos; não se deve inferi-los do catálogo.

O cliente anterior baixava uma unidade por ID de peça, inclusive em ordens
canceladas. Esse comportamento orienta a transição dos registros legados; tabelas
associativas com quantidade explícita usam esse valor. O responsável deve conferir
inconsistências históricas do estoque antes da ativação. Novas ordens movimentam
as quantidades reais, edições movimentam somente a diferença, cancelar devolve e
reabrir baixa novamente. Ordem, itens e estoque são gravados na mesma transação.

`GET /api/ordens_servico/catalogo` fornece apenas os campos necessários à tela.
POST/PUT/PATCH aceitam `itens`; os arrays `pecasIds`/`servicosIds` continuam nas
respostas. Clientes antigos podem criar ordens por IDs (preços capturados naquele
momento); editar itens requer os snapshots completos para preservar o histórico.
Não use um frontend antigo para movimentar estoque junto com esta API.

## PDFs e idiomas

`GET /api/ordens_servico/:id/pdf?idiomas=ja,pt` gera o PDF no backend.
Japonês vem sempre primeiro; português é selecionado por padrão. `ja` sozinho
ou qualquer subconjunto de `pt,en,fil,vi,id` é aceito. A seleção não depende do
idioma do painel. Contratos em branco aceitam `idiomas=ja,en,...` e continuam
aceitando `lang`. Cada idioma secundário dos contratos recebe uma seção bilíngue
com o japonês, preservando as cláusulas existentes; o carnê é mantido quando existe.

Os três documentos compartilham cabeçalho, A4, paginação e marca-d'água fixa do
logo original. Chromium e fontes CJK precisam estar disponíveis no servidor;
`PUPPETEER_EXECUTABLE_PATH` permite selecionar o executável. Recursos remotos são
bloqueados na geração; fontes do sistema devem cobrir japonês e vietnamita.

## Verificações reproduzíveis

- `npm run build` (raiz): TypeScript e bundle.
- `npm --prefix backend run check`: sintaxe existente do backend.
- `npm --prefix backend test`: regras, idiomas, HTML; testes opcionais são pulados.
- `php -l migrate.php` e `php backend/test/migrations.php`.
- `HIRATA_TEST_PDF=1 PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium npm --prefix backend test`:
  PDFs reais; requer `pdftotext` e `pdfimages` do Poppler.
- Em MariaDB/MySQL **descartável**, root sem senha, acessível apenas em localhost:
  `HIRATA_TEST_MYSQL_PORT=33316 npm --prefix backend test`. Cria bancos exclusivos
  `hirata_codex_test_*`; nunca aponta para as configurações de produção.
- No mesmo ambiente descartável: `DB_HOST=127.0.0.1 DB_PORT=33316
  DB_NAME=hirata_codex_test_migration DB_USER=root DB_PASSWORD='' php
  backend/test/migrations.mysql.php` (comando em uma linha). O banco não pode
  existir previamente. Comprova dry-run sem escritas, idempotência e preservação.

Os testes usam dados fictícios. Não iniciar `backend/server.js` para esses testes:
o startup existente possui tarefas de manutenção que não fazem parte desta mudança.
