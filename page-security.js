// Build step: gives the customer page a Content-Security-Policy, so only our own scripts (and Razorpay's
// checkout) can run and data can only go to the services the site uses. The small scripts written inside
// index.html are allowed by their exact content, worked out here so an edit never breaks the page.
// Not applied on the dev server, which injects scripts of its own.
import { createHash } from 'node:crypto';

export function inlineScriptHashes(html) {
  return [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map(match => `'sha256-${createHash('sha256').update(match[1].replace(/\r\n?/g, '\n')).digest('base64')}'`);
}
export function customerPolicy(html) {
  return [
    "default-src 'self'",
    `script-src 'self' ${inlineScriptHashes(html).join(' ')} https://checkout.razorpay.com`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.razorpay.com",
    'frame-src https://*.razorpay.com',
    "worker-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self' https://*.razorpay.com",
  ].join('; ');
}
export function pageSecurity() {
  return {
    name: 'newform-page-security', apply: 'build',
    transformIndexHtml: { order: 'post', handler(html, { path }) {
      if (path !== '/index.html') return html;
      const charset = html.match(/<meta charset="[^"]*">/i);
      if (!charset) throw new Error('index.html has no charset tag to put the security policy after');
      return html.replace(charset[0], `${charset[0]}\n  <meta http-equiv="Content-Security-Policy" content="${customerPolicy(html)}">`);
    } },
  };
}
