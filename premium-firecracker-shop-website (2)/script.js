/* ============================================================
   FIRE CRACKER — Premium Fireworks Store
   Single data source: product.json  (loaded via fetch)
   Reviews: productreview.json + localStorage
   ============================================================ */
/* Global safety net — makes any fatal error visible instead of a blank page */
window.addEventListener('error', function (e) {
  if (document.getElementById('fc-fatal')) return;
  var d = document.createElement('div');
  d.id = 'fc-fatal';
  d.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#fffdf8;overflow:auto;' +
    'padding:60px 24px;font-family:system-ui,sans-serif';
  d.innerHTML = '<div style="max-width:680px;margin:0 auto;background:#fff;border:1px solid #ececec;' +
    'border-radius:14px;padding:36px">' +
    '<h2 style="margin:0 0 12px;font-size:22px;color:#222">Script error</h2>' +
    '<p style="color:#666;font-size:14.5px;line-height:1.6;margin:0 0 10px">' + (e.message || 'Unknown') + '</p>' +
    '<p style="color:#999;font-size:12.5px;margin:0 0 18px">' + (e.filename || '') + ' — line ' + (e.lineno || '?') + '</p>' +
    '<a href="index.html" style="display:inline-block;background:#e53935;color:#fff;padding:12px 24px;' +
    'border-radius:8px;text-decoration:none;font-size:14px">Reload</a></div>';
  (document.body || document.documentElement).appendChild(d);
});

