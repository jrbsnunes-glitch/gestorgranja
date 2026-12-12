# Inventário MCP — Fase 0

Conferência de [Claude + GestorGranja plano de implementação (conector MCP).md](./Claude%20+%20GestorGranja%20plano%20de%20implementação%20(conector%20MCP).md) contra o código em 10/12/2026. Nenhum arquivo de aplicação foi alterado.

O roteiro está alinhado com a arquitetura: banco por tenant, slug no JWT, RBAC no token e fuso de negócio `America/Manaus`. A Fase 1 não deve começar antes das decisões da seção 8.

## 1. Como o tenant é resolvido hoje

Não existe coluna `tenantId` nas tabelas de negócio. Cada granja tem o próprio banco PostgreSQL.

1. O cadastro central (`apps/api/prisma/central/schema.prisma`, modelo `Tenant`) guarda `slug`, `databaseName`, licença e plano. Não guarda usuários nem movimentos.
2. O login envia `tenantSlug`, `username` e `password` (`LoginDto`). `AuthService.login` chama `assertLicenseActive(slug)` e abre o banco com `TenantPrismaService.getClient(slug)`.
3. `getClient` busca o slug no banco central e troca o nome do banco no `TENANT_DATABASE_URL`. O cliente Prisma fica em cache por slug.
4. O JWT (`JwtPayload`) leva `sub`, `username`, `tenantSlug`, `permissions`, `roles` e `barnIds`. Segredo: `JWT_SECRET`. Não há `aud` nem `iss`.
5. Nas rotas do painel, o serviço pede o banco com `user.tenantSlug`. O decorator `CurrentUser` só lê o usuário já colocado pelo guard.

Prefixo global da API: `/api`. Exemplo: `POST /api/v1/auth/login`.

### Onde um vazamento seria possível

| Ponto | Risco para o MCP |
| --- | --- |
| JWT do painel confia no `tenantSlug` assinado. Não recarrega o usuário a cada request. | O token MCP precisa de segredo e audiência próprios. O token do painel não pode valer em `POST /mcp`, e o contrário também. |
| Vários serviços aceitam `tenantSlug: string` cru: emissão fiscal, Sicoob, auditoria, métricas zootécnicas, estoque de ovos, varredura de alertas e o quiosque de ponto (`POST /api/v1/public/:tenantSlug/hr/time/...`). Os controllers do painel passam o slug do JWT. | Ferramenta nenhuma pode repassar slug, empresa ou banco vindo do modelo. Essas funções só entram se o slug for o do token já validado. |
| O quiosque público recebe o slug na URL e um segredo de dispositivo. | Fora do conector. Não copiar esse padrão. |
| `FinanceDashboardService` e `CommercialService.listOrders` carregam tabelas inteiras ou includes pesados. | Reusar a regra, não o método que devolve tudo. Ver seção 6. |

O isolamento do painel está correto quando o serviço usa `user.tenantSlug`. O MCP deve fazer o mesmo, com o slug vindo só do token OAuth.

## 2. Autenticação, perfis e login do painel

Login: slug da granja + usuário (3–32 caracteres) + senha. O e-mail não autentica. Senha conferida com bcrypt. Usuário inativo ou licença suspensa não entra. O token devolve permissões achatadas dos papéis.

`PermissionsGuard` exige uma das permissões declaradas na rota, ou `*`. Se `mustChangePassword` estiver ligado, o painel bloqueia até a troca. O MCP deve recusar esse usuário até ele trocar a senha no painel.

Papéis semeados em `apps/api/src/provisioning/permissions.seed.ts`:

| Papel | Pode |
| --- | --- |
| `admin` | `*` |
| `gestor_producao` | produção (ler, lançar, conferir, ajustar), ocorrências, nutrição, sanidade, relatórios, RH leitura |
| `operador_campo` | produção ler/lançar, ocorrências, nutrição, sync, RH leitura |
| `funcionario` | produção ler/lançar, sync, RH leitura |
| `financeiro` | financeiro, estoque, compras, vendas, caixa, fiscal, relatórios, RH leitura |
| `rh` | RH e relatórios |

