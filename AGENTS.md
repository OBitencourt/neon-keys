# AGENTS.md — Neon Keys

> Guia de trabalho para agentes de programação (incluindo Codex no VS Code).
> **Revisão de 21/12/2026** · Etapa 4.1 de stock e experiência de compra na branch `testes`. Distinguir resultados locais, inspeção de código e integrações por validar. Confirmar caminhos, implementações, comandos e contratos reais antes de alterar código.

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
- **Marketplace externo:** Eneba GraphQL, inicialmente Sandbox; modelo *Declared Stock*.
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
| `src/components/admin/productsAdminClient.tsx` | Criação, reposição e interação com a Eneba |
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
- `POST /api/cart/availability` recebe apenas uma lista `ids` de 1 a 20 ObjectIds distintos. Faz uma leitura de jogos manuais ativos e uma agregação das chaves elegíveis quando há produtos. Resposta sem cache com os dados públicos necessários. Uma linha ausente indica indisponibilidade, sem revelar dados de produtos inativos. Uma falha de consulta bloqueia novas compras até nova validação. A consulta não reserva, não reconcilia pagamentos e não liberta stock.
- Limitar a soma de adições a dez unidades por produto e ao stock apresentado. O carrinho não garante o preço nem a disponibilidade. Revalidar também ao recuperar o foco. Mostrar problemas junto à linha, sem alterar silenciosamente as quantidades pedidas. BUY NOW adiciona a quantidade ao carrinho atual e abre o checkout com todas as linhas.
- Após um erro de criação com `noOrder`, atualizar a disponibilidade do lote antes de permitir outra tentativa. A reserva transacional e os preços do servidor continuam a decidir a compra. O checkout pode retomar uma tentativa identificada pelo servidor mesmo quando esta já reservou a última unidade. Só limpar um carrinho com a mesma composição após `completed` confirmado pelo servidor. Não limpar em processamento ou entrega pendente.
- A Shop aceita `q`, `genre`, `platform` e `sort=discount`. Os filtros usam o catálogo e valores EUR. Não adicionar números de vendas, popularidade ou avaliações fictícios.
- O cadastro e o lote inicial usam a mesma transação. Produtos novos sem chaves ficam inativos. A reposição de chaves é transacional e nunca muda a ativação. Ativar explicitamente no editor. Preservar o índice único de fingerprint e a encriptação existente. Uma edição sem transição para ativo pode ocorrer com stock zero.

### Expiração, entrega e recuperação de reservas sem `paymentOrderId`

- A identidade é o par único `source + referenceId`. Usar uma referência estável por linha de encomenda. Repetir a mesma referência com produto ou quantidade diferentes é um conflito. Não reutilizar uma referência libertada nem renovar o seu prazo através de um reenvio.
- O chamador fornece `expiresAt` absoluto. A Eneba mantém os sete dias provisórios da Sandbox. Quando o relógio do servidor atinge ou ultrapassa o prazo na decisão transacional, a reserva passa a `released` com `releaseReason: expired`. Um cancelamento anterior ao prazo usa `cancelled`. Reservas antigas sem motivo continuam legíveis. Não apagar reservas por TTL.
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

- Utilizar **Payment Intents com Payment Element integrado em `/checkout`**, exclusivamente em **Test Mode**. Sem Checkout Sessions. Configurar `STRIPE_SECRET_KEY` apenas no servidor e `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` durante o build, ambas da mesma conta de teste. Voltar a fazer o build após alterar a chave pública. O backend recusa chaves ausentes ou live. Não guardar cartões, segredos Stripe ou chaves de jogos nas encomendas novas, no armazenamento do navegador ou nos logs.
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

