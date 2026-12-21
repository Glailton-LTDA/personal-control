# Guia médico — medicamentos e acompanhamento visual

Versão 2.17.0. Evolução visual da lista de medicamentos, da aba Hoje e dos detalhes de tratamento. Não há migration, tabelas novas ou alteração da prescrição e de suas regras de encerramento.

A evolução 2.20.0 está documentada em [Término do tratamento e doses no calendário](medical-treatment-timing-and-calendar.md).

## Leitura e ações

- Na lista, cada tratamento finito mostra doses tomadas/previstas, uma barra correspondente a essa fração e, quando o período está disponível, o dia do ciclo em um indicador separado. O tempo transcorrido não preenche a barra de doses.
- Tratamentos contínuos mostram essa condição e os registros de hoje, sem uma porcentagem de conclusão total. Períodos encerrados conservam sua contagem real e o acesso ao histórico; não viram tratamentos completos apenas porque chegou a data de término.
- Cores acompanhadas por texto e ícone: verde para tomadas, âmbar para atraso/parcial, azul para futuras, vermelho para não tomadas e neutro para ausência de doses/cancelamento. As cores têm variantes para os temas claro e escuro.
- Os horários registram/desfazem uma dose com um toque, inclusive nos detalhes. A escrita usa o instante previsto imutável, a versão do registro e a quantidade histórica da ocorrência. Doses futuras e canceladas permanecem bloqueadas.
- O editor de correção continua disponível no menu da ocorrência no calendário/histórico: horário real, quantidade, status e motivo. Pausar e encerrar mantêm confirmação e controle de versão.
- Semana e calendário só mostram um dia como completo se todas as suas ocorrências não canceladas estiverem tomadas. Um dia com doses futuras e tomadas fica parcial; um dia sem doses fica neutro. Selecionar um dia da semana abre o mês correto, inclusive na virada do ano.

## Layout

Lista com linhas em telas largas, cards em duas colunas quando há espaço no tablet e coluna única no celular. A aba Hoje reutiliza o mesmo cartão compacto. Resumo do tratamento com progresso, doses de hoje e visão semanal; informações e regularidade ficam recolhidas. No detalhe mobile, o retorno à lista e o menu de ações substituem a repetição da navegação geral. Apenas as abas têm rolagem própria; a página permanece contida na largura disponível.

## Dados, autenticação e custo

O contrato Supabase permanece o mesmo: `health_treatment_list` e `health_treatment_dashboard` atendem a listagem. O progresso individual usa `total_predicted`/`taken_total` já retornados, sem abrir uma consulta de detalhes para cada medicamento. Detalhes, calendário por intervalo e histórico paginado continuam carregando conforme a tela/aba aberta; documentos carregam na própria aba. Nenhuma busca de histórico completo é usada para calcular indicadores no cliente.

Os hooks preservam chaves por usuário e as condições de autenticação existentes. Não há mudanças em RLS, permissões, workers ou notificações. O comando de dose bloqueia cliques concorrentes, conserva o ID e instante real da tentativa para repetição após falha e descarta erros visuais de uma conta anterior. Uma ação reconhecida recebe um novo ID quando o usuário registra uma nova intenção, como tomar depois de desfazer.

Os testes usam dados sintéticos, serviços interceptados e bancos isolados. A verificação no navegador também mede que abrir a lista não chama detalhes/calendário/histórico por medicamento e que as ações de dose não exibem confirmação. As capturas representam a implementação; os mockups anteriores são referências de design.
