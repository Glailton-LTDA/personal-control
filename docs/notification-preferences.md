# PC-010 — Preferências globais de notificações

Versão: 2.15.0. Não inclui horário de silêncio.

## Comportamento

Em **Ajustes → Geral → Notificações do aplicativo**:

- A ativação do push continua independente em cada aparelho/navegador.
- Cinco tipos de aviso são configurados na conta e se aplicam a todos os aparelhos: medicamentos, consultas, exames, vencimentos financeiros e fechamento de faturas.
- As mudanças de preferências são salvas automaticamente, uma por vez. O valor só muda após confirmação do servidor. Falhas permitem repetir a mesma alteração.
- Desativar um tipo impede o push correspondente; os avisos continuam na central e as doses/agendamentos não são cancelados.
- A opção de exibir detalhes dos medicamentos permanece separada, optativa e desativada por padrão. Desativar detalhes não desativa os lembretes.

As antecedências médicas são padrões para **novos registros**. Cada tratamento, consulta ou exame conserva seu ajuste próprio. Editar um registro existente ou agendar um retorno com lembretes explícitos preserva esses valores, inclusive zero ou lista vazia.

A antecedência financeira configura o próximo aviso antecipado de vencimentos. Zero desativa apenas o aviso antecipado. Avisos no vencimento e três dias depois permanecem. O fechamento de faturas continua sendo avisado no dia do fechamento. Os textos de notificações usam a quantidade de dias configurada, com plurais em PT/EN/ES.

Um lembrete médico que venceu enquanto seu tipo estava desativado é reconhecido como suprimido. Não será enviado retroativamente ao reativar o tipo. Os próximos lembretes seguem o estado atual. Adiar um lembrete remove seu estado de entrega/supressão; o novo horário passa novamente pelas preferências vigentes. Avisos já entregues pelo sistema operacional não são removidos ou modificados.

## Contrato compartilhado e segurança

Única migração canônica: [20261214184533_notification_preferences.sql](../supabase/migrations/20261214184533_notification_preferences.sql).

A tabela existente `notification_settings` ganha nove colunas; não existem tabelas distintas por plataforma:

| Campo | Padrão | Limites |
| --- | --- | --- |
| `push_medications_enabled` | `true` | booleano não nulo |
| `push_appointments_enabled` | `true` | booleano não nulo |
| `push_exams_enabled` | `true` | booleano não nulo |
| `push_finance_transactions_enabled` | `true` | booleano não nulo |
| `push_finance_invoices_enabled` | `true` | booleano não nulo |
| `default_medication_reminder_minutes` | `0` | inteiro entre 0 e 1440 |
| `default_appointment_reminders` | `[1440,120]` | 1–4 inteiros distintos entre 0 e 10080 |
| `default_exam_reminders` | `[1440,120]` | mesmo limite |
| `finance_reminder_days` | `3` | inteiro entre 0 e 30 |

As políticas de proprietário e os guardas de identidade existentes continuam em vigor. O frontend exige um usuário antes da consulta e projeta somente essas colunas; alterações enviam apenas o campo modificado e `user_id`. E-mail, privacidade e configurações do menu não são sobrescritos. O servidor permanece a autoridade via RLS, independentemente do identificador informado pelo cliente.

A nova função `push_delivery_allowed` é `SECURITY INVOKER`, tem `search_path` vazio e execução concedida somente a `service_role`. Verifica assinatura, proprietário, endpoint, ativação do aparelho e tipo permitido juntos. Categorias desconhecidas e erros impedem o envio. Clientes anônimos e autenticados comuns não têm acesso ao RPC; credenciais privilegiadas ficam apenas nas Edge Functions.

`health_reminders.suppressed_at` distingue a supressão de um envio efetivo. `delivered_at` também recebe a data de reconhecimento para retirar a linha da fila existente e evitar reprocessamento a cada minuto; a central verifica `suppressed_at` antes de exibir "enviado". O trigger de reagendamento limpa ambos os campos e a concessão de processamento.

