# AGENTS.md — Neon Keys

> Guia de trabalho para agentes de programação (incluindo Codex no VS Code).
> **Revisão de 29/12/2026** · Preparação do lançamento após a Etapa 5.5 na branch `testes`. Distinguir resultados locais, inspeção de código e integrações por validar. Confirmar caminhos, implementações, comandos e contratos reais antes de alterar código.

## 1. Objetivo e prioridades

A **Neon Keys** é uma loja de chaves digitais de jogos. O administrador cadastra produtos e chaves próprias; clientes compram na loja, e a **Eneba** pode atuar como outro canal de venda usando o mesmo inventário. A meta é colocar um **MVP seguro em produção antes de janeiro de 2027**, privilegiando fluxos que permitem vender e entregar uma chave sem duplicidade.

Prioridades após a auditoria e a estabilização inicial

1. Validar no Preview a disponibilidade do catálogo e do carrinho, os cenários de exceção do checkout em Test Mode, o histórico e o acesso por duas contas a My Games.
2. Eneba: confirmar criação de anúncios, callbacks e sincronização de estoque.
3. Preparação do lançamento: segurança, configuração dos ambientes, observabilidade e testes ponta a ponta.
4. Melhorias estéticas e funcionalidades não essenciais apenas após estabilização do MVP.

**Estratégia de lançamento:** a venda direta na Neon Keys pode ser lançada antes da integração Eneba, se esta não estiver comprovadamente segura.

## 2. Stack e ambientes

- **Frontend / backend web:** Next.js 16.2.11 App Router, TypeScript estrito, React 19.2.4, TailwindCSS 4, Zustand e Zod. Consultar os guias aplicáveis em `node_modules/next/dist/docs/` antes de alterar código Next.js.
- **Autenticação:** Better Auth (email/senha e Google OAuth), com adaptador MongoDB.
- **Persistência:** MongoDB; modelos de negócio com Mongoose.
- **Pagamentos** com Stripe Payment Intents e Payment Element. Webhooks e entrega implementados em Test Mode. A equipa comunicou uma compra bem-sucedida em Preview. Restam cenários de exceção e validação com duas contas.
- **Marketplace externo:** Eneba GraphQL, Sandbox por omissão operacional. Suporte comercial condicionado à configuração e autorização da Etapa 5.5.
- **Desenvolvimento local** e **Vercel Preview** da branch `testes` partilham intencionalmente o Atlas `neonkeys-staging` entre dois membros da equipa. O Docker é histórico e não é necessário. Não existe uma base adicional de testes. Usar exclusivamente esta base no desenvolvimento e no Preview.
- **Validação da ligação** em `src/lib/mongodb.ts`. A aplicação exige `MONGODB_URI`. Em desenvolvimento e com `VERCEL_ENV=preview` valida o nome da base e o domínio Atlas SRV antes da ligação. Foi confirmada a ligação local ao Atlas de staging na Etapa 1. Confirmar na Vercel o âmbito Preview, eventuais substituições da branch e o cluster correto. A validação local não identifica o cluster remoto da equipa.
- **Testes com escrita**. Apresentar previamente as operações e obter autorização explícita para cada execução. Usar apenas documentos sintéticos da própria execução em `neonkeys-staging`. Nunca alterar produtos, chaves ou reservas pré-existentes. A limpeza é transacional e limitada aos identificadores do ensaio.
- **Production** deve ter base, origens Better Auth, OAuth e segredos próprios. Com `VERCEL_ENV=production` a aplicação recusa a base de staging. Confirmar a branch `master` e a configuração remota antes do lançamento. Nenhuma base de produção foi criada nesta etapa.

Não inferir valores de variáveis, coleções, domínios ou credenciais a partir de exemplos antigos. Nunca colocar segredos no repositório ou nos relatórios.

## 3. Conhecimento da estrutura do projeto

Caminhos confirmados no repositório local

| Caminho | Responsabilidade esperada |
| --- | --- |
| `src/lib/auth.ts` | Configuração Better Auth |
| `src/lib/admin/acess.ts` | `getAdminAccess()` — a grafia `acess` é a que foi partilhada; não renomear sem verificar imports |
| `src/lib/mongodb.ts` | Ligação à base de dados |
| `src/models/product.ts` | Produto, regiões e metadados Eneba |
| `src/lib/products.ts` e `src/lib/inventory/availability.ts` | Produtos públicos e contagem agregada das chaves elegíveis |
| `src/context/cartContext.ts` e `src/utils/availability.ts` | Carrinho Zustand, limites e mensagens |
| `app/api/cart/availability/route.ts` e `src/context/useAvailability.ts` | Revalidação em lote ao abrir o carrinho, o mini-carrinho e o checkout |
| `app/(public)/shop/ShopClient.tsx` e `src/utils/shopfilters.ts` | Pesquisa, categorias, filtros, ordenação e contagens |
| `src/models/order.ts` | Encomendas de stock próprio e compatibilidade com fornecedores |
| `app/(admin)/admin` e `src/components/admin/adminShell.tsx` | Layout, navegação e páginas administrativas |
| `src/lib/admin/catalog.ts`, `src/components/admin/productTable.tsx` e `dashboard.tsx` | Consultas paginadas e indicadores |
| `src/components/admin/productsAdminClient.tsx`, `editProductForm.tsx` e `productOperations.tsx` | Criação, edição, reposição e interação com a Eneba |
| `src/lib/eneba/catalogImport.ts`, `catalogStore.ts` e `app/api/admin/eneba/import/route.ts` | Plano de metadados, demonstração e autorização |
| `src/lib/admin/steam.ts` e `app/api/admin/steam` | Pesquisa, imagens e enriquecimento |
| `app/(private)/checkout/layout.tsx` e `page.tsx` | Sessão, contacto, faturação e resumo |
| `src/components/checkout/account.tsx` e `paymentForm.tsx` | Conta autenticada, Payment Element e recuperação da tentativa |
| `app/api/checkout/payment-intent/route.ts` | Início, consulta e cancelamento autenticados |
| `app/api/stripe/webhook/route.ts` | Assinatura dos eventos Stripe e reconciliação |
| `app/api/checkout/keys/route.ts` | Leitura autorizada das chaves entregues |
| `app/(private)/profile/orders/page.tsx` e `src/lib/payments/history.ts` | Sessão, projeção do histórico e filtro comum de encomendas entregues |
| `src/components/orders/orderHistory.tsx` e `filterOrders.ts` | Histórico, detalhes e filtros da conta |
| `app/(private)/profile/mygames/page.tsx` e `src/components/checkout/revealKeys.tsx` | Recuperação de compras pelo proprietário |
| `app/api/cron/inventory/expire/route.ts` | Recuperação de inventário e pagamentos em lotes |
| `src/lib/payments/orders.ts` | Validação, cálculo e criação transacional da encomenda |
| `src/lib/payments/stripe.ts` e `paymentIntent.ts` | SDK de teste, associação e reconciliação |
| `scripts/inventory.test.mjs` | Testes isolados de inventário, rotas e pagamentos |
| `src/models/productKey.ts` | Inventário de chaves |
| `src/models/inventoryReservation.tsx` | Reservas do inventário |
| `src/lib/inventory/addKey.ts` | Cadastro de chaves |
| `src/lib/inventory/encryption.ts` | Encriptação / fingerprint das chaves |
| `src/lib/inventory/reservations.ts` | `reserveKeys`, `deliverKeys`, `releaseKeys` |
| `src/schemas/adminProducts.ts` | Validação Zod do cadastro/edição |
| `src/config/regions.ts` | Presets, países ISO, restrições de ativação |
| `src/utils/regionNormalizer.ts` | Comparação de nome/plataforma/região para Eneba |
| `src/lib/eneba/client.ts` | OAuth e cliente GraphQL Eneba |
| `src/lib/eneba/searchCatalog.ts` | Pesquisa/listagem de produtos Eneba |
| `src/lib/eneba/createAuction.ts` | Mutação de criação de anúncio |
| `src/lib/eneba/syncNewProduct.ts` | Valida associação e inicia publicação |
| `src/lib/eneba/registerCallback.ts` | Registo de callbacks Eneba |
| `app/api/admin/products/route.ts` | Cadastro administrativo de produtos |
| `app/api/admin/products/bulk/route.ts` | Aprovar, ativar ou desativar importações comerciais na Neon Keys |
| `app/api/admin/products/[id]/eneba/sync/route.ts` | Sincronização administrativa |
| `app/api/admin/eneba/products/search/route.ts` | Pesquisa de catálogo Eneba |
| `app/api/eneba/declared-stock/route.ts` | Callbacks `RESERVE`, `PROVIDE`, `CANCEL` |

**Encontrar o código existente antes de criar novos ficheiros.** Verificar também componentes do admin, checkout, carrinho, página *My Games*, modelos de encomenda e rotas Stripe.

## 4. Invariantes de negócio — não quebrar

### Inventário e entrega

- A **Neon Keys é a fonte de verdade das chaves**. Eneba e Stripe são canais/processadores, não inventários independentes.
- Uma chave só pode ser atribuída/entregue a **uma** compra. Conservar reservas atómicas, índices únicos e idempotência já existentes.
- As chaves são guardadas encriptadas e deduplicadas por fingerprint; não registar chaves em texto simples, logs, traces, erros, analytics nem respostas indevidas.
- O stock disponível deve derivar dos estados reais das chaves/reservas, não de um contador não reconciliado.
- Cancelar ou expirar reserva devolve stock **apenas se a chave não tiver sido entregue**. Nunca repor automaticamente uma chave já revelada.
- Um erro externo não pode fazer desaparecer produto, chave, encomenda ou reserva local; falhas e estados intermédios devem ser rastreáveis e recuperáveis.
- Testar simultaneidade entre vendas na loja e na Eneba. A contagem `declaredStock` enviada à Eneba é uma projeção do stock; **não substitui** a reserva atómica local.

### Catálogo e carrinho na Etapa 4.1

- A página inicial, a Shop e o produto incluem jogos ativos mesmo quando esgotados. Contar por produto apenas chaves `available` com `deliveredAt` e `reservationItemId` nulos ou ausentes. Não guardar stock redundante. Enquanto só for possível reservar stock próprio, os produtos de fornecedor continuam visíveis sem permitir compra.
- `POST /api/cart/availability` recebe `ids` de 1 a 20 ObjectIds distintos e, opcionalmente, `quantities` na mesma ordem e tamanho com valores inteiros de 1 a 10. Devolve `stockStatus` e `quantityAvailable` para a quantidade solicitada (uma por omissão). Nunca enviar a contagem real ao navegador. Faz uma leitura de jogos manuais ativos e uma agregação das chaves elegíveis quando há produtos. Resposta sem cache com os dados públicos necessários. Uma linha ausente indica indisponibilidade, sem revelar dados de produtos inativos. Uma falha de consulta bloqueia novas compras até nova validação. A consulta não reserva, não reconcilia pagamentos e não liberta stock.
- Limitar a soma de adições a dez unidades por produto e ao stock confirmado pelo servidor antes de adicionar ou aumentar. Revalidar ao alterar quantidades. O carrinho não garante o preço nem a disponibilidade. Revalidar também ao recuperar o foco. Mostrar problemas junto à linha, sem alterar silenciosamente as quantidades pedidas. BUY NOW adiciona a quantidade ao carrinho atual e abre o checkout com todas as linhas.
- Após um erro de criação com `noOrder`, atualizar a disponibilidade do lote antes de permitir outra tentativa. A reserva transacional e os preços do servidor continuam a decidir a compra. O checkout pode retomar uma tentativa identificada pelo servidor mesmo quando esta já reservou a última unidade. Só limpar um carrinho com a mesma composição após `completed` confirmado pelo servidor. Não limpar em processamento ou entrega pendente.
- A Shop aceita `q`, `genre`, `platform` e `sort=discount`. Os filtros usam o catálogo e valores EUR. Não adicionar números de vendas, popularidade ou avaliações fictícios.
- O cadastro e o lote inicial usam a mesma transação. Produtos novos sem chaves ficam inativos. A reposição de chaves é transacional e nunca muda a ativação. Ativar explicitamente no editor. Preservar o índice único de fingerprint e a encriptação existente. Um jogo comercial importado e aprovado pode passar a ativo sem chaves. O cadastro manual continua a exigir stock na primeira ativação.

