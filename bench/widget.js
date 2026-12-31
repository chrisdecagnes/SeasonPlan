'use strict';

/**
 * Widget « Saison et météo » sous Chromium : captures clair / sombre, contrôle des erreurs JS
 * et des clés non traduites, avec et sans l'app Météo France.
 *
 *   node bench/widget.js [dossier]
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { startServer } = require('./server');
const { ROOT } = require('./sim');

const args = process.argv.slice(2);
const outDir = path.resolve(args.find((a) => !a.startsWith('--')) || path.join(ROOT, 'bench', 'out'));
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
    for (const [lang, linked] of [['fr', true], ['en', true], ['fr', false]]) {
      const srv = await startServer({ lang, appOptions: { meteoFrance: linked } });
      try {
        for (const [theme, th] of Object.entries(THEMES)) {
          const name = `${lang}-${theme}${linked ? '' : '-sans-meteo-france'}`;
          const page = await browser.newPage({ viewport: { width: 380, height: 500 }, deviceScaleFactor: 2 });
          page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
          await page.goto(`${srv.base}/widget/`);
          await page.waitForFunction(() => window.__benchReady === true, null, { timeout: 10000 });
          await page.addStyleTag({ content: `:root{${th.vars}} body{background:${th.bg}}` });
          await page.waitForTimeout(200);
          const text = await page.evaluate(() => document.body.innerText);
          if (/\b(ui|state|widget|settings|phenomenon|level)\.[a-z]/i.test(text)) problems.push(`${name}: clé non traduite`);
          const h = await page.evaluate(() => document.body.scrollHeight);
          await page.setViewportSize({ width: 380, height: h });
          await page.screenshot({ path: path.join(outDir, `widget-${name}.png`) });
          const html = await page.evaluate(() => document.getElementById('root').innerHTML);
          if (html.includes('class="wx"') !== linked) problems.push(`${name}: météo ${linked ? 'absente' : 'inattendue'}`);
          if (html.includes('class="al"') !== linked) problems.push(`${name}: vigilance ${linked ? 'absente' : 'inattendue'}`);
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
