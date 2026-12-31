// Bundles the two browser libraries the site needs into site/vendor.
import { build } from 'esbuild';
const base = { bundle: true, format: 'esm', minify: true, target: 'es2022', outdir: 'site/vendor', legalComments: 'linked', logLevel: 'info', absWorkingDir: import.meta.dirname };
await Promise.all([build({ ...base, entryPoints: ['client/smooth.js', 'client/check.js'] }), build({ ...base, entryPoints: ['client/wallet.js'], inject: ['client/buffer.js'], define: { global: 'globalThis', 'process.env.NODE_ENV': '"production"' } })]);
