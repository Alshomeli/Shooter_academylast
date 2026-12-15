import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

// Group the public header, gallery and social icons. Other dashboard icons
// stay in their own lazy routes. New icons still work without a list update.
const homeIcons = new Set([
  'arrow-up-left', 'arrow-down', 'instagram', 'facebook', 'map-pin', 'phone',
  'mail', 'play', 'target', 'users', 'trophy', 'menu', 'x', 'sun', 'moon',
  'chevron-left', 'chevron-right', 'maximize-2',
].map(name => name + '.js'));

// Resolve the hashed files at build time. The page's existing route guard keeps
// these hints off login, recovery, member and legal pages.
function preloadPublicHome(): Plugin {
  return {
    name: 'preload-public-home',
    apply: 'build',
    transformIndexHtml(html, { bundle }) {
      if (!bundle) return html;
      const home = Object.values(bundle).find(chunk =>
        chunk.type === 'chunk' && chunk.facadeModuleId?.endsWith('/views/AcademyHome.tsx')
      );
      if (!home || home.type !== 'chunk') return html;
      const files = new Set<string>();
      function collect(file: string) {
        const chunk = bundle?.[file];
        if (!chunk || chunk.type !== 'chunk' || chunk.isEntry || files.has(file)) return;
        files.add(file);
        chunk.viteMetadata?.importedCss.forEach(css => files.add(css));
        // Only static dependencies. The CMS and authentication stay lazy.
        chunk.imports.forEach(collect);
      }
      collect(home.fileName);
      // Vite may already emit shared runtime hints for the main entry.
      const missing = [...files].filter(file => !html.includes(`href="/${file}"`));
      const paths = JSON.stringify(missing).replaceAll('<', '\\u003c');
      return html.replace('/* public-home-files */ []', () => paths);
    },
  };
}

export default defineConfig({
  plugins: [react(), preloadPublicHome()],
  build: {
    rollupOptions: {
      output: {
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          const icon = id.split('/lucide-react/dist/esm/icons/')[1];
          if (icon && homeIcons.has(icon)) return 'home-icons';
        },
      },
    },
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  optimizeDeps: {
    exclude: ['lucide-react'],
  },
});
