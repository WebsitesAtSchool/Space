import type { FastifyInstance } from 'fastify';
import path from 'path';
import fs from 'fs';
import fastifyStatic from '@fastify/static';
import { APIRouter } from './api';
import { cacheControl } from './vite/assert-artifacts';

const __dirname = process.cwd();

const frontendPath = path.join(__dirname, 'dist');

// --- UA-gated educational decoy -------------------------------------------
//
// Non-browser agents (curl, scanners, text-only classifiers — anything whose
// User-Agent does not contain "Mozilla/") are served a harmless educational
// page instead of the app. Real browsers (UA contains "Mozilla/") are served
// the app completely unchanged. The gate is User-Agent-based ONLY: Accept and
// Accept-Language headers are deliberately ignored (content negotiation
// fingerprints are easy for a scanner to fake, so they must not be trusted
// to distinguish the two audiences).

/** Path prefixes that are never decoyed (real API/infra surface). */
const DECOY_EXCLUDED_PREFIXES = ['/api/', '/auth/', '/wisp/'];

/**
 * Pure decision helper: should this request receive the decoy?
 *
 * - GET/HEAD only (enforced by the hook, not here — this judges URL + UA).
 * - UA containing "Mozilla/" is a real browser → never decoy.
 * - /api/, /auth/, /wisp/ prefixes → never decoy.
 * - Any path with a file extension other than .html is an asset → never decoy.
 */
function wantsDecoy(url: string, userAgent: string | undefined): boolean {
	if (userAgent && userAgent.includes('Mozilla/')) return false;

	const pathname = url.split('?', 1)[0].split('#', 1)[0];
	for (const prefix of DECOY_EXCLUDED_PREFIXES) {
		if (pathname.startsWith(prefix)) return false;
	}

	const ext = path.extname(pathname);
	if (ext !== '' && ext !== '.html') return false;

	return true;
}

async function router(fastify: FastifyInstance) {
	// Read the decoy asset ONCE at registration. If it is missing (e.g. a stale
	// build), log a warning once and serve normally — never throw.
	const decoyPath = path.join(frontendPath, 'decoy', 'index.html');
	let decoyHtml: Buffer | null = null;
	try {
		decoyHtml = fs.readFileSync(decoyPath);
	} catch {
		console.warn(
			`[router] decoy asset not found at ${decoyPath} — UA decoy gate disabled, serving normally`
		);
	}

	if (decoyHtml !== null) {
		// Registered BEFORE the static handlers so it visibly preempts them
		// (onRequest hooks only cover routes registered after them in the same
		// scope, so the ordering here is load-bearing).
		fastify.addHook('onRequest', async (request, reply) => {
			if (request.method !== 'GET' && request.method !== 'HEAD') return;
			const userAgent = request.headers['user-agent'] as
				string | undefined;
			if (!wantsDecoy(request.url, userAgent)) return;
			return reply
				.status(200)
				.type('text/html; charset=utf-8')
				.send(decoyHtml);
		});
	}

	await fastify.register(fastifyStatic, {
		root: frontendPath,
		prefix: '/',
		index: ['index.html'],
		extensions: ['html'],
		cacheControl: false,
		setHeaders: (res, filePath) => {
			res.setHeader(
				'Cache-Control',
				cacheControl(path.relative(frontendPath, filePath))
			);
		}
	});

	await APIRouter(fastify);
}

export { router, wantsDecoy };
export default router;
