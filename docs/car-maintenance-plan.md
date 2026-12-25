# Meus Carros — plano por veículo e registro de revisões

Versão 2.19.0. Esta evolução usa o módulo e as tabelas existentes, compartilhados pela web e Android. Não há uma base paralela por plataforma.

## Fluxos

- Resumo: próximas manutenções, km atual, manual e total dos serviços registrados. Um item sem última realização conhecida fica **a configurar**, sem uma falsa indicação de que está em dia.
- Plano: intervalos por km, meses ou ambos; referência da última realização e página do manual opcionais. Data ou km: vale o que ocorrer primeiro. É necessário revisar os intervalos do modelo/ano/motor correto.
- Revisão: primeiro registra data, km, oficina, valor total, observação geral e anexos. O `car_services` é o registro da revisão e pode ter `service_items` vazio. Dentro dele, **Adicionar serviço** e **Copiar de outra revisão** incluem os serviços realizados, sem criar outra revisão. O total é somado uma única vez.
- Avulso: mesmo formulário com um item. A recorrência é opcional e só cria uma manutenção quando escolhida explicitamente.
- Observações: por item e gerais, com consulta sob demanda às observações anteriores. Os registros legados de `car_maintenance` permanecem intactos e podem ser consultados/editados numa lista paginada.
- Histórico: revisões agrupadas na aba Revisões; a aba Avulsos mostra serviços independentes e permite registrá-los sem uma revisão. Ambos têm paginação e edição. Revisões modernas detectam concorrência por `updated_at`; uma edição desatualizada não sobrescreve o outro aparelho.
- Anexos: PDF/JPEG/PNG/WebP, assinatura básica do conteúdo, até 10 MB por arquivo. O formulário aceita até cinco arquivos por envio. Falhas de anexo podem ser repetidas sem recriar o serviço já salvo.
- Manual: PDF privado ou link HTTPS. A busca abre uma pesquisa por montadora/modelo/ano/motor para localizar a fonte oficial. Não há raspagem nem serviço de consulta de placa. A extração assistida de PDF é solicitada explicitamente e exige revisão humana antes de salvar o plano.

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

## Histórico agrupado — 2.17.1

A aba **Revisões** apresenta um cartão por revisão antiga (veículo + `km_milestone`),
com busca por serviço ou quilometragem, filtro por tipo e quilometragem exata. A busca
só executa ao enviar o formulário; não há chamadas a cada tecla. Revisões modernas
mantêm o ID da visita, inclusive quando têm a mesma quilometragem de outra visita
ou de um agrupamento antigo. Avulsos têm identificação própria. A aba Avulsos
continua disponível e o plano pode ser editado pelo histórico ou pelo Resumo.

A RPC `car_revision_history` é `SECURITY INVOKER`, exige autenticação e acesso READ
aceito ao veículo, preserva RLS e não aceita execução por anon. O agrupamento acontece
**antes** da paginação: 20 cartões mais um sentinela, sem consultas de contagem.
O servidor filtra explicitamente pelo veículo e limita a busca a 100 caracteres.
Retorna apenas resumo, contagens, três nomes de serviços e indicação de comentários;
não baixa notas completas nem arquivos para cada cartão. Ordenação por data efetiva
mais recente, quilometragem e chave estável; registros sem data ficam por último.
Datas distintas de um agrupamento são apresentadas como intervalo. Não se inferem
visitas a partir da data em que um comentário foi editado.

Ao abrir um cartão antigo, a consulta filtra o veículo e a quilometragem e pagina os
itens dentro daquela revisão. Status e comentários permanecem editáveis para WRITE,
sem alterar datas existentes ou valores. Revisões modernas carregam o registro por
veículo + ID; comentários por item, observação geral e comprovantes privados são
consultados apenas quando o detalhe é aberto. O editor carrega o plano sob demanda.
As chaves de cache incluem usuário e veículo; as leituras novas têm cancelamento e
revalidam a identidade local antes/depois da requisição, sem nova chamada remota de
autenticação. Acesso definitivo continua validado no servidor. READ não vê ações de
escrita. No mobile/tablet, os detalhes substituem a lista, com ação de voltar; no
desktop largo, lista e detalhes ficam lado a lado. O foco vai ao título do detalhe
e retorna ao botão de origem.

