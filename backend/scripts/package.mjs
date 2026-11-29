/**
 * Lambda 4개를 콘솔에 올릴 zip으로 만듭니다.
 *
 *   npm run package   →  dist/uploads.zip, startAnalysis.zip, getAnalysis.zip, worker.zip
 *
 * infra/template.yaml(SAM)과 같은 설정으로 묶습니다. zip 안에는 <이름>.mjs 하나만 있고,
 * Lambda의 핸들러 이름은 "<이름>.handler" 입니다 (예: uploads.handler).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

// permcheck는 배포용이 아니라 학교 계정 등에서 실행 역할의 권한을 점검할 때만 씁니다(콘솔 안내서 4단계).
const FUNCTIONS = ['uploads', 'startAnalysis', 'getAnalysis', 'worker', 'permcheck'];

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');

for (const name of FUNCTIONS) {
  const outdir = `dist/${name}`;
  await build({
    entryPoints: [`src/handlers/${name}.ts`],
    outfile: `${outdir}/${name}.mjs`,
    bundle: true,
    platform: 'node',
    target: 'es2022',
    format: 'esm',
    minify: true,
    logLevel: 'warning',
    // 번들 안의 CommonJS 코드가 require를 쓸 수 있게 합니다.
    banner: { js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);" },
  });
  // zip 안에 폴더 없이 파일 하나만 들어가야 Lambda가 핸들러를 찾습니다.
  execFileSync('zip', ['-q', '-j', `dist/${name}.zip`, `${outdir}/${name}.mjs`]);
  console.log(`dist/${name}.zip  (핸들러: ${name}.handler)`);
}
