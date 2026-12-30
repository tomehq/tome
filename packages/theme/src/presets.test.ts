import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
import { firstPaint } from "../../core/src/static-pages.js";
import { TomeConfigSchema } from "../../core/src/config.js";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { Shell } from "./Shell.js";
import { THEME_PRESETS } from "./presets.js";
import type { PresetName } from "./presets.js";

const TOKEN_KEYS = [
  "bg", "sf", "sfH", "bd",
  "tx", "tx2", "txM",
  "ac", "acD", "acT",
  "cdBg", "cdTx", "sbBg", "hdBg",
] as const;

const FONT_KEYS = ["heading", "body", "code"] as const;

const PRESET_NAMES: PresetName[] = ["amber", "editorial", "cipher", "mint"];

describe("THEME_PRESETS", () => {
  it("matches the color and font tables in the theme reference", () => {
    const reference = readFileSync(resolve(__dirname, "../../docs/pages/v3/reference/theme-presets.md"), "utf8");
    const sections = reference.split(/^## /m).slice(1);
    expect(sections).toHaveLength(Object.keys(THEME_PRESETS).length);
    for (const [name, preset] of Object.entries(THEME_PRESETS)) {
      const section = sections.find(text => text.split("\n", 1)[0].toLowerCase() === name);
      expect(section, name).toBeDefined();
      const [, dark, light, fonts] = section!.split(/^### (?:Dark mode|Light mode|Fonts)$/m);
      for (const [mode, table] of [["dark", dark], ["light", light]] as const) {
        const rows = table.matchAll(/^\| `--(\w+)` \| `([^`]+)` \|/gm);
        const tokens = Object.fromEntries(Array.from(rows, ([, key, value]) => [key, value]));
        expect(tokens, `${name} ${mode}`).toEqual(preset[mode]);
      }
      for (const [key, family] of Object.entries(preset.fonts)) {
        expect(fonts, name).toContain(`| \`--font-${key}\` | \`'${family}',`);
      }
    }
  });

  it("contains all presets", () => {
    expect(THEME_PRESETS).toHaveProperty("amber");
    expect(THEME_PRESETS).toHaveProperty("editorial");
    expect(THEME_PRESETS).toHaveProperty("cipher");
    expect(THEME_PRESETS).toHaveProperty("mint");
  });

  for (const name of PRESET_NAMES) {
    describe(`${name} preset`, () => {
      it("has dark and light token sets", () => {
        expect(THEME_PRESETS[name]).toHaveProperty("dark");
        expect(THEME_PRESETS[name]).toHaveProperty("light");
      });

      for (const mode of ["dark", "light"] as const) {
        describe(`${mode} tokens`, () => {
          it(`has all 14 token properties`, () => {
            const tokens = THEME_PRESETS[name][mode];
            for (const key of TOKEN_KEYS) {
              expect(tokens).toHaveProperty(key);
              expect(typeof tokens[key]).toBe("string");
              expect(tokens[key].length).toBeGreaterThan(0);
            }
          });

          it("has exactly 14 token properties", () => {
            const tokens = THEME_PRESETS[name][mode];
            expect(Object.keys(tokens)).toHaveLength(14);
          });
        });
      }

      describe("fonts", () => {
        it("has heading, body, and code font families defined", () => {
          const fonts = THEME_PRESETS[name].fonts;
          for (const key of FONT_KEYS) {
            expect(fonts).toHaveProperty(key);
            expect(typeof fonts[key]).toBe("string");
            expect(fonts[key].length).toBeGreaterThan(0);
          }
        });
      });
    });
  }
});

it("requests exactly the preset fonts and known custom families", () => {
  function families(preset: string, fonts = {}) {
    const html = firstPaint(TomeConfigSchema.parse({ theme: { preset, fonts } }));
    const params = new URL(html.match(/href="([^"]+)"/)![1]).searchParams;
    return params.getAll("family").map(value => value.split(":")[0]).sort();
  }
  for (const [preset, { fonts }] of Object.entries(THEME_PRESETS)) {
    expect(families(preset)).toEqual([...new Set(Object.values(fonts))].sort());
  }
  expect(families("carbon", { heading: "Outfit", body: "Custom font", code: "Geist Mono" }))
    .toEqual(["Geist", "Geist Mono", "Outfit"]);
});

function rgb(hex: string) {
  const digits = hex.slice(1);
  const full = digits.length === 3 ? digits.replace(/./g, "$&$&") : digits;
  return full.match(/../g)!.map(pair => parseInt(pair, 16));
}

function contrast(a: number[], b: number[]) {
  function lightness(color: number[]) {
    return color.reduce((sum, channel, i) => {
      const s = channel / 255;
      const linear = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      return sum + linear * [0.2126, 0.7152, 0.0722][i];
    }, 0.05);
  }
  const ratio = lightness(a) / lightness(b);
  return Math.max(ratio, 1 / ratio);
}

it("keeps text, tinted labels and accent fills at 4.5:1 in every preset and mode", () => {
  for (const [preset, palette] of Object.entries(THEME_PRESETS)) {
    const host = document.createElement("div");
    host.innerHTML = renderToString(createElement(Shell, {
      config: { name: "Docs", theme: { preset } }, navigation: [], headings: [], allPages: [],
      currentPageId: "intro", pageTitle: "Intro", pageHtml: "", onNavigate() {},
    }));
    const style = host.querySelector<HTMLElement>(".tome-grain")!.style;
    for (const mode of ["light", "dark"] as const) {
      const t = palette[mode];
      for (const fg of ["txM", "tx2", "tx", "ac"] as const) {
        for (const bg of ["bg", "sf", "sfH", "cdBg", "sbBg"] as const) {
          expect(contrast(rgb(t[fg]), rgb(t[bg])), `${preset} ${mode} ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      const tint = t.acD.slice(5, -1).split(",").map(Number);
      for (const bg of [t.bg, t.sf]) {
        const fill = rgb(bg).map((c, i) => c * (1 - tint[3]) + tint[i] * tint[3]);
        expect(contrast(rgb(t.acT), fill), `${preset} ${mode} acT`).toBeGreaterThanOrEqual(4.5);
      }
      const foreground = style.getPropertyValue(mode === "dark" ? "--dark-acF" : "--acF");
      expect(contrast(rgb(foreground), rgb(t.ac)), `${preset} ${mode} acF`).toBeGreaterThanOrEqual(4.5);
    }
  }
});