No histórico antigo, o registro técnico `Custo Total da Revisão` é um total informado,
não um serviço realizado. Havendo esse registro, o cartão usa seu valor uma única vez;
na ausência dele, soma os valores dos itens em `numeric` no servidor. Não altera a
contabilidade original ou os dados persistidos. Status parcial considera itens
pendentes/ignorados, e um agrupamento só com total não é apresentado como concluído.

Aplicar `supabase/migrations/20261219005126_car_revision_grouped_history.sql` antes do
frontend. Ela só adiciona um índice por veículo/quilometragem e a RPC de leitura;
não converte, apaga, copia nem reescreve linhas de usuários. Web e Android conservam
o mesmo contrato. Não é necessário publicar Edge Functions para esta correção.
A migration ainda não foi executada em produção nesta implementação.

## Revisão com serviços próprios — 2.18.0

**Registrar revisão** salva um registro próprio, mesmo sem serviços, e abre seus
respectivos detalhes. **Adicionar serviço** inclui nome e comentário dentro desse
mesmo ID. O valor total, data e oficina ficam nos dados da revisão. Não se cobra nem
se soma novamente o total a cada item. Uma revisão vazia aparece como registrada,
sem um serviço fictício derivado de seu título e sem reiniciar a previsão do plano.

**Copiar de outra revisão** abre um seletor de revisões do veículo, paginado e com
busca por envio explícito. Após escolher a origem, outra leitura traz somente uma
página dos nomes de serviços realizados. O usuário marca quais deseja incluir; a
seleção permanece ao trocar a página de serviços e é limpa ao mudar a revisão de
origem. Comentários, valores, datas e comprovantes anteriores não são copiados. Os
serviços só entram no registro atual ao confirmar; dados financeiros e data atual
continuam sendo os da revisão de destino. Itens já conhecidos no destino ficam
desabilitados; o servidor também bloqueia duplicidades e grava o lote atomicamente.
Revisões modernas mantêm o limite existente de 30 itens; no legado, cada inclusão
em lote aceita até 30 sem impor um novo limite sobre o histórico já armazenado.

O plano existente só é relacionado por nome normalizado quando o novo item pede
`match_plan: true`. A correspondência acontece na RPC, dentro da mesma transação,
com o plano ativo do veículo autorizado: não há consulta de plano por serviço, não
se cria manutenção automaticamente e o campo técnico não fica nos `service_items`
armazenados. Editar somente uma observação de um item sem vínculo não o relaciona
retroativamente a um plano. Avulsos continuam exigindo a escolha explícita de vínculo.

Serviços nas revisões novas ficam no mesmo `car_services.service_items` compartilhado
com Android. A edição/inclusão envia a versão atual do registro; falhas de concorrência
não sobrescrevem a outra gravação. Os clientes existentes continuam usando a mesma
RPC e tabelas. Ao adotar o fluxo em duas etapas, clientes Android devem aceitar a
revisão com zero serviços, sem interpretá-la como um serviço avulso.

No legado, a revisão continua identificada por veículo + `km_milestone`, sem uma
conversão dos dados antigos. **Adicionar serviço** inclui somente linhas novas em
`car_maintenance` no mesmo grupo. Cada item novo tem UUID estável para repetir uma
requisição sem duplicar. Nomes duplicados ou retries com payload conflitante são
recusados e um erro em qualquer item desfaz o lote inteiro. Os itens novos têm valor
zero: o total financeiro previamente informado no grupo não é copiado ou somado outra
vez. Uma repetição idempotente não reaplica a atualização do odômetro. Itens pendentes
já existentes exibem **Registrar**, com confirmação da data efetiva, status e nota.
Editar comentários não modifica datas implicitamente; só uma alteração explícita da
data aceita pelo formulário altera esse campo.

