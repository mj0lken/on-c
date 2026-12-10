import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin, searchForWorkspaceRoot } from 'vite';
import react from '@vitejs/plugin-react';

const host = process.env.TAURI_DEV_HOST;
const rawBase = process.env.VITE_BASE_PATH?.trim();
const normalizedBase = rawBase ? (rawBase.endsWith('/') ? rawBase : `${rawBase}/`) : './';

function resolveAppVersion(): string {
  const envVersion = process.env.VERSION?.trim().replace(/^v/i, '');
  if (envVersion) return envVersion;
  try {
    const tag = execFileSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v*'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (tag) return tag.replace(/^v/i, '');
  } catch {
    // Fall through to package.json version when no git tags exist
  }
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')) as {
      version?: string;
    };
    if (pkg.version) return pkg.version;
  } catch {
    // Ignore
  }
  return '1.0.0';
}

function injectHeadLinks(html: string, links: readonly string[]): string {
  const missing = links.filter((tag) => !html.includes(tag));
  if (missing.length === 0) return html;
  return html.replace('</head>', `    ${missing.join('\n    ')}\n  </head>`);
}

/**
 * Emits `dist/app/index.html` and `dist/404.html` for static web hosts (GitHub Pages)
 * so direct visits or refreshes on `/app` (e.g. `https://mj0lken.github.io/on-c/app`)
 * return HTTP 200 with zero redirect flash, and injects same-origin preloads for
 * `LandingPage` JS/CSS (all web HTML routes) and `LiveTutorialController` (root `/` only).
 */
function spaAppRoutePlugin(): Plugin {
  let outDir = 'dist';
  let landingJsFile: string | null = null;
  let landingCssFiles: string[] = [];
  let tutorialJsFile: string | null = null;

  return {
    name: 'onc-spa-app-route',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    transformIndexHtml(html, ctx) {
      if (!ctx.server) return html;
      return html.replace("script-src 'self';", "script-src 'self' 'unsafe-inline';");
    },
    generateBundle(_options, bundle) {
      if (normalizedBase === './') return;
      landingJsFile = null;
      landingCssFiles = [];
      tutorialJsFile = null;

      for (const output of Object.values(bundle)) {
        if (output.type === 'chunk') {
          const facade = output.facadeModuleId?.replace(/\\/g, '/') ?? '';
          if (facade.endsWith('/src/components/LandingPage.tsx') || output.name === 'LandingPage') {
            landingJsFile = output.fileName;
            const importedCss = (output as { viteMetadata?: { importedCss?: Set<string> } })
              .viteMetadata?.importedCss;
            if (importedCss) {
              for (const css of importedCss) {
                if (!landingCssFiles.includes(css)) landingCssFiles.push(css);
              }
            }
          } else if (
            facade.endsWith('/src/components/LiveTutorialController.tsx') ||
            output.name === 'LiveTutorialController'
          ) {
            tutorialJsFile = output.fileName;
          }
        }
      }

      if (landingCssFiles.length === 0) {
        for (const output of Object.values(bundle)) {
          if (
            output.type === 'asset' &&
            output.fileName.endsWith('.css') &&
            /LandingPage[^/]*\.css$/i.test(output.fileName)
          ) {
            landingCssFiles.push(output.fileName);
          }
        }
      }
    },
    closeBundle() {
      if (normalizedBase === './') return;
      const indexFile = path.join(outDir, 'index.html');
      if (!fs.existsSync(indexFile)) return;
      const baseHtml = fs.readFileSync(indexFile, 'utf8');

      const landingLinks: string[] = [];
      if (landingJsFile) {
        landingLinks.push(
          `<link rel="modulepreload" crossorigin href="${normalizedBase}${landingJsFile}">`
        );
      }
      for (const cssFile of landingCssFiles) {
        landingLinks.push(
          `<link rel="preload" as="style" crossorigin href="${normalizedBase}${cssFile}">`
        );
      }

      const appHtml = injectHeadLinks(baseHtml, landingLinks);
      const rootLinks = tutorialJsFile
        ? [`<link rel="modulepreload" crossorigin href="${normalizedBase}${tutorialJsFile}">`]
        : [];
      const rootHtml = injectHeadLinks(appHtml, rootLinks);

      fs.writeFileSync(indexFile, rootHtml, 'utf8');
      const appDir = path.join(outDir, 'app');
      fs.mkdirSync(appDir, { recursive: true });
      fs.writeFileSync(path.join(appDir, 'index.html'), appHtml, 'utf8');
      fs.writeFileSync(path.join(outDir, '404.html'), appHtml, 'utf8');
    },
  };
}

export default defineConfig({
  base: normalizedBase,
  define: {
    __APP_VERSION__: JSON.stringify(resolveAppVersion()),
  },
  plugins: [react(), spaAppRoutePlugin()],
  clearScreen: false,
  build: {
    target: 'esnext',
  },
  server: {
    port: 1420,
    strictPort: true,
    fs: {
      // Enforce strict workspace confinement and scope serving to the workspace root.
      // Note: Vite rejects paths containing ':' in strict mode; use a checkout path without ':'.
      strict: true,
      allow: [searchForWorkspaceRoot(process.cwd())],
    },
    host: host || false,
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
});
