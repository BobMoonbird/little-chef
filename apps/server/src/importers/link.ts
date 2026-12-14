import * as cheerio from "cheerio";
import dns from "node:dns/promises";
import net from "node:net";
import type { Draft, Ingredient, Step, Warning } from "@little-chef/shared";
import { fallbackStepTitle, findDurations, findTemperatureC, parseIngredientLine, parseIsoDuration } from "@little-chef/shared";
import { USER_AGENT } from "../images";

/** A schema.org Recipe as found in a page's JSON-LD. Loosely typed: sites vary a lot. */
type Json = Record<string, unknown>;

export interface PageRecipe {
  recipe: Json | null;
  title: string | null;
  siteName: string | null;
  /** Readable page text, for the Claude fallback when there is no structured recipe. */
  text: string;
  imageUrl: string | null;
}

/** Refuse to fetch addresses on the home network: the server sits inside it. */
export async function assertPublicUrl(raw: string): Promise<URL> {
  const url = new URL(raw);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Only web links can be imported.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  for (const { address } of addrs) {
    if (isPrivate(address)) throw new Error("That link points to a private network address.");
  }
  return url;
}

function isPrivate(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const v = ip.toLowerCase();
  return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80") || v.startsWith("::ffff:127.") || v.startsWith("::ffff:10.") || v.startsWith("::ffff:192.168.");
}

export async function fetchPage(rawUrl: string): Promise<{ html: string; finalUrl: string }> {
  let url = await assertPublicUrl(rawUrl);
  // Follow redirects by hand so every hop is checked.
  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(url, {
      redirect: "manual",
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en,es;q=0.8" },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = await assertPublicUrl(new URL(res.headers.get("location")!, url).toString());
      continue;
    }
    if (!res.ok) throw new Error(`The page answered ${res.status}. It may be paywalled or blocking readers.`);
    const html = await res.text();
    return { html: html.slice(0, 3_000_000), finalUrl: url.toString() };
  }
  throw new Error("Too many redirects.");
}

function asArray<T>(v: T | T[] | undefined | null): T[] {
  return v == null ? [] : Array.isArray(v) ? v : [v];
}

function isRecipeType(node: Json): boolean {
  return asArray(node["@type"] as string | string[]).some((t) => String(t).toLowerCase() === "recipe");
}

function findRecipeNode(node: unknown): Json | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const n of node) {
      const r = findRecipeNode(n);
      if (r) return r;
    }
    return null;
  }
  const obj = node as Json;
  if (isRecipeType(obj)) return obj;
  for (const key of ["@graph", "mainEntity", "mainEntityOfPage", "itemListElement"]) {
    const r = findRecipeNode(obj[key]);
    if (r) return r;
  }
  return null;
}

export function parsePage(html: string): PageRecipe {
  const $ = cheerio.load(html);
  let recipe: Json | null = null;
  $('script[type="application/ld+json"]').each((_, el) => {
    if (recipe) return;
    try {
      recipe = findRecipeNode(JSON.parse($(el).text().trim()));
    } catch {
      /* some sites ship invalid JSON-LD; ignore it */
    }
  });
  const siteName = $('meta[property="og:site_name"]').attr("content") ?? null;
  const imageUrl = $('meta[property="og:image"]').attr("content") ?? null;
  const title = $('meta[property="og:title"]').attr("content") ?? ($("title").text() || null);
  $("script, style, noscript, svg, nav, footer, header, iframe, form, aside").remove();
  const main = $("article").first().length ? $("article").first() : $("main").first().length ? $("main").first() : $("body");
  const text = main
    .text()
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim()
    .slice(0, 60_000);
  return { recipe, title, siteName, text, imageUrl };
}

const textOf = (v: unknown): string => {
  if (v == null) return "";
  if (typeof v === "string") return cheerio.load(v).text().replace(/\s+/g, " ").trim();
  if (typeof v === "object" && "text" in (v as Json)) return textOf((v as Json).text);
  if (typeof v === "object" && "name" in (v as Json)) return textOf((v as Json).name);
  return String(v);
};

function imageUrlOf(v: unknown): string | null {
  for (const x of asArray(v as unknown[])) {
    if (typeof x === "string") return x;
    if (x && typeof x === "object") {
      const u = (x as Json).url ?? (x as Json).contentUrl ?? (x as Json)["@id"];
      if (typeof u === "string") return u;
    }
  }
  return null;
}

