const { getEstoqueConfig } = require("../utils/estoqueConfig");

class OrderItemEditError extends Error {
  constructor(status, body) {
    super(body.error);
    this.status = status;
    this.body = body;
  }
}

async function editConfirmedOrderItems(client, pvcod, itens) {
  if (!Array.isArray(itens) || itens.length === 0) {
    throw new OrderItemEditError(400, { error: "Lista de itens é obrigatória" });
  }

  // Verifica se o pedido existe e está aprovado (aceita bpchar com espaços)
  const pedidoResult = await client.query(
    "SELECT pvconfirmado, pvsta FROM pv WHERE pvcod = $1 FOR UPDATE",
    [pvcod]
  );

  if (pedidoResult.rows.length === 0) {
    throw new OrderItemEditError(404, { error: "Pedido não encontrado" });
  }

  const pedido = pedidoResult.rows[0];
  const pvsta = String(pedido.pvsta || "").trim();
  const pvconfirmado = String(pedido.pvconfirmado || "").trim();

  if (pvconfirmado !== "S" || pvsta !== "A") {
    throw new OrderItemEditError(400, { error: "Pedido deve estar aprovado e confirmado para ser editado" });
  }

  const resultadoItens = [];

  // Sem controle de estoque a aprovação não baixou saldo (trigger
  // atualizar_saldo), então a edição também não valida nem movimenta estoque.
  const { usaEstoque } = await getEstoqueConfig();

  for (const item of itens) {
    const { procod, pviqtde } = item;
    // Normaliza pviprocorid: null/undefined/""/0/"0"/"null" → null
    const rawCor = item.pviprocorid;
    const pviprocorid = (rawCor === null || rawCor === undefined || rawCor === "" || rawCor === 0 || rawCor === "0" || rawCor === "null")
      ? null
      : Number(rawCor);
    const novaQtde = Number(pviqtde);

    if (!Number.isInteger(Number(procod)) || Number(procod) <= 0 || Number(procod) > 2147483647 ||
        !Number.isInteger(novaQtde) || novaQtde < 0 || novaQtde > 2147483647 ||
        (pviprocorid !== null && (!Number.isInteger(pviprocorid) || pviprocorid <= 0 || pviprocorid > 2147483647))) {
      throw new OrderItemEditError(400, { error: `Quantidade inválida para procod ${procod}` });
    }

    // Busca a quantidade atual do item no pedido identificando também pela cor
    let itemAtual;
    if (pviprocorid !== null) {
      itemAtual = await client.query(
        "SELECT pviqtde FROM pvi WHERE pviprocod = $1 AND pvipvcod = $2 AND pviprocorid = $3",
        [procod, pvcod, pviprocorid]
      );
    } else {
      itemAtual = await client.query(
        "SELECT pviqtde FROM pvi WHERE pviprocod = $1 AND pvipvcod = $2 AND COALESCE(pviprocorid, 0) = 0",
        [procod, pvcod]
      );
    }

    if (itemAtual.rows.length === 0) {
      throw new OrderItemEditError(404, { error: `Item procod ${procod} não encontrado no pedido` });
    }

    if (itemAtual.rows.length > 1) {
      throw new OrderItemEditError(409, { error: "O pedido contém itens repetidos para a mesma peça e cor.", tipo: "itens_ambiguos" });
    }
    const qtdeAnterior = Number(itemAtual.rows[0].pviqtde);
    const delta = novaQtde - qtdeAnterior;

    // Ajusta o estoque: delta > 0 deduz mais; delta < 0 devolve
    if (usaEstoque && delta !== 0) {
      const grupoResult = await client.query(
        `SELECT pg.id, pg.name, pg.stock_quantity
         FROM procor pc
         JOIN part_group_items pgi ON pgi.procorid = pc.procorid
         JOIN part_groups pg ON pg.id = pgi.group_id
         WHERE pc.procorprocod = $1
           AND (
             pc.procorcorescod IS NOT DISTINCT FROM $2::INTEGER
             OR ($2::INTEGER IS NULL AND pc.procorcorescod = 0)
           )
         ORDER BY
           CASE WHEN pc.procorcorescod IS NOT DISTINCT FROM $2::INTEGER THEN 0 ELSE 1 END,
           pg.id
         LIMIT 1
         FOR UPDATE OF pg`,
        [procod, pviprocorid],
      );

      if (grupoResult.rows.length > 0) {
        const grupo = grupoResult.rows[0];
        const estoqueAtual = Number(grupo.stock_quantity);
        if (delta > 0 && estoqueAtual < delta) {
          throw new OrderItemEditError(400, {
            error: `Estoque insuficiente no grupo "${grupo.name}". Disponível: ${estoqueAtual}, Solicitado adicional: ${delta}`,
            tipo: "estoque_insuficiente",
          });
        }

        const novoEstoque = estoqueAtual - delta;
        await client.query(
          "UPDATE part_groups SET stock_quantity = $1, updated_at = NOW() WHERE id = $2",
          [novoEstoque, grupo.id],
        );
        await client.query(
          `UPDATE procor pc
           SET procorqtde = $1
           FROM part_group_items pgi
           WHERE pgi.group_id = $2 AND pgi.procorid = pc.procorid`,
          [novoEstoque, grupo.id],
        );
        await client.query(
          `UPDATE pro p
           SET proqtde = $1
           WHERE EXISTS (
             SELECT 1
             FROM part_group_items pgi
             JOIN procor pc ON pc.procorid = pgi.procorid
             WHERE pgi.group_id = $2
               AND pc.procorprocod = p.procod
               AND pc.procorcorescod IS NULL
           )`,
          [novoEstoque, grupo.id],
        );
        await client.query(
          `INSERT INTO part_group_audit (part_group_id, change, reason, reference_id)
           VALUES ($1, $2, 'Edição de pedido', $3)`,
          [grupo.id, -delta, String(pvcod)],
        );
      } else if (pviprocorid !== null) {
        // Item com cor: opera em procor.procorqtde
        const estoqueResult = await client.query(
          "SELECT COALESCE(procorqtde, 0) AS procorqtde FROM procor WHERE procorprocod = $1 AND procorcorescod = $2 FOR UPDATE",
          [procod, pviprocorid]
        );
        if (estoqueResult.rows.length === 0) {
          throw new OrderItemEditError(404, { error: `Cor ${pviprocorid} não encontrada para a peça ${procod}` });
        }
        if (delta > 0) {
          const estoqueAtual = Number(estoqueResult.rows[0].procorqtde);
          if (estoqueAtual < delta) {
            throw new OrderItemEditError(400, {
              error: `Estoque insuficiente para a peça ${procod} cor ${pviprocorid}. Disponível: ${estoqueAtual}`,
              tipo: "estoque_insuficiente"
            });
          }
        }
        await client.query(
          "UPDATE procor SET procorqtde = COALESCE(procorqtde, 0) - $1 WHERE procorprocod = $2 AND procorcorescod = $3",
          [delta, procod, pviprocorid]
        );
      } else {
        // Item sem cor: opera em pro.proqtde
        const estoqueResult = await client.query(
          "SELECT COALESCE(proqtde, 0) AS proqtde FROM pro WHERE procod = $1 FOR UPDATE",
          [procod]
        );
        if (delta > 0) {
          const estoqueAtual = Number(estoqueResult.rows[0]?.proqtde ?? 0);
          if (estoqueAtual < delta) {
            throw new OrderItemEditError(400, {
              error: `Estoque insuficiente para a peça ${procod}. Disponível: ${estoqueAtual}`,
              tipo: "estoque_insuficiente"
            });
          }
        }
        await client.query(
          "UPDATE pro SET proqtde = COALESCE(proqtde, 0) - $1 WHERE procod = $2",
          [delta, procod]
        );
      }
    }

    // Atualiza a quantidade no pedido usando a mesma chave (com/sem cor)
    let updateResult;
    if (pviprocorid !== null) {
      updateResult = await client.query(
        "UPDATE pvi SET pviqtde = $1 WHERE pviprocod = $2 AND pvipvcod = $3 AND pviprocorid = $4 RETURNING *",
        [novaQtde, procod, pvcod, pviprocorid]
      );
    } else {
      updateResult = await client.query(
        "UPDATE pvi SET pviqtde = $1 WHERE pviprocod = $2 AND pvipvcod = $3 AND COALESCE(pviprocorid, 0) = 0 RETURNING *",
        [novaQtde, procod, pvcod]
      );
    }

    resultadoItens.push(updateResult.rows[0]);
  }

  // pvivl representa o preco unitario. Ao alterar a quantidade, recalcula o
  // valor do cabecalho usado na tabela de pedidos finalizados.
  const totalResult = await client.query(
    `UPDATE pv
     SET pvvl = COALESCE((
       SELECT SUM(COALESCE(i.pviqtde, 0) * COALESCE(i.pvivl, 0))
       FROM pvi i
       WHERE i.pvipvcod = pv.pvcod
     ), 0), crm_revision = crm_revision + 1
     WHERE pvcod = $1
     RETURNING pvvl`,
    [pvcod],
  );

  return { itens: resultadoItens, total: totalResult.rows[0]?.pvvl ?? 0 };
}

module.exports = { editConfirmedOrderItems, OrderItemEditError };
