/* Erie AgentExchange lead -> EZLynx (via Zapier).
 * Loaded by the bookmark on an AgentExchange lead page. It reads the lead shown on screen, shows what it found
 * in a small panel where every field can be corrected, and sends only when you press the button.
 * Nothing is read from or sent anywhere else. Set window.__EZ_DRY_RUN = true before loading to test without sending.
 */
(function () {
  'use strict';
  if (window.__ezSend) { window.__ezSend.open(); return; }

  // Same Zaps the Quick Quote form uses: stage 1 creates the applicant + opportunity, stage 2 adds the note.
  const HOOKS = {
    stage1: 'https://hooks.zapier.com/hooks/catch/29109447/414l3hb/',
    stage2: 'https://hooks.zapier.com/hooks/catch/29109447/49il824/'
  };
  const SOURCE = 'Erie AgentExchange';
  const LANDING = 'erie-lead';
  // EZLynx line-of-business codes (one per Zap field; a bundle uses both).
  const LOBS = [
    { id: 'auto', label: 'Auto', cov: 'Auto', codes: ['AUTOP', ''] },
    { id: 'home', label: 'Home', cov: 'Home', codes: ['HOME', ''] },
    { id: 'bundle', label: 'Auto + Home', cov: 'Bundle', codes: ['AUTOP', 'HOME'] },
    { id: 'life', label: 'Life', cov: 'Life', codes: ['LIFE', ''] }
  ];
  const DRY = !!window.__EZ_DRY_RUN;

  const clean = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  const digits = (v) => String(v || '').replace(/\D/g, '');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const titleCase = (s) => { s = clean(s).toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };

  // ---- Reading the lead page -------------------------------------------------
  function scan() {
    const main = document.querySelector('main');
    const h1 = main && main.querySelector('h1');
    if (!main || !h1) return null;
    const text = main.innerText || '';
    const head = {};
    text.split('\n').forEach((line) => {
      const m = /^(Quote\s*#|Type|Auto-submission|ZIP code|DOB):\s*(.+)$/i.exec(clean(line));
      if (m) head[m[1].toLowerCase().replace(/\s*#$/, '')] = clean(m[2]);
    });
    // Every "Label / value" pair on the page, in order, with the section heading it sits under.
    const pairs = []; let section = 'Lead';
    main.querySelectorAll('h2,h3,h4,label').forEach((el) => {
      if (/^H\d$/.test(el.tagName)) { const t = clean(el.textContent); if (t && !/^\$/.test(t)) section = t; return; }
      const key = clean(el.textContent);
      const box = el.parentElement;
      if (!key || !box) return;
      const lines = Array.from(box.children).filter((c) => c !== el && !c.querySelector('input')).map((c) => clean(c.textContent)).filter(Boolean);
      if (lines.length) pairs.push({ section, key, lines, value: lines.join(', ') });
    });
    const pair = (name) => pairs.find((p) => p.key.toLowerCase() === name);
    const name = clean(h1.textContent);
    const parts = name.split(' ');
    const addr = (pair('mailing address') || { lines: [] }).lines;
    const csz = /^(.*?),\s*([A-Z]{2}),?\s*(\d{5})/.exec(addr.slice(1).join(', '));
    const premium = /EST\.?\s*ANNUAL PREMIUM\s*\n+\s*(\$[\d,]+)/i.exec(text);
    const range = /typically between\s*(\$[\d,]+)\s*-\s*(\$[\d,]+)/i.exec(text);
    const dobM = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(head.dob || '');
    const vehicles = pairs.filter((p) => /^vehicle \d+$/i.test(p.key)).map((p) => p.value);
    return {
      quote: head.quote || '', type: head.type || '', autoSubmission: head['auto-submission'] || '',
      first: parts.length > 1 ? parts[0] : name, last: parts.slice(1).join(' '),
      email: clean((pair('email') || {}).value).toLowerCase(),
      phone: digits((pair('phone') || {}).value).replace(/^1(\d{10})$/, '$1'),
      street: addr[0] || '', city: csz ? csz[1] : '', state: csz ? csz[2] : '', zip: csz ? csz[3] : (head['zip code'] || ''),
      dob: head.dob || '', dobIso: dobM ? dobM[3] + '-' + dobM[1] + '-' + dobM[2] : '',
      products: clean((pair('interested products') || {}).value),
      vehicles, pairs,
      premium: premium ? premium[1] : '', range: range ? range[1] + '-' + range[2] : ''
    };
  }
  function guessLob(d) {
    const t = d.type.toLowerCase(), p = d.products.toLowerCase();
    if (/auto/.test(t)) return /home|dwelling/.test(p) ? 'bundle' : 'auto';
    if (/home|dwelling/.test(t)) return 'home';
    if (/life/.test(t)) return 'life';
    return '';
  }

  // ---- What gets sent ----------------------------------------------------------
  function noteBody(d, v) {
    const L = [];
    L.push('Source: ' + SOURCE + ' lead' + (d.quote ? ', quote #' + d.quote : '') + (d.type ? ' (' + d.type + ')' : ''));
    if (d.autoSubmission) L.push('Auto-submission: ' + d.autoSubmission);
    if (v.dob) L.push('DOB: ' + v.dob);
    let last = '';
    d.pairs.forEach((p) => {
      if (/^vehicle \d+$/i.test(p.key) && last === 'Vehicles') { L.push(titleCase(p.key) + ': ' + p.value); return; }
      if (/^vehicle \d+$/i.test(p.key)) { L.push('', '== Vehicles =='); last = 'Vehicles'; L.push(titleCase(p.key) + ': ' + p.value); return; }
      if (p.section !== last) { L.push('', '== ' + p.section + ' =='); last = p.section; }
      L.push(titleCase(p.key) + ': ' + p.value);
    });
    if (d.premium) L.push('', 'Est. annual premium (Erie): ' + d.premium + (d.range ? ' (typical range ' + d.range + ')' : ''));
    return L.join('\n');
  }
  function payloads(d, v) {
    const lob = LOBS.find((l) => l.id === v.lob) || { cov: '', codes: ['', ''] };
    const base = {
      leadId: 'erie-' + (d.quote || Date.now()), source: SOURCE, landingPage: LANDING, applicantType: 'personal', businessName: '',
      firstName: v.first, lastName: v.last, email: v.email.toLowerCase(), phone: digits(v.phone), coverage: lob.cov
    };
    const dobM = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(clean(v.dob));
    const stage1 = Object.assign({}, base, {
      stage: '1', driverNoteTitle: '', driverNoteBody: '',
      street: v.street, city: v.city, state: v.state, zip: v.zip,
      lobCode: lob.codes[0], lobCode2: lob.codes[1],
      dateOfBirth: dobM ? dobM[3] + '-' + dobM[1].padStart(2, '0') + '-' + dobM[2].padStart(2, '0') : '',
      spouseDateOfBirth: '', spouseFirstName: '', spouseLastName: '', spouseEmail: '', spouseRelationship: '',
      secondaryContactFirstName: '', secondaryContactLastName: '', submittedAt: new Date().toISOString()
    });
    const stage2 = Object.assign({}, base, {
      stage: '2', noteTitle: 'Erie lead | ' + (d.type || 'Lead') + (d.quote ? ' | Quote #' + d.quote : ''),
      noteBody: noteBody(d, v), vehicleCount: String(d.vehicles.length), extraNotes: '', submittedAt: new Date().toISOString()
    });
    d.vehicles.forEach((t, i) => { stage2['vehicle' + (i + 1)] = t; });
    return { stage1, stage2 };
  }
  async function post(url, data) {
    if (DRY) { console.log('[ez dry run]', url, data); return 'dry'; }
    try { await fetch(url, { method: 'POST', mode: 'no-cors', keepalive: true, body: new URLSearchParams(data) }); return 'sent'; }
    catch (e) { return 'failed'; }
  }

  // ---- Panel ---------------------------------------------------------------------
  let host = null, root = null;
  const CSS = `
    :host { all: initial; }
    .p { position: fixed; top: 16px; right: 16px; width: 380px; max-height: calc(100vh - 32px); overflow: auto; z-index: 2147483647;
      background: #fff; color: #0B0D10; border: 2px solid #0B0D10; box-shadow: 0 10px 40px rgba(0,0,0,.28); font: 14px/1.45 system-ui, -apple-system, 'Segoe UI', sans-serif; }
    .h { display: flex; justify-content: space-between; align-items: center; padding: 12px 14px; background: #0B0D10; color: #fff; }
    .h b { font-size: 14px; letter-spacing: .02em; } .h button { background: none; border: 0; color: #fff; font-size: 18px; cursor: pointer; }
    .b { padding: 12px 14px 14px; } .g { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 10px; }
    .f { display: flex; flex-direction: column; gap: 2px; min-width: 0; } .f.w { grid-column: 1 / -1; }
    label { font-size: 10.5px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; color: #555; }
    input[type=text], select { font: inherit; padding: 6px 7px; border: 1.5px solid #cfcfc9; border-radius: 0; width: 100%; box-sizing: border-box; background: #fff; color: #0B0D10; }
    input:focus, select:focus { outline: none; border-color: #03B588; } .bad input, .bad select { border-color: #990000; }
    .sum { margin: 10px 0 0; padding: 8px 10px; background: #F3F3EF; font-size: 12.5px; }
    .chk { display: flex; gap: 8px; align-items: flex-start; margin-top: 10px; font-size: 12.5px; text-transform: none; letter-spacing: 0; font-weight: 400; color: #0B0D10; }
    .row { display: flex; gap: 10px; margin-top: 12px; } button.go { flex: 1; padding: 10px; font: inherit; font-weight: 700; background: #0B0D10; color: #fff; border: 2px solid #0B0D10; cursor: pointer; }
    button.go:hover { background: #02795B; border-color: #02795B; } button.go:disabled { opacity: .45; cursor: default; }
    button.cx { padding: 10px 14px; font: inherit; background: #fff; border: 2px solid #cfcfc9; cursor: pointer; }
    .msg { margin: 10px 0 0; font-size: 12.5px; min-height: 1.2em; } .err { color: #990000; } .ok { color: #02795B; font-weight: 600; } .warn { background: #FFF4D6; padding: 8px 10px; font-size: 12.5px; margin-bottom: 10px; }
  `;
  function field(id, label, val, wide) { return '<div class="f' + (wide ? ' w' : '') + '" data-f="' + id + '"><label>' + label + '</label><input type="text" id="' + id + '" value="' + esc(val) + '"></div>'; }
  function open() {
    if (host) host.remove();
    host = document.createElement('div'); host.id = 'ez-send-host';
    root = host.attachShadow({ mode: 'open' });
    document.body.appendChild(host);
    const d = scan();
    if (!d || !d.email) {
      root.innerHTML = '<style>' + CSS + '</style><div class="p"><div class="h"><b>Send to EZLynx</b><button id="x">&times;</button></div><div class="b"><p>Open a lead first, so its name, email and phone are showing, then click the bookmark again.</p></div></div>';
      root.getElementById('x').onclick = close; return;
    }
    let sentAt = ''; try { sentAt = localStorage.getItem('ezSent:' + d.quote) || ''; } catch (e) {}
    const lobId = guessLob(d);
    root.innerHTML = '<style>' + CSS + '</style><div class="p"><div class="h"><b>Send to EZLynx' + (DRY ? ' (dry run)' : '') + '</b><button id="x" aria-label="Close">&times;</button></div><div class="b">' +
      (sentAt ? '<div class="warn">This lead was already sent on ' + esc(sentAt) + '. Sending again can create a duplicate applicant. Tick the box below to add a note only.</div>' : '') +
      '<div class="g">' + field('first', 'First name', d.first) + field('last', 'Last name', d.last) +
      field('email', 'Email', d.email, true) + field('phone', 'Phone', d.phone) + field('dob', 'Date of birth', d.dob) +
      field('street', 'Street address', d.street, true) + field('city', 'City', d.city) +
      '<div class="f"><label>State / ZIP</label><div style="display:flex;gap:6px"><input type="text" id="state" value="' + esc(d.state) + '" maxlength="2" style="width:3.2em"><input type="text" id="zip" value="' + esc(d.zip) + '" maxlength="5"></div></div>' +
      '<div class="f w" data-f="lob"><label>Line of business</label><select id="lob"><option value="">Choose one</option>' + LOBS.map((l) => '<option value="' + l.id + '"' + (l.id === lobId ? ' selected' : '') + '>' + l.label + '</option>').join('') + '</select></div></div>' +
      '<div class="sum"><b>' + esc(d.type || 'Lead') + '</b>' + (d.quote ? ', quote #' + esc(d.quote) : '') + '<br>' + (d.vehicles.length ? d.vehicles.length + ' vehicle' + (d.vehicles.length > 1 ? 's' : '') + ' &middot; ' : '') +
      (d.products ? 'Interested in ' + esc(d.products) + ' &middot; ' : '') + (d.premium ? 'Est. ' + esc(d.premium) + '/yr' : '') + '<br>Everything on the page goes into the EZLynx note.</div>' +
      '<label class="chk"><input type="checkbox" id="noteOnly"' + (sentAt ? ' checked' : '') + '> This person is already in EZLynx: add the note only</label>' +
      '<div class="row"><button class="go" id="go">Send to EZLynx</button><button class="cx" id="cx">Cancel</button></div><p class="msg" id="msg"></p></div></div>';
    root.getElementById('x').onclick = close; root.getElementById('cx').onclick = close;
    root.getElementById('go').onclick = () => send(d);
  }
  function close() { if (host) { host.remove(); host = null; } }
  const val = (id) => clean(root.getElementById(id).value);
  async function send(d) {
    const msg = root.getElementById('msg');
    root.querySelectorAll('.bad').forEach((e) => e.classList.remove('bad'));
    const v = { first: val('first'), last: val('last'), email: val('email'), phone: val('phone'), dob: val('dob'), street: val('street'), city: val('city'), state: val('state').toUpperCase(), zip: val('zip'), lob: val('lob') };
    const noteOnly = root.getElementById('noteOnly').checked;
    const bad = (id, text) => { const f = root.getElementById(id).closest('.f'); if (f) f.classList.add('bad'); msg.className = 'msg err'; msg.textContent = text; return false; };
    if (!v.first) return bad('first', 'First name is needed.');
    if (!v.last) return bad('last', 'Last name is needed.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email)) return bad('email', 'A valid email is needed. It is how the note finds the applicant.');
    if (!noteOnly && !v.lob) return bad('lob', 'Choose the line of business for the new opportunity.');
    const go = root.getElementById('go'); go.disabled = true; msg.className = 'msg'; msg.textContent = 'Sending...';
    const p = payloads(d, v);
    let r1 = 'skipped';
    if (!noteOnly) { r1 = await post(HOOKS.stage1, p.stage1); if (r1 !== 'failed') await sleep(DRY ? 0 : 1500); }
    const r2 = await post(HOOKS.stage2, p.stage2);
    if (r1 === 'failed' || r2 === 'failed') { go.disabled = false; msg.className = 'msg err'; msg.textContent = 'It could not be sent. Check the connection and try again.'; return; }
    try { localStorage.setItem('ezSent:' + d.quote, new Date().toLocaleString()); } catch (e) {}
    msg.className = 'msg ok';
    msg.textContent = DRY ? 'Dry run: nothing was sent.' : (noteOnly ? 'Note sent. It attaches to the applicant with that email.' : 'Sent. The applicant, opportunity and note show up in EZLynx in a minute or two.');
    go.textContent = 'Done'; root.getElementById('cx').textContent = 'Close';
  }

  window.__ezSend = { open, close, scan, payloads, guessLob };
  open();
})();