A migration canônica
`supabase/migrations/20261219114529_car_revision_services_workflow.sql` deve ser
aplicada antes do frontend. Ela permite revisão vazia na RPC existente, ajusta os
resumos e acrescenta `car_revision_service_candidates` (READ) e
`car_legacy_revision_add_services` (WRITE), ambas SECURITY INVOKER, search_path fixo,
autenticação e autorização pelo veículo, sem EXECUTE para anon. Não acrescenta tabelas,
não muda o acesso ao Storage e não reescreve registros antigos durante a migration.
Nenhuma função de lembretes precisa ser publicada por esta alteração.

A seleção de origem, serviços e dados atuais é carregada sob demanda. Consultas têm
projeções explícitas, filtros de veículo/registro, cancelamento e cache por usuário;
não há leitura do histórico inteiro nem chamada remota adicional de autenticação.
A conferência de identidade antes/depois das operações usa a identidade local do app.
A invalidação após gravar serviços atualiza os resumos e os itens visíveis, sem repetir leituras
de candidatos de cópia, documentos ou overview de um modal que acabou de fechar.
Menus e ações seguem o layout existente, com botões de salvar/cancelar no rodapé
visível dos diálogos. Temas e traduções PT/EN/ES são compartilhados pelo fluxo.

Esta implementação foi testada com dados sintéticos e banco isolado. A migration
não foi executada em produção nesta preparação do PR.


## Importação do manual e correções de revisão — 2.19.0

A ação **Importar plano do manual**, na área do manual do veículo, permite escolher
um PDF já anexado ou enviar outro de até 10 MB. Modelo, ano, motor e uso normal/severo
são conferidos antes da solicitação. Um link oficial pode ser aberto para baixar e
anexar o PDF; esta versão não faz downloads arbitrários de URLs no servidor.

A função `car-manual-extract` usa a integração Gemini já configurada, com preferência
por `GEMINI_API_KEY` e os mesmos aliases de secret aceitos pelo assistente financeiro.
Não chama o assistente financeiro nem utiliza sua cota, seus dados ou suas tools.
O PDF é enviado ao provedor somente quando o usuário solicita a extração. Há uma
única chamada ao modelo por nova análise, sem fallback automático ou loop de tools.
O modelo recebe o PDF como dados, sem ferramentas de navegação ou acesso ao banco.
A resposta estruturada é limitada e validada antes de ser armazenada ou devolvida.
PDFs sem serviços identificáveis e variantes não confirmadas produzem uma prévia
informativa; não geram intervalos fictícios nem gravações automáticas no plano.

A prévia apresenta até 60 candidatos, trechos de apoio e páginas físicas do PDF,
com seleção individual e edição de descrição, intervalos e página. O usuário confirma
os itens e a condição de uso. Serviços já existentes no plano não são sobrescritos;
a importação respeita a capacidade de 100 itens por veículo. Datas/km de realização
não são inventados: novos itens ficam a configurar até informar uma referência real.
Nenhuma revisão, despesa ou serviço realizado é criado pela importação.

`car_manual_imports` armazena cache por usuário, PDF imutável, condição de uso,
idioma e metadados do veículo. Repetições usam resultados concluídos; trabalhos em
andamento são reconhecidos. O claim serializa a cota por usuário: 3 novas análises em
24 horas e 20 em 30 dias. Tentativas novas que falham também consomem a cota, mantendo
um limite real de custo. O navegador não escreve resultados nessa tabela.
A função pública é SECURITY INVOKER e delega o claim a um helper no schema privado
`pc_security`, SECURITY DEFINER com search_path fixo, autenticação e autorização WRITE
explícitas, necessárias para a cota atômica. Somente o servidor finaliza o próprio
job autorizado com service_role; a leitura do PDF usa o JWT do usuário e o Storage
privado. O acesso ao veículo é revalidado depois da chamada externa. Não há polling,
extração ao abrir uma tela, histórico completo baixado ou log de PDF/tokens/respostas.

Itens do plano preservam `source_document_id`, `source_page` e `usage_mode` no schema
compartilhado com Android. A FK composta e um trigger exigem manual pronto do mesmo
veículo. Os campos são opcionais para manter clientes existentes compatíveis.

