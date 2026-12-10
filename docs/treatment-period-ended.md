# Término do período de um tratamento

## Comportamento

Um tratamento finito deixa de aparecer em **Ativos** e passa para **Encerrados** quando o instante `end_exclusive_at` da revisão mais recente é atingido. Seu badge é **Período encerrado**, distinto do encerramento manual. Tratamentos contínuos, sem agenda válida ou ainda dentro do prazo mantêm o comportamento existente.

O indicador 83/90 significa 83 registros como tomadas dentre 90 doses previstas. O término não preenche os sete registros restantes, não prolonga a prescrição e não altera dose, horários, duração, eventos ou status persistido. Histórico e calendário continuam aceitando registro, edição e desfazer de ocorrências anteriores, usando as mesmas RPCs e regras de versão/idempotência. Novas ocorrências fora do período continuam proibidas.

A lista encerrada mantém a paginação e o filtro de busca no servidor: não se filtram apenas os vinte itens já baixados. Contadores de tratamentos ativos deixam de incluir períodos vencidos. Doses previstas para mais cedo no dia do término continuam nas estatísticas diárias e em Meu dia até o fim daquele dia, mesmo que o tratamento já não conte como ativo.

## Implementação e custo

A migration canônica `20261209231852_treatment_period_ended.sql` cria um helper interno, somente leitura, e atualiza as RPCs existentes de lista, detalhe, dashboard e Meu dia. A classificação compara instantes, respeitando o fuso e a semântica exclusiva da agenda. Os limites exatos (um microssegundo antes, igual e depois do término) têm testes SQL.

O helper utiliza o índice existente `health_medication_schedules_current` para consultar a revisão mais recente por proprietário e medicamento com `LIMIT 1`. As projeções são explícitas. A mudança não adiciona chamadas HTTP por card, polling, tabelas, filas, cron ou novos índices. A atualização periódica da lista continua na configuração existente.

As rotinas continuam `SECURITY INVOKER`, com `search_path` vazio e RLS. O helper usa exclusivamente `auth.uid()` para o proprietário; seu acesso anônimo é revogado. São mantidos os guardas de autenticação e as permissões das RPCs públicas existentes.

## Contrato web/Android e publicação

O campo booleano `period_ended` é aditivo nas respostas existentes de lista e detalhe. O campo `status` persistido e seus valores não mudam. Isso preserva contratos de escrita e mantém o encerramento manual separado do vencimento do período, sem reescrever agendas ou impedir correções retroativas.

Ambos os clientes usam as mesmas tabelas e RPCs canônicas. Clientes antigos recebem a lista reclassificada no backend; para exibir o novo badge, também precisam interpretar `period_ended` (com precedência do status manual `finished`). Esta entrega atualiza o cliente web; não altera código de um repositório Android separado.

A migration deve ser aplicada antes de publicar o cliente novo. Não há backfill de dados: a classificação passa a valer nas próximas leituras, inclusive para tratamentos antigos. A instalação e os testes não alteram registros reais de medicamentos ou doses. O PR de segurança #148 permanece separado desta correção.

## Validação

Testes executam as migrations canônicas em PostgreSQL isolado via PGlite e validam classificação, paginação, fuso, limites exatos, contadores, 83/90 doses, registro retroativo/desfazer, impossibilidade de criar doses fora do período e isolamento entre usuários/anon. O smoke test SQL é reutilizado no runner PostgreSQL nativo do CI, depois dos testes existentes de upgrade e concorrência.

Testes de componentes verificam badge, contadores, navegação e a permanência dos controles históricos. O teste de navegador cobre o fluxo de consultar Encerrados e registrar uma dose anterior em 320, 768 e 1440px, incluindo ausência de scroll horizontal. Todo o conteúdo de interface foi traduzido para português, inglês e espanhol.
