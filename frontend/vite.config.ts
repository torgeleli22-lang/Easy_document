import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';

/**
 * PDF.js가 한글 PDF의 글자를 읽을 때 쓰는 글꼴 정보(CMap)와 기본 글꼴을 사이트에 같이 올립니다.
 * 외부 CDN에서 받지 않으므로 사용자의 문서 정보가 다른 곳으로 새지 않고, CDN이 막혀도 동작합니다.
 * 결과물의 /pdfjs/cmaps/, /pdfjs/standard_fonts/ 에 들어갑니다(src/lib/pdf.ts가 이 경로를 씁니다).
 */
function pdfjsAssets(): Plugin {
  const root = fileURLToPath(new URL('./node_modules/pdfjs-dist/', import.meta.url));
  const dirs = ['cmaps', 'standard_fonts'];
  return {
    name: 'pdfjs-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const match = req.url?.match(/\/pdfjs\/(cmaps|standard_fonts)\/([^/?#]+)/);
        if (!match) return next();
        try {
          res.end(readFileSync(join(root, match[1], decodeURIComponent(match[2]))));
        } catch {
          next();
        }
      });
    },
    generateBundle() {
      for (const dir of dirs) {
        for (const name of readdirSync(join(root, dir))) {
          this.emitFile({ type: 'asset', fileName: `pdfjs/${dir}/${name}`, source: readFileSync(join(root, dir, name)) });
        }
      }
    },
  };
}

// GitHub Pages는 https://<user>.github.io/<repo>/ 아래에 서빙되므로
// base를 저장소 이름으로 맞춰야 자산 경로가 깨지지 않습니다.
export default defineConfig({
  base: '/Easy_document/',
  plugins: [react(), pdfjsAssets()],
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('../shared', import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    // shared/ 가 frontend/ 바깥에 있어 dev 서버에서 읽을 수 있게 허용합니다.
    fs: { allow: ['..'] },
  },
  build: {
    // PDF.js는 최신 문법을 써서 빌드 대상을 맞춥니다.
    target: 'es2022',
  },
});
