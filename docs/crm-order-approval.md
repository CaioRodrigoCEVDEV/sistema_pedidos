# Envio de pedidos aprovados ao CRM

Cada instalação da loja usa seu próprio banco e suas próprias variáveis de ambiente.
Cadastre a loja no CRM com `POST /api/store-orders/stores` e guarde o `id` e o `secret`
devolvidos. Configure na instalação correspondente:

```env
CRM_API_BASE_URL=https://crm.exemplo.com
CRM_STORE_ID=id-da-loja-no-crm
CRM_STORE_SECRET=credencial-exibida-no-cadastro
```

O endpoint do CRM exige HTTPS fora de `localhost`/`127.0.0.1`. Não copie a credencial
de uma loja para outra e não registre essas variáveis no Git.

Ao confirmar um pedido pela rota `PUT /pedidos/confirmar/:pvcod`, a loja grava uma
saída pendente em `crm_order_approval_outbox` na mesma transação da aprovação e da
movimentação de estoque. A comunicação com o CRM ocorre em segundo plano a cada
15 segundos. Se o CRM estiver indisponível, a aprovação local permanece válida e o
envio é repetido com intervalo crescente, limitado a uma hora. Reenvios usam o mesmo
`pvcod`; o CRM os reconhece como o mesmo pedido.

Antes de cada envio, a loja lê os itens (`pvi`) e o total (`pvvl`) do próprio banco.
A mensagem contém o código da peça, o código da cor quando houver, descrição,
quantidade, preço unitário, total por item, revisão e situação de exclusão.
O CRM guarda esses dados para exibir no detalhe de Entregas. Valores são enviados como
texto decimal para preservar os quatro dígitos decimais do banco. Se a saída já tiver
sido entregue antes desta atualização, ela não é reenviada automaticamente.
Atualize primeiro o banco e a API do CRM; a versão anterior rejeita os campos novos
e a loja precisará repetir o envio pela fila.

Sem as três variáveis, a fila permanece no banco e não tenta enviar. Ao configurá-las
e reiniciar a aplicação, as saídas pendentes voltam a ser processadas. Para conferir
o estado da integração nesta instalação:

```sql
SELECT pvcod, approved_at, delivered_at, attempts, next_attempt_at, last_error
FROM crm_order_approval_outbox
ORDER BY approved_at DESC;
```

Somente novas confirmações feitas pela rota acima entram na fila. Pedidos aprovados
antes da implantação precisam de uma decisão de importação separada; esta mudança
não os reenvia automaticamente.

## Edição e exclusão integradas

Atualize primeiro o CRM com a migration `20261204130000_store_order_sync` e depois
reinicie a instalação com esta versão do sistema de pedidos. A inicialização cria
a revisão do pedido e o registro dos comandos processados. A integração usa os
mesmos `CRM_API_BASE_URL`, `CRM_STORE_ID` e `CRM_STORE_SECRET`.

A cada ciclo, a loja consulta as operações pendentes da sua instalação. A edição
altera somente quantidades, identifica cada linha pela peça e pela cor e usa a
mesma regra de estoque da edição no painel. A exclusão grava `pvsta = 'X'` e
executa a regra de devolução existente. Cada solicitação aplicada e sua resposta
ficam na mesma transação para que uma resposta perdida possa ser reenviada sem
repetir a movimentação.

Mudanças diretas na loja reabrem a saída do pedido integrado para publicar uma
revisão mais recente. A confirmação de envio compara a revisão publicada com a
revisão da fila. O CRM mantém as solicitações pendentes até a loja responder e
exibe recusas por estoque ou conflito de revisão no detalhe do pedido. Pedidos
antigos podem carregar os itens e as cores da loja antes da primeira edição.

## Atualização do painel de pedidos

O painel React e o painel legado atualizam as listas e os contadores ao receber
um aviso em `GET /pedidos/eventos`. A rota usa a sessão e a permissão da tela
**Pedidos**, e o aviso carrega somente um sinal para consultar novamente a API.
Filtros e seleções que ainda correspondem a pedidos visíveis são preservados.

O PostgreSQL publica o aviso após confirmar a transação em `pv` ou `pvi`.
Isso vale para operações locais e para comandos do CRM, inclusive com mais de
uma instância da aplicação conectada ao mesmo banco. O navegador consulta
novamente ao conectar, ao voltar à página e a cada 30 segundos enquanto o canal
está indisponível e a página está visível.

Para habilitar, atualize o sistema de pedidos, reinicie o backend para instalar
os gatilhos e publique o build do frontend React. Quando houver um proxy reverso,
a rota de eventos deve permitir respostas contínuas. A resposta já solicita
que o proxy desative o buffer.
