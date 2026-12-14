import type { NextConfig } from "next";
import withSerwistInit from "@serwist/next";

const withSerwist = withSerwistInit({
  swSrc: "src/app/sw.ts",
  swDest: "public/sw.js",
  disable: process.env.NODE_ENV === "development",
});

// Complete transitive runtime dependency set required by tesseract.js Node worker threads in Vercel serverless bundles.
// Audited via static + package.json crawl from tesseract.js/src/worker-script/node/index.js so no runtime module
// (e.g., regenerator-runtime/runtime, bmp-js, zlibjs, node-fetch, whatwg-url) is omitted during tracing.
const OCR_WORKER_TRACE_INCLUDES = [
  './node_modules/tesseract.js/**/*',
  './node_modules/tesseract.js-core/**/*',
  './node_modules/@tesseract.js-data/eng/**/*',
  './node_modules/regenerator-runtime/**/*',
  './node_modules/wasm-feature-detect/**/*',
  './node_modules/bmp-js/**/*',
  './node_modules/zlibjs/**/*',
  './node_modules/is-url/**/*',
  './node_modules/idb-keyval/**/*',
  './node_modules/node-fetch/**/*',
  './node_modules/data-uri-to-buffer/**/*',
  './node_modules/fetch-blob/**/*',
  './node_modules/formdata-polyfill/**/*',
  './node_modules/node-domexception/**/*',
  './node_modules/web-streams-polyfill/**/*',
  './node_modules/webidl-conversions/**/*',
  './node_modules/whatwg-url/**/*',
  './node_modules/tr46/**/*',
  './node_modules/punycode/**/*',
  './node_modules/lodash.sortby/**/*',
];

const nextConfig: NextConfig = {
  typescript: {
    // TODO: Remove this after fixing all migration-generated TypeScript errors
    // ignoreBuildErrors: true,
  },
  // Nested Git worktrees must not inherit the parent checkout's lockfile root.
  turbopack: { root: __dirname },
  serverExternalPackages: ['pdf-parse', 'pdfjs-dist', 'tesseract.js', 'tesseract.js-core', 'regenerator-runtime', 'sharp'],
  // P9-DEF-PDF-01 / P9-DEF-OCR-01: tesseract.js worker script, wasm cores, offline traineddata, and all
  // transitive CommonJS dependencies are loaded dynamically inside a Node worker_threads Worker, so Vercel's
  // static tracer omits them unless explicitly included. Dynamic [id] segments are escaped for picomatch.
  outputFileTracingIncludes: {
    '/api/uboq/intake': OCR_WORKER_TRACE_INCLUDES,
    '/api/projects/\\[id\\]/documents': OCR_WORKER_TRACE_INCLUDES,
    '/api/projects/\\[id\\]/documents/\\[docId\\]/reprocess': OCR_WORKER_TRACE_INCLUDES,
    '/api/projects/*/documents': OCR_WORKER_TRACE_INCLUDES,
    '/api/projects/*/documents/*/reprocess': OCR_WORKER_TRACE_INCLUDES,
    '/api/health': OCR_WORKER_TRACE_INCLUDES,
  },
  // Allow Playwright to connect from 127.0.0.1
  allowedDevOrigins: ['127.0.0.1'],
  experimental: {
    serverActions: {
      bodySizeLimit: '10mb',
    },
  },
  async redirects() {
    return [
      {
        source: '/projects/:projectId/accomplishments',
        destination: '/progress/:projectId/accomplishments',
        permanent: true,
      },
    ];
  },
};

export default withSerwist(nextConfig);