(function () {
  'use strict';

  /* ============================================================
     WOOCOMMERCE-READY URL BUILDER
     Change ONE line below when migrating to WooCommerce:
        'product-detail.html?slug={slug}'  ->  '/product/{slug}/'
     ============================================================ */
  let URL_PATTERN = 'product-detail.html?slug={slug}';
  const productUrl = slug => URL_PATTERN.replace('{slug}', encodeURIComponent(slug));
  const categoryUrl = name => 'products.html?cat=' + encodeURIComponent(name);

  /* ---------------- DATA STORE ---------------- */
  const DB = { products: [], categories: [], brands: [], coupons: [], store: {}, reviews: [], reviewMeta: {} };
  const bySlug = s => DB.products.find(p => p.slug === s);
  const catCount = n => DB.products.filter(p => p.category === n).length;

  /* Indian Rupee formatting — lakh grouping, e.g. ₹1,24,999 */
  function money(n) {
    const v = Math.round(Number(n || 0));
    const sym = DB.store.currency_symbol || '₹';
    try { return sym + v.toLocaleString(DB.store.locale || 'en-IN', { maximumFractionDigits: 0 }); }
    catch (e) { return sym + v.toLocaleString('en-IN'); }
  }

  /* Loads JSON via fetch, falls back to XHR (works on file:// in some browsers) */
  function getJSON(url) {
    return new Promise(resolve => {
      const viaXHR = () => {
        try {
          const x = new XMLHttpRequest();
          x.open('GET', url, true);
          x.onreadystatechange = () => {
            if (x.readyState !== 4) return;
            if (x.status === 200 || x.status === 0) {
              try { resolve(JSON.parse(x.responseText)); } catch (e) { resolve(null); }
            } else resolve(null);
          };
          x.onerror = () => resolve(null);
          x.send();
        } catch (e) { resolve(null); }
      };
      if (typeof fetch !== 'function') return viaXHR();
      fetch(url, { cache: 'no-store' })
        .then(r => r.ok ? r.json() : null)
        .then(j => j ? resolve(j) : viaXHR())
        .catch(viaXHR);
    });
  }

  function loadData() {
    // Storefront now reads through the same API the admin panel writes
    // through (api/products.php), so the flow is truly
    // admin panel -> api -> product.json -> storefront end to end.
    // Falls back to the raw file only if the API can't be reached
    // (e.g. no PHP server running yet, or opened via file://).
    return getJSON('api/products.php').then(json => {
      if (json && json.products && json.products.length) return json;
      return getJSON('product.json');
    }).then(json => {
      if (!json || !json.products || !json.products.length) throw new Error('product data unavailable');
      DB.products = json.products;
      DB.categories = (json.categories || []).map(c => Object.assign({}, c, {
        count: json.products.filter(p => p.category === c.name).length
      }));
      DB.brands = json.brands || [...new Set(DB.products.map(p => p.brand))];
      DB.coupons = json.coupons || [];
      DB.store = json.store || {};
      if (DB.store.product_url_pattern) URL_PATTERN = DB.store.product_url_pattern;
      return loadReviews().then(() => DB);
    });
  }

  /* ---------------- STORAGE ---------------- */
  const store = {
    get(k, f) { try { return JSON.parse(localStorage.getItem(k)) || f; } catch (e) { return f; } },
    set(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
  };
  let cart = store.get('fc_cart_v2', []);
  let wish = store.get('fc_wish_v2', []);
  let recent = store.get('fc_recent_v2', []);
  const saveCart = () => { store.set('fc_cart_v2', cart); syncBadges(); };
  const saveWish = () => { store.set('fc_wish_v2', wish); syncBadges(); };

  /* ---------------- REVIEWS ---------------- */
  const REVIEW_KEY = 'fc_reviews_v1';
  function loadReviews() {
    return getJSON('productreview.json').then(j => {
      DB.reviewMeta = (j && j.meta) || {};
      const seed = (j && j.reviews) || [];
      const local = store.get(REVIEW_KEY, []);
      const seen = {};
      DB.reviews = seed.concat(local).filter(r => {
        if (!r || !r.id || seen[r.id]) return false;
        seen[r.id] = 1; return true;
      });
      return DB.reviews;
    });
  }
  const reviewsFor = slug => DB.reviews
    .filter(r => r.product_slug === slug)
    .sort((a, b) => new Date(b.time) - new Date(a.time));

  function saveReview(rev) {
    const local = store.get(REVIEW_KEY, []);
    local.push(rev);
    store.set(REVIEW_KEY, local);
    DB.reviews.push(rev);
  }

  function timeAgo(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    const s = Math.floor((Date.now() - d.getTime()) / 1000);
    if (s < 60) return 'Just now';
    const m = Math.floor(s / 60); if (m < 60) return m + (m === 1 ? ' minute ago' : ' minutes ago');
    const h = Math.floor(m / 60); if (h < 24) return h + (h === 1 ? ' hour ago' : ' hours ago');
    const dy = Math.floor(h / 24); if (dy === 1) return 'Yesterday';
    if (dy < 7) return dy + ' days ago';
    const w = Math.floor(dy / 7); if (w < 5) return w + (w === 1 ? ' week ago' : ' weeks ago');
    const mo = Math.floor(dy / 30); if (mo < 12) return mo + (mo === 1 ? ' month ago' : ' months ago');
    const y = Math.floor(dy / 365); return y + (y === 1 ? ' year ago' : ' years ago');
  }
  const initials = n => String(n || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  window.FCReviews = {
    export: () => JSON.stringify(store.get(REVIEW_KEY, []), null, 2),
    clear: () => { localStorage.removeItem(REVIEW_KEY); return 'Local reviews cleared.'; }
  };

  function dataError() {
    ['#categoryGrid', '#popularGrid', '#bestGrid', '#newGrid', '#trendingGrid',
      '#dealsGrid', '#festivalGrid', '#instaGrid', '#shopGrid', '#pdRoot',
      '#cartRoot', '#wishRoot', '#relatedGrid', '#recentGrid', '#aboutProducts'
    ].forEach(s => { const e = document.querySelector(s); if (e) e.innerHTML = ''; });

    const box = document.createElement('div');
    box.className = 'data-error';
    box.innerHTML = `<div class="de-card">
        <span class="de-ic">${ICON.shield}</span>
        <h2>Product data could not be loaded</h2>
        <p>Your browser blocked <b>product.json</b> because the page was opened directly
        from your computer (<code>file://</code>). Browsers only allow data files to load over a web server.</p>
        <p class="de-fix"><b>Quick fix —</b> open a terminal in this folder and run one of these,
        then visit <code>http://localhost:8000</code></p>
        <pre>python -m http.server 8000</pre>
        <pre>npx serve .</pre>
        <p class="de-alt">In VS Code you can also right-click <code>index.html</code>
        and choose <b>“Open with Live Server”</b>.</p>
        <a href="index.html" class="btn btn-primary">Reload Page</a>
      </div>`;
    const main = document.querySelector('main') || document.body;
    const footer = document.getElementById('site-footer');
    if (footer && footer.parentNode) footer.parentNode.insertBefore(box, footer);
    else main.appendChild(box);
  }

  /* ---------------- SVG ICON LIBRARY ---------------- */
  const ICON = {
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20.8 5.6a5.2 5.2 0 0 0-7.4 0L12 7l-1.4-1.4a5.2 5.2 0 0 0-7.4 7.4L12 21.4l8.8-8.4a5.2 5.2 0 0 0 0-7.4Z"/></svg>',
    heartFill: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M20.8 5.6a5.2 5.2 0 0 0-7.4 0L12 7l-1.4-1.4a5.2 5.2 0 0 0-7.4 7.4L12 21.4l8.8-8.4a5.2 5.2 0 0 0 0-7.4Z"/></svg>',
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-6 8-6s8 2 8 6"/></svg>',
    cart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4h2.2l2 11.4a2 2 0 0 0 2 1.6h7.6a2 2 0 0 0 2-1.6L20.5 8H6.2"/><circle cx="10" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/></svg>',
    phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16.9v2.6a2 2 0 0 1-2.2 2 19.5 19.5 0 0 1-8.5-3 19.2 19.2 0 0 1-5.9-5.9 19.5 19.5 0 0 1-3-8.6A2 2 0 0 1 3.4 2H6a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.5 2.1L7.1 9.9a16 16 0 0 0 6 6l1.2-1.1a2 2 0 0 1 2.1-.5c.9.3 1.9.6 2.9.7A2 2 0 0 1 21 16.9Z"/></svg>',
    mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m3.5 7 8.5 6 8.5-6"/></svg>',
    truck: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 6.5h11v10H2z"/><path d="M13 10h4l4 3.2v3.3h-8"/><circle cx="6.5" cy="18" r="1.8"/><circle cx="17" cy="18" r="1.8"/></svg>',
    shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 5 6v6c0 4.2 3 7.9 7 9 4-1.1 7-4.8 7-9V6l-7-3Z"/><path d="m9 12 2 2 4-4"/></svg>',
    medal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="15" r="5"/><path d="m8 3 2 6M16 3l-2 6M12 13v4"/></svg>',
    star: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="m12 2.6 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3-5.8 3 1.1-6.5L2.6 9.4l6.5-.9L12 2.6Z"/></svg>',
    eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/></svg>',
    arrowRight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    arrowLeft: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>',
    arrowUp: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    close: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m4 12.5 5 5L20 6.5"/></svg>',
    trash: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s7-5.6 7-11a7 7 0 1 0-14 0c0 5.4 7 11 7 11Z"/><circle cx="12" cy="10" r="2.6"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5.2l3.4 2"/></svg>',
    fire: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12.7 2c.6 2.6-.6 4.3-2 5.8-1.6 1.7-3.4 3.3-3.4 6.3A6.7 6.7 0 0 0 14 20.7c3.3-.4 5.7-3.2 5.7-6.6 0-4-2.4-6.2-3.6-8.4-.5 1.3-1.3 2-2.2 2.5.4-2.4-.2-4.5-1.2-6.2Z"/></svg>',
    firework: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M12 2v4M12 18v4M2 12h4M18 12h4M4.9 4.9l2.9 2.9M16.2 16.2l2.9 2.9M19.1 4.9l-2.9 2.9M7.8 16.2l-2.9 2.9"/><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/></svg>',
    gift: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="13" rx="2"/><path d="M3 12.5h18M12 8v13M12 8S10.5 3.5 8 4.4 9.6 8 12 8ZM12 8s1.5-4.5 4-3.6S14.4 8 12 8Z"/></svg>',
    quote: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 6C6 7.3 4 10 4 13.4 4 16.5 5.9 18.5 8.3 18.5c2 0 3.6-1.5 3.6-3.5 0-1.9-1.4-3.3-3.2-3.3-.4 0-.8 0-1.1.2.4-1.6 1.7-3 3.3-3.9L9 6Zm9 0c-3 1.3-5 4-5 7.4 0 3.1 1.9 5.1 4.3 5.1 2 0 3.6-1.5 3.6-3.5 0-1.9-1.4-3.3-3.2-3.3-.4 0-.8 0-1.1.2.4-1.6 1.7-3 3.3-3.9L18 6Z"/></svg>',
    insta: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.2" cy="6.8" r="1.1" fill="currentColor"/></svg>',
    fb: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M14 9h3V6h-3c-2.2 0-4 1.8-4 4v2H8v3h2v7h3v-7h3l1-3h-4v-2c0-.6.4-1 1-1Z"/></svg>',
    tw: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M18.9 3H22l-7 8 8.2 10h-6.4l-5-6.1L5.9 21H2.8l7.5-8.6L2.4 3h6.6l4.5 5.6L18.9 3Zm-1.1 16h1.7L7.3 4.8H5.5L17.8 19Z"/></svg>',
    yt: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M22 12s0-3.3-.4-4.9a2.6 2.6 0 0 0-1.8-1.8C18.1 5 12 5 12 5s-6.1 0-7.8.4A2.6 2.6 0 0 0 2.4 7.2C2 8.7 2 12 2 12s0 3.3.4 4.8c.2.9.9 1.6 1.8 1.8 1.7.4 7.8.4 7.8.4s6.1 0 7.8-.4a2.6 2.6 0 0 0 1.8-1.8c.4-1.5.4-4.8.4-4.8Zm-12 3V9l5.2 3L10 15Z"/></svg>',
    wa: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.6 15L2 22l5.2-1.4A10 10 0 1 0 12 2Zm5.3 14c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .1-1.7-.1-.4-.1-.9-.3-1.5-.6a11 11 0 0 1-4.3-4.3c-.4-.7-.7-1.4-.7-2 0-.7.3-1.3.6-1.6.2-.3.5-.4.7-.4h.5c.2 0 .4 0 .6.5l.8 1.8c.1.2 0 .4-.1.5l-.3.4c-.1.2-.3.3-.1.6.3.5.8 1.2 1.4 1.7.7.6 1.3.8 1.6 1 .2.1.4 0 .5-.1l.7-.8c.2-.2.3-.2.6-.1l1.7.8c.3.2.5.2.5.4v1Z"/></svg>',
    download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v11M7.5 10 12 14.5 16.5 10M4 20h16"/></svg>',
    box: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 8 4v10l-8 4-8-4V7l8-4Z"/><path d="M4 7l8 4 8-4M12 11v10"/></svg>',
    leaf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20 4C9 4 4 9 4 16c0 2 1 4 1 4s7 1 11-3c3.5-3.5 4-13 4-13Z"/><path d="M5 20 14 11"/></svg>',
    users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="9" cy="8" r="3.4"/><path d="M2.8 19c0-3.4 2.8-5.2 6.2-5.2S15.2 15.6 15.2 19"/><path d="M16 5.2a3.4 3.4 0 0 1 0 6.6M17.5 13.9c2.3.5 3.7 2.2 3.7 5.1"/></svg>'
  };

  /* ============================================================
     MAIL MODULE — templates + delivery
     ------------------------------------------------------------
     SMTP cannot run inside a browser (it needs a raw TCP socket)
     and any password placed in JS is publicly readable. So this
     module BUILDS the HTML email and POSTs it to an endpoint you
     control, where the SMTP credentials live safely.

     Point ENDPOINT at your mailer, e.g.
        MAIL.ENDPOINT = 'https://yourdomain.com/send-mail.php';
     A ready-to-paste server script is documented at the bottom
     of this file.

     With no ENDPOINT set the site still works: the email opens in
     a preview window so you can verify the design.
     ============================================================ */
  const MAIL = {
    ENDPOINT: 'send-mail.php',                      // mailer that holds the SMTP password
    FROM_NAME: 'Fire Cracker',
    FROM: 'crewmatrix2026@gmail.com',
    ADMIN: 'crewmatrix2026@gmail.com',              // where enquiries / order alerts go
    BRAND: 'FireCracker',
    SITE: 'https://firecracker.shop',
    PHONE: '+91 98400 55123',
    ADDRESS: '142 Celebration Avenue, Sivakasi Industrial Park, TN 626123'
  };

  /* ---- shared email shell (table layout = works in all clients) ---- */
  function mailShell(title, preheader, body) {
    return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title></head>
<body style="margin:0;padding:0;background:#f4f1ea;font-family:Arial,Helvetica,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1ea;padding:28px 12px">
<tr><td align="center">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0"
    style="max-width:600px;width:100%;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #ececec">

    <tr><td style="background:#161616;padding:26px 30px">
      <table role="presentation" width="100%"><tr>
        <td style="font-family:Arial,Helvetica,sans-serif;font-size:22px;font-weight:bold;color:#ffffff;letter-spacing:-.5px">
          Fire<span style="color:#e53935">Cracker</span>
          <div style="font-size:9px;letter-spacing:3px;color:#ffb300;font-weight:normal;padding-top:3px">PREMIUM FIREWORKS</div>
        </td>
        <td align="right" style="font-size:11px;color:#8f8a80">${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
      </tr></table>
    </td></tr>

    ${body}

    <tr><td style="background:#161616;padding:24px 30px;color:#8f8a80;font-size:12px;line-height:1.7">
      <div style="color:#ffffff;font-size:13px;font-weight:bold;margin-bottom:6px">${MAIL.BRAND}</div>
      ${MAIL.ADDRESS}<br>
      ${MAIL.PHONE} &nbsp;·&nbsp; ${MAIL.FROM}
      <div style="border-top:1px solid #2a2a2a;margin-top:16px;padding-top:14px;color:#6f6a62;font-size:11px">
        © ${new Date().getFullYear()} ${MAIL.BRAND}. Licensed &amp; PESO certified fireworks.<br>
        Always follow the safety guidance supplied with your order.
      </div>
    </td></tr>

  </table>
</td></tr></table></body></html>`;
  }

  const mailBtn = (label, href) =>
    `<a href="${href}" style="display:inline-block;background:#e53935;color:#ffffff;text-decoration:none;
      font-size:14px;font-weight:bold;padding:13px 28px;border-radius:8px">${label}</a>`;

  const mailRow = (k, v, strong) =>
    `<tr><td style="padding:9px 0;border-bottom:1px solid #f0ece4;font-size:14px;color:#666">${k}</td>
     <td align="right" style="padding:9px 0;border-bottom:1px solid #f0ece4;font-size:14px;
     color:${strong ? '#e53935' : '#222'};font-weight:${strong ? 'bold' : '600'}">${v}</td></tr>`;

  /* ---- ORDER INVOICE (customer + admin variants) ---- */
  function buildOrderEmail(o, who) {
    const admin = who === 'admin';
    const items = (o.items || []).map(i => {
      const p = bySlug(i.slug); if (!p) return '';
      return `<tr>
        <td style="padding:12px 0;border-bottom:1px solid #f0ece4" width="60">
          <img src="${p.thumbnail}" width="52" height="52" alt="" style="border-radius:8px;display:block;object-fit:cover"></td>
        <td style="padding:12px 10px;border-bottom:1px solid #f0ece4;font-size:14px;color:#222">
          <b>${p.name}</b><br><span style="font-size:12px;color:#8f8a80">${p.sku} · Qty ${i.qty}</span></td>
        <td align="right" style="padding:12px 0;border-bottom:1px solid #f0ece4;font-size:14px;color:#222;font-weight:bold">
          ${money(p.price * i.qty)}</td></tr>`;
    }).join('');

    const body = `
    <tr><td style="padding:34px 30px 8px">
      <div style="display:inline-block;background:${admin ? '#e8eefb' : '#eaf6ea'};color:${admin ? '#1e3a8a' : '#2f7d33'};
        font-size:11px;font-weight:bold;letter-spacing:1.5px;padding:6px 14px;border-radius:20px;text-transform:uppercase">
        ${admin ? 'New Order Received' : 'Order Confirmed'}</div>
      <h1 style="margin:16px 0 8px;font-size:26px;color:#222;letter-spacing:-.6px">
        ${admin ? 'New order #' + o.id : 'Thank you, ' + String(o.name || '').split(' ')[0] + '!'}</h1>
      <p style="margin:0;font-size:15px;color:#666;line-height:1.7">
        ${admin
        ? 'A new Cash on Delivery order has been placed on the store. Details are below.'
        : 'Your order has been confirmed and is being prepared for dispatch. You will receive tracking details within 24 hours.'}
      </p>
    </td></tr>

    <tr><td style="padding:22px 30px 0">
      <table role="presentation" width="100%" style="background:#faf7f1;border-radius:10px;padding:18px">
        <tr><td style="font-size:12px;color:#8f8a80;padding-bottom:4px">ORDER NUMBER</td>
            <td align="right" style="font-size:12px;color:#8f8a80;padding-bottom:4px">ORDER DATE</td></tr>
        <tr><td style="font-size:16px;color:#222;font-weight:bold">#${o.id}</td>
            <td align="right" style="font-size:16px;color:#222;font-weight:bold">${o.date}</td></tr>
      </table>
    </td></tr>

    <tr><td style="padding:26px 30px 0">
      <h2 style="margin:0 0 6px;font-size:15px;color:#222;letter-spacing:.3px">Order Summary</h2>
      <table role="presentation" width="100%">${items}</table>
      <table role="presentation" width="100%" style="margin-top:12px">
        ${mailRow('Subtotal', money(o.sub || 0))}
        ${o.disc ? mailRow('Discount', '− ' + money(o.disc)) : ''}
        ${mailRow(o.taxLabel || 'GST (18%)', money(o.tax || 0))}
        ${mailRow('Shipping', o.ship ? money(o.ship) : 'FREE')}
        <tr><td style="padding:14px 0 0;font-size:17px;font-weight:bold;color:#222">Amount Due</td>
            <td align="right" style="padding:14px 0 0;font-size:20px;font-weight:bold;color:#e53935">${money(o.total)}</td></tr>
      </table>
      <div style="margin-top:14px;background:#fffaf1;border:1px dashed #f0e4cc;border-radius:8px;padding:12px 16px;font-size:13px;color:#8a6d3b">
        <b>Payment:</b> ${o.payment || 'Cash On Delivery'} — please keep <b>${money(o.total)}</b> ready for the delivery agent.
      </div>
    </td></tr>

    <tr><td style="padding:26px 30px 0">
      <h2 style="margin:0 0 10px;font-size:15px;color:#222">${admin ? 'Customer Details' : 'Delivery Details'}</h2>
      <table role="presentation" width="100%" style="font-size:14px;color:#444;line-height:1.9">
        <tr><td width="110" style="color:#8f8a80">Name</td><td><b>${o.name || '—'}</b></td></tr>
        <tr><td style="color:#8f8a80">Email</td><td>${o.email || '—'}</td></tr>
        ${o.phone ? `<tr><td style="color:#8f8a80">Phone</td><td>${o.phone}</td></tr>` : ''}
        ${o.address ? `<tr><td style="color:#8f8a80;vertical-align:top">Address</td><td>${o.address}</td></tr>` : ''}
      </table>
    </td></tr>

    <tr><td style="padding:28px 30px 34px" align="${admin ? 'left' : 'center'}">
      ${admin
        ? '<div style="font-size:13px;color:#8f8a80">Log in to your store to process this order.</div>'
        : mailBtn('Continue Shopping', MAIL.SITE + '/products.html') +
        '<div style="margin-top:16px;font-size:12.5px;color:#8f8a80;line-height:1.7">Questions about your order?<br>Reply to this email or call ' + MAIL.PHONE + '</div>'}
    </td></tr>`;

    return {
      to: admin ? MAIL.ADMIN : o.email,
      subject: admin
        ? `🔔 New order #${o.id} — ${money(o.total)} (COD)`
        : `Order #${o.id} confirmed — ${MAIL.BRAND}`,
      html: mailShell('Order ' + o.id, admin ? 'New order received' : 'Your order is confirmed', body)
    };
  }

  /* ---- CONTACT ENQUIRY (admin) + AUTO-REPLY (customer) ---- */
  function buildContactEmail(d, who) {
    const admin = who === 'admin';
    const body = admin ? `
    <tr><td style="padding:34px 30px">
      <div style="display:inline-block;background:#fff6e0;color:#9a6b00;font-size:11px;font-weight:bold;
        letter-spacing:1.5px;padding:6px 14px;border-radius:20px;text-transform:uppercase">New Enquiry</div>
      <h1 style="margin:16px 0 8px;font-size:24px;color:#222;letter-spacing:-.5px">${d.subject || 'General Enquiry'}</h1>
      <p style="margin:0 0 22px;font-size:14px;color:#666">Submitted from the website contact form.</p>

      <table role="presentation" width="100%" style="background:#faf7f1;border-radius:10px;padding:18px;font-size:14px;color:#444;line-height:2">
        <tr><td width="90" style="color:#8f8a80">Name</td><td><b>${d.name}</b></td></tr>
        <tr><td style="color:#8f8a80">Email</td><td><a href="mailto:${d.email}" style="color:#e53935">${d.email}</a></td></tr>
        ${d.phone ? `<tr><td style="color:#8f8a80">Phone</td><td>${d.phone}</td></tr>` : ''}
        <tr><td style="color:#8f8a80">Subject</td><td>${d.subject || '—'}</td></tr>
      </table>

      <h2 style="margin:24px 0 8px;font-size:14px;color:#222">Message</h2>
      <div style="background:#ffffff;border-left:3px solid #e53935;padding:14px 18px;font-size:14.5px;
        color:#444;line-height:1.8;white-space:pre-wrap">${d.message}</div>

      <div style="margin-top:24px">${mailBtn('Reply to ' + d.name.split(' ')[0], 'mailto:' + d.email)}</div>
    </td></tr>` : `
    <tr><td style="padding:34px 30px">
      <h1 style="margin:0 0 10px;font-size:25px;color:#222;letter-spacing:-.5px">Thanks for getting in touch, ${String(d.name).split(' ')[0]}!</h1>
      <p style="margin:0 0 20px;font-size:15px;color:#666;line-height:1.8">
        We have received your enquiry and a member of our team will respond within
        <b style="color:#222">one business day</b>. For urgent event queries call us on ${MAIL.PHONE}.
      </p>
      <div style="background:#faf7f1;border-radius:10px;padding:18px">
        <div style="font-size:11px;letter-spacing:1.5px;color:#8f8a80;text-transform:uppercase;margin-bottom:8px">Your message</div>
        <div style="font-size:14px;color:#444;line-height:1.8;white-space:pre-wrap">${d.message}</div>
      </div>
      <div style="margin-top:26px" align="center">
        ${mailBtn('Browse Our Catalogue', MAIL.SITE + '/products.html')}
      </div>
    </td></tr>`;

    return {
      to: admin ? MAIL.ADMIN : d.email,
      replyTo: admin ? d.email : MAIL.FROM,
      subject: admin
        ? `📩 ${d.subject || 'Enquiry'} — ${d.name}`
        : `We received your message — ${MAIL.BRAND}`,
      html: mailShell('Contact', admin ? 'New website enquiry' : 'We have received your message', body)
    };
  }

  /* ---- delivery ---- */
  function sendMail(msg) {
    const payload = {
      to: msg.to, subject: msg.subject, html: msg.html,
      from: MAIL.FROM, fromName: MAIL.FROM_NAME, replyTo: msg.replyTo || MAIL.FROM
    };
    if (!MAIL.ENDPOINT) {
      console.info('[Mail] No ENDPOINT set — template built but not sent.', msg.subject);
      return Promise.resolve({ preview: true, msg: msg });
    }
    return fetch(MAIL.ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
      .then(r => r.text().then(t => {
        let j = null; try { j = JSON.parse(t); } catch (e) { }
        if (!r.ok || !j || j.error) {
          // endpoint missing (404 HTML) or SMTP refused → don't break the order
          console.warn('[Mail] "' + msg.subject + '" not delivered:', (j && j.error) || ('HTTP ' + r.status));
          return { preview: true, msg: msg, reason: (j && j.error) || ('HTTP ' + r.status) };
        }
        console.info('[Mail] sent →', msg.to, '|', msg.subject);
        return j;
      }))
      .catch(e => {
        console.warn('[Mail] "' + msg.subject + '" not delivered:', e.message);
        return { preview: true, msg: msg, reason: e.message };
      });
  }

  /* open a built email in a new tab so the design can be checked */
  function previewMail(msg) {
    const w = window.open('', '_blank');
    if (w) { w.document.write(msg.html); w.document.close(); w.document.title = msg.subject; }
  }
  /* Console helpers — open a browser console on any page and run:
       FCMail.previewOrder()          → customer invoice
       FCMail.previewOrder('admin')   → admin order alert
       FCMail.previewContact()        → customer auto-reply
       FCMail.previewContact('admin') → admin enquiry
       FCMail.test('you@mail.com')    → live delivery test            */
  const SAMPLE_ORDER = () => {
    const saved = store.get('fc_order_v2', null);
    if (saved && saved.items && saved.items.length) return saved;
    const p = DB.products[0] || {};
    const sub = (p.price || 2099) * 2;
    return {
      id: 'FC' + Date.now().toString().slice(-8),
      items: p.slug ? [{ slug: p.slug, qty: 2 }] : [],
      name: 'Rahul Sharma', email: 'customer@example.com', phone: '+91 98400 55123',
      address: '24 Anna Salai, Chennai, Tamil Nadu, 600002',
      payment: 'Cash On Delivery',
      date: new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }),
      sub: sub, disc: 0, tax: sub * 0.18, ship: 0, total: sub * 1.18,
      taxLabel: 'GST (18%)'
    };
  };
  const SAMPLE_CONTACT = {
    name: 'Priya Nair', email: 'priya@example.com', phone: '+91 98765 43210',
    subject: 'Show Design Consultation',
    message: 'Hello, we are planning a wedding on 14 December in Kochi for around 300 guests.\n\nCould you suggest a 10 minute sequence and share a quote? Budget is flexible.'
  };
  window.FCMail = {
    config: MAIL,
    build: buildOrderEmail,
    contact: buildContactEmail,
    send: sendMail,
    preview: previewMail,
    previewOrder: who => previewMail(buildOrderEmail(SAMPLE_ORDER(), who || 'customer')),
    previewContact: who => previewMail(buildContactEmail(SAMPLE_CONTACT, who || 'customer')),
    test: addr => {
      const m = buildOrderEmail(SAMPLE_ORDER(), 'customer');
      m.to = addr || MAIL.ADMIN;
      return sendMail(m).then(r => {
        console.log(r && r.ok ? '✅ Test email sent to ' + m.to
          : '❌ Not delivered — ' + ((r && r.reason) || 'check send-mail.php'));
        return r;
      });
    }
  };

  /* ---------------- TOAST ---------------- */
  function toast(msg, icon) {
    let wrap = document.querySelector('.toast-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'toast-wrap';
      document.body.appendChild(wrap);
    }
    if (wrap.parentNode !== document.body) document.body.appendChild(wrap);
    while (wrap.children.length >= 3) wrap.removeChild(wrap.firstChild);
    const t = document.createElement('div');
    t.className = 'toast';
    t.innerHTML = (icon || ICON.check) + '<span>' + msg + '</span>';
    wrap.appendChild(t);
    requestAnimationFrame(() => t.classList.add('show'));
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 450); }, 2600);
  }

  /* ---------------- HEADER / FOOTER ---------------- */
  const NAV = [
    { label: 'Home', href: 'index.html' },
    { label: 'Shop', href: 'products.html', mega: true },
    { label: "Today's Deals", href: 'products.html?filter=deals' },
    { label: 'Wishlist', href: 'wishlist.html' },
    { label: 'About', href: 'about.html' },
    { label: 'Contact', href: 'contact.html' }
  ];

  function buildHeader() {
    const host = document.getElementById('site-header');
    if (!host) return;
    const page = document.body.dataset.page || '';
    const groups = [
      ['Aerial & Sky', ['Aerial Shells', 'Rockets', 'Sparkler Cakes']],
      ['Ground Range', ['Fountains', 'Ground Spinners', 'Roman Candles']],
      ['Family Safe', ['Sparklers', 'Festival Packs']]
    ];
    const megaCols = groups.map(g => '<div><h5>' + g[0] + '</h5><ul>' +
      g[1].map(n => `<li><a href="${categoryUrl(n)}">${n}</a></li>`).join('') +
      '</ul></div>').join('');
    const promo = DB.products.find(p => p.featured && p.offer) || DB.products[0] || {};

    host.className = 'site-header';
    host.innerHTML = `
      <div class="header-top">
      <div class="announcement">
        <span>Diwali Mega Sale — use code <b>FIRE50</b> for up to 50% off premium crackers + free shipping over ₹4,999</span>
        <button class="close-ann" aria-label="Close">${ICON.close}</button>
      </div>
      <div class="topbar"><div class="container">
        <div class="topbar-left">
          <span>${ICON.phone}+1 (800) 555-FIRE</span>
          <span>${ICON.mail}hello@firecracker.shop</span>
          <span>${ICON.truck}Free shipping over ₹4,999</span>
        </div>
        <div class="topbar-right">
          <a href="contact.html">Order Tracking</a><a href="contact.html">Store Locator</a><a href="contact.html">Help Center</a>
        </div>
      </div></div>
      </div>
      <div class="header-sticky">
      <div class="header-main"><div class="container">
        <button class="burger" aria-label="Menu">${ICON.menu}</button>
        <a href="index.html" class="logo">
          <span class="logo-mark">${ICON.firework}</span>
          <span class="logo-text">Fire<span>Cracker</span><small>Premium Fireworks</small></span>
        </a>
        <div class="search-wrap">
          <input type="text" id="headerSearch" placeholder="Search for sparklers, rockets, shells, festival packs...">
          <button aria-label="Search">${ICON.search}</button>
          <div class="search-suggest" id="searchSuggest"></div>
        </div>
        <div class="header-actions">
          <button class="hact" id="openSearch" aria-label="Search">${ICON.search}<span>Search</span></button>
          <a class="hact hact-desk" href="wishlist.html">${ICON.heart}<span>Wishlist</span><i class="badge accent" data-wish-count>0</i></a>
          <a class="hact" href="cart.html">${ICON.cart}<span>Cart</span><i class="badge" data-cart-count>0</i></a>
        </div>
      </div></div>
      <div class="nav-bar"><div class="container">
        <ul class="main-nav">
          ${NAV.map(n => `<li class="${n.mega ? 'has-mega ' : ''}${page === n.label.toLowerCase().replace(/[^a-z]/g, '') ? 'active' : ''}">
            <a href="${n.href}">${n.label}${n.mega ? '<i class="caret">' + ICON.chevron + '</i>' : ''}</a>
            ${n.mega ? `<div class="mega">${megaCols}
              <div class="mega-promo"><img src="${promo.thumbnail || ''}" alt="${promo.name || ''}">
                <div class="mp-in"><h6>${promo.name || ''}</h6><p>${promo.short_description || ''}</p>
                <a href="${productUrl(promo.slug || '')}" class="btn btn-accent btn-sm">Shop Now ${ICON.arrowRight}</a></div></div>
            </div>` : ''}
          </li>`).join('')}
        </ul>
        <div class="nav-right"><span class="hot">${ICON.fire}<span>${DB.products.length} Premium Products In Stock</span></span></div>
      </div></div>
      </div>`;

    const mn = document.createElement('nav');
    mn.className = 'mobile-nav';
    mn.innerHTML = `<div class="mn-head"><a href="index.html" class="logo"><span class="logo-mark">${ICON.firework}</span><span class="logo-text">Fire<span>Cracker</span></span></a>
      <button class="close-mn">${ICON.close}</button></div>

      <div class="mn-account">
        <a href="wishlist.html" class="mn-tile">${ICON.heart}<span>Wishlist</span><i class="mn-badge" data-wish-count>0</i></a>
        <a href="cart.html" class="mn-tile">${ICON.cart}<span>Cart</span><i class="mn-badge" data-cart-count>0</i></a>
      </div>

      <p class="mn-title">Menu</p>
      ${NAV.map(n => `<a class="mn-link" href="${n.href}">${n.label}${ICON.arrowRight}</a>`).join('')}

      <p class="mn-title">Shop By Category</p>
      ${DB.categories.map(c => `<a class="mn-link" href="${categoryUrl(c.name)}">${c.name}${ICON.arrowRight}</a>`).join('')}

      <a class="btn btn-primary btn-block" style="margin-top:20px" href="products.html">Shop All Crackers</a>

      <div class="mn-contact">
        <a href="tel:+919840055123">${ICON.phone}<span>+91 98400 55123</span></a>
        <a href="mailto:hello@firecracker.shop">${ICON.mail}<span>hello@firecracker.shop</span></a>
      </div>`;
    document.body.appendChild(mn);
    const ov = document.createElement('div'); ov.className = 'overlay'; document.body.appendChild(ov);

    const openNav = () => { mn.classList.add('open'); ov.classList.add('show'); document.body.classList.add('nav-open'); };
    const closeNav = () => { mn.classList.remove('open'); ov.classList.remove('show'); document.body.classList.remove('nav-open'); };
    host.querySelector('.burger').onclick = openNav;
    mn.querySelector('.close-mn').onclick = closeNav;
    ov.onclick = closeNav;
    mn.querySelectorAll('a').forEach(a => a.addEventListener('click', closeNav));
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeNav(); });
    host.querySelector('.close-ann').onclick = e => e.target.closest('.announcement').remove();

    // sticky shadow only — height never changes
    const sticky = host.querySelector('.header-sticky');
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        const top = host.querySelector('.header-top');
        const h = top ? top.offsetHeight : 0;
        sticky.classList.toggle('stuck', window.scrollY > h);
        ticking = false;
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    /* ---- SEARCH ---- */
    const si = host.querySelector('#headerSearch'), sg = host.querySelector('#searchSuggest');
    const go = t => { const q = (t || '').trim(); if (!q) { si.focus(); return; } location.href = 'products.html?q=' + encodeURIComponent(q); };
    si.addEventListener('input', () => {
      const q = si.value.trim().toLowerCase();
      if (!q) { sg.classList.remove('open'); return; }
      const res = DB.products.filter(p => searchBlob(p).includes(q)).slice(0, 6);
      sg.innerHTML = (res.length ? res.map(p => `<a href="${productUrl(p.slug)}"><img src="${p.thumbnail}" alt="${p.name}">
        <span><span class="s-name">${p.name}</span><br><span class="s-price">${money(p.price)}</span></span></a>`).join('')
        : `<div class="search-empty">No crackers found for "${q}"</div>`)
        + (res.length ? `<a href="products.html?q=${encodeURIComponent(si.value.trim())}" style="justify-content:center;font-weight:600;color:var(--primary);font-size:13px">View all results →</a>` : '');
      sg.classList.add('open');
    });
    si.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(si.value); } });
    host.querySelector('.search-wrap button').addEventListener('click', e => { e.preventDefault(); go(si.value); });
    document.addEventListener('click', e => { if (!e.target.closest('.search-wrap')) sg.classList.remove('open'); });

    const sp = document.createElement('div');
    sp.className = 'search-popup';
    sp.innerHTML = `<button class="sp-close">${ICON.close}</button><div class="sp-inner"><input type="text" placeholder="Search premium crackers..."></div>`;
    document.body.appendChild(sp);
    host.querySelector('#openSearch').onclick = () => { sp.classList.add('open'); setTimeout(() => sp.querySelector('input').focus(), 150); };
    sp.querySelector('.sp-close').onclick = () => sp.classList.remove('open');
    sp.addEventListener('click', e => { if (e.target === sp) sp.classList.remove('open'); });
    sp.querySelector('input').addEventListener('keydown', e => { if (e.key === 'Enter') go(e.target.value); });
  }

  function buildFooter() {
    const host = document.getElementById('site-footer');
    if (!host) return;
    host.className = 'site-footer';
    host.innerHTML = `<div class="container">
      <div class="footer-grid">
        <div>
          <a href="index.html" class="logo" style="margin-bottom:18px">
            <span class="logo-mark">${ICON.firework}</span>
            <span class="logo-text" style="color:#fff">Fire<span>Cracker</span><small>Premium Fireworks</small></span></a>
          <p>Since 1998 we have crafted licensed, safety-certified fireworks for weddings, Diwali, New Year and stadium shows across 30+ countries.</p>
          <div class="socials">
            <a href="#" aria-label="Facebook">${ICON.fb}</a><a href="#" aria-label="Instagram">${ICON.insta}</a>
            <a href="#" aria-label="Twitter">${ICON.tw}</a><a href="#" aria-label="YouTube">${ICON.yt}</a>
            <a href="#" aria-label="WhatsApp">${ICON.wa}</a>
          </div>
        </div>
        <div class="f-col"><h5 class="f-head">Shop<i class="f-toggle">${ICON.chevron}</i></h5>
          <div class="f-body"><ul class="f-links">
          ${DB.categories.slice(0, 6).map(c => `<li><a href="${categoryUrl(c.name)}">${c.name}</a></li>`).join('')}
        </ul></div></div>
        <div class="f-col"><h5 class="f-head">Company<i class="f-toggle">${ICON.chevron}</i></h5>
          <div class="f-body"><ul class="f-links">
          <li><a href="about.html">About Us</a></li><li><a href="products.html">All Products</a></li>
          <li><a href="wishlist.html">Wishlist</a></li><li><a href="cart.html">Shopping Cart</a></li>
          <li><a href="checkout.html">Checkout</a></li><li><a href="contact.html">Contact & FAQ</a></li>
        </ul></div></div>
        <div class="f-col"><h5 class="f-head">Get In Touch<i class="f-toggle">${ICON.chevron}</i></h5>
          <div class="f-body"><ul class="f-contact">
          <li>${ICON.pin}<span>142 Celebration Avenue, Sivakasi Industrial Park, TN 626123</span></li>
          <li>${ICON.phone}<span>+91 98400 55123</span></li>
          <li>${ICON.mail}<span>hello@firecracker.shop</span></li>
          <li>${ICON.clock}<span>Mon–Sat 9:00 – 20:00</span></li>
        </ul></div></div>
      </div>
      <div class="footer-bottom">
        <span>© ${new Date().getFullYear()} FireCracker Premium Fireworks. All rights reserved.</span>
        <div class="footer-legal">
          <a href="contact.html">Privacy Policy</a>
          <a href="contact.html">Terms of Service</a>
          <a href="contact.html">Safety Guidelines</a>
        </div>
      </div></div>`;

    // footer accordions — mobile only
    const mq = window.matchMedia('(max-width:767px)');
    host.querySelectorAll('.f-col').forEach(col => {
      const head = col.querySelector('.f-head');
      head.addEventListener('click', () => {
        if (!mq.matches) return;
        const isOpen = col.classList.contains('open');
        host.querySelectorAll('.f-col').forEach(c => c.classList.remove('open'));
        if (!isOpen) col.classList.add('open');
      });
    });
    const resetCols = () => { if (!mq.matches) host.querySelectorAll('.f-col').forEach(c => c.classList.remove('open')); };
    (mq.addEventListener ? mq.addEventListener('change', resetCols) : mq.addListener(resetCols));

    const bt = document.createElement('button');
    bt.className = 'back-top'; bt.innerHTML = ICON.arrowUp; bt.setAttribute('aria-label', 'Back to top');
    document.body.appendChild(bt);
    bt.onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });
    window.addEventListener('scroll', () => bt.classList.toggle('show', window.scrollY > 500), { passive: true });
  }

  function syncBadges() {
    const c = cart.reduce((s, i) => s + i.qty, 0);
    document.querySelectorAll('[data-cart-count]').forEach(e => { e.textContent = c; e.style.display = c ? 'grid' : 'none'; });
    document.querySelectorAll('[data-wish-count]').forEach(e => { e.textContent = wish.length; e.style.display = wish.length ? 'inline-grid' : 'none'; });
  }

  /* ---------------- CART / WISHLIST ---------------- */
  function addToCart(slug, qty) {
    const p = bySlug(slug); if (!p) return;
    if (p.stock === 0) { toast('Sorry, this item is out of stock'); return; }
    const ex = cart.find(i => i.slug === slug);
    if (ex) ex.qty += (qty || 1); else cart.push({ slug: slug, qty: qty || 1 });
    saveCart(); toast(p.name + ' added to cart', ICON.cart);
    if (document.body.dataset.page === 'cart') renderCart();
  }
  function toggleWish(slug, btn) {
    const p = bySlug(slug); if (!p) return;
    const i = wish.indexOf(slug);
    if (i > -1) { wish.splice(i, 1); toast('Removed from wishlist'); btn && btn.classList.remove('active'); }
    else { wish.push(slug); toast(p.name + ' added to wishlist', ICON.heartFill); btn && btn.classList.add('active'); }
    saveWish();
    if (document.body.dataset.page === 'wishlist') renderWishlist();
  }

  /* ---------------- PRODUCT CARD ---------------- */
  function stars(n) {
    let s = '<div class="stars">';
    for (let i = 1; i <= 5; i++) s += ICON.star.replace('<svg', '<svg class="' + (i <= n ? '' : 'off') + '"');
    return s + '</div>';
  }
  const searchBlob = p => (p.name + ' ' + p.category + ' ' + p.subcategory + ' ' + p.brand + ' ' + p.short_description + ' ' + (p.tags || []).join(' ')).toLowerCase();

  function badgeHTML(p) {
    if (p.stock === 0) return '<span class="p-badge out">Sold Out</span>';
    let h = '';
    if (p.best_seller) h += '<span class="p-badge hot">Best Seller</span>';
    if (p.new_arrival) h += '<span class="p-badge new">New</span>';
    if (p.discount > 0) h += '<span class="p-badge">-' + p.discount + '%</span>';
    return h;
  }
  function productCard(p, delay) {
    const inW = wish.includes(p.slug);
    const hover = (p.gallery && p.gallery[1]) || p.thumbnail;
    return `<article class="product-card" data-aos="fade-up" data-aos-delay="${delay || 0}" data-slug="${p.slug}">
      <div class="product-image">
        <a href="${productUrl(p.slug)}">
          <img class="img-main" src="${p.thumbnail}" alt="${p.name}" loading="lazy">
          <img class="img-alt" src="${hover}" alt="${p.name} alternate view" loading="lazy">
        </a>
        <div class="product-badges">${badgeHTML(p)}</div>
        <div class="product-actions">
          <button class="pa-btn wishlist-btn ${inW ? 'active' : ''}" data-wish="${p.slug}" title="Add to wishlist">${ICON.heart}</button>
          <button class="pa-btn quick-view" data-qv="${p.slug}" title="Quick view">${ICON.eye}</button>
        </div>
      </div>
      <div class="product-body">
        <a class="product-cat" href="${categoryUrl(p.category)}">${p.category}</a>
        <h3 class="product-title"><a href="${productUrl(p.slug)}">${p.name}</a></h3>
        <p class="list-desc">${p.short_description}</p>
        <div class="product-price">
          <span class="sale-price">${money(p.price)}</span>
          ${p.old_price ? `<span class="old-price">${money(p.old_price)}</span><span class="save-tag">Save ${money(p.old_price - p.price)}</span>` : ''}
        </div>
        <div class="stock-line"><i style="width:${Math.min(100, Math.round(p.stock / 120 * 100))}%"></i></div>
        <div class="stock-txt">${p.stock ? '<b>' + p.availability + '</b> — ' + p.stock + ' units left' : p.availability}</div>
        <button class="btn btn-primary add-to-cart" data-add="${p.slug}" ${p.stock ? '' : 'disabled style="opacity:.5;cursor:not-allowed"'}>${ICON.cart} ${p.stock ? 'Add to Cart' : 'Sold Out'}</button>
      </div>
    </article>`;
  }
  function renderInto(sel, list) {
    const el = document.querySelector(sel);
    if (el) el.innerHTML = list.map((p, i) => productCard(p, (i % 4) * 80)).join('');
  }

  /* ---------------- DELEGATION ---------------- */
  document.addEventListener('click', e => {
    const a = e.target.closest('[data-add]'); if (a) { addToCart(a.dataset.add, 1); return; }
    const w = e.target.closest('[data-wish]'); if (w) { toggleWish(w.dataset.wish, w); return; }
    const q = e.target.closest('[data-qv]'); if (q) { openQuickView(q.dataset.qv); return; }
  });

  /* ---------------- QUICK VIEW ---------------- */
  function openQuickView(slug) {
    const p = bySlug(slug); if (!p) return;
    let m = document.querySelector('#quickView');
    if (!m) {
      m = document.createElement('div'); m.className = 'modal'; m.id = 'quickView';
      m.innerHTML = '<div class="modal-bg"></div><div class="modal-card"><button class="modal-close">' + ICON.close + '</button><div class="qv-body"></div></div>';
      document.body.appendChild(m);
      m.querySelector('.modal-bg').onclick = () => m.classList.remove('open');
      m.querySelector('.modal-close').onclick = () => m.classList.remove('open');
    }
    m.querySelector('.qv-body').innerHTML = `<div class="qv-grid">
      <div><img src="${p.thumbnail}" alt="${p.name}">
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:10px">
          ${(p.gallery || []).slice(0, 4).map(g => `<img src="${g}" alt="${p.name}" style="aspect-ratio:1/1;border-radius:8px">`).join('')}
        </div>
      </div>
      <div>
        <span class="product-cat">${p.category} · ${p.brand}</span>
        <h2 style="font-size:26px;margin:8px 0 10px">${p.name}</h2>
        <div class="rating">${stars(p.rating)}<span>(${p.review_count} reviews)</span></div>
        <div class="product-price"><span class="sale-price">${money(p.price)}</span>${p.old_price ? `<span class="old-price">${money(p.old_price)}</span>` : ''}</div>
        <p style="margin-bottom:14px">${p.short_description}</p>
        <div class="pd-meta" style="margin:14px 0;padding:14px 0">
          <span><b>SKU</b> ${p.sku}</span><span><b>Availability</b> ${p.availability}</span>
          <span><b>Packing</b> ${p.packing}</span><span><b>Fire Level</b> ${p.fire_level}</span>
        </div>
        <div class="pd-buy">
          <button class="btn btn-primary add-to-cart" data-add="${p.slug}">${ICON.cart} Add to Cart</button>
          <a class="btn btn-outline" href="${productUrl(p.slug)}">Full Details ${ICON.arrowRight}</a>
        </div>
      </div></div>`;
    m.classList.add('open');
  }

  /* ---------------- HOME ---------------- */
  function buildHome() {
    const hs = document.querySelector('.hero-track');
    if (hs) {
      const feat = DB.products.filter(p => p.featured).slice(0, 3);
      hs.innerHTML = feat.map(p => `<div class="swiper-slide"><div class="hero-slide" style="background-image:url('${p.gallery[0]}')">
        <div class="container"><div class="hero-content">
          <h1 class="hero-title">${p.name.split(' ').slice(0, 3).join(' ')} <em>${p.name.split(' ').slice(3).join(' ') || 'Collection'}</em></h1>
          <p class="hero-text">${p.short_description}</p>
          <div class="hero-btns"><a href="${productUrl(p.slug)}" class="btn btn-primary">Shop This ${ICON.arrowRight}</a>
          <a href="products.html" class="btn btn-ghost-light">Browse Catalogue</a></div>
          <div class="hero-meta">
            <div><strong>${money(p.price)}</strong><span>${p.discount ? p.discount + '% off today' : 'Best price'}</span></div>
            <div><strong>${DB.products.length}</strong><span>Premium Products</span></div>
            <div><strong>${DB.categories.length}</strong><span>Categories</span></div>
          </div>
        </div></div></div></div>`).join('');
    }

    const cg = document.querySelector('#categoryGrid');
    if (cg) cg.innerHTML = DB.categories.map((c, i) => `<a class="cat-card" href="${categoryUrl(c.name)}" data-aos="fade-up" data-aos-delay="${(i % 4) * 90}">
      <img src="${c.image}" alt="${c.name}" loading="lazy">
      <span class="cat-badge">${c.count} items</span>
      <div class="cc-in"><h4>${c.name}</h4><p>${c.note}</p><span class="cc-link">Shop Now ${ICON.arrowRight}</span></div></a>`).join('');

    renderInto('#popularGrid', DB.products.filter(p => p.featured).slice(0, 8));
    renderInto('#bestGrid', DB.products.filter(p => p.best_seller).slice(0, 8));
    renderInto('#newGrid', DB.products.filter(p => p.new_arrival).slice(0, 8));
    renderInto('#dealsGrid', [...DB.products].filter(p => p.offer).sort((a, b) => b.discount - a.discount).slice(0, 6));
    renderInto('#festivalGrid', DB.products.filter(p => p.category === 'Festival Packs' || p.category === 'Sparkler Cakes').slice(0, 4));
    renderInto('#trendingGrid', [...DB.products].sort((a, b) => b.review_count - a.review_count).slice(0, 4));

    const df = document.querySelector('#dealFeature');
    if (df) {
      const p = [...DB.products].filter(x => x.offer).sort((a, b) => b.discount - a.discount)[0];
      if (p) df.innerHTML = `<img src="${p.thumbnail}" alt="${p.name}">
        <span class="p-badge hot" style="position:static;display:inline-block;margin-bottom:12px">Deal of the day · ${p.discount}% off</span>
        <h3>${p.name}</h3><p>${p.short_description}</p>
        <div class="product-price"><span class="sale-price" style="color:var(--accent)">${money(p.price)}</span><span class="old-price" style="color:#9fa8c9">${money(p.old_price)}</span></div>
        <a href="${productUrl(p.slug)}" class="btn btn-accent btn-block">Grab This Deal ${ICON.arrowRight}</a>`;
    }

    const tw = document.querySelector('.tm-track');
    if (tw) {
      const src = DB.products.filter(p => p.review_count > 100).slice(0, 4);
      const people = [['Ananya Sharma', 'Wedding Planner, Mumbai'], ['Daniel Whitmore', 'Show Director, London'], ['Priya Nair', 'Home Customer, Chennai'], ['Marcus Lee', 'Event Manager, Singapore']];
      tw.innerHTML = src.map((p, i) => `<div class="swiper-slide"><div class="tm-card">
        <div class="tm-quote">${ICON.quote}</div>${stars(5)}
        <p style="margin-top:14px">"We used the ${p.name} and it was flawless — ${p.short_description.toLowerCase()} Exactly as described and delivered two days early."</p>
        <div class="tm-user"><img src="${p.gallery[2] || p.thumbnail}" alt="${people[i][0]}"><div><h5>${people[i][0]}</h5><span>${people[i][1]}</span></div></div>
      </div></div>`).join('');
    }

    const ig = document.querySelector('#instaGrid');
    if (ig) ig.innerHTML = DB.products.slice(0, 6).map(p =>
      `<a class="insta-item" href="${productUrl(p.slug)}" data-aos="zoom-in"><img src="${p.gallery[1] || p.thumbnail}" alt="${p.name}" loading="lazy">${ICON.insta}</a>`).join('');

    startCountdown();
    initFeatureSlider();
  }

  function startCountdown() {
    const box = document.querySelector('#countdown');
    if (!box) return;
    const end = Date.now() + 1000 * 60 * 60 * 46;
    const units = [['Days', 864e5], ['Hours', 36e5], ['Mins', 6e4], ['Secs', 1e3]];
    box.innerHTML = units.map(u => `<div class="cd-box"><b data-u="${u[0]}">00</b><span>${u[0]}</span></div>`).join('');
    const tick = () => {
      let d = Math.max(0, end - Date.now());
      units.forEach(u => { const v = Math.floor(d / u[1]); d -= v * u[1]; const el = box.querySelector('[data-u="' + u[0] + '"]'); if (el) el.textContent = String(v).padStart(2, '0'); });
    };
    tick(); setInterval(tick, 1000);
  }

  /* feature strip: static row on desktop, autoplay scroll-slider on mobile */
  function initFeatureSlider() {
    const strip = document.getElementById('featureStrip');
    if (!strip) return;
    const track = strip.querySelector('.fs-track');
    const dots = document.getElementById('fsDots');
    const items = [...track.querySelectorAll('.fs-item')];
    const mq = window.matchMedia('(max-width:767px)');
    let idx = 0, timer = null, paused = false;

    dots.innerHTML = items.map((_, i) => `<button aria-label="Slide ${i + 1}"></button>`).join('');
    const btns = [...dots.querySelectorAll('button')];
    const paint = () => btns.forEach((b, i) => b.classList.toggle('on', i === idx));

    const goTo = i => {
      idx = (i + items.length) % items.length;
      track.scrollTo({ left: items[idx].offsetLeft - track.offsetLeft, behavior: 'smooth' });
      paint();
    };
    btns.forEach((b, i) => b.onclick = () => { goTo(i); restart(); });

    const start = () => { stop(); timer = setInterval(() => { if (!paused) goTo(idx + 1); }, 2800); };
    const stop = () => { if (timer) clearInterval(timer); timer = null; };
    const restart = () => { stop(); start(); };

    let sTo = null;
    track.addEventListener('scroll', () => {
      clearTimeout(sTo);
      sTo = setTimeout(() => {
        const n = Math.round(track.scrollLeft / track.clientWidth);
        if (n !== idx && items[n]) { idx = n; paint(); }
      }, 90);
    }, { passive: true });
    track.addEventListener('pointerdown', () => { paused = true; });
    track.addEventListener('pointerup', () => { paused = false; restart(); });
    document.addEventListener('visibilitychange', () => { paused = document.hidden; });

    const sync = () => { if (mq.matches) { paint(); start(); } else { stop(); track.scrollLeft = 0; } };
    sync();
    (mq.addEventListener ? mq.addEventListener('change', sync) : mq.addListener(sync));
  }

  /* ---------------- SHOP ---------------- */
  const state = { cats: [], brands: [], price: 320, avail: [], offer: false, sort: 'default', page: 1, per: 9, q: '', view: 'grid' };

  function buildShop() {
    const grid = document.querySelector('#shopGrid');
    if (!grid) return;
    const u = new URLSearchParams(location.search);
    if (u.get('cat')) state.cats = [u.get('cat')];
    if (u.get('q')) state.q = u.get('q').toLowerCase();
    if (u.get('filter') === 'deals') state.offer = true;

    const maxPrice = Math.ceil(Math.max(...DB.products.map(p => p.price)) / 100) * 100;
    state.price = maxPrice;

    const cb = document.querySelector('#filterCats');
    if (cb) cb.innerHTML = DB.categories.map(c => `<label class="filter-item"><input type="checkbox" value="${c.name}" ${state.cats.includes(c.name) ? 'checked' : ''}>${c.name}<span class="cnt">(${c.count})</span></label>`).join('');
    const bb = document.querySelector('#filterBrands');
    if (bb) bb.innerHTML = DB.brands.map(b => `<label class="filter-item"><input type="checkbox" value="${b}">${b}<span class="cnt">(${DB.products.filter(p => p.brand === b).length})</span></label>`).join('');
    const ab = document.querySelector('#filterAvail');
    if (ab) ab.innerHTML = `<label class="filter-item"><input type="checkbox" value="in">In Stock<span class="cnt">(${DB.products.filter(p => p.stock > 0).length})</span></label>
      <label class="filter-item"><input type="checkbox" value="out">Out Of Stock<span class="cnt">(${DB.products.filter(p => p.stock === 0).length})</span></label>`;

    const on = (sel, ev, fn) => document.querySelectorAll(sel).forEach(el => el.addEventListener(ev, fn));
    on('#filterCats input', 'change', () => { state.cats = [...document.querySelectorAll('#filterCats input:checked')].map(x => x.value); state.page = 1; renderChips(); renderShop(); });
    on('#filterBrands input', 'change', () => { state.brands = [...document.querySelectorAll('#filterBrands input:checked')].map(x => x.value); state.page = 1; renderChips(); renderShop(); });
    on('#filterAvail input', 'change', () => { state.avail = [...document.querySelectorAll('#filterAvail input:checked')].map(x => x.value); state.page = 1; renderShop(); });

    const pr = document.querySelector('#priceRange');
    if (pr) {
      const minP = Math.floor(Math.min(...DB.products.map(p => p.price)) / 100) * 100;
      pr.min = minP; pr.max = maxPrice; pr.step = 100; pr.value = maxPrice;
      const lo = document.querySelector('#priceMin'); if (lo) lo.textContent = money(minP);
      document.querySelector('#priceMax').textContent = money(maxPrice);
      pr.oninput = () => { state.price = +pr.value; document.querySelector('#priceMax').textContent = money(pr.value); state.page = 1; renderShop(); };
    }
    const so = document.querySelector('#sortBy'); if (so) so.onchange = () => { state.sort = so.value; renderShop(); };
    document.querySelectorAll('.view-btn').forEach(b => b.onclick = () => { document.querySelectorAll('.view-btn').forEach(x => x.classList.remove('active')); b.classList.add('active'); state.view = b.dataset.view; renderShop(); });

    const sbs = document.querySelector('#sidebarSearch');
    if (sbs) { sbs.value = state.q; const run = () => { state.q = sbs.value.trim().toLowerCase(); state.page = 1; renderChips(); renderShop(); }; sbs.addEventListener('input', run); }

    const cf = document.querySelector('#clearFilters');
    if (cf) cf.onclick = () => {
      state.cats = []; state.brands = []; state.avail = []; state.q = ''; state.offer = false; state.price = maxPrice; state.page = 1;
      document.querySelectorAll('.sidebar input[type=checkbox]').forEach(i => i.checked = false);
      if (sbs) sbs.value = ''; if (pr) { pr.value = maxPrice; document.querySelector('#priceMax').textContent = money(maxPrice); }
      renderChips(); renderShop();
    };
    document.querySelectorAll('.widget-head').forEach(h => h.onclick = () => h.parentElement.classList.toggle('collapsed'));
    renderChips(); renderShop();
  }

  function renderChips() {
    const chip = document.querySelector('#activeQuery');
    if (!chip) return;
    const parts = [];
    if (state.q) parts.push(`<span class="chip">Search: <b>${state.q}</b><button data-c="q">&times;</button></span>`);
    if (state.offer) parts.push(`<span class="chip">On Offer<button data-c="offer">&times;</button></span>`);
    state.cats.forEach(c => parts.push(`<span class="chip">${c}<button data-c="cat" data-v="${c}">&times;</button></span>`));
    state.brands.forEach(b => parts.push(`<span class="chip">${b}<button data-c="brand" data-v="${b}">&times;</button></span>`));
    if (!parts.length) { chip.style.display = 'none'; return; }
    chip.style.display = 'flex'; chip.innerHTML = parts.join('');
    chip.querySelectorAll('button').forEach(b => b.onclick = () => {
      const k = b.dataset.c;
      if (k === 'q') { state.q = ''; const s = document.querySelector('#sidebarSearch'); if (s) s.value = ''; }
      if (k === 'offer') { state.offer = false; }
      if (k === 'cat') { state.cats = state.cats.filter(x => x !== b.dataset.v); document.querySelectorAll('#filterCats input').forEach(i => { if (i.value === b.dataset.v) i.checked = false; }); }
      if (k === 'brand') { state.brands = state.brands.filter(x => x !== b.dataset.v); document.querySelectorAll('#filterBrands input').forEach(i => { if (i.value === b.dataset.v) i.checked = false; }); }
      state.page = 1; renderChips(); renderShop();
    });
  }

  function filtered() {
    const words = state.q.split(/\s+/).filter(Boolean);
    let list = DB.products.filter(p =>
      (!state.cats.length || state.cats.includes(p.category)) &&
      (!state.brands.length || state.brands.includes(p.brand)) &&
      p.price <= state.price &&
      (!state.offer || p.offer) &&
      (!words.length || words.every(w => searchBlob(p).includes(w))) &&
      (!state.avail.length || (state.avail.includes('in') && p.stock > 0) || (state.avail.includes('out') && p.stock === 0))
    );
    const s = state.sort;
    if (s === 'low') list.sort((a, b) => a.price - b.price);
    if (s === 'high') list.sort((a, b) => b.price - a.price);
    if (s === 'rating') list.sort((a, b) => b.rating - a.rating || b.review_count - a.review_count);
    if (s === 'popular') list.sort((a, b) => b.review_count - a.review_count);
    if (s === 'discount') list.sort((a, b) => b.discount - a.discount);
    if (s === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }

  function renderShop() {
    const grid = document.querySelector('#shopGrid');
    const list = filtered();
    const pages = Math.max(1, Math.ceil(list.length / state.per));
    if (state.page > pages) state.page = 1;
    const slice = list.slice((state.page - 1) * state.per, state.page * state.per);
    grid.className = 'products-grid' + (state.view === 'list' ? ' list-view' : ' cols-3');
    grid.innerHTML = slice.length ? slice.map((p, i) => productCard(p, (i % 3) * 70)).join('')
      : `<div class="no-results"><h3>No crackers match your filters</h3><p>Try widening the price range or clearing a filter.</p></div>`;
    const info = document.querySelector('#resultInfo');
    if (info) info.innerHTML = list.length
      ? `Showing <b>${(state.page - 1) * state.per + 1}–${Math.min(state.page * state.per, list.length)}</b> of <b>${list.length}</b> product${list.length > 1 ? 's' : ''}${list.length < DB.products.length ? ` <span style="color:#a8a294">(from ${DB.products.length})</span>` : ''}`
      : 'No products found';
    const pg = document.querySelector('#pagination');
    if (pg) {
      let h = `<button ${state.page === 1 ? 'disabled style="opacity:.4"' : ''} data-p="${state.page - 1}">${ICON.arrowLeft}</button>`;
      for (let i = 1; i <= pages; i++) h += `<button class="${i === state.page ? 'active' : ''}" data-p="${i}">${i}</button>`;
      h += `<button ${state.page === pages ? 'disabled style="opacity:.4"' : ''} data-p="${state.page + 1}">${ICON.arrowRight}</button>`;
      pg.innerHTML = h;
      pg.querySelectorAll('button[data-p]').forEach(b => b.onclick = () => {
        const p = +b.dataset.p; if (p < 1 || p > pages) return;
        state.page = p; renderShop(); window.scrollTo({ top: grid.offsetTop - 160, behavior: 'smooth' });
      });
    }
    if (window.AOS) AOS.refreshHard();
  }

  /* ---------------- PRODUCT DETAIL ---------------- */
  function buildDetail() {
    const host = document.querySelector('#pdRoot');
    if (!host) return;
    const slug = new URLSearchParams(location.search).get('slug');
    const p = bySlug(slug) || DB.products[0];
    if (!p) { host.innerHTML = '<div class="no-results"><h3>Product not found</h3><p>The product you requested does not exist.</p><a class="btn btn-primary mt-40" href="products.html">Back to shop</a></div>'; return; }

    document.title = p.name + ' — FireCracker';
    const crumb = document.querySelector('#pdCrumb'); if (crumb) crumb.textContent = p.name;
    const ht = document.querySelector('#pdHeroTitle'); if (ht) ht.textContent = p.name;
    const hc = document.querySelector('#pdCatCrumb'); if (hc) { hc.textContent = p.category; hc.href = categoryUrl(p.category); }

    host.innerHTML = `<div class="pd-grid">
      <div class="pd-gallery">
        <div class="pd-thumbs">${p.gallery.map((g, i) => `<div class="pd-thumb ${i === 0 ? 'active' : ''}" data-img="${g}"><img src="${g}" alt="${p.name} view ${i + 1}"></div>`).join('')}</div>
        <div class="pd-main" id="pdMain"><img src="${p.gallery[0]}" alt="${p.name}"></div>
      </div>
      <div class="pd-info">
        <span class="product-cat"><a href="${categoryUrl(p.category)}">${p.category}</a> · ${p.subcategory} · ${p.brand}</span>
        <h1>${p.name}</h1>
        <div class="rating">${stars(p.rating)}<span>${p.rating}.0 · ${p.review_count} verified reviews</span></div>
        <div class="pd-price"><span class="sale-price">${money(p.price)}</span>
          ${p.old_price ? `<span class="old-price">${money(p.old_price)}</span><span class="save-tag">Save ${money(p.old_price - p.price)} (${p.discount}%)</span>` : ''}</div>
        <p>${p.short_description}</p>
        <div class="pd-meta">
          <span><b>SKU</b> ${p.sku}</span>
          <span><b>Availability</b> ${p.stock ? `<span style="color:#2f7d33;font-weight:600">${p.availability} — ${p.stock} units</span>` : `<span style="color:var(--primary)">${p.availability}</span>`}</span>
          <span><b>Brand</b> ${p.brand}</span>
          <span><b>Weight</b> ${p.weight}</span>
          <span><b>Packing</b> ${p.packing}</span>
          <span><b>Quantity</b> ${p.quantity}</span>
          <span><b>Fire Level</b> ${p.fire_level}</span>
          <span><b>Safety Distance</b> ${p.safety_distance}</span>
        </div>
        <div class="pd-buy">
          <div class="qty-box"><button data-q="-">−</button><input type="text" id="pdQty" value="1" readonly><button data-q="+">+</button></div>
          <button class="btn btn-primary add-to-cart" id="pdAdd" ${p.stock ? '' : 'disabled style="opacity:.5"'}>${ICON.cart} ${p.stock ? 'Add to Cart' : 'Sold Out'}</button>
          <button class="btn btn-outline wishlist-btn ${wish.includes(p.slug) ? 'active' : ''}" data-wish="${p.slug}">${ICON.heart} Wishlist</button>
        </div>
        <a class="btn btn-dark btn-block" href="checkout.html" id="pdBuy">${ICON.fire} Buy It Now</a>
      </div>
    </div>

    <div class="pd-tabs">
      <div class="tabs-nav">
        <button class="active" data-tab="desc">Description</button>
        <button data-tab="spec">Specification</button>
        <button data-tab="rev">Reviews (${p.review_count})</button>
        <button data-tab="ship">Shipping & Returns</button>
      </div>
      <div class="tab-panel active" id="tab-desc"><p style="margin-bottom:14px">${p.description}</p>
        <ul class="check-list">
          <li>${ICON.check}<span>Fire level: ${p.fire_level} — minimum safety distance ${p.safety_distance}</span></li>
          <li>${ICON.check}<span>Supplied as ${p.packing} (${p.quantity})</span></li>
          <li>${ICON.check}<span>Shipping weight ${p.weight}</span></li>
        </ul></div>
      <div class="tab-panel" id="tab-spec"><table class="spec-table">
        <tr><td>SKU</td><td>${p.sku}</td></tr>
        <tr><td>Category</td><td>${p.category} / ${p.subcategory}</td></tr>
        <tr><td>Brand</td><td>${p.brand}</td></tr>
        ${Object.keys(p.specifications).map(k => `<tr><td>${k}</td><td>${p.specifications[k]}</td></tr>`).join('')}
        <tr><td>Weight</td><td>${p.weight}</td></tr>
        <tr><td>Packing</td><td>${p.packing}</td></tr>
        <tr><td>Quantity</td><td>${p.quantity}</td></tr>
        <tr><td>Fire Level</td><td>${p.fire_level}</td></tr>
        <tr><td>Safety Distance</td><td>${p.safety_distance}</td></tr>
      </table></div>
      <div class="tab-panel" id="tab-rev">
        <div id="reviewSummary"></div>
        <div id="reviewList"></div>
        <div class="card-box review-form-box" style="margin-top:26px">
          <h3>Write a review</h3>
          <p style="margin-bottom:20px">Share your experience with the <b>${p.name}</b> to help other customers.</p>
          <form id="reviewForm" novalidate>
            <div class="form-field">
              <label>Your Rating <span>*</span></label>
              <div class="star-input" id="starInput">
                ${[1, 2, 3, 4, 5].map(i => `<button type="button" class="star-btn" data-v="${i}" aria-label="${i} star">${ICON.star}</button>`).join('')}
                <em class="star-label" id="starLabel">Select a rating</em>
              </div>
              <input type="hidden" id="rvRating" value="0">
            </div>
            <div class="form-grid">
              <div class="form-field"><label>Name <span>*</span></label><input type="text" id="rvName" placeholder="Your full name" required></div>
              <div class="form-field"><label>Email <span>*</span></label><input type="email" id="rvEmail" placeholder="you@email.com" required></div>
              <div class="form-field full"><label>Your Review <span>*</span></label>
                <textarea id="rvText" placeholder="How did it perform? Break height, burn time, packaging..." required></textarea></div>
            </div>
            <button type="submit" class="btn btn-primary">${ICON.check} Submit Review</button>
          </form>
        </div>
      </div>
      <div class="tab-panel" id="tab-ship"><ul class="check-list">
        <li>${ICON.truck}<span><b>Shipping:</b> ${p.shipping}</span></li>
        <li>${ICON.shield}<span><b>Returns:</b> ${p.return_policy}</span></li>
        <li>${ICON.medal}<span>Age verification (18+) is mandatory at the point of delivery.</span></li>
        <li>${ICON.leaf}<span>Store in a cool dry place. Never relight a failed item — soak in water after 30 minutes.</span></li>
      </ul></div>
    </div>`;

    const main = document.querySelector('#pdMain'), mainImg = main.querySelector('img');
    host.querySelectorAll('.pd-thumb').forEach(t => t.onclick = () => {
      host.querySelectorAll('.pd-thumb').forEach(x => x.classList.remove('active'));
      t.classList.add('active'); mainImg.style.opacity = 0;
      setTimeout(() => { mainImg.src = t.dataset.img; mainImg.style.opacity = 1; }, 160);
    });
    main.addEventListener('mouseenter', () => main.classList.add('zoom'));
    main.addEventListener('mouseleave', () => { main.classList.remove('zoom'); mainImg.style.transformOrigin = 'center'; });
    main.addEventListener('mousemove', e => {
      const r = main.getBoundingClientRect();
      mainImg.style.transformOrigin = ((e.clientX - r.left) / r.width * 100) + '% ' + ((e.clientY - r.top) / r.height * 100) + '%';
    });
    const qty = document.querySelector('#pdQty');
    host.querySelectorAll('[data-q]').forEach(b => b.onclick = () => {
      const v = +qty.value + (b.dataset.q === '+' ? 1 : -1);
      qty.value = Math.max(1, Math.min(v, p.stock || 1));
    });
    document.querySelector('#pdAdd').onclick = () => addToCart(p.slug, +qty.value);
    document.querySelector('#pdBuy').onclick = () => addToCart(p.slug, +qty.value);
    host.querySelectorAll('.tabs-nav button').forEach(b => b.onclick = () => {
      host.querySelectorAll('.tabs-nav button').forEach(x => x.classList.remove('active'));
      host.querySelectorAll('.tab-panel').forEach(x => x.classList.remove('active'));
      b.classList.add('active'); document.querySelector('#tab-' + b.dataset.tab).classList.add('active');
    });

    /* reviews */
    function paintReviews() {
      const list = reviewsFor(p.slug);
      const wrap = document.querySelector('#reviewList');
      const sum = document.querySelector('#reviewSummary');
      const tabBtn = host.querySelector('.tabs-nav button[data-tab="rev"]');
      if (tabBtn) tabBtn.textContent = 'Reviews (' + list.length + ')';
      if (sum) {
        if (list.length) {
          const avg = list.reduce((s, r) => s + (+r.rating || 0), 0) / list.length;
          const dist = [5, 4, 3, 2, 1].map(n => ({ n: n, c: list.filter(r => Math.round(r.rating) === n).length }));
          sum.innerHTML = `<div class="rv-summary">
            <div class="rv-score"><b>${avg.toFixed(1)}</b>${stars(Math.round(avg))}
              <span>Based on ${list.length} review${list.length > 1 ? 's' : ''}</span></div>
            <div class="rv-bars">${dist.map(d => `<div class="rv-bar">
              <span>${d.n} star</span><i><em style="width:${list.length ? (d.c / list.length * 100) : 0}%"></em></i><b>${d.c}</b>
            </div>`).join('')}</div></div>`;
        } else sum.innerHTML = '';
      }
      if (wrap) {
        wrap.innerHTML = list.length ? list.map(r => `<div class="review">
          <span class="rv-avatar">${initials(r.name)}</span>
          <div>
            <h5>${r.name}${r.verified ? '<i class="rv-verified">' + ICON.check + ' Verified</i>' : ''}</h5>
            ${stars(r.rating)}
            <span class="rv-time">${timeAgo(r.time)}</span>
            <p style="margin-top:8px">${r.description}</p>
          </div></div>`).join('')
          : `<div class="rv-empty">${ICON.quote}<h4>No reviews yet</h4><p>Be the first to review the ${p.name}.</p></div>`;
      }
    }
    paintReviews();

    let chosen = 0;
    const labels = ['', 'Poor', 'Fair', 'Good', 'Very Good', 'Excellent'];
    const starBtns = host.querySelectorAll('#starInput .star-btn');
    const starLabel = host.querySelector('#starLabel');
    const paintStars = v => starBtns.forEach(b => b.classList.toggle('on', +b.dataset.v <= v));
    starBtns.forEach(b => {
      b.addEventListener('mouseenter', () => { paintStars(+b.dataset.v); starLabel.textContent = labels[+b.dataset.v]; });
      b.addEventListener('click', () => {
        chosen = +b.dataset.v;
        document.querySelector('#rvRating').value = chosen;
        paintStars(chosen); starLabel.textContent = labels[chosen];
        host.querySelector('#starInput').classList.remove('err');
      });
    });
    const si2 = host.querySelector('#starInput');
    if (si2) si2.addEventListener('mouseleave', () => { paintStars(chosen); starLabel.textContent = chosen ? labels[chosen] : 'Select a rating'; });

    const rf = document.querySelector('#reviewForm');
    if (rf) rf.addEventListener('submit', e => {
      e.preventDefault();
      const name = document.querySelector('#rvName').value.trim();
      const email = document.querySelector('#rvEmail').value.trim();
      const text = document.querySelector('#rvText').value.trim();
      if (!chosen) { si2.classList.add('err'); toast('Please select a star rating'); return; }
      if (!name || !email || !text) { toast('Please fill in all required fields'); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast('Please enter a valid email address'); return; }
      saveReview({
        id: 'rv-' + Date.now(), product_slug: p.slug, product_name: p.name,
        name: name, email: email, rating: chosen,
        time: new Date().toISOString(), description: text, verified: false
      });
      rf.reset();
      chosen = 0; document.querySelector('#rvRating').value = 0;
      paintStars(0); starLabel.textContent = 'Select a rating';
      paintReviews();
      toast('Thank you! Your review has been published.', ICON.check);
    });

    const rel = DB.products.filter(x => x.category === p.category && x.slug !== p.slug).slice(0, 4);
    renderInto('#relatedGrid', rel.length ? rel : DB.products.filter(x => x.slug !== p.slug).slice(0, 4));

    recent = [p.slug, ...recent.filter(x => x !== p.slug)].slice(0, 8);
    store.set('fc_recent_v2', recent);
    const rv = recent.filter(x => x !== p.slug).map(bySlug).filter(Boolean).slice(0, 4);
    if (rv.length) renderInto('#recentGrid', rv);
    else { const s = document.querySelector('#recentSection'); if (s) s.style.display = 'none'; }
  }

  /* ---------------- CART ---------------- */
  let discount = 0, shipMethod = 0;
  function cartTotals() {
    const freeAt = DB.store.free_shipping_threshold || 4999;
    const std = DB.store.standard_shipping || 149;
    const taxRate = DB.store.tax_rate || 0.18;
    const sub = cart.reduce((s, i) => { const p = bySlug(i.slug); return s + (p ? p.price * i.qty : 0); }, 0);
    const disc = sub * discount;
    const ship = sub === 0 ? 0 : (shipMethod === 0 ? ((sub - disc) >= freeAt ? 0 : std) : shipMethod);
    const tax = (sub - disc) * taxRate;
    return { sub, disc, ship, tax, total: sub - disc + ship + tax, freeAt, std, taxRate };
  }
  function applyCoupon(code) {
    const c = DB.coupons.find(x => x.code === String(code || '').trim().toUpperCase());
    discount = c ? c.value / 100 : 0;
    toast(c ? c.label : 'Invalid coupon code');
  }
  function renderCart() {
    const host = document.querySelector('#cartRoot');
    if (!host) return;
    if (!cart.length) {
      host.innerHTML = `<div class="empty-state">${ICON.cart.replace('<svg', '<svg width="80" height="80"')}
        <h3>Your cart is empty</h3><p>Looks like you haven't added any crackers yet.</p>
        <a href="products.html" class="btn btn-primary mt-40">Start Shopping ${ICON.arrowRight}</a></div>`;
      return;
    }
    const t = cartTotals();
    host.innerHTML = `<div class="cart-layout"><div>
      <table class="cart-table">
        <thead><tr><th>Product</th><th>Price</th><th>Quantity</th><th>Subtotal</th><th></th></tr></thead>
        <tbody>${cart.map(i => { const p = bySlug(i.slug); if (!p) return ''; return `<tr class="cart-item">
          <td><div class="cart-prod"><img src="${p.thumbnail}" alt="${p.name}">
            <div><h4><a href="${productUrl(p.slug)}">${p.name}</a></h4>
            <span class="product-cat">${p.category} · ${p.sku}</span></div></div></td>
          <td>${money(p.price)}</td>
          <td><div class="qty-box"><button data-dec="${p.slug}">−</button><input type="text" value="${i.qty}" readonly><button data-inc="${p.slug}">+</button></div></td>
          <td><b style="color:var(--primary);font-family:Poppins">${money(p.price * i.qty)}</b></td>
          <td><button class="remove-item" data-rem="${p.slug}">${ICON.trash}</button></td></tr>`; }).join('')}</tbody>
      </table>
      <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:22px">
        <a href="products.html" class="btn btn-outline">${ICON.arrowLeft} Continue Shopping</a>
        <button class="btn btn-dark" id="updateCart">Update Cart</button>
        <button class="btn btn-outline" id="clearCart">Clear Cart</button>
      </div></div>
      <aside><div class="order-summary">
        <h3>Order Summary</h3>
        <div class="coupon-box"><input type="text" id="coupon" placeholder="Coupon code"><button class="btn btn-accent" id="applyCoupon">Apply</button></div>
        <div class="os-row"><span>Subtotal</span><span>${money(t.sub)}</span></div>
        <div class="os-row"><span>Discount</span><span style="color:#2f7d33">− ${money(t.disc)}</span></div>
        <div class="os-row"><span>${DB.store.tax_label || 'GST (18%)'}</span><span>${money(t.tax)}</span></div>
        <div class="os-row"><span>Shipping</span><span>${t.ship ? money(t.ship) : 'FREE'}</span></div>
        <div style="margin:16px 0">
          <label class="filter-item"><input type="radio" name="ship" value="0" ${shipMethod === 0 ? 'checked' : ''}> Standard (3–6 days)<span class="cnt">${(t.sub - t.disc) >= t.freeAt ? 'Free' : money(t.std)}</span></label>
          <label class="filter-item"><input type="radio" name="ship" value="${DB.store.express_shipping || 399}" ${shipMethod > 0 ? 'checked' : ''}> Express (48 hours)<span class="cnt">${money(DB.store.express_shipping || 399)}</span></label>
        </div>
        <div class="os-row total"><span>Total</span><span>${money(t.total)}</span></div>
        <a href="checkout.html" class="btn btn-primary btn-block" style="margin-top:20px">Proceed to Checkout ${ICON.arrowRight}</a>
      </div></aside></div>`;
    host.querySelectorAll('[data-inc]').forEach(b => b.onclick = () => { cart.find(x => x.slug === b.dataset.inc).qty++; saveCart(); renderCart(); });
    host.querySelectorAll('[data-dec]').forEach(b => b.onclick = () => { const i = cart.find(x => x.slug === b.dataset.dec); i.qty = Math.max(1, i.qty - 1); saveCart(); renderCart(); });
    host.querySelectorAll('[data-rem]').forEach(b => b.onclick = () => { cart = cart.filter(x => x.slug !== b.dataset.rem); saveCart(); renderCart(); toast('Item removed'); });
    host.querySelector('#clearCart').onclick = () => { cart = []; saveCart(); renderCart(); toast('Cart cleared'); };
    host.querySelector('#updateCart').onclick = () => { saveCart(); renderCart(); toast('Cart updated'); };
    host.querySelector('#applyCoupon').onclick = () => { applyCoupon(host.querySelector('#coupon').value); renderCart(); };
    host.querySelectorAll('input[name=ship]').forEach(r => r.onchange = () => { shipMethod = +r.value; renderCart(); });
  }

  /* ---------------- WISHLIST ---------------- */
  function renderWishlist() {
    const host = document.querySelector('#wishRoot');
    if (!host) return;
    const list = wish.map(bySlug).filter(Boolean);
    if (!list.length) {
      host.innerHTML = `<div class="empty-state">${ICON.heart.replace('<svg', '<svg width="80" height="80"')}
        <h3>Your wishlist is empty</h3><p>Save your favourite crackers here and grab them when the sale drops.</p>
        <a href="products.html" class="btn btn-primary mt-40">Browse Products ${ICON.arrowRight}</a></div>`;
      return;
    }
    const inStock = list.filter(p => p.stock > 0).length;
    const total = list.reduce((s, p) => s + p.price, 0);
    const saving = list.reduce((s, p) => s + (p.old_price ? p.old_price - p.price : 0), 0);

    host.innerHTML = `
      <div class="wish-bar">
        <div class="wish-stats">
          <div><b>${list.length}</b><span>Item${list.length > 1 ? 's' : ''} Saved</span></div>
          <div><b>${inStock}</b><span>In Stock</span></div>
          <div><b>${money(total)}</b><span>Total Value</span></div>
          ${saving ? `<div><b style="color:#2f7d33">${money(saving)}</b><span>You Save</span></div>` : ''}
        </div>
        <div class="wish-acts">
          <button class="btn btn-primary" id="moveAll" ${inStock ? '' : 'disabled style="opacity:.5"'}>${ICON.cart} Move All To Cart</button>
          <button class="btn btn-outline" id="clearWish">${ICON.trash} Clear All</button>
        </div>
      </div>
      <div class="wish-list">
        ${list.map(p => `<article class="wish-row">
          <a class="wr-img" href="${productUrl(p.slug)}">
            <img src="${p.thumbnail}" alt="${p.name}" loading="lazy">
            ${p.discount ? `<span class="wr-off">-${p.discount}%</span>` : ''}
          </a>
          <div class="wr-info">
            <span class="product-cat">${p.category} · ${p.brand}</span>
            <h3><a href="${productUrl(p.slug)}">${p.name}</a></h3>
            <p>${p.short_description}</p>
            <span class="wr-sku">SKU ${p.sku}</span>
          </div>
          <div class="wr-price">
            <span class="sale-price">${money(p.price)}</span>
            ${p.old_price ? `<span class="old-price">${money(p.old_price)}</span>` : ''}
            <span class="wr-stock ${p.stock ? 'ok' : 'no'}">● ${p.availability}</span>
          </div>
          <div class="wr-act">
            <button class="btn btn-primary btn-sm" data-add="${p.slug}" ${p.stock ? '' : 'disabled style="opacity:.5;cursor:not-allowed"'}>
              ${ICON.cart} ${p.stock ? 'Add to Cart' : 'Sold Out'}</button>
            <button class="wr-remove" data-wish="${p.slug}" title="Remove from wishlist">${ICON.trash} Remove</button>
          </div>
        </article>`).join('')}
      </div>
      <div class="wish-foot">
        <a href="products.html" class="btn btn-outline">${ICON.arrowLeft} Continue Shopping</a>
        <a href="cart.html" class="btn btn-dark">View Cart ${ICON.arrowRight}</a>
      </div>`;
    host.querySelector('#moveAll').onclick = () => { list.forEach(p => p.stock && addToCart(p.slug, 1)); };
    host.querySelector('#clearWish').onclick = () => { wish = []; saveWish(); renderWishlist(); toast('Wishlist cleared'); };
  }

  /* ---------------- CHECKOUT ---------------- */
  function buildCheckout() {
    const sum = document.querySelector('#checkoutSummary');
    if (!sum) return;
    const t = cartTotals();
    sum.innerHTML = `<div class="order-summary"><h3>Your Order</h3>
      ${cart.length ? cart.map(i => { const p = bySlug(i.slug); return p ? `<div class="os-row"><span style="display:flex;gap:10px;align-items:center">
        <img src="${p.thumbnail}" style="width:44px;height:44px;border-radius:8px;object-fit:cover" alt="${p.name}">
        <span style="font-size:13.5px">${p.name}<br><small>Qty ${i.qty} · ${p.sku}</small></span></span><b>${money(p.price * i.qty)}</b></div>` : ''; }).join('')
        : '<p style="padding:14px 0">Your cart is empty. <a href="products.html" style="color:var(--primary)">Add products →</a></p>'}
      <div class="coupon-box"><input type="text" id="coCoupon" placeholder="Coupon code"><button class="btn btn-accent" type="button" id="coApply">Apply</button></div>
      <div class="os-row"><span>Subtotal</span><span>${money(t.sub)}</span></div>
      <div class="os-row"><span>Discount</span><span style="color:#2f7d33">− ${money(t.disc)}</span></div>
      <div class="os-row"><span>${DB.store.tax_label || 'GST (18%)'}</span><span>${money(t.tax)}</span></div>
      <div class="os-row"><span>Shipping</span><span>${t.ship ? money(t.ship) : 'FREE'}</span></div>
      <div class="os-row total"><span>Total</span><span>${money(t.total)}</span></div></div>`;
    const ap = document.querySelector('#coApply');
    if (ap) ap.onclick = () => { applyCoupon(document.querySelector('#coCoupon').value); buildCheckout(); };
    document.querySelectorAll('.pay-option').forEach(o => o.onclick = () => {
      document.querySelectorAll('.pay-option').forEach(x => x.classList.remove('active'));
      o.classList.add('active'); o.querySelector('input').checked = true;
    });
    const sd = document.querySelector('#shipDifferent');
    if (sd) sd.onchange = () => document.querySelector('#shippingFields').style.display = sd.checked ? 'block' : 'none';
    const form = document.querySelector('#checkoutForm');
    if (form) form.onsubmit = e => {
      e.preventDefault();
      if (!document.querySelector('#terms').checked) { toast('Please accept the terms & conditions'); return; }

      const tt = cartTotals();
      const val = s => { const n = document.querySelector(s); return n ? n.value.trim() : ''; };
      const addr = [val('#addr1'), val('#city'), val('#state'), val('#zip')].filter(Boolean).join(', ');
      const order = {
        id: 'FC' + Date.now().toString().slice(-8),
        items: cart.map(i => ({ slug: i.slug, qty: i.qty })),
        name: val('#fName') + ' ' + val('#lName'),
        email: val('#email'),
        phone: val('#phone'),
        address: addr,
        payment: 'Cash On Delivery',
        date: new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }),
        sub: tt.sub, disc: tt.disc, tax: tt.tax, ship: tt.ship, total: tt.total,
        taxLabel: DB.store.tax_label || 'GST (18%)'
      };
      store.set('fc_order_v2', order);

      const btn = form.querySelector('button[type=submit]');
      if (btn) { btn.disabled = true; btn.textContent = 'Placing order…'; }

      // customer invoice + admin alert
      const toCustomer = buildOrderEmail(order, 'customer');
      const toAdmin = buildOrderEmail(order, 'admin');
      Promise.all([sendMail(toCustomer), sendMail(toAdmin)]).then(res => {
        if (res[0] && res[0].preview) {
          store.set('fc_mail_preview', { c: toCustomer.subject, a: toAdmin.subject });
          console.info('[Mail] Order emails built. Run FCMail.preview(FCMail.build(JSON.parse(localStorage.fc_order_v2),"customer")) to view.');
        }
        cart = []; saveCart();
        location.href = 'thank-you.html';
      });
    };
  }

  /* ---------------- THANK YOU ---------------- */
  function buildThanks() {
    const host = document.querySelector('#thanksRoot');
    if (!host) return;
    const o = store.get('fc_order_v2', { id: 'FC00000000', total: 0, items: [], name: 'Valued Customer', email: 'customer@email.com', date: new Date().toLocaleDateString() });
    host.innerHTML = `<div class="order-steps">
        ${['Order Placed', 'Order Confirmed', 'Packed & Dispatched', 'Pay On Delivery'].map((s, i) => `<div class="ostep ${i < 2 ? 'done' : ''}"><i>${i < 2 ? ICON.check.replace('<svg', '<svg width="18" height="18"') : i + 1}</i><span>${s}</span></div>`).join('')}
      </div>
      <div class="grid-2" style="align-items:start">
        <div class="card-box"><h3><i>1</i> Order Details</h3>
          <div class="os-row"><span>Order Number</span><b>#${o.id}</b></div>
          <div class="os-row"><span>Customer</span><b>${o.name}</b></div>
          <div class="os-row"><span>Email</span><b>${o.email}</b></div>
          <div class="os-row"><span>Order Date</span><b>${o.date}</b></div>
          <div class="os-row"><span>Payment Method</span><b>${o.payment || 'Cash On Delivery'}</b></div>
          <div class="os-row total"><span>Amount Due</span><span>${money(o.total)}</span></div>
          <p class="stock-txt" style="margin-top:12px">Please keep <b>${money(o.total)}</b> ready in cash for the delivery agent.</p></div>
        <div class="card-box"><h3><i>2</i> Items Ordered</h3>
          ${o.items.length ? o.items.map(i => { const p = bySlug(i.slug); return p ? `<div class="os-row"><span style="display:flex;gap:10px;align-items:center">
            <img src="${p.thumbnail}" style="width:46px;height:46px;border-radius:8px;object-fit:cover" alt="${p.name}">
            <span style="font-size:13.5px">${p.name}<br><small>Qty ${i.qty} · ${p.sku}</small></span></span><b>${money(p.price * i.qty)}</b></div>` : ''; }).join('')
        : '<p>Order items will appear here.</p>'}</div>
      </div>
      <p class="text-center" style="margin-top:26px;font-size:13.5px">
        ${ICON.mail.replace('<svg', '<svg width="15" height="15" style="display:inline;vertical-align:-3px;color:var(--primary)"')}
        A confirmation email has been sent to <b>${o.email || 'your inbox'}</b>
      </p>
      <div class="text-center mt-40" style="display:flex;gap:12px;justify-content:center;flex-wrap:wrap">
        <a href="products.html" class="btn btn-primary">Continue Shopping ${ICON.arrowRight}</a>
        <button class="btn btn-dark" id="invoiceBtn">${ICON.download} Download Invoice</button>
        <button class="btn btn-outline" id="mailInvoiceBtn">${ICON.mail} Resend Invoice Email</button>
      </div>`;
    const b = document.querySelector('#invoiceBtn');
    if (b) b.onclick = () => {
      const lines = o.items.map(i => { const p = bySlug(i.slug); return p ? `${p.sku}  ${p.name} x${i.qty}  ${money(p.price * i.qty)}` : ''; }).join('\n');
      const txt = `FIRECRACKER PREMIUM FIREWORKS\nINVOICE\n----------------------------\nOrder: #${o.id}\nDate: ${o.date}\nCustomer: ${o.name}\nEmail: ${o.email}\n----------------------------\n${lines}\n----------------------------\nTOTAL: ${money(o.total)}\n\nThank you for shopping with us!`;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([txt], { type: 'text/plain' }));
      a.download = 'invoice-' + o.id + '.txt'; a.click();
      toast('Invoice downloaded', ICON.download);
    };
    const mb = document.querySelector('#mailInvoiceBtn');
    if (mb) mb.onclick = () => {
      if (!o.email) { toast('No email address on this order'); return; }
      mb.disabled = true; mb.textContent = 'Sending…';
      const msg = buildOrderEmail(o, 'customer');
      sendMail(msg).then(r => {
        mb.disabled = false; mb.innerHTML = ICON.mail + ' Resend Invoice Email';
        if (r && r.ok) toast('Invoice emailed to ' + o.email, ICON.mail);
        else { previewMail(msg); toast('Mailer not configured — opened a preview instead'); }
      });
    };
  }

  /* ---------------- FAQ / FORMS ---------------- */
  function initFaq() {
    document.querySelectorAll('.faq-item').forEach(f => {
      const q = f.querySelector('.faq-q'), a = f.querySelector('.faq-a');
      q.onclick = () => {
        const open = f.classList.contains('open');
        document.querySelectorAll('.faq-item').forEach(x => { x.classList.remove('open'); x.querySelector('.faq-a').style.maxHeight = null; });
        if (!open) { f.classList.add('open'); a.style.maxHeight = a.scrollHeight + 40 + 'px'; }
      };
    });
    /* ---- contact form → admin enquiry + customer auto-reply ---- */
    document.querySelectorAll('form[data-demo]').forEach(f => f.onsubmit = e => {
      e.preventDefault();
      const g = s => { const n = f.querySelector(s); return n ? n.value.trim() : ''; };
      const data = {
        name: g('#cfName'), email: g('#cfEmail'), phone: g('#cfPhone'),
        subject: g('#cfSubject'), message: g('#cfMessage')
      };
      if (!data.name || !data.email || !data.message) { toast('Please fill in all required fields'); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) { toast('Please enter a valid email address'); return; }

      /* store the enquiry so it appears in the admin Customers page */
      const list = store.get('fc_contacts', []);
      list.unshift({
        id: 'CT' + Date.now().toString().slice(-8),
        name: data.name, email: data.email, phone: data.phone,
        subject: data.subject, message: data.message,
        time: new Date().toISOString(), status: 'new'
      });
      store.set('fc_contacts', list.slice(0, 200));

      const btn = f.querySelector('button[type=submit]');
      const label = btn ? btn.innerHTML : '';
      if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }

      Promise.all([
        sendMail(buildContactEmail(data, 'admin')),
        sendMail(buildContactEmail(data, 'customer'))
      ]).then(res => {
        if (btn) { btn.disabled = false; btn.innerHTML = label; }
        f.reset();
        toast(res[0] && res[0].preview
          ? 'Message captured — configure MAIL.ENDPOINT to deliver it'
          : 'Thank you! We will get back to you within one business day.');
      });
    });
  }

  /* ---------------- FLOATING / ANTI-GRAVITY ---------------- */
  function initFloating() {
    const shapes = [ICON.firework, ICON.star, ICON.gift, ICON.fire, ICON.star, ICON.firework];
    document.querySelectorAll('[data-float-layer]').forEach(layer => {
      const n = +layer.dataset.floatLayer || 8;
      let html = '';
      for (let i = 0; i < n; i++) {
        const s = 18 + Math.random() * 44;
        html += `<span class="floaty ${i % 2 ? 'anim-float' : 'anim-float-alt'}" data-depth="${(0.4 + Math.random() * 1.6).toFixed(2)}"
          style="left:${Math.random() * 96}%;top:${Math.random() * 88}%;width:${s}px;height:${s}px;color:${['#e53935', '#ffb300', '#1e3a8a'][i % 3]};opacity:${.18 + Math.random() * .3};animation-duration:${6 + Math.random() * 7}s;animation-delay:${-Math.random() * 6}s">${shapes[i % shapes.length]}</span>`;
      }
      layer.innerHTML = html;
    });
    const floats = [...document.querySelectorAll('.floaty')];
    if (!floats.length) return;
    let tx = 0, ty = 0, cx = 0, cy = 0;
    window.addEventListener('mousemove', e => { tx = (e.clientX / innerWidth - .5) * 2; ty = (e.clientY / innerHeight - .5) * 2; }, { passive: true });
    (function loop() {
      cx += (tx - cx) * .05; cy += (ty - cy) * .05;
      floats.forEach(f => { const d = +f.dataset.depth; f.style.marginLeft = (cx * 22 * d) + 'px'; f.style.marginTop = (cy * 18 * d) + 'px'; });
      requestAnimationFrame(loop);
    })();
  }

  /* ---------------- THREE.JS FIREWORKS ---------------- */
  function initThree() {
    const cv = document.getElementById('fireworks-canvas');
    if (!cv || typeof THREE === 'undefined') return;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 1, 1, 2000); camera.position.z = 420;
    const renderer = new THREE.WebGLRenderer({ canvas: cv, alpha: true, antialias: false });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.7));
    const resize = () => { const w = cv.parentElement.clientWidth, h = cv.parentElement.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); };
    resize(); window.addEventListener('resize', resize);
    const sGeo = new THREE.BufferGeometry(), sPos = new Float32Array(420 * 3);
    for (let i = 0; i < 420 * 3; i++) sPos[i] = (Math.random() - .5) * 1200;
    sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
    const stars = new THREE.Points(sGeo, new THREE.PointsMaterial({ color: 0xfff3d0, size: 2.1, transparent: true, opacity: .55 }));
    scene.add(stars);
    const COLORS = [0xe53935, 0xffb300, 0x1e3a8a, 0xff7043, 0xffe082, 0x64b5f6], bursts = [];
    function burst() {
      const count = 130, geo = new THREE.BufferGeometry(), pos = new Float32Array(count * 3), vel = [];
      const ox = (Math.random() - .5) * 620, oy = (Math.random() - .1) * 220, oz = (Math.random() - .5) * 200;
      for (let i = 0; i < count; i++) {
        pos[i * 3] = ox; pos[i * 3 + 1] = oy; pos[i * 3 + 2] = oz;
        const t = Math.random() * Math.PI * 2, ph = Math.acos(Math.random() * 2 - 1), sp = 1.4 + Math.random() * 3.4;
        vel.push(new THREE.Vector3(Math.sin(ph) * Math.cos(t) * sp, Math.sin(ph) * Math.sin(t) * sp, Math.cos(ph) * sp));
      }
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: COLORS[(Math.random() * COLORS.length) | 0], size: 4.4, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false }));
      scene.add(pts); bursts.push({ pts, vel, life: 0 });
    }
    let last = 0, running = true;
    document.addEventListener('visibilitychange', () => { running = !document.hidden; });
    (function animate(t) {
      requestAnimationFrame(animate);
      if (!running) return;
      if (t - last > 780) { burst(); last = t; }
      stars.rotation.y += .0004;
      for (let i = bursts.length - 1; i >= 0; i--) {
        const b = bursts[i]; b.life += .016;
        const arr = b.pts.geometry.attributes.position.array;
        for (let j = 0; j < b.vel.length; j++) {
          b.vel[j].y -= .035; b.vel[j].multiplyScalar(.985);
          arr[j * 3] += b.vel[j].x; arr[j * 3 + 1] += b.vel[j].y; arr[j * 3 + 2] += b.vel[j].z;
        }
        b.pts.geometry.attributes.position.needsUpdate = true;
        b.pts.material.opacity = Math.max(0, 1 - b.life / 2.4);
        if (b.life > 2.5) { scene.remove(b.pts); b.pts.geometry.dispose(); b.pts.material.dispose(); bursts.splice(i, 1); }
      }
      renderer.render(scene, camera);
    })(0);
  }

  /* ---------------- SWIPERS / GSAP ---------------- */
  function initSwipers() {
    if (typeof Swiper === 'undefined') return;
    if (document.querySelector('.hero-swiper')) new Swiper('.hero-swiper', {
      loop: true, speed: 900, effect: 'fade', fadeEffect: { crossFade: true },
      autoplay: { delay: 5600, disableOnInteraction: false },
      pagination: { el: '.hero-swiper .swiper-pagination', clickable: true },
      navigation: { nextEl: '.hero-next', prevEl: '.hero-prev' }
    });
    if (document.querySelector('.tm-swiper')) new Swiper('.tm-swiper', {
      loop: true, speed: 800, spaceBetween: 26, autoHeight: false,
      autoplay: { delay: 4200, disableOnInteraction: false, pauseOnMouseEnter: true },
      pagination: { el: '.tm-swiper .swiper-pagination', clickable: true },
      breakpoints: { 0: { slidesPerView: 1 }, 768: { slidesPerView: 2 }, 1100: { slidesPerView: 3 } }
    });
  }
  function initGsap() {
    if (typeof gsap === 'undefined') return;
    if (typeof ScrollTrigger !== 'undefined') gsap.registerPlugin(ScrollTrigger);
    gsap.from('.swiper-slide-active .hero-content > *', { y: 40, opacity: 0, duration: 1, stagger: .12, ease: 'power3.out', delay: .25 });
    document.querySelectorAll('[data-count]').forEach(el => {
      const target = +el.dataset.count, obj = { v: 0 };
      const run = () => gsap.to(obj, { v: target, duration: 2.2, ease: 'power2.out', onUpdate: () => el.textContent = Math.floor(obj.v).toLocaleString() + (el.dataset.suffix || '') });
      if (typeof ScrollTrigger !== 'undefined') ScrollTrigger.create({ trigger: el, start: 'top 90%', once: true, onEnter: run }); else run();
    });
  }

  /* If a CDN is blocked/offline, make sure nothing stays invisible.
     AOS's stylesheet sets opacity:0 on [data-aos]; without its JS the
     page would render completely blank. */
  function initAOS() {
    if (window.AOS && typeof AOS.init === 'function') {
      try { AOS.init({ duration: 900, easing: 'ease-out-cubic', once: true, offset: 70 }); return true; }
      catch (e) { /* fall through */ }
    }
    // AOS unavailable → strip the attributes so nothing stays invisible
    document.documentElement.classList.add('no-aos');
    document.querySelectorAll('[data-aos]').forEach(n => {
      n.removeAttribute('data-aos'); n.removeAttribute('data-aos-delay');
    });
    return false;
  }
  const refreshAOS = () => { try { if (window.AOS && AOS.refreshHard) AOS.refreshHard(); } catch (e) { } };
  /* Swiper missing → show slides as a plain stack instead of nothing */
  function swiperFallback() {
    if (typeof Swiper !== 'undefined') return;
    document.documentElement.classList.add('no-swiper');
  }

  /* ============================================================
     ADMIN PANEL — multi page, frontend demo only
     ============================================================ */
  const AD = {
    USER: 'admin', PASS: 'admin@2026',
    SES: 'fc_admin_session', PKEY: 'fc_admin_products', SKEY: 'fc_admin_settings',
    TKEY: 'fc_admin_theme', CKEY: 'fc_admin_cats', KKEY: 'fc_admin_coupons',
    MKEY: 'fc_admin_media', RKEY: 'fc_admin_rev_status', PRKEY: 'fc_admin_profile',
    view: 'dashboard', page: 1, per: 8,
    q: '', cat: '', avail: '', sort: 'newest', items: []
  };

  /* ---------- PRODUCT API (api/products.php) ----------
     Product CRUD from the admin panel now hits a real backend that reads
     and writes product.json on the server, so edits show up for every
     visitor — not just in this browser's localStorage.
     NOTE: API_KEY must match FC_API_KEY in api/config.php. Since this is
     plain client-side JS, anyone can read it in view-source; it is only
     meant to keep casual/automated requests out, not to be a real secret.
     For genuine security, put the admin panel behind server-side auth. */
  const API = { BASE: 'api/products.php', KEY: 'fc_admin_2026_change_me' };
  function apiCall(method, params, body) {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    const opts = { method, headers: {} };
    if (method !== 'GET') opts.headers['X-API-Key'] = API.KEY;
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return fetch(API.BASE + qs, opts)
      .then(r => r.json().catch(() => ({})).then(j => ({ status: r.status, ok: r.ok, body: j })))
      .then(res => { if (!res.ok || res.body.ok === false) throw new Error((res.body && res.body.error) || ('Request failed (' + res.status + ')')); return res.body; });
  }
  const apiCreateProduct = d => apiCall('POST', null, d);
  const apiUpdateProduct = (id, d) => apiCall('PUT', { id }, d);
  const apiDeleteProduct = id => apiCall('DELETE', { id });
  const el = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const slugify = s => String(s).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const adLoggedIn = () => !!store.get(AD.SES, null);
  function adLogout() { localStorage.removeItem(AD.SES); location.href = 'admin.html'; }

  const AI = {
    dash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="3" width="7" height="8" rx="1.6"/><rect x="14" y="3" width="7" height="5" rx="1.6"/><rect x="3" y="15" width="7" height="6" rx="1.6"/><rect x="14" y="12" width="7" height="9" rx="1.6"/></svg>',
    prod: ICON.box, cat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/></svg>',
    order: ICON.cart, cust: ICON.users, rev: ICON.star,
    coup: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3 9V6a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v3a3 3 0 0 0 0 6v3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-3a3 3 0 0 0 0-6Z"/><path d="M14 8v8"/></svg>',
    media: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="m4 17 5-5 4 4 3-2 4 4"/></svg>',
    cog: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8 2 2 0 1 1-2.8 2.8 1.6 1.6 0 0 0-2.7 1.1 2 2 0 1 1-4 0 1.6 1.6 0 0 0-2.7-1.1 2 2 0 1 1-2.8-2.8A1.6 1.6 0 0 0 3 15a2 2 0 1 1 0-4 1.6 1.6 0 0 0 1.1-2.7 2 2 0 1 1 2.8-2.8A1.6 1.6 0 0 0 9.6 4.4a2 2 0 1 1 4 0 1.6 1.6 0 0 0 2.7 1.1 2 2 0 1 1 2.8 2.8A1.6 1.6 0 0 0 20.2 11a2 2 0 1 1 0 4Z"/></svg>',
    user: ICON.user,
    out: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3"/><path d="M16 17l5-5-5-5M21 12H9"/></svg>',
    bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M18 8a6 6 0 1 0-12 0c0 6-2 7-2 7h16s-2-1-2-7"/><path d="M13.7 20a2 2 0 0 1-3.4 0"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="M14.5 6.5 17.5 9.5"/></svg>',
    sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/></svg>',
    moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5Z"/></svg>',
    ext: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
    warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3 2 20h20L12 3Z"/><path d="M12 10v4M12 17.2v.1"/></svg>',
    money: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/></svg>',
    eye: ICON.eye, trash: ICON.trash, check: ICON.check, close: ICON.close, menu: ICON.menu
  };

  const AD_NAV = [
    ['dashboard', 'Dashboard', 'dashboard.html', AI.dash],
    ['products', 'Products', 'products-admin.html', AI.prod],
    ['categories', 'Categories', 'categories-admin.html', AI.cat],
    ['orders', 'Orders', 'orders-admin.html', AI.order],
    ['customers', 'Customers', 'customers-admin.html', AI.cust],
    ['reviews', 'Reviews', 'reviews-admin.html', AI.rev],
    ['coupons', 'Coupons', 'coupons-admin.html', AI.coup],
    ['media', 'Media', 'media-admin.html', AI.media],
    ['settings', 'Settings', 'settings-admin.html', AI.cog],
    ['profile', 'Profile', 'profile-admin.html', AI.user]
  ];
  const VIEWS = {
    dashboard: ['Dashboard', 'Store overview'], products: ['Products', 'Manage your catalogue'],
    categories: ['Categories', 'Product groupings'], orders: ['Orders', 'Demo order records'],
    customers: ['Customers', 'Contact form enquiries'], reviews: ['Reviews', 'Moderate customer reviews'],
    coupons: ['Coupons', 'Discount codes'], media: ['Media Library', 'All product imagery'],
    settings: ['Settings', 'Store details and branding'], profile: ['Profile', 'Your admin account']
  };

  const adSet = () => store.get(AD.SKEY, { name: 'FireCracker', email: 'hello@firecracker.shop', phone: '+91 98400 55123', address: '142 Celebration Avenue, Sivakasi Industrial Park, TN 626123', logo: '', color: '#e53935' });
  const adCats = () => store.get(AD.CKEY, null) || (DB.categories || []);
  const adCoups = () => store.get(AD.KKEY, null) || (DB.coupons || []).map(c => Object.assign({ active: true, used: 24 }, c));
  const revStat = () => store.get(AD.RKEY, {});
  function adLoadItems() {
    // AD.items now mirrors DB.products, which loadData() fetches fresh
    // (cache: 'no-store') from product.json on every admin page load —
    // the same file api/products.php writes to. No more localStorage
    // override, so every admin sees the real, shared catalogue.
    try {
      const base = (DB.products && DB.products.length) ? DB.products : [];
      AD.items = JSON.parse(JSON.stringify(base));
    } catch (e) { AD.items = []; }
    if (!Array.isArray(AD.items)) AD.items = [];
    if (!DB.categories || !DB.categories.length) {
      const n = []; AD.items.forEach(p => { if (p.category && n.indexOf(p.category) < 0) n.push(p.category); });
      DB.categories = n.map(x => ({ name: x, slug: slugify(x), note: '', image: (AD.items.filter(p => p.category === x)[0] || {}).thumbnail || '' }));
    }
    if (!DB.brands || !DB.brands.length) {
      const b = []; AD.items.forEach(p => { if (p.brand && b.indexOf(p.brand) < 0) b.push(p.brand); });
      DB.brands = b;
    }
    DB.coupons = DB.coupons || []; DB.reviews = DB.reviews || [];
    DB.store = DB.store || { currency_symbol: '₹', locale: 'en-IN' };
  }

  /* ---------- LOGIN PAGE ---------- */
  function initAdminLogin() {
    if (store.get(AD.TKEY, '') === 'dark') document.body.classList.add('ad-dark');
    if (adLoggedIn()) { location.replace('dashboard.html'); return; }
    const mk = el('adLoginMark'); if (mk) mk.innerHTML = ICON.firework;
    const eye = el('adEye'); if (eye) eye.innerHTML = AI.eye;
    const f = el('adLoginForm'), eb = el('adError');
    const err = m => { eb.innerHTML = AI.warn + '<span>' + m + '</span>'; eb.classList.add('show'); setTimeout(() => eb.classList.remove('show'), 4200); };
    f.addEventListener('submit', e => {
      e.preventDefault();
      const u = el('adUser').value.trim(), p = el('adPass').value;
      if (!u || !p) return err('Please enter both username and password.');
      if (u !== AD.USER || p !== AD.PASS) return err('Invalid credentials. Please try again.');
      store.set(AD.SES, { user: u, at: Date.now() });
      const b = el('adSubmit'); b.disabled = true; b.textContent = 'Signing in…';
      setTimeout(() => location.href = 'dashboard.html', 300);
    });
    if (eye) eye.onclick = () => {
      const i = el('adPass'), s = i.type === 'password';
      i.type = s ? 'text' : 'password';
      eye.innerHTML = s ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M3 3l18 18"/><path d="M10.6 6.2A9.6 9.6 0 0 1 12 6c6 0 9.5 6 9.5 6a16 16 0 0 1-3 3.6M6.5 8.4A15.9 15.9 0 0 0 2.5 12S6 18 12 18a9 9 0 0 0 3.3-.6"/></svg>' : AI.eye;
    };
  }

  /* ---------- SHELL ---------- */
  function buildAdminShell(view) {
    const root = el('adRoot'); if (!root) return;
    const v = VIEWS[view] || VIEWS.dashboard;
    const pr = store.get(AD.PRKEY, { name: 'Admin User', role: 'Super Admin' });
    const st = adSet();
    const dark = document.body.classList.contains('ad-dark');
    root.className = 'ad-shell';
    root.innerHTML = `
      <aside class="ad-side" id="adSide">
        <div class="ad-side-head">
          <span class="logo-mark">${ICON.firework}</span>
          <span class="logo-text">Fire<span>Cracker</span><small>Admin</small></span>
          <button class="ad-side-close" id="adSideClose">${AI.close}</button>
        </div>
        <nav class="ad-nav">
          ${AD_NAV.map(n => `<a class="ad-nav-item ${n[0] === view ? 'active' : ''}" href="${n[2]}">${n[3]}<span>${n[1]}</span>
            ${n[0] === 'products' ? '<i class="ad-pill">' + AD.items.length + '</i>' : ''}
            ${n[0] === 'reviews' ? '<i class="ad-pill">' + (DB.reviews || []).length + '</i>' : ''}
            ${n[0] === 'customers' && adContacts().length ? '<i class="ad-pill">' + adContacts().length + '</i>' : ''}</a>`).join('')}
          <button class="ad-nav-item danger" id="adLogout">${AI.out}<span>Logout</span></button>
        </nav>
        <div class="ad-side-foot"><p>${esc(st.name)} Admin v1.0</p><p class="dim">Frontend demo · no backend</p></div>
      </aside>
      <div class="ad-side-ov" id="adSideOv"></div>
      <main class="ad-main">
        <header class="ad-top">
          <button class="ad-burger" id="adBurger">${AI.menu}</button>
          <div class="ad-top-title"><h2>${v[0]}</h2>
            <div class="ad-crumb"><a href="dashboard.html">Admin</a><em>/</em><span>${v[0]}</span></div></div>
          <div class="ad-top-act">
            <div class="ad-search"><input type="text" id="adTopSearch" placeholder="Search products..."></div>
            <button class="ad-icon-btn" id="adTheme">${dark ? AI.sun : AI.moon}</button>
            <div class="ad-notif-wrap">
              <button class="ad-icon-btn" id="adBell">${AI.bell}<i class="ad-dot">3</i></button>
              <div class="ad-drop" id="adNotif"><h5>Notifications</h5>
                <a href="customers-admin.html">${AI.cust}<span><b>${adContacts().filter(c => (c.status || 'new') === 'new').length} new enquiries</b><small>Contact form</small></span></a>
                <a href="orders-admin.html">${AI.order}<span><b>New order received</b><small>2 minutes ago</small></span></a>
                <a href="products-admin.html">${AI.warn}<span><b>${AD.items.filter(p => !p.stock).length} products out of stock</b><small>Today</small></span></a>
              </div>
            </div>
            <a class="ad-icon-btn" href="index.html" target="_blank">${AI.ext}</a>
            <div class="ad-notif-wrap">
              <button class="ad-user" id="adUserBtn"><span class="ad-avatar">${(pr.name || 'A')[0]}</span>
                <div><b>${esc(pr.name)}</b><small>${esc(pr.role)}</small></div></button>
              <div class="ad-drop" id="adUserDrop">
                <a href="profile-admin.html">${AI.user}<span><b>My Profile</b></span></a>
                <a href="settings-admin.html">${AI.cog}<span><b>Store Settings</b></span></a>
                <button id="adLogout2">${AI.out}<span><b>Logout</b></span></button>
              </div>
            </div>
          </div>
        </header>
        <div class="ad-body" id="adBody"></div>
      </main>`;

    if (!el('adModal')) {
      const m = document.createElement('div');
      m.className = 'modal ad-modal'; m.id = 'adModal';
      m.innerHTML = `<div class="modal-bg"></div><div class="modal-card">
        <button class="modal-close" id="adModalClose">${AI.close}</button><div id="adModalBody"></div></div>`;
      document.body.appendChild(m);
      el('adModalClose').onclick = closeModal;
      m.querySelector('.modal-bg').onclick = closeModal;
    }
    if (!document.querySelector('.back-top')) {
      const bt = document.createElement('button');
      bt.className = 'back-top'; bt.innerHTML = ICON.arrowUp;
      document.body.appendChild(bt);
      bt.onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });
      window.addEventListener('scroll', () => bt.classList.toggle('show', window.scrollY > 400), { passive: true });
    }
    if (st.color) document.documentElement.style.setProperty('--primary', st.color);

    const side = el('adSide'), ov = el('adSideOv');
    el('adBurger').onclick = () => { side.classList.add('open'); ov.classList.add('show'); };
    el('adSideClose').onclick = () => { side.classList.remove('open'); ov.classList.remove('show'); };
    ov.onclick = () => { side.classList.remove('open'); ov.classList.remove('show'); };
    el('adLogout').onclick = adLogout; el('adLogout2').onclick = adLogout;
    el('adTheme').onclick = () => {
      const d = document.body.classList.toggle('ad-dark');
      store.set(AD.TKEY, d ? 'dark' : 'light');
      el('adTheme').innerHTML = d ? AI.sun : AI.moon;
    };
    const drop = (b, d) => el(b).onclick = e => {
      e.stopPropagation();
      document.querySelectorAll('.ad-drop').forEach(x => { if (x !== el(d)) x.classList.remove('open'); });
      el(d).classList.toggle('open');
    };
    drop('adBell', 'adNotif'); drop('adUserBtn', 'adUserDrop');
    document.addEventListener('click', () => document.querySelectorAll('.ad-drop').forEach(x => x.classList.remove('open')));
    el('adTopSearch').addEventListener('keydown', e => {
      if (e.key === 'Enter') location.href = 'products-admin.html?q=' + encodeURIComponent(e.target.value.trim());
    });
  }

  const adModal = (t, s, b) => {
    el('adModalBody').innerHTML = `<div class="ad-mh"><h3>${t}</h3><p>${s}</p></div>${b}`;
    el('adModal').classList.add('open');
  };
  const closeModal = () => el('adModal').classList.remove('open');

  /* ---------- VIEWS ---------- */
  function vDashboard() {
    const it = AD.items;
    const value = it.reduce((s, p) => s + (+p.price || 0) * (+p.stock || 0), 0);
    const cats = (DB.categories || []).map(c => ({ n: c.name, c: it.filter(p => p.category === c.name).length })).filter(x => x.c).sort((a, b) => b.c - a.c);
    const cols = ['#e53935', '#ffb300', '#1e3a8a', '#2f7d33', '#8e24aa', '#00897b', '#f4511e', '#5e35b1'];
    let acc = 0; const tot = cats.reduce((s, c) => s + c.c, 0) || 1;
    const seg = cats.length ? cats.map((c, i) => { const a = acc; acc += c.c / tot * 360; return `${cols[i % cols.length]} ${a}deg ${acc}deg`; }).join(',') : '#ece7dd 0deg 360deg';
    const M = ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb'], V = [42, 58, 51, 88, 74, 96, 68, 82];
    const stat = (ic, bg, cl, n, l, d) => `<div class="ad-stat"><span class="ad-stat-ic" style="background:${bg};color:${cl}">${ic}</span>
      <b>${n}</b><span>${l}</span>${d ? `<i>${d}</i>` : ''}</div>`;
    return `
    <div class="ad-stats">
      ${stat(AI.prod, '#fdecea', '#e53935', it.length, 'Total Products', '+3')}
      ${stat(AI.order, '#e8eefb', '#1e3a8a', 128, 'Orders', '+12%')}
      ${stat(AI.cust, '#eaf6ea', '#2f7d33', 342, 'Customers', '+8%')}
      ${stat(AI.money, '#f3e8fb', '#8e24aa', money(value), 'Stock Value', '')}
    </div>
    <div class="ad-grid-2">
      <div class="ad-card"><div class="ad-card-head"><h3>Sales Overview</h3><span class="ad-badge info">Demo data</span></div>
        <div class="ad-chart">${M.map((m, i) => `<div class="ad-bar"><i style="height:${V[i]}%" data-v="₹${(V[i] * 1.4).toFixed(0)}K"></i><span>${m}</span></div>`).join('')}</div></div>
      <div class="ad-card"><div class="ad-card-head"><h3>Quick Statistics</h3></div>
        <div class="ad-donut"><div class="ad-donut-ring" style="background:conic-gradient(${seg})">
          <div class="ad-donut-c"><div><b>${it.length}</b><small>Products</small></div></div></div>
          <div class="ad-legend">${cats.slice(0, 5).map((c, i) => `<div><em style="background:${cols[i % cols.length]}"></em>${c.n}<b>${c.c}</b></div>`).join('')}</div>
        </div>
        <div class="ad-rows" style="margin-top:16px">
          <div><span>In stock</span><span>${it.filter(p => p.stock > 0).length}</span></div>
          <div><span>Out of stock</span><span>${it.filter(p => !p.stock).length}</span></div>
          <div><span>On offer</span><span>${it.filter(p => p.offer).length}</span></div>
        </div></div>
    </div>
    <div class="ad-grid-2">
      <div class="ad-card"><div class="ad-card-head"><h3>Recent Orders</h3><a href="orders-admin.html">View all →</a></div>
        <div class="ad-tbl-wrap" style="border:none"><table class="ad-tbl" style="min-width:0">
        <tbody>${['Rohit Verma', 'Ananya Sharma', 'Kenji Mori', 'Priya Nair'].map((n, i) => {
      const p = it[(i * 3) % (it.length || 1)] || {}; const s = [['Delivered', 'ok'], ['Processing', 'info'], ['Dispatched', 'gold'], ['Pending', 'low']][i];
      return `<tr><td><b>#FC${48210 + i}</b><br><small style="color:var(--muted)">${n}</small></td>
          <td>${esc(p.name || '—')}</td><td><b>${money((p.price || 0) * (i + 1))}</b></td>
          <td><span class="ad-badge ${s[1]}">${s[0]}</span></td></tr>`;
    }).join('')}</tbody></table></div></div>
      <div class="ad-card"><div class="ad-card-head"><h3>Recent Activity</h3></div>
        ${[['New order #FC48219 placed', '2 minutes ago', AI.order], ['Stock updated', '18 minutes ago', AI.prod],
    ['New review submitted', '1 hour ago', AI.rev], ['Coupon FIRE50 redeemed', '3 hours ago', AI.coup],
    ['New customer registered', 'Yesterday', AI.cust]].map(a =>
      `<div class="ad-act"><span class="ad-act-ic">${a[2]}</span><div><h5>${a[0]}</h5><span>${a[1]}</span></div></div>`).join('')}
      </div>
    </div>
    <div class="ad-card"><div class="ad-card-head"><h3>Latest Products</h3><a href="products-admin.html">Manage →</a></div>
      <div class="ad-tbl-wrap"><table class="ad-tbl"><thead><tr><th>Product</th><th>Category</th><th>Price</th><th>Stock</th><th>Status</th></tr></thead>
      <tbody>${it.slice(0, 5).map(p => `<tr>
        <td><div class="ad-tp"><img src="${esc(p.thumbnail)}" alt=""><div><b>${esc(p.name)}</b><small>${esc(p.sku)}</small></div></div></td>
        <td>${esc(p.category)}</td><td><b>${money(p.price)}</b></td><td>${p.stock}</td>
        <td><span class="ad-badge ${!p.stock ? 'no' : p.stock < 15 ? 'low' : 'ok'}">${!p.stock ? 'Out of stock' : p.stock < 15 ? 'Low' : 'In stock'}</span></td></tr>`).join('')}
      </tbody></table></div></div>
    <div class="ad-card"><div class="ad-card-head"><h3>Quick Actions</h3></div>
      <div class="ad-qa">
        <button id="qaAdd">${AI.plus} Add Product</button>
        <a href="products-admin.html">${AI.prod} Manage Products</a>
        <a href="orders-admin.html">${AI.order} View Orders</a>
        <a href="media-admin.html">${AI.media} Media Library</a>
        <a href="reviews-admin.html">${AI.rev} Moderate Reviews</a>
        <a href="settings-admin.html">${AI.cog} Store Settings</a>
      </div></div>`;
  }

  function adFiltered() {
    let l = AD.items.filter(p => {
      const b = (p.name + ' ' + p.category + ' ' + p.sku + ' ' + p.brand).toLowerCase();
      return (!AD.q || b.includes(AD.q)) && (!AD.cat || p.category === AD.cat) &&
        (!AD.avail || (AD.avail === 'in' ? p.stock > 0 : p.stock === 0));
    });
    if (AD.sort === 'name') l.sort((a, b) => a.name.localeCompare(b.name));
    if (AD.sort === 'low') l.sort((a, b) => a.price - b.price);
    if (AD.sort === 'high') l.sort((a, b) => b.price - a.price);
    if (AD.sort === 'newest') l.sort((a, b) => b.id - a.id);
    if (AD.sort === 'oldest') l.sort((a, b) => a.id - b.id);
    return l;
  }
  function vProducts() {
    const list = adFiltered(), pages = Math.max(1, Math.ceil(list.length / AD.per));
    if (AD.page > pages) AD.page = 1;
    const slice = list.slice((AD.page - 1) * AD.per, AD.page * AD.per);
    return `<div class="ad-toolbar">
      <input type="text" id="pQ" placeholder="Search name, SKU, brand or category..." value="${esc(AD.q)}">
      <select id="pCat"><option value="">All Categories</option>${(DB.categories || []).map(c => `<option ${AD.cat === c.name ? 'selected' : ''}>${c.name}</option>`).join('')}</select>
      <select id="pAv"><option value="">All Stock</option><option value="in" ${AD.avail === 'in' ? 'selected' : ''}>In Stock</option><option value="out" ${AD.avail === 'out' ? 'selected' : ''}>Out Of Stock</option></select>
      <select id="pSort"><option value="newest" ${AD.sort === 'newest' ? 'selected' : ''}>Newest</option><option value="oldest" ${AD.sort === 'oldest' ? 'selected' : ''}>Oldest</option>
        <option value="name" ${AD.sort === 'name' ? 'selected' : ''}>Name A–Z</option><option value="low" ${AD.sort === 'low' ? 'selected' : ''}>Price: Low</option><option value="high" ${AD.sort === 'high' ? 'selected' : ''}>Price: High</option></select>
      <button class="btn btn-outline" id="pClear">Reset</button>
      <button class="btn btn-primary" id="pAdd">${AI.plus} Add Product</button></div>
    <div class="ad-tbl-wrap"><table class="ad-tbl">
      <thead><tr><th>Product</th><th>Category</th><th>Price</th><th>Stock</th><th>Status</th><th style="text-align:right">Actions</th></tr></thead>
      <tbody>${slice.length ? slice.map(p => `<tr>
        <td><div class="ad-tp"><img src="${esc(p.thumbnail)}" alt="" loading="lazy"><div><b>${esc(p.name)}</b><small>${esc(p.sku)} · ${esc(p.brand)}</small></div></div></td>
        <td>${esc(p.category)}</td>
        <td><b>${money(p.price)}</b>${p.old_price ? `<br><small style="text-decoration:line-through;color:#a8a294">${money(p.old_price)}</small>` : ''}</td>
        <td>${p.stock}</td>
        <td><span class="ad-badge ${!p.stock ? 'no' : p.stock < 15 ? 'low' : 'ok'}">${!p.stock ? 'Out of stock' : p.stock < 15 ? 'Low stock' : 'In stock'}</span></td>
        <td><div class="ad-row-act" style="justify-content:flex-end">
          <button data-pv="${esc(p.slug)}" title="Preview">${AI.eye}</button>
          <button data-ed="${esc(p.slug)}" title="Edit">${AI.edit}</button>
          <button class="del" data-del="${esc(p.slug)}" title="Delete">${AI.trash}</button></div></td></tr>`).join('')
        : `<tr><td colspan="6"><div class="ad-empty">${AI.prod}<h4>No products found</h4><p>Try adjusting your search or filters.</p></div></td></tr>`}
      </tbody></table></div>
    <p style="margin-top:14px;font-size:13px;color:var(--muted)">Showing <b>${slice.length}</b> of <b>${list.length}</b> products</p>
    <div class="ad-pag">${Array.from({ length: pages }, (_, i) => `<button class="${i + 1 === AD.page ? 'active' : ''}" data-pg="${i + 1}">${i + 1}</button>`).join('')}</div>`;
  }

  function vCategories() {
    return `<div class="ad-toolbar"><button class="btn btn-primary" id="cAdd">${AI.plus} Add Category</button></div>
    <div class="ad-grid-3">${adCats().map((c, i) => {
      const n = AD.items.filter(p => p.category === c.name);
      return `<div class="ad-card" style="margin:0">
        <div style="display:flex;gap:14px;align-items:center;margin-bottom:14px">
          <img src="${esc(c.image)}" style="width:56px;height:56px;border-radius:10px;object-fit:cover;background:#f0ece4" alt="">
          <div style="min-width:0"><h3 style="font-size:15px">${esc(c.name)}</h3><small style="color:var(--muted);font-size:12px">${esc(c.slug)}</small></div>
          <div class="ad-row-act" style="margin-left:auto"><button data-ced="${i}">${AI.edit}</button><button class="del" data-cdel="${i}">${AI.trash}</button></div>
        </div>
        <div class="ad-rows"><div><span>Products</span><span>${n.length}</span></div>
        <div><span>In stock</span><span>${n.filter(p => p.stock).length}</span></div>
        <div><span>Stock value</span><span>${money(n.reduce((s, p) => s + p.price * p.stock, 0))}</span></div></div></div>`;
    }).join('')}</div>`;
  }

  function vOrders() {
    const N = ['Rohit Verma', 'Ananya Sharma', 'Kenji Mori', 'Priya Nair', 'Marcus Lee', 'Lakshmi Raghavan', 'Vikram Patel', 'Nisha Bhatt'];
    const S = [['Delivered', 'ok'], ['Processing', 'info'], ['Dispatched', 'gold'], ['Pending', 'low'], ['Cancelled', 'no']];
    return `<div class="ad-tbl-wrap"><table class="ad-tbl">
      <thead><tr><th>Order</th><th>Customer</th><th>Item</th><th>Total</th><th>Payment</th><th>Date</th><th>Status</th></tr></thead>
      <tbody>${N.map((n, i) => {
      const p = AD.items[(i * 3) % (AD.items.length || 1)] || {}, q = (i % 3) + 1, s = S[i % S.length];
      return `<tr><td><b>#FC${48210 + i}</b></td><td>${n}</td>
        <td><div class="ad-tp"><img src="${esc(p.thumbnail)}" alt=""><div><b>${esc(p.name || '—')}</b><small>Qty ${q}</small></div></div></td>
        <td><b>${money((p.price || 0) * q)}</b></td><td><span class="ad-badge info">COD</span></td>
        <td>Feb ${10 + i}, 2026</td><td><span class="ad-badge ${s[1]}">${s[0]}</span></td></tr>`;
    }).join('')}</tbody></table></div>
    <p style="margin-top:14px;font-size:13px;color:var(--muted)">Demo order data — not persisted.</p>`;
  }

  const adContacts = () => store.get('fc_contacts', []);
  function vCustomers() {
    const list = adContacts();
    const nNew = list.filter(c => (c.status || 'new') === 'new').length;
    const nRep = list.filter(c => c.status === 'replied').length;
    return `<div class="ad-stats" style="grid-template-columns:repeat(3,1fr)">
      <div class="ad-stat"><span class="ad-stat-ic" style="background:#e8eefb;color:#1e3a8a">${AI.cust}</span>
        <b>${list.length}</b><span>Total Enquiries</span></div>
      <div class="ad-stat"><span class="ad-stat-ic" style="background:#fff5e5;color:#b26a00">${AI.bell}</span>
        <b>${nNew}</b><span>New / Unread</span></div>
      <div class="ad-stat"><span class="ad-stat-ic" style="background:#eaf6ea;color:#2f7d33">${AI.check}</span>
        <b>${nRep}</b><span>Replied</span></div></div>

    <div class="ad-toolbar">
      <input type="text" id="cuQ" placeholder="Search by name, email, phone or subject...">
      <select id="cuStatus"><option value="">All Status</option><option value="new">New</option><option value="replied">Replied</option></select>
      ${list.length ? `<button class="btn btn-outline" id="cuClear">${AI.trash} Clear All</button>` : ''}
    </div>

    <div class="ad-tbl-wrap"><table class="ad-tbl">
      <thead><tr><th>Customer</th><th>Contact</th><th>Subject</th><th>Message</th><th>Received</th><th>Status</th><th style="text-align:right">Actions</th></tr></thead>
      <tbody id="cuBody">${list.length ? list.map(c => {
      const s = c.status || 'new';
      return `<tr data-s="${esc((c.name + ' ' + c.email + ' ' + (c.phone || '') + ' ' + (c.subject || '')).toLowerCase())}" data-st="${s}">
        <td><div class="ad-tp"><span class="ad-avatar">${initials(c.name)}</span>
          <div><b>${esc(c.name)}</b><small>#${esc(c.id)}</small></div></div></td>
        <td><a href="mailto:${esc(c.email)}" style="color:var(--primary)">${esc(c.email)}</a>
          ${c.phone ? `<br><small style="color:var(--muted)">${esc(c.phone)}</small>` : ''}</td>
        <td>${esc(c.subject || 'General Enquiry')}</td>
        <td style="max-width:260px"><span style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.message)}</span></td>
        <td>${timeAgo(c.time)}</td>
        <td><span class="ad-badge ${s === 'replied' ? 'ok' : 'low'}">${s}</span></td>
        <td><div class="ad-row-act" style="justify-content:flex-end">
          <button data-cuv="${esc(c.id)}" title="View message">${AI.eye}</button>
          <button data-cuok="${esc(c.id)}" title="Mark replied">${AI.check}</button>
          <button class="del" data-cudel="${esc(c.id)}" title="Delete">${AI.trash}</button>
        </div></td></tr>`; }).join('')
        : `<tr><td colspan="7"><div class="ad-empty">${AI.cust}<h4>No enquiries yet</h4>
           <p>Messages submitted through the website contact form will appear here.</p>
           <a class="btn btn-outline btn-sm" href="contact.html" target="_blank" style="margin-top:14px">Open Contact Page</a></div></td></tr>`}
      </tbody></table></div>`;
  }

  function vReviews() {
    const st = revStat(), r = (DB.reviews || []).slice().sort((a, b) => new Date(b.time) - new Date(a.time));
    const cnt = k => r.filter(x => (st[x.id] || 'approved') === k).length;
    return `<div class="ad-stats" style="grid-template-columns:repeat(3,1fr)">
      <div class="ad-stat"><span class="ad-stat-ic" style="background:#eaf6ea;color:#2f7d33">${AI.check}</span><b>${cnt('approved')}</b><span>Approved</span></div>
      <div class="ad-stat"><span class="ad-stat-ic" style="background:#fff5e5;color:#b26a00">${AI.rev}</span><b>${cnt('pending')}</b><span>Pending</span></div>
      <div class="ad-stat"><span class="ad-stat-ic" style="background:#fdecea;color:#c62828">${AI.close}</span><b>${cnt('rejected')}</b><span>Rejected</span></div></div>
    <div class="ad-tbl-wrap"><table class="ad-tbl">
      <thead><tr><th>Reviewer</th><th>Product</th><th>Rating</th><th>Review</th><th>Status</th><th>Date</th><th style="text-align:right">Actions</th></tr></thead>
      <tbody>${r.length ? r.map(x => { const s = st[x.id] || 'approved';
      return `<tr><td><div class="ad-tp"><span class="ad-avatar">${initials(x.name)}</span><div><b>${esc(x.name)}</b><small>${esc(x.email)}</small></div></div></td>
        <td>${esc(x.product_name)}</td><td><span style="color:var(--accent);letter-spacing:1px">${'★'.repeat(x.rating)}</span></td>
        <td style="max-width:280px">${esc(String(x.description).slice(0, 90))}…</td>
        <td><span class="ad-badge ${s === 'approved' ? 'ok' : s === 'pending' ? 'low' : 'no'}">${s}</span></td>
        <td>${timeAgo(x.time)}</td>
        <td><div class="ad-row-act" style="justify-content:flex-end">
          <button data-rok="${esc(x.id)}" title="Approve">${AI.check}</button>
          <button data-rno="${esc(x.id)}" title="Reject">${AI.close}</button>
          <button class="del" data-rdel="${esc(x.id)}" title="Delete">${AI.trash}</button></div></td></tr>`; }).join('')
        : `<tr><td colspan="7"><div class="ad-empty">${AI.rev}<h4>No reviews yet</h4></div></td></tr>`}
      </tbody></table></div>`;
  }

  function vCoupons() {
    const l = adCoups();
    return `<div class="ad-toolbar"><button class="btn btn-primary" id="kAdd">${AI.plus} Add Coupon</button></div>
    ${l.length ? `<div class="ad-grid-3">${l.map((c, i) => `<div class="ad-card" style="margin:0">
      <div class="ad-card-head" style="margin-bottom:10px">
        <h3 style="font-family:Poppins;letter-spacing:2px;color:var(--primary)">${esc(c.code)}</h3>
        <span class="ad-badge ${c.active !== false ? 'ok' : 'no'}">${c.active !== false ? 'Active' : 'Disabled'}</span></div>
      <p style="font-size:13.5px;margin-bottom:14px">${esc(c.label)}</p>
      <div class="ad-rows"><div><span>Type</span><span>${esc(c.type)}</span></div>
      <div><span>Value</span><span>${c.value}${c.type === 'percent' ? '%' : ''}</span></div>
      <div><span>Used</span><span>${c.used || 0} times</span></div></div>
      <div class="ad-row-act" style="margin-top:14px"><button data-ked="${i}">${AI.edit}</button><button class="del" data-kdel="${i}">${AI.trash}</button></div>
      </div>`).join('')}</div>` : `<div class="ad-card"><div class="ad-empty">${AI.coup}<h4>No coupons yet</h4></div></div>`}`;
  }

  function vMedia() {
    const extra = store.get(AD.MKEY, []), hid = store.get('fc_admin_media_hidden', []), imgs = [], seen = {};
    extra.forEach(u => imgs.push({ u: u, n: 'Uploaded' }));
    AD.items.forEach(p => { imgs.push({ u: p.thumbnail, n: p.name }); (p.gallery || []).forEach(g => imgs.push({ u: g, n: p.name })); });
    const uniq = imgs.filter(i => i.u && !seen[i.u] && hid.indexOf(i.u) < 0 && (seen[i.u] = 1));
    return `<div class="ad-card"><div class="ad-card-head"><h3>Upload Image URL</h3><span class="ad-badge info">${uniq.length} images</span></div>
      <form id="mForm" class="ad-toolbar" style="margin:0"><input type="url" id="mUrl" placeholder="https://example.com/image.jpg">
      <button type="submit" class="btn btn-primary">${AI.plus} Add Image</button></form><div class="ad-prev" id="mPrev"></div></div>
    <div class="ad-card"><div class="ad-card-head"><h3>Image Gallery</h3></div>
      <div class="ad-media">${uniq.map(i => `<figure><img src="${esc(i.u)}" alt="" loading="lazy">
        <div class="ad-media-act"><button data-mv="${esc(i.u)}">${AI.eye}</button><button class="del" data-mdel="${esc(i.u)}">${AI.trash}</button></div>
        <figcaption>${esc(i.n)}</figcaption></figure>`).join('')}</div></div>`;
  }

  function vSettings() {
    const s = adSet();
    return `<div class="ad-card" style="max-width:820px"><div class="ad-card-head"><h3>Store Settings</h3></div>
      <form id="setForm"><div class="ad-fgrid">
        <div class="form-field sp2"><label>Store Name</label><input id="stName" value="${esc(s.name)}"></div>
        <div class="form-field"><label>Theme Colour</label><input type="color" id="stColor" value="${esc(s.color)}" style="height:48px;padding:5px"></div>
        <div class="form-field"><label>Store Email</label><input type="email" id="stEmail" value="${esc(s.email)}"></div>
        <div class="form-field"><label>Store Phone</label><input id="stPhone" value="${esc(s.phone)}"></div>
        <div class="form-field"><label>Logo URL</label><input id="stLogo" value="${esc(s.logo)}" placeholder="https://..."></div>
        <div class="form-field sp3"><label>Store Address</label><textarea id="stAddr">${esc(s.address)}</textarea></div>
      </div><div class="ad-modal-foot" style="justify-content:flex-start">
        <button type="submit" class="btn btn-primary">${AI.check} Save Settings</button>
        <button type="button" class="btn btn-outline" id="stReset">Reset to Default</button></div></form></div>`;
  }

  function vProfile() {
    const ses = store.get(AD.SES, {}), p = store.get(AD.PRKEY, { name: 'Admin User', email: 'admin@firecracker.shop', phone: '+91 98400 55123', role: 'Super Admin' });
    return `<div class="ad-grid-2">
      <div class="ad-card"><div class="ad-card-head"><h3>Profile Information</h3></div>
        <form id="prForm"><div class="ad-fgrid">
          <div class="form-field sp2"><label>Full Name</label><input id="prName" value="${esc(p.name)}"></div>
          <div class="form-field"><label>Role</label><input value="${esc(p.role)}" disabled></div>
          <div class="form-field"><label>Email</label><input type="email" id="prEmail" value="${esc(p.email)}"></div>
          <div class="form-field"><label>Phone</label><input id="prPhone" value="${esc(p.phone)}"></div>
        </div><div class="ad-modal-foot" style="justify-content:flex-start">
          <button type="submit" class="btn btn-primary">${AI.check} Save Profile</button></div></form></div>
      <div>
        <div class="ad-card" style="text-align:center">
          <span class="ad-avatar" style="width:76px;height:76px;font-size:28px;border-radius:20px;margin:0 auto 14px">${(p.name || 'A')[0]}</span>
          <h3 style="font-size:18px">${esc(p.name)}</h3>
          <p style="font-size:13px;color:var(--muted);margin-bottom:14px">${esc(p.role)}</p>
          <div class="ad-rows" style="text-align:left">
            <div><span>Username</span><span>${esc(ses.user || 'admin')}</span></div>
            <div><span>Email</span><span>${esc(p.email)}</span></div>
            <div><span>Last login</span><span>${ses.at ? new Date(ses.at).toLocaleString('en-IN') : '—'}</span></div>
          </div></div>
        <div class="ad-card"><div class="ad-card-head"><h3>Change Password</h3><span class="ad-badge info">Demo</span></div>
          <form id="pwForm"><div class="ad-fgrid" style="grid-template-columns:1fr">
            <div class="form-field"><label>Current Password</label><input type="password" id="pwOld" placeholder="••••••••"></div>
            <div class="form-field"><label>New Password</label><input type="password" id="pwNew" placeholder="••••••••"></div>
            <div class="form-field"><label>Confirm Password</label><input type="password" id="pwC" placeholder="••••••••"></div>
          </div><div class="ad-modal-foot" style="justify-content:flex-start">
            <button type="submit" class="btn btn-dark">Update Password</button></div></form></div>
        <button class="btn btn-outline btn-block" id="prOut">${AI.out} Logout</button>
      </div></div>`;
  }

  /* ---------- FORMS ---------- */
  function pForm(slug) {
    const p = slug ? AD.items.find(x => x.slug === slug) : null;
    const g = k => p ? (p[k] == null ? '' : p[k]) : '';
    const spec = p && p.specifications ? Object.keys(p.specifications).map(k => k + ': ' + p.specifications[k]).join('\n') : '';
    adModal(p ? 'Edit Product' : 'Add New Product', p ? esc(p.name) : 'Fill in the details below.',
      `<form id="pForm"><div class="ad-fgrid">
        <div class="form-field sp2"><label>Product Name <span>*</span></label><input id="fName" value="${esc(g('name'))}"><span class="ad-err-msg">Required</span></div>
        <div class="form-field"><label>Slug</label><input id="fSlug" value="${esc(g('slug'))}" placeholder="auto"></div>
        <div class="form-field"><label>SKU <span>*</span></label><input id="fSku" value="${esc(g('sku'))}"><span class="ad-err-msg">Required</span></div>
        <div class="form-field"><label>Category</label><select id="fCat">${(DB.categories || []).map(c => `<option ${g('category') === c.name ? 'selected' : ''}>${c.name}</option>`).join('')}</select></div>
        <div class="form-field"><label>Subcategory</label><input id="fSub" value="${esc(g('subcategory'))}"></div>
        <div class="form-field"><label>Brand</label><select id="fBrand">${(DB.brands || []).map(b => `<option ${g('brand') === b ? 'selected' : ''}>${b}</option>`).join('')}</select></div>
        <div class="form-field"><label>Price (₹) <span>*</span></label><input type="number" id="fPrice" value="${g('price')}" min="0"><span class="ad-err-msg">Required</span></div>
        <div class="form-field"><label>Old Price (₹)</label><input type="number" id="fOld" value="${g('old_price')}" min="0"></div>
        <div class="form-field"><label>Stock <span>*</span></label><input type="number" id="fStock" value="${g('stock')}" min="0"><span class="ad-err-msg">Required</span></div>
        <div class="form-field"><label>Availability</label><select id="fAv"><option ${g('availability') === 'In Stock' ? 'selected' : ''}>In Stock</option><option ${g('availability') === 'Out Of Stock' ? 'selected' : ''}>Out Of Stock</option></select></div>
        <div class="form-field"><label>Weight</label><input id="fW" value="${esc(g('weight'))}"></div>
        <div class="form-field"><label>Packing</label><input id="fPk" value="${esc(g('packing'))}"></div>
        <div class="form-field"><label>Quantity</label><input id="fQ" value="${esc(g('quantity'))}"></div>
        <div class="form-field"><label>Fire Level</label><input id="fFire" value="${esc(g('fire_level'))}"></div>
        <div class="form-field"><label>Safety Distance</label><input id="fSafe" value="${esc(g('safety_distance'))}"></div>
        <div class="ad-sec-label">Content</div>
        <div class="form-field sp3"><label>Short Description <span>*</span></label><input id="fShort" value="${esc(g('short_description'))}"><span class="ad-err-msg">Required</span></div>
        <div class="form-field sp3"><label>Full Description</label><textarea id="fDesc">${esc(g('description'))}</textarea></div>
        <div class="form-field sp3"><label>Tags (comma separated)</label><input id="fTags" value="${p && p.tags ? esc(p.tags.join(', ')) : ''}"></div>
        <div class="form-field sp3"><label>Specifications (Key: Value per line)</label><textarea id="fSpec">${esc(spec)}</textarea></div>
        <div class="ad-sec-label">Media</div>
        <div class="form-field sp3"><label>Thumbnail URL <span>*</span></label><input id="fThumb" value="${esc(g('thumbnail'))}"><span class="ad-err-msg">Required</span></div>
        <div class="form-field sp3"><label>Gallery URLs (one per line)</label><textarea id="fGal">${p && p.gallery ? esc(p.gallery.join('\n')) : ''}</textarea><div class="ad-prev" id="fPrev"></div></div>
        <div class="ad-sec-label">Flags</div>
        <div class="ad-checks">
          <label><input type="checkbox" id="fFeat" ${p && p.featured ? 'checked' : ''}> Featured</label>
          <label><input type="checkbox" id="fBest" ${p && p.best_seller ? 'checked' : ''}> Best Seller</label>
          <label><input type="checkbox" id="fNew" ${p && p.new_arrival ? 'checked' : ''}> New Arrival</label>
          <label><input type="checkbox" id="fOffer" ${p && p.offer ? 'checked' : ''}> On Offer</label></div>
      </div><div class="ad-modal-foot">
        <button type="button" class="btn btn-outline" id="fCancel">Cancel</button>
        <button type="submit" class="btn btn-primary">${AI.check} ${p ? 'Update' : 'Create'} Product</button></div></form>`);

    const pv = () => {
      const u = [el('fThumb').value].concat(el('fGal').value.split('\n')).map(s => s.trim()).filter(Boolean);
      el('fPrev').innerHTML = u.slice(0, 8).map(x => `<img src="${esc(x)}" onerror="this.style.opacity=.2">`).join('');
    };
    el('fThumb').oninput = pv; el('fGal').oninput = pv; pv();
    el('fName').onblur = () => { if (!el('fSlug').value.trim()) el('fSlug').value = slugify(el('fName').value); };
    el('fCancel').onclick = closeModal;
    el('pForm').onsubmit = e => {
      e.preventDefault();
      let ok = true;
      ['fName', 'fSku', 'fPrice', 'fStock', 'fShort', 'fThumb'].forEach(id => {
        const bad = !String(el(id).value).trim();
        el(id).closest('.form-field').classList.toggle('bad', bad);
        if (bad) ok = false;
      });
      if (!ok) return toast('Please fill in all required fields');
      const price = +el('fPrice').value || 0, old = +el('fOld').value || 0, stock = +el('fStock').value || 0;
      const specs = {};
      el('fSpec').value.split('\n').forEach(l => { const i = l.indexOf(':'); if (i > 0) specs[l.slice(0, i).trim()] = l.slice(i + 1).trim(); });
      const d = {
        id: p ? p.id : (Math.max(0, ...AD.items.map(x => x.id)) + 1),
        slug: slugify(el('fSlug').value || el('fName').value), sku: el('fSku').value.trim(), name: el('fName').value.trim(),
        short_description: el('fShort').value.trim(), description: el('fDesc').value.trim(),
        category: el('fCat').value, subcategory: el('fSub').value.trim(), brand: el('fBrand').value,
        price: price, old_price: old, discount: old > price ? Math.round((1 - price / old) * 100) : 0,
        stock: stock, availability: stock ? el('fAv').value : 'Out Of Stock',
        rating: p ? p.rating : 5, review_count: p ? p.review_count : 0,
        featured: el('fFeat').checked, best_seller: el('fBest').checked,
        new_arrival: el('fNew').checked, offer: el('fOffer').checked,
        thumbnail: el('fThumb').value.trim(),
        gallery: el('fGal').value.split('\n').map(s => s.trim()).filter(Boolean),
        specifications: specs, tags: el('fTags').value.split(',').map(s => s.trim()).filter(Boolean),
        weight: el('fW').value.trim(), packing: el('fPk').value.trim(), quantity: el('fQ').value.trim(),
        fire_level: el('fFire').value.trim(), safety_distance: el('fSafe').value.trim(),
        shipping: p ? p.shipping : 'Dispatched in 24 hours.', return_policy: p ? p.return_policy : '7-day replacement.'
      };
      if (!d.gallery.length) d.gallery = [d.thumbnail];
      delete d.id; // server assigns/keeps the id
      const btn = el('pForm').querySelector('button[type="submit"]');
      const btnLabel = AI.check + ' ' + (p ? 'Update' : 'Create') + ' Product';
      if (btn) { btn.disabled = true; btn.innerHTML = p ? 'Updating…' : 'Creating…'; }
      const req = p ? apiUpdateProduct(p.id, d) : apiCreateProduct(d);
      req.then(res => {
        const saved = res.product;
        if (p) AD.items[AD.items.findIndex(x => x.slug === slug)] = saved; else AD.items.unshift(saved);
        DB.products = AD.items;
        closeModal(); adRender(); toast(p ? 'Product updated' : 'Product created');
      }).catch(err => {
        if (btn) { btn.disabled = false; btn.innerHTML = btnLabel; }
        toast('Save failed: ' + err.message);
      });
    };
  }

  function pPreview(slug) {
    const p = AD.items.find(x => x.slug === slug); if (!p) return;
    adModal('Product Preview', esc(p.sku) + ' · ' + esc(p.category), `<div class="ad-pv">
      <div><img src="${esc(p.thumbnail)}" alt=""><div class="ad-prev">${(p.gallery || []).slice(0, 4).map(u => `<img src="${esc(u)}">`).join('')}</div></div>
      <div><h3 style="font-size:22px;margin-bottom:8px">${esc(p.name)}</h3>
        <p style="margin-bottom:16px">${esc(p.short_description)}</p>
        <div class="ad-rows">
          <div><span>Price</span><span>${money(p.price)}</span></div>
          <div><span>Brand</span><span>${esc(p.brand)}</span></div>
          <div><span>Stock</span><span>${p.stock} units</span></div>
          <div><span>Availability</span><span>${esc(p.availability)}</span></div>
          <div><span>Packing</span><span>${esc(p.packing) || '—'}</span></div>
          <div><span>Fire Level</span><span>${esc(p.fire_level) || '—'}</span></div></div>
        <div class="ad-modal-foot" style="justify-content:flex-start">
          <a class="btn btn-outline" href="${productUrl(p.slug)}" target="_blank">${AI.ext} View on store</a>
          <button class="btn btn-primary" id="pvEd">${AI.edit} Edit</button></div></div></div>`);
    el('pvEd').onclick = () => { closeModal(); setTimeout(() => pForm(slug), 200); };
  }

  function pDelete(slug) {
    const p = AD.items.find(x => x.slug === slug); if (!p) return;
    adModal('Delete Product', 'This action cannot be undone.',
      `<div style="display:flex;gap:16px;align-items:center;background:#fdecea;border:1px solid #f6c7c4;border-radius:10px;padding:18px">
        <img src="${esc(p.thumbnail)}" style="width:60px;height:60px;border-radius:9px;object-fit:cover" alt="">
        <div><b>${esc(p.name)}</b><br><small style="color:var(--muted)">${esc(p.sku)} · ${money(p.price)}</small></div></div>
      <div class="ad-modal-foot"><button class="btn btn-outline" id="dNo">Cancel</button>
      <button class="btn btn-primary" id="dYes">${AI.trash} Delete</button></div>`);
    el('dNo').onclick = closeModal;
    el('dYes').onclick = () => {
      const btn = el('dYes'); const label = btn.innerHTML;
      btn.disabled = true; btn.innerHTML = 'Deleting…';
      apiDeleteProduct(p.id).then(() => {
        AD.items = AD.items.filter(x => x.slug !== slug);
        DB.products = AD.items;
        closeModal(); adRender(); toast('Product deleted');
      }).catch(err => {
        btn.disabled = false; btn.innerHTML = label;
        toast('Delete failed: ' + err.message);
      });
    };
  }

  function cForm(i) {
    const cats = adCats(), c = i != null ? cats[i] : null;
    adModal(c ? 'Edit Category' : 'Add Category', c ? esc(c.name) : 'Create a new category.',
      `<form id="cForm"><div class="ad-fgrid">
        <div class="form-field sp2"><label>Name <span>*</span></label><input id="cName" value="${c ? esc(c.name) : ''}"><span class="ad-err-msg">Required</span></div>
        <div class="form-field"><label>Slug</label><input id="cSlug" value="${c ? esc(c.slug) : ''}" placeholder="auto"></div>
        <div class="form-field sp3"><label>Short Note</label><input id="cNote" value="${c ? esc(c.note) : ''}"></div>
        <div class="form-field sp3"><label>Image URL</label><input id="cImg" value="${c ? esc(c.image) : ''}"><div class="ad-prev" id="cPrev"></div></div>
      </div><div class="ad-modal-foot"><button type="button" class="btn btn-outline" id="cCancel">Cancel</button>
      <button type="submit" class="btn btn-primary">${AI.check} ${c ? 'Update' : 'Create'}</button></div></form>`);
    const pv = () => el('cPrev').innerHTML = el('cImg').value.trim() ? `<img src="${esc(el('cImg').value.trim())}">` : '';
    el('cImg').oninput = pv; pv(); el('cCancel').onclick = closeModal;
    el('cForm').onsubmit = e => {
      e.preventDefault();
      const nm = el('cName').value.trim();
      el('cName').closest('.form-field').classList.toggle('bad', !nm);
      if (!nm) return toast('Category name is required');
      const rec = { name: nm, slug: slugify(el('cSlug').value || nm), note: el('cNote').value.trim(), image: el('cImg').value.trim() };
      const list = adCats().slice();
      if (c) list[i] = rec; else list.push(rec);
      store.set(AD.CKEY, list); DB.categories = list;
      closeModal(); adRender(); toast(c ? 'Category updated' : 'Category created');
    };
  }

  function kForm(i) {
    const l = adCoups(), c = i != null ? l[i] : null;
    adModal(c ? 'Edit Coupon' : 'Add Coupon', 'Discount codes for checkout.',
      `<form id="kForm"><div class="ad-fgrid">
        <div class="form-field"><label>Code <span>*</span></label><input id="kCode" value="${c ? esc(c.code) : ''}" style="text-transform:uppercase"><span class="ad-err-msg">Required</span></div>
        <div class="form-field"><label>Type</label><select id="kType"><option value="percent" ${c && c.type === 'percent' ? 'selected' : ''}>Percent (%)</option><option value="fixed" ${c && c.type === 'fixed' ? 'selected' : ''}>Fixed (₹)</option></select></div>
        <div class="form-field"><label>Value <span>*</span></label><input type="number" id="kVal" value="${c ? c.value : ''}" min="1"><span class="ad-err-msg">Required</span></div>
        <div class="form-field sp3"><label>Label</label><input id="kLbl" value="${c ? esc(c.label) : ''}"></div>
        <div class="ad-checks"><label><input type="checkbox" id="kAct" ${!c || c.active !== false ? 'checked' : ''}> Active</label></div>
      </div><div class="ad-modal-foot"><button type="button" class="btn btn-outline" id="kCancel">Cancel</button>
      <button type="submit" class="btn btn-primary">${AI.check} ${c ? 'Update' : 'Create'}</button></div></form>`);
    el('kCancel').onclick = closeModal;
    el('kForm').onsubmit = e => {
      e.preventDefault();
      const code = el('kCode').value.trim().toUpperCase(), val = +el('kVal').value;
      el('kCode').closest('.form-field').classList.toggle('bad', !code);
      el('kVal').closest('.form-field').classList.toggle('bad', !val);
      if (!code || !val) return toast('Please fill in all required fields');
      const arr = adCoups().slice();
      const rec = { code, type: el('kType').value, value: val, label: el('kLbl').value.trim() || (val + '% off'), active: el('kAct').checked, used: c ? c.used : 0 };
      if (c) arr[i] = rec; else arr.push(rec);
      store.set(AD.KKEY, arr); closeModal(); adRender(); toast(c ? 'Coupon updated' : 'Coupon created');
    };
  }

  /* ---------- RENDER + BIND ---------- */
  function adRender() {
    const body = el('adBody'); if (!body) return;
    const map = { dashboard: vDashboard, products: vProducts, categories: vCategories, orders: vOrders,
      customers: vCustomers, reviews: vReviews, coupons: vCoupons, media: vMedia, settings: vSettings, profile: vProfile };
    try { body.innerHTML = (map[AD.view] || vDashboard)() || ''; }
    catch (err) {
      console.error('[Admin]', err);
      body.innerHTML = `<div class="ad-card"><div class="ad-empty"><h4>Could not render “${AD.view}”</h4><p>${esc(err.message)}</p></div></div>`;
    }
    try { adBind(); } catch (e) { console.error('[Admin bind]', e); }
  }

  function adBind() {
    const on = (id, ev, fn) => { const e = el(id); if (e) e.addEventListener(ev, fn); };
    on('qaAdd', 'click', () => pForm(null));
    // products
    on('pQ', 'input', e => { AD.q = e.target.value.trim().toLowerCase(); AD.page = 1; adRender(); const f = el('pQ'); if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); } });
    on('pCat', 'change', e => { AD.cat = e.target.value; AD.page = 1; adRender(); });
    on('pAv', 'change', e => { AD.avail = e.target.value; AD.page = 1; adRender(); });
    on('pSort', 'change', e => { AD.sort = e.target.value; adRender(); });
    on('pClear', 'click', () => { AD.q = AD.cat = AD.avail = ''; AD.sort = 'newest'; AD.page = 1; adRender(); });
    on('pAdd', 'click', () => pForm(null));
    document.querySelectorAll('[data-pg]').forEach(b => b.onclick = () => { AD.page = +b.dataset.pg; adRender(); });
    document.querySelectorAll('[data-ed]').forEach(b => b.onclick = () => pForm(b.dataset.ed));
    document.querySelectorAll('[data-pv]').forEach(b => b.onclick = () => pPreview(b.dataset.pv));
    document.querySelectorAll('[data-del]').forEach(b => b.onclick = () => pDelete(b.dataset.del));
    // categories
    on('cAdd', 'click', () => cForm(null));
    document.querySelectorAll('[data-ced]').forEach(b => b.onclick = () => cForm(+b.dataset.ced));
    document.querySelectorAll('[data-cdel]').forEach(b => b.onclick = () => {
      const cats = adCats().slice(), c = cats[+b.dataset.cdel];
      adModal('Delete Category', 'Products are not affected.',
        `<p style="font-size:14px">Remove <b>${esc(c.name)}</b>?</p><div class="ad-modal-foot">
        <button class="btn btn-outline" id="cdNo">Cancel</button><button class="btn btn-primary" id="cdYes">${AI.trash} Delete</button></div>`);
      el('cdNo').onclick = closeModal;
      el('cdYes').onclick = () => { cats.splice(+b.dataset.cdel, 1); store.set(AD.CKEY, cats); DB.categories = cats; closeModal(); adRender(); toast('Category deleted'); };
    });
    /* ---- customers / contact enquiries ---- */
    const cuFilter = () => {
      const q = (el('cuQ') ? el('cuQ').value : '').trim().toLowerCase();
      const st = el('cuStatus') ? el('cuStatus').value : '';
      document.querySelectorAll('#cuBody tr[data-s]').forEach(r => {
        const okQ = !q || r.dataset.s.indexOf(q) > -1;
        const okS = !st || r.dataset.st === st;
        r.style.display = (okQ && okS) ? '' : 'none';
      });
    };
    on('cuQ', 'input', cuFilter);
    on('cuStatus', 'change', cuFilter);

    const saveContacts = a => store.set('fc_contacts', a);
    document.querySelectorAll('[data-cuv]').forEach(b => b.onclick = () => {
      const c = adContacts().find(x => x.id === b.dataset.cuv); if (!c) return;
      adModal(esc(c.subject || 'Enquiry'), 'Received ' + timeAgo(c.time) + ' · #' + esc(c.id), `
        <div class="ad-rows" style="margin-bottom:18px">
          <div><span>Name</span><span>${esc(c.name)}</span></div>
          <div><span>Email</span><span><a href="mailto:${esc(c.email)}" style="color:var(--primary)">${esc(c.email)}</a></span></div>
          ${c.phone ? `<div><span>Phone</span><span>${esc(c.phone)}</span></div>` : ''}
          <div><span>Subject</span><span>${esc(c.subject || '—')}</span></div>
          <div><span>Status</span><span>${esc(c.status || 'new')}</span></div>
        </div>
        <h4 style="font-size:13px;letter-spacing:1.4px;text-transform:uppercase;color:var(--muted);margin-bottom:8px">Message</h4>
        <div style="background:#faf7f1;border-left:3px solid var(--primary);border-radius:8px;padding:16px 18px;
          font-size:14.5px;line-height:1.8;white-space:pre-wrap">${esc(c.message)}</div>
        <div class="ad-modal-foot">
          <button class="btn btn-outline" id="cvClose">Close</button>
          <a class="btn btn-dark" href="mailto:${esc(c.email)}?subject=Re: ${encodeURIComponent(c.subject || 'Your enquiry')}">Reply by Email</a>
          <button class="btn btn-primary" id="cvOk">${AI.check} Mark Replied</button>
        </div>`);
      el('cvClose').onclick = closeModal;
      el('cvOk').onclick = () => {
        const a = adContacts(); const i = a.findIndex(x => x.id === c.id);
        if (i > -1) { a[i].status = 'replied'; saveContacts(a); }
        closeModal(); adRender(); toast('Marked as replied');
      };
    });
    document.querySelectorAll('[data-cuok]').forEach(b => b.onclick = () => {
      const a = adContacts(); const i = a.findIndex(x => x.id === b.dataset.cuok);
      if (i > -1) { a[i].status = a[i].status === 'replied' ? 'new' : 'replied'; saveContacts(a); }
      adRender(); toast('Status updated');
    });
    document.querySelectorAll('[data-cudel]').forEach(b => b.onclick = () => {
      saveContacts(adContacts().filter(x => x.id !== b.dataset.cudel));
      adRender(); toast('Enquiry deleted');
    });
    on('cuClear', 'click', () => {
      adModal('Clear All Enquiries', 'This cannot be undone.',
        `<p style="font-size:14px">Delete all <b>${adContacts().length}</b> contact enquiries?</p>
         <div class="ad-modal-foot"><button class="btn btn-outline" id="ccNo">Cancel</button>
         <button class="btn btn-primary" id="ccYes">${AI.trash} Delete All</button></div>`);
      el('ccNo').onclick = closeModal;
      el('ccYes').onclick = () => { saveContacts([]); closeModal(); adRender(); toast('All enquiries cleared'); };
    });
    // reviews
    const setRev = (id, s) => { const m = revStat(); m[id] = s; store.set(AD.RKEY, m); adRender(); toast('Review ' + s); };
    document.querySelectorAll('[data-rok]').forEach(b => b.onclick = () => setRev(b.dataset.rok, 'approved'));
    document.querySelectorAll('[data-rno]').forEach(b => b.onclick = () => setRev(b.dataset.rno, 'rejected'));
    document.querySelectorAll('[data-rdel]').forEach(b => b.onclick = () => {
      DB.reviews = DB.reviews.filter(x => x.id !== b.dataset.rdel);
      store.set(REVIEW_KEY, store.get(REVIEW_KEY, []).filter(x => x.id !== b.dataset.rdel));
      adRender(); toast('Review deleted');
    });
    // coupons
    on('kAdd', 'click', () => kForm(null));
    document.querySelectorAll('[data-ked]').forEach(b => b.onclick = () => kForm(+b.dataset.ked));
    document.querySelectorAll('[data-kdel]').forEach(b => b.onclick = () => {
      const arr = adCoups().slice();
      adModal('Delete Coupon', 'This cannot be undone.',
        `<p style="font-size:14px">Delete <b>${esc(arr[+b.dataset.kdel].code)}</b>?</p><div class="ad-modal-foot">
        <button class="btn btn-outline" id="kdNo">Cancel</button><button class="btn btn-primary" id="kdYes">${AI.trash} Delete</button></div>`);
      el('kdNo').onclick = closeModal;
      el('kdYes').onclick = () => { arr.splice(+b.dataset.kdel, 1); store.set(AD.KKEY, arr); closeModal(); adRender(); toast('Coupon deleted'); };
    });
    // media
    on('mUrl', 'input', e => el('mPrev').innerHTML = e.target.value.trim() ? `<img src="${esc(e.target.value.trim())}" onerror="this.style.opacity=.2">` : '');
    on('mForm', 'submit', e => {
      e.preventDefault();
      const u = el('mUrl').value.trim(); if (!u) return toast('Please enter an image URL');
      const a = store.get(AD.MKEY, []); a.unshift(u); store.set(AD.MKEY, a); adRender(); toast('Image added');
    });
    document.querySelectorAll('[data-mdel]').forEach(b => b.onclick = () => {
      const u = b.dataset.mdel;
      store.set(AD.MKEY, store.get(AD.MKEY, []).filter(x => x !== u));
      const h = store.get('fc_admin_media_hidden', []); if (h.indexOf(u) < 0) h.push(u);
      store.set('fc_admin_media_hidden', h); adRender(); toast('Image removed');
    });
    document.querySelectorAll('[data-mv]').forEach(b => b.onclick = () =>
      adModal('Image Preview', '', `<img src="${esc(b.dataset.mv)}" style="width:100%;border-radius:10px">`));
    // settings
    on('setForm', 'submit', e => {
      e.preventDefault();
      store.set(AD.SKEY, { name: el('stName').value.trim(), email: el('stEmail').value.trim(), phone: el('stPhone').value.trim(),
        address: el('stAddr').value.trim(), logo: el('stLogo').value.trim(), color: el('stColor').value });
      document.documentElement.style.setProperty('--primary', el('stColor').value);
      toast('Settings saved');
    });
    on('stReset', 'click', () => { localStorage.removeItem(AD.SKEY); document.documentElement.style.removeProperty('--primary'); adRender(); toast('Settings reset'); });
    // profile
    on('prForm', 'submit', e => {
      e.preventDefault();
      store.set(AD.PRKEY, { name: el('prName').value.trim() || 'Admin User', email: el('prEmail').value.trim(),
        phone: el('prPhone').value.trim(), role: 'Super Admin' });
      toast('Profile updated'); setTimeout(() => location.reload(), 600);
    });
    on('pwForm', 'submit', e => {
      e.preventDefault();
      const o = el('pwOld').value, n = el('pwNew').value, c = el('pwC').value;
      if (!o || !n || !c) return toast('Please fill in all password fields');
      if (o !== AD.PASS) return toast('Current password is incorrect');
      if (n.length < 6) return toast('New password must be at least 6 characters');
      if (n !== c) return toast('New passwords do not match');
      toast('Password updated (demo only)'); el('pwForm').reset();
    });
    on('prOut', 'click', adLogout);
  }

  function initAdminPage() {
    const view = document.body.dataset.admin || 'dashboard';
    if (store.get(AD.TKEY, '') === 'dark') document.body.classList.add('ad-dark');
    if (!adLoggedIn()) { location.replace('admin.html'); return false; }
    AD.view = view;
    const u = new URLSearchParams(location.search);
    if (u.get('q')) AD.q = u.get('q').toLowerCase();
    adLoadItems();
    buildAdminShell(view);
    const b = el('adBody'); if (b) b.innerHTML = '<div class="ad-card"><div class="ad-empty"><p>Loading…</p></div></div>';
    return true;
  }

  /* ---------------- BOOT ---------------- */
  function boot() {
    /* admin login page */
    if (document.body.dataset.page === 'admin-login') {
      try { initAdminLogin(); } catch (e) { console.error('[Admin login]', e); }
      return;
    }
    /* any admin page */
    if (document.body.dataset.admin) {
      document.documentElement.classList.add('fc-ready');
      let ok = false;
      try { ok = initAdminPage(); } catch (e) {
        console.error('[Admin]', e);
        const r = el('adRoot');
        if (r) r.innerHTML = '<div style="max-width:620px;margin:70px auto;background:#fff;border:1px solid #ececec;'
          + 'border-radius:14px;padding:34px;font-family:sans-serif;text-align:center">'
          + '<h3 style="margin-bottom:10px">Admin failed to start</h3><p style="color:#666;font-size:14px">'
          + e.message + '</p><a href="admin.html" style="display:inline-block;margin-top:18px;background:#e53935;'
          + 'color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none">Back to Login</a></div>';
      }
      if (!ok) return;
      const done = () => { try { adLoadItems(); adRender(); } catch (e) { console.error('[Admin render]', e); } };
      loadData().then(done).catch(done);
      setTimeout(() => { if (el('adBody') && el('adBody').innerHTML.indexOf('Loading…') > -1) done(); }, 3000);
      return;
    }
    bootStore();
  }

  function bootStore() {
    const page = document.body.dataset.page;
    /* run FIRST so content can never stay invisible behind aos.css */
    swiperFallback();
    initAOS();
    /* safety: if data never arrives, still reveal everything */
    setTimeout(() => document.documentElement.classList.add('fc-ready'), 2500);

    const finish = () => {
      try { initFaq(); initFloating(); initSwipers(); initThree(); initGsap(); } catch (e) { console.error(e); }
      refreshAOS();
      document.documentElement.classList.add('fc-ready');
    };
    loadData().then(() => {
      try { buildHeader(); buildFooter(); syncBadges(); } catch (e) { console.error('[FireCracker] chrome:', e); }
      try {
        if (page === 'home') buildHome();
        if (page === 'shop') buildShop();
        if (page === 'detail') buildDetail();
        if (page === 'cart') renderCart();
        if (page === 'wishlist') renderWishlist();
        if (page === 'checkout') buildCheckout();
        if (page === 'thankyou') buildThanks();
        if (page === 'about') renderInto('#aboutProducts', DB.products.filter(p => p.featured).slice(0, 4));
      } catch (err) { console.error('[FireCracker] render error:', err); }
      finish();
    }).catch(err => {
      console.error('[FireCracker] data load failed:', err);
      try { buildHeader(); buildFooter(); } catch (e) { }
      try { dataError(); } catch (e) { }
      finish();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

/* ============================================================
   MAILER BACKEND — save as send-mail.php on your host, then set
   MAIL.ENDPOINT above to its URL. Keeps SMTP credentials private.
   Requires PHPMailer (composer require phpmailer/phpmailer).
   ------------------------------------------------------------
   <?php
   header('Access-Control-Allow-Origin: https://yourdomain.com');
   header('Access-Control-Allow-Headers: Content-Type');
   header('Content-Type: application/json');
   if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') exit;

   require 'vendor/autoload.php';
   use PHPMailer\PHPMailer\PHPMailer;

   $d = json_decode(file_get_contents('php://input'), true);
   if (!$d || empty($d['to']) || empty($d['subject'])) {
     http_response_code(400); exit(json_encode(['error' => 'Bad request']));
   }

   $m = new PHPMailer(true);
   try {
     $m->isSMTP();
     $m->Host       = 'smtp.gmail.com';
     $m->SMTPAuth   = true;
     $m->Username   = 'crewmatrix2026@gmail.com';
     $m->Password   = getenv('SMTP_PASS');   // store the app password as an env var
     $m->SMTPSecure = PHPMailer::ENCRYPTION_STARTTLS;
     $m->Port       = 587;

     $m->setFrom('crewmatrix2026@gmail.com', 'Fire Cracker');
     $m->addAddress($d['to']);
     if (!empty($d['replyTo'])) $m->addReplyTo($d['replyTo']);
     $m->isHTML(true);
     $m->Subject = $d['subject'];
     $m->Body    = $d['html'];
     $m->AltBody = strip_tags($d['html']);
     $m->send();
     echo json_encode(['ok' => true]);
   } catch (Exception $e) {
     http_response_code(500);
     echo json_encode(['error' => $m->ErrorInfo]);
   }
   ============================================================ */