Não existe `finance.read`. Quem lê o financeiro no painel usa `finance.write` ou, no dashboard, também `reports.read`. Listas de títulos exigem `finance.write`.

`barnIds` vai no token quando o papel está preso a um galpão. A listagem de lotes já usa `filterLotsByBarnScope`. Postura, mortalidade, ração e transferência de ração já chamam `assertBarnAccess` em `apps/api/src/common/barn-scope.ts`. Lista vazia significa acesso a todos os galpões. As escritas do conector devem chamar o mesmo helper. Não criar outra regra.

## 3. Módulos, rotas e serviços reutilizáveis

Tudo abaixo está em `apps/api/src`, prefixo `/api`. “Reutilizável” significa que o serviço já recebe `JwtPayload` e abre o banco do tenant. Onde a resposta atual é pesada ou insegura para o Claude, a ferramenta faz uma consulta nova com os mesmos helpers.

| Módulo | Rotas | Serviço | No MCP v1 |
| --- | --- | --- | --- |
| Produção e lotes | `v1/production` (`lots`, `daily-eggs`, `daily-mortality`, movimentos) | `ProductionService` | Leitura e lançamento simples |
| Galpões e lotes (cadastro) | `v1/cadastros` (`barns`, `flock-lots`) | `CadastrosService` | Só leitura de lote/galpão junto de `lotes_listar` |
| Mortalidade | `POST/GET v1/production/daily-mortality` | `createDailyMortality` / `listDailyMortality` | Lançamento com confirmação. O `PATCH` altera registro antigo e fica de fora |
| Ração | `v1/nutrition` (`daily-feed`, `feed-transfer`) | `NutritionService` | Consumo do dia. Transferência entre lotes fica de fora |
| Manejo e vacinas | `POST v1/production/manejo`; `v1/health` | `upsertManejo`, `Sanidade` | Fora da v1. Manejo mistura água, clínica e tratamento |
| Estoque | `v1/inventory` | `InventoryService` | Consulta de saldo. Movimento manual fica de fora |
| Vendas | `v1/commercial` | `CommercialService` | Lista leve e detalhe. Criar, confirmar e estornar venda ficam de fora (boleto, Pix, caixa) |
| Financeiro | `v1/finance` | `FinanceService`, `FinanceDashboardService` | Painel e listas. Pagar, receber, cancelar e estornar ficam de fora |
| Caixa | `v1/cash` | `CashService` | Situação do dia. Abrir, fechar, conferir, editar e apagar movimento ficam de fora |
| Bancos e boleto | `v1/finance` bank-accounts, `SicoobCobrancaService` | — | Fora da v1. Credenciais e PDF |
| Clientes e fornecedores | `GET/POST/PATCH v1/cadastros/partners` (permissão `finance.write`) | `CadastrosService.listPartners` / `createPartner` | Busca. Cadastro só se a decisão 4 incluir |
| Fiscal | `v1/fiscal` | `FiscalService`, `FiscalEmissionService` | Fora da v1 |
| Alertas, pendências, ocorrências | `GET v1/alerts`; `GET v1/operation/pending` e `occurrences` | `AlertsService.listOpen`, `OperationService` | Só leitura do que está aberto |
| Relatórios | `v1/reports` | `ProductionDailyReportService`, `FinanceTitlesReportService`, `SalesOrdersReportService` e outros | Fase 5, reaproveitando o gerador. RH e folha ficam de fora |
| RH, ponto, usuários, sync, compliance | `v1/hr`, `v1/users`, `v1/sync` | — | Fora da v1 |

Postura e ração são um registro por lote e data (`@@unique([flockLotId, date])`). O painel faz upsert e, se o dia já existe, substitui. Mortalidade não tem essa unicidade: cada `POST` cria outra linha.

Despesa tem dois destinos, e os dois já existem:

