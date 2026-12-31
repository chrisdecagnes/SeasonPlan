'use strict';

/**
 * Vérification de la page de réglages sous Chromium (Playwright) avec la vraie
 * application sur un Homey simulé : onglets Saison (automne et été caniculaire)
 * et Réglages, dans les 4 langues. Échoue si une erreur JS apparaît, si une clé de
 * traduction s'affiche telle quelle ou si la page déborde en largeur.
 *
 *   node bench/check.js [dossier-captures] [--langs fr,en]
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { startServer } = require('./server');
const { ROOT } = require('./sim');

const args = process.argv.slice(2);
const li = args.indexOf('--langs');
const LANGS = li >= 0 ? args[li + 1].split(',') : ['fr', 'en', 'nl', 'de'];
const outDir = path.resolve(args.find((a, i) => !a.startsWith('--') && (li < 0 || i !== li + 1)) || path.join(ROOT, 'bench', 'out'));
const RAW_KEY = /\b(settings|season|errors|pair|tokens|weather|widget|phenomenon|level)\.[a-z_]+(\.[a-z_]+)?\b/;

async function checkLang(browser, lang, problems) {
  for (const kind of ['autumn', 'summer', 'sans-meteo-france']) await checkKind(browser, lang, kind, problems);
}

async function checkKind(browser, lang, kind, problems) {
  const srv = await startServer({ lang, appOptions: { kind, meteoFrance: kind !== 'sans-meteo-france' } });
  const shot = (n) => path.join(outDir, `${lang}-${kind}-${n}.png`);
  try {
    const ctx = await browser.newContext({ viewport: { width: 420, height: 900 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(`pageerror: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && errs.push(`console: ${m.text()}`));
    await page.goto(`${srv.base}/settings/`);
    await page.waitForFunction(() => window.__benchReady === true, null, { timeout: 15000 });
    await page.waitForTimeout(500);
    const tabs = kind === 'summer' ? [['season', '1-saison']] : [['season', '1-saison'], ['weather', '2-meteo'], ['options', '3-reglages']];
    const raw = new Set();
    if (kind === 'sans-meteo-france') tabs.splice(0, 3, ['weather', '2-meteo']);
    for (const [tab, name] of tabs) {
      await page.click(`.tab[data-tab="${tab}"]`);
      await page.waitForTimeout(400);
      await page.screenshot({ path: shot(name), fullPage: true });
      const text = await page.evaluate(() => document.body.innerText);
      text.split('\n').filter((l) => RAW_KEY.test(l)).slice(0, 3).forEach((l) => raw.add(`${tab}: ${l}`));
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      if (overflow) problems.push(`${lang} ${kind} ${tab} : débordement horizontal`);
    }
    if (raw.size) problems.push(`${lang} ${kind} : clés non traduites → ${[...raw].join(' | ')}`);
    errs.forEach((e) => problems.push(`${lang} ${kind} : ${e}`));
    await ctx.close();
  } finally {
    await srv.close();
  }
}

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch();
  const problems = [];
  try {
    for (const lang of LANGS) {
      await checkLang(browser, lang, problems);
      console.log(`${lang} : vérifié`);
    }
  } finally {
    await browser.close();
  }
  console.log(`captures : ${outDir}`);
  if (problems.length) {
    console.log('PROBLÈMES :');
    problems.forEach((p) => console.log(' -', p));
    process.exit(1);
  }
  console.log('aucune erreur JS, aucune clé non traduite');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(2); });
