/** What the food map needs in more than one place. */

/** The first category of a place is its main one. Same list as Ingestion's allowedFoodCategories. */
export const FOOD_CATEGORIES = [
  "bakery",
  "ice_cream",
  "dessert",
  "drinks",
  "cafe",
  "thai",
  "japanese",
  "korean",
  "chinese",
  "western",
] as const;
export type FoodCategory = (typeof FOOD_CATEGORIES)[number];
