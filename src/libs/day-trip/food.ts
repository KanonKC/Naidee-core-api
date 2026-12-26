/** Words in a title, tag or category that suggest you can eat there. */
const FOOD_PATTERN =
    /food|eat|restaurant|cafe|café|coffee|brunch|lunch|dinner|dessert|bakery|bar\b|street ?food|อาหาร|ร้านอาหาร|กิน|คาเฟ่|กาแฟ|ขนม|ของหวาน|ตลาด|มื้อ|บุฟเฟ่ต์/i;

export function looksLikeFood(event: { title: string | null; categories: string[]; tags: string[] }): boolean {
    if (event.categories.includes("market")) return true;
    return [event.title ?? "", ...event.tags].some((text) => FOOD_PATTERN.test(text));
}

/** Meal times the "no food stop" warning looks at, minutes after midnight. */
export const MEAL_WINDOWS = [
    { name: "lunch", from: 11 * 60, to: 14 * 60 },
    { name: "dinner", from: 17 * 60, to: 20 * 60 }
] as const;
