/* SiblingTab: opt-in Google Analytics for siblingtab.com.
   Analytics is OFF until the visitor clicks "Allow" (Quebec Law 25 / PIPEDA).
   The choice is remembered in this browser. Any link with data-cookie-settings
   reopens the banner. Not used in the app (app.siblingtab.com). */
(function () {
  var GA_ID = 'G-F5ZQJB9XVB';
  var KEY = 'st_analytics_choice'; // "yes" or "no"

  function getChoice() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function setChoice(v) { try { localStorage.setItem(KEY, v); } catch (e) {} }

  function loadAnalytics() {
    if (window.__stGaLoaded) return;
    window.__stGaLoaded = true;
    window['ga-disable-' + GA_ID] = false;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', GA_ID, {
      allow_google_signals: false,
      allow_ad_personalization_signals: false
    });
    var s = document.createElement('script');
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtag/js?id=' + GA_ID;
    document.head.appendChild(s);
  }

  // Sends a GA4 event only when the visitor has allowed analytics (gtag exists
  // only after "Allow") and has not switched it off since. Otherwise it does nothing.
  window.stTrack = function (name, params) {
    try {
      if (window.gtag && window.__stGaLoaded && !window['ga-disable-' + GA_ID]) {
        var p = params || {};
        p.transport_type = 'beacon';
        window.gtag('event', name, p);
      }
    } catch (e) {}
  };

  function stopAnalytics() {
    window['ga-disable-' + GA_ID] = true;
    // Remove Google Analytics cookies (_ga, _ga_XXXX) for this site.
    var host = location.hostname.replace(/^www\./, '');
    document.cookie.split(';').forEach(function (c) {
      var name = c.split('=')[0].trim();
      if (name.indexOf('_ga') === 0) {
        ['', '; domain=' + host, '; domain=.' + host].forEach(function (d) {
          document.cookie = name + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/' + d;
        });
      }
    });
  }

  var css =
    '#st-consent{position:fixed;left:16px;right:16px;bottom:16px;z-index:9999;max-width:560px;margin:0 auto;' +
    'background:#fff;color:#1d2a2a;border:1px solid #e4ddd2;border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.12);' +
    'padding:16px 18px;font:15px/1.5 Inter,system-ui,-apple-system,sans-serif}' +
    '#st-consent p{margin:0 0 12px}#st-consent a{color:#1f5c57;font-weight:600}' +
    '#st-consent .st-btns{display:flex;gap:10px;flex-wrap:wrap}' +
    '#st-consent button{flex:1 1 120px;font:600 15px/1 Inter,system-ui,sans-serif;padding:11px 14px;border-radius:10px;cursor:pointer;' +
    'border:2px solid #1f5c57}' +
    '#st-consent .st-yes{background:#1f5c57;color:#fff}#st-consent .st-no{background:#fff;color:#1f5c57}';

  function showBanner() {
    if (document.getElementById('st-consent')) return;
    if (!document.getElementById('st-consent-css')) {
      var st = document.createElement('style');
      st.id = 'st-consent-css';
      st.textContent = css;
      document.head.appendChild(st);
    }
    var box = document.createElement('div');
    box.id = 'st-consent';
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', 'Analytics choice');
    box.innerHTML =
      '<p>Help us improve this site? With your OK, Google Analytics gives us simple visit counts so we can see which pages are helpful. ' +
      'No ads, and nothing is tracked inside the app. <a href="/privacy.html#cookies">Privacy details</a></p>' +
      '<div class="st-btns"><button type="button" class="st-no">No thanks</button>' +
      '<button type="button" class="st-yes">Allow</button></div>';
    box.querySelector('.st-yes').onclick = function () { setChoice('yes'); box.remove(); loadAnalytics(); };
    box.querySelector('.st-no').onclick = function () { setChoice('no'); box.remove(); stopAnalytics(); };
    document.body.appendChild(box);
  }


  // Small, polite invitation to start the free trial. Shows once after a while (or after scrolling),
  // never at the same time as the analytics banner, and is remembered for 60 days once closed or clicked.
  var POP_KEY = 'st_trial_popup_until';
  function popupOk() {
    if (/thanks/.test(location.pathname)) return false;
    if (location.pathname === '/' || /^\/index\.html$/.test(location.pathname)) return false; // the home page already has the trial button
    try { var u = parseInt(localStorage.getItem(POP_KEY) || '0', 10); return !(u && Date.now() < u); } catch (e) { return true; }
  }
  function rememberPopup() { try { localStorage.setItem(POP_KEY, String(Date.now() + 60 * 86400000)); } catch (e) {} }
  function showTrialPopup() {
    if (document.getElementById('st-trial') || !popupOk()) return;
    if (document.getElementById('st-consent')) { setTimeout(showTrialPopup, 4000); return; }
    var st = document.createElement('style');
    st.textContent =
      '#st-trial{position:fixed;right:16px;bottom:16px;z-index:9000;width:340px;max-width:calc(100vw - 32px);background:#fff;color:#1d2a2a;' +
      'border:1.5px solid #1f5c57;border-left:6px solid #e0795a;border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.15);padding:18px 18px 16px;' +
      'font:17px/1.45 Inter,system-ui,-apple-system,sans-serif}' +
      '#st-trial b{display:block;font-size:18px;margin:0 36px 6px 0}#st-trial p{margin:0 0 12px}' +
      '#st-trial .st-go{display:block;text-align:center;background:#1f5c57;color:#fff;font-weight:600;text-decoration:none;padding:13px 16px;border-radius:12px}' +
      '#st-trial .st-x{position:absolute;top:6px;right:6px;width:44px;height:44px;border:0;background:none;font-size:28px;line-height:1;color:#1f5c57;cursor:pointer;border-radius:10px}' +
      '#st-trial .st-go:focus-visible,#st-trial .st-x:focus-visible{outline:3px solid #e0795a;outline-offset:2px}';
    document.head.appendChild(st);
    var box = document.createElement('div');
    box.id = 'st-trial';
    box.setAttribute('role', 'complementary');
    box.setAttribute('aria-label', 'Free trial');
    box.innerHTML = '<button type="button" class="st-x" aria-label="Close">&times;</button>' +
      '<b>Try SiblingTab free for 14 days</b>' +
      '<p>One shared record of your family’s care costs. $8 CAD a month after the trial. Cancel any time.</p>' +
      '<a class="st-go" href="https://app.siblingtab.com/#/plan" data-ga-event="early_access_click" data-ga-where="popup">Start your free trial</a>';
    box.querySelector('.st-x').onclick = function () { rememberPopup(); box.remove(); window.stTrack('trial_popup_close', { link_location: location.pathname }); };
    box.querySelector('.st-go').addEventListener('click', rememberPopup);
    document.body.appendChild(box);
    window.stTrack('trial_popup_view', { link_location: location.pathname });
  }
  function scheduleTrialPopup() {
    if (!popupOk()) return;
    var done = false;
    function go() { if (done) return; done = true; window.removeEventListener('scroll', onScroll); showTrialPopup(); }
    function onScroll() { var h = document.documentElement; if ((window.scrollY + window.innerHeight) / h.scrollHeight > 0.6) go(); }
    window.addEventListener('scroll', onScroll, { passive: true });
    setTimeout(go, 25000);
  }

  function init() {
    var choice = getChoice();
    if (choice === 'yes') loadAnalytics();
    else if (choice !== 'no') showBanner();

    scheduleTrialPopup();

    // Any link or button with data-ga-event="name" reports that event on click.
    document.addEventListener('click', function (e) {
      var ev = e.target.closest && e.target.closest('[data-ga-event]');
      if (ev) window.stTrack(ev.getAttribute('data-ga-event'), { link_location: ev.getAttribute('data-ga-where') || '' });
      // Free downloads (the checklist PDF and the cost-split spreadsheet): event "resource_download" with the file name.
      var a = e.target.closest && e.target.closest('a[href*="/downloads/"], a[href^="downloads/"]');
      if (a) {
        var file = (a.getAttribute('href') || '').split('?')[0].split('/').pop();
        window.stTrack('resource_download', { file_name: file, file_extension: (file.split('.')[1] || ''), link_location: location.pathname });
      }
    });

    document.addEventListener('click', function (e) {
      var t = e.target.closest && e.target.closest('[data-cookie-settings]');
      if (t) { e.preventDefault(); showBanner(); }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
