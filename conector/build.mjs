// Gera dist/servidor.mjs (um arquivo só, com tudo dentro). TESTE=1 usa o Firebase falso.
import { build } from 'esbuild';
const teste = process.env.TESTE === '1';
await build({
  entryPoints: ['src/servidor.mjs'], bundle: true, platform: 'node', format: 'esm', target: 'node18',
  outfile: teste ? 'teste/servidor-teste.mjs' : 'dist/servidor.mjs', minify: !teste, legalComments: 'eof',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  plugins: teste ? [{ name: 'falso', setup(b) { b.onResolve({ filter: /firebase-node\.mjs$/ }, () => ({ path: new URL('./teste/firebase-falso.mjs', import.meta.url).pathname })); } }] : []
});
console.log('ok', teste ? 'teste' : 'produção');
