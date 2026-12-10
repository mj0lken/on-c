import { describe, expect, it } from 'vitest';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function extractSuffixedHexTokens(
  block: string,
  suffix: '-light' | '-dark'
): Record<string, string> {
  const tokens: Record<string, string> = {};
  const re = new RegExp(`(--[a-z0-9-]+${suffix})\\s*:\\s*(#[0-9a-fA-F]{3,6})\\b`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(block)) !== null) {
    tokens[m[1]] = m[2];
  }
  return tokens;
}

function extractLightDarkPairs(
  cssSlice: string
): Array<{ name: string; light: string; dark: string }> {
  const pairs: Array<{ name: string; light: string; dark: string }> = [];
  const re =
    /(--[a-z0-9-]+)\s*:\s*light-dark\(\s*(#[0-9a-fA-F]{3,6})\s*,\s*(#[0-9a-fA-F]{3,6})\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cssSlice)) !== null) {
    pairs.push({ name: m[1], light: m[2], dark: m[3] });
  }
  return pairs;
}

describe('Accessibility Mode (AA) WCAG 2.2 contrast tokens', () => {
  it('meets >= 4.5:1 for all AA light and dark calculator text and unit-hue tokens', async () => {
    const fsMod = (await import(/* @vite-ignore */ 'node:' + 'fs')) as {
      readFileSync: (p: URL, enc: 'utf8') => string;
    };
    const appCss = fsMod.readFileSync(new URL('./app.css', import.meta.url), 'utf8');
    const a11yStart = appCss.indexOf(".calculator-theme-scope[data-a11y='on'] {");
    expect(a11yStart).toBeGreaterThan(0);
    const a11yBlockEnd = appCss.indexOf('}', a11yStart);
    const a11yBlock = appCss.slice(a11yStart, a11yBlockEnd);

    const lightTokens = extractSuffixedHexTokens(a11yBlock, '-light');
    const darkTokens = extractSuffixedHexTokens(a11yBlock, '-dark');
    expect(Object.keys(lightTokens).length).toBeGreaterThanOrEqual(10);
    expect(Object.keys(darkTokens).length).toBeGreaterThanOrEqual(7);

    const lightSurfaces = ['#ffffff', '#f4f4f6'];
    const darkSurfaces = ['#1f2023', '#292a2e'];

    for (const [name, hex] of Object.entries(lightTokens)) {
      const minRatio = name.includes('border') ? 3.0 : 4.5;
      for (const bg of lightSurfaces) {
        expect(contrastRatio(hex, bg), `light ${name} (${hex}) on ${bg}`).toBeGreaterThanOrEqual(
          minRatio
        );
      }
    }
    for (const [name, hex] of Object.entries(darkTokens)) {
      const minRatio = name.includes('border') ? 3.0 : 4.5;
      for (const bg of darkSurfaces) {
        expect(contrastRatio(hex, bg), `dark ${name} (${hex}) on ${bg}`).toBeGreaterThanOrEqual(
          minRatio
        );
      }
    }

    const unitPairs = extractLightDarkPairs(appCss.slice(a11yBlockEnd));
    expect(unitPairs.length).toBe(12);
    for (const { name, light, dark } of unitPairs) {
      for (const bg of lightSurfaces) {
        expect(
          contrastRatio(light, bg),
          `unit light ${name} (${light}) on ${bg}`
        ).toBeGreaterThanOrEqual(4.5);
      }
      for (const bg of darkSurfaces) {
        expect(
          contrastRatio(dark, bg),
          `unit dark ${name} (${dark}) on ${bg}`
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('meets >= 4.5:1 for all AA landing page tokens and >= 3:1 for focus rings', async () => {
    const fsMod = (await import(/* @vite-ignore */ 'node:' + 'fs')) as {
      readFileSync: (p: URL, enc: 'utf8') => string;
    };
    const landingCss = fsMod.readFileSync(new URL('./landing.css', import.meta.url), 'utf8');
    const focusCss = fsMod.readFileSync(new URL('./focus-tokens.css', import.meta.url), 'utf8');

    const landingStart = landingCss.indexOf(".landing-page[data-a11y='on'] {");
    expect(landingStart).toBeGreaterThan(0);
    const landingEnd = landingCss.indexOf('}', landingStart);
    const landingBlock = landingCss.slice(landingStart, landingEnd);

    const lightLanding = extractSuffixedHexTokens(landingBlock, '-light');
    const darkLanding = extractSuffixedHexTokens(landingBlock, '-dark');
    expect(Object.keys(lightLanding).length).toBeGreaterThanOrEqual(2);
    expect(Object.keys(darkLanding).length).toBeGreaterThanOrEqual(2);

    for (const [name, hex] of Object.entries(lightLanding)) {
      expect(contrastRatio(hex, '#f6f6f8'), `landing light ${name}`).toBeGreaterThanOrEqual(4.5);
    }
    for (const [name, hex] of Object.entries(darkLanding)) {
      expect(contrastRatio(hex, '#111214'), `landing dark ${name}`).toBeGreaterThanOrEqual(4.5);
    }

    const focusLight = extractSuffixedHexTokens(focusCss, '-light');
    const focusDark = extractSuffixedHexTokens(focusCss, '-dark');
    expect(focusLight['--focus-ring-color-light']).toBeDefined();
    expect(focusDark['--focus-ring-color-dark']).toBeDefined();
    expect(contrastRatio(focusLight['--focus-ring-color-light'], '#ffffff')).toBeGreaterThanOrEqual(
      3.0
    );
    expect(contrastRatio(focusDark['--focus-ring-color-dark'], '#1f2023')).toBeGreaterThanOrEqual(
      3.0
    );
  });
});
