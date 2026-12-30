import "server-only";

import { enebaGraphQL } from "@/src/lib/eneba/client";

export type EnebaCatalogProduct = {
  id: string;
  name: string;
  slug: string;
  isSellable: boolean;
  drm: {
    slug: string;
  } | null;
  regions: {
    code: string;
  }[];
  type: {
    value: string;
  } | null;
};

type SearchResponse = {
  S_products: {
    edges: {
      node: EnebaCatalogProduct;
    }[];
  };
};

const SEARCH_PRODUCTS = `
  query SearchProducts($search: String!, $first: Int!) {
  S_products(search: $search, first: $first) {
    edges {
      node {
        id
        name
        slug
        isSellable
        drm {
          slug
        }
        regions {
          code
        }
        type {
          value
        }
      }
    }
  }
}
`;

export async function searchEnebaCatalog(
  name: string,
): Promise<EnebaCatalogProduct[]> {
  const search = name.trim();

  if (search.length < 2 || search.length > 100) {
    return [];
  }

  const response = await enebaGraphQL<SearchResponse>(SEARCH_PRODUCTS, {
    search,
    first: 20,
  });

  return catalogItems(response);
}

function catalogItems(response: SearchResponse) {
  return response.S_products.edges.flatMap(({ node }) => {
    if (!node?.id || !node.name) return [];
    return [{ ...node, regions: (node.regions ?? []).filter((region) => region?.code) }];
  });
}

export async function listEnebaSandboxProducts() {
  const query = `
    query {
      S_products(first: 20) {
        edges {
          node {
            id
            name
            slug
            isSellable
            drm { slug }
            regions { code }
            type { value }
          }
        }
      }
    }
  `;

  const response = await enebaGraphQL<{
    S_products: {
      edges: {
        node: EnebaCatalogProduct;
      }[];
    };
  }>(query);

  return catalogItems(response);
}
