# Guia médico — término do tratamento e doses no calendário

Versão 2.20.0, de 21 de dezembro de 2026.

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

- **Tomada:** tem registro de tomada; permite desfazer com um clique.
- **Agendada:** prevista para o futuro; não permite registrar antecipadamente.
- **Sem registro:** horário passado sem um registro. Não afirma que a dose foi
  esquecida ou tomada; permite registrar com um clique.
- **Não tomada:** foi explicitamente marcada dessa forma; permite desfazer.
- **Cancelada:** quando retornada pelo contrato existente, permanece sem ação.

A edição detalhada de uma dose continua disponível no menu de ações. O registro
rápido e o desfazer não abrem confirmação. Usam as mutações existentes, com ID de
comando, versão otimista, prevenção de cliques duplicados e invalidação das consultas
ativas após sucesso. Erros não alteram a dose exibida silenciosamente. Doses antigas
continuam podendo ser corrigidas quando o período do tratamento já terminou.

Ao mudar o mês, a seleção é uma data desse mês: hoje, se estiver nele, ou o primeiro
dia. Carregamento e falha não são apresentados como ausência de doses; a navegação
e a tentativa de recarregamento continuam disponíveis.

## Consultas, segurança e compatibilidade

A alteração é de apresentação e interação, sem migration, nova tabela, RPC ou
biblioteca. Web e Android mantêm o mesmo contrato. Não há escrita em dados reais de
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
