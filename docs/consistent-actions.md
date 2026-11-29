# PC-003 — Componentes, feedback e ações persistentes

Versão prevista: **2.9.0**. Branch: `feature/consistent-actions`, baseada em `develop`.

[Backlog no Espaço Personal Control](https://chatgpt.com/space/page_910e88959f948191844b599efde9d421).

## Regra de experiência

O usuário não precisa rolar até o fim de uma tela para encontrar a ação principal. O posicionamento é consistente por contexto:

- **Formulários em diálogo:** ações no rodapé persistente do próprio formulário. Cabeçalho e fechamento continuam acessíveis. Os campos rolam entre essas áreas.
- **Detalhes e editores de página:** barra inferior persistente com as ações do registro, acima da navegação móvel. As ações saem de cartões com transformações CSS para não serem recortadas.
- **Menus de gerenciamento:** mantêm agrupamento e confirmações existentes. Excluir continua distinto de salvar/confirmar, sem remover a confirmação já adotada por cada fluxo.
- **Ações de uma linha ou item:** acompanham o item, em vez de fixar várias barras concorrentes para todas as linhas de uma lista.
- **Editores com salvamento automático e painéis já delimitados:** preservam o indicador de estado e o rodapé existente; não recebem um segundo botão de salvar.

Salvar, cancelar, editar, excluir e gerenciar mantêm callbacks e regras de negócio. A mudança de posição não pode contornar validação nativa, permissões, confirmação ou bloqueio de ações durante processamento.

## Cabeçalhos compactos

Subtítulos genéricos de cabeçalhos, como instruções de preenchimento e frases que repetem o título, foram removidos de investimentos, finanças, viagens, veículos, guia médico, listas, editor de músicas e ajustes. Permanecem os rótulos dos campos, validações, informações do registro, avisos de segurança e explicações necessárias para interpretar os dados.

## Implementação compartilhada

[ActionBar](../src/components/ui/ActionBar.jsx) oferece `context="dialog"` (padrão) e `context="page"`, além de `busy` para expor `aria-busy`. A barra tem rótulo traduzido, quebra de linha, foco visível, controles de pelo menos 44 px e estados indisponíveis consistentes. As classes existentes de primário, secundário e perigo mantêm a hierarquia visual.

A barra de página usa portal no `body` e reserva no conteúdo a altura medida por `ResizeObserver`. Há somente uma barra de registro por página. O observador é desconectado e a reserva anterior restaurada ao sair. Uma barra de diálogo permanece dentro de seu formulário.

**Envio nativo:** um botão de submit em uma barra de página precisa do atributo `form`, apontando para o ID do formulário original. Isso preserva `required`, envio pelo teclado e o evento `submit`. Não substituir essa associação por uma chamada direta ao salvamento que ignore a validação do navegador.

[useVisibleViewport](../src/hooks/useVisibleViewport.js) acompanha a altura e o deslocamento da área visível e o espaço ocupado pelo teclado. Os eventos são agrupados por frame, com limpeza na desmontagem. O hook é montado uma vez na aplicação autenticada e não acessa dados. Sem `visualViewport`, usa a altura da janela.

Os controles compartilhados também padronizam foco, altura, campos indisponíveis/inválidos, badges e números tabulares. Os textos de estado, erros e notificações existentes são preservados; `busy` não substitui a obrigação de bloquear callbacks pendentes no componente responsável.

## Aplicação nos fluxos

| Área | Padrão aplicado |
| --- | --- |
| Guia médico | Barra de registro nos detalhes e tratamentos; rodapé dos formulários e ações dos diálogos |
| Minhas finanças | Gerenciamento e novo lançamento da conta acessíveis pela barra; cabeçalho do objetivo e ações de aportes persistentes; rodapés existentes reutilizados |
| Veículos | Ações do veículo em barra; salvamento de veículo, serviço, observação e compartilhamento no rodapé |
| Investimentos | Rodapé do registro e dos ajustes de contas, instituições e tipos |
| Viagens | Barra do formulário associada ao formulário original; rodapé de despesas, categorias e compartilhamento |
| Listas e notas | Rodapé de criação/edição de coleção e compartilhamento; preservação do rodapé separado de itens e do salvamento automático de notas |
| Músicas | Ação do editor em barra, rodapés de acordes e setlists e preservação do rodapé do diálogo de música |
| Ajustes | Salvamento geral e senha acessíveis na barra, com associação nativa ao formulário de senha |

## Segurança, desempenho e banco

Não há alteração de tabelas, migrations, projeções, filtros, cache, autorização, paginação ou chamadas ao Supabase. Mover ações é uma operação visual. As barras não buscam dados; observadores e eventos de viewport não fazem requisições nem polling. Permissões e bloqueios existentes permanecem nos mesmos callbacks.

Os testes usam contas e registros sintéticos com respostas de rede simuladas. Não são alterados dados reais.

## Verificação

- Testes unitários de associação nativa, estado acessível, portal, reserva de espaço, resize, teclado, fallback e limpeza dos listeners/observadores.
- Regressões dos fluxos alterados, além de cobertura global e do diff, lint e build.
- Navegador em celular, tablet e desktop, temas claro e escuro: ações visíveis antes e depois de rolar, campos sem sobreposição, menus e rodapés acessíveis.
- Geometria do teclado simulada para verificar deslocamento da barra, tamanho do diálogo e ausência de requisições durante o ajuste. A simulação não substitui conferência do teclado em aparelhos físicos.
- O CI executa os cenários marcados `@responsive` em Chromium e WebKit móvel, além das regressões gerais existentes.

## Validação local da entrega

- Lint e build aprovados.
- 174 arquivos e 2.088 testes unitários aprovados na coleta global; 88 testes adicionais dos fluxos ajustados no fechamento também passaram.
- Cobertura global: linhas 84,96%, instruções 82,84%, funções 80,01%, branches 76,98%. O verificador do diff passou com 100% nas quatro métricas.
- 31 cenários em Chromium aprovados: dez de ações persistentes e 21 da matriz de responsividade. Outros cinco cenários completos de tratamento, doses e calendário passaram em 320, 390, 768, 1024 e 1440 px. A simulação do teclado verificou que o redimensionamento não dispara requisições de dados.
- O CI valida o commit enviado em Chromium e WebKit. WebKit não está disponível localmente neste ambiente.
