// Bundles the compiled service (dist/) for the browser and puts it next to the page, in site/.
import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { env, nodeless } from 'unenv';

// unenv stands in for Node's own modules. These need more than it gives, see demo/node/.
const OURS = [
  'crypto',
  'fs',
  'http',
  'perf_hooks',
  'querystring',
  'stream',
  'util',
];
const shims = env(nodeless).alias;
const local = (file) => fileURLToPath(new URL(file, import.meta.url));

const browser = {
  name: 'browser',
  setup(build) {
    build.onResolve({ filter: /^better-sqlite3$/ }, () => ({
      path: local('sqlite.js'),
    }));
    build.onResolve({ filter: /^@sqlite.org\/sqlite-wasm$/ }, () => ({
      path: local('../node_modules/@sqlite.org/sqlite-wasm/dist/index.mjs'),
    }));
    // Its version for Node reads the call stack in a way that only Chrome knows. Firefox and Safari stop there.
    build.onResolve({ filter: /^depd$/ }, () => ({
      path: local('../node_modules/depd/lib/browser/index.js'),
    }));

    build.onResolve({ filter: /^[^./]/ }, ({ path }) => {
      const name = path.replace(/^node:/, '');
      if (!builtinModules.includes(name)) return;
      if (name === 'events')
        return { path: local('../node_modules/events/events.js') };
      return {
        path: OURS.includes(name) ? `./demo/node/${name}.js` : shims[name],
        namespace: 'node',
      };
    });
    // Node hands out plain objects or a class. The stand-ins are ES modules, so unpack them.
    build.onLoad({ filter: /./, namespace: 'node' }, ({ path }) => ({
      resolveDir: process.cwd(),
      contents: `
        const shim = require('${path}');
        const main = typeof shim === 'function' ? shim : shim.default;
        module.exports = Object.assign(typeof main === 'function' ? main : {}, shim);
        delete module.exports.default;`,
    }));

    // Nest and TypeORM try to load optional packages. The ones that are not installed fail here as they do in Node.
    build.onResolve(
      { filter: /./ },
      async ({ path, kind, resolveDir, pluginData }) => {
        if (kind !== 'require-call' || pluginData === 'tried') return;
        const found = await build.resolve(path, {
          kind,
          resolveDir,
          pluginData: 'tried',
        });
        return found.errors.length
          ? { path, namespace: 'not-installed' }
          : found;
      },
    );
    build.onLoad({ filter: /./, namespace: 'not-installed' }, ({ path }) => ({
      contents: `throw Object.assign(new Error('Cannot find module ${path}'), { code: 'MODULE_NOT_FOUND' });`,
    }));
  },
};

await rm('site', { recursive: true, force: true });
await mkdir('site');
await cp('public', 'site', { recursive: true });
await cp('demo/page.js', 'site/page.js');
await cp('demo/demo.css', 'site/demo.css');
await cp('demo/og.png', 'site/og.png');
await cp(
  'node_modules/@sqlite.org/sqlite-wasm/dist/sqlite3.wasm',
  'site/sqlite3.wasm',
);
await build({
  entryPoints: ['demo/worker.js'],
  outfile: 'site/worker.js',
  bundle: true,
  minify: true,
  keepNames: true,
  format: 'esm',
  platform: 'neutral',
  mainFields: ['main'],
  conditions: ['node', 'require', 'default'],
  inject: ['demo/globals.js'],
  define: {
    global: 'globalThis',
    __dirname: '"/"',
    'require.main': 'undefined',
  },
  plugins: [browser],
});

const size = (
  await Promise.all(
    ['worker.js', 'sqlite3.wasm'].map((file) => readFile(`site/${file}`)),
  )
).reduce((sum, file) => sum + gzipSync(file).length, 0);
// Only the demo has an address, so only the demo gets tags for search and sharing.
const head = await readFile('demo/head.html', 'utf8');
const strip = await readFile('demo/strip.html', 'utf8');
const page = await readFile('public/index.html', 'utf8');
const put = (html, before, extra) => {
  if (!html.includes(before))
    throw new Error(`public/index.html has no ${before}`);
  return html.replace(before, extra + before);
};
await writeFile(
  'site/index.html',
  put(
    put(
      page.replace(
        'Loading the service.',
        `Loading the service, about ${(size / 1e6).toFixed(1)} MB.`,
      ),
      '<script src="app.js"',
      head,
    ),
    '<header>',
    strip,
  ),
);
console.log(
  `Built site/, ${(size / 1e6).toFixed(1)} MB to load. Any static server can show it.`,
);
