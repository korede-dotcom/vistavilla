'use strict';
const router = require('express').Router();
const origin = 'https://vistavillaapartments.org';
const pages = ['/', '/rooms', '/gallery', '/page-contact'];

router.use((req, res, next) => {
  res.locals.siteOrigin = origin;
  if (req.hostname === 'test.vistavillaapartments.org' || /^\/(portal|auth|payments|result|room-report)(\/|$)/i.test(req.path)) {
    res.set('X-Robots-Tag', 'noindex');
  }
  next();
});
router.get('/robots.txt', (req, res) => {
  res.type('text/plain').send(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
});
router.get('/sitemap.xml', (req, res) => {
  const urls = pages.map(path => `  <url><loc>${origin}${path}</loc></url>`).join('\n');
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>`);
});
module.exports = router;
