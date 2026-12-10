import { defineConfig, loadEnv } from 'vite';
import { runtimeConfigPlugin } from './srv/vite/runtime-config';
import { fontObfuscationPlugin } from './srv/vite/font';
import { svgHostPlugin } from './srv/vite/svg-host';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { allowedHosts } from './srv/vite/hosts.ts';
import { viteStaticCopy } from 'vite-plugin-static-copy';
import { copyRoutes } from './srv/vite/copy.ts';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { spaceChunkName } from './srv/vite/chunk-names';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Opaque seeded chunk-group naming: emitted chunk names must not reveal
// library/vendor fingerprints (e.g. vendor-react, main). Same seed as the
// production scrub pipeline.
const spaceSeed = process.env.SPACE_SCRUB_SEED ?? 'space-dev';

export default defineConfig(({ mode }) => ({
	// Views use MemoryRouter; only real HTML documents should resolve over HTTP.
	appType: 'mpa',
	base: process.env.SPACE_BUILD_MODE === 'static' ? './' : '/',
	plugins: [
		runtimeConfigPlugin({
			...loadEnv(mode, process.cwd(), 'SPACE_'),
			...process.env
		}),
		fontObfuscationPlugin(),
		svgHostPlugin(),
		react(),
		tailwindcss(),
		viteStaticCopy(copyRoutes())
	],
	resolve: {
		tsconfigPaths: true,
		alias: {
			'@': resolve(__dirname, 'src'),
			'@components': resolve(__dirname, 'src/components'),
			'@pages': resolve(__dirname, 'src/pages'),
			'@hooks': resolve(__dirname, 'src/hooks'),
			'@utils': resolve(__dirname, 'src/utils'),
			'@assets': resolve(__dirname, 'src/assets'),
			'@json': resolve(__dirname, 'src/json')
		}
	},
	css: {
		transformer: 'lightningcss'
	},
	build: {
		target: 'esnext',
		cssCodeSplit: true,
		cssMinify: 'lightningcss',
		assetsInlineLimit: 4096,
		chunkSizeWarningLimit: 1000,
		reportCompressedSize: false,
		rolldownOptions: {
			input: {
				// Entry keys become emitted chunk basenames under /assets/ (both
				// index.html and newtab.html references are rewritten by Vite).
				[spaceChunkName('main', spaceSeed)]: resolve(__dirname, 'index.html'),
				[spaceChunkName('newtab', spaceSeed)]: resolve(__dirname, 'newtab.html')
			},
			output: {
				codeSplitting: {
					minSize: 10000,
					groups: [
						{
							name: spaceChunkName('vendor-react', spaceSeed),
							test: /[\\/]node_modules[\\/](react|react-dom|react-router-dom)[\\/]/,
							priority: 20
						},
						{
							name: spaceChunkName('vendor-motion', spaceSeed),
							test: /[\\/]node_modules[\\/]framer-motion[\\/]/,
							priority: 20
						},
						{
							name: spaceChunkName('vendor-lucide', spaceSeed),
							test: /[\\/]node_modules[\\/]lucide-react[\\/]/,
							priority: 20
						},
						{
							name: spaceChunkName('vendor-utils', spaceSeed),
							test: /[\\/]node_modules[\\/](axios|localforage|chalk)[\\/]/,
							priority: 20
						},
						{
							// Shared module splitting already emits these two chunks;
							// the group only makes their names opaque. minSize: 0 keeps
							// the current (sub-10KB) chunks from being merged away.
							name: spaceChunkName('ads', spaceSeed),
							test: /[\\/]src[\\/]runtime[\\/]ads\.[jt]sx?$/,
							minSize: 0,
							priority: 20
						},
						{
							name: spaceChunkName('useLocalStorage', spaceSeed),
							test: /[\\/]src[\\/]hooks[\\/]useLocalStorage\.[jt]sx?$/,
							minSize: 0,
							priority: 20
						}
					]
				}
			}
		}
	},
	server: {
		allowedHosts: allowedHosts,
		warmup: {
			clientFiles: ['./src/main.tsx', './src/App.tsx', './src/index.css']
		},
		watch: {
			ignored: ['**/.github/**']
		},
		proxy: {
			'/api': {
				target: 'http://localhost:6060',
				changeOrigin: true
			},
			'/w/': {
				target: 'ws://localhost:6060/w/',
				changeOrigin: true,
				ws: true,
				rewrite: path => path.replace(/^\/w\//, '')
			},
			'/auth': {
				target: 'http://localhost:6060',
				changeOrigin: true
			}
		}
	}
}));
