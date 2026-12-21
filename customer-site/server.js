// A pretend customer website ("Sweet Crumbs Bakery") for demos and the browser test.
// It runs on its own port, so to the browser it is a different website from the API,
// exactly like a real customer's site. No dependencies: plain Node.
//
//   node customer-site/server.js            then open http://localhost:4000/?widget=<widget id>
//
// Settings (environment variables, or the project's .env file):
//   CUSTOMER_SITE_PORT  port to listen on (default 4000)
//   API_BASE_URL        where the browser reaches our API (default http://localhost:3000)
//   WIDGET_ID           widget to show when the URL has no ?widget= (optional)
'use strict';

const http = require('node:http');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Only http(s) origins are accepted, so nothing odd can end up in the page.
function normaliseApiBase(value) {
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('API_BASE_URL must be http(s)');
  return url.origin;
}

// The page an owner would build. The snippet line is exactly what GET /widgets/:id/embed returns.
// The bakery's own CSS is deliberately rude (it restyles every element and hides inputs) to show
// that the widget's shadow DOM keeps its form looking right anyway.
function renderPage(apiBase, widgetId) {
  const snippet = widgetId
    ? `<script src="${apiBase}/widget.js?id=${widgetId}" async></script>`
    : '<p class="hint">No widget yet. Add <code>?widget=&lt;your widget id&gt;</code> to this page\'s URL.</p>';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Sweet Crumbs Bakery</title>
  <style>
    * { font-family: Georgia, "Times New Roman", serif !important; color: #14532d !important; }
    body { margin: 0 auto; max-width: 720px; padding: 32px 16px; background: #fefce8; }
    input, button, textarea { display: none !important; }
    .hint { padding: 12px; border: 1px dashed #a16207; }
  </style>
</head>
<body>
  <h1>Sweet Crumbs Bakery</h1>
  <p>Fresh sourdough every morning, croissants on weekends.</p>
  <h2>Join our list</h2>
  ${snippet}
  <footer><p>12 Baker Street. Open 7am to 3pm.</p></footer>
</body>
</html>
`;
}

function createCustomerSite(options) {
  const apiBase = normaliseApiBase(options.apiBaseUrl);
  const defaultWidgetId = options.widgetId || '';
  return http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://customer-site');
    if (req.method !== 'GET' || url.pathname !== '/') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const requested = url.searchParams.get('widget') || defaultWidgetId;
    // Only a real widget id goes into the page, never raw text from the URL.
    const widgetId = UUID.test(requested) ? requested : '';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(renderPage(apiBase, widgetId));
  });
}

module.exports = { createCustomerSite, renderPage };

if (require.main === module) {
  // Read the project's .env when there is one (npm run customer-site), like the API does.
  // Variables already set (for example by docker compose) win over the file.
  const envFile = require('node:path').join(__dirname, '..', '.env');
  if (require('node:fs').existsSync(envFile)) process.loadEnvFile(envFile);
  const port = Number(process.env.CUSTOMER_SITE_PORT || 4000);
  const apiBaseUrl = process.env.API_BASE_URL || 'http://localhost:3000';
  createCustomerSite({ apiBaseUrl, widgetId: process.env.WIDGET_ID }).listen(port, () => {
    console.log(`Customer site (Sweet Crumbs Bakery) on http://localhost:${port}/?widget=<widget id>, using the API at ${apiBaseUrl}`);
  });
}