- Conta a pagar: `FinanceService.createPayable` (parceiro, conta contábil, valor, vencimento). Não entra no caixa.
- Despesa de caixa: `CashService.addMovement` com `isExpense`, ou `addDayExpense` no modo Vendas do Dia. Exige caixa aberto no modo Caixas Diários; no modo Vendas do Dia cai no livro `dayKey` de Manaus.

A prévia da despesa exige o destino, a conta contábil e, na conta a pagar, o fornecedor. Não grava os dois destinos, nem grava se faltar um desses dados.

## 4. Catálogo proposto

Na implementação, `contas_pagar_listar` e `contas_receber_listar` viram `titulos_listar`, e `clientes_buscar` e `fornecedores_buscar` viram `parceiros_buscar`. A tabela abaixo guarda o que cada uma responde. Entra também `contas_contabeis_listar`.

Nomes em snake_case. Leitura: `readOnlyHint: true`. Escrita: `*_preparar` (não grava, devolve `confirmation_token`) e `*_confirmar` (grava, idempotente). Schema estrito, sem campo de tenant. Texto livre do banco (nome, observação) volta em campo de dado, nunca como instrução.

### Leitura (12)

| Ferramenta | O que responde | Permissão | Serviço | Risco |
| --- | --- | --- | --- | --- |
| `painel_financeiro` | A pagar e a receber: `hoje`, `de_1_a_7_dias` e `atrasadas` sem sobreposição, mais a soma das três. Totais no banco | `finance.write` ou `reports.read` | Agregar no banco. Não chamar `dashboard()` | Médio. O dashboard ainda soma a tabela inteira na aplicação |
| `contas_pagar_listar` | Títulos com vencimento, situação e parceiro, paginado | `finance.write` | `FinanceService` com `select` curto | Baixo se houver limite de linhas |
| `contas_receber_listar` | Idem para receber | `finance.write` | idem | Baixo |
| `caixa_situacao` | Modo da empresa, caixa aberto ou livro do dia, saldo e movimentos daquele dia | `cash.read` ou `cash.write` | `CashService` + `Company.salesDeskMode` | Médio. `getDayBook` também traz vendas do dia; cortar boleto e nota |
| `producao_resumo` | Ovos, postura, perdas e quebras por período, galpão e lote | `production.read` | `ProductionDailyReportService` / consultas de `DailyEggProduction` | Médio. Limitar o período a `MCP_MAX_RANGE_DAYS` |
| `lotes_listar` | Lotes ativos, idade, aves e mortalidade acumulada | `production.read` | `ProductionService.listLots` | Baixo |
| `estoque_consultar` | Produto e ração, saldo e mínimo | `inventory.write` (`GET v1/inventory/products` não tem permissão só de leitura) | `InventoryService` | O papel `financeiro` tem essa permissão; `gestor_producao` não. Quem não tem `inventory.write` recebe erro |
| `vendas_listar` | Vendas do período sem itens, boleto e nota | `sales.read` ou `sales.write` | Consulta nova. Não usar `listOrders` | Alto se reusar o método atual |
| `venda_detalhe` | Uma venda, itens e totais, sem linha digitável, código de barras nem XML | `sales.read` ou `sales.write` | `SalesOrder` por id no tenant do token | Médio. Mascarar documento do cliente |
| `alertas_pendencias` | Alertas abertos, pendências e ocorrências abertas | Alertas: `reports.read`. Pendências: `production.read`. Ocorrências: `production.read` ou `occurrences.write` | `AlertsService.listOpen`, `PendingService.list` | Baixo. Não disparar `scan` |
| `clientes_buscar` | Clientes (`isCustomer`) | `finance.write` | `CadastrosService.listPartners` | Médio. CPF/CNPJ mascarados. A rota atual não usa `cadastros.read` |
| `fornecedores_buscar` | Fornecedores (`isSupplier`) | `finance.write` | idem | Médio |

### Escrita da primeira leva

