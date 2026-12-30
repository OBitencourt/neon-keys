import "server-only";
import { getDb } from "@/src/lib/mongodb";
import { canActivateImport, matchesSandbox } from "../eneba/account";

export type Filters = Record<string, string | string[] | undefined>;
export const pageSize = 25;
const sorts = { newest: "createdAt", name: "name", price: "salePrice", stock: "available" };
const eligible = { status: "available", deliveredAt: null, reservationItemId: null };
const missing = { $or: [
  { image: { $in: [null, ""] } }, { heroImage: { $in: [null, ""] } },
  { "gallery.0": { $exists: false } }, { description: { $in: [null, ""] } },
  { steamAppId: null },
] };
const linked = { $or: [
  { "eneba.syncEnabled": true }, { "eneba.imported": true },
  { "eneba.auctionId": { $ne: null } }, { "eneba.productId": { $ne: null } },
] };
const problems = { "eneba.status": { $in: ["needs_review", "failed"] } };
const unverified = { $and: [linked, { $or: [
  { "eneba.environment": null }, { "eneba.accountRef": null },
] }] };
const review = { "eneba.imported": true, "eneba.commercialApproved": { $ne: true } };
const pendingStock = { "eneba.stockSync.pending": true };

export function queryOptions(input: Filters) {
  function field(key: string) {
    const raw = input[key];
    return typeof raw === "string" ? raw.trim().slice(0, 100) : "";
  }
  const q = field("q");
  const sort = Object.hasOwn(sorts, field("sort")) ? field("sort") as keyof typeof sorts : "newest";
  const page = Math.max(1, Math.min(100000, Math.floor(Number(field("page"))) || 1));
  const status = field("status");
  const filter = field("filter");
  const platform = field("platform");
  const match = {
    source: "manual",
    ...(q && { name: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } }),
    ...(["active", "inactive", "discontinued"].includes(status) && { status }),
    ...(platform && { platform }),
    ...(filter === "missing" && missing),
    ...(filter === "images" && { $or: missing.$or.slice(0, 3) }),
    ...(filter === "review" && review),
    ...(filter === "failed" && problems),
    ...(filter === "unverified" && unverified),
    ...(filter === "pendingStock" && pendingStock),
  };
  return { page, match, q, status, platform, filter, sort };
}

// Só contagens por produto, sem transportar chaves ou o resto do documento.
const stock = [
  { $lookup: {
    from: "productkeys", localField: "_id", foreignField: "productId", as: "counts",
    pipeline: [
      { $match: { $or: [eligible, { status: { $in: ["reserved", "delivered"] } }] } },
      { $group: { _id: "$status", n: { $sum: 1 } } },
      { $project: { _id: 0, k: "$_id", v: "$n" } },
    ],
  } },
  { $set: { counts: { $arrayToObject: "$counts" } } },
  { $set: { available: { $ifNull: ["$counts.available", 0] } } },
];

type RecordRow = {
  _id: string; updatedAt?: Date; regionPreset?: string; excludedCountries?: string[]; name: string; platform: string; salePrice: number; image?: string;
  status: string; region: string; includedCountries?: string[]; hasDescription?: boolean;
  available: number; counts: { reserved?: number; delivered?: number };
  eneba?: { imported?: boolean; status?: string; syncEnabled?: boolean; accountRef?: string;
    reviewReasons?: string[]; commercialApproved?: boolean; regionCodes?: string[];
    stockSync?: { pending?: boolean; failures?: number };
    issues?: { at: Date; code: string }[];
    environment?: string; productId?: string; auctionId?: string; commercialStatus?: string };
};

export function presentProduct(p: RecordRow) {
  const e = p.eneba;
  const connected = e?.syncEnabled || e?.imported || e?.productId || e?.auctionId;
  const scoped = matchesSandbox(e ?? null, process.env.ENEBA_AUTH_ID);
  const reasons = e?.reviewReasons?.length ? e.reviewReasons : ["verifyAssociation", "edition", "missingContent"];
  const hasContent = p.hasDescription && p.image && p.salePrice > 0;
  return {
    id: String(p._id), name: p.name, platform: p.platform,
    revision: p.updatedAt?.toISOString(),
    region: p.region === "Custom" && p.includedCountries?.length ? p.includedCountries.join(", ") : p.region,
    image: p.image || "", price: p.salePrice, status: p.status,
    stock: p.available, reserved: p.counts.reserved ?? 0, delivered: p.counts.delivered ?? 0,
    environment: connected ? e?.environment ?? "Unverified" : "",
    enebaStatus: connected ? (e?.imported && !e.syncEnabled ? "Imported" : e?.status ?? "pending") : "Off",
    imported: !!e?.imported,
    canActivate: !e?.imported || canActivateImport(e),
    commercialApproved: !!e?.commercialApproved,
    reviewReasons: e?.imported && !e.commercialApproved ?
      reasons.filter(reason => reason !== "missingContent" || !hasContent) : [],
    originalRegions: e?.regionCodes ?? [],
    regionalRevision: e?.imported && e.reviewReasons?.includes("verifyRegion") && !e.commercialApproved &&
      p.status === "inactive" && p.regionPreset === "CUSTOM" && !p.includedCountries?.length &&
      !p.excludedCountries?.length && e.regionCodes?.length === 1 ? p.updatedAt?.toISOString() : undefined,
    stockPending: !!e?.stockSync?.pending,
    failures: e?.stockSync?.failures ?? 0,
    commercialStatus: e?.commercialStatus ?? "",
    issues: (e?.issues ?? []).slice(-10).reverse().map(issue => ({
      date: issue.at.toISOString().slice(0, 16).replace("T", " ") + " UTC",
      label: issue.code === "rejected" ? "Creation rejected" :
        issue.code === "uncertain" ? "Unconfirmed creation" : "Check listing",
    })),
    canSync: !!(scoped && e?.syncEnabled && !e.imported && process.env.ENEBA_ENV === "sandbox" &&
      process.env.VERCEL_ENV !== "production"),
  };
}
export type ProductRow = ReturnType<typeof presentProduct>;

