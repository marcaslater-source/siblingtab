// Records the ~60-second "See how it works" overview video with fake data and big captions.
// Needs: app/ served on http://localhost:8765 (python3 -m http.server 8765 --directory app), ffmpeg.
// Usage: node tests/make-overview-video.js out.mp4
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const MOCK = fs.readFileSync(path.join(__dirname, 'mock-supabase.js'), 'utf8');
const OUT = process.argv[2] || 'overview.mp4';
const RECEIPT = path.join(__dirname, 'receipt.png');
const base = 'http://localhost:8765/';
const W = 430, H = 932;
async function route(page) {
  await page.route('**/*', r => {
    const u = new URL(r.request().url());
    if (u.pathname.endsWith('/vendor/supabase-2.118.0.js')) return r.fulfill({ body: MOCK, contentType: 'text/javascript' });
    if (u.pathname.endsWith('/config.js')) return r.fulfill({ body: "window.SIBLINGTAB_CONFIG={supabaseUrl:'https://x.supabase.co',supabaseAnonKey:'k'}", contentType: 'text/javascript' });
    return r.continue();
  });
}
(async () => {
  const browser = await chromium.launch();
  // 1) Seed fake data without recording.
  const seedCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const sp = await seedCtx.newPage(); await route(sp);
  await sp.goto(base); await sp.getByRole('heading', { name: 'Log in', exact: true }).waitFor();
  await sp.getByText('New here? Create an account').click(); await sp.getByRole('heading', { name: 'Create your account' }).waitFor();
  await sp.getByLabel('Email').fill('sam@example.com'); await sp.getByLabel('Password').fill('password123');
  await sp.getByRole('button', { name: 'Create account' }).click();
  await sp.getByRole('heading', { name: 'Set up your family space' }).waitFor();
  await sp.getByRole('button', { name: 'Skip' }).click({ timeout: 4000 }).catch(() => {});
  await sp.getByLabel('Name for this family space').fill('Mom’s care');
  await sp.getByLabel('Your name, as your siblings know you').fill('Sam');
  await sp.getByRole('button', { name: 'Create family space' }).click();
  await sp.getByRole('heading', { name: 'Invite family', exact: true }).waitFor();
  await sp.getByRole('link', { name: 'Expenses' }).click();
  for (const [amt, what] of [['62.40', 'Pharmacy'], ['30', 'Hospital parking'], ['118.75', 'Home care visit'], ['45', 'Groceries for Mom']]) {
    await sp.getByRole('link', { name: '+ Add an expense' }).click(); await sp.getByRole('link', { name: /Enter an expense manually/ }).click();
    await sp.getByLabel('Amount (CAD)').fill(amt); await sp.getByLabel('What was it for?').fill(what); if (what === 'Hospital parking') await sp.getByLabel('Category').selectOption('transport');
    await sp.getByRole('button', { name: 'Add expense' }).click(); await sp.getByText(what, { exact: true }).first().waitFor();
  }
  const state = await seedCtx.storageState(); await seedCtx.close();

  // 2) Record.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ovid-'));
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, storageState: state, recordVideo: { dir, size: { width: W, height: H } } });
  const page = await ctx.newPage(); await route(page);
  await page.goto(base); await page.getByRole('link', { name: 'Expenses' }).click(); await page.getByText('Home care visit').waitFor();
  await page.addStyleTag({ content: `
    #vc{position:fixed;left:0;right:0;bottom:0;z-index:99999;padding:22px 22px 30px;background:linear-gradient(transparent,rgba(0,0,0,.82) 35%);color:#fff;font:700 28px/1.3 Inter,system-ui,sans-serif;text-align:center;display:none}
    #vcard{position:fixed;inset:0;z-index:99998;background:#1f5c57;color:#fff;display:none;flex-direction:column;justify-content:center;align-items:center;text-align:center;padding:34px;font-family:Inter,system-ui,sans-serif}
    #vcard b{font:700 40px/1.2 Fraunces,Georgia,serif;margin-bottom:18px}#vcard span{font:500 28px/1.4 Inter,system-ui,sans-serif;opacity:.95}
    #vcard i{display:block;font:700 54px/1.1 Fraunces,Georgia,serif;font-style:normal;margin:10px 0}` });
  await page.evaluate(() => { document.body.insertAdjacentHTML('beforeend', '<div id="vcard"></div><div id="vc"></div>'); });
  const card = (html) => page.evaluate(h => { const c = document.getElementById('vcard'); c.innerHTML = h; c.style.display = 'flex'; document.getElementById('vc').style.display = 'none'; }, html);
  const cap = (t) => page.evaluate(x => { document.getElementById('vcard').style.display = 'none'; const c = document.getElementById('vc'); c.textContent = x; c.style.display = 'block'; }, t);
  const wait = ms => page.waitForTimeout(ms);

  await card('<b>Caring for a parent takes a team.</b><span>SiblingTab keeps your family’s care costs in one place.</span>'); await wait(5000);
  await card('<span>Receipts in a drawer.</span>'); await wait(2400);
  await card('<span>Costs spread across a few phones.</span>'); await wait(2400);
  await card('<span>No one quite sure what has been paid.</span>'); await wait(2800);
  await cap('One shared record for the whole family'); await wait(4500);
  await page.mouse.wheel(0, 200); await wait(1500);
  await cap('Take a photo of a receipt. SiblingTab fills in the details.');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole('link', { name: '+ Add an expense' }).click(); await page.getByRole('heading', { name: 'Add an expense' }).waitFor(); await wait(1500);
  await page.locator('#receipt-pick').setInputFiles(RECEIPT);
  await page.getByText('Filled in from your receipt').waitFor(); await wait(4000);
  await page.getByRole('link', { name: 'Cancel' }).evaluate(e => e.click()); await wait(500);
  await cap('At tax time, everything is ready for the CRA');
  await page.getByRole('link', { name: 'Tax time', exact: true }).click(); await wait(5000);
  await cap('Invite your family with a link');
  await page.getByRole('link', { name: 'Family', exact: true }).click(); await wait(1500);
  await wait(4500);
  await card('<b>Try it free for 14 days</b><span>Then $8 CAD a month for your whole family.</span><span style="margin-top:14px">Cancel any time.</span>'); await wait(8000);
  await card('<b>Start at siblingtab.com</b><span>Tap “Start your free trial”.</span>'); await wait(6000);
  const vpath = await page.video().path(); await ctx.close(); await browser.close();
  cp.execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', '0.8', '-i', vpath, '-r', '20', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '27', '-movflags', '+faststart', '-an', OUT]);
  console.log('wrote', OUT);
})();