### Expiração, entrega e recuperação de reservas sem `paymentOrderId`

- A identidade é o par único `source + referenceId`. Usar uma referência estável por linha de encomenda. Repetir a mesma referência com produto ou quantidade diferentes é um conflito. Não reutilizar uma referência libertada nem renovar o seu prazo através de um reenvio.
- O chamador fornece `expiresAt` absoluto. Para novas encomendas Eneba usar três dias úteis UTC, excluindo sábados e domingos. Não renovar em reenvios. Quando o relógio do servidor atinge ou ultrapassa o prazo na decisão transacional, a reserva passa a `released` com `releaseReason: expired`. Um cancelamento anterior ao prazo usa `cancelled`. Reservas antigas sem motivo continuam legíveis. Não apagar reservas por TTL.
- A mudança das chaves e da reserva usa uma transação com leitura snapshot e escrita majority. A atualização exige correspondência do produto, origem, estado, ID de cada chave e `reservationItemId`. Uma divergência aborta o lote. Uma entrega já confirmada nunca retorna ao stock. Repetir a entrega lê as mesmas chaves na ordem original, mesmo após falha de leitura ou passagem do prazo.
- A repetição, o cancelamento e a entrega reavaliam a expiração de uma reserva aberta. Em caso de stock insuficiente, o serviço tenta recuperar um lote do mesmo produto e repete a alocação uma única vez. Uma entrega tardia confirma a libertação antes de lançar `ReservationExpiredError`. As reservas de pagamento seguem a política específica abaixo.
- `recoverExpiredReservations({ productId, limit })` relê os candidatos em transações individuais. Limite de 25 por omissão, máximo 100. Fora de Production o produto é obrigatório. Os contadores `scanned`, `released` e `failed` permitem identificar falhas. Investigar inconsistências repetidas. Podem atrasar outros lotes.
- A recuperação durante operações já está implementada. Sem tráfego ou agendamento, uma reserva vencida pode continuar a contar como indisponível até à próxima recuperação. O prazo lógico continua a impedir a entrega.

### Agendamento futuro, ainda inativo

A rota `GET /api/cron/inventory/expire` exige `VERCEL_ENV=production` e um Bearer válido de `CRON_SECRET`. Responde 404 fora de produção ou sem segredo, 401 se a autorização falhar e 503 perante falhas na recuperação. Não configurar o segredo, publicar nem ativar sem autorização. Confirmar a separação da base de produção, o plano Vercel e a capacidade antes de definir a frequência. Exemplo para futura integração em `vercel.json` se a frequência for suportada

```json
{
  "crons": [
    { "path": "/api/cron/inventory/expire", "schedule": "*/5 * * * *" }
  ]
}
```

Não foi criado um agendamento. Monitorizar erros e acumulação de reservas. Consultar a [documentação Vercel Cron](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs) antes de ativar.

### Stripe e encomendas (Etapa 3)

- Utilizar **Payment Intents com Payment Element integrado em `/checkout`**, em **Test Mode** no desenvolvimento e Preview. O Live Mode futuro está bloqueado por omissão. Consultar a secção de lançamento. Sem Checkout Sessions. Configurar `STRIPE_SECRET_KEY` apenas no servidor e `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` durante o build, ambas da mesma conta de teste. Voltar a fazer o build após alterar a chave pública. Neste modo o backend recusa chaves ausentes ou live. Não guardar cartões, segredos Stripe ou chaves de jogos nas encomendas novas, no armazenamento do navegador ou nos logs.
- O cliente usa `@stripe/react-stripe-js` e `@stripe/stripe-js` em modo diferido com métodos dinâmicos. `elements.submit()` valida antes da reserva. `stripe.confirmPayment()` recebe a faturação e trata autenticação adicional com `redirect: "if_required"` e regresso a `/checkout`. O navegador conserva apenas o UUID da tentativa de pagamento por conta e composição do carrinho. Consultar o servidor ao regressar. Não usar os parâmetros de retorno como prova de pagamento. Filtrar parâmetros sensíveis nos logs de infraestrutura.
- `POST /api/checkout/payment-intent` exige sessão Better Auth. A ação `start` recebe `attemptId` e até 20 linhas distintas com `productId` e `quantity` de 1 a 10. As ações `status` e `cancel` recebem apenas a referência. O servidor restringe o acesso ao proprietário. Só `start` devolve o segredo temporário de um pagamento confirmável numa resposta privada sem cache.
- **EUR em cêntimos inteiros**. Ler jogos manuais ativos e converter `salePrice` do catálogo em euros. Recusar frações de cêntimo, preços do cliente e totais fora de 50 a 99 999 999 cêntimos. Se houver divergência, atualizar o resumo e exigir novo clique. A encomenda fixa os preços dessa tentativa. As reservas e a encomenda são criadas ou revertidas juntas, numa única transação MongoDB. Campos antigos de fornecedor são opcionais.
- Os índices únicos esparsos de `attemptId` e `stripePaymentIntentId` protegem a associação. Confirmar a criação efetiva dos índices no Atlas antes do ensaio autorizado. Um bloqueio de 90 segundos com identificador por execução serializa a sincronização. O SDK `stripe` corre fora da transação. Identificar a encomenda em `metadata.orderId`, verificar modo, ID, montante e moeda e persistir a associação antes de devolver o segredo.
- Criar e cancelar com chaves idempotentes distintas por encomenda. Se a resposta se perder antes de gravar o ID, repetir a criação com a mesma chave e parâmetros, inclusive para reconciliar um cancelamento. Após associar o ID, reler o estado atual na Stripe antes de confirmar ou cancelar, pois a resposta de criação pode ser uma repetição antiga. A partir de 23 horas da criação da encomenda sem ID, bloquear nova criação e investigar manualmente. Nunca libertar stock por timeout ou erro ambíguo.

#### Métodos dinâmicos no checkout em EUR

