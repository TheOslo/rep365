// Builds the site into dist/: our code, the two libraries, fonts and the pose model.
// Everything is served from our own address, so the page never needs another site.
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const SUM = '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a';
const here = name => new URL(name, import.meta.url);
const sum = bytes => createHash('sha256').update(bytes).digest('hex');

async function model() {
  const saved = here('.cache/pose.task');
  const old = await readFile(saved).catch(() => null);
  if (old && sum(old) === SUM) return old;
  const res = await fetch(MODEL);
  if (!res.ok) throw new Error(`Pose model download failed: ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (sum(bytes) !== SUM) throw new Error('Pose model does not match its checksum');
  await mkdir(here('.cache/'), { recursive: true });
  await writeFile(saved, bytes);
  return bytes;
}

const pose = await model();
await rm(here('dist/'), { recursive: true, force: true });
await mkdir(here('dist/lib/'), { recursive: true });
await build({
  absWorkingDir: here('.').pathname, entryPoints: ['src/main.js', 'src/worker.js'],
  bundle: true, minify: true, format: 'esm', target: ['chrome107', 'safari16.4', 'firefox130'], outdir: 'dist',
});
const LICENSED = ['mediabunny', '@mediabunny/aac-encoder', '@mediapipe/tasks-vision', '@fontsource-variable/archivo', '@fontsource-variable/inter', '@fontsource-variable/jetbrains-mono'];
const licences = await Promise.all(LICENSED.map(async name => {
  const { version } = JSON.parse(await readFile(here(`node_modules/${name}/package.json`)));
  return `${name} ${version}\nSource: https://www.npmjs.com/package/${name}/v/${version}\n\n${await readFile(here(`node_modules/${name}/LICENSE`), 'utf8')}`;
}));
const copy = (from, to) => cp(here(from), here('dist/' + to));
await Promise.all([
  writeFile(here('dist/lib/pose.task'), pose),
  writeFile(here('dist/licences.txt'), licences.join('\n\n' + '='.repeat(72) + '\n\n')),
  copy('src/index.html', 'index.html'),
  copy('node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_module_internal.js', 'lib/vision_wasm_module_internal.js'),
  copy('node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_module_internal.wasm', 'lib/vision_wasm_module_internal.wasm'),
  copy('node_modules/@mediabunny/aac-encoder/dist/bundles/mediabunny-aac-encoder.worker.js', 'lib/aac.js'),
  copy('node_modules/@fontsource-variable/archivo/files/archivo-latin-wght-normal.woff2', 'lib/archivo.woff2'),
  copy('node_modules/@fontsource-variable/inter/files/inter-latin-opsz-normal.woff2', 'lib/inter.woff2'),
  copy('node_modules/@fontsource-variable/inter/files/inter-latin-ext-opsz-normal.woff2', 'lib/inter-ext.woff2'),
  copy('node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2', 'lib/mono.woff2'),
]);
console.log('Built web/dist');
