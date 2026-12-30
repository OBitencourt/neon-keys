import type { Listing, Scope } from "./catalogImport";

// Dados de demonstração independentes dos IDs e credenciais das duas contas.
export const demoScope: Scope = { environment: "sandbox", accountRef: "synthetic-catalog-v1" };

function game(code: string, title: string, drm: string, region: string, amount: number,
  type = "GAME", status = "ACTIVE"): Listing {
  return {
    ...demoScope, id: "demo-" + code,
    product: {
      id: "item-" + code, name: "[TEST] " + title, slug: code,
      drm: { slug: drm }, regions: [{ code: region }], type: { value: type }, isSellable: status !== "BLOCKED",
    },
    price: { currency: "EUR", amount }, status, enabled: status === "ACTIVE",
    blocked: status === "BLOCKED", hidden: false,
    onHand: 3, onHold: 0, unitsSold: 0, declaredStock: null,
  };
}

export const demoListings = [
  game("orbit", "Orbit Rally", "steam", "global", 1299),
  game("orbit-deluxe", "Orbit Rally Deluxe", "steam", "united_kingdom", 1899),
  game("harbor", "Harbor Signal", "gog", "poland", 690),
  game("pulse", "Pulse Station", "xbox", "brazil", 999),
  game("grove", "Copper Grove", "uplay", "europe", 790),
  game("moon", "Low Moon", "steam", "row", 620),
  game("relay", "Night Relay", "windows_store", "latam", 545),
  game("drift", "Drift Horizon", "steam", "latam", 875),
  game("fields", "Sky Fields", "giants software", "global", 850, "GAME", "INACTIVE"),
  game("circuit", "Circuit Seven", "steam", "turkey", 1300, "GAME", "BLOCKED"),
  game("rift", "Rift Credits", "riot games", "united_states", 750, "GAME_POINTS"),
  game("pass", "Orbit Rally Season Pass", "steam", "argentina", 350, "DLC"),
];
