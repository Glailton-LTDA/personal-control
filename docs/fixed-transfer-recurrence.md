# Transferências fixas: geração e recuperação

## Causa e correção

Uma transferência pode estar marcada como fixa mensal e ainda não ter filhas. A extensão antiga dependia de um timestamp global do navegador, consultava séries no cliente e não copiava `transfer_account_id`. A conversão no formulário também não propagava esse campo para as filhas.

A migration `20261202193305_mf_fixed_transfer_recurrence.sql` adiciona `mf_extend_fixed_transfers(p_head uuid default null)`. Ela estende somente transferências fixas do usuário autenticado, com contas válidas do próprio usuário. A referência opcional à cabeça não permite selecionar outro proprietário. A função usa `SECURITY INVOKER`, `search_path` vazio e RLS; execução anônima é revogada.

Cada cabeça é bloqueada com `FOR UPDATE` antes da leitura da última ocorrência. Requisições concorrentes de extensão esperam o mesmo bloqueio e reavaliam o horizonte após a primeira gravação. O insert das filhas é uma única transação: uma falha desfaz a operação inteira. Nenhuma tabela financeira paralela é criada.

As filhas preservam origem, destino, descrição, valor decimal, vencimento, observações, responsável, referência de fatura (inclusive fim do mês) e `auto_settle`. Nascem pendentes e sem data de efetivação; o pagamento original não é alterado. A regra de efetivação automática continua no fluxo existente. Não se copiam comprovantes ou status pago para meses futuros.

Um trigger executa a extensão na transição de `is_fixed=false` para `true` de uma cabeça de transferência. Isso cobre clientes web e Android que apenas atualizam a marcação. A criação de novas séries mantém o contrato existente de cabeça + filhas. Quando o formulário já enviou filhas antes de ativar a cabeça, elas são consideradas e não se abre outra série.

## Limites e custo

- Uma RPC pequena ao abrir Minhas Finanças ou recuperar conexão; resultado é apenas a quantidade inserida, sem baixar o histórico das transferências.
- Throttle de sucesso por usuário e mês, por até 24 horas. O timestamp global antigo não bloqueia a primeira recuperação após atualizar o app. Não há polling novo nem chamadas sem identidade ativa.
- Sem execução enquanto houver escritas financeiras na fila offline. Nesse caso, nova entrada no módulo ou evento de conexão permite tentar novamente. Falhas não gravam sucesso.
- Respostas após logout/troca de conta não invalidam o cache da nova sessão. Quando há inserts, somente consultas financeiras são invalidadas e a cópia offline é marcada como desatualizada.
- Índices de cabeças fixas por proprietário e de membros por proprietário/pai/data. A consulta usa colunas explícitas e busca somente o último membro de cada série.
- Séries com seis meses ou mais à frente não são estendidas. Séries curtas são prolongadas até aproximadamente doze meses à frente.
- Para séries muito antigas, a recuperação começa no mês atual, sem fabricar pagamentos históricos. Dias 29/30/31 são limitados ao último dia válido do mês.
- Não se recriam buracos anteriores à última ocorrência: isso preserva exclusões deliberadas. Cabeças encerradas ou canceladas não são reabertas. Destino inválido exige correção explícita.
- A RPC serializa extensões entre si. Clientes legados que criam cabeças e filhas em requisições independentes conservam esse comportamento; esta alteração não transforma a criação legada em uma operação atômica.

Receitas e despesas fixas continuam usando o estensor existente, agora com projeção explícita, filtro de usuário, exclusão de transferências e leitura paginada. O formulário de conversão mantém o destino em todas as filhas da transferência.

## Publicação e validação

A instalação da migration apenas cria funções, índices e trigger. Não executa recuperação nem reescreve lançamentos existentes. Depois da publicação, abrir o módulo autenticado recupera séries incompletas; ativar o fixo de uma transferência existente gera a série na própria atualização. A migration deve chegar antes do cliente novo.

Os testes de PostgreSQL usam schema e políticas canônicos, banco isolado e dados sintéticos: recuperação, ativação, repetição, permissões, cancelamento, horizonte, precisão e compatibilidade com filhas já existentes. Testes dos hooks verificam autenticação, concorrência local, throttle, falha/retry, offline e troca de sessão. A regressão de UI verifica a conta de destino em cabeça e filhas. Nenhum lançamento real é alterado para testar.
