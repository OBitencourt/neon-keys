# Eneba Production — diagnóstico de leitura e proposta de migração

## Etapa 5.3 · Duas simulações do catálogo em 22/12/2026

O comando local autorizado `node --dns-result-order=ipv4first scripts/diagnose-eneba-production.mjs --catalog-only` usa OAuth, um teste de conectividade, introspeção e S_stock paginado. Lê apenas uma projeção de produtos na staging. Não consulta unidades, encomendas nem callbacks. Não reutilizar esta autorização para novas leituras. Os resultados agrupados excluem identificadores e títulos comerciais.

As duas execuções devolveram HTTP 200 para OAuth e GraphQL, 348 anúncios para 348 produtos, 337 GAME, 11 tipos incompatíveis, 379 onHand, 23 onHold, 3 742 unitsSold e nenhuma declaração. Dois produtos no destino e zero associações verificadas. Os contadores variaram face à Etapa 5.2. Não extrapolar agora as 338 unidades candidatas medidas nessa data.

| Combinação exclusiva no conjunto em revisão | Produtos |
| --- | ---: |
| LATAM, verificar região | 179 |
| LATAM, verificar região, unidades retidas | 14 |
| LATAM, verificar região, anúncio e visibilidade | 12 |
| Europe, verificar região | 1 |
| ROW, verificar região | 2 |
| Global, anúncio e visibilidade | 11 |
| Estados Unidos, anúncio e visibilidade | 1 |
| Total | 220 |

Há 208 revisões regionais, incluindo 12 que também exigem verificar o anúncio. Os 24 casos de estado e visibilidade têm ambos os códigos. A retenção é informativa. Das 216 marcas regionais no catálogo inteiro, oito pertencem a tipos incompatíveis. Não somar motivos independentes.

Antes e depois, 117 candidatos diretos, 220 em revisão e 11 incompatíveis. As equivalências nominais confirmadas não mudam as classificações observadas. Agora 219 dos 220 admitem rascunho inativo e um fica bloqueado. Em conjunto com os elegíveis são 336 candidatos a metadados. O painel continua estritamente sintético.

### Como confirmar uma região

