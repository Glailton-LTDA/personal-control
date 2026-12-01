# PC-005 — Performance das telas principais

Versão **2.11.0**, baseada na `develop` com a PC-004. Sem migrations Supabase ou novas dependências.

## Comparação medida

Builds de produção, Chromium local, mesmo conjunto pequeno de dados sintéticos, mesmos módulos habilitados, cache React Query frio a cada navegação por recarga. O IndexedDB é preservado entre as telas do mesmo cenário. Nenhuma chamada de dados do teste alcança o banco real.

As contagens incluem as fontes globais de notificações e as preferências da aplicação. Não representam o total de páginas de usuários com históricos grandes, a latência real do banco ou custos monetários.

| Cenário | Antes — 2.10.0 | Depois — 2.11.0 |
| --- | ---: | ---: |
| Sem autenticação | 0 | 0 |
| Início | 7 | 5 |
| Meu dia | 8 | 6 |
| Contas — primeira cópia offline | 40 | 32 |
| Lançamentos — recarga após Contas | 41 | 19 |
| Guia médico — Hoje | 11 | 9 |
| Consultas | 8 | 6 |
| Viagens | 12 | 10 |
| Músicas | 16 | 14 |
| Investimentos | 9 | 6 |
| Carros | 19 | 12 |
| Central de sincronização | 7 | 5 |
| 60 segundos em Início com sino fechado | 4 | 0 |

O zero no último cenário não significa ausência permanente de consultas: o sino fechado atualiza a cada **cinco minutos**. Aberto, mantém a frequência de um minuto e solicita atualização ao abrir. Alterações nos módulos continuam invalidando os dados correspondentes; o fluxo de push não foi alterado.

Os arquivos JavaScript iniciais referenciados no HTML, incluindo modulepreloads, passaram de **3.822.659 bytes** para aproximadamente **1,01 MB**. A estimativa gzip caiu de **1.099.453** para aproximadamente **303 KB**. São tamanhos calculados dos builds, não medidas de transferência em um CDN com Brotli. CSS, downloads posteriores dos módulos e tempo de banco não estão incluídos.

## Reproduzir a medição

Faça um build com as variáveis públicas de ambiente configuradas e inicie `npm run preview -- --host 127.0.0.1 --port 4173`. Em outro terminal, execute `node scripts/profile-requests.mjs`. O projeto precisa ter o Chromium do Playwright instalado; `PLAYWRIGHT_EXECUTABLE_PATH` permite usar um executável já disponível.

O script aceita apenas servidor loopback. Ele cria contexto de navegador isolado, intercepta autenticação e dados com os fixtures sintéticos e bloqueia qualquer outro acesso externo. Não precisa de senha, sessão real ou banco local. O resultado vai para a pasta temporária do sistema; `PC_PROFILE_OUTPUT` pode definir outro arquivo e `PC_PROFILE_URL` pode definir outra porta local. A observação de 60 segundos mede a atividade do sino em uma janela fixa; não é usada para sincronizar ações ou esconder carregamento da interface.

## Mudanças e contratos preservados

- Dashboard e módulos que dependem de conexão carregam sob demanda. Músicas, Viagens e Minhas Finanças acompanham o shell autenticado para que o código necessário ao uso offline esteja disponível antes de ele ficar utilizável. O formulário financeiro só monta ao abrir; seus rascunhos continuam usando o mecanismo existente. O shim compartilhado de React fica junto do React para impedir que a tradução puxe o pacote de gráficos na tela de login.
- A consulta do menu usa uma chave por usuário e compartilha requisições simultâneas. Preferências financeiras também compartilham uma consulta por usuário durante cinco minutos. Uma edição local cancela a hidratação antiga para preservar o que o usuário acabou de alterar.
- Contas e resumo mensal compartilham a leitura de contas por usuário e perfil. Os filtros e cálculos financeiros permanecem os mesmos.
- A primeira cópia financeira continua completa. O provider registra no **IndexedDB** a conclusão por usuário e reutiliza essa informação por dez minutos entre montagens e recargas. Dados em outro dispositivo podem continuar aguardando a próxima sincronização elegível, como na janela anterior. Não foi criado um protocolo incremental que pudesse esquecer exclusões.
- Falhas, troca de usuário e cópias parciais não gravam a marca de conclusão. Importação e restauração expiram a marca sem apagar a cópia local. A limpeza do cache remove os metadados na mesma transação e mantém o bloqueio para alterações pendentes. O bloqueio do snapshot serializa providers e limpeza; Web Locks coordena abas quando disponível. O fallback continua limitado à mesma página.
- As 15 tabelas da cópia financeira usam projeções explícitas do schema canônico, incluindo os campos necessários aos cálculos offline. Não foram removidos campos de forma que um cache parcial parecesse completo. O IndexedDB evolui para a versão 9 para armazenar apenas metadados locais; isso não cria tabelas de negócio paralelas no servidor ou no Android.
- Investimentos carrega o histórico com projeção explícita e páginas estáveis de até 500 linhas, confirmando o término com uma resposta vazia. Trocar mês, ano ou idioma recalcula o histórico recebido. Cancelamento, erro e ausência de avanço interrompem a leitura; a sessão e o usuário fazem parte do contrato da consulta.
- Selecionar o primeiro carro deixa de provocar uma segunda consulta da lista e dos compartilhamentos. As leituras principais de Carros usam projeções explícitas do schema, preservando os campos dos formulários e os compartilhamentos. O carregamento de manutenção e serviços do carro selecionado continua existindo.

## Verificações contra regressão

`node scripts/check-initial-assets.mjs` verifica o HTML de produção: até 1,3 MB de JavaScript inicial, até 400 KB na estimativa gzip e ausência de preloads de Recharts na tela de login. O CI executa essa verificação após o build.

`tests-e2e/performance.spec.js` verifica ausência de chamadas sem autenticação, formulários fechados, leitura única de preferências, reaproveitamento da cópia offline entre recargas, carregamento de Carros e largura da tela em 320/768/1440 px. Os limites de Carros no servidor de desenvolvimento consideram a montagem duplicada do StrictMode; as contagens da tabela acima são de produção. A matriz inclui Chromium e WebKit.

Testes unitários cobrem expiração e remoção do snapshot, falhas e sessão, consumidores simultâneos de preferências, edição durante hidratação, polling fechado/aberto e paginação/cancelamento do histórico de investimentos. Os testes de totais, filtros, autorização e navegação existentes permanecem exigidos.

## Limites e próximos candidatos

Esta entrega corrige os principais desperdícios confirmados no cliente. A sincronização financeira inicial ainda baixa 15 tabelas: removê-la comprometeria o comportamento offline sem um novo contrato para atualizações e exclusões.

O diagnóstico do Supabase apontou 143 ocorrências de custo de autenticação em RLS e 26 de políticas permissivas sobrepostas. Esses avisos não medem o tempo de uma consulta autenticada representativa. Nenhuma política ou índice foi alterado por suposição; a investigação com planos e testes de isolamento permanece um candidato de otimização de banco.

Referências: [auth RLS initplan](https://supabase.com/docs/guides/database/database-linter?lint=0003_auth_rls_initplan) e [políticas permissivas sobrepostas](https://supabase.com/docs/guides/database/database-linter?lint=0006_multiple_permissive_policies). Existem projeções amplas em outros fluxos legados; sua substituição deve respeitar os contratos de compartilhamento e os campos usados offline. Os tempos locais de assentamento da página não são apresentados como ganho de latência de produção.
