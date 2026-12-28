# Seleção de serviços e edição financeira — 2.22.0

## Comportamento

No catálogo de Meus Carros, **Selecionar todos** adiciona os serviços disponíveis ainda não selecionados. Com busca ou categoria ativa, o botão passa a **Selecionar visíveis**. Desmarcar segue o mesmo filtro, sem remover escolhas fora dele. Serviços já incluídos na revisão não são duplicados; observações de escolhas existentes são preservadas. A seleção não executa gravações nem novas consultas.

O teto de 30 serviços por revisão era uma restrição técnica anterior, sem necessidade de negócio. Esta versão o remove da interface, da montagem do envio e das duas funções de gravação. Não existe um novo teto por quantidade. Permanece a proteção de tamanho de 64 KiB por envio, além das validações de descrição, observações, duplicatas, propriedade e concorrência. Um envio com observações excessivas recebe mensagem traduzida para reduzi-las.

Em receitas e despesas novas, escolher uma descrição do autocomplete habilita até três badges abaixo do valor. Cada badge representa um dos três lançamentos mais recentes, pela data de competência e, em empate, pelo identificador. Os critérios são descrição exata, tipo e moeda da conta. Lançamentos cancelados, valores negativos/zero e competências posteriores ao dia da consulta ficam de fora. Os valores podem se repetir: são três registros, não três valores distintos. A seleção da descrição preserva o valor atual; somente clicar no badge o substitui.

Digitar livremente não busca valores. Editar a descrição depois de selecioná-la remove os badges. Uma descrição sem histórico não mostra badges. Uma falha na consulta informa o problema de maneira traduzida e mantém a digitação manual disponível.

Editar uma transferência abre os campos de origem, destino e inversão. O destino precisa ser diferente da origem, pertencer ao mesmo usuário e usar a mesma moeda. Contas arquivadas já vinculadas ao lançamento continuam visíveis para preservar o histórico; novas escolhas usam contas ativas. Cartões não são destinos de transferências comuns. Pagamentos de fatura mantêm o cartão de destino bloqueado e a inversão indisponível.

A edição atualiza o lançamento existente, sem recriar transferências. Status de pagamento, data efetiva, observações e demais campos não modificados são preservados. Quando o lançamento pertence a uma série, a escolha de escopo existente continua disponível, incluindo o destino entre os campos atualizados nas recorrências selecionadas.

## Consultas e segurança

O autocomplete existente continua usando seus dados atuais. Para buscar os três últimos valores de todo o histórico, inclusive registros fora da janela de 300 lançamentos do autocomplete, existe uma consulta específica após a seleção:

- `mf_recent_amounts(text,text,text,date)` retorna somente `id`, `amount` e `payment_date`, no máximo três linhas. O valor decimal é transportado como texto; preencher o campo não exige cálculo monetário.
- A função usa `SECURITY INVOKER`, `search_path` vazio, identidade de `auth.uid()`, RLS existente e vínculo com conta do mesmo proprietário. Não recebe um identificador de usuário escolhido pelo cliente. Execução revogada de `PUBLIC`/`anon` e concedida a `authenticated`.
- O índice parcial `mf_recent_amounts_lookup` usa o método nativo `HASH` para igualdade da descrição em registros não cancelados de valor positivo. Esse método funciona com a comparação de igualdade sob RLS e evita falhas de tamanho de entrada de índices B-tree para descrições antigas muito longas. O PostgreSQL verifica a descrição completa; colisões não misturam lançamentos. Os índices existentes por proprietário e data permanecem disponíveis ao planejador, e somente as três linhas mais recentes após os filtros são devolvidas.
- Cache de dez minutos por usuário, descrição, tipo, moeda e dia, com cancelamento da requisição e verificação da identidade antes/depois da leitura. As invalidações financeiras existentes incluem essa consulta. Não há busca de valores ao abrir a tela ou a cada tecla.
- A transferência usa o fluxo de atualização existente, incluindo filtros por proprietário e os gatilhos de autorização de referências do banco. Não há novo endpoint de gravação nem esquema por plataforma.

## Migrações e publicação

Aplicar, nesta ordem, antes do frontend:

1. [20261227011107_car_revision_item_payload_limits.sql](../supabase/migrations/20261227011107_car_revision_item_payload_limits.sql): substitui a restrição do array de serviços e atualiza `car_record_service` e `car_legacy_revision_add_services`. As funções mantêm autenticação, bloqueios transacionais, idempotência e validações. A restrição aceita arrays de até 30 itens anteriormente válidos ou arrays maiores dentro da proteção de tamanho, preservando também observações históricas maiores. Nenhuma tabela ou linha é apagada; `DROP CONSTRAINT` remove somente a regra anterior, que é substituída dentro da mesma transação.
2. [20261227011110_finance_recent_amounts.sql](../supabase/migrations/20261227011110_finance_recent_amounts.sql): cria a função de leitura e o índice parcial. Não cria tabelas nem altera valores financeiros.

O backend permanece compartilhado por web e Android. Clientes antigos continuam aceitos. O cliente Android não ganha os novos controles automaticamente; pode usar os mesmos contratos em sua própria entrega. A criação do índice e a validação da restrição exigem os bloqueios normais de DDL; planejar a publicação conforme o volume do banco. Estas migrações devem ser aplicadas pelo fluxo oficial, sem editar versões já aplicadas.

## Verificação

Os testes usam dados sintéticos. A suíte de banco executa as migrações canônicas em PostgreSQL isolado via PGlite, incluindo revisões com 37 serviços, idempotência, limite de tamanho, valores antigos fora do cache do autocomplete e bloqueios entre proprietários. Um teste de `EXPLAIN ANALYZE` com 10.003 lançamentos verifica o uso do índice sob RLS autenticada, sem varredura sequencial das transações. Outro cobre descrições com 4.096 caracteres e valores repetidos.

Testes de componentes verificam zero/um/dois/três badges, carregamento, erros, cancelamento, troca de identidade/moeda, preenchimento somente por clique, filtros de seleção, duplicatas, edição de destino, inversão, moeda, cartão, fatura e escopo de recorrência. Os fluxos principais de catálogo e finanças têm testes Chromium em 320, 768 e 1440 pixels; os cenários financeiros também estão incluídos no projeto WebKit do CI. A medição de cobertura global e alterada, lint, build, orçamento de assets e orçamento de consultas fazem parte da validação da entrega. Os resultados efetivamente executados são registrados no PR.
