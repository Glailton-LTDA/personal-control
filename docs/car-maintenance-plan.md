# Meus Carros — plano por veículo e registro de revisões

Versão 2.16.0. Esta evolução usa o módulo e as tabelas existentes, compartilhados pela web e Android. Não há uma base paralela por plataforma.

## Fluxos

- Resumo: próximas manutenções, km atual, manual e total dos serviços registrados. Um item sem última realização conhecida fica **a configurar**, sem uma falsa indicação de que está em dia.
- Plano: intervalos por km, meses ou ambos; referência da última realização e página do manual opcionais. Data ou km: vale o que ocorrer primeiro. É necessário revisar os intervalos do modelo/ano/motor correto.
- Revisão: um `car_services` contém vários `service_items`. O valor total pertence ao registro e é somado uma única vez. Itens não selecionados não são concluídos nem reiniciam seus ciclos.
- Avulso: mesmo formulário com um item. A recorrência é opcional e só cria uma manutenção quando escolhida explicitamente.
- Observações: por item e gerais, com consulta sob demanda às observações anteriores. Os registros legados de `car_maintenance` permanecem intactos e podem ser consultados/editados numa lista paginada.
- Serviços: histórico de revisões e avulsos, paginação e edição. Concorrência de edição é detectada por `updated_at`; uma edição desatualizada não sobrescreve o outro aparelho.
- Anexos: PDF/JPEG/PNG/WebP, assinatura básica do conteúdo, até 10 MB por arquivo. O formulário aceita até cinco arquivos por envio. Falhas de anexo podem ser repetidas sem recriar o serviço já salvo.
- Manual: PDF privado ou link HTTPS. A busca abre uma pesquisa por montadora/modelo/ano/motor para localizar a fonte oficial. Não há raspagem, serviço de consulta de placa nem extração automática do PDF; os intervalos são preenchidos e confirmados pelo usuário.

## Contrato de dados e migração

Migração canônica: `supabase/migrations/20261217022507_car_maintenance_plan.sql`, gerada pela CLI.

- `cars`: acrescenta montadora, modelo, ano do modelo, motor e URL do manual.
- `car_services`: preserva todas as linhas/colunas anteriores e acrescenta tipo, oficina, itens e payload de idempotência. Cada item contém `plan_id` opcional, descrição e observação. Avulsos anteriores continuam válidos com lista de itens vazia.
- `car_plan_items`: plano individual do veículo, intervalos, referência e preferência de lembrete por manutenção. Desativar conserva as referências históricas.
- `car_documents`: metadados e vínculo de manual/comprovante ao veículo; FK composta impede anexar um serviço de outro veículo.
- `car_plan_status`: view `security_invoker`. Busca a realização mais recente por **data efetiva do serviço**, sem usar a data em que uma nota foi editada. Serviços retroativos não substituem um evento mais recente. Meses são somados com o ajuste de fim de mês do PostgreSQL.
- `car_record_service(car_id, request_id, payload)`: RPC `security invoker`, autenticação e autorização de escrita antes de qualquer operação. A revisão e a inclusão opcional de um item no plano ficam na mesma transação. Repetir o mesmo ID/payload devolve o resultado anterior; alterar o payload exige edição explícita e versão atual.
- `car_maintenance_overview`: agrega no servidor plano e valores existentes, evitando baixar o histórico inteiro para calcular o resumo.
- `car_reminder_deliveries`: fila interna por ciclo, com claim temporário e bloqueio `SKIP LOCKED`, sem acesso pelo navegador.

O Android deve consumir este mesmo contrato quando adotar os novos fluxos. Clientes antigos continuam consultando `car_services`/`car_maintenance`; a migração não apaga nem reescreve seus dados. Uma revisão nova aparece como um registro com seu valor total; os detalhes estão no campo `service_items`.

## Permissões e arquivos

As políticas reutilizam `pc_security.resource_access('car', ...)`: dono e compartilhamentos **ACCEPTED**; READ consulta, WRITE registra/edita. Somente o dono modifica os dados raiz e o link do veículo. A view considera o maior km registrado em serviços para que um colaborador possa registrar uma realização sem ganhar permissão sobre os dados do proprietário.

