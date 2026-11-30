# PC-004 — Central de sincronização

Entrega prevista: **2.10.0**. Acesso em **Ajustes → Central de sincronização** (`/settings/sync`).

## O que o painel mostra

- Estado da conexão informado pelo navegador. Online não garante que o servidor esteja acessível; a confirmação ocorre no envio.
- Pendências da fila offline do usuário autenticado neste aparelho, separadas por módulo, tipo de operação e horário. A lista mostra 20 operações por página e permite filtrar por módulo.
- Falhas e operações que atingiram cinco tentativas. As mensagens são categorias traduzidas, sem mostrar erros brutos, payloads, nomes de documentos ou credenciais.
- Último envio que esvaziou a fila daquele usuário neste aparelho. O histórico começa nesta versão e pode estar ausente se o armazenamento local estiver indisponível. Fila vazia **não** significa que todas as informações do servidor foram baixadas.
- Operações antigas sem autor ficam preservadas em quarentena. Elas não são atribuídas ao usuário atual nem enviadas pela central.

O escopo é a fila offline existente de **Minhas Finanças, Viagens e Músicas**. Guia médico e outros módulos continuam com seu comportamento atual de gravação diretamente no servidor. A central não cria suporte offline para esses módulos.

## Envio e ordem

O usuário pode reenviar uma operação ou solicitar o envio das 100 pendências mais antigas. O processamento é sequencial; IDs locais e identificadores de operações RPC são reutilizados. Nenhum registro da fila é apagado por falha, limite de tentativas ou ação desconhecida.

Todos os engines passam pelo mesmo bloqueio por usuário. Web Locks serializa abas quando a API está disponível; o fallback serializa engines na mesma página. Em navegadores sem Web Locks, a exclusão mútua entre abas não é garantida. Os contratos existentes de upsert por chave primária e RPC com identificador estável são mantidos; não se promete uma única requisição em caso de interrupção do navegador ou resposta perdida.

Uma alteração mais nova não ultrapassa outra pendente do mesmo registro. Nesse caso a central orienta enviar a alteração anterior primeiro. Falhas em registros diferentes não descartam as demais operações. Entradas com proprietário e `payload.user_id` incompatíveis são preservadas sem envio.

Os reenvios revalidam identidade antes do processamento e entre operações. Logout e troca de conta interrompem engines antigos; operações já enviadas ao servidor continuam sujeitas à sessão e às políticas RLS existentes. A central nunca substitui a autorização no servidor.

## Custo e armazenamento

Abrir a central não cria engine, não faz pull dos providers, não executa SELECT e não adiciona polling. O painel é carregado sob demanda. Dexie `liveQuery` acompanha mudanças do IndexedDB; eventos locais atualizam os horários. A leitura da fila é local, com metadados sanitizados e paginação de apresentação; não é paginação remota nem cache de todos os módulos.

O reenvio usa `providers: []` e `pull: false`. Só operações selecionadas são enviadas, com até 100 por ação. Upserts não solicitam retorno de linhas. Não há invalidação global de queries nem downloads de músicas ou tabelas financeiras ao clicar no envio.

Os horários ficam em `localStorage` na chave `pc-sync-status:<user-id>`; a fila existente permanece no IndexedDB. Nenhuma tabela, política, migration Supabase ou dependência nova é necessária. O aviso de falhas de Minhas Finanças abre a central, eliminando seu segundo caminho de reenvio.

## Validação

Testes unitários cobrem isolamento, logout, troca de conta, falhas locais, categorias de erro, limite de lote, fila antiga, ordem, limpeza de listeners e competição entre engines. A suíte de navegador usa somente dados sintéticos: 320/768/1440 px nos temas claro/escuro, filtros locais, ausência de leituras remotas, offline, reenvio sem duplicação e acesso sem autenticação. A matriz do CI inclui Chromium e WebKit.

Lint, build, cobertura global e cobertura das alterações devem ser aprovados antes de integração. Registrar os resultados medidos no PR; não confundir os testes da central com um teste de todos os providers em um backend real.