- Em `src/components/checkout/paymentMethods.ts`, o Payment Element diferido usa `mode: "payment"`, montante e `eur`. Omitir `paymentMethodTypes`, `allowedPaymentMethodTypes` e listas de exclusão. Manter as carteiras e os campos de telefone necessários sob controlo da Stripe. Em `src/lib/payments/paymentIntent.ts`, usar `automatic_payment_methods` com `enabled: true` e `allow_redirects: "always"`. As chaves de teste têm de corresponder à mesma conta e ambiente do Dashboard.
- A [seleção dinâmica da Stripe](https://docs.stripe.com/payments/payment-methods/dynamic-payment-methods) depende da conta, métodos ativados no ambiente de teste, elegibilidade da atividade, país do cliente, montante, moeda, dispositivo e integração. A lista do Dashboard e os logótipos da loja não garantem visibilidade.
- Antes de confirmar, comparar a seleção de `elements.submit()` ou do evento `change` com `payment_method_types` devolvido pelo PaymentIntent associado. Apple Pay e Google Pay usam `card`. Se a seleção mudar ou for incompatível, interromper a confirmação. Uma tentativa anterior pode continuar limitada a cartão. Para iniciar outra, confirmar primeiro o cancelamento da anterior. Não mudar a chave idempotente para contornar um resultado de criação incerto.
- Em `requires_action`, aguardar autorização externa, permitir consulta e cancelamento, sem segunda confirmação. Manter a reserva em `processing`. Em `requires_payment_method`, é possível voltar a tentar dentro do prazo. Usar o estado obtido pelo servidor após redirecionamento. Não confiar em `redirect_status`.

| Método | Condições documentadas para uma conta portuguesa |
| --- | --- |
| Cartão | Elegibilidade da Stripe e autenticação adicional quando exigida |
| [MB WAY](https://docs.stripe.com/payments/mb-way) | Portugal, EUR, cliente em Portugal, entre 0,50 € e 5 000 € por pagamento, sujeito aos limites do utilizador. Número associado e aprovação na aplicação |
| [Revolut Pay](https://docs.stripe.com/payments/revolut-pay) | Portugal suporta EUR. Clientes na UE ou Reino Unido com conta Revolut. Aprovação na aplicação ou por QR |
| [Pix](https://docs.stripe.com/payments/pix) | Uma conta portuguesa elegível pode liquidar em EUR, mas a cobrança para clientes no Brasil exige BRL. Indisponível neste fluxo exclusivamente em EUR |
| [Apple Pay, Google Pay e Link](https://docs.stripe.com/payments/payment-methods/pmd-registration?dashboard-or-api=dashboard) | Registar o domínio HTTPS exato, incluindo o subdomínio de Preview usado nos testes. Verificar compatibilidade do navegador, dispositivo e carteira conforme o método |

#### Reservas associadas a pagamentos

- O prazo escolhido para a tentativa é de **30 minutos** sem renovação. Guardar o prazo apenas em `Order.checkoutExpiresAt`. Omitir `InventoryReservation.expiresAt` e manter `ProductKey.reservationExpiresAt` nulo para evitar que versões antigas na staging partilhada libertem stock de pagamentos. `paymentOrderId` exclui as reservas do cron e da recuperação genérica. Os caminhos normais de repetição, libertação e entrega não podem finalizar estas reservas abertas. Preservar esta proteção em todos os processos que acedem à mesma base.
- O prazo inicia reconciliação. Não invalida o PaymentIntent. Em `cancel` ou após o prazo, tentar cancelar apenas `requires_payment_method`, `requires_confirmation` ou `requires_action`. **Só a confirmação de `canceled` pela Stripe** permite marcar a encomenda como cancelada e libertar todas as linhas em transação. Se uma linha falhar, reverter tudo e voltar a consultar a Stripe.
- `processing`, `requires_capture`, `requires_action` e situações incertas mantêm stock reservado, inclusive após o prazo, até confirmação de pagamento ou cancelamento. `payment_failed` pode permitir nova tentativa no mesmo PaymentIntent. A entrega exige `succeeded` confirmado pelo servidor.
- A recuperação é acionada por consulta, repetição ou cancelamento. Ao iniciar o checkout, reconciliar até duas outras tentativas vencidas da conta. Se faltar stock, após rollback, reconciliar até duas encomendas vencidas que incluam o produto em falta, sem expor dados ao comprador. Repetir a transação inteira após cada recuperação, no máximo uma recuperação por produto distinto do carrinho. Quando o carrinho é rejeitado sem encomenda, `noOrder` permite ocultar ações inválidas sem descartar a referência local. Sem tráfego, o stock pode ficar retido. Não foi ativado um agendamento para pagamentos. Prever reconciliação periódica, limites de utilização e monitorização de exceções antes do lançamento.

#### Webhooks e recuperação da entrega

- `POST /api/stripe/webhook` usa Node.js e `stripe.webhooks.constructEvent` com os bytes originais, o cabeçalho `Stripe-Signature` e `STRIPE_WEBHOOK_SECRET`. Não requer sessão Better Auth. Assinatura ausente, inválida ou expirada e eventos do modo oposto são recusados com 400. Configuração incompleta ou falha recuperável devolve 503. Para eventos válidos irrelevantes e pagamentos alheios à loja, reconhecer com 200 sem entregar. Nunca registar o corpo, credenciais, detalhes do cliente ou chaves.
- Usar eventos **snapshot** da conta de teste para `payment_intent.succeeded`, `payment_intent.processing`, `payment_intent.payment_failed` e `payment_intent.canceled`. O evento identifica uma referência já persistida. Não associar uma encomenda por metadata. Se a associação ainda estiver em curso, pedir reenvio. Para alterações comerciais, consultar o PaymentIntent atual com o SDK, confirmar o modo configurado, identificador, `metadata.orderId`, EUR, montante e soma das linhas. Em `succeeded` exigir também `amount_received` igual ao total. Um pagamento sem sucesso com montante recebido diferente de zero requer reconciliação e não permite libertação.
- Usar a encomenda como registo durável. A idempotência é por PaymentIntent, encomenda e reservas, inclusive para eventos distintos sobre o mesmo pagamento. Não há coleção de eventos nem ordenação por data de evento. Reenvios de encomendas concluídas não alteram stock. Uma operação concorrente com bloqueio ativo pode devolver 503 para reenvio.
- Após verificação, gravar `paymentStatus: paid` e `fulfillmentStatus: pending` com confirmação majority. Na transação seguinte, validar o bloqueio e todas as referências de cada linha. Mudar as chaves e reservas originais para `delivered` e a entrega da encomenda e das linhas para `completed`. Nenhuma desencriptação nesta operação. Um conflito reverte todas as linhas. A falha fica marcada como `failed` quando possível. Uma interrupção pode deixar `paid/pending`. Ambos são recuperáveis. O filtro de escrita impede sobrepor uma entrega concluída após perda da resposta.
- Em `requires_payment_method` com `last_payment_error`, registar apenas o booleano opcional `paymentAttemptFailed`. A consulta indica `retryable` enquanto for possível voltar a confirmar o mesmo pagamento. Consultar o servidor mesmo perante erro do Payment Element. Não guardar mensagens da Stripe nem criar uma segunda cobrança para recuperar a primeira.
- A consulta autenticada do checkout, o webhook e a reconciliação em lote usam o mesmo serviço. O checkout consulta o backend ao regressar e, durante a espera, faz até três consultas automáticas por estado. A consulta manual continua disponível. Não iniciar outro pagamento para recuperar uma entrega. Também são recuperáveis as encomendas da Etapa 2 que ficaram em `processing` com `stripeStatus: succeeded`.
- O cron de inventário existente chama também `reconcilePaymentBatch()` para até cinco encomendas por execução. Considera bloqueios expirados, pagamentos sem entrega, tentativas vencidas e estados com ID Stripe sem atualização há pelo menos um minuto. O cron continua inativo e bloqueado em desenvolvimento e Preview. Nesses ambientes, após esgotar reenvios, pode ser necessária consulta manual no checkout ou reenvio do evento. Rever a duração dos lotes, alertas, isolamento de dados e a política de produção antes de agendar.
- Em `/profile/orders`, ler apenas encomendas em EUR com `attemptId` do utilizador autenticado. A leitura mostra o último estado persistido, sem reconciliar nem mover stock. Não inferir cancelamento do prazo local. Distinguir pagamento confirmado com entrega pendente de entrega concluída. Somar apenas encomendas pagas no total pago. Não expor chaves, email, dados Stripe ou referências das reservas. A pesquisa, os períodos de 7/30/90 dias e a paginação de seis registos são locais sobre os resumos da conta. Rever paginação no servidor quando o volume aumentar.
- Em `/profile/mygames`, listar apenas encomendas pagas e concluídas da sessão. Revelar as chaves apenas a pedido pelo `POST /api/checkout/keys` com verificação de origem, titularidade e estado. A resposta é privada e sem cache. As chaves são lidas na ordem guardada nas reservas, sem criar novas atribuições. Reembolsos e disputas ainda não são processados e nunca devem repor automaticamente chaves.

#### Configuração manual em Test Mode

1. Confirmar que a conta e o ambiente de teste do Dashboard correspondem às duas chaves de teste da aplicação. O utilizador confirmou inventário sintético em staging. Nunca utilizar chaves de ativação reais com este fluxo. Continuar a solicitar autorização para cada ensaio com escrita no Atlas.
2. Em desenvolvimento local, usar a [Stripe CLI](https://docs.stripe.com/cli/listen) autenticada na conta de teste. Executar apenas durante um ensaio autorizado. O listener pode receber eventos da equipa que partilha a conta.

```sh
stripe listen --events payment_intent.succeeded,payment_intent.processing,payment_intent.payment_failed,payment_intent.canceled --forward-to http://localhost:3000/api/stripe/webhook
```

3. Usar o segredo de assinatura fornecido pelo listener em `STRIPE_WEBHOOK_SECRET` no servidor local. Reiniciar o servidor. Não publicar nem colocar o segredo em variáveis públicas.
4. No ambiente de teste da Stripe, em Workbench → Webhooks, registar o [destino de eventos](https://docs.stripe.com/webhooks) do tipo snapshot da própria conta no URL HTTPS estável do Preview com o caminho `/api/stripe/webhook`. Selecionar os quatro eventos anteriores. O endpoint deve estar acessível à Stripe sem sessão, redirecionamentos ou páginas de proteção da Vercel. Não desproteger toda a aplicação por conveniência.
5. Usar o segredo específico desse destino em `STRIPE_WEBHOOK_SECRET` no âmbito Preview da branch `testes`, com autorização. O segredo da CLI é distinto. Aplicar a configuração num novo deployment autorizado. Confirmar que o destino está no ambiente de teste e verificar as entregas em Workbench. Um evento fictício sem PaymentIntent associado à loja não comprova uma entrega. A validação ponta a ponta exige uma encomenda de teste da Neon Keys.

### Eneba

- Manter a integração em **Sandbox** até concluir a validação ponta a ponta e obter autorização para ativar vendas.

- **Fluxo desejado:** cadastrar produto e chaves na Neon Keys → pesquisar catálogo Eneba → validar nome/edição, DRM, tipo e cobertura regional → criar anúncio com `declaredStock` → confirmar ação → manter estoque sincronizado.
- O checkbox de sincronização Eneba começa em `false` por padrão, mas **preserva o estado escolhido durante a sessão do formulário**; não o redefinir após cada cadastro sem pedido explícito.
- Não obrigar preenchimento manual de `Eneba Product ID`. Busca automática, seleção de candidato quando ambíguo.
- O tipo importa: `Game` ≠ `DLC`. Já foi observado um candidato com nome/plataforma/região iguais cujo `type.value` era `DLC` e que **não deve** ser associado como jogo completo.
- Os rótulos de região (`EU`, `European Union`, `europe`, `GLOBAL`) não provam cobertura de países. Usar `src/config/regions.ts` e comparação conservadora. Um match apenas textual não é prova de compatibilidade das chaves.
- Revisão regional deve ser leve: quando necessário, permitir confirmação explícita **após verificar compatibilidade por fonte confiável**; não exigir auditoria nominal de administradores. Não permitir que essa confirmação ignore nome, edição, DRM ou tipo incompatíveis.
- Cadastro local **não pode falhar só porque a Eneba está indisponível ou não há correspondência**. Guardar a intenção e o estado pendente para recuperação.
- `S_createAuction` deve começar com anúncio **desativado (`enabled: false`)** durante testes. Confirmar schema/semântica atuais antes de mutações.
- Resposta de criação/início (`auctionId`, `actionId`) **não prova conclusão**. Confirmar por consulta `A_action` (ou mecanismo atual documentado) e reconciliar estados.
- Não repetir cegamente uma chamada de criação que possa ter sido aceita remotamente se ocorreu timeout/erro de rede ou falha ao persistir o resultado; reconciliar para impedir anúncios duplicados.
- Callbacks `RESERVE`, `PROVIDE`, `CANCEL`: autenticar, validar payload, tratar reenvios, manter idempotência e respeitar o ciclo de reserva/entrega/cancelamento.
- Validar autenticação, formato, status de HTTP e resposta esperados pelos callbacks na documentação Eneba **atual**. Não presumir que código provisório esteja correto.
- Não ativar anúncios para vendas até que callbacks, disponibilidade e entrega estejam testados ponta a ponta.
- Sandbox e produção têm catálogos/credenciais separados. A Sandbox é limitada; isso não autoriza eliminar validações de segurança em produção.

#### Etapa 5.1 · Seller em Sandbox

- Usar apenas Seller e Declared Stock para inventário próprio. Na Etapa 5.1 o cliente exigia `ENEBA_ENV=sandbox` e recusava Vercel Production e redirecionamentos. Configurar as credenciais OAuth de Sandbox só no servidor e verificar a [lista de IPs autorizados](https://api.eneba.com/documentation/guide/getting-started/) para cada origem. O cliente renova a autenticação e repete uma leitura uma vez perante 401. Nunca repete a mutação.
- **Diagnóstico de 21/12/2026**. OAuth HTTP 200. GraphQL HTTP 401 nas consultas de catálogo, stock, ações por ID, callbacks e introspeção. A leitura do Atlas encontrou dois produtos em `creating` com os dois IDs, Half Life 3 e Elite Sniper 4. A existência remota, o resultado da ação, a visibilidade e as permissões Seller permanecem por confirmar. Não recriar estes anúncios nem repor o estado para `pending`. A dashboard habitual não prova o estado da Sandbox.
- Repetir em Node com `node --dns-result-order=ipv4first --conditions=react-server --env-file=.env scripts/diagnose-eneba.ts`. Apenas leituras no Atlas de staging e na API de Sandbox, sem modelos Mongoose. O script consulta [S_stock](https://api.eneba.com/documentation/api-reference/query/s-stock/) paginado e por `stockId`, compara as referências, consulta [A_action](https://api.eneba.com/documentation/api-reference/query/a-action/), tipos de callbacks e nomes das operações por introspeção. Não confundir o diagnóstico com o botão administrativo, que pode atualizar estados locais. Até 10 000 resultados em S_stock. Se exceder este limite, rever S_stockBulkSearch.
- **Criação bloqueada por omissão**. Não configurar `ENEBA_ALLOW_SANDBOX_CREATION=true` sem autorização específica. Confirmar primeiro a conta e o schema e reconciliar os dois pedidos existentes. Essa opção permite que o painel dispare uma criação após cadastro ou reposição de um produto ativo pendente, seleção ou sincronização manual. O registo local e as chaves são confirmados antes de contactar a Eneba. A seleção em falta fica pendente e pode ser feita posteriormente. A reposição não reativa um produto inativo.
- Revalidar [S_product](https://api.eneba.com/documentation/api-reference/query/s-product/) por ID, vendabilidade, nome completo incluindo edição, DRM, tipo Game e regiões. Não existe verificação independente de edição se o título não a distinguir. Confirmar o candidato no catálogo. Uma correspondência exata com um preset conhecido ou país ISO dispensa revisão regional. Reavaliar diferenças de cobertura e exclusões. A confirmação regional está vinculada ao candidato, códigos e versão local. Não aceitar uma chave restrita para um anúncio mundial.
- Verificar anúncios pré-existentes por produto, adquirir `pending → creating` com escrita majority e verificar outras associações locais antes de [S_createAuction](https://api.eneba.com/documentation/api-reference/mutation/s-create-auction/). Enviar apenas ID, preço EUR em cêntimos, quantidade de `availableQuantities`, `enabled: false` e `wholesale: false`. Nunca enviar chaves na criação. `submittedStock` regista a quantidade pedida, sem substituir a contagem real. Os registos antigos podem não incluir esse campo.
- Gravar IDs antes de consultar a ação. `NEW` continua em criação, `FAILED` bloqueia a repetição. `COMPLETED` e ação nula (ainda ausente ou eliminada após 24 h) exigem confirmação por ID em S_stock. `published` significa existência confirmada **com vendas desativadas**. Exigir identidade, preço, quantidade inicial quando conhecida, estado INACTIVE ou DISABLED e ausência de indicação de bloqueio ou Wholesale. `lastSyncedAt` regista a transição confirmada. O [estado comercial](https://api.eneba.com/documentation/api-reference/types/s-api-stock/), `enabled`, `hidden` e `blocked` são distintos.
- Após iniciar, o painel faz até duas consultas adicionais se ainda estiver em criação. Retomar com Verificar estado na Sandbox. Sem tarefa agendada. `needs_review` permite reconsulta, nunca recriação. Falhas entre a aquisição e a gravação podem deixar `creating` sem IDs. Nessa situação consultar por produto, confirmar com a Eneba e pedir aprovação para correção manual. Uma resposta perdida sem ID não permite atribuir automaticamente um anúncio encontrado pelo produto.

#### Histórico do diagnóstico isolado de Production em 21/12/2026

- A autorização desta investigação abrangeu apenas OAuth e queries de leitura através de `scripts/diagnose-eneba-production.mjs`. Manter `ENEBA_ENV=sandbox` na aplicação. Não ligar credenciais Production ao cliente web, à staging ou à Vercel. O ficheiro local de ambiente está ignorado pelo Git. Não reutilizar esta autorização para novas operações.
- O script só usa documentos fixos, verifica endpoints e Client ID do separador Production do guia oficial e recusa redirecionamentos. O modo `--check-config` é local. Com autorização, `--probe` verifica OAuth e a consulta mínima. O modo `--read-only` já inclui a sonda antes do diagnóstico agregado. A execução de 21/12 não acedeu ao MongoDB. Não pedir o conteúdo das chaves, detalhes de encomendas, tokens de callbacks ou corpos de respostas.
- **Resultado real**. OAuth HTTP 200, Bearer com prazo declarado positivo. GraphQL HTTP 403 em `__typename`. A sonda de diagnóstico detetou uma referência a política de IP numa resposta HTML. Confirmar a rede de saída e a lista autorizada com o proprietário. A origem da recusa continua por provar. Não inferir permissões, stock zero ou suporte a `isSellable`. A observação anterior na Sandbox foi HTTP 401.
- Ver [diagnóstico e estratégia de migração](ENEBA_PRODUCTION.md). `scripts/eneba-catalog-plan.mjs` simula rascunhos inativos e conflitos em memória para uma única conta de produção. A versão de 21/12 assumia um destino vazio. A Etapa 5.2 substituiu essa hipótese pela leitura do destino. Não importar nem criar ProductKey a partir de contagens. O stock alojado e o declarado são aditivos. Preferir esgotar os lotes antigos e usar lotes distintos. Migração futura exige quarentena explícita em `disabled`, prova de remoção por unidade, reconciliação e autorização própria. Não há eliminação integral de anúncio confirmada. Não criar piloto em Production.

#### Etapa 5.2 · Leituras de 22/12/2026

- Em máquina autorizada, `node --dns-result-order=ipv4first scripts/diagnose-eneba-production.mjs --read-only` obteve OAuth e GraphQL HTTP 200. Não atribuir a resolução à preferência IPv4. Na Sandbox, repetindo com a mesma preferência, persistiu HTTP 401 no GraphQL. A aplicação permanece em Sandbox. Nunca levar credenciais OAuth permanentes de Production para o Preview.
- S_stock paginado encontrou 348 anúncios para 348 produtos, todos em EUR, 337 GAME, 8 DLC, 2 GIFTCARD e 1 GAME_POINTS. 323 ativos, 24 inativos, 1 bloqueado. 380 onHand, 23 onHold, 3 741 unitsSold e zero declarações. S_products e S_product acessíveis. isSellable e deletable confirmados. P_apiCallbacks devolveu lista válida vazia nesta conta. Não inferir ausência a partir de um objeto agregado vazio.
- S_keys com filtro ACTIVE nos 122 anúncios com onHand positivo, apenas id, state, format e deletable. 358 unidades distintas, todas TEXT e removíveis segundo a leitura. Divergência em 19 anúncios. Pré-seleção de 338 em 96 anúncios sem retenções e com contagens coerentes. Não confundir com elegibilidade comercial, território ou stock local. Consultar [diagnóstico, limites e recuperação](ENEBA_PRODUCTION.md). Não consultar valores, transferir unidades ou guardar snapshots comerciais. Não reutilizar a autorização de leitura.
- O CLI compara os anúncios do vendedor com uma projeção do Atlas de staging, sem criar índices nem documentos. Dois produtos existentes, zero ligações verificadas, 117 candidatos a rascunho, 220 revisões, 11 incompatíveis. A comparação deve ser repetida no destino comercial autorizado antes de qualquer escrita.

#### Importação protegida e gestão administrativa

- `Product.eneba` identifica ambiente, referência da conta, produto, anúncio e estado. `accountRef` deriva do Auth ID e do ambiente. A rotação exige reconciliação. Associações históricas sem âmbito ficam sem origem confirmada. O diagnóstico compara os seus IDs localmente com a listagem. A sincronização e os callbacks recusam associações antigas, contas divergentes e importações. Não reclassificar nem recriar os anúncios. Registar até dez falhas ou pedidos de revisão nas mudanças de estado da sincronização, apenas códigos internos e datas.
- Reutilizar `scripts/eneba-catalog-plan.mjs` e `src/lib/eneba/catalogImport.ts`. Apenas anúncios próprios obtidos por S_stock. Para seleção direta exigir GAME vendável, identidade completa, anúncio ativo e sem ambiguidades, DRM conhecido e EUR em cêntimos. A seleção em revisão obedece às condições adicionais da Etapa 5.3. Manter a plataforma normalizada e o DRM original. Usar `regionFor` de `src/utils/regionNormalizer.ts` para presets conhecidos, incluindo LATAM e GLOBAL, e países ISO individuais em CUSTOM. Europe não equivale a EU e ROW não equivale a GLOBAL. Regiões múltiplas ou desconhecidas exigem revisão. A lista é indicativa, sem garantia para cada chave. Preservar restrições e exclusões locais. Confirmar sempre edição e direitos de ativação.
- Novos rascunhos manuais inativos, preço local inicial do anúncio em EUR para importações reais, sincronização desligada, slug determinístico e zero chaves. A repetição válida só atualiza metadados externos permitidos. Não substituir informações editoriais nem depender de onHand, onHold ou declaredStock. Verificar índices e concorrência antes de autorizar persistência. Não há migração no Atlas ou importação comercial nesta etapa.
- `/admin` apresenta métricas globais dos produtos manuais, inventário local e encomendas. `/admin/products`, `/admin/inventory` e `/admin/eneba` partilham a consulta de 25 linhas, filtros e ordenação no servidor. Cadastro em `/admin/products/new` e edição em `/admin/products/[id]`. Não adicionar navegação para encomendas até existir página funcional. Todas as leituras e escritas administrativas exigem autorização no servidor.
- Em desenvolvimento ou Preview com Sandbox, abrir Eneba → Importar da Eneba → Pré-visualizar catálogo → Selecionar todos os importáveis → Rever seleção → Confirmar simulação. A rota usa 12 exemplos sintéticos e o destino de staging em leitura. Recarregar para descartar a simulação. A persistência de exemplos requer autorização separada e `ENEBA_ALLOW_SYNTHETIC_IMPORT=true`, desativada por omissão. O botão de simulação nunca persiste. Não configurar o sinalizador sem autorização. Não ativar rascunhos de demonstração.
- Para Steam, filtrar Imagens em falta ou Conteúdo em falta, selecionar jogos, usar Pesquisar conteúdo Steam e Ver correspondências. Conferir título, edição, DRM e direitos. Apenas correspondência exata única numa pesquisa completa de jogos Steam com detalhes validados permite proposta automática. Preservar edição, sinais e números. Confirmar ambiguidades e outras plataformas manualmente. Corrigir App ID e imagens no editor. A gravação exige revisão válida, confirmação de direitos e versão atual. Preencher apenas campos vazios. Não guardar nada em staging sem aprovação da equipa para o ensaio.
- A loja Steam oferece `storesearch`, `appdetails` e recursos CDN sem contrato de estabilidade garantido neste fluxo. Cache em memória por processo de 15 minutos, até 256 entradas por função, dois produtos por vez na interface, até oito capturas por jogo. [IStoreService/GetAppList](https://partner.steamgames.com/doc/webapi/IStoreService) exige chave Web API e paginação do catálogo. Reavaliar para volumes superiores. Rever [termos da API](https://steamcommunity.com/dev/apiterms) e obter permissões dos titulares para uso comercial de textos e imagens. Disponibilidade técnica e confirmação na interface não comprovam licença.

#### Etapa 5.3 · Estado atual

- Consultar [resultados dos dois dry-runs e plano de migração](ENEBA_PRODUCTION.md). As verificações em Production limitaram-se a metadados do vendedor. Sem alterações comerciais, consultas de chaves ou novas tentativas de acesso à Sandbox. A última observação da Sandbox continua HTTP 401. Verificar autorização, conta e IP de saída com o fornecedor, sem contornar as restrições.
- Painel em português. Conservar enums, títulos, parâmetros e contratos da API. Os dados da loja pública mantêm o idioma original. Separar Revisão comercial, Associações por verificar, Problemas da Eneba e Stock pendente.
- `src/lib/eneba/catalogImport.ts` distingue classificação e permissão de recolher metadados. Na análise histórica, anterior à correspondência automática de LATAM, 208 dos 220 jogos em revisão tinham dúvida regional. O tipo S_ProductRegion só forneceu nome e código. Um jogo bloqueado e 11 incompatíveis ficam de fora. Nunca ignorar conflito, duplicação, DRM desconhecido ou indisponibilidade para venda.
- Piloto simulado em `src/lib/eneba/catalogDemo.ts` com [TEST] Orbit Rally, Night Relay e Drift Horizon. Com o preset LATAM, os três são diretos. Confirmar no resumo, simular e repetir. A página tem seis diretos e três em revisão selecionáveis no conjunto de 12. Para um ensaio persistente pedir autorização específica, confirmar o índice de slug e ausência dos três documentos, registar os IDs criados, verificar inatividade, ausência de chaves, idempotência e ausência de sincronização. Desligar o sinalizador após o ensaio. Se a limpeza tiver sido autorizada, restringi-la aos IDs capturados da execução numa transação com conferência de conta, origem sintética e ausência de referências. Nunca modificar os dois produtos existentes.
- `commercialApproved` é independente de ativação e sincronização. Sem países conhecidos usar CUSTOM vazio apenas em rascunhos inativos. Uma região não confirmada exige escolha explícita. Em `/admin/products`, selecionar de dois a 25 rascunhos sem configuração prévia da mesma região e conta. Rever países em lote exige confirmar cada edição após verificar as mesmas restrições. A rota `app/api/admin/eneba/regions/route.ts` preserva exclusões existentes ao recusar alterar esses documentos. Uma divergência de versão ou origem reverte o lote. Não aprova nem ativa produtos. Concluir o preço, descrição, imagem, associação, edição, DRM e revisão individual no editor. A aprovação pode acompanhar a ativação local mesmo sem stock. Exemplos de demonstração ficam inativos.
- `src/lib/eneba/callbacks.ts` valida o pedido já autenticado pelo Bearer da Sandbox. O registo `enebaorders` usa o índice nativo de _id, por ambiente, conta e UUID. A mesma transação grava referências iniciais, aliases e linhas associadas às reservas. Confirmar existência ou permissão para criação desta coleção antes do ensaio no Atlas. Não há migração automática de reservas históricas. Se coincidirem com um novo pedido, reconciliar manualmente.
- RESERVE valida anúncios publicados únicos, quantidades, preço em EUR e disponibilidade local, em ordem estável. Não reservar parcialmente. Reenvios com originalOrderId mantêm as referências, o prazo e as mesmas unidades. Guardar recusas e cancelamentos antecipados para bloquear pedidos tardios. PROVIDE conclui o lote em transação e só desencripta depois do commit. Repetir uma provisão válida devolve as mesmas chaves. CANCEL responde 200 sem corpo, impede novas entregas e não devolve chaves entregues. A recuperação de expiração trata todas as linhas de um pedido juntas. O prazo Stripe e a confirmação de cancelamento pela Stripe permanecem independentes.
- Segundo o [guia de Declared Stock](https://api.eneba.com/documentation/guide/automating-your-stock/), a reserva tem uma tentativa de 120 s. A provisão tem três de 120 s e o cancelamento duas de 60 s, com intervalos de 5 s nas repetições. Confirmar capacidade do ambiente para estes tempos. O prazo de três dias úteis é recomendação da Eneba. Usamos a mesma hora UTC no terceiro dia útil seguinte. Não inferir feriados adicionais. Um cancelamento após provisão ou uma devolução não revelada pode afetar o inventário externo, pelo que a reconciliação externa continua necessária.

#### Etapa 5.4 · Leituras e ensaio de 24/12/2026

- Com autorização, `node --dns-result-order=ipv4first scripts/diagnose-eneba-production.mjs --declared-status` consulta exclusivamente os nomes das queries, S_stock paginado (ID e declaração) e P_apiCallbacks (tipo). Sem Atlas, encomendas, chaves ou mutações. OAuth e GraphQL HTTP 200. Dos 350 anúncios, 350 tinham valor nulo, nenhum tinha zero ou quantidade positiva. Nenhum callback registado. As 26 queries expostas não indicaram um estado explícito da funcionalidade na conta. Não deduzir que esteja desativada. [P_declaredStockRequests](https://api.eneba.com/documentation/api-reference/query/p-declared-stock-requests/) e P_declaredStockResult informam sobre pedidos. Consultar o [painel de Production](https://api.eneba.com/documentation/guide/declared-stock-dashboard/) ou confirmar com o suporte. Nunca usar P_enableDeclaredStock como diagnóstico.
- Uma única execução autorizada de `scripts/testStaging54.mjs` em neonkeys-staging guardou três rascunhos [TEST] de Choo-Choo Charles, Sniper Elite 5 e Patron. `scripts/stagingCatalog.ts` verificou os jogos Steam GLOBAL no catálogo Seller, usou identificadores e preço de referência sintéticos e verificou por jogo capa, hero e oito capturas da Steam. Persistiram URLs, sem cópia dos ficheiros nem validação de direitos comerciais. Preço local zero, sem stock, aprovação, ativação ou sincronização. A repetição sobre o destino relido deu três unchanged. Preservar os rascunhos. Os IDs locais estão em `.neon-keys-pilots/` (ignorado pelo Git). Nova autorização antes de qualquer limpeza. Nunca associar as referências de demonstração a anúncios reais.
- O ensaio verificou índices e impressões HMAC. Quatro exemplos já existiam. Foram usados o exemplo livre e quatro substitutos autorizados. O produto temporário InventoryTest teve conta e anúncio fictícios exclusivos. Apenas o transporte da fila foi simulado. Duas transações snapshot leram a última unidade antes de reserveCheckoutLine e reserveEnebaLine. A Eneba ganhou, o canal local recebeu dois conflitos de escrita 112 e na terceira tentativa encontrou stock insuficiente. Confirmados rollback de chaves, reservas e revisão da fila, cancelamento e entrega repetidos, falha de envio, concessão expirada, resposta perdida e confirmação única por dois processadores. Limpeza transacional verificada de um produto temporário, cinco chaves e três reservas. Sem API Stripe, chamadas de escrita à Eneba ou execução do endpoint público de callbacks.
- Não repetir esta autorização. O modo `--preview` do ensaio apenas lê e exige ausência dos produtos, pelo que deve parar se já existirem. A opção `--approved-staging-write` é exclusiva de um novo ensaio autorizado. Manter autoIndex e autoCreate desligados. Antes de um novo ensaio rever o lote, os dados já existentes e os identificadores locais. Uma interrupção pode deixar resíduos e exige reconciliação. Não há limpeza global.

#### Etapa 5.5 · Configuração comercial, desativada por omissão

Estas instruções substituem as limitações históricas de implementação exclusivamente Sandbox. O acesso comercial continua sem autorização. Não reutilizar autorizações de diagnóstico ou de ensaios. Não ativar a conta, registar callbacks, importar em massa ou atualizar anúncios sem autorização específica.

- Sandbox em 24/12. Uma única tentativa, OAuth HTTP 200 e GraphQL HTTP 401 na query mínima. Sem repetição automática. A resposta não comprovou a causa. Confirmar permissões Seller e IP com o fornecedor. Não contornar o requisito de validação externa. Nenhuma escrita no Atlas ou na Eneba. Em Production foi verificado por leitura que S_stock.price trouxe montante inteiro e EUR numa amostra. A [comissão do exemplo Seller](https://api.eneba.com/documentation/api-reference/query/s-calculate-price/) confirma a escala de 100 unidades por euro.
- Para Production, usar processo isolado, `VERCEL_ENV=production`, `ENEBA_ENV=production`, `ENEBA_PROD_ENABLED=true`, `MONGODB_URI` Atlas SRV comercial, `ENEBA_PROD_ATLAS_HOST` e `ENEBA_PROD_DATABASE` exatamente iguais ao host e nome da base comercial. Definir `ENEBA_PROD_CLIENT_ID`, `ENEBA_PROD_AUTH_ID` e `ENEBA_PROD_AUTH_SECRET` apenas no servidor. Não incluir as variáveis de autenticação ou callback da Sandbox. As URLs são fixas. A conta é delimitada pelo ambiente e pela referência derivada do Auth ID. Não reutilizar staging, segredos de inventário ou origens de autenticação. Confirmar índices, backup e permissões antes da primeira importação. O SDK de teste Stripe fica bloqueado em Production para proteger inventário comercial.
- Em máquina autorizada, usar `node --dns-result-order=ipv4first --conditions=react-server --env-file=<ficheiro-comercial-isolado> scripts/eneba-commercial.ts <comando> <alvo>`. Nunca usar o .env da staging. Para cada operação com escrita definir `ENEBA_PROD_OPERATION` com o nome exato do comando só nesse processo. Não definir essa variável na Vercel. O CLI recusa Vercel e CI. São necessárias configuração válida e autorização humana separada.
- `plan all` ou `plan <auctionId>` apenas lê. `import <auctionId>` para o primeiro produto aprovado pela equipa. `import all` inclui elegíveis e rascunhos comerciais importáveis, sem tipos incompatíveis ou conflitos. Confirmar previamente direitos de imagens e textos. Exigir índice único de slug. S_stock é a única origem das referências reais, do preço base EUR em cêntimos e da associação. O preço inicial local é amount / 100 em euros. O checkout volta a calcular cêntimos. Nunca usar concorrência, margem, preço líquido ou onHand. Reimportar preserva conteúdo e preços locais. Só atualizar metadados externos permitidos. Novos jogos inativos sem chaves nem sincronização. Steam só preenche correspondências exatas verificadas. Falhas e ambiguidades de conteúdo ficam para o editor. Reexecutar um lote parcial após verificar as falhas.
- Na edição, guardar alterações incompletas como Inativo sem marcar aprovação. Para aprovar são necessários preço, capa, descrição, DRM, região e associação compatíveis. O formulário e o Zod reconhecem approveCommercial. A resposta genérica anterior agregava falhas diferentes. Nos três pilotos as referências estavam completas e os dados em falta eram comerciais. Em memória, com preço e descrição, os três passaram a revisão. Não houve reprodução do pedido original do utilizador. O editor só mostra a confirmação quando a aprovação está pendente ou mudam nome, plataforma, preset ou cobertura efetiva. Enviar `approveCommercial` apenas para confirmar. O servidor revalida os requisitos e a identidade. Exemplos de demonstração ficam inativos. A edição local de preço de um importado associado não altera a Eneba. A identidade fica protegida após a declaração.
- Configurar domínio verificado, `ENEBA_PROD_CALLBACK_URL` HTTPS com caminho /api/eneba/declared-stock, `ENEBA_PROD_CALLBACK_TOKEN` aleatório exclusivo de 32 a 255 caracteres e `ENEBA_PROD_CALLBACKS=true` no destino e operador. `register --confirm-production` verifica os três tipos, recusa URLs divergentes e regista apenas os que faltam. `enable --confirm-account-wide` é uma mutation que pode ativar Declared Stock para **toda a conta**. Só após sucesso comprovado na Sandbox e autorização específica. Não usar como consulta. Os callbacks separam encomendas por ambiente e conta. A reserva comercial exige anúncio associado, aprovado e sincronizado e compara o preço em cêntimos com a referência do anúncio, não com o preço local. Aceita valor superior para Featured Offers.
- Selecionar com o responsável um único anúncio e confirmar elegibilidade no fornecedor. `inspect <auctionId>` relê uma associação importada, jogo lançado, preços por país em EUR iguais ou superiores à referência base do anúncio, sem bloqueios, wholesale, stock convencional, retenções ou reservas locais. O anúncio deve estar desativado e o produto local inativo e aprovado. Para cada escrita abaixo, definir também `ENEBA_PROD_AUCTION_ID` igual ao único ID autorizado. `zero <auctionId>` só passa de null a zero e verifica por S_stock. Grava primeiro a intenção. Se houver incerteza, `reconcile <auctionId>` confirma o destino sem reenviar. Se o estado não corresponder, interromper e verificar com a Eneba. Não apagar intenções cegamente. Antes de ligar a fila, `rollback <auctionId>` só permite zero para null com os mesmos controlos. A reversão é individual e não desativa a conta. Não há demonstração de que o fornecedor aceite converter qualquer anúncio convencional.
- Após conferir o piloto, `link <auctionId>` associa a declaração zero à fila. Não ativa vendas. Usar apenas lotes comerciais de proveniência confirmada e disjuntos dos lotes alojados. Habilitar `ENEBA_PROD_STOCK_SYNC=true` e `ENEBA_PROD_CRON=true` na Vercel Production apenas após validação e aprovação. A fila usa exclusivamente as chaves locais elegíveis, inclusive zero para um jogo ativo esgotado. A ativação remota para venda é separada e manual. Não há criação de anúncio em Production. Após ligação, desativar localmente e aguardar confirmação de zero antes de qualquer intervenção manual. Não usar rollback com a fila ligada.
- Na Vercel, validar primeiro a saída do Preview. Só em caso de necessidade confirmada e após autorização, avaliar [Static IPs](https://vercel.com/docs/networking/static-ips) de saída das funções Node nas regiões utilizadas e autorizar todos os IPs atribuídos na [lista da Eneba](https://api.eneba.com/documentation/guide/getting-started/) (até 25, incluir o operador). O IP público de entrada não substitui os IPs de saída. Com plano Pro ou Enterprise e aprovação, usar `CRON_SECRET` e a configuração de [cron](https://vercel.com/docs/cron-jobs/usage-and-pricing) exemplificada abaixo. A rota existente combina o processamento da fila (até 25 anúncios, paragem de novas aquisições após 120 s) e recuperação de reservas e pagamentos. Máximo da função 300 s. Verificar capacidade, tempos, erros 503, repetições, pendências e divergências. Sem publicação automática.

```json
{ "crons": [{ "path": "/api/cron/inventory/expire", "schedule": "* * * * *" }] }
```

#### Etapa 5.5 · Seleção do piloto em Production

- Em 24/12/2026, `node --dns-result-order=ipv4first --conditions=react-server scripts/diagnose-eneba-production.mjs --pilot-candidate` consultou a conta a partir do IP local. OAuth e GraphQL HTTP 200, 350 anúncios, 24 desativados e vazios, zero callbacks registados. Todos os 24 tinham [preços por país](https://api.eneba.com/documentation/api-reference/types/s-api-stock/). Conferir moeda e mínimo do callback em cada preço, sem alterar qualquer preço.
- Rustler Steam Key GLOBAL confirmado por ID, INACTIVE, enabled=false, onHand=0, onHold=0, declaredStock=null, zero vendas. O ficheiro local ignorado `.neon-keys-pilots/eneba-before-2026-12-24T12-32-18.167Z.json` guarda os IDs e o estado observado. Este registo não garante o estado futuro. Antes de qualquer mutation, reconfirmar o mesmo ID, preços, estado, stock e retenções, verificar reservas locais no destino comercial e obter autorização específica. A pesquisa pode selecionar um candidato diferente noutra execução.
- O suporte confirmou a permissão à equipa. Ativação efetiva por comprovar. Se necessária, [P_enableDeclaredStock](https://api.eneba.com/documentation/api-reference/mutation/p-enable-declared-stock/) exige sucesso na Sandbox. Não repetir a tentativa anterior sem desbloqueio do 401. Não ligar callbacks comerciais à staging. A fila envia zero para produtos inativos. Nunca ativar um produto com chaves fictícias para obter uma quantidade positiva. Para um ensaio com duas unidades faltam isolamento do inventário comercial, garantia de indisponibilidade para compradores e um procedimento reversível para essa quantidade. O piloto existente só cobre null → 0 → null. Sem escritas, importação ou limpeza nesta continuação.
- Validação local com 151 testes isolados, TypeScript, ESLint e build de 32 páginas aprovados. Acesso do Preview, callbacks e mutations reais continuam por validar.

#### Teste manual do Preview

Não executado pelo agente. Usar apenas um deployment revisto e protegido da branch `testes` do projeto Neon Keys. Manter `ENEBA_ENV=sandbox`, as variáveis de sistema da Vercel disponíveis e a base de staging. Nunca enviar credenciais OAuth permanentes para Preview. O token temporário pode ter permissões comerciais durante a validade. Só prosseguir se o código e os operadores do deployment forem de confiança.

1. Com a [Vercel CLI](https://vercel.com/docs/cli/env) autenticada e ligada ao projeto existente, conferir o projeto e a equipa com `vercel env ls --environment preview --git-branch testes`. Não substituir uma variável existente. Configurar `ENEBA_PREVIEW_PROBE_TOKEN` como segredo temporário só nessa branch. Este comando opcional em PowerShell na raiz obtém o token localmente e envia-o à CLI por stdin, sem o imprimir. Não executar em CI.

```powershell
@'
import { parseEnv } from "node:util";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { checkConfig } from "./scripts/diagnose-eneba-production.mjs";
const e = parseEnv(readFileSync(".env", "utf8"));
if (!Object.values(checkConfig(e)).every(Boolean)) process.exit(1);
const response = await fetch("https://user.eneba.com/oauth/token", {
  method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
  body: new URLSearchParams({ grant_type: "api_consumer", client_id: e.ENEBA_PROD_CLIENT_ID,
    id: e.ENEBA_PROD_AUTH_ID, secret: e.ENEBA_PROD_AUTH_SECRET })
});
if (!response.ok) process.exit(1);
const t = await response.json().catch(() => null);
if (!t?.access_token || t.token_type?.toLowerCase() !== "bearer" || !(t.expires_in > 0)) process.exit(1);
const setup = spawnSync("vercel env add ENEBA_PREVIEW_PROBE_TOKEN --environment preview --git-branch testes --sensitive", {
  shell: true, input: t.access_token, stdio: ["pipe", "ignore", "ignore"]
});
process.exit(setup.status ?? 1);
'@ | node --dns-result-order=ipv4first --input-type=module
if ($LASTEXITCODE -ne 0) { throw 'Falha ao configurar o segredo temporário.' }
```

2. Fazer redeploy do Preview com este código e a variável temporária. Como administrador na [origem do Preview](https://neon-keys-git-testes-obitencourts-projects.vercel.app), executar na consola do navegador `await fetch("/api/admin/eneba/test", {method:"POST"}).then(r => r.ok ? r.json() : r.status)`. A rota só lê a paginação de S_stock. 404 indica configuração ou ambiente incorreto e 403 local indica sessão ou origem recusada. No JSON, `ok` confirma esta saída e este token. Só `ip-denied` indica recusa explícita de IP. Um 401/403 externo isolado é inconclusivo. Não generalizar o resultado para outras saídas ou para o OAuth na Vercel.
3. Mesmo após falha, remover o segredo com `vercel env remove ENEBA_PREVIEW_PROBE_TOKEN --environment preview --git-branch testes` e voltar a publicar o Preview sem a variável. A remoção não invalida o token no deployment anterior. Manter o acesso restrito até expirar.

#### Procedimento da Sandbox e histórico anterior à Etapa 5.5

1. Só se não houver anúncios após diagnóstico bem-sucedido e reconciliação, propor um ensaio autorizado com um produto vendável da Sandbox, uma chave sintética isolada e preço em EUR. Registar o preço e a quantidade previstos. Fazer uma única criação desativada, guardar os IDs, consultar A_action, repetir S_stock por ID e pela listagem, comparar preço, quantidade e estados. Retirar a autorização de criação após o ensaio. Interromper em caso de resposta ambígua. Não eliminar históricos nem alterar o inventário partilhado sem autorização.
2. Com aprovação, validar domínio HTTPS e [registar callbacks](https://api.eneba.com/documentation/api-reference/mutation/p-register-callback/) de reserva, provisão e cancelamento. Verificar os tipos com P_apiCallbacks sem pedir authorization. No [ensaio Sandbox](https://api.eneba.com/documentation/guide/testing-declared-stock-in-sandbox/), usar P_triggerCallback para DECLARED_STOCK_RESERVATION com UUID v1 novo, anúncio, preço e quantidade sintéticos. Depois DECLARED_STOCK_PROVISION com o mesmo orderId. Verificar apenas estados e tipos em P_declaredStockResult, omitindo corpos que podem incluir chaves. A presença de DECLARED_STOCK_CANCELLATION no enum não confirma suporte pelo simulador. Testar CANCEL em separado, antes e depois da provisão. [A Eneba recomenda registar cancelamento](https://api.eneba.com/documentation/guide/cancellation-flow/) para evitar a reposição externa de uma chave após provisão. Responder 200 sem corpo e nunca repor localmente uma chave entregue.
3. A fila persistente está em `Product.eneba.stockSync`. Alterações de chaves e do estado do produto com sincronização Sandbox solicitada incrementam a revisão e marcam trabalho na mesma transação. Não há pedidos externos na transação. A fila só trata associações publicadas, verificadas e únicas. Para o mesmo anúncio, concessão de 180 s com identificador por execução, controlo de versão antes do envio e na conclusão. Recalcular a quantidade absoluta das chaves elegíveis ou zero se inativo. Nunca somar onHand. [P_updateDeclaredStock](https://api.eneba.com/documentation/api-reference/mutation/p-update-declared-stock/) aceita até 50 entradas, usamos uma por pedido. Recusar declaredStock nulo. Não utilizar para pré-vendas. Ler S_stock antes da decisão e após o envio, mesmo com resposta ambígua. Espera progressiva de 15 s até 1 h. Uma revisão mais recente permanece pendente. Reconciliar também após 15 minutos para detetar divergências, sempre mediante nova execução.
4. Não agendar nem executar automaticamente. `scripts/sync-declared-stock.ts` requer modo manual `--sandbox`, autorização de escrita externa e Atlas, base de staging, `ENEBA_ENV=sandbox` e `ENEBA_ALLOW_SANDBOX_STOCK_SYNC=true` no processo. Manter desligado por omissão. O lote pode afetar até cinco anúncios publicados elegíveis da conta. Confirmar o âmbito e o isolamento antes de autorizar. Em caso de interrupção a próxima execução pode retomar após o prazo da concessão. Monitorizar Stock pendente, tentativas falhadas, entradas retidas sem associação e divergências. Sem execução não existe sincronização automática. A fila é eventualmente consistente. Só a reserva local garante exclusividade.
5. Antes de produção, validar externamente múltiplos anúncios por pedido, prazos, cancelamento fora de ordem e monitorização. A [ativação](https://api.eneba.com/documentation/api-reference/mutation/p-enable-declared-stock/) exige sucesso na última reserva e provisão da Sandbox. As configurações comerciais posteriores estão descritas na Etapa 5.5. A fila recusa anúncios sem declaração. Preparar separadamente o ambiente comercial, a associação verificada a cada anúncio e a declaração inicial autorizada, sem duplicar unidades alojadas. Confirmar domínio, callbacks, permissões e taxas. Nova autorização para cada registo, ativação ou criação. Sem vendas até validação e aprovação expressa.

## 5. Produtos e regiões

**Disponibilidade pública desde 27/12/2026**. Nos cards, carrosséis e páginas de produto, omitir quantidades exatas de chaves. Com stock manter o botão normal de compra. Sem stock mostrar `OUT OF STOCK` e bloquear a compra. Preservar quantidades e validações no painel e nos serviços internos. A Shop pagina 24 cartões de cada vez em memória e recebe uma projeção sem galeria nem descrição. Os carrosséis de preço mostram até 12 produtos por faixa.

Campos do modelo `Product` incluem: `slug`, `name`, `description`, imagens, `platform`, `genre`, `region`, `regionPreset`, `includedCountries`, `excludedCountries`, `allowedCountries`, `type`, `salePrice`, `originalPrice`, `status`, `source`, `steamAppId` e subdocumento `eneba`.

O subdocumento `eneba` pode conter `environment`, `accountRef`, `identity`, `imported`, `slug`, `drm`, `regionCodes`, `commercialStatus`, `referenceCents`, `issues`, `productId`, `auctionId`, `actionId`, `syncEnabled`, `status`, `submittedStock` e `lastSyncedAt`. O enum admite `unpublished`, `pending`, `creating`, `published`, `failed` e `needs_review`. A existência de um estado não demonstra que haja uma transição implementada.

O utilizador rejeitou adicionar campos de auditoria regional (`approvedBy`, `approvedAt`, snapshots de decisão etc.) por serem dois administradores. Não reintroduzir sem necessidade e aprovação.

Regiões conhecidas no código: `GLOBAL`, `EU`, `EEA`, `LATAM`, `NORTH_AMERICA`, `NORDICS`, `CUSTOM`; respetivas restrições são calculadas por países ISO 3166-1 alpha-2. Os aliases de região usados pela Eneba não garantem compatibilidade por país.

## 6. Segurança, qualidade e operação

- Todas as APIs administrativas exigem autorização no servidor; ocultar botão no cliente não basta.
- Ações sensíveis devem ser revalidadas no backend. Nunca confiar em `productId`, `syncEnabled`, `confirmRegion`, preços ou estados vindos do formulário sem validação.
- Não expor credenciais OAuth/Stripe, tokens de callback, chaves de produtos ou conteúdos sensíveis em logs. Remover debug temporário antes do lançamento.
- Validar entradas com Zod ou esquema equivalente já adotado. Verificar limites, erros e estados inválidos.
- Manter compatibilidade com TypeScript estrito e padrões existentes de Next.js App Router.
- Não editar ficheiros de ambiente, segredos, produção ou esquema de dados irreversível sem instrução/autorização específica.
- Não fazer chamadas a APIs externas que criem anúncios, publiquem ofertas, entreguem chaves ou processem pagamentos reais durante auditorias e testes unitários. Usar mocks/sandbox quando permitido.
- Não executar migrações destrutivas nem apagar dados existentes.
- Se não houver testes automatizados para um fluxo crítico, propor/adicionar testes focados antes da ativação em produção.
- Validar com `npx tsc --noEmit --incremental false`, `npm run lint` e `npm run build`. O build escreve em `.next` e pode precisar de acesso ao Google Fonts. Executar também `npm test`, que não contacta o Atlas. Executar apenas testes compatíveis com o isolamento dos dados e relatar as limitações.

## 7. Estado conhecido e limitações

### Lançamento direto · 27/12/2026

- **Importação realizada** com autorização em `neonkeys-staging`. De 353 anúncios do vendedor, 341 jogos importados, 11 tipos incompatíveis e um bloqueado. 117 diretos e 224 rascunhos com alertas, incluindo 212 com região por verificar. Contagens anteriores à normalização LATAM. Preservar os códigos originais. Mantiveram-se os cinco documentos prévios. IDs do lote em `.neon-keys-pilots/catalog-staging-20261227.json` fora do Git. Não reutilizar autorizações de escrita.
- Para futuras importações autorizadas, em terminal local com a aplicação em Sandbox e sem variáveis Vercel, usar `node --dns-result-order=ipv4first --conditions=react-server --env-file=.env scripts/eneba-commercial.ts import-staging --approved-metadata-only`. Consulta de metadados Seller em Production e inserção exclusiva de novos rascunhos na staging. Sem alteração dos existentes, encomendas, chaves ou permissões. Não requer callbacks, Declared Stock nem ligação a uma base comercial. O comando de importação para Production permanece separado.
- Confirmação após escrita com 341 IDs de anúncio distintos, zero divergências de identidade e preço, zero novas inserções previstas em repetição, sem chaves ou sincronização e todos inativos. `S_stock.price.amount` em EUR convertido de cêntimos para euros em `salePrice`. Não usar `onHand` na loja. A staging contém inventário sintético e nunca deve ser copiada integralmente para Production.
- **Atualização autorizada de 27/12/2026**. Em transação na staging, 208 rascunhos LATAM sem configuração receberam o preset de 20 países. Removidos apenas os avisos `verifyRegion` e `activationCountries`. Conferidos IDs, versões e documentos completos antes da confirmação e relidos após a escrita. Sem alterações de preço, aprovação, estado ou sincronização. Um LATAM já aprovado ficou fora do lote. Restam três revisões regionais, uma Europe e duas ROW. Não repetir a operação nem reutilizar a autorização.
- **Visibilidade local**. `canActivateImport` valida a origem Production, conta e UUIDs persistidos. Em desenvolvimento e Preview, rascunhos reais sem sincronização e com estado `unpublished` podem ficar visíveis após aprovação, mesmo sem credenciais comerciais no Preview. Conferir a conta se configurada. Em Production exigir correspondência da conta. Produtos sintéticos continuam bloqueados. Manter `productionSeller` para operações comerciais. Não associar a visibilidade à disponibilidade de compra.
- **Diagnóstico LEGO Batman LATAM, edição normal**. Em 27/12/2026 a referência e S_stock coincidiam em 3934 cêntimos EUR, preço local 39,34 €. Portugal 48,39 € em countryPrices. Os 53,46 € observados não constavam da lista. Confirmar a oferta com o vendedor antes de qualquer decisão. Sem ajustes de preço ou de importação.
- Steam confirmou 235 App IDs com descrição, capa e galeria. 234 com destaque. Truck Racer sem destaque adequado. A pesquisa reconhece também o sufixo Steam Key (PC). Para imagens versionadas, consultar os nomes de ficheiro da biblioteca em IStoreBrowseService/GetItems do mesmo App ID e validar a imagem na CDN. Recurso público sujeito a alterações. Os 87 títulos Steam sem correspondência exata segura e os 19 de outras plataformas continuam para revisão. Não atribuir imagens de edições distintas. Conferir os direitos antes da publicação.
- Validação com consultas administrativas reais sobre 346 produtos em 14 páginas, pesquisa, filtros de revisão e stock. Mediana de 50 ms por página nesta execução local. Exercitados em memória a pesquisa e os filtros públicos sobre os 341 rascunhos e 15 páginas com links únicos. HTTP local com o build, Shop e dois produtos ativos 200, rascunho 404 e excluído do carrinho, páginas privadas sem sessão 307. Não houve ativação de jogos para testes nem validação visual autenticada no Preview.
- Ensaio autorizado no Atlas e Stripe Test Mode com duas identidades sintéticas. O processo local restringiu a consulta do checkout aos dois documentos InventoryTest e simulou a sessão na rota de revelação. Stock insuficiente reverteu o lote. Recusa permitiu nova tentativa e cancelamento libertou a chave. Compra de duas linhas com três unidades por 500 cêntimos. Histórico e seleção My Games verificados. Revelação repetível do titular com 200 e acesso alheio com 404. Reconciliação por consulta no servidor, sem comprovação do webhook neste ensaio. Limpeza transacional confirmada dos dois produtos, quatro chaves, duas encomendas e três reservas. Os registos da Stripe permanecem no ambiente de teste.

#### Gestão local dos importados em lote · 29/12/2026

- Em `/admin/products`, selecionar linhas, a página ou todos os importados elegíveis dos resultados filtrados. A seleção guarda ID e versão entre páginas. Aplicar outra pesquisa, filtro ou ordenação reinicia a seleção. Steam e revisão regional continuam limitados à página. O total de elegíveis para seleção não garante aprovação de todos os jogos.
- `PATCH /api/admin/products/bulk` exige administrador e origem local. Aceita uma ação por pedido, filtros e até 1000 referências distintas. No servidor, reaplicar os filtros e comparar as versões em transação. Identificar os ignorados e apresentar os motivos com links para o editor. Em caso de conflito de escrita, atualizar a lista antes de repetir.
- A aprovação em lote dispensa confirmação individual quando a identidade importada, edição, DRM, associação, preço, descrição, capa e cobertura regional passam nas validações. Reutilizar o schema do editor e `commercialIssues`. LATAM, GLOBAL e países reconhecidos dispensam confirmação regional adicional. Rever ambiguidades no editor. A ativação exige aprovação prévia e admite stock zero. Desativar preserva a aprovação.
- Apenas jogos comerciais importados sem sincronização, com estado Eneba `unpublished` e sem declaração em curso. Nunca alterar preços, chaves, fila, anúncios ou configuração do canal com estas ações. Não publicar pilotos sintéticos.
- Consulta de staging apenas em leitura. Dos 341 jogos, 232 passaram na validação comercial em memória, 105 careciam de descrição e capa, três tinham a região pendente e um já estava aprovado. Não houve aprovação, ativação ou desativação real em lote. O utilizador comunicou que publicou o ficheiro de verificação na master. Aguardar confirmação do domínio pelo Lucas.

#### Configuração futura da Vercel Production e Stripe Live

1. Manter desativada a opção `STRIPE_LIVE_ENABLED`. Não configurar credenciais reais nem publicar sem autorização. Criar separadamente o ambiente comercial antes de o utilizar. Verificar índices únicos, permissões, origens HTTPS, Better Auth, OAuth, segredos de inventário e cópias de segurança. `BETTER_AUTH_URL` e `NEXT_PUBLIC_APP_URL` devem corresponder ao domínio comercial. A lista fixa de origens de desenvolvimento é excluída em Production.
2. No âmbito Production, `MONGODB_URI` Atlas SRV deve corresponder exatamente a `PRODUCTION_ATLAS_HOST` e `PRODUCTION_DATABASE`. Usar apenas inventário próprio verificado e separado da staging e das unidades alojadas na Eneba. A compra direta não exige callbacks Eneba. A aprovação de importados continua a exigir correspondência de conta e origem. Não misturar as bases nem os segredos dos canais.
3. Só após aprovação, preparar `STRIPE_LIVE_SECRET_KEY`, `STRIPE_LIVE_WEBHOOK_SECRET` e `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` da mesma conta live. Retirar do âmbito Production as variáveis de teste `STRIPE_SECRET_KEY` e `STRIPE_WEBHOOK_SECRET`. Configurar os quatro eventos do webhook já descritos no destino HTTPS comercial e verificar o domínio das carteiras. O modo real exige Vercel Production, as verificações de isolamento, `STRIPE_LIVE_ENABLED=true` e novo build. Confirmar o modo do evento e do PaymentIntent. Nenhum segredo, deployment, cron ou pagamento real foi ativado.
4. Antes da abertura, confirmar reconciliação de pagamentos e webhooks, alertas, políticas de reembolso, termos e privacidade, stock real e compra autorizada de ponta a ponta. Manter sincronização e callbacks Eneba desligados. Para interromper novas vendas com pagamentos em curso, fechar entradas de checkout preservando reconciliação e webhook até liquidar as pendências.

### Verificações locais

- **29/12/2026**. Passaram 161 testes isolados, TypeScript, ESLint e build de 33 páginas. No Chrome, tabela isolada com 341 linhas sintéticas e API simulada. Verificados seleção individual, página, seleção global, exclusão de uma linha, navegação, mudança de pesquisa, pedido e resumo dos ignorados. Falta validar a experiência autenticada em Preview e a escrita real com autorização.

- **27/12/2026**. 158 testes isolados, incluindo renderização do editor, ativação sem stock e regiões, TypeScript, ESLint e build de 32 páginas aprovados. O ensaio Stripe ocorreu em Test Mode antes de preparar o seletor de ambiente. O caminho Live só foi exercitado com SDK simulado.

- **Etapa 5.5**. 149 testes isolados aprovados, incluindo isolamento Production, autenticação, preço por canal, rascunhos, cron e piloto simulado com recuperação e reversão. TypeScript, ESLint e build de 32 páginas aprovados. Sem repetição do ensaio de inventário ou da importação piloto. Não validar vendas com base nestas simulações.

- **Etapa 5.4 (24/12/2026)**. 143 testes isolados aprovados, incluindo distinção de declaração nula, zero, positiva e resposta inválida. TypeScript, ESLint, build com acesso às fontes Google (32 páginas) e verificação do diff aprovados. O ensaio real no Atlas descrito acima é separado de `npm test`. A concorrência entre os serviços de reserva foi observada no Atlas. A comunicação com o marketplace e o fluxo ponta a ponta permanecem por validar.

- **Etapa 5.3**. Passaram 141 testes, incluindo os 116 anteriores. TypeScript, ESLint e build aprovados. Chrome com componentes isolados e dados sintéticos a 390, 820 e 1440 px, incluindo seleção dos nove importáveis e revisão regional. Cobertura isolada de callbacks, expiração de lotes, conflitos Stripe e Eneba, fila, recuperação de falhas, importação, tradução e aprovação comercial. O simulador serializa transações em memória. A concorrência real destas alterações no Atlas, a resposta externa a P_updateDeclaredStock e o ensaio obrigatório da Sandbox continuam pendentes de autorização e acesso.

- **Etapa 5.2 (22/12/2026)**. 116 testes isolados aprovados, incluindo os 94 anteriores. TypeScript, ESLint e build passaram. Chrome com componentes locais e dados sintéticos a 390, 820 e 1440 px. Pesquisa pública Steam de Dota 2 com quatro candidatos, ID correto, capa, hero, oito capturas e descrição disponíveis. Sem teste de escrita, validação de licenças ou ensaio ponta a ponta autenticado no Preview. Sem mutações Eneba, alterações na Vercel ou deployment.

- **Diagnóstico Production de 21/12**. Passaram os 86 testes anteriores e 8 novos testes sintéticos de isolamento, configuração, consulta mínima, paginação, proteção das respostas e simulação de catálogo. TypeScript, ESLint e build passaram. Sem mutations, leituras de chaves, importação, acesso ao Atlas ou deployment.

- **Etapa 5.1**. Passaram os 73 testes anteriores e 13 novos testes isolados de criação, reconciliação, repetição, validação e falhas. TypeScript, ESLint e build passaram. Os novos testes simulam a concorrência, a Eneba e o MongoDB. O diagnóstico de leitura confirmou a staging e encontrou HTTP 401 no GraphQL de Sandbox. Sem escritas no Atlas, mutations ou deployment.

- **Etapa 4.1**. Passaram os 73 testes locais (60 existentes e 13 novos), TypeScript, ESLint, build do projeto e verificação do diff. Foram medidas 14 páginas em 390, 768, 1440 e 1920 px, sem overflow horizontal da página na ronda final. Ver [relatório da Etapa 4.1](RELATORIO_ETAPA_4_1.md) para a cobertura e limites. O Chrome foi exercitado com uma cópia local de dados sintéticos e serviços simulados. A autenticação, o Payment Element, as encomendas e as respostas de chaves nessa cópia não comprovam a integração externa. O ensaio de duas contas em memória intercala os pedidos após a primeira reserva. Não simula os bloqueios do Atlas.
- **Revisão de pagamentos de 21/12/2026**. Passaram os 60 testes, TypeScript, ESLint e build. Foi necessário acesso ao Google Fonts para o build. Os oito testes adicionais cobrem recusas, resposta antiga de criação, expiração durante autorização, cancelamento incoerente, duas faltas de stock e reenvios após reatribuição, privacidade do histórico, recuperação de entrega e renderização da tabela em memória. A revelação também recusa o lote inteiro se uma reserva pertencer a outra encomenda. Sem pagamentos externos, escrita no Atlas ou deployment nesta revisão. Falta validar a interface interativa no Preview.
- **Preview comunicado pela equipa**. Uma compra em Stripe Test Mode foi concluída, o webhook devolveu HTTP 200 e o jogo apareceu em My Games. A consulta do checkout partilha a mesma rotina de entrega. O relato não identifica qual das duas vias concluiu a entrega e não comprova reenvios, revelação das chaves ou isolamento entre contas.
- **Etapa 3**. Passaram TypeScript, lint, build e os 52 testes locais. O SDK Stripe foi usado para gerar e validar assinaturas sintéticas. As chamadas à API Stripe, as coleções, as transações e a concorrência foram simuladas. Cobertura de repetição e desordem, falhas de rede e de entrega, recuperação de bloqueios, proteção de stock e acesso privado. Sem pagamentos externos, escrita no Atlas ou deployment. Não inferir garantias de concorrência real a partir da simulação.
- **Ajuste de métodos dinâmicos**. Passaram 39 testes isolados no total. Os cinco novos casos verificam a configuração dinâmica, a seleção simulada de cartão, MB WAY, Revolut Pay, Apple Pay, Google Pay e Link, o bloqueio de métodos ausentes como Pix em EUR, a autorização externa e o processamento assíncrono. Não houve pagamentos, consulta do Dashboard nem escrita no Atlas. Falta validar os métodos apresentados no navegador e a autenticação de cada fornecedor em Test Mode.
- **Etapa 2 (19/12/2026)**. Passaram 34 testes isolados, incluindo 18 novos casos de checkout. Cobrem sessão e titularidade, preços adulterados, rollback, idempotência, concorrência simulada, falhas de transporte, expiração, cancelamento e sucesso tardio. O schema de encomendas foi validado em memória. TypeScript, lint e build passaram. Sem escrita no Atlas nem chamadas ao serviço de pagamentos. Falta validar os índices no Atlas, o Payment Element no navegador, 3D Secure e os estados reais em Test Mode.
- Na Etapa 0, TypeScript, ESLint e build passaram. Os testes de configuração com valores sintéticos não abriram ligações. Não foram executados testes com escrita no Atlas, vendas, pagamentos ou callbacks reais.
- A auditoria inicial exercitou em memória a encriptação, o controlo administrativo e a validação de regiões. A autenticação real continua por validar.
- **Etapa 1 (19/12/2026)**. TypeScript, lint e build passaram. Os 16 testes de `npm test` usam armazenamento em memória e simulações de rotas. Incluem prazos, repetição, conflitos, libertação, erro pós-commit, isolamento por produto, contratos Eneba e proteção do cron.
- O Atlas de staging não tinha a coleção `inventoryreservations`. Com autorização foi criada apenas essa coleção com os três índices do modelo, além do índice MongoDB `_id`. Confirmou-se o índice único `source + referenceId`. Manter estes índices.
- Uma execução autorizada de `scripts/testInventory.ts` em staging passou. Foram verificados rollback sem stock, reservas duplicadas concorrentes, cancelamentos repetidos, recuperação simultânea, recusa de entrega tardia, disputa dos dois canais pelo mesmo stock sintético, entrega contra cancelamento e releitura idempotente. A limpeza transacional foi confirmada. Nenhuma chamada à Eneba ou Stripe.
- O ensaio real não faz parte de `npm test`. Para cada nova execução pedir autorização explícita antes de usar `node --conditions=react-server --env-file=.env scripts/testInventory.ts --approved-staging-write` (Node 26 usado nesta etapa). O script exige o índice único, usa um produto de tipo `InventoryTest` com nome `[TEST]` fora do catálogo público, duas chaves sintéticas e referências exclusivas. Pode aparecer brevemente no painel. Se houver interrupção, verificar o identificador impresso antes de qualquer limpeza e obter autorização. Nunca usar filtros globais ou produtos pré-existentes.
- `scripts/testMongoTransaction.ts` foi convertido numa sonda opcional de leitura snapshot. `scripts/diagnose-eneba.ts` foi substituído na Etapa 5.1 por um diagnóstico de leitura. Faltam testar o futuro agendamento real, o volume de vários lotes, falhas de infraestrutura e as integrações externas.

### Implementação observada e pendências

- **Autenticação**. Better Auth suporta email e Google no código. As rotas administrativas inspecionadas verificam `getAdminAccess()`. Rever as origens por ambiente. A edição de conta e a recuperação de palavra-passe não estão implementadas. O formulário de contacto está inativo.
- **Loja**. Catálogo e carrinho existem. A disponibilidade é uma fotografia do stock e pode mudar até à reserva. O catálogo inclui fornecedores, mas as reservas atuais exigem produtos manuais ativos.
- **Inventário**. Reutilizar `src/lib/inventory/encryption.ts` para AES-256-GCM e deduplicação por HMAC. `src/lib/crypto.ts` usa outro formato. Não misturar nem migrar os formatos automaticamente. A expiração é transacional. O agendamento de produção ainda não está ativo. Validar em Preview o cadastro e a reposição transacionais com duplicados, mediante autorização.
- **Compras**. Checkout com métodos dinâmicos em Test Mode e EUR. Cupões desativados. Webhooks e entrega transacional implementados. O histórico usa as encomendas da conta em EUR, com detalhes de todas as linhas. My Games permite consultar as compras entregues e revelar chaves a pedido, sem redesign.
- **Eneba**. Consulta e reconciliação de anúncios implementadas localmente em `src/lib/eneba/stock.ts`, `reconcile.ts` e `syncNewProduct.ts`. A confirmação na Sandbox está bloqueada por HTTP 401. A fila está implementada e o processamento continua desativado.
- **Declared Stock**. O callback exige Bearer e âmbito de ambiente e conta, com configuração comercial explícita em Production. RESERVE exige associação confirmada (`published`), aceita vários anúncios e usa três dias úteis. O registo efetivo, os reenvios, a reconciliação de CANCEL e a entrega real continuam por validar.

### Evidências de testes/conversas anteriores (podem estar desatualizadas)

- Build Next.js chegou a passar após remoção de mocks e código legado.
- Staging Vercel na branch `testes` chegou a funcionar com MongoDB Atlas e Google OAuth.
- Acesso ao painel administrativo foi corrigido após novo deploy; `ADMIN_USER_IDS` suporta múltiplos IDs.
- Cadastro de produtos e de chaves funcionou no staging, com persistência no Atlas.
- Inventário com reserva/entrega/liberação teve testes de concorrência/idempotência que passaram numa etapa anterior; verificar cobertura e código atual.
- Cliente OAuth Eneba Sandbox autenticou e `S_products` devolveu candidatos (incluindo *Half Life 3*).
- Frontend administrativo já pesquisou candidatos, comparou nome/DRM/região e apresentou confirmação em casos regionais ambíguos.
- O backend detectou corretamente um produto Eneba `DLC` incompatível com o `Game` local.

### **Não demonstrado como concluído**

- `S_createAuction` efetivamente concluído e validado por `A_action`.
- Registo público e funcionamento real dos callbacks Eneba.
- Sincronização de `declaredStock` após compras/adição/cancelamento.
- Em Preview, reenvios reais de webhooks, concorrência, recusas, métodos assíncronos, cancelamentos junto ao prazo e carrinhos com várias unidades ou stock insuficiente.
- Verificação no navegador do histórico e da revelação privada em *My Games* com duas contas.
- Termos de serviço e privacidade. As ligações `/terms` e `/privacy` aguardam páginas com conteúdo aprovado. Rever antes de abrir o registo e a compra ao público.
- Testes end-to-end integrados, hardening, prontidão de produção.

**Não transformar código existente em “funcionalidade verificada” sem executá-lo e observar o resultado.**

## 8. Como trabalhar neste repositório

1. **Antes de alterar:** ler este ficheiro, inspecionar os ficheiros reais relacionados e descrever brevemente a abordagem e os riscos.
2. **Implementar por módulo completo:** incluir schema/model, service, rota, UI e testes quando necessário; reutilizar serviços de inventário em vez de duplicar lógica.
3. **Preservar comportamentos existentes:** não reescrever arquivos inteiros nem renomear caminhos por preferência estética quando uma alteração localizada é suficiente.
4. **Não inventar contratos externos:** consultar a documentação oficial atual da Eneba/Stripe antes de implementar operações sensíveis; distinguir contratos confirmados de hipóteses.
5. **Evitar regressões:** executar verificações pertinentes e apresentar resultados e limitações.
6. **Reportar ao terminar:** ficheiros alterados, razão das alterações, comandos/testes executados, resultados, riscos e próximos passos.
7. **Git:** trabalhar na branch de desenvolvimento adequada; não fazer merge/push para `master`, publicar em produção ou efetuar operações reais sem autorização explícita.
8. **Discussão arquitetural:** decisões de negócio e alterações significativas de arquitetura devem ser submetidas ao utilizador para decisão antes da implementação.
9. **Comunicação:** responder em português; manter nomes de identificadores, rotas e contratos de API conforme o código. Explicar claramente o que foi verificado e o que falta testar.

## 9. Próxima etapa

Priorizar o lançamento direto. O registo de callbacks e a ativação do Declared Stock ficam suspensos até o Lucas verificar o domínio. A importação de metadados é independente. Não expandir o painel nem alterar regiões para este fim. Não reutilizar o piloto de staging como inventário comercial.

Desenvolver incrementalmente sobre a arquitetura existente. Validar o fluxo de teste com autorização, incluindo reenvios, falhas, acesso por duas contas e recuperação de chaves. Confirmar stock, preços, ativação, compras com várias unidades, histórico e My Games no Preview. Resolver o acesso GraphQL da Sandbox e verificar os dois anúncios em leitura antes de autorizar o ensaio de Declared Stock. Rever reembolsos, disputas e separação da produção antes de ativar vendas.
