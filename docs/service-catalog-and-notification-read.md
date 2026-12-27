# Catálogo geral e leitura de notificações — 2.21.0

O catálogo oferece 37 operações extraídas manualmente das páginas físicas 217–219
(páginas impressas 214–216) do PDF Chevrolet Onix MY2024 fornecido nesta conversa.
A pedido do usuário, a lista fica disponível para qualquer carro. São cadastrados
nomes de operações, com traduções PT/EN/ES e referência à fonte; prazos, intervalos,
condições severas e serviços realizados não são copiados para outros veículos.
Inspeção e substituição são opções diferentes. O proprietário confere a aplicação
no próprio veículo e registra somente o que foi feito.

## Dados e revisões

O schema existente foi consultado antes da mudança. `car_service_templates` é o
plano legado por marcos de quilometragem: exige `km_milestone` e pode ter várias
linhas para um mesmo nome. Usá-lo como dicionário geral criaria marcos artificiais
e misturaria operações com recomendações de periodicidade. Por isso,
`car_service_catalog` é a referência de operações sem calendário. As revisões
continuam em `car_services`, com itens em `service_items`; as antigas permanecem
em `car_maintenance`. Não se cria outra tabela de revisões nem outro histórico.
Web e Android compartilham estas mesmas tabelas e contratos.

O diálogo de adicionar serviços permite seleção múltipla, busca, categoria e
observação por item. O limite de 30 itens por revisão é preservado. Nomes já
presentes são bloqueados, inclusive pelos rótulos traduzidos do catálogo. Os
nomes escolhidos são gravados como retrato do serviço realizado, mantendo a
compatibilidade com as RPCs de revisão existentes. Alterar o catálogo futuramente
não renomeia o histórico. Copiar serviços de outra revisão continua disponível.

Um nome livre pode ser salvo apenas na revisão. A ação **Cadastrar serviço** cria
uma opção pessoal reutilizável e a seleciona. Nomes pessoais ficam visíveis só
para o autor; opções globais são somente leitura para clientes autenticados.
Não há acesso anônimo, atualização de opções globais pelo cliente ou criação de
revisões/manutenções ao consultar o catálogo. O limite pessoal é de 400 opções.
A consulta traz campos explícitos, até 501 linhas, cache de cinco minutos por
usuário e cancelamento; só ocorre ao abrir o catálogo ou adicionar um serviço.
A interface substitui a importação de IA pelo catálogo. O endpoint antigo é
preservado para compatibilidade, mas não é chamado por este fluxo. PDFs e
resultados anteriores não são apagados.

## Leitura das notificações

**Marcar como lida** remove um aviso da caixa de não lidas sem abrir o registro.
**Abrir registro** também registra a leitura. **Marcar todas como lidas** aplica-se
a todos os módulos habilitados quando o filtro é Todas, ou ao módulo selecionado.
A ação cobre inclusive avisos que ainda não foram carregados na paginação.

A leitura é independente de dispensar, adiar, registrar dose ou efetuar pagamento.
Não modifica `delivered_at`, `dismissed_at`, preferências de push, doses ou valores
financeiros. Um lembrete futuro lido pode reaparecer ao chegar seu horário; avisos
de finanças/carros têm versões diárias e consideram alterações recentes do registro.
Os contadores representam avisos não lidos; quando a consulta tem um limite e não
permite saber o total, a interface mantém a indicação de que há mais avisos.

`notification_read_watermarks` guarda o instante de leitura em lote por usuário e
módulo. `notification_read_receipts` guarda as versões lidas individualmente,
com chave composta indexada. A RPC de leitura em lote altera apenas esses metadados
em uma transação, usa o relógio do servidor e limpa recibos antigos cobertos pelo
marco. Novos avisos depois do marco não são marcados por essa operação.

O estado é consultado uma vez por usuário, com cache e atualização periódica. Ao
abrir o painel, um estado com mais de um segundo pode ser atualizado para refletir
outro dispositivo. Uma leitura pendente não sobrescreve uma gravação concluída.
Isso acrescenta uma RPC autenticada no carregamento inicial: o teste de desempenho
verifica essa chamada separadamente e mantém os limites das consultas financeiras
anteriores. Nenhuma consulta ao catálogo ocorre nesse carregamento.
Mudanças da leitura médica invalidam somente sua caixa; ler avisos de finanças ou
carros não repete a consulta médica. A RPC `health_notification_inbox` entrega
20 avisos e a contagem total de não lidos em uma chamada, com autorização, filtros
de proprietário e índices. Não baixa todas as páginas para executar a ação em lote.

`inbox_created_at` acrescenta apenas a data de entrada no mecanismo de leitura;
os avisos existentes começam como não lidos na publicação. As datas clínicas e de
entrega anteriores permanecem intactas. A leitura individual tem limite de 2.000
recibos por usuário; usar a leitura em lote libera os recibos já cobertos.
As funções são SECURITY INVOKER, com search_path fixo, autenticação explícita e
RLS por `auth.uid()`. Nenhuma função recebe um user_id para atuar por outra conta.

## Publicação e verificação

Aplicar estas migrations canônicas antes do frontend:

- [Catálogo geral](../supabase/migrations/20261225215116_car_general_service_catalog.sql).
- [Leitura das notificações](../supabase/migrations/20261225215117_global_notification_read_state.sql).

A publicação não precisa chamar Gemini nem reenviar PDFs. Os testes usam dados
sintéticos e banco isolado; não registram doses, serviços ou pagamentos reais.
A preparação desta versão não aplica as migrations em produção.
