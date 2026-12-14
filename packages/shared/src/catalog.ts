/**
 * The ingredient catalogue: how a name is normalised into a key, which store
 * section it is bought in, and whether it is a "keeper" that the pantry tracks.
 *
 * Boris's pantry tracks keepers only (dry goods, spices and sauces, freezer and
 * long-life fridge items). Fresh food reaches the shopping list from the week's
 * recipes instead. All of this is deterministic code, never the model.
 */

export const SECTIONS = ["produce", "bakery", "meat", "dairy", "dry", "spices", "frozen", "drinks", "household", "other"] as const;
export type Section = (typeof SECTIONS)[number];
export const SECTION_LABEL: Record<Section, string> = {
  produce: "Fruit & veg",
  bakery: "Bakery",
  meat: "Meat & fish",
  dairy: "Dairy & eggs",
  dry: "Dry goods",
  spices: "Spices & sauces",
  frozen: "Frozen",
  drinks: "Drinks",
  household: "Household",
  other: "Other",
};

export const PLACES = ["fridge", "freezer", "dry", "spices"] as const;
export type Place = (typeof PLACES)[number];
export const PLACE_LABEL: Record<Place, string> = { fridge: "Fridge", freezer: "Freezer", dry: "Dry", spices: "Spices & sauces" };

/** Where a keeper bought in a section is kept, when the catalogue doesn't say. */
const PLACE_FOR_SECTION: Partial<Record<Section, Place>> = { dry: "dry", spices: "spices", frozen: "freezer", dairy: "fridge" };

/** Words dropped from a name before matching: size, freshness and prep, not identity. */
const NOISE = new Set([
  "fresh", "freshly", "large", "small", "medium", "big", "ripe", "good", "quality", "organic", "free", "range", "finely",
  "roughly", "coarsely", "grated", "sliced", "minced", "peeled", "a", "of", "some", "few", "extra",
  "cold", "warm", "room", "temperature", "softened", "melted", "unsalted", "salted", "boneless", "skinless", "whole", "full",
  "fat", "low", "best", "plain", "to", "taste", "for", "serving", "garnish", "optional", "about",
]);

/** Different names for the same thing, mapped to one key. */
const ALIASES: Record<string, string> = {
  "heavy cream": "double cream", "whipping cream": "double cream", "heavy whipping cream": "double cream", cream: "double cream",
  scallion: "spring onion", "green onion": "spring onion", cilantro: "coriander", "coriander leaf": "coriander",
  eggplant: "aubergine", zucchini: "courgette", "bell pepper": "pepper", "red pepper": "pepper", capsicum: "pepper",
  "all purpose flour": "flour", "all-purpose flour": "flour", "plain flour": "flour", "white flour": "flour", "00 flour": "flour",
  "confectioner sugar": "icing sugar", "powdered sugar": "icing sugar", "caster sugar": "sugar", "granulated sugar": "sugar", "white sugar": "sugar",
  garbanzo: "chickpea", "garbanzo bean": "chickpea", "parmigiano reggiano": "parmesan", "parmigiano": "parmesan", "grana padano": "parmesan",
  "kosher salt": "salt", "sea salt": "salt", "table salt": "salt", "fine salt": "salt", "flaky salt": "salt", "flaky sea salt": "salt",
  "black peppercorn": "black pepper", peppercorn: "black pepper", pepper: "pepper",
  "extra virgin olive oil": "olive oil", "virgin olive oil": "olive oil", evoo: "olive oil",
  "vegetable oil": "neutral oil", "sunflower oil": "neutral oil", "canola oil": "neutral oil", "rapeseed oil": "neutral oil",
  "tinned tomato": "chopped tomato", "canned tomato": "chopped tomato", "diced tomato": "chopped tomato", "crushed tomato": "chopped tomato",
  "tomato puree": "tomato paste", "corn starch": "cornflour", cornstarch: "cornflour", "baking soda": "bicarbonate of soda",
  "chicken broth": "chicken stock", "beef broth": "beef stock", "vegetable broth": "vegetable stock", "stock cube": "stock cube",
  "egg yolk": "egg", "egg white": "egg", "spaghetti": "spaghetti", "dijon": "dijon mustard",
};

/**
 * Normalise an ingredient name into its matching key: lower case, no accents,
 * no prep or size words, singular, aliases resolved, and folded into the
 * catalogue name it contains ("baby spinach" → spinach, "crushed garlic" → garlic).
 */
export function ingredientKey(name: string): string {
  const k = baseKey(name);
  return lookup(k)?.key ?? k;
}

