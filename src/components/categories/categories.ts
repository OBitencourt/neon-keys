export interface Category {
  id: string;
  label: string;
  image: string;
  href: string;
  featured?: boolean; // aparece na home
}

export const categories: Category[] = [
  { id: "action", label: "ACTION", image: "/action-category.png", href: "/shop?genre=Action", featured: true },
  { id: "racing", label: "RACING", image: "/race-category.png", href: "/shop?genre=Racing", featured: true },
  { id: "rpg", label: "RPG", image: "/rpg-category.png", href: "/shop?genre=RPG", featured: true },
  { id: "strategy", label: "STRATEGY", image: "/strategy-category.png", href: "/shop?genre=Strategy", featured: true },
  { id: "simulation", label: "SIMULATION", image: "/simulation-category.png", href: "/shop?genre=Simulation", featured: true },
  { id: "adventure", label: "ADVENTURE", image: "/open-world-category.png", href: "/shop?genre=Adventure", featured: true },
  { id: "sports", label: "SPORTS", image: "/multiplayer-category.png", href: "/shop?genre=Sports" },
  { id: "other", label: "OTHER", image: "/casual-category.png", href: "/shop?genre=Other" },
];
