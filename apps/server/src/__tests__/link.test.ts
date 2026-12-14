import { describe, expect, it } from "vitest";
import { draftFromStructured, instructionsOf, parsePage } from "../importers/link";

const HTML = `<html><head>
<meta property="og:site_name" content="Cooking For My Soul">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage","name":"x"},{"@type":"Recipe","name":"Braised Leeks with Brown Butter","author":{"@type":"Person","name":"Gwen"},"recipeYield":["4","4 servings"],"prepTime":"PT10M","cookTime":"PT40M","totalTime":"PT50M","recipeCuisine":["French"],"recipeCategory":["Side Dish"],"image":["https://example.com/leeks.jpg"],
"recipeIngredient":["4 large leeks, trimmed and halved","3 tbsp unsalted butter","1 cup chicken stock","1/2 cup grated parmesan","Salt to taste"],
"recipeInstructions":[{"@type":"HowToSection","name":"Braise","itemListElement":[{"@type":"HowToStep","text":"Brown the leeks cut side down in butter for 5 minutes."},{"@type":"HowToStep","name":"Add stock","text":"Pour in the stock, cover and braise at 180°C for 30-35 minutes.","image":"https://example.com/step2.jpg"}]}]}]}</script>
</head><body><article><h1>Braised leeks</h1><p>Some story</p></article></body></html>`;

describe("link import", () => {
  it("finds a Recipe inside @graph and builds a metric draft", () => {
    const page = parsePage(HTML);
    expect(page.recipe).not.toBeNull();
    expect(page.siteName).toBe("Cooking For My Soul");
    const steps = instructionsOf(page.recipe!);
    expect(steps).toHaveLength(2);
    expect(steps[0]).toMatchObject({ group: "Braise", name: null });
    expect(steps[1]).toMatchObject({ name: "Add stock", imageUrl: "https://example.com/step2.jpg" });

    const d = draftFromStructured(page.recipe!, "https://cookingformysoul.com/braised-leeks", page.siteName, ["Brown the leeks", "Add stock"], { hero: "img1", steps: [null, "img2"] });
    expect(d.body).toMatchObject({ title: "Braised Leeks with Brown Butter", servings: 4, activeMin: 10, totalMin: 50, cuisine: "French" });
    expect(d.body.ingredients[2]).toMatchObject({ quantity: 240, unit: "ml", name: "chicken stock" });
    expect(d.body.ingredients[3]).toMatchObject({ quantity: 50, unit: "g", name: "grated parmesan" });
    expect(d.body.steps[0]).toMatchObject({ title: "Brown the leeks", durationSec: 300, imageIds: [] });
    expect(d.body.steps[1]).toMatchObject({ title: "Add stock", durationSec: 1800, temperatureC: 180, imageIds: ["img2"] });
    expect(d.source).toMatchObject({ type: "link", name: "Cooking For My Soul", author: "Gwen" });
    expect(d.warnings.map((w) => w.path)).toEqual(["ingredients.2", "ingredients.3"]);
    expect(d.heroImageId).toBe("img1");
  });

  it("falls back to page text when there is no structured recipe", () => {
    const page = parsePage("<html><body><nav>menu</nav><article><p>Mix flour</p></article></body></html>");
    expect(page.recipe).toBeNull();
    expect(page.text).toBe("Mix flour");
  });
});
