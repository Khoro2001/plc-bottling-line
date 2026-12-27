import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

/** Puts everything into one file, so the finished page works from any web host or straight from a disk. */
const bundle = await build({ entryPoints: ['src/ui/main.ts'], bundle: true, minify: true, write: false, format: 'esm', target: 'es2022', loader: { '.st': 'text' }, legalComments: 'none' });
const js = bundle.outputFiles[0].text.replaceAll('</script', '<\\/script');
const page = readFileSync('src/ui/index.html', 'utf8').replace('/*css*/', () => readFileSync('src/ui/style.css', 'utf8')).replace('/*js*/', () => js);
mkdirSync('dist', { recursive: true });
writeFileSync('dist/index.html', page);
console.log(`dist/index.html, ${Math.round(page.length / 1024)} kB`);
