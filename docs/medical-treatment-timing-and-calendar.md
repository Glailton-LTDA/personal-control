# Guia médico — término do tratamento e doses no calendário

Versão 2.20.1, de 22 de dezembro de 2026; inclui a evolução 2.20.0.

## Término e última dose

A lista de medicamentos, os detalhes e a prévia do formulário apresentam o fim
exato do período e a última dose prevista, com data e horário no fuso do tratamento.
Nos detalhes e na prévia, o início da agenda também fica visível. Na lista, o bloco
é compacto e não exige abrir um diálogo nem carregar o detalhe de cada medicamento.

Exemplo sintético: início em 15/12 às 12h, duração de sete dias e intervalo de seis
horas. O período termina em 22/12 às 12h; a última das 28 doses está prevista para
22/12 às 06h. O limite final é exclusivo: não há uma 29ª dose no horário de término.
Horários fixos por dia continuam seguindo os dias locais definidos no tratamento,
inclusive quando há mudança de horário de verão.

`end_exclusive_at` persistido é a fonte do término. A interface não transforma
`ends_on`, que contém apenas uma data, num horário inventado. Os detalhes usam
`last_slot` fornecido pelo servidor. A lista e a prévia, que não possuem esse campo,
projetam apenas os últimos oito dias da agenda existente com o motor compartilhado;
essa janela cobre o maior intervalo permitido, de sete dias. Na lista, a última
dose não é projetada para registros pausados ou encerrados manualmente, pois o
contrato reduzido não fornece o corte da pausa/encerramento. A projeção respeita
`effective_from` e não cria nem grava doses. Metadados incompletos não recebem um
fim fictício. Tratamentos contínuos não exibem uma data de término.

As contagens detalhadas e a explicação ficam recolhidas em Regularidade de uso,
preservando espaço para as ações de dose no celular.

O avanço do período e a proporção de doses tomadas permanecem separados. O término
não preenche a barra de doses nem marca doses como tomadas. Doses sem registro não
prolongam o período. O status derivado de período encerrado e os registros anteriores
continuam sendo determinados pelo backend existente.

## Seleção de uma data

Na aba Calendário, tocar numa data apresenta todas as doses retornadas para aquele
dia, com horários, quantidade prevista, status e horário real de tomada quando
registrado. No celular e no tablet estreito, a seleção traz a lista de doses para a área
visível, abaixo do cabeçalho, sem exigir descobrir a lista após outra rolagem.
Contadores resumem os estados presentes, sem filtrar a lista:

- **Tomada:** tem registro de tomada; o próximo clique muda para não tomada.
- **Agendada:** prevista para o futuro. A versão 2.20.1 permite registrar uma tomada antecipada com horário real válido.
- **Atrasada:** horário passado sem um registro. Não afirma que a dose foi
  esquecida ou tomada; permite registrar com um clique.
- **Não tomada:** foi explicitamente marcada dessa forma; o próximo clique limpa o registro e recalcula agendada/atrasada.
- **Cancelada:** quando retornada pelo contrato existente, permanece sem ação.

A edição detalhada de uma dose continua disponível no menu de ações. O ciclo de estados não abre confirmação. Usam as mutações existentes, com ID de
comando, versão otimista, prevenção de cliques duplicados e invalidação das consultas
ativas após sucesso. Erros não alteram a dose exibida silenciosamente. Doses antigas
continuam podendo ser corrigidas quando o período do tratamento já terminou.

Ao mudar o mês, a seleção é uma data desse mês: hoje, se estiver nele, ou o primeiro
dia. Carregamento e falha não são apresentados como ausência de doses; a navegação
e a tentativa de recarregamento continuam disponíveis.

## Consultas, segurança e compatibilidade

A alteração 2.20.0 é de apresentação e interação, sem migration, nova tabela, RPC
ou biblioteca. A evolução 2.20.1 exige a migration descrita ao final, mantendo os
mesmos RPCs e tabelas. Web e Android mantêm o mesmo contrato. Não há escrita em dados reais de
tratamentos durante o desenvolvimento, conversão de agendas ou correção automática
de prescrições existentes.

A seleção de dias do mesmo mês é local, reutilizando a resposta mensal. A abertura
da tela não carrega o histórico completo, e a lista não faz uma consulta por cartão.
O calendário continua limitado a um mês pelo cliente e a 42 dias/limite de ocorrências
pelo servidor. Detalhes e calendário só consultam com usuário e medicamento válidos;
as chaves de cache incluem o usuário. Os RPCs existentes validam proprietário e
RLS. Não há `SELECT *` novo nem consultas extras para obter o término.

Os textos e rótulos acessíveis têm traduções PT/EN/ES. Os estados possuem texto e
cores nos dois temas. O layout usa colunas com largura mínima zero e quebra de linhas
para acomodar celular, tablet e desktop sem rolagem horizontal da página.

