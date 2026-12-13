// CS Import – pure logic (no DOM, no network). Used by index.html and by tests in Node.
// Turns rows of a Shopify-style product CSV (the CS Workwear template) into productSet inputs.

(function (root) {
  'use strict';

  // Accept several spellings for each column (Shopify export, CS template, Dutch names).
  const COLS = {
    handle: ['Handle', 'URL handle'],
    title: ['Title', 'Titel'],
    body: ['Body (HTML)', 'Description', 'Beschrijving', 'Omschrijving'],
    vendor: ['Vendor', 'Merk', 'Brand'],
    type: ['Type', 'Product type', 'Producttype'],
    tags: ['Tags'],
    status: ['Status'],
    o1n: ['Option1 Name', 'Option1 name'], o1v: ['Option1 Value', 'Option1 value'],
    o2n: ['Option2 Name', 'Option2 name'], o2v: ['Option2 Value', 'Option2 value'],
    o3n: ['Option3 Name', 'Option3 name'], o3v: ['Option3 Value', 'Option3 value'],
    sku: ['Variant SKU', 'SKU'],
    grams: ['Variant Grams'],
    weight: ['Variant Weight', 'Weight'],
    weightUnit: ['Variant Weight Unit', 'Weight unit'],
    policy: ['Variant Inventory Policy'],
    price: ['Variant Price', 'Price', 'Prijs', 'Verkoopprijs'],
    compare: ['Variant Compare At Price', 'Compare-at price', 'Compare At Price', 'Doorstreepte prijs'],
    shipping: ['Variant Requires Shipping'],
    taxable: ['Variant Taxable'],
    barcode: ['Variant Barcode', 'Barcode', 'EAN'],
    imgSrc: ['Image Src', 'Product image URL', 'Afbeelding'],
    imgPos: ['Image Position', 'Image position'],
    imgAlt: ['Image Alt Text', 'Image alt text'],
    varImg: ['Variant Image', 'Variant image URL'],
    advice: ['Adviesprijs', 'Advice Price', 'Advice selling price', 'Adviesverkoopprijs'],
    purchase: ['Inkoopprijs', 'Purchase Price', 'Cost per item', 'Variant Cost'],
  };

  function colIndex(headers) {
    const norm = (s) => String(s || '').trim().toLowerCase();
    const map = {};
    const hs = headers.map(norm);
    for (const [key, names] of Object.entries(COLS)) {
      for (const n of names) {
        const i = hs.indexOf(norm(n));
        if (i >= 0) { map[key] = headers[i]; break; }
      }
    }
    return map;
  }

  const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
  function num(v) {
    let s = str(v).replace(/[€\s]/g, '');
    if (!s) return null;
    // "1.234,56" or "12,50" -> European format
    if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  const bool = (v, dflt) => {
    const s = str(v).toLowerCase();
    if (!s) return dflt;
    return ['true', 'ja', 'yes', '1', 'waar'].includes(s);
  };
  const round2 = (n) => Math.round(n * 100) / 100;
  const money = (n) => (n === null || n === undefined ? null : round2(n).toFixed(2));

  function slugify(s) {
    return str(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/&/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 200);
  }

  function supplierTag(supplier, date) {
    const d = date || new Date();
    const ym = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    return 'import-' + slugify(supplier).replace(/-/g, '') + '-' + ym;
  }

  // Pricing rules agreed with Sabri (all prices excl. VAT).
  const RULES = {
    file: { label: 'Prijzen zoals in het bestand' },
    advice90: { label: 'Adviesprijs −10% (adviesprijs als doorstreepte prijs)' },
    purchase2x90: { label: 'Inkoopprijs ×2 −10%' },
  };

  function applyPrice(rule, v) {
    // v: {price, compare, advice, purchase} as numbers or null
    if (rule === 'advice90') {
      const base = v.advice !== null ? v.advice : null;
      if (base === null) return { price: v.price, compare: v.compare, note: 'geen adviesprijs, prijs uit bestand gebruikt' };
      return { price: round2(base * 0.9), compare: round2(base) };
    }
    if (rule === 'purchase2x90') {
      if (v.purchase === null) return { price: v.price, compare: v.compare, note: 'geen inkoopprijs, prijs uit bestand gebruikt' };
      return { price: round2(v.purchase * 2 * 0.9), compare: v.compare };
    }
    return { price: v.price, compare: v.compare };
  }

  /**
   * rows: array of objects keyed by header. Returns {products, problems, columns}.
   * opts: {supplier, rule, importTag}
   */
  function buildProducts(headers, rows, opts) {
    const c = colIndex(headers);
    const g = (r, k) => (c[k] ? str(r[c[k]]) : '');
    const problems = [];
    const byHandle = new Map();
    let current = null;

    rows.forEach((r, idx) => {
      const line = idx + 2; // header is line 1
      const empty = Object.values(r).every((v) => str(v) === '');
      if (empty) return;
      let handle = g(r, 'handle');
      const title = g(r, 'title');
      if (!handle && title) handle = slugify(title);
      if (!handle && current) handle = current.handle; // continuation row without handle
      if (!handle) { problems.push({ line, level: 'fout', msg: 'Rij zonder Handle en zonder Titel, overgeslagen' }); return; }

      let p = byHandle.get(handle);
      if (!p) {
        p = {
          handle, title: '', body: '', vendor: '', type: '', tags: [], status: 'DRAFT',
          optionNames: [], variants: [], images: [], line,
        };
        byHandle.set(handle, p);
      }
      current = p;
      if (title && !p.title) p.title = title;
      if (g(r, 'body') && !p.body) p.body = g(r, 'body');
      if (g(r, 'vendor') && !p.vendor) p.vendor = g(r, 'vendor');
      if (g(r, 'type') && !p.type) p.type = g(r, 'type');
      if (g(r, 'tags')) g(r, 'tags').split(',').map(str).filter(Boolean).forEach((t) => { if (!p.tags.includes(t)) p.tags.push(t); });
      ['o1n', 'o2n', 'o3n'].forEach((k, i) => { if (g(r, k) && !p.optionNames[i]) p.optionNames[i] = g(r, k); });

      const img = g(r, 'imgSrc');
      if (img && !p.images.some((x) => x.src === img)) {
        p.images.push({ src: img, pos: num(g(r, 'imgPos')) || 999, alt: g(r, 'imgAlt') });
      }

      const vals = [g(r, 'o1v'), g(r, 'o2v'), g(r, 'o3v')];
      const hasVariant = vals.some(Boolean) || g(r, 'sku') || g(r, 'price') || g(r, 'advice') || g(r, 'purchase');
      if (hasVariant) {
        const raw = {
          price: num(g(r, 'price')), compare: num(g(r, 'compare')),
          advice: num(g(r, 'advice')), purchase: num(g(r, 'purchase')),
        };
        const pr = applyPrice(opts.rule || 'file', raw);
        if (pr.note) problems.push({ line, level: 'let op', msg: handle + ': ' + pr.note });
        let grams = num(g(r, 'grams'));
        let weight = num(g(r, 'weight'));
        let unit = (g(r, 'weightUnit') || 'kg').toLowerCase();
        if (weight === null && grams !== null) { weight = unit === 'kg' ? grams / 1000 : grams; if (unit !== 'kg') unit = 'g'; }
        p.variants.push({
          line, values: vals, sku: g(r, 'sku'), barcode: g(r, 'barcode'),
          price: pr.price, compare: pr.compare, cost: raw.purchase,
          weight, unit,
          policy: (g(r, 'policy') || 'continue').toLowerCase() === 'deny' ? 'DENY' : 'CONTINUE',
          shipping: bool(g(r, 'shipping'), true), taxable: bool(g(r, 'taxable'), true),
          image: g(r, 'varImg'),
        });
      }
    });

    const products = [];
    const skuSeen = new Map();
    for (const p of byHandle.values()) {
      if (!p.title) { problems.push({ line: p.line, level: 'fout', msg: p.handle + ': geen titel, product overgeslagen' }); continue; }
      if (!p.variants.length) { problems.push({ line: p.line, level: 'fout', msg: p.handle + ': geen varianten of prijs, product overgeslagen' }); continue; }
      // options: drop option slots that no variant uses
      const used = [0, 1, 2].filter((i) => p.variants.some((v) => v.values[i]));
      if (!used.length) {
        p.optionNames = ['Title'];
        p.variants.forEach((v) => { v.values = ['Default Title']; });
      } else {
        p.optionNames = used.map((i) => p.optionNames[i] || ['color', 'size', 'option'][i]);
        p.variants.forEach((v) => { v.values = used.map((i) => v.values[i] || '-'); });
      }
      // duplicate option combos
      const combos = new Set();
      let ok = true;
      for (const v of p.variants) {
        const k = v.values.join(' / ');
        if (combos.has(k)) { problems.push({ line: v.line, level: 'fout', msg: p.handle + ': variant "' + k + '" staat er dubbel in, product overgeslagen' }); ok = false; break; }
        combos.add(k);
      }
      if (!ok) continue;
      if (p.variants.length > 2048) { problems.push({ line: p.line, level: 'fout', msg: p.handle + ': meer dan 2048 varianten' }); continue; }
      let priceProblem = false;
      for (const v of p.variants) {
        if (v.price === null || v.price <= 0) priceProblem = true;
        if (v.sku) {
          if (skuSeen.has(v.sku) && skuSeen.get(v.sku) !== p.handle) problems.push({ line: v.line, level: 'let op', msg: 'SKU ' + v.sku + ' komt in meerdere producten voor' });
          skuSeen.set(v.sku, p.handle);
        }
        if (v.compare !== null && v.price !== null && v.compare <= v.price) v.compare = null;
      }
      if (priceProblem) { problems.push({ line: p.line, level: 'fout', msg: p.handle + ': variant zonder geldige prijs, product overgeslagen' }); continue; }

      const tags = p.tags.slice();
      const add = (t) => { if (t && !tags.some((x) => x.toLowerCase() === t.toLowerCase())) tags.push(t); };
      add(opts.supplier); add(p.vendor); add(opts.importTag);
      p.tags = tags;
      p.images.sort((a, b) => a.pos - b.pos);
      products.push(p);
    }
    return { products, problems, columns: c };
  }

  function guessMediaType(url) {
    return /\.(mp4|mov|webm)(\?|$)/i.test(url) ? 'VIDEO' : 'IMAGE';
  }

  // Build the ProductSetInput for one product. Always DRAFT, inventory not tracked.
  function toProductSetInput(p) {
    const files = [];
    const seen = new Set();
    const addFile = (src, alt) => {
      if (!src || seen.has(src)) return;
      seen.add(src);
      files.push({ originalSource: src, alt: alt || p.title, contentType: guessMediaType(src) });
    };
    p.images.forEach((im) => addFile(im.src, im.alt));
    p.variants.forEach((v) => addFile(v.image, p.title));

    const productOptions = p.optionNames.map((name, i) => {
      const values = [];
      p.variants.forEach((v) => { if (!values.includes(v.values[i])) values.push(v.values[i]); });
      return { name, position: i + 1, values: values.map((n) => ({ name: n })) };
    });

    const variants = p.variants.map((v, idx) => {
      const out = {
        optionValues: p.optionNames.map((name, i) => ({ optionName: name, name: v.values[i] })),
        price: money(v.price),
        position: idx + 1,
        inventoryPolicy: v.policy,
        taxable: v.taxable,
        inventoryItem: { tracked: false, requiresShipping: v.shipping },
      };
      if (v.sku) { out.sku = v.sku; }
      if (v.compare !== null) out.compareAtPrice = money(v.compare);
      if (v.barcode) out.barcodes = [{ value: v.barcode }];
      if (v.cost !== null && v.cost !== undefined) out.inventoryItem.cost = money(v.cost);
      if (v.weight !== null && v.weight !== undefined) {
        const unit = { kg: 'KILOGRAMS', g: 'GRAMS', lb: 'POUNDS', oz: 'OUNCES' }[v.unit] || 'KILOGRAMS';
        out.inventoryItem.measurement = { weight: { value: v.weight, unit } };
      }
      if (v.image) out.file = { originalSource: v.image, contentType: guessMediaType(v.image) };
      return out;
    });

    const input = {
      handle: p.handle,
      title: p.title,
      descriptionHtml: p.body || '',
      vendor: p.vendor || undefined,
      productType: p.type || undefined,
      tags: p.tags,
      status: 'DRAFT',
      productOptions,
      variants,
    };
    if (files.length) input.files = files;
    return input;
  }

  const api = { COLS, RULES, colIndex, num, slugify, supplierTag, applyPrice, buildProducts, toProductSetInput };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CSImport = api;
})(typeof self !== 'undefined' ? self : this);
