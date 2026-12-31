# Inventário partilhado em desenvolvimento

## Leitura de Production na Vercel

Depois de publicar a versão completa, iniciar sessão de administrador em [www.neon-keys.com/admin](https://www.neon-keys.com/admin) e abrir [diagnóstico de Rustler](https://www.neon-keys.com/api/admin/eneba/test?auctionId=70a72fe2-1ef6-11f1-be18-3eccd533dabb) no mesmo navegador. Usar o ID do anúncio Eneba. Não é preciso usar o botão de sincronização, a consola ou um token de Preview.

- Exigir `success: true`, `completed` com oauth, graphql, listings e auction, `listings.sampled` entre 1 e 25 e `auction.id` igual ao pedido. `more` refere-se à paginação. A consulta individual é independente da primeira página. `declaredStock: null` difere de zero. Não inferir ativação da conta nem autorizar vendas a partir deste teste.
- Um JSON com `catalog` e `searches` é o diagnóstico antigo. 403 local indica sessão sem acesso. 404 na nova sonda indica ambiente incorreto. 400 indica parâmetros inválidos. Em 502, verificar `completed`, `step`, `http`, `outcome` e `evidence`. Só `ip-denied` indica uma mensagem explícita de IP. A sonda não devolve corpos remotos ou tokens.
- Se a Eneba responder 403 no GraphQL, enviar ao suporte a hora UTC em `upstream.at` e os identificadores disponíveis em `upstream.cfRay` e `upstream.requestId`. Pedir o IP observado e a regra aplicada. `reportedIp` só aparece preenchido se identificado no corpo da recusa. Uma menção à lista de IPs, isoladamente, é inconclusiva.
- Opcionalmente, acrescentar `&egress=1` ao URL. Só nesse 403 a função mede a saída com um GET separado ao [ipify](https://www.ipify.org/), sem cookies nem credenciais. `sampledEgressIp` é uma amostra para outro destino e pode variar. Nunca a adicionar automaticamente à lista da Eneba.
- Reutiliza a sessão administrativa e a configuração Production existente. Não requer sincronização, cron, Stripe, alteração dos callbacks ou variáveis novas. Nunca simular Vercel Production em desenvolvimento.

## Preparação local

Node 26, dependências do projeto e Docker Desktop. Este computador já tem o contentor `neonkeys` com MongoDB 7, replica set `rs0` e ligação limitada ao loopback. Não reinicializar o replica set nem remover volumes. Noutro computador confirmar primeiro que o destino é dedicado a testes. A aplicação só aceita a URI local exata de `src/lib/databaseScope.ts`, com `directConnection=true`. Não expor a porta 27017.

```powershell
docker desktop start
docker start neonkeys
docker exec neonkeys mongosh --quiet --eval "const h=db.hello();printjson({set:h.setName,primary:h.isWritablePrimary})"
# Apenas se ainda não existir .env.development.local
npm.cmd run local:init
node --env-file=.env.development.local scripts/testMongoTransaction.ts
```

Esperar por `rs0` e `primary: true`. O último comando só lê um snapshot. A configuração gerada é ignorada pelo Git e não substitui ficheiros existentes. Guardar os segredos locais enquanto existirem chaves de teste. Remover substituições do terminal. As variáveis do processo têm precedência sobre as de desenvolvimento. Não usar a URI do Atlas. Nunca copiar tokens ou ficheiros de verificação comerciais.

O modo inicial usa uma conta fictícia `local-only` sem OAuth, um Bearer exclusivo, callbacks locais ativos e criação de anúncios, sincronização externa e Live desligados. Os dois valores Stripe `STRIPE_SECRET_KEY` e `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` devem ser de teste da mesma conta. Podem ser herdados de `.env` ou definidos em `.env.development.local`. O segredo de webhook gerado só serve para simulações locais.

### Escritas autorizadas exclusivamente no Docker

```powershell
npm.cmd run local:seed
npm.cmd run local:race
npm.cmd run local:dev
```

- A preparação inicializa os índices dos modelos e cria [TEST] Shared com seis unidades e [TEST] Extra com duas, a 1 EUR. A compra direta e os callbacks simulados usam Shared. A associação é fictícia e exclusiva da conta local. Repetir a preparação não repõe unidades nem muda preços.
- A disputa usa um InventoryTest temporário separado. Executa as transações de checkout e Eneba sobre a última chave, exige conflito de escrita, verifica rollback e testa repetição, cancelamento e recuperação da fila com transporte simulado. Limpa apenas os documentos do ensaio com filtros por identificador. Se falhar, consultar o diário ignorado em `.neon-keys-pilots`. Nunca limpar coleções inteiras.
- Abrir [loja local](http://127.0.0.1:3100/shop) e criar uma conta de teste em `/signup`. Para acesso ao painel, usar apenas o ID dessa conta local em `ADMIN_USER_IDS` e reiniciar. Consultar o ID com o comando abaixo após criar o utilizador com esse email.

```powershell
docker exec neonkeys mongosh --quiet neonkeys-local --eval "print(db.user.findOne({email:'admin@example.invalid'},{_id:1})?._id)"
```

### Stripe Test Mode

Usar a [Stripe CLI](https://docs.stripe.com/stripe-cli/use-cli) autenticada no ambiente de teste correto. O listener pode receber eventos alheios à loja. Não partilhar a saída.

```powershell
stripe login
stripe listen --events payment_intent.succeeded,payment_intent.processing,payment_intent.payment_failed,payment_intent.canceled --forward-to http://127.0.0.1:3100/api/stripe/webhook
```

Substituir apenas `STRIPE_WEBHOOK_SECRET` em `.env.development.local` pelo segredo desse listener e reiniciar `local:dev`. Manter o listener aberto. Usar os [métodos de teste](https://docs.stripe.com/testing) e nunca `--live`. Verificar o 200 no listener e a encomenda. A página de retorno também pode reconciliar o pagamento, pelo que My Games por si só não comprova o webhook.

### Sequência sem API Eneba

Com a aplicação em execução, observar as quantidades no painel local e manter o jogo Shared ativo. Não usar chaves reais.

| Ensaio | Operação e resultado esperado |
| --- | --- |
| Cadastro | Adicionar uma chave fictícia única com prefixo TEST-LOCAL- no painel. O disponível sobe uma vez e repetir a mesma chave falha. |
| Reserva e cancelamento | Noutro terminal, executar `npm.cmd run local:callbacks`. Repete RESERVE e CANCEL com o mesmo pedido. O saldo final deve ser igual ao inicial. |
| Compra simulada Eneba | `npm.cmd run local:callbacks -- --provide` consome uma unidade. Repete PROVIDE, compara sem imprimir as chaves e envia CANCEL tardio. O saldo não deve subir. |
| Compra Stripe | Comprar duas unidades Shared e uma Extra. Confirmar uma encomenda paga, redução de duas e uma unidades, histórico e revelação apenas pelo titular em My Games. |
| Recusa | Usar cartão de recusa de teste. Nenhuma entrega. A reserva pode persistir para nova tentativa. Cancelar e confirmar reposição só após o PaymentIntent estar cancelado. |
| Repetições e falhas | `npm.cmd test` exercita eventos assinados repetidos e fora de ordem, recusa de assinaturas inválidas, entrega idempotente e recuperação. `local:race` testa a fila com timeout, resposta perdida e concessão expirada. Estes ensaios não reenviam eventos externos. |
| Esgotamento | Consumir apenas as unidades restantes com compras de teste ou PROVIDE. Confirmar OUT OF STOCK e bloqueio no carrinho. Repor apenas unidades fictícias novas. |

### Entrada HTTPS opcional

Os [Quick Tunnels](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/) permitem um endereço temporário sem conta. O endereço muda ao reiniciar. O fornecedor do túnel transporta dados de teste, incluindo o Bearer e respostas de provisão. Usar apenas segredos descartáveis e chaves fictícias. O suporte da Eneba ao domínio temporário não está confirmado.

1. Obter o ficheiro exclusivo de verificação da **Sandbox**. Guardá-lo em `.neon-keys-pilots/sandbox-verification.txt` na raiz do projeto, criando a pasta se necessário. Nunca substituir o ficheiro de Production em `public`.
2. Em terminais separados, com `local:dev` ativo e `cloudflared` disponível, executar os comandos abaixo. Não apontar o túnel a 3100. O processo em 3101 aceita apenas o GET do ficheiro de teste, se presente, e o POST autenticado da Eneba. Não encaminha pedidos para Stripe, MongoDB, páginas ou painel.

```powershell
npm.cmd run local:relay
cloudflared tunnel --url http://127.0.0.1:3101
```

3. Confirmar a URL temporária e o ficheiro com o responsável. A [Eneba exige HTTPS e validação de domínio](https://api.eneba.com/documentation/api-reference/mutation/p-register-callback/). Se a Sandbox não fornecer verificação separada ou não aceitar o endereço, parar antes de registar. Não mudar o domínio comercial.
4. Encerrar o túnel e a entrada após o ensaio. Antes de abandonar um domínio registado, tratar a remoção dos callbacks Sandbox com autorização e rodar o token local. Não deixar a Eneba a enviar pedidos para um domínio abandonado. Um novo endereço não substitui automaticamente o anterior.

### Quando a Sandbox estiver disponível

Esta fase exige nova autorização para operações externas. Parar primeiro as simulações locais. Em `.env.development.local`, substituir o ID fictício e o segredo vazio pelo par Sandbox, manter o Client ID oficial ou vazio e usar um Bearer novo e exclusivo. Reiniciar os processos. Manter a sincronização desligada. As associações fictícias de Shared não pertencem a esta conta. Para o teste integrado, usar um único jogo local associado à Sandbox nos dois canais.

1. Confirmar a propriedade do túnel. Apenas após aprovação para registar, usar o comando abaixo com a origem real, sem barra final. O operador compara o ficheiro, consulta P_apiCallbacks e recusa um destino divergente. Regista apenas os tipos ausentes e relê os três. Não executa ativação.

```powershell
node --conditions=react-server --env-file=.env.development.local scripts/local-inventory.mjs register https://SUBSTITUIR.trycloudflare.com --confirm-sandbox
```

2. Reconciliar anúncios Sandbox antigos pela API antes de criar outro. Não recriar nem associar por semelhança. Se necessário e autorizado, cadastrar um jogo manual com o nome real do catálogo Sandbox, descrição [TEST], preço EUR e chaves fictícias. Só durante a criação aprovada permitir `ENEBA_ALLOW_SANDBOX_CREATION=true`. Desativar a opção de seguida. Exigir A_action e S_stock por ID, anúncio inativo, mesma conta, preço, produto e declaração não nula. Confirmar associação publicada antes dos callbacks.
3. Seguir o [procedimento oficial](https://api.eneba.com/documentation/guide/testing-declared-stock-in-sandbox/) com P_triggerCallback de reserva e provisão no mesmo orderId, quantidade 1 e montante em cêntimos igual ao preço do jogo. Confirmar P_declaredStockResult sem imprimir respostas com chaves. A repetição da provisão não deve consumir outra unidade. Testar cancelamento com outro pedido se suportado pelo simulador.
4. Repetir a compra Stripe com o mesmo produto associado. Após cada operação, conferir o disponível local e a declaração remota. Só após autorização para escrita e com um único anúncio elegível, executar a fila no processo abaixo. O lote pode tratar até cinco anúncios. Não somar onHand. Em falha aguardar a próxima tentativa e reler S_stock antes de repetir. A fila não corre automaticamente.

```powershell
$env:ENEBA_STOCK_SYNC_ENABLED = "true"
try {
  node --conditions=react-server --env-file=.env.development.local scripts/sync-declared-stock.ts --sandbox
} finally {
  Remove-Item Env:ENEBA_STOCK_SYNC_ENABLED
}
```

5. Com uma unidade disponível, iniciar o checkout e a reserva Sandbox em simultâneo. Só uma reserva pode vencer. Repetir o callback vencedor ou reconciliar o mesmo pagamento, confirmar uma entrega e declaração zero. Se a compra for cancelada antes da entrega, confirmar a libertação uma única vez. Não ativar Production no fim deste procedimento.