O tipo [S_ProductRegion](https://api.eneba.com/documentation/api-reference/types/s-product-region/) e a introspeção desta conta apenas fornecem nome e código. O [guia de ativação](https://www.eneba.com/hi/support/article/product-key-activation-country) descreve LATAM como América Latina e alerta para exceções mesmo em GLOBAL. Os 20 países de LATAM em `src/config/regions.ts` são um preset local. O nome não comprova a lista, cobertura nem exclusões.

Por edição e DRM, consultar as restrições de ativação e o aviso do produto, confirmar com o fornecedor do lote e pedir à Eneba uma lista ISO oficial quando incompleta. Não extrapolar da localização de uma única consulta. Preservar todas as exceções. Só agrupar produtos depois de comprovar a mesma lista efetiva por produto. Europe não define os países da UE. ROW não implica cobertura mundial.

### Condições para um piloto comercial

Manter vendas externas bloqueadas até recuperar a Sandbox, reconciliar as associações históricas e concluir o [ensaio obrigatório](https://api.eneba.com/documentation/guide/testing-declared-stock-in-sandbox/). O processador e os callbacks desta etapa recusam Production. A passagem a Production exige revisão de código, base separada, conta verificada, segredos próprios, limites, alertas, agendamento e aprovação específica. O procedimento por anúncio, quarentena e recuperação está descrito em **Estratégia recomendada** abaixo. Não usar os 336 candidatos a metadados como inventário. Nenhuma operação de migração foi implementada.

## Resultado observado em 22/12/2026 · Etapa 5.2

Na execução local autorizada com preferência IPv4, OAuth e GraphQL devolveram HTTP 200. A causa do 403 anterior permanece por demonstrar. A Sandbox repetiu HTTP 401 no GraphQL com a mesma preferência. Mantêm-se os dois vínculos históricos por reconciliar. Não executar mutações para diagnosticar permissões.

| Leitura de Production | Observação |
| --- | --- |
| S_stock do vendedor | 348 anúncios para 348 produtos, todos em EUR. 337 GAME, 8 DLC, 2 GIFTCARD e 1 GAME_POINTS |
| Estado | 323 ACTIVE, 24 INACTIVE, 1 BLOCKED, nenhum com Declared Stock |
| Quantidades externas | 380 onHand, 23 onHold, 3 741 unitsSold. Contadores distintos, sem deduzir automaticamente retenções |
| DRM | 325 Steam, 12 Xbox, 4 Uplay, 4 GOG, 1 Riot Games, 1 GIANTS Software, 1 Windows Store |
| Regiões | 212 LATAM, 119 GLOBAL, 7 Brazil, 2 Turkey, 2 Europe, 2 ROW e uma de cada entre Poland, United Kingdom, United States e Argentina |
| S_product e S_products | Leituras bem-sucedidas. O schema inclui nome, slug, DRM, tipo, regiões, idiomas e isSellable. Entre os campos pesquisados não se confirmaram imagens, descrição, edição ou plataforma separada |
| P_apiCallbacks | A resposta a `P_apiCallbacks { type }` continha uma lista válida com zero entradas. O objeto vazio anterior era uma agregação de tipos. Resposta ausente ou malformada invalida o diagnóstico. Não prova o estado de outra conta ou ambiente |
| Destino | Dois documentos em staging, zero associações Production verificadas. Simulação com 117 novos rascunhos, 220 revisões e 11 tipos incompatíveis. Nenhum produto importado |

### Triagem de unidades antes de escolher um anúncio

A consulta paginada [S_keys](https://api.eneba.com/documentation/api-reference/query/s-keys/) filtrou ACTIVE nos 122 anúncios com onHand positivo. Apenas ID, estado, formato e deletable. A amostra anterior de cinco SOLD fica substituída para esta análise. Não houve consulta de valores nem exportação de identificadores.

| Critério cumulativo | Unidades |
| --- | ---: |
| ACTIVE distintas nos 122 anúncios | 358 |
| TEXT e deletable verdadeiro | 358 |
| Em anúncios sem retenções | 352 |
| Todas as unidades do anúncio satisfazem as condições, total igual a onHand, GAME vendável, ativo, habilitado, visível, sem bloqueio ou declaração | 338 em 96 anúncios |

Foram observadas zero ACTIVE não removíveis e zero de outros formatos neste recorte. Em 19 anúncios a contagem ACTIVE divergiu de onHand. A diferença agregada de 22 não coincide com as 23 retenções. As consultas não constituem uma leitura transacional. Não inferir a identidade de uma retenção nem a composição exata dos restantes estados. Nunca migrar vendas, retenções, reportes ou resultados incertos. As 338 candidatas ainda exigem verificação de direitos, edição, território, permissões e reconciliação individual. Não equivalem a stock disponível ou ao conjunto de 117 rascunhos.

## Histórico de 21/12/2026

A aplicação permanece na Sandbox. A configuração Production da máquina coincidiu com o separador Production do [guia oficial](https://api.eneba.com/documentation/guide/getting-started/), incluindo Client ID, OAuth e GraphQL. A configuração da Sandbox é distinta. O Git ignora `.env*`. Não colocar credenciais em scripts, argumentos, relatórios ou capturas do terminal.

O script independente aceitou a resposta OAuth com HTTP 200, tipo Bearer e validade declarada positiva. O pedido mínimo `query { __typename }` recebeu HTTP 403. Uma segunda sonda restrita confirmou 403 com HTML e um indicador textual de política de IP. Verificar a origem de saída autorizada com o proprietário e, se preciso, com o suporte da Eneba. Não foi possível atribuir o bloqueio a uma camada específica. A [FAQ](https://api.eneba.com/documentation/faq/cannot-use-api-throws-401-403-or-404/) também refere expiração como possível causa de 403. O token tinha acabado de ser emitido. Na Sandbox a observação anterior foi OAuth 200 e GraphQL 401. Não inferir uma causa comum.

**Na execução de 21/12 o inventário ficou por medir.** Sem leituras de anúncios, chaves, callbacks, catálogo ou schema após a recusa. Permanecem desconhecidos o número de anúncios, produtos únicos, tipos, plataformas, saldos, reservas, estados, permissões Seller e disponibilidade de `isSellable`. Nenhuma consulta ao Atlas. Nenhuma operação comercial ou alteração de configuração.

## Como repetir em local autorizado

Usar Node 26 e confirmar primeiro que a rede de saída é autorizada. Não desbloquear intervalos de IP indiscriminadamente. Não modificar Vercel nem ligar estas credenciais ao cliente web. Cada linha é um modo independente. Usar a sonda isolada só para investigar conectividade. A leitura completa já inclui essa verificação.

```sh
node scripts/diagnose-eneba-production.mjs --check-config
node scripts/diagnose-eneba-production.mjs --probe
node --dns-result-order=ipv4first scripts/diagnose-eneba-production.mjs --read-only
```

O script lê a configuração local, recusa execução em CI/Vercel, confere os destinos oficiais, exclui redirecionamentos e só permite documentos de consulta fixos. Não grava respostas, tokens, IDs ou chaves. A saída é agregada. Após sucesso da sonda, consulta nomes de campos por introspeção. Lê até 100 páginas de 25 anúncios, sequencialmente. Se `complete` for falso, não tratar totais como definitivos. As páginas de uma loja ativa podem refletir momentos diferentes. Validar de novo antes de qualquer piloto. Interromper perante erros HTTP, sem repetição automática.

O catálogo é sondado uma única vez com limite de um item. Testar `isSellable` em [S_product](https://api.eneba.com/documentation/api-reference/query/s-product/) quando o schema o permitir. Consultar apenas tipos em [P_apiCallbacks](https://api.eneba.com/documentation/api-reference/query/p-api-callbacks/). Não consultar resultados de pedidos reais. [P_declaredStockResult](https://api.eneba.com/documentation/api-reference/query/p-declared-stock-result/) exige uma referência de encomenda aplicável e pode expor conteúdo de respostas. A consulta ACTIVE de `scripts/eneba-active-keys.mjs` agrupa até oito anúncios por pedido, com 25 unidades por página e limite de 150 pedidos. Exigir também `keys.complete`, `callbacks.valid`, resultado de destino e saída sem erro. Para comparar, o CLI lê uma projeção de produtos com o driver MongoDB em neonkeys-staging, sem escrever ou carregar modelos.

## O que a documentação permite concluir

| Origem | Interpretação |
| --- | --- |
| [S_products](https://api.eneba.com/documentation/api-reference/query/s-products/) e [S_API_Product](https://api.eneba.com/documentation/api-reference/types/s-api-product/) | Catálogo geral. ID, nome, slug, DRM, tipo, regiões, idiomas e isSellable documentados. A referência consultada não discrimina edição, países de ativação, imagens ou descrição em campos dedicados. |
| [S_stock](https://api.eneba.com/documentation/api-reference/query/s-stock/) e [S_API_Stock](https://api.eneba.com/documentation/api-reference/types/s-api-stock/) | Anúncios da conta autenticada. O ID de stock identifica o anúncio. Separar produto, preço/moeda, onHand, onHold, unitsSold, declaredStock, status, enabled, blocked e hidden. Não deduzir disponibilidade local, número exato de chaves alojadas ou inexistência de encomendas apenas destes contadores. |
| [S_keys](https://api.eneba.com/documentation/api-reference/query/s-keys/) e [S_API_Key](https://api.eneba.com/documentation/api-reference/types/s-api-key/) | Permitem consultar metadados por stockId. A referência documenta um valor opcional, incluindo imagem inline. A recuperação de valores ativos depende das permissões e exige autorização distinta. Não foi pedida. |
| [S_KeyState](https://api.eneba.com/documentation/api-reference/types/s-key-state/) e [S_KeyFormat](https://api.eneba.com/documentation/api-reference/types/s-key-format/) | SOLD indica venda e REPORTED indica reporte. Excluir PENDING, PRE_ORDERED, estados desconhecidos e qualquer retenção. Não existe correspondência individual comprovada entre PENDING e onHold, nem estado BLOCKED de chave nesta referência. Verificar também bloqueios do anúncio. Apenas TEXT pode ser candidato inicial. Excluir IMAGE, URL e PHYSICAL. |
| [S_updateAuction](https://api.eneba.com/documentation/api-reference/mutation/s-update-auction/) e [input](https://api.eneba.com/documentation/api-reference/types/s-api-update-auction-input/) | Suporta enabled por ID e removedKeys por lista de IDs. A documentação restringe a operação a texto e limita cada anúncio a uma atualização por 45 segundos. Deletable é uma condição necessária, insuficiente para autorizar uma migração. Não confundir com P_updateStockStatus, que atua globalmente. |
| [P_updateDeclaredStock](https://api.eneba.com/documentation/api-reference/mutation/p-update-declared-stock/) e [input por anúncio](https://api.eneba.com/documentation/api-reference/types/p-api-auction-declared-stock-input/) | Via recomendada para atualizar até 50 anúncios. O campo antigo de atualização em S_updateAuction está obsoleto. Zero mantém a modalidade e null desativa a declaração. Não há demonstração nesta conta de conversão direta de um anúncio convencional. Confirmar com a Eneba antes de a tentar. |

O [guia de Declared Stock](https://api.eneba.com/documentation/guide/automating-your-stock/) descreve capacidade aditiva e prioridade das chaves já alojadas. Nunca declarar unidades que ainda possam ser vendidas pelo inventário convencional. Falhas de provisão podem gerar encargos e falhas repetidas podem ocultar anúncios. Não foi confirmada uma penalização específica pela conversão. [P_enableDeclaredStock](https://api.eneba.com/documentation/api-reference/mutation/p-enable-declared-stock/) depende da última reserva e provisão bem-sucedidas na Sandbox. Validar domínio, callbacks, cancelamentos, múltiplos anúncios, expiração, idempotência e recuperação antes da ativação. Considerar o [risco de devolução ao stock externo](https://api.eneba.com/documentation/guide/cancellation-flow/) mesmo após provisão.

## Importação apenas de metadados

`scripts/eneba-catalog-plan.mjs` produz linhas em memória com candidato inativo, referência, quantidades observadas, ação, razões e campos manuais. O CLI reutiliza `src/lib/eneba/catalogImport.ts` sobre o destino existente. Apenas S_stock determina o universo do vendedor. O painel usa dados sintéticos e o serviço recebe uma origem explícita. Não há adaptador de escrita comercial ativado.

- Identificar por ambiente, referência da conta, productId e auctionId. A referência depende do Auth ID e requer reconciliação após rotação. Não inferir a origem de registos antigos. O slug determinístico por ambiente, conta e produto beneficia do índice único de slug. Antes de autorizar qualquer persistência comercial, verificar os índices no destino, incluindo a necessidade de unicidade por anúncio, e testar concorrência.
- Usar GLOBAL explícito e códigos únicos BR, TR, PL, GB, US e AR. Rever LATAM, Europe e ROW (216 ocorrências), misturas e regiões desconhecidas. Não converter Europe em UE nem ROW em GLOBAL. Os motivos de revisão podem sobrepor-se.
- Criar apenas rascunhos inativos após preenchimento dos campos obrigatórios. Repetir uma referência idêntica mantém o registo. Uma alteração de slug pode atualizar metadados externos. Alterações de identidade exigem revisão. Bloquear DLC como Game. Preservar dados editoriais e preços locais. A simulação não cria Product nem ProductKey.
- Rever cobertura regional usando `src/config/regions.ts`. Validar edição e Steam App ID antes de reutilizar `app/api/admin/steam/images/route.ts`. Confirmar licença das imagens e descrição. Manter preços externos com moeda e cêntimos separados do salePrice local. Não inferir receita líquida de um preço publicado. Rever comissões, custos de pagamento e margem de cada canal.

## Estratégia recomendada

**Esgotar inventário antigo na Eneba e usar lotes novos e disjuntos no MongoDB.** Permite manter as vendas atuais sem exportar segredos nem retirar chaves antigas. Requer controlo de proveniência dos lotes. Se não for possível garantir que os lotes são distintos, aguardar esgotamento e resolução das encomendas. Para o mesmo anúncio, só iniciar a declaração após confirmar compatibilidade e retenções. Usar reservas atómicas comuns e sincronização durável antes de partilhar qualquer quantidade.

**Alternativa de maior risco, migração de um anúncio.** Apenas com aprovação específica, ambiente de produção segregado, chaves de encriptação próprias, política de backups e confirmação da Eneba sobre permissões, conversão e custos.

1. Escolher um anúncio de texto de baixo volume, sem bloqueios, reportes ou pendências. Registar ambiente, conta, IDs de produto, anúncio, unidade, lote, ação e destino, estado inicial, data, quantidades, preço, modalidade e progresso por unidade num registo protegido. Guardar a referência de deduplicação em ambiente seguro, sem incluir valores nos registos de operação. Bloquear alterações concorrentes ao lote.
2. Suspender apenas esse anúncio. Verificar ação e S_stock. Aguardar liquidação de pedidos, retenções e callbacks em curso. Confirmar pelo painel e pelo fornecedor. Não assumir que desativar cancela operações.
3. Revalidar cada ID. Exigir ACTIVE, TEXT, deletable verdadeiro, titularidade e ausência de venda, retenção ou reporte. Só com autorização adicional recuperar o conteúdo para processamento transitório no servidor. Nunca o imprimir ou transferir para staging.
4. Usar `src/lib/inventory/encryption.ts` e `src/models/productKey.ts` para AES-256-GCM, HMAC único e estado explícito disabled. Os métodos de `addKey.ts` atuais inserem como available e não servem diretamente para quarentena. Verificar quantidade, integridade e deduplicação de cada unidade antes de remover qualquer uma. Um conflito exige investigação.
5. Revalidar no fornecedor e remover exclusivamente os IDs verificados, em lotes aprovados. Registar actionId e verificar o resultado por A_action, S_keys e S_stock. Não inferir remoção da mera ausência numa página. Não reenviar uma operação incerta. Manter indisponível qualquer unidade sem prova de remoção.
6. Confirmar a associação ao anúncio original. Se a conta e o anúncio suportarem a modalidade, começar com declaração zero e vendas suspensas. Validar callbacks e transações. Após nova aprovação, disponibilizar apenas o lote confirmado e reconciliar a quantidade absoluta antes da reabertura. Nunca reativar os dois canais sem reconciliação.

### Recuperação

| Ponto de falha | Resposta segura |
| --- | --- |
| Antes da remoção | Manter cópias locais em quarentena. Só restaurar o estado externo anterior com autorização e reconciliação. |
| Resposta perdida ou remoção parcial | Suspender novas escritas. Comparar IDs e resultados, mantendo cada unidade incerta bloqueada nos dois lados. Escalar ao fornecedor se necessário. |
| Após remoção, antes da conversão | Preservar as unidades encriptadas e indisponíveis. Não reenviar chaves nem ativar vendas automaticamente. Retomar pelo último passo confirmado. |
| Após abertura | Suspender novas vendas afetadas, honrar reservas válidas e reconciliar entregas. Nunca repor automaticamente uma chave fornecida. |

## Teste de criação

Não é necessário criar um anúncio para validar autenticação, catálogo ou leitura de inventário. Nenhum produto ou ID de teste está selecionado. A referência pública consultada documenta desativação por anúncio, sem operação confirmada de eliminação integral. Assumir registo residual e custos possíveis. Não há prova de que uma criação sem chaves e sem ativar Declared Stock seria aceite. Não executar a Fase E. Se passar a ser indispensável, exigir primeiro confirmação escrita do fornecedor, anúncio elegível sem conflito, garantias de indisponibilidade, avaliação de custos, contrato exato, encerramento verificável e aprovação específica.