- `POST /api/stripe/webhook` usa Node.js e `stripe.webhooks.constructEvent` com os bytes originais, o cabeçalho `Stripe-Signature` e `STRIPE_WEBHOOK_SECRET`. Não requer sessão Better Auth. Assinatura ausente, inválida ou expirada e eventos live são recusados com 400. Configuração incompleta ou falha recuperável devolve 503. Para eventos válidos irrelevantes e pagamentos alheios à loja, reconhecer com 200 sem entregar. Nunca registar o corpo, credenciais, detalhes do cliente ou chaves.
- Usar eventos **snapshot** da conta de teste para `payment_intent.succeeded`, `payment_intent.processing`, `payment_intent.payment_failed` e `payment_intent.canceled`. O evento identifica uma referência já persistida. Não associar uma encomenda por metadata. Se a associação ainda estiver em curso, pedir reenvio. Para alterações comerciais, consultar o PaymentIntent atual com o SDK, confirmar Test Mode, identificador, `metadata.orderId`, EUR, montante e soma das linhas. Em `succeeded` exigir também `amount_received` igual ao total. Um pagamento sem sucesso com montante recebido diferente de zero requer reconciliação e não permite libertação.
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

## 5. Produtos e regiões

Campos do modelo `Product` incluem: `slug`, `name`, `description`, imagens, `platform`, `genre`, `region`, `regionPreset`, `includedCountries`, `excludedCountries`, `allowedCountries`, `type`, `salePrice`, `originalPrice`, `status`, `source`, `steamAppId` e subdocumento `eneba`.

O subdocumento `eneba` contém `productId`, `auctionId`, `actionId`, `syncEnabled`, `status` e `lastSyncedAt`. O enum admite `unpublished`, `pending`, `creating`, `published`, `failed` e `needs_review`. A existência de um estado não demonstra que haja uma transição implementada.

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

### Verificações locais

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
- `scripts/testMongoTransaction.ts` foi convertido numa sonda opcional de leitura snapshot. `scripts/diagnose-eneba.ts` continua comentado. Faltam testar o futuro agendamento real, o volume de vários lotes, falhas de infraestrutura e as integrações externas.

### Implementação observada e pendências

- **Autenticação**. Better Auth suporta email e Google no código. As rotas administrativas inspecionadas verificam `getAdminAccess()`. Rever as origens por ambiente. A edição de conta e a recuperação de palavra-passe não estão implementadas. O formulário de contacto está inativo.
- **Loja**. Catálogo e carrinho existem. A disponibilidade é uma fotografia do stock e pode mudar até à reserva. O catálogo inclui fornecedores, mas as reservas atuais exigem produtos manuais ativos.
- **Inventário**. Reutilizar `src/lib/inventory/encryption.ts` para AES-256-GCM e deduplicação por HMAC. `src/lib/crypto.ts` usa outro formato. Não misturar nem migrar os formatos automaticamente. A expiração é transacional. O agendamento de produção ainda não está ativo. Validar em Preview o cadastro e a reposição transacionais com duplicados, mediante autorização.
- **Compras**. Checkout com métodos dinâmicos em Test Mode e EUR. Cupões desativados. Webhooks e entrega transacional implementados. O histórico usa as encomendas da conta em EUR, com detalhes de todas as linhas. My Games permite consultar as compras entregues e revelar chaves a pedido, sem redesign.
- **Eneba**. Pesquisa automática, seleção, revalidação e início de anúncio desativado estão no código. Falta consultar `A_action`, recuperar operações ambíguas e sincronizar stock. O formulário ainda pode enviar um ID vazio em vez de `null`. A reposição não devolve os campos esperados para sincronização. A correspondência de várias regiões pode ser permissiva.
- **Declared Stock**. O callback aceita apenas um anúncio em RESERVE e usa sete dias provisórios. O registo efetivo, os reenvios, a reconciliação de CANCEL e a entrega real continuam por validar.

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

Desenvolver incrementalmente sobre a arquitetura existente. Validar o fluxo de teste com autorização, incluindo reenvios, falhas, acesso por duas contas e recuperação de chaves. Confirmar stock, preços, ativação, compras com várias unidades, histórico e My Games no Preview antes de retomar Declared Stock. Rever reembolsos, disputas e separação da produção antes de ativar vendas.
