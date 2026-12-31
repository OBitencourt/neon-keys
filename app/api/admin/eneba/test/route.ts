import { NextResponse } from "next/server";

import { getAdminAccess } from "@/src/lib/admin/acess";
import { enebaGraphQL, inspectSellerAccess } from "@/src/lib/eneba/client";
import { z } from "zod";

export const runtime = "nodejs";

// Sonda manual. Não carrega credenciais OAuth comerciais nem aceita queries do pedido.
export async function POST(request: Request) {
  const token = process.env.ENEBA_PREVIEW_PROBE_TOKEN?.trim();
  if (!token || process.env.VERCEL !== "1" || process.env.VERCEL_ENV !== "preview" ||
      process.env.VERCEL_GIT_COMMIT_REF !== "testes" || process.env.ENEBA_ENV !== "sandbox") {
    return new Response(null, { status: 404 });
  }
  if (request.headers.get("origin") !== new URL(request.url).origin || !(await getAdminAccess()).isAdmin) {
    return new Response(null, { status: 403 });
  }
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

export async function GET(request: Request) {
  const { isAdmin } = await getAdminAccess();

  if (!isAdmin) {
    return NextResponse.json(
      { error: "Forbidden" },
      { status: 403 },
    );
  }

  const params = new URL(request.url).searchParams;
  if (params.has("auctionId")) {
    const headers = { "Cache-Control": "private, no-store" };
    if (process.env.VERCEL !== "1" || process.env.VERCEL_ENV !== "production" ||
        process.env.ENEBA_ENV !== "production") return new Response(null, { status: 404, headers });
    const id = z.uuid().safeParse(params.get("auctionId"));
    if (!id.success || params.size !== 1) return new Response(null, { status: 400, headers });
    const result = await inspectSellerAccess(id.data.toLowerCase());
    return NextResponse.json(result, { status: result.success ? 200 : 502, headers });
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
    console.error("Eneba diagnostic failed");

    return NextResponse.json(
      {
        success: false,
        error: "Eneba diagnostic failed",
      },
      { status: 502 },
    );
  }
}
