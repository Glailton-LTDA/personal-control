# PC-006 — Segurança e isolamento dos dados

Auditoria iniciada em 01/12/2026, sobre a develop após a versão 2.11.0. Correções preparadas na versão **2.12.0**, atualizadas em 12/12/2026 no PR #148, com integração até main autorizada após aprovação dos checks. Não é uma certificação de segurança de todos os módulos.

## Método e limites

Inspeção das migrações canônicas, código de autenticação, persistência e anexos; consulta somente a catálogos, políticas, configurações de buckets, contagens agregadas de objetos sem proprietário e advisor no projeto PersonalControl. Nenhum registro financeiro ou médico real foi lido ou alterado nesta auditoria. Reprodução com dois usuários sintéticos em PostgreSQL/PGlite isolado e navegador com respostas interceptadas.

Os catálogos confirmaram RLS habilitado em todas as tabelas públicas consultadas. Isso não prova isolamento: políticas permissivas são combinadas por OR, e uma política ampla pode reabrir o acesso.

## Problemas confirmados e correções desta etapa

| Área | Evidência | Correção preparada |
| --- | --- | --- |
| Chaves | A política de leitura pública de `user_keys` permitia a linha completa, que inclui material privado cifrado, não apenas a chave pública. Não foi necessário ler linhas reais para verificar a política. | Remover a leitura geral, limitar linhas ao dono autenticado e adicionar guarda restritiva. Preservar o lookup autenticado de chave pública por e-mail, com projeção de apenas dois campos e verificação interna de sessão. |
| Configuração financeira legada | SELECT permitido a qualquer autenticado, embora a tabela tenha `user_id`. | Guarda restritiva por dono. Linhas legadas sem proprietário ficam inacessíveis ao cliente; não atribuir automaticamente essas linhas a uma conta. |
| Partituras | Políticas de leitura e exclusão no Storage validavam somente o bucket, sem o dono. | Guarda restritiva por proprietário. Novos uploads também exigem o prefixo do usuário. Leitura e exclusão de caminhos legados continuam possíveis para o dono registrado no objeto. |
| Anexos financeiros | Políticas atuais verificam proprietário, mas não havia proteção restritiva contra permissões amplas futuras. | Guarda adicional que não altera os campos nem os caminhos existentes. |
| Abertura de anexos | O helper retornava a URL original se a assinatura falhasse e não rejeitava uma resposta atrasada de outra sessão. | Sem fallback; entrada limitada a caminhos ou URLs do mesmo projeto/bucket. Sessão conferida antes e depois da assinatura. Falhas retornam `null`, sem logs com caminhos ou erros do provedor. |
| Rascunhos e navegação | Rascunhos, seleção de música e referências privadas usavam chaves globais do navegador. | Limpeza na fronteira de identidade antes de montar a UI autenticada. Estado legado sem dono é descartado; o F5 da mesma sessão mantém rascunhos. Tema e idioma são preservados. |
| RPC de artistas | `search_path` mutável e parâmetro de proprietário fornecido pelo cliente. | `search_path` vazio, relação qualificada e filtro explícito do usuário autenticado; sem concessão a anon. |

A limpeza de navegador **não apaga IndexedDB nem filas pendentes**. Esses dados continuam sujeitos às verificações de identidade existentes. Os testes verificam que logout bloqueia o acesso da aplicação sem destruir alterações não enviadas. Isso não equivale a criptografar o armazenamento contra alguém com acesso ao perfil do navegador ou às ferramentas de desenvolvedor.

Uma contagem agregada confirmou **zero objetos sem proprietário** nos buckets de partituras e anexos financeiros, sem retornar nomes, caminhos ou conteúdo de arquivos. A contagem de recibos de viagem fora do padrão canônico também retornou zero no projeto inspecionado.

## Contratos preservados

- Guia médico continua privado: download autenticado com RLS, sem link assinado compartilhável; guarda restritiva de Storage e validação das referências já existentes permanecem.
- A assinatura usa `getSession` local, sem adicionar `getUser` remoto por abertura. Storage é a autoridade da permissão; o ID local não substitui RLS.
- URLs assinadas já emitidas são credenciais temporárias e não são revogadas pelo logout. Esta correção impede sua entrega tardia pela UI; não promete revogar links copiados antes do logout.
- O lookup público de chaves continua disponível apenas a autenticados e retorna somente `user_id/public_key`. Nunca expõe a chave privada cifrada. Não há uso desse recurso no código web atual; clientes legados devem usar esse contrato em vez de SELECT de linhas de outros donos.
- Nenhuma nova tabela de negócio ou schema paralelo é criado. A migração é compartilhada com outros clientes; nenhum campo é removido.