function baseKey(name: string): string {
  let s = name
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/\([^)]*\)/g, " ")
    .split(/[,;]/)[0]!
    .replace(/[^a-z0-9' -]/g, " ")
    .replace(/'/g, "");
  const words = s.split(/\s+/).filter((w) => w && !NOISE.has(w)).map(singular);
  s = words.join(" ").trim() || name.toLowerCase().trim();
  return ALIASES[s] ?? s;
}

function singular(w: string): string {
  if (w.length <= 3 || /(ss|us|is|ous)$/.test(w)) return w;
  if (/ies$/.test(w)) return w.slice(0, -3) + "y";
  if (/(oes|ches|shes|xes|sses)$/.test(w)) return w.slice(0, -2);
  if (/ves$/.test(w) && !/(chives|olives|cloves)$/.test(w)) return w.slice(0, -3) + "f";
  if (w.endsWith("s")) return w.slice(0, -1);
  return w;
}

/** A catalogue entry: section, where it is kept if it's a keeper (null = fresh), staple, always have. */
interface Entry {
  section: Section;
  place: Place | null;
  staple: boolean;
  basic: boolean;
}

// name | section | place ("-" = fresh) | flags (s = staple, b = always have)
const TABLE = `
salt|spices|spices|b
water|other|-|b
ice|frozen|-|b
black pepper|spices|spices|s
olive oil|dry|dry|s
neutral oil|dry|dry|s
sesame oil|spices|spices|
butter|dairy|fridge|s
egg|dairy|fridge|s
parmesan|dairy|fridge|s
pecorino|dairy|fridge|
pecorino romano|dairy|fridge|
cheddar|dairy|fridge|
gruyere|dairy|fridge|
feta|dairy|fridge|
halloumi|dairy|fridge|
mozzarella|dairy|-|
ricotta|dairy|-|
milk|dairy|-|
double cream|dairy|-|
single cream|dairy|-|
creme fraiche|dairy|-|
sour cream|dairy|-|
yoghurt|dairy|-|
yogurt|dairy|-|
greek yoghurt|dairy|-|
mascarpone|dairy|-|
dijon mustard|spices|fridge|s
wholegrain mustard|spices|fridge|
mustard|spices|fridge|
mayonnaise|spices|fridge|
white miso|spices|fridge|
miso|spices|fridge|
gochujang|spices|fridge|
harissa|spices|fridge|
capers|spices|fridge|
caper|spices|fridge|
anchovy|spices|fridge|
olive|spices|fridge|
pancetta|meat|fridge|
guanciale|meat|fridge|
bacon|meat|-|
chorizo|meat|fridge|
lemon|produce|-|
lime|produce|-|
orange|produce|-|
apple|produce|-|
banana|produce|-|
onion|produce|dry|s
red onion|produce|dry|
shallot|produce|dry|
garlic|produce|dry|s
ginger|produce|fridge|
potato|produce|dry|
sweet potato|produce|-|
carrot|produce|-|
celery|produce|-|
leek|produce|-|
fennel|produce|-|
courgette|produce|-|
aubergine|produce|-|
pepper|produce|-|
chilli|produce|-|
tomato|produce|-|
cherry tomato|produce|-|
cucumber|produce|-|
spinach|produce|-|
kale|produce|-|
cabbage|produce|-|
broccoli|produce|-|
cauliflower|produce|-|
mushroom|produce|-|
spring onion|produce|-|
lettuce|produce|-|
rocket|produce|-|
avocado|produce|-|
pea|frozen|freezer|
parsley|produce|-|
coriander|produce|-|
basil|produce|-|
mint|produce|-|
dill|produce|-|
chive|produce|-|
chives|produce|-|
thyme|produce|-|
rosemary|produce|-|
sage|produce|-|
bay leaf|spices|spices|
chicken|meat|-|
chicken breast|meat|-|
chicken thigh|meat|-|
beef|meat|-|
mince|meat|-|
beef mince|meat|-|
pork|meat|-|
lamb|meat|-|
sausage|meat|-|
salmon|meat|-|
cod|meat|-|
prawn|meat|-|
shrimp|meat|-|
mussel|meat|-|
bread|bakery|-|
baguette|bakery|-|
sourdough|bakery|-|
tortilla|bakery|-|
breadcrumb|dry|dry|
panko|dry|dry|
flour|dry|dry|s
bread flour|dry|dry|
self raising flour|dry|dry|
cornflour|dry|dry|
sugar|dry|dry|s
brown sugar|dry|dry|
icing sugar|dry|dry|
honey|dry|dry|
maple syrup|dry|dry|
baking powder|dry|dry|
bicarbonate of soda|dry|dry|
yeast|dry|dry|
vanilla extract|spices|spices|
cocoa|dry|dry|
chocolate|dry|dry|
oat|dry|dry|
rice|dry|dry|s
risotto rice|dry|dry|
arborio rice|dry|dry|
basmati rice|dry|dry|
pasta|dry|dry|s
spaghetti|dry|dry|
penne|dry|dry|
rigatoni|dry|dry|
linguine|dry|dry|
tagliatelle|dry|dry|
noodle|dry|dry|
couscous|dry|dry|
quinoa|dry|dry|
lentil|dry|dry|
chickpea|dry|dry|
bean|dry|dry|
cannellini bean|dry|dry|
chopped tomato|dry|dry|s
passata|dry|dry|
tomato paste|dry|dry|
coconut milk|dry|dry|
chicken stock|dry|dry|
beef stock|dry|dry|
vegetable stock|dry|dry|
stock cube|dry|dry|
stock|dry|dry|
wine|drinks|dry|
white wine|drinks|dry|
red wine|drinks|dry|
vinegar|spices|spices|
white wine vinegar|spices|spices|
red wine vinegar|spices|spices|
balsamic vinegar|spices|spices|
sherry vinegar|spices|spices|
rice vinegar|spices|spices|
soy sauce|spices|spices|s
fish sauce|spices|spices|
worcestershire sauce|spices|spices|
hot sauce|spices|spices|
tahini|spices|spices|
peanut butter|spices|dry|
nut|dry|dry|
almond|dry|dry|
walnut|dry|dry|
pine nut|dry|dry|
sesame seed|spices|spices|
paprika|spices|spices|
smoked paprika|spices|spices|
cumin|spices|spices|
ground coriander|spices|spices|
white pepper|spices|spices|
chilli oil|spices|spices|
butter bean|dry|dry|
beef tomato|produce|-|
coriander seed|spices|spices|
turmeric|spices|spices|
cinnamon|spices|spices|
nutmeg|spices|spices|
chilli flake|spices|spices|
red pepper flake|spices|spices|
cayenne|spices|spices|
oregano|spices|spices|
dried oregano|spices|spices|
dried thyme|spices|spices|
garam masala|spices|spices|
curry powder|spices|spices|
saffron|spices|spices|
star anise|spices|spices|
clove|spices|spices|
cardamom|spices|spices|
fennel seed|spices|spices|
mustard seed|spices|spices|
peas|frozen|freezer|
frozen pea|frozen|freezer|
ice cream|frozen|freezer|
puff pastry|frozen|freezer|
kitchen roll|household|-|
foil|household|-|
baking paper|household|-|
washing up liquid|household|-|
`;

const CATALOG = new Map<string, Entry>();
for (const line of TABLE.trim().split("\n")) {
  const [name, section, place, flags = ""] = line.split("|");
  CATALOG.set(baseKey(name!), { section: section as Section, place: place === "-" ? null : (place as Place), staple: flags.includes("s"), basic: flags.includes("b") });
}

/**
 * Look a key up in the catalogue: exact first, then the longest catalogue name
 * that appears as whole words inside it ("smoked sweet paprika" → paprika).
 */
export function lookup(key: string): (Entry & { key: string }) | null {
  const exact = CATALOG.get(key);
  if (exact) return { ...exact, key };
  const words = ` ${key} `;
  let best: [string, Entry] | null = null;
  for (const [k, e] of CATALOG) {
    if (words.includes(` ${k} `) && (!best || k.length > best[0].length)) best = [k, e];
  }
  return best ? { ...best[1], key: best[0] } : null;
}

/** Store section for a name, from the catalogue; "other" when unknown. */
export function guessSection(key: string): Section {
  return lookup(key)?.section ?? "other";
}

/** Where a keeper is kept, or null when the catalogue says it is fresh food. */
export function guessPlace(key: string): Place | null {
  const e = lookup(key);
  if (e) return e.place;
  return null;
}

/** Place for a keeper the person adds by hand, even when the catalogue has no opinion. */
export function placeForNew(key: string, section?: Section): Place {
  return guessPlace(key) ?? PLACE_FOR_SECTION[section ?? guessSection(key)] ?? "dry";
}

export function isBasic(key: string): boolean {
  return lookup(key)?.basic ?? false;
}

/** Common keepers offered on the first-fill screen, by catalogue order. */
export function commonStaples(): string[] {
  return [...CATALOG.entries()].filter(([, e]) => e.staple && e.place).map(([k]) => k);
}

/** Display name from a key: first letter capitalised. */
export function displayName(key: string): string {
  return key.charAt(0).toUpperCase() + key.slice(1);
}
