import { describe, expect, it } from 'vitest';
import unicodeMap from '@fontsource/ibm-plex-mono/unicode.json';

describe('IBM Plex Mono WOFF2 Latin subset font rules', () => {
  it('declares exactly 6 WOFF2-only @font-face rules matching unicode.json', async () => {
    const fsMod = (await import(/* @vite-ignore */ 'node:' + 'fs')) as {
      readFileSync: (path: URL, encoding: 'utf8') => string;
      existsSync: (path: URL) => boolean;
    };
    const fontsCss = fsMod.readFileSync(new URL('./fonts.css', import.meta.url), 'utf8');

    const blocks = [...fontsCss.matchAll(/@font-face\s*\{([\s\S]*?)\}/g)].map((m) => m[1]);
    expect(blocks).toHaveLength(6);

    const seen = new Set<string>();
    for (const block of blocks) {
      expect(block).toContain("format('woff2')");
      expect(block).not.toMatch(/\.woff['")]/);

      const weight = /font-weight:\s*(\d+)/.exec(block)?.[1];
      const urlMatch = /url\(['"](@fontsource\/ibm-plex-mono\/files\/([^'"]+\.woff2))['"]\)/.exec(
        block
      );
      const range = /unicode-range:\s*([^;]+);/.exec(block)?.[1]?.trim();

      expect(weight).toBeDefined();
      expect(urlMatch).not.toBeNull();
      expect(range).toBeDefined();

      const fileName = urlMatch![2];
      const subset = fileName.includes('latin-ext') ? 'latin-ext' : 'latin';
      expect(range).toBe(unicodeMap[subset]);

      const diskUrl = new URL(`../../node_modules/${urlMatch![1]}`, import.meta.url);
      expect(fsMod.existsSync(diskUrl)).toBe(true);

      seen.add(`${weight}:${subset}`);
    }

    expect(seen).toEqual(
      new Set([
        '400:latin',
        '400:latin-ext',
        '500:latin',
        '500:latin-ext',
        '600:latin',
        '600:latin-ext',
      ])
    );
  });
});