## Validação reproduzível

- `npm run test:security`: inclui testes da nova migração e regressões existentes de autorização, finanças e filas.
- `src/tests/securityIsolation.database.test.js`: usuários A/B, anon, linhas privadas, mudança de proprietário, chave pública para compartilhamento, paths antigos, uploads com prefixo/dono incorreto e guardas sobre políticas amplas.
- `src/tests/authIsolation.test.jsx` e `src/lib/browserOwner.test.js`: logout, troca direta de conta, renovação de token, resposta inicial atrasada e armazenamento indisponível.
- `src/lib/supabase.test.js`: URLs externas, esquemas executáveis, bucket incorreto, resposta malformada, erro de permissão, ausência de sessão e troca de conta durante assinatura.
- `tests-e2e/security_session.spec.js`: rascunho no F5, logout real do cliente, bloqueio de identidade e preservação da fila sintética.
- `src/tests/sharedIsolation.database.test.js`: baseline canônico, ambas as migrações, READ/WRITE, dono real, revogação, preservação de autor, referências legítimas/indevidas e arquivos compartilhados.
- `src/lib/offline/cacheIsolation.test.js`: IDs de outra conta, marcador de leitura compartilhada, troca de sessão durante resposta e isolamento de PDFs com o mesmo ID.
- `src/tests/financeEmailSecurity.test.js` e `financeEmailDelivery.test.js`: autorização antes do envio, limites, escape, traduções, preservação do segredo e respostas do provedor; sem rede real.
- A coleta global/diferencial, lint, build, scanner de segredos e testes de navegador continuam obrigatórios. Resultados medidos constam do PR; não há redução de thresholds.

## Migração e publicação

As migrações `supabase/migrations/20261212175106_security_data_isolation.sql` e `supabase/migrations/20261212175137_shared_resource_isolation.sql` são transacionais, não reescrevem dados e precisam passar pelas validações antes da publicação. **Não foi aplicada em produção durante a auditoria.** As correções do cliente não substituem sua aplicação. Após publicar, conferir a action de migração e validar as políticas no catálogo; verificar também compatibilidade de clientes ativos que consultem chaves diretamente.

## Continuação: compartilhamentos, referências e cache

- A segunda migração, `20261212175137_shared_resource_isolation.sql`, separa leitura e escrita em políticas de Carros (registros de serviços/manutenção), Viagens (incluindo despesas, roteiro e checklists), Listas e Notas. O dono continua controlando exclusão dos contêineres; WRITE permite editar o conteúdo autorizado, sem transferir a propriedade. Convites de carro PENDING permitem aceitar/rejeitar uma vez; convites revogados não podem ser reaceitos. Viagens e Listas mantêm o contrato atual de compartilhamento imediato em PENDING, pois não existe aceite nesses fluxos; REJECTED não concede acesso.
- Convites exigem o dono real do recurso. O e-mail do remetente vem do JWT assinado. As verificações também desconsideram convites antigos com remetente incompatível com o dono, sem apagar registros históricos.
- As funções auxiliares privilegiadas ficam no schema privado `pc_security`, com search_path vazio, retorno booleano e ator fixado em auth.uid(). Não são endpoints RPC públicos. A necessidade de SECURITY DEFINER é evitar recursão das políticas e verificar o dono real sem reabrir tabelas; anon não tem uso/execução.
- Referências de conta/instituição/tipo de investimento e de gênero/música/repertório são conferidas no banco. Notas e itens colaborativos não podem ser movidos para um contêiner sem permissão. Atualizações de clientes antigos que enviam o editor como user_id preservam o autor original dos filhos compartilhados.
- Arquivos de viagem seguem a permissão da viagem pelo caminho canônico `receipts/<UUID>/<arquivo>`; ser o uploader não reabre acesso após revogação. O dono da viagem pode consultar recibos enviados por colaboradores.
- Leituras do cache de músicas exigem a identidade ativa. Viagens compartilhadas recebem apenas um marcador local do leitor que recebeu o snapshot autenticado; um refresh autorizado remove marcadores de concessões ausentes. Respostas de outra sessão não gravam concessões nem retornam dados à nova conta. O marcador não é enviado ao servidor nem substitui RLS.
- O cache de PDFs passa ao IndexedDB principal, versão 10, com chave composta por proprietário e música. O cache legado `PersonalControlMusic` não contém proprietário verificável: não é reutilizado nem apagado automaticamente. **Partituras locais antigas podem precisar que o usuário selecione o arquivo novamente.** Isso evita atribuir arquivos privados à conta errada.
- Revogação offline não pode ser conhecida antes de uma nova comunicação com o servidor. O banco bloqueia novas operações imediatamente; o cache compartilhado é invalidado na próxima leitura autorizada. Logout bloqueia os leitores locais sem destruir a fila pendente. Dados já baixados não podem ser revogados retroativamente.