Os clientes Android podem consumir o mesmo contrato e exibir `suppressed_at`. Não houve alteração no repositório Android nesta entrega; os novos campos são aditivos e os padrões preservam o comportamento do cliente existente. Clientes antigos que apenas exibem `delivered_at` devem considerar `suppressed_at` para distinguir esse caso.

## Consultas e custo

- As preferências aproveitam a consulta já feita por usuário em `Dashboard` para montar o menu. Acrescentam nove colunas, sem criar nova requisição na inicialização autenticada.
- O cache é separado por usuário e usa a limpeza de sessão existente. Formulários recebem os padrões pelo contexto da aplicação e não consultam configurações por abertura.
- A seção de Ajustes consulta preferências se o cache estiver ausente/antigo: uma linha pelo proprietário, sem polling nem refetch por foco. Cache válido dura cinco minutos.
- Uma edição produz um upsert parcial com retorno projetado, sem leitura adicional de autenticação ou da tabela inteira.
- A central financeira usa a antecedência no cache e na consulta de candidatos, mantendo paginação e filtros por dono/status/data. Não acrescenta polling à central.
- As funções de lembretes leem as preferências por tipo uma vez por proprietário por execução. A revalidação de privacidade já existente permanece quando há detalhes de medicamentos. A checagem conjunta de envio substitui a antiga consulta de consentimento por aparelho; não soma uma segunda consulta por entrega.
- Desativar ambos os tipos financeiros evita carregar contas e lançamentos naquele processamento. Desativar vencimentos evita a consulta de lançamentos. Lembretes médicos desativados não carregam nomes, horários de dose ou aparelhos.

A consulta de consentimento também foi verificada com `EXPLAIN ANALYZE` em banco local isolado com 10 mil configurações e inscrições sintéticas. O plano utilizou `push_subscriptions_pkey` e `notification_settings_user_id_key`, retornando uma linha em cada busca. Isso verifica o acesso pelos índices na estrutura testada; não é uma medição de latência da produção.

## Publicação e verificação

Ordem necessária: **migration → `health-reminders` e `mf-reminders` → frontend**. O workflow de produção já publica as funções somente depois de aplicar e confirmar o histórico de migrations. O frontend usa os novos campos, portanto não deve ser publicado antes da migration.

Se o workflow estiver indisponível, aplicar a migration canônica pelo procedimento manual autorizado e verificar seu registro no histórico antes de publicar as duas funções. Não editar migrations aplicadas, recriar tabelas, alterar registros de tratamento ou executar testes sobre dados reais.

Verificações automatizadas incluem defaults/limites, salvamento parcial e falhas, ausência de consultas sem dono, isolamento RLS, ACL do RPC, consentimento revogado durante o processamento, supressão e reagendamento, antecedência zero/sete dias, preservação dos lembretes existentes, cache e responsividade em 320/768/1440 pixels. Os testes SQL usam PGlite isolado e dados sintéticos; os testes de navegador e Edge Functions simulam as chamadas, sem enviar push real.

### Resultado da validação local

- Lint e build aprovados; scanner de segredos sem ocorrências.
- 2.450 testes Vitest aprovados em 203 arquivos, incluindo a migration no banco isolado.
- Cobertura global: linhas 85,78%, instruções 83,75%, funções 81,00%, branches 78,01%.
- Cobertura alterada: linhas 100%, instruções 99,09%, funções 100%, branches 96,77%.
- 32 testes das Edge Functions aprovados, com checagem de tipos.
- Navegador: 10 cenários existentes de push aprovados e 3 novos cenários de preferências aprovados em 320/768/1440 pixels, com persistência após recarga e sem consulta adicional na inicialização.

Esses resultados são locais. Publicação, aplicação da migration em ambiente compartilhado e validações remotas do futuro PR são etapas posteriores.