export interface StructuredSteps {
  steps: Array<{ name: string | null; text: string; group: string | null; imageUrl: string | null }>;
}

/** Flatten recipeInstructions: strings, HowToStep, HowToSection with itemListElement. */
export function instructionsOf(recipe: Json): StructuredSteps["steps"] {
  const out: StructuredSteps["steps"] = [];
  const walk = (node: unknown, group: string | null) => {
    if (node == null) return;
    if (typeof node === "string") {
      // A single string may hold every step separated by new lines.
      for (const part of node.split(/\n+|(?<=\.)\s{2,}/).map((s) => textOf(s)).filter(Boolean)) out.push({ name: null, text: part, group, imageUrl: null });
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((n) => walk(n, group));
      return;
    }
    const obj = node as Json;
    const type = asArray(obj["@type"] as string[]).map(String);
    if (type.includes("HowToSection")) {
      walk(obj.itemListElement, textOf(obj.name) || group);
      return;
    }
    const text = textOf(obj.text ?? obj.description ?? obj.name);
    if (!text) return;
    const name = textOf(obj.name);
    out.push({ name: name && name !== text && name.length < 60 ? name : null, text, group, imageUrl: imageUrlOf(obj.image) });
  };
  walk(recipe.recipeInstructions, null);
  return out;
}

function servingsOf(v: unknown): number | null {
  for (const x of asArray(v as unknown[])) {
    const m = String(x).match(/\d+(?:[.,]\d+)?/);
    if (m) return Number(m[0].replace(",", "."));
  }
  return null;
}

/**
 * Build a draft from schema.org data without calling Claude for the recipe itself.
 * Step headers come from `titles` when given (a cheap model call), else from the
 * step's own name or its first words.
 */
export function draftFromStructured(
  recipe: Json,
  url: string,
  siteName: string | null,
  titles: string[] | null,
  images: { hero: string | null; steps: Array<string | null> },
): Draft {
  const warnings: Warning[] = [];

  const ingredients: Ingredient[] = asArray(recipe.recipeIngredient as string[]).map((line, i) => {
    const { ingredient, converted } = parseIngredientLine(textOf(line));
    if (converted) warnings.push({ path: `ingredients.${i}`, message: `Was "${ingredient.original}". Check` });
    if (ingredient.quantity == null && !/to taste|as needed|for (serving|garnish)|pinch/i.test(ingredient.original)) {
      warnings.push({ path: `ingredients.${i}`, message: "No amount found. Check" });
    }
    return ingredient;
  });

  const raw = instructionsOf(recipe);
  const steps: Step[] = raw.map((s, i) => {
    const d = findDurations(s.text)[0];
    const sid = images.steps[i];
    return {
      title: s.name ?? titles?.[i] ?? fallbackStepTitle(s.text),
      text: s.text,
      durationSec: d?.seconds ?? null,
      timerLabel: null,
      temperatureC: findTemperatureC(s.text),
      critical: null,
      imageIds: sid ? [sid] : [],
    };
  });
  if (!steps.length) warnings.push({ path: "steps", message: "No steps found on the page" });

  const servings = servingsOf(recipe.recipeYield);
  if (servings == null) warnings.push({ path: "servings", message: "Servings not given" });

  const author = asArray(recipe.author as unknown[]).map(textOf).filter(Boolean)[0] ?? null;
  const tags = [
    ...asArray(recipe.recipeCategory as string[]),
    ...String(recipe.keywords ?? "")
      .split(",")
      .slice(0, 4),
  ]
    .map((t) => textOf(t).toLowerCase())
    .filter((t) => t && t.length < 24);

  return {
    body: {
      title: textOf(recipe.name) || "Untitled recipe",
      servings,
      activeMin: parseIsoDuration(recipe.prepTime as string),
      totalMin:
        parseIsoDuration(recipe.totalTime as string) ??
        (((parseIsoDuration(recipe.prepTime as string) ?? 0) + (parseIsoDuration(recipe.cookTime as string) ?? 0)) || null),
      cuisine: asArray(recipe.recipeCuisine as string[]).map(textOf)[0] ?? null,
      tags: [...new Set(tags)].slice(0, 6),
      ingredients,
      steps,
    },
    source: { type: "link", name: siteName ?? new URL(url).hostname.replace(/^www\./, ""), author, url },
    warnings,
    sourceImageIds: images.hero ? [images.hero] : [],
    heroImageId: images.hero,
  };
}

export { imageUrlOf };