// A seleção e a escrita usam o mesmo universo da tabela, antes da paginação.
export function catalogScope(input: Filters, eneba = false) {
  const { match, filter } = queryOptions(input);
  return [
    { $match: eneba ? { $and: [match, linked] } : match },
    ...(filter === "empty" ? [...stock, { $match: { available: 0 } }] : []),
  ];
}

export type SelectedProduct = { id: string; revision: string };
type Candidate = Pick<RecordRow, "_id" | "updatedAt" | "eneba">;
export const localImports = {
  type: "Game", status: { $in: ["active", "inactive"] }, "eneba.environment": "production",
  "eneba.imported": true, "eneba.syncEnabled": false, "eneba.status": "unpublished",
  "eneba.declarationIntent": { $exists: false },
};

export function catalogPipeline(input: Filters, eneba = false, selectImports = false) {
  const { filter, page, sort } = queryOptions(input);
  const earlyStock = sort === "stock" || filter === "empty";
  return [
    ...catalogScope(input, eneba),
    { $project: { name: 1, type: 1, platform: 1, salePrice: 1, region: 1, includedCountries: 1, excludedCountries: 1, regionPreset: 1, updatedAt: 1, status: 1, createdAt: 1, eneba: 1, image: 1, available: 1, counts: 1,
      hasDescription: { $ne: [{ $ifNull: ["$description", ""] }, ""] } } },
    ...(sort === "stock" && filter !== "empty" ? stock : []),
    { $facet: {
      total: [{ $count: "n" }],
      ...(selectImports && { candidates: [
        { $match: localImports },
        { $project: { updatedAt: 1, "eneba.accountRef": 1, "eneba.environment": 1, "eneba.productId": 1,
          "eneba.auctionId": 1, "eneba.imported": 1, "eneba.status": 1, "eneba.syncEnabled": 1 } },
      ] }),
      rows: [
        { $sort: { [sorts[sort]]: sort === "newest" ? -1 : 1, _id: 1 } },
        { $skip: (page - 1) * pageSize }, { $limit: pageSize },
        ...(!earlyStock ? stock : []),
      ],
    } },
  ];
}

export async function listProducts(input: Filters, eneba = false, selectImports = false) {
  const db = await getDb();
  const products = db.collection("products");
  const [[result], platforms] = await Promise.all([
    products.aggregate<{ total: { n: number }[]; rows: RecordRow[]; candidates?: Candidate[] }>(
      catalogPipeline(input, eneba, selectImports)).toArray(),
    products.distinct("platform", { source: "manual" }),
  ]);
  return { rows: result.rows.map(presentProduct), total: result.total[0]?.n ?? 0,
    candidates: (result.candidates ?? []).flatMap(p => p.updatedAt && canActivateImport(p.eneba)
      ? [{ id: String(p._id), revision: p.updatedAt.toISOString() }] : []),
    platforms: platforms.filter((p): p is string => typeof p === "string").sort(),
    options: queryOptions(input), pageSize };
}

export async function overview() {
  const db = await getDb();
  const products = db.collection("products");
  const orders = db.collection("orders");
  const keys = db.collection("productkeys");
  const [totals, available, reserved, delivered, pending, deliveries, recent] = await Promise.all([
    products.aggregate([
      { $match: { source: "manual" } }, { $project: { status: 1, eneba: 1 } }, ...stock,
      { $facet: {
        all: [{ $count: "n" }],
        active: [{ $match: { status: "active" } }, { $count: "n" }],
        empty: [{ $match: { available: 0 } }, { $count: "n" }],
        stockPending: [{ $match: pendingStock }, { $count: "n" }],
        review: [{ $match: { $or: [review, unverified] } }, { $count: "n" }],
        issues: [{ $match: problems }, { $count: "n" }],
      } },
    ]).next(),
    keys.countDocuments(eligible), keys.countDocuments({ status: "reserved" }),
    keys.countDocuments({ status: "delivered" }),
    orders.countDocuments({ paymentStatus: { $in: ["pending", "processing"] } }),
    orders.countDocuments({ paymentStatus: "paid", fulfillmentStatus: { $ne: "completed" } }),
    orders.find({ currency: "EUR", attemptId: { $type: "string" } },
      { projection: { createdAt: 1, paymentStatus: 1, fulfillmentStatus: 1, total: 1 } })
      .sort({ createdAt: -1 }).limit(6).toArray(),
  ]);
  const count = (key: string): number => totals?.[key]?.[0]?.n ?? 0;
  return { products: count("all"), active: count("active"), empty: count("empty"),
    stockPending: count("stockPending"), review: count("review"), issues: count("issues"), available, reserved, delivered, pending, deliveries,
    recent: recent.map(o => ({ id: String(o._id).slice(-8), date: o.createdAt.toISOString(),
      payment: String(o.paymentStatus), delivery: String(o.fulfillmentStatus), total: Number(o.total) })) };
}
