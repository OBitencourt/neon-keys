import { NextResponse } from "next/server";

import { getAdminAccess } from "@/src/lib/admin/acess";
import { enebaGraphQL, inspectSellerAccess } from "@/src/lib/eneba/client";
import { z } from "zod";

export const runtime = "nodejs";

const headers = { "Cache-Control": "private, no-store" };

function failure(status: number, step: string, error: string) {
  return NextResponse.json({ success: false, step, error }, { status, headers });
}

async function checkAdmin() {
  try {
    const { isAdmin } = await getAdminAccess();
    return isAdmin ? null : failure(403, "session", "É necessária uma sessão de administrador.");
  } catch {
    return failure(503, "session", "Não foi possível verificar a sessão de administrador.");
  }
}

// Sonda manual. Não carrega credenciais OAuth comerciais nem aceita queries do pedido.
export async function POST(request: Request) {
  const token = process.env.ENEBA_PREVIEW_PROBE_TOKEN?.trim();
  if (!token || process.env.VERCEL !== "1" || process.env.VERCEL_ENV !== "preview" ||
      process.env.VERCEL_GIT_COMMIT_REF !== "testes" || process.env.ENEBA_ENV !== "sandbox") {
    return failure(404, "environment", "A sonda de Preview está indisponível neste ambiente.");
  }
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return failure(403, "origin", "A origem do pedido não é permitida.");
  }
  const deniedAccess = await checkAdmin();
  if (deniedAccess) return deniedAccess;
  const result = (http: number | null, outcome: string) => NextResponse.json({ http, outcome }, {
    headers: { "Cache-Control": "private, no-store" },
  });
  try {
    const response = await fetch("https://api.eneba.com/", {
      method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000),
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ query: "query PreviewAccess { S_stock(first: 1) { pageInfo { hasNextPage } } }" }),
    });
    const body = await response.text();
    if (response.ok) {
      const payload = JSON.parse(body);
      if (!payload?.errors?.length && typeof payload?.data?.S_stock?.pageInfo?.hasNextPage === "boolean") {
        return result(response.status, "ok");
      }
    }
    // Um 401/403 isolado não permite atribuir a falha ao IP.
    const denied = /\bip (?:address )?(?:is )?(?:not (?:allowed|whitelisted)|blocked)\b/i.test(body);
    return result(response.status, denied ? "ip-denied" : "inconclusive");
  } catch {
    return result(null, "unavailable");
  }
}

type ProductConnection = {
  totalCount: number;
  edges: {
    node: {
      id: string;
      name: string;
    };
  }[];
};

type DiagnosticResponse = {
  all: ProductConnection;
  elden: ProductConnection;
  steam: ProductConnection;
};

const DIAGNOSTIC_QUERY = `
  query DiagnoseEnebaCatalog {
    all: S_products(first: 5) {
      totalCount
      edges {
        node {
          id
          name
        }
      }
    }

    elden: S_products(first: 5, search: "elden ring") {
      totalCount
      edges {
        node {
          id
          name
        }
      }
    }

    steam: S_products(first: 5, search: "steam") {
      totalCount
      edges {
        node {
          id
          name
        }
      }
    }
  }
`;

// Uma ligação separada pode sair por um IP diferente do observado pela Eneba.
async function sampleEgressIp() {
  try {
    const response = await fetch("https://api64.ipify.org?format=json", {
      cache: "no-store", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return null;
    const ip = z.union([z.ipv4(), z.ipv6()]).safeParse((await response.json()).ip);
    return ip.success ? ip.data : null;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const deniedAccess = await checkAdmin();
  if (deniedAccess) return deniedAccess;

  // Só auctionId alimenta a consulta. Ignorar parâmetros de navegação e rastreio.
  const params = new URL(request.url).searchParams;
  const ids = params.getAll("auctionId");
  if (ids.length) {
    if (process.env.VERCEL !== "1" || process.env.VERCEL_ENV !== "production" ||
        process.env.ENEBA_ENV !== "production") {
      return failure(404, "environment", "A consulta do anúncio exige Vercel e Eneba em Production.");
    }
    if (ids.length !== 1) return failure(400, "validation", "Indica auctionId apenas uma vez.");
    const id = z.uuid().safeParse(ids[0].trim());
    if (!id.success) return failure(400, "validation", "auctionId deve ser um UUID válido da Eneba.");
    const result = await inspectSellerAccess(id.data.toLowerCase());
    if (!result.success) {
      const error = result.outcome === "not-found-or-ambiguous"
        ? "A consulta não identificou um único anúncio com esse ID."
        : "O diagnóstico não foi concluído. Consulta step, http e outcome.";
      const sample = result.upstream && params.get("egress") === "1"
        ? { sampledEgressIp: await sampleEgressIp() } : {};
      return NextResponse.json({ ...result, ...sample, error }, { status: 502, headers });
    }
    return NextResponse.json(result, { headers });
  }

  try {
    const result = await enebaGraphQL<DiagnosticResponse>(
      DIAGNOSTIC_QUERY,
    );

    return NextResponse.json({
      success: true,
      environment: process.env.ENEBA_ENV ?? "sandbox",

      catalog: {
        total: result.all.totalCount,
        sample: result.all.edges.map(({ node }) => node),
      },

      searches: {
        eldenRing: {
          total: result.elden.totalCount,
          products: result.elden.edges.map(({ node }) => node),
        },

        steam: {
          total: result.steam.totalCount,
          products: result.steam.edges.map(({ node }) => node),
        },
      },
    });
  } catch {
    return failure(502, "catalog", "Não foi possível consultar o catálogo da Eneba.");
  }
}