## Verificação

Os testes usam apenas dados sintéticos e chamadas simuladas, com os hooks reais nos
testes de integração. Cobrem o exemplo de 28 doses, fuso, horário de verão, limites,
metadados ausentes, estados diários, registro/desfazer, conflito, carregamento, erro,
navegação de meses/ano e ausência de chamadas sem autenticação. Os testes de navegador
exercitam a seleção e os layouts em diferentes larguras. A execução de referência
inclui lint, cobertura global e do código alterado, build, orçamento JavaScript e
verificação de segredos; os resultados medidos constam no PR.

## Ciclo de estados — 2.20.1

No guia médico, cada toque no horário/cartão de dose segue três etapas:

1. Agendada ou atrasada → tomada, com o horário real do clique.
2. Tomada → explicitamente não tomada, sem horário de tomada.
3. Não tomada → sem registro; o horário previsto determina agendada ou atrasada.

O terceiro clique usa o comando existente de limpar o registro, preservando os
seus eventos de auditoria. O usuário pode repetir o ciclo. Não há uma quarta etapa
manual para atrasada, nem conversão automática de atraso em dose não tomada.
Os mesmos controles são usados na aba Hoje, na lista e no detalhe. No calendário e
histórico, o conteúdo do cartão é um botão nativo; o menu de edição fica separado
para não mudar o estado ao abrir uma correção. Estado, ícone e próxima ação têm
tradução em PT/EN/ES e navegação por teclado. Canceladas e contextos somente leitura
continuam bloqueados. Os botões explícitos de notificações e Meu dia mantêm seus
contratos de ação próprios.

Uma transição faz uma única escrita pelos RPCs existentes, seguida da invalidação
que já atualiza as telas. Não consulta uma versão adicional antes de escrever.
O bloqueio de cliques concorrentes, os IDs estáveis em repetições e a versão otimista
continuam ativos. Uma falha não altera o estado apresentado silenciosamente.

### Migration e publicação

Aplicar `20261222193820_medication_dose_status_cycle.sql` antes do frontend 2.20.1.
Ela redefine os dois comandos de escrita e os RPCs existentes de calendário e
histórico, sem criar tabelas ou reescrever dados. As escritas preservam dono `health_scheduler`, `search_path` fixo, execução somente
para `authenticated`, validação explícita de proprietário, bloqueios, auditoria e
idempotência. O uso existente de SECURITY DEFINER continua necessário porque os
comandos escrevem também nas estruturas privadas de ocorrências, comandos e auditoria;
nenhum privilégio adicional é dado ao cliente.

A agenda pode estar no futuro; o instante real de tomada continua limitado pelo
horário do servidor, com a tolerância já existente de cinco segundos. Novos registros
continuam rejeitando horários fora da agenda ou além do término exclusivo. Um registro
antecipado já existente pode ser corrigido após pausa, encerramento ou revisão da
agenda, validando sua ocorrência original e o mesmo proprietário. Não
muda a prescrição nem o horário planejado. Ao limpar uma dose futura, somente o
lembrete do mesmo dono/medicamento/ocorrência, ainda não enviado e cujo aviso ainda
está no futuro, pode ser reativado. Tratamentos pausados, encerrados ou sem lembretes
não são reativados; avisos enviados ou passados não são reenviados.

Os RPCs e o schema continuam compartilhados com Android. Não foi criada uma
representação paralela por plataforma. Clientes anteriores continuam podendo usar
as mesmas assinaturas e os estados `taken`/`skipped`; a permissão para tomada
antecipada é adicional. A migration foi preparada/testada apenas em bancos isolados
nesta alteração; sua execução em produção faz parte da publicação posterior.

### Registros antecipados após mudança do tratamento

Calendário e histórico também mostram registros já feitos para horários futuros,
mesmo quando a agenda foi pausada, encerrada ou revisada. Ao limpar um desses registros
fora da agenda vigente, sua ocorrência é cancelada; não se recria uma dose prevista nem
um lembrete. A auditoria permanece disponível.

O calendário reutiliza a projeção mensal e acrescenta somente registros do mesmo
proprietário/medicamento/intervalo que ainda não aparecem nela. Mantém o limite de 42
dias e 1.000 doses; a leitura adicional é limitada a 1.001 registros antes da agregação.
O histórico obtém o último horário registrado com uma busca indexada e limitada a um
registro, preservando páginas de 20 itens e janelas limitadas. Usa o índice existente
`health_doses_medication_window`, sem novas requisições do cliente ou consultas por cartão.
Os dois RPCs de leitura continuam SECURITY INVOKER, com RLS, validação de dono,
`search_path` fixo e execução restrita a `authenticated`.
