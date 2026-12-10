// Click-through test using the fake Supabase. Serve app/ on http://localhost:8765, then: node tests/e2e-playwright.js [screenshot-dir]
// Needs tests/receipt.png (any image).
const { chromium } = require('playwright');
const fs = require('fs');

const MOCK = fs.readFileSync(require('path').join(__dirname, 'mock-supabase.js'), 'utf8');
const SHOTS = process.argv[2];
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (u.pathname.endsWith('/vendor/supabase-2.118.0.js')) return route.fulfill({ body: MOCK, contentType: 'text/javascript' });
    if (u.pathname.endsWith('/config.js')) return route.fulfill({ body: "window.SIBLINGTAB_CONFIG={supabaseUrl:'https://x.supabase.co',supabaseAnonKey:'k'}", contentType: 'text/javascript' });
    return route.continue();
  });
  const base = 'http://localhost:8765/';
  let n = 0; const shot = async name => SHOTS && page.screenshot({ path: `${SHOTS}/${String(++n).padStart(2,'0')}-${name}.png`, fullPage: true });
  const step = s => console.log('✓', s);

  await page.goto(base);
  await page.getByRole('heading', { name: 'Log in', exact: true }).waitFor(); await shot('login');
  await page.getByRole('link', { name: 'Free caregiver resources' }).click();
  await page.getByRole('heading', { name: 'Caregiver resources' }).waitFor(); await shot('resources');
  if (await page.locator('.resource-list a').count() !== 5) throw new Error('resources missing');
  await page.getByRole('link', { name: '‹ Back to log in' }).click();
  await page.getByRole('heading', { name: 'Log in', exact: true }).waitFor();
  step('resources page opens without an account');
  await page.getByText('New here? Create an account').click(); await page.getByRole('heading', { name: 'Create your account' }).waitFor();
  await page.getByLabel('Email').fill('marc@example.com');
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('heading', { name: 'Set up your family space' }).waitFor();
  // First-run walkthrough: shows for a brand-new person, can be stepped through, and is skippable
  await page.getByRole('heading', { name: 'Welcome to SiblingTab' }).waitFor(); await shot('tour-1');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('heading', { name: 'Add an expense' }).waitFor();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('heading', { name: 'Welcome to SiblingTab' }).waitFor();
  await page.getByRole('button', { name: 'Skip' }).click();
  if (await page.locator('#tour').count() !== 0) throw new Error('tour should close on skip');
  await page.reload(); await page.getByRole('heading', { name: 'Set up your family space' }).waitFor();
  await page.waitForTimeout(300);
  if (await page.locator('#tour').count() !== 0) throw new Error('tour came back after skip');
  await shot('setup');
  step('sign up; walkthrough shows once, skip is remembered');
  await page.getByLabel('Name for this family space').fill('Mom’s care');
  await page.getByLabel('Your name, as your siblings know you').fill('Marc');
  await page.getByRole('button', { name: 'Create family space' }).click();
  await page.getByRole('heading', { name: 'Invite family', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Invite family', exact: true }).click();
  const link = await page.locator('.invite input').inputValue(); await shot('family-invite');
  if (!/#\/join\/[0-9a-f]{32}$/.test(link)) throw new Error('bad link ' + link);
  step('family created, invite link ' + link.slice(-40));

  // Marc logs a solo expense first
  await page.getByRole('link', { name: 'Expenses' }).click();
  await page.getByText('No expenses yet.').waitFor(); await shot('empty');
  await page.getByRole('link', { name: '+ Add an expense' }).click(); await page.getByRole('link', { name: /Enter an expense manually/ }).click(); await page.getByLabel('Amount (CAD)').waitFor();
  await page.getByLabel('Amount (CAD)').fill('30');
  await page.getByLabel('What was it for?').fill('Hospital parking');
  await page.getByLabel('Category').selectOption('transport');
  await page.getByRole('button', { name: 'Add expense' }).click();
  await page.getByText('Hospital parking').waitFor();
  step('Marc adds an expense');
  // Resources are easy to find: a card on the Expenses home, not just a link under Account
  await page.getByRole('link', { name: /Free caregiver resources/ }).click();
  await page.getByRole('heading', { name: 'Caregiver resources' }).waitFor();
  await page.getByRole('link', { name: '‹ Back' }).click();
  await page.getByText('Hospital parking').waitFor();
  step('resources card on the home screen opens the resources page');

  await page.getByRole('link', { name: 'Account' }).click();
  await page.getByRole('button', { name: 'Log out' }).click();
  await page.getByRole('heading', { name: 'Log in', exact: true }).waitFor();

  // Sibling follows invite link
  await page.goto(link);
  await page.getByText('You’ve been invited to a family').waitFor(); await shot('invited-login');
  await page.getByText('New here? Create an account').click(); await page.getByRole('heading', { name: 'Create your account' }).waitFor();
  await page.getByLabel('Email').fill('julie@example.com');
  await page.getByLabel('Password').fill('password456');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('heading', { name: 'Join “Mom’s care”' }).waitFor(); await shot('join');
  await page.getByLabel('Your name, as your siblings know you').fill('Julie');
  await page.getByRole('button', { name: 'Join family' }).click();
  await page.getByRole('heading', { name: 'Welcome to Mom’s care’s space' }).waitFor(); await shot('tour-joined');
  for (const label of ['Next', 'Next', 'Next', 'Got it']) await page.getByRole('button', { name: label, exact: true }).click();
  if (await page.locator('#tour').count() !== 0) throw new Error('tour should close at the end');
  await page.getByText('Hospital parking').waitFor();
  step('invited sibling sees the welcome walkthrough, finishes it');

  // Julie adds a pharmacy expense with a receipt, split between both
  await page.getByRole('link', { name: '+ Add an expense' }).click(); await page.getByRole('link', { name: /Enter an expense manually/ }).click(); await page.getByLabel('Amount (CAD)').waitFor();
  const boxes = page.locator('fieldset .check input'); if (await boxes.count() !== 2) throw new Error('expected 2 members');
  await page.getByLabel('Amount (CAD)').fill('$90.01');
  await page.getByLabel('What was it for?').fill('Shoppers – prescriptions');
  await page.getByText('Split evenly').waitFor();
  await page.locator('input[type=file]').setInputFiles(require('path').join(__dirname, 'receipt.png')); await shot('add-expense');
  await page.getByRole('button', { name: 'Add expense' }).click();
  await page.getByText('Shoppers – prescriptions').waitFor({ timeout: 5000 }).catch(async e => { console.log('TOAST:', await page.locator('#toast').innerText(), '| H1:', await page.locator('h1').first().innerText(), errors); throw e; }); await shot('expenses');
  step('sibling adds expense with receipt photo');

  // Automatic receipt reading: fills empty boxes, never overwrites typing, fails gracefully
  const rpath = require('path').join(__dirname, 'receipt.png');
  await page.getByRole('link', { name: '+ Add an expense' }).click(); await page.getByRole('link', { name: /Enter an expense manually/ }).click(); await page.getByLabel('Amount (CAD)').waitFor();
  await page.locator('input[type=file]').setInputFiles(rpath);
  await page.getByText('Filled in from your receipt').waitFor(); await shot('receipt-read');
  if (await page.getByLabel('Amount (CAD)').inputValue() !== '47.30') throw new Error('amount not filled');
  if (await page.getByLabel('Date paid').inputValue() !== '2026-10-05') throw new Error('date not filled');
  if (await page.getByLabel('What was it for?').inputValue() !== 'Shoppers Drug Mart – prescription') throw new Error('description not filled');
  const sent = await page.evaluate(() => window.__scanLast);
  if (!sent || sent.media_type !== 'image/jpeg' || !sent.image || sent.image.length > 1500000) throw new Error('bad image sent to reader');
  step('receipt photo pre-fills amount, date and description');

  // Photo-first path: choose the photo up front, land on a pre-filled form, only review and save
  await page.getByRole('link', { name: 'Cancel' }).click(); await page.getByRole('link', { name: '+ Add an expense' }).click();
  await page.getByRole('heading', { name: 'Add an expense' }).waitFor();
  await page.getByText('Take or upload a photo of the receipt').waitFor();
  await page.getByRole('link', { name: /Enter an expense manually/ }).waitFor(); await shot('add-choice');
  await page.locator('#receipt-pick').setInputFiles(rpath);
  await page.getByText('Filled in from your receipt').waitFor(); await shot('photo-first');
  if (await page.getByLabel('Amount (CAD)').inputValue() !== '47.30') throw new Error('photo-first amount not filled');
  if (!(await page.getByRole('button', { name: 'Add expense' }).isVisible())) throw new Error('save button missing');
  await page.getByRole('link', { name: 'Cancel' }).click(); // (not saved here, so later balance checks stay as they are)
  step('photo-first: pick photo, land on a pre-filled form ready to review and save');
  await page.getByRole('link', { name: '+ Add an expense' }).click(); await page.getByRole('link', { name: /Enter an expense manually/ }).click(); await page.getByLabel('Amount (CAD)').waitFor();
  // reader fails: manual entry still works and the person is told kindly
  // while reading: a spinner and "Reading your receipt…" are shown
  await page.evaluate(() => { window.__scanMode = 'slow'; });
  await page.locator('input[type=file]').setInputFiles([]);
  await page.locator('input[type=file]').setInputFiles(rpath);
  await page.getByText('Reading your receipt…').waitFor();
  if (await page.locator('.scan-note .spinner').count() !== 1) throw new Error('no spinner while reading');
  await page.getByText('Filled in from your receipt').waitFor();
  if (await page.locator('.scan-note .spinner').count() !== 0) throw new Error('spinner left behind');
  step('progress text and spinner show while reading, then clear');
  await page.evaluate(() => { window.__scanMode = 'notreceipt'; });
  await page.locator('input[type=file]').setInputFiles([]);
  await page.locator('input[type=file]').setInputFiles(rpath);
  await page.getByText('doesn’t look like a receipt').waitFor();
  step('not-a-receipt gets a friendly message');
  await page.evaluate(() => { window.__scanMode = 'fail'; });
  await page.locator('input[type=file]').setInputFiles([]);
  await page.locator('input[type=file]').setInputFiles(rpath);
  await page.getByText('We couldn’t read this one automatically').waitFor();
  step('reader failure shows a gentle message');
  await page.evaluate(() => { window.__scanMode = 'limit'; });
  await page.locator('input[type=file]').setInputFiles([]);
  await page.locator('input[type=file]').setInputFiles(rpath);
  await page.getByText('used today’s automatic readings').waitFor();
  step('daily limit shows a gentle message');
  // typing is never overwritten
  await page.evaluate(() => { window.__scanMode = 'ok'; });
  await page.getByLabel('Amount (CAD)').fill('12.00');
  await page.locator('input[type=file]').setInputFiles([]);
  await page.locator('input[type=file]').setInputFiles(rpath);
  await page.getByText('Filled in from your receipt').waitFor();
  if (await page.getByLabel('Amount (CAD)').inputValue() !== '12.00') throw new Error('typed amount was overwritten');
  step('typed amount is kept');
  await page.getByRole('link', { name: 'Cancel' }).click();

  await page.getByText('Shoppers – prescriptions').click();
  await page.locator('.receipt img').waitFor(); await shot('detail');
  const split = await page.locator('.facts').innerText();
  if (!split.includes('$45.01') || !split.includes('$45.00')) throw new Error('split wrong: ' + split);
  step('receipt shows, split 45.01 / 45.00');

  await page.getByRole('link', { name: '‹ All expenses' }).click();
  await page.getByRole('link', { name: 'Balances' }).click();
  // Marc paid 30 (only his share), Julie paid 90.01 split → Marc owes Julie 45.00
  await page.locator('li.owe').waitFor(); await shot('balances');
  const owe = await page.locator('li.owe').innerText();
  if (!/Marc owes Julie \(you\)\s*\$45\.01/.test(owe.replace(/\n/g, ' '))) throw new Error('owe wrong: ' + owe);
  step('who owes whom: ' + owe.replace(/\s+/g, ' '));
  await page.getByRole('button', { name: 'Mark paid' }).click();
  await page.getByLabel('Amount (CAD)').fill('20');
  await page.getByLabel('Note (optional)').fill('e-Transfer');
  await page.getByRole('button', { name: 'Record payment' }).click();
  await page.getByText('Payments between siblings').waitFor(); await shot('after-payment');
  const owe2 = await page.locator('li.owe').innerText();
  if (!owe2.includes("$25.01")) throw new Error('after payment wrong: ' + owe2);
  step('partial payment recorded, now owes $25.01');

  await page.getByRole('link', { name: 'Tax time' }).click();
  await page.locator('.tax-person').first().waitFor();
  const tax = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
  if (!tax.includes('Marc paid $30.00') || !tax.includes('Julie (you) paid $90.01')) throw new Error('tax totals wrong: ' + tax);
  if (!tax.includes('Often claimable as medical expenses 1 expense $90.01')) throw new Error('tax group wrong: ' + tax);
  if (!tax.includes('Sometimes claimable: check the rules 1 expense · 1 without a receipt photo $30.00')) throw new Error('tax check group wrong: ' + tax);
  await page.locator('.tax-often summary').click();
  await page.getByRole('link', { name: 'Shoppers – prescriptions' }).waitFor(); await shot('export');
  step('tax summary groups what each sibling paid');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download spreadsheet' }).click()]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  console.log('   CSV file:', dl.suggestedFilename()); console.log(csv.split('\r\n').map(l => '   ' + l).join('\n'));
  step('CSV export');
  await page.getByRole('link', { name: 'Create tax package' }).click();
  await page.getByRole('heading', { name: /eligible expense summary/ }).first().waitFor(); await shot('tax-package');
  await page.getByText('Itemized list').first().waitFor();
  step('tax package shows totals, itemized list and receipts section');
  await page.getByRole('link', { name: 'Back to Tax time' }).click();

  // Replay the walkthrough from the Account page
  await page.getByRole('link', { name: 'Account' }).click();
  await page.getByRole('button', { name: 'Show the quick tour again' }).click();
  await page.getByRole('heading', { name: 'Welcome to SiblingTab' }).waitFor();
  await page.keyboard.press('Escape');
  if (await page.locator('#tour').count() !== 0) throw new Error('Escape should close the tour');
  step('tour can be replayed from Account and closed with Escape');

  // Marc can see but not edit Julie's expense

  await page.getByRole('button', { name: 'Log out' }).click();
  await page.getByRole('heading', { name: 'Log in', exact: true }).waitFor();
  await page.getByLabel('Email').fill('marc@example.com');
  await page.getByLabel('Password').fill('wrong');
  await page.getByRole('button', { name: 'Log in' }).click();
   await page.getByText('don’t match').waitFor();
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByText('Shoppers – prescriptions').click();
  await page.getByText('Only Julie can edit').waitFor();
  step('wrong password message; Marc sees sibling expense read-only');
  await page.goBack();
  await page.getByText('Hospital parking').click();
  await page.getByRole('link', { name: 'Edit' }).click();
  await page.getByLabel('Amount (CAD)').fill('31.50');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('heading', { name: '$31.50' }).waitFor();
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Tap again to delete' }).click();
  await page.getByText('Expense deleted').waitFor(); await page.getByRole('link', { name: '+ Add an expense' }).waitFor();
  if (await page.getByText('Hospital parking').count()) throw new Error('not deleted');
  step('edit and delete own expense');

  // Account page: photo, name, password
  await page.getByRole('link', { name: 'Account' }).click();
  await page.getByRole('heading', { name: 'Your account' }).waitFor();
  // Monthly summary email switch: off by default, remembers being turned on and off
  const sw = page.getByLabel('Email me a summary once a month');
  if (await sw.isChecked()) throw new Error('monthly summary should default to off');
  await sw.check();
  await page.getByText('Monthly summary is on').waitFor();
  await page.reload(); await page.getByRole('heading', { name: 'Your account' }).waitFor();
  if (!(await page.getByLabel('Email me a summary once a month').isChecked())) throw new Error('monthly summary did not stick');
  await page.getByLabel('Email me a summary once a month').uncheck();
  await page.getByText('Monthly summary is off').waitFor();
  step('monthly summary switch');
  const al = page.getByLabel('Email me when someone in my family adds an expense');
  if (await al.isChecked()) throw new Error('new expense emails should default to off');
  await al.check();
  await page.getByText('New expense emails are on').waitFor();
  await page.reload(); await page.getByRole('heading', { name: 'Your account' }).waitFor();
  if (!(await page.getByLabel('Email me when someone in my family adds an expense').isChecked())) throw new Error('new expense emails did not stick');
  await page.getByLabel('Email me when someone in my family adds an expense').uncheck();
  await page.getByText('New expense emails are off').waitFor();
  step('new expense emails switch');
  await page.goto(base + '#/unsubscribe/11111111-2222-3333-4444-555555555555');
  await page.getByRole('heading', { name: 'You’re unsubscribed' }).waitFor();
  step('unsubscribe link page');
  await page.goto(base + '#/unsubscribe-expenses/11111111-2222-3333-4444-555555555555');
  await page.getByRole('heading', { name: 'You’re unsubscribed' }).waitFor();
  await page.getByText('new expense emails any more').waitFor();
  step('expense email unsubscribe page');
  await page.goto(base + '#/account'); await page.getByRole('heading', { name: 'Your account' }).waitFor();
  await page.locator('#photo-input').setInputFiles(require('path').join(__dirname, 'avatar.png'));
  await page.getByText('Photo updated').waitFor();
  await page.locator('.photo-row img.avatar').waitFor();
  await page.locator('.topbar img.avatar').waitFor(); await shot('account');
  step('profile photo uploaded, shows in top bar');
  await page.getByLabel('Your name').fill('Marc S');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Name updated').waitFor();
  await page.getByLabel('Current password').fill('nope1234');
  await page.getByLabel('New password').first().fill('newpass123');
  await page.getByLabel('New password again').fill('newpass123');
  await page.getByRole('button', { name: 'Change password' }).click();
  await page.getByText('current password isn’t right').waitFor();
  await page.getByLabel('Current password').fill('password123');
  await page.getByRole('button', { name: 'Change password' }).click();
  await page.getByText('Password changed').waitFor();
  step('name changed; password change checks the current password');
  await page.getByRole('link', { name: 'My family spaces' }).click();
  await page.getByText('Mom’s care').first().click();
  await page.getByRole('link', { name: 'Balances' }).click();
  await page.locator('li.owe').waitFor();
  const owe3 = (await page.locator('li.owe').innerText()).replace(/\s+/g, ' ');
  if (!owe3.includes('Marc S (you) owes Julie')) throw new Error('renamed owe wrong: ' + owe3);
  if (await page.locator('li.owe img.avatar').count() < 1) throw new Error('no avatar on balances');
  step('new name and photo show on Balances');

  // Owner-only stats page
  await page.getByRole('link', { name: 'Account' }).click();
  await page.getByRole('link', { name: 'App stats (only you see this)' }).click();
  await page.getByRole('heading', { name: 'App stats' }).waitFor(); await shot('stats');
  const st = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
  if (!st.includes('Accounts 2') || !st.includes('With a receipt photo 1')) throw new Error('stats wrong: ' + st);
  for (const want of ['Receipts uploaded 1', 'Auto-reads 7', 'Read successfully 4', 'Read failures 2', 'Estimated AI cost $0.07']) {
    if (!st.includes(want)) throw new Error('receipt stats missing "' + want + '": ' + st);
  }
  step('owner sees app stats and receipt counts');

  // Julie deletes her account; Marc's records keep her as "Former member"
  await page.getByRole('link', { name: 'Account' }).click();
  await page.getByRole('button', { name: 'Log out' }).click();
  await page.getByRole('heading', { name: 'Log in', exact: true }).waitFor();
  await page.getByLabel('Email').fill('julie@example.com');
  await page.getByLabel('Password').fill('password456');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByText('Shoppers – prescriptions').waitFor();
  await page.getByRole('link', { name: 'Account' }).click();
  await page.getByRole('heading', { name: 'Your account' }).waitFor(); await page.waitForTimeout(300);
  if (await page.getByRole('link', { name: /App stats/ }).isVisible()) throw new Error('non-owner sees stats link');
  await page.goto(base + '#/stats'); await page.getByRole('heading', { name: 'Page not found' }).waitFor();
  await page.goto(base + '#/account'); await page.getByRole('heading', { name: 'Your account' }).waitFor();
  step('other siblings cannot see app stats');
  await page.getByText('Delete my account').first().click();
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await page.getByText('Type DELETE to confirm.').first().waitFor();
  await page.getByLabel('Type DELETE to confirm').fill('delete'); await shot('delete-account');
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await page.getByText('Your account has been deleted.').waitFor();
  await page.getByRole('heading', { name: 'Log in', exact: true }).waitFor();
  await page.getByLabel('Email').fill('marc@example.com');
  await page.getByLabel('Password').fill('newpass123');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('link', { name: 'Balances' }).click();
  await page.locator('li.owe').waitFor(); await shot('former-member');
  const owe4 = (await page.locator('li.owe').innerText()).replace(/\s+/g, ' ');
  if (!owe4.includes('Former member')) throw new Error('former member wrong: ' + owe4);
  await page.getByRole('link', { name: 'Expenses' }).click();
  await page.getByRole('link', { name: '+ Add an expense' }).click(); await page.getByRole('link', { name: /Enter an expense manually/ }).click(); await page.getByLabel('Amount (CAD)').waitFor();
  if (await page.locator('fieldset .check input').count() !== 1) throw new Error('former member still pickable');
  step('deleted account shows as Former member, cannot be picked for new expenses');

  await page.setViewportSize({ width: 1280, height: 900 }); await page.goto(base + '#/f/x'); await page.waitForTimeout(300); await shot('bad-family');
  console.log(errors.length ? 'PAGE ERRORS:\n' + errors.join('\n') : 'no page errors');
  await browser.close();
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
