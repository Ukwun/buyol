export const marketplaceCategories = [
  { id: "fashion", name: "Fashion", keywords: ["fashion", "dress", "shirt", "clothing", "handbag", "bag", "jewelry", "women", "men"] },
  { id: "electronics", name: "Electronics", keywords: ["smart watch", "watch", "headphone", "earbud", "speaker", "phone", "tablet", "charger", "keyboard", "camera"] },
  { id: "footwear", name: "Footwear", keywords: ["shoe", "sneaker", "slipper", "sandal", "boot"] },
  { id: "home", name: "Home & Living", keywords: ["home", "decor", "furniture", "storage", "organizer", "lamp", "kitchen", "bedding"] },
  { id: "beauty", name: "Beauty & Care", keywords: ["beauty", "cosmetic", "makeup", "skin", "hair", "serum"] },
  { id: "travel", name: "Travel", keywords: ["travel", "backpack", "luggage", "suitcase", "outdoor"] },
] as const;

export function marketplaceCategoryIds(text: string): string[] {
  const normalized = text.toLowerCase();
  const matches = marketplaceCategories.filter((category) => category.keywords.some((keyword) => normalized.includes(keyword))).map((category) => category.id);
  return matches.length ? matches : ["featured"];
}