## Endpoints e compatibilidade do envio de e-mail

A inspeção somente de código da função publicada mostrou que ela recebia dados estruturados, renderizava o comprovante, usava `GOOGLE_SCRIPT_SECRET` e gravava um log privado do envio. O código antigo do repositório não refletia esse contrato. A implementação mantém dados, template, segredo e auditoria privada do envio; não registra destinatário, assunto ou resposta do provedor em logs técnicos.

O handler valida a sessão com auth.getUser **antes de qualquer envio**, limita a entrada a 64 KiB, aceita apenas campos conhecidos e renderiza texto escapado. O template tem traduções pt/en/es, com idioma enviado pelo cliente; chamadas legadas usam português. O cliente Supabase usa o JWT do usuário e a chave pública, nunca service_role. O gateway usa verify_jwt=false porque o handler faz a validação explícita antes do efeito; ausência de token, token inválido ou método indevido não invocam o provedor. CORS OPTIONS é permitido sem efeito de dados.

A função finance-ai já valida o usuário, preserva RLS e usa o orçamento transacional existente; sua revisão remove respostas financeiras e erros brutos dos logs técnicos. Os lembretes mantêm seus verificadores de CRON_SECRET e testes existentes. Nenhum endpoint foi invocado contra serviços reais para testar e nenhum e-mail real foi enviado.

A action de publicação inclui o endpoint de e-mail depois das migrações. O código testável de handler, template e entrega participa da cobertura global e diferencial, sem reduzir os limites. A composição do entrypoint é conferida por Deno. Os testes usam provedor simulado.

## Configuração e validação de publicação ainda pendentes

- A proteção contra senhas vazadas continua desativada no projeto. Deve ser habilitada pelo responsável nas configurações de Auth se disponível no plano, verificando eventual custo e compatibilidade. Nenhuma configuração de conta/plano, senha ou credencial foi alterada por esta auditoria.
- A integração até main foi autorizada em 12/12/2026 após aprovação dos checks. Somente as duas migrations desta auditoria, confirmadas como ainda não aplicadas, receberam novas versões pelo CLI para serem posteriores aos hotfixes já instalados. Nenhuma migration aplicada é reescrita e a regra global do deploy não foi ampliada. A revisão final preserva o proprietário também quando clientes legados enviam o editor em user_id; READ/WRITE continuam sendo verificados no recurso original. Conferir a action e os catálogos após a publicação.
- Conferir clientes legados ativos antes da publicação, especialmente seleção direta de chaves de outros usuários e recibos com caminhos fora do padrão. Não foram removidos campos ou criados contratos de negócio diferentes para Android/web.

## Advisor: interpretação

O advisor apontou `get_artists_by_letter` com search_path mutável, corrigido pela primeira migração proposta. Os 13 avisos de RPCs SECURITY DEFINER autenticadas não provam falha: parte desses endpoints precisa de execução privilegiada com verificações internas; não revogar o acesso indiscriminadamente.

As duas tabelas com RLS sem políticas (`mf_private.payment_operations` e `mf_ai_usage`) ficam fechadas ao cliente e são usadas por fluxos privilegiados. Não abrir políticas apenas para remover um aviso.

A proteção de senhas vazadas está desativada. Deve ser avaliada como configuração de Auth, incluindo disponibilidade no plano e impacto nos clientes, sem expor credenciais ou alterar senhas existentes nesta auditoria.

Referências: [Storage privado e URLs assinadas](https://supabase.com/docs/guides/storage/serving/downloads), [search_path](https://supabase.com/docs/guides/database/database-linter?lint=0011_function_search_path_mutable), [SECURITY DEFINER autenticada](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable), [RLS sem política](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy), [senhas vazadas](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection).

## Compatibilidade de edição compartilhada

O formulário web não envia `user_id` ao atualizar uma viagem. Os triggers preservam o dono original dos contêineres e filhos quando um cliente antigo envia o editor nesse campo; isso não concede a condição de proprietário nem permite novos compartilhamentos. Testes verificam edição WRITE, preservação do proprietário e negação do privilégio owner depois de uma tentativa de troca. As regras READ e a revogação continuam obrigatórias.