`cliente_cadastrar` ficou fora da v1. Despesa fica para a segunda leva, depois de uma semana de piloto. Na despesa, a prévia exige destino (conta a pagar ou caixa), conta contábil e, na conta a pagar, o fornecedor. Sem isso não grava. O teto de uma despesa lançada pelo Claude é o maior gasto corriqueiro já gravado no tenant: o maior `CashMovement` com `isExpense`. Pedido de compra não entra nessa conta e não sobe o teto. Se ainda não houver despesa de caixa, a ferramenta recusa em vez de assumir um valor.

| Ferramenta | O que grava | Permissão | Serviço | Risco |
| --- | --- | --- | --- | --- |
| `producao_lancar_preparar` / `_confirmar` | Coleta do dia (extra, grande, médio, pequeno, trincado, sujo, deformado, descarte) por lote | `production.write` | `upsertDailyEgg` só se ainda não houver linha naquele lote e data | Alto se fizer upsert por cima de um dia já lançado. A v1 recusa quando o dia já existe |
| `mortalidade_lancar_preparar` / `_confirmar` | Quantidade, causa e data no lote | `production.write` | `createDailyMortality` | Médio. Pode repetir o mesmo dia; a idempotência segura a repetição da chamada, não dois eventos reais |
| `consumo_racao_lancar_preparar` / `_confirmar` | Quilos no lote e data, produto se informado | `nutrition.write` | `NutritionService.upsertFeed`, só insert | Alto pelo mesmo motivo da postura, e porque baixa estoque |
| `despesa_lancar_preparar` / `_confirmar` | Segunda leva. Conta a pagar ou despesa de caixa, nunca os dois | `finance.write` para conta a pagar; `cash.write` para caixa. `funcionario` e `operador_campo` não lançam | `createPayable` ou `addDayExpense` / `addMovement` | Alto. Prévia exige destino, conta contábil e, na conta a pagar, o fornecedor. Sem caixa aberto, a prévia explica e não grava |

Fora destas ferramentas: nota, boleto, Pix, pagamento, recebimento, estorno, exclusão, usuário, certificado, configuração e reset.

Origem `CLAUDE_MCP`: não criar colunas nas tabelas de negócio. A origem, o usuário, a ferramenta, a chave de idempotência e o hash do conteúdo ficam na tabela `McpWrite`, no banco do tenant, na mesma transação do lançamento. O painel só mostra «via Claude» se isso for pedido depois.

## 5. Fuso: «hoje», «mês» e «atrasadas»

Constante `DEFAULT_BUSINESS_TZ = America/Manaus` em `apps/api/src/common/calendar-date.util.ts`. Não há fuso por empresa. Manaus é UTC−4, sem horário de verão.

- «Hoje» e «mês» de vendas e de despesas usam `calendarDayKeyInTz` e `monthDayKeysInTz`.
- Data de negócio `@db.Date` é lida com `prismaDateToDayKey` (componentes UTC, porque o Prisma devolve meia-noite UTC).
- «Atrasadas» em `daysOverdue` (`finance-title-utils.ts`): diferença entre o vencimento (`@db.Date`) e o dia civil de Manaus. Zero se vence hoje ou no futuro. Título pago ou cancelado não entra.
- O ponto de RH usa `America/Sao_Paulo` e não entra no conector.

O dashboard financeiro e o fluxo de caixa usavam o relógio do processo. Isso foi corrigido em `finance-date.util.ts`, `finance-dashboard.service.ts` e `cash-flow.service.ts`. Instante (`createdAt`, `paidAt`, «agora») usa `America/Manaus`. Coluna `@db.Date` (vencimento) usa o dia gravado, sem aplicar fuso: meia-noite UTC em Manaus seria o dia anterior. As ferramentas MCP, quando existirem, seguem a mesma regra e agregam no banco. Não chamam `dashboard()`, que ainda soma a tabela inteira na aplicação.

## 6. Riscos

### Consultas pesadas

