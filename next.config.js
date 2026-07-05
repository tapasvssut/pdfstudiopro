/** @type {import('next').NextConfig} */
const nextConfig = {
  // Turbopack config (Next.js 16+ default bundler)
  // canvas/encoding are optional native deps in pdfjs-dist — safe to stub out
  turbopack: {
    resolveAlias: {
      canvas: './lib/empty-module.js',
      encoding: './lib/empty-module.js',
    },
  },
};

module.exports = nextConfig;
