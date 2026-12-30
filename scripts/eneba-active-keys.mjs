// Limitar a oito anúncios por pedido, com paginação independente.
const batchSize = 8;
function documentFor(size) {
  const slots = Array.from({ length: size }, (_, i) => i);
  const args = slots.map((i) => `$id${i}: S_Uuid!, $after${i}: String`);
  const reads = slots.map((i) => `
    k${i}: S_keys(stockId: $id${i}, state: ACTIVE, first: 25, after: $after${i}) {
      pageInfo { hasNextPage endCursor }
      edges { node { id state format deletable } }
    }`);
  return [`active${size}`, `query ActiveKeys(${args.join(", ")}) { ${reads.join("\n")} }`];
}

export const activeQueries = Object.freeze(Object.fromEntries(
  Array.from({ length: batchSize }, (_, i) => documentFor(i + 1)),
));

export function callbackSummary(data) {
  const entries = data?.P_apiCallbacks;
  if (!Array.isArray(entries) || entries.some((c) => typeof c?.type !== "string" || !c.type)) {
    return { valid: false, count: null };
  }
  const types = new Map();
  for (const { type } of entries) types.set(type, (types.get(type) ?? 0) + 1);
  return { valid: true, count: entries.length, types: Object.fromEntries(types) };
}

export async function activeKeys(read, rows) {
  const targets = rows.filter((a) => a.onHand > 0);
  const pending = targets.map((auction) => ({ auction, after: null, seen: new Set(), keys: [] }));
  const ids = new Set();
  const stats = {
    targeted: targets.length, inspected: 0, onHand: targets.reduce((n, a) => n + a.onHand, 0),
    active: 0, nonRemovable: 0, otherFormats: 0, removableText: 0,
    withoutHolds: 0, pilotCandidates: 0, pilotListings: 0, differences: 0,
  };
  // Fila finita mesmo perante cursores incorretos.
  for (let request = 0; pending.length && request < 150; request++) {
    const batch = pending.splice(0, batchSize);
    const variables = {};
    batch.forEach((item, i) => {
      variables["id" + i] = item.auction.id;
      variables["after" + i] = item.after;
    });
    const data = await read("active" + batch.length, variables);
    if (!data) break;
    for (const [i, item] of batch.entries()) {
      const connection = data["k" + i];
      const page = connection?.pageInfo;
      if (!Array.isArray(connection?.edges) || typeof page?.hasNextPage !== "boolean") {
        throw new Error("GraphQL");
      }
      for (const { node } of connection.edges) {
        if (!node?.id || ids.has(node.id) || node.state !== "ACTIVE" ||
            typeof node.deletable !== "boolean") throw new Error("GraphQL");
        ids.add(node.id);
        item.keys.push({ text: node.format === "TEXT", removable: node.deletable });
      }
      if (page.hasNextPage) {
        if (!connection.edges.length || !page.endCursor || item.seen.has(page.endCursor)) {
          throw new Error("Pagination");
        }
        item.seen.add(page.endCursor);
        item.after = page.endCursor;
        pending.push(item);
        continue;
      }
      const { auction, keys } = item;
      stats.inspected++;
      stats.active += keys.length;
      stats.nonRemovable += keys.filter((k) => !k.removable).length;
      stats.otherFormats += keys.filter((k) => !k.text).length;
      const candidates = keys.filter((k) => k.text && k.removable).length;
      stats.removableText += candidates;
      if (keys.length !== auction.onHand) stats.differences++;
      if (auction.onHold !== 0) continue;
      stats.withoutHolds += candidates;
      if (candidates > 0 && candidates === keys.length && keys.length === auction.onHand &&
          auction.product?.type?.value === "GAME" && auction.product.isSellable === true &&
          auction.status === "ACTIVE" && auction.enabled && auction.blocked === false &&
          auction.hidden === false && auction.declaredStock === null) {
        stats.pilotCandidates += candidates;
        stats.pilotListings++;
      }
    }
  }
  return { ...stats, complete: stats.inspected === stats.targeted };
}
