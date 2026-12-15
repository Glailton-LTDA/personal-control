# Diagnóstico do envio de comprovantes

O retorno HTTP `502` da função `send-finance-email` significa que a camada de entrega retornou falha. A função autentica o usuário e valida a entrada antes de chamar o Google Apps Script. A resposta pública não inclui o corpo do provedor, destinatário, assunto, URL ou segredo.

## Checagem administrativa sem envio

O workflow `Apply Supabase production migrations` oferece o input manual `diagnose_email`. Quando verdadeiro, executa apenas o job de diagnóstico; o job de migration/publicação fica desativado. Execuções por push e execuções manuais com o padrão falso mantêm a publicação existente.

```sh
gh workflow run supabase-migrations.yml --ref <branch-revisada> --field diagnose_email=true
```

O job utiliza o ambiente protegido `Production` e o token já existente. O token administrativo permanece somente na memória do runner e é enviado apenas ao endpoint fixo do próprio projeto `send-finance-email?diagnostic=provider`. A função valida esse token com a API de gerenciamento do Supabase e exige acesso aos metadados de secrets desse projeto antes de ler a configuração ou fazer GET ao Google. Tokens anônimos, sessões comuns e claims de papel fornecidas pelo cliente não autorizam a checagem. O segredo compartilhado, token, destinatários e conteúdo não são enviados ao provedor. Não faz POST ao provedor, não invoca o endpoint de envio e não altera configurações, banco ou funções.

Chamadas anônimas e sessões comuns não podem executar o diagnóstico; GET sem esse modo continua indisponível. As rotas normais de envio continuam exigindo `auth.getUser` e não permitem envio administrativo sem usuário. A resposta administrativa usa `Cache-Control: no-store`.

O relatório contém códigos técnicos, presença de URL/segredo, status HTTP e uma impressão digital SHA-256 da URL configurada, disponível somente após autenticação administrativa. A impressão digital permite comparar a URL de uma implantação informada pelo proprietário sem revelar o endereço configurado; nunca inclui hash do segredo compartilhado ou do token. Não contém valores de segredos, URL/deployment ID, corpo da resposta, dados financeiros ou e-mails. Redirecionamentos para autenticação são identificados sem abrir o login; destinos externos e portas não previstas são bloqueados. Há limite de tempo, redirecionamentos e corpo lido.

| Código | Interpretação |
| --- | --- |
| `provider_url_missing` / `provider_url_invalid` | Configuração de URL ausente ou inválida. |
| `development_url_configured` | Configurado endpoint `/dev`; conferir a URL pública `/exec` da publicação. |
| `provider_url_unexpected` / `provider_url_has_parameters` | O diagnóstico não acessa URLs fora do padrão público previsto ou com parâmetros. Revisar configuração sem copiar segredos para logs. |
| `google_signin_required` / `provider_permission_required` | O endpoint exige autenticação/permissão Google. Conferir as opções de acesso da implantação e a política da organização. |
| `provider_not_found` | GET retornou 404 e não foi reconhecido como ausência apenas de `doGet`. Conferir a implantação. |
| `provider_quota_exceeded` / `provider_rate_limited` | O provedor informou limitação/cota. Conferir o Apps Script. |
| `provider_reachable_without_get_handler` | A implantação respondeu que não possui `doGet`. Isso não testa o envio por `doPost`. |
| `provider_reachable_no_delivery_test` | Endpoint acessível por GET. Não confirma que `doPost`, segredo e envio estejam funcionando. |
| `management_*` | Não foi possível consultar a configuração; não significa falha do provedor. |
| `provider_probe_failed` | A checagem não concluiu, por exemplo por tempo limite/conexão; não há reenvio automático. |

Uma checagem bem-sucedida não dispara e-mail e não comprova entrega. Um teste real de envio exige ação explícita do usuário e deve evitar repetir um comprovante já enviado. Validações automatizadas usam respostas simuladas e dados sintéticos.
