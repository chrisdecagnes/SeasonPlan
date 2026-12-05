'use strict';

/**
 * Widget « Saison et météo » sous Chromium : captures clair / sombre, contrôle des erreurs JS
 * et des clés non traduites, et (option --previews) génération des images d'aperçu 1024 × 1024.
 *
 *   node bench/widget.js [dossier] [--previews]
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { startServer } = require('./server');
const { ROOT } = require('./sim');

const args = process.argv.slice(2);
const outDir = path.resolve(args.find((a) => !a.startsWith('--')) || path.join(ROOT, 'bench', 'out'));
const PREVIEWS = args.includes('--previews');
const THEMES = {
  light: { bg: '#FFFFFF', page: '#F1F3F6', vars: '' },
  dark: {
    bg: '#2C2C2E', page: '#1C1C1E', vars: '--homey-text-color:#F2F2F7;--homey-text-color-light:#98989F;--homey-line-color:rgba(255,255,255,.12);',
  },
};

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const problems = [];
  const browser = await chromium.launch();
  try {
    for (const lang of ['fr', 'en']) {
      const srv = await startServer({ lang });
      try {
        for (const [theme, th] of Object.entries(THEMES)) {
          const page = await browser.newPage({ viewport: { width: 380, height: 500 }, deviceScaleFactor: 2 });
          page.on('pageerror', (e) => problems.push(`${lang}/${theme}: ${e.message}`));
          await page.goto(`${srv.base}/widget/`);
          await page.waitForFunction(() => window.__benchReady === true, null, { timeout: 10000 });
          await page.addStyleTag({ content: `:root{${th.vars}} body{background:${th.bg}}` });
          await page.waitForTimeout(200);
          const text = await page.evaluate(() => document.body.innerText);
          if (/\b(ui|state|widget|settings)\.[a-z]/i.test(text)) problems.push(`${lang}/${theme}: clé non traduite`);
          const h = await page.evaluate(() => document.body.scrollHeight);
          await page.setViewportSize({ width: 380, height: h });
          await page.screenshot({ path: path.join(outDir, `widget-${lang}-${theme}.png`) });
          const html = await page.evaluate(() => document.body.innerHTML);
          if (!html.includes('class="wx"')) problems.push(`${lang}/${theme}: météo absente`);
          if (!html.includes('class="al"')) problems.push(`${lang}/${theme}: alertes absentes`);
          if (PREVIEWS && lang === 'fr') {
            // aperçu 1024 × 1024 : le widget sur une carte arrondie, fond transparent
            const shot = await page.screenshot({ type: 'png' });
            const prev = await browser.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: 2 });
            await prev.setContent(`<body style="margin:0;width:512px;height:512px;display:grid;place-items:center;background:transparent">
              <div style="width:440px;border-radius:28px;overflow:hidden;background:${th.bg};box-shadow:0 8px 30px rgba(0,0,0,.18)">
              <img src="data:image/png;base64,${shot.toString('base64')}" style="width:100%;display:block"></div></body>`);
            await prev.screenshot({ path: path.join(ROOT, 'widgets/saison-meteo', `preview-${theme}.png`), omitBackground: true });
            await prev.close();
          }
          await page.close();
        }
      } finally {
        await srv.close();
      }
    }
  } finally {
    await browser.close();
  }
  console.log(`captures : ${outDir}`);
  if (problems.length) { problems.forEach((p) => console.log(' -', p)); process.exit(1); }
  console.log('widget : aucune erreur');
})().catch((e) => { console.error(e); process.exit(2); });
