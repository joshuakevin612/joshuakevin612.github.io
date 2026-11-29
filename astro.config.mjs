import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
// Served by GitHub Pages as the user site (joshuakevin612.github.io), so everything lives at the root.
// With a custom domain, just change site.
export default defineConfig({
  site: 'https://joshuakevin612.github.io',
  trailingSlash: 'always',
  // The weather project was renamed; keep its old address working.
  redirects: { '/projects/monsoon/': '/projects/atmoscope/' },
  integrations: [sitemap({ filter: (page) => !page.endsWith('/404/') })],
  devToolbar: { enabled: false },
});