- `CommercialService.listOrders` traz até 200 vendas com itens, produto, nota fiscal e boleto.
- `FinanceDashboardService.dashboard` carrega todas as contas a pagar, todas as a receber e movimentos de caixa do mês, e soma na aplicação.
- `GET v1/finance/payables/detail` e `receivables/detail` devolvem a lista completa.
- `CashService.getDayBook` inclui movimentos e vendas do dia.

A ferramenta declara o período, pede `SUM`/`COUNT` no banco e pagina com cursor. Teto sugerido pelo roteiro: 50 linhas, 92 dias, 24 KB.

### Campos sensíveis (nunca sair na ferramenta nem no log)

- `User.passwordHash`
- `FiscalIssuerSettings`: `certificatePath`, `certificatePassword`, `certificatePasswordEnc`, `nfceCsc`, `nfceCscId`, `respTecCsrtEnc`
- `SicoobCobrancaSettings`: `clientId`, `certificatePasswordEnc`, `sandboxAccessTokenEnc`, conta corrente
- `BankBoleto`: `linhaDigitavel`, `codigoBarras`, `qrCode`
- Segredo do terminal de ponto
- `Partner.cpf`, `Partner.cnpj`, `Partner.document`: mascarar (mostrar só os últimos 2 dígitos, ou os 4 centrais conforme o tipo)

Contas pessoais (`PersonalBill`) não são da granja. Não entram.

### Rotas e scripts destrutivos (não viram ferramenta)

- `POST v1/commercial/orders/:id/void`
- `POST v1/finance/payables/:id/void-payment`, `PATCH .../cancel`, e o equivalente em receber
- `DELETE v1/cash/sessions/:id/movements/:movementId`
- `POST v1/production/egg-stock-config/resync` e `apply-costs`
- `POST v1/alerts/scan/all` (só admin)
- `deploy/reset-production-data.sh` apaga central, tenants e template quando `GESTORGRANJA_RESET_CONFIRM=APAGAR-TUDO`
- Emissão e cancelamento fiscal, registro de boleto Sicoob

### Ajustes do roteiro que a Fase 1 precisa respeitar

- A seção 12 manda `pnpm install`, migration e `pm2 restart` à mão. No VPS a atualização é só `cd /var/www/gestorgranja && bash atgranja.sh`. Nginx entra no fluxo que esse script já aplica, não num reload solto antes do código existir.
- Não há OAuth hoje. A Fase 2 é servidor novo. `MCP_TOKEN_SECRET` é diferente de `JWT_SECRET`.
- O arquivo do roteiro permanece com o nome longo. Este inventário é `docs/MCP-INVENTARIO.md`.

## 7. Onde guardar tokens OAuth e auditoria

| Dado | Onde | Por quê |
| --- | --- | --- |
| Cliente OAuth, códigos de autorização, hash do refresh, consentimento e revogação | Banco central | O token existe antes de abrir o banco da granja. A revogação tem que valer mesmo se aquele banco estiver fora. Um único lugar evita refresh órfão. |
| Auditoria MCP (hora, tenant, usuário, ferramenta, hash dos argumentos, resultado, duração, IP) | Banco central | Cobre tentativa sem tenant, allowlist vazia e falha de login. O `AuditLog` do tenant guarda JSON completo e não serve para isso. |
| Chave de idempotência e origem (`McpWrite`) | Banco do tenant, na mesma transação do lançamento | A tabela ainda não existe. Entra na Fase 1, sem coluna nova em conta a pagar, caixa, postura, mortalidade ou ração. |

O hash do refresh fica no central. O valor do token não é gravado. Argumentos de auditoria são mascarados antes do hash. Log de aplicação não leva documento, senha nem certificado.

## 8. Decisões aprovadas

A planilha `docs/GestorGranja-MCP-ajustes-e-decisoes.xlsx` ficou com a coluna Decisão final em branco. As sugestões das duas abas foram aprovadas em 10/12/2026 e passam a valer como decisão. Os nove ajustes técnicos da primeira aba continuam obrigatórios na construção do conector.

