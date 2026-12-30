// Simulação pura. Nunca ativa produtos nem cria inventário.
function groupBy(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const id = key(row);
    if (!id) continue;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  return groups;
}

export function identity(product) {
  return JSON.stringify([
    product.name?.trim().toLowerCase(), product.drm?.slug,
    product.type?.value, (product.regions ?? []).map((r) => r?.code).sort(),
  ]);
}

// O chamador fornece todas as ligações do destino, já delimitadas à conta.
export function planCatalog(auctions, existing = [], environment = "production") {
  if (existing.some((row) => row.environment !== environment) ||
      auctions.some((row) => row.environment && row.environment !== environment)) {
    throw new Error("Ambientes incompatíveis");
  }
  const byId = groupBy(auctions, (a) => a.id);
  const byProduct = groupBy(auctions, (a) => a.product?.id);
  const byTitle = groupBy(auctions, (a) => identity(a.product ?? {}));
  const links = groupBy(existing, (row) => row.auctionId);
  const catalog = groupBy(existing, (row) => row.productId);

  return auctions.map((auction) => {
    const product = auction.product ?? {};
    const linked = links.get(auction.id) ?? [];
    const sameProduct = catalog.get(product.id) ?? [];
    const reasons = [];
    let action = "createDraft";
    if (!auction.id || !product.id || !product.name?.trim() || !product.drm?.slug ||
        !product.regions?.length || product.regions.some((region) => !region?.code)) {
      action = "review";
      reasons.push("missingMetadata");
    }
    if (product.type?.value?.toLowerCase() !== "game") {
      action = "incompatible";
      reasons.push("notConfirmedGame");
    }
    if (byId.get(auction.id)?.length > 1 || byProduct.get(product.id)?.length > 1 ||
        byTitle.get(identity(product)).length > 1 || linked.length > 1 || sameProduct.length > 1) {
      action = "duplicate";
      reasons.push("ambiguousIdentity");
    }
    if (action === "createDraft" && (linked.length || sameProduct.length)) {
      const current = linked[0];
      if (!current || current !== sameProduct[0] || current.identity !== identity(product)) {
        action = "review";
        reasons.push("conflictingLink");
      } else {
        action = current.slug === product.slug ? "unchanged" : "updateMetadata";
      }
    }
    if (auction.blocked || auction.hidden || !auction.enabled || auction.status !== "ACTIVE") {
      reasons.push("checkListing");
    }
    if (auction.price?.currency !== "EUR" || !Number.isSafeInteger(auction.price?.amount) ||
        auction.price.amount <= 0) reasons.push("checkPrice");
    if (auction.onHold > 0) reasons.push("onHold");
    if (auction.declaredStock != null) reasons.push("declaredStock");

    return {
      action, reasons,
      candidate: {
        name: product.name, drm: product.drm?.slug, type: product.type?.value,
        regions: product.regions?.map((r) => r?.code), status: "inactive",
      },
      reference: {
        environment, auctionId: auction.id, productId: product.id,
        identity: identity(product), slug: product.slug,
      },
      manual: ["edition", "activationCountries", "genre", "images", "description", "salePrice"],
      observed: {
        onHand: auction.onHand, onHold: auction.onHold, unitsSold: auction.unitsSold,
        declaredStock: auction.declaredStock, status: auction.status, enabled: auction.enabled,
        amount: auction.price?.amount, currency: auction.price?.currency,
      },
    };
  });
}
