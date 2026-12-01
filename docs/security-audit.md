# PC-006 — Segurança e isolamento dos dados

Auditoria iniciada em 01/12/2026, sobre a develop após a versão 2.11.0. Esta é a **primeira etapa**, preparada na versão 2.12.0; a PC-006 permanece em andamento. Não é uma certificação de segurança de todos os módulos.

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

Uma contagem agregada confirmou **zero objetos sem proprietário** nos buckets de partituras e anexos financeiros, sem retornar nomes, caminhos ou conteúdo de arquivos.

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
- A coleta global/diferencial, lint, build, scanner de segredos e testes de navegador continuam obrigatórios. Resultados medidos constam do PR; não há redução de thresholds.

## Migração e publicação

`supabase/migrations/20261201184145_security_data_isolation.sql` é transacional, não reescreve dados e precisa passar pelas validações antes da publicação. **Não foi aplicada em produção durante a auditoria.** As correções do cliente não substituem sua aplicação. Após publicar, conferir a action de migração e validar as políticas no catálogo; verificar também compatibilidade de clientes ativos que consultem chaves diretamente.

## Auditoria ainda pendente para concluir PC-006

- Exercitar contratos de compartilhamento READ/WRITE em Carros, Viagens, Listas e Notas, inclusive alteração dos campos de convite e revogação de acesso. Há políticas legadas amplas que precisam de testes específicos, não apenas de comparação com o ID do proprietário.
- Ampliar a matriz de referências entre registros nos módulos legados, preservando compartilhamentos legítimos. Finanças novas e Guia médico já possuem suítes de ownership, mas elas não demonstram cobertura de todas as referências legadas.
- Verificar cache de partituras/viagens e downloads em andamento no ciclo completo de troca de conta, além das filas e rascunhos cobertos nesta etapa.
- Revisar os endpoints Edge externos e autorização de e-mail/integrações além dos lembretes já testados, e registrar bloqueios de acesso/configuração eventualmente encontrados.
- Validar proteção de senhas vazadas e dependências/compartilhamentos dos clientes ativos; nenhuma configuração global de Auth foi alterada nesta entrega.

## Advisor: interpretação

O advisor apontou `get_artists_by_letter` com search_path mutável, corrigido pela migração. Os 13 avisos de RPCs SECURITY DEFINER autenticadas não provam falha: parte desses endpoints precisa de execução privilegiada com verificações internas; não revogar o acesso indiscriminadamente.

As duas tabelas com RLS sem políticas (`mf_private.payment_operations` e `mf_ai_usage`) ficam fechadas ao cliente e são usadas por fluxos privilegiados. Não abrir políticas apenas para remover um aviso.

A proteção de senhas vazadas está desativada. Deve ser avaliada como configuração de Auth, incluindo disponibilidade no plano e impacto nos clientes, sem expor credenciais ou alterar senhas existentes nesta auditoria.

Referências: [Storage privado e URLs assinadas](https://supabase.com/docs/guides/storage/serving/downloads), [search_path](https://supabase.com/docs/guides/database/database-linter?lint=0011_function_search_path_mutable), [SECURITY DEFINER autenticada](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable), [RLS sem política](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy), [senhas vazadas](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection).