As revisões permitem excluir um serviço após confirmação, com versão otimista.
Nas novas, o mesmo registro e os anexos continuam existindo mesmo sem serviços.
Nas antigas, a inclusão/edição/exclusão reutiliza o grupo por quilometragem; excluir
um serviço preserva o total financeiro e mantém a revisão quando o último serviço
é excluído. O total aparece fora da lista, com editor próprio e detecção de edição
concorrente. Notas históricas do valor continuam consultáveis nesse editor.
O registro técnico antigo `Custo Total da Revisão` é mantido como contrato de
compatibilidade, sem aparecer nas páginas de serviços. Não há conversão em massa,
remoção de notas ou reescrita de valores na aplicação da migration. O resumo geral
calcula o total por revisão para evitar somar o total declarado e seus itens novamente.

Publicação: aplicar `20261220034437_car_manual_import_and_revision_editing.sql`,
publicar `car-manual-extract` com `--no-verify-jwt` (validação explícita por `auth.getUser`
e autorização por veículo no handler/RPC), e então publicar o frontend 2.19.0.
O workflow canônico foi atualizado para fazer isso nas próximas publicações de main.
A função exige o secret Gemini já usado pelo projeto; na ausência dele, informa
indisponibilidade sem consumir a cota. Nenhuma migration nem função desta entrega
foi aplicada em produção durante o desenvolvimento.

## Correção de importação de PDFs — 2.20.2

O servidor prepara o PDF já autorizado, sem nova chamada do navegador ao Storage.
Lê somente os marcadores do índice interno com `pdf-lib@1.17.1`, sem OCR ou renderização
na Edge Function. Quando encontra um capítulo de manutenção com limites identificáveis,
copia suas páginas completas, as páginas iniciais de identificação e seções marcadas
de vida útil do óleo. Inclui a página de fronteira entre seções para preservar texto
que continue na mesma página do próximo título. Tabelas, símbolos, posição das colunas,
notas e legendas seguem no PDF enviado ao modelo; não se usa texto linearizado para
inferir os intervalos de uma tabela.

A seleção tem limite de 32 páginas e travessia limitada do índice/destinos. PDFs sem
marcadores compatíveis, com destinos não resolvidos ou capítulos grandes usam o PDF
original, sem truncar arbitrariamente o capítulo. Não há busca remota de links do
documento. PDFs que o parser não consegue abrir, incluindo arquivos protegidos por
senha, são recusados antes da chamada à IA. O arquivo original anexado não é alterado.

O modelo informa a página física do PDF que recebeu. Antes de gravar a extração, o
servidor converte essa página para a página física do arquivo original, usando um
mapa gerado localmente; páginas fora do recorte invalidam a resposta. Resultados
anteriores em cache já usam as páginas originais e não passam pela conversão de novo.
O mapeamento não depende do número impresso no rodapé do manual.

Os intervalos em meses passam de 120 para 360 em todos os formulários do plano,
validação da extração e constraint existente do banco. Isso permite, por exemplo,
240.000 km ou 15 anos (180 meses), sem limitar indevidamente o resultado a 10 anos.
Uma manutenção com intervalo dependente de outra ou ocorrência isolada continua
exigindo revisão humana; não se inventa recorrência. Uso normal e severo continuam
separados. A extração assistida não substitui a conferência do manual pelo usuário.

A chamada externa mantém o limite de 60 segundos e uma única tentativa por análise.
Timeout, indisponibilidade do provedor, resposta inválida e arquivo ilegível têm códigos
controlados e mensagens PT/EN/ES. Logs contêm somente etapa e código, nunca PDF,
resposta da IA, credenciais ou identificadores de usuários. Cache, idempotência, cota,
RLS e revalidação das permissões do veículo permanecem nos mesmos contratos.

Publicação: aplicar primeiro
[`20261225194633_car_manual_long_intervals.sql`](../supabase/migrations/20261225194633_car_manual_long_intervals.sql),
publicar a função `car-manual-extract` e depois o frontend 2.20.2. A migration amplia
uma constraint; não apaga tabelas, registros ou histórico e não altera políticas ou RPCs.
O Android usa a mesma coluna: ao adotar esses intervalos, deve aceitar até 360 meses.
Nenhuma migration ou função desta correção foi publicada durante a preparação do PR.