Tabelas novas com RLS, grants explícitos e identidade do pai imutável. RPCs do navegador são invoker; não foi criado SECURITY DEFINER novo. Tokens e papéis informados pelo cliente não autorizam operações.

O bucket `car-documents` é privado. Metadados são reservados antes do upload e a política permite apenas o caminho exato associado ao veículo autorizado. Não há `upsert` de arquivos nem links públicos. Guardas restritivos por operação impedem que políticas permissivas antigas de outros módulos liberem este bucket; READ não permite excluir nem sobrescrever arquivos. Downloads têm URL assinada de 60 segundos e são solicitados somente ao clicar. Como qualquer URL assinada, uma já emitida pode funcionar até sua expiração após revogar um compartilhamento.

A exclusão de um carro torna seus arquivos inacessíveis pelas políticas. A rotina existente consulta, em lote limitado, arquivos sem metadados ou uploads abandonados há mais de um dia, remove-os pela API Storage e só depois elimina metadados pendentes. Falhas são repetidas na execução seguinte; não se apagam linhas SQL de `storage.objects` para simular exclusão física.

## Notificações e desempenho

Uma fonte `cars` usa o sino global. O service worker aceita o envelope genérico `app-reminder`, reutilizável por outros módulos, preservando os envelopes antigos e a validação de URLs da própria aplicação. A categoria de push aparece em Ajustes junto às demais categorias, sem novo cadastro de dispositivo ou chaves VAPID.

O worker diário existente `mf-reminders` chama o helper de carros e reaproveita o mapa de dispositivos já carregado por `globalPushPages` e usa `sendGlobalPush`, sem consultar os inscritos novamente por manutenção. Não há function ou cron adicionais. A consulta só prepara ciclos próximos/vencidos: até 14 dias ou 500 km, conforme a quilometragem informada. Sem atualizar o km do veículo, não há como detectar automaticamente quanto ele rodou. Carros arquivados e manutenções desativadas não geram alertas. Push é enviado ao proprietário, com texto genérico, e a autorização global de envio é conferida novamente por dispositivo.

A fila limita cada lote a 50 e não repete um ciclo entregue; a janela de claim evita workers concorrentes. Falhas nos lembretes ou na limpeza de arquivos de carros não interrompem os lembretes financeiros; são registradas sem dados pessoais e repetidas na próxima execução. O painel continua disponível quando a categoria de push está desativada. Novas realizações e alterações de intervalo mudam o ciclo de forma explícita; editar notas não muda a data do próximo serviço.

Leituras exigem usuário autenticado. Operações em etapas conferem novamente a identidade ativa mantida pela aplicação, sem uma chamada de autenticação adicional; a troca de conta interrompe o restante do upload/download e deixa pendências para a limpeza segura. A autorização definitiva continua nas políticas e RPCs do servidor. Consultas usam projeções explícitas, filtros por pai/proprietário e limites; históricos e documentos são paginados. Metadados de documentos, comentários anteriores e histórico legado são carregados apenas quando abertos. O resumo usa cache de um minuto; catálogo de modelos, cinco minutos. O feed global consulta a cada cinco minutos com painel fechado e a cada minuto quando aberto, reaproveitando a configuração existente das outras fontes.

Índices cobrem histórico por veículo/data, maior km, realizações por plano (GIN), legado por descrição/data e metadados por pai.

## Publicação e validação

Aplicar a migração antes de publicar o frontend e os workers, pois a nova preferência global e os campos são compartilhados. O workflow existente já aplica migrations primeiro e publica `mf-reminders`/`health-reminders`; os dois devem receber a configuração global atualizada. Conferir o cron diário existente após publicação. Nenhuma migração de produção foi executada durante a implementação.

Os testes usam dados sintéticos e bancos isolados (PGlite), respostas simuladas da Storage e navegador interceptado. Não enviam push real nem alteram registros de usuários. O mockup é referência visual; os intervalos reais dependem da confirmação do manual.
