import tailwindcss from '@tailwindcss/vite';
import adapter from '@sveltejs/adapter-vercel';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, type PreviewServer } from 'vite';
import vercel from './vercel.json' with { type: 'json' };

// SvelteKit handles pages and worker assets before Vite's static file middleware.
function localHeaders({ middlewares }: Pick<PreviewServer, 'middlewares'>) {
	middlewares.use((_request, response, next) => {
		for (const { key, value } of vercel.headers[0].headers) response.setHeader(key, value);
		next();
	});
}

export default defineConfig({
	server: {
		// Browser profiles and packaged deployment output are generated during local checks.
		watch: { ignored: /(?:^|[\\/])\.(?:verification|vercel)(?:[\\/]|$)/ }
	},
	plugins: [
		{
			name: 'local-response-headers',
			configureServer: localHeaders,
			configurePreviewServer: localHeaders
		},
		tailwindcss(),
		sveltekit({
			adapter: adapter(),
			csp: {
				directives: {
					'default-src': ['self'],
					'script-src': ['self'],
					'style-src': ['self'],
					// Component geometry and progress indicators use dynamic style attributes.
					'style-src-attr': ['unsafe-inline'],
					'img-src': ['self', 'data:'],
					'worker-src': ['self'],
					'object-src': ['none'],
					'frame-src': ['none'],
					'frame-ancestors': ['none'],
					'form-action': ['self'],
					'base-uri': ['none']
				}
			}
		})
	]
});