### Ajustes aprovados

1. Cada chamada MCP relê no banco do tenant se o usuário está ativo, se precisa trocar a senha, as permissões atuais e a licença. Não usa a permissão que veio dentro do token.
2. Cada ferramenta tem uma lista fechada de campos na resposta, com teste. A lista de campos proibidos continua, mas não é a única barreira.
3. `*_confirmar` recebe de novo os dados da prévia e o `confirmation_token`. O servidor confere o hash. Não grava só com o token.
4. O catálogo da seção 4 fica menor na implementação: `titulos_listar` (tipo pagar ou receber) no lugar das duas listas, e `parceiros_buscar` (tipo cliente ou fornecedor) no lugar das duas buscas. Entra também `contas_contabeis_listar`, senão a despesa não tem como escolher a conta.
5. Origem e idempotência na tabela `McpWrite`, sem colunas novas nas tabelas de negócio.
6. Escrita de produção e ração reusa `assertBarnAccess`. O painel já faz isso. Leitura de lotes já filtra por `filterLotsByBarnScope`.
7. O login OAuth, quando existir, exige `state` e redirect exato, trava o slug se a allowlist tiver um só tenant e responde erro genérico. Não há bloqueio de tentativas no login do painel hoje. Esse bloqueio nasce com o OAuth, sem mudar o login atual antes disso.
8. A prévia de mortalidade mostra o que já existe no lote naquele dia. A de ração mostra o saldo projetado e segue a regra atual do painel para saldo negativo.

### Decisões de produto

1. `MCP_ENABLED_TENANTS=aurora`. É o slug de produção. `demo` fica de fora.
2. A escrita segue a permissão do módulo: `production.write`, `nutrition.write`, `cash.write` ou `finance.write`. `funcionario` e `operador_campo` não lançam despesa.
3. Não há um valor fixo em reais. O teto de uma despesa do Claude é o maior gasto corriqueiro do tenant: o maior movimento de caixa com `isExpense`. Compras (pedido de compra) não entram e não elevam o teto. Sem nenhuma despesa de caixa já gravada, o lançamento é recusado.
4. Primeira leva: postura, mortalidade e ração. Despesa entra depois de uma semana de piloto. Cadastro de cliente fica fora da v1.
5. Fuso de todos os tenants do conector: `America/Manaus`. Não há coluna de fuso.
6. A prévia da despesa exige destino, conta contábil e, na conta a pagar, o fornecedor. Sem isso não grava.
7. Postura ou ração já gravada naquele lote e data é recusada, com orientação para corrigir no painel. Correção pelo Claude fica para uma ferramenta futura, com antes e depois.
8. Sem colunas novas nas tabelas de negócio. Origem, usuário, ferramenta, idempotência e hash ficam em `McpWrite`.

O fuso do dashboard (ajuste 9) já está corrigido no painel. Não falta definição de produto. A Fase 1 está na API, desligada (`MCP_ENABLED=false`): `POST /mcp` responde 404. Com a flag ligada e sem token, responde 401. Auditoria no banco central (`McpAuditLog`) e idempotência no banco da granja (`McpWrite`).

O Claude é opcional em dois níveis. `MCP_ENABLED` e `MCP_ENABLED_TENANTS=aurora` decidem se o operador oferece o conector. A granja só entra se `Company.claudeConnectorEnabled` estiver ligado em Dados da empresa (padrão desligado). O segredo OAuth pode ficar vazio: o cliente público usa PKCE S256. O callback do Claude é `https://claude.ai/api/mcp/auth_callback`, comparado por igualdade. O loopback do Claude Code só é aceito com `MCP_ALLOW_LOOPBACK_REDIRECT=true` (desligado por padrão). Só um administrador (`*`) liga ou desliga o interruptor em Dados da empresa. Quem tem `cadastros.write` lista e revoga conexões. Desligar o interruptor revoga os refresh da granja na hora. A chamada no aplicativo corta em 230 segundos.
