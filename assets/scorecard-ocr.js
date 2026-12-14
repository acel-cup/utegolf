/* ACEL CUP – les slag fra skjermbilder av scorekort (Gimmie / GolfBox).
   Tekstgjenkjenningen (tesseract.js) kjører i nettleseren; bildene sendes ikke noe sted.
   Tolkningen bruker banens par og index for å finne riktige tall, og spilleren
   kontrollerer alltid resultatet før runden lagres. */
(function(root){
  const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  const COURSE_WORDS = {
    'Solnør GK': /soln\S{0,3}r\b|solnør/i,
    'Giske GK': /giske/i,
    'Volda GK': /volda/i,
    'Sunnmøre GK': /sunnm\S{0,3}re\b/i,
    'Rauma GK': /rauma/i
  };
  const HOLE_WORD = /^(hull|hole|h)$/i;
  const SCORE_WORD = /^(slag|score|brutto|gross|strokes|resultat|r1)$/i;
  const PAR_WORD = /^par$/i;
  const INDEX_WORD = /^(index|indeks|hcp|si|hcp-index|slagindeks|handicap)$/i;
  const SKIP_ROW_WORD = /^(poeng|stableford|netto|net|putts?|points|pts|lengde|length|meter|m|ekstra|extra|sh|jst|justert)$/i;
  const word = t => t.replace(/[.:;,()]/g, '');

  /* ---------- Hjelpere ---------- */
  function clean(text){
    return String(text || '')
      .replace(/[|]/g, ' ')
      .replace(/[“”"']/g, '')
      .trim();
  }
  // Enkelttegn som tekstgjenkjenningen ofte forveksler med sifre (store, fete tall)
  const LOOKALIKE = { O:0, o:0, D:0, l:1, I:1, i:1, '!':1, Z:2, z:2, a:4, A:4, S:5, s:5, G:6, b:6, T:7, B:8, g:9, q:9 };
  function toNum(word){
    const w = clean(word).replace(/[.,:;()]+$/,'').replace(/^[.,:;(]+/,'');
    if(/^\d{1,2}$/.test(w)) return Number(w);
    if(w.length === 1 && w in LOOKALIKE) return LOOKALIKE[w];
    return null;
  }
  function lineTokens(line){
    return line.words.map(w => ({
      text: clean(w.text),
      num: toNum(w.text),
      x: w.bbox ? (w.bbox.x0 + w.bbox.x1) / 2 : 0,
      y: w.bbox ? (w.bbox.y0 + w.bbox.y1) / 2 : 0,
      h: w.bbox ? (w.bbox.y1 - w.bbox.y0) : 0
    })).filter(t => t.text);
  }
  const median = arr => { const a = [...arr].sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : 0; };

  // Finner en hull-rad (1–9 eller 10–18) selv om noen tall er feillest. Gir x-posisjon for hvert hull.
  function findHeader(toks, start){
    const nums = toks.filter(t => t.num !== null);
    let best = null;
    for(let s0 = 0; s0 < nums.length; s0++){
      const hit = new Array(9).fill(null);
      let lastX = -Infinity, count = 0;
      for(let k = 0, j = s0; k < 9 && j < nums.length; k++){
        const want = start + k;
        const at = nums.slice(j, j + 3).findIndex(t => t.num === want && t.x > lastX);
        if(at >= 0){ hit[k] = nums[j + at]; lastX = hit[k].x; j = j + at + 1; count++; }
      }
      if(count >= 6 && (!best || count > best.count)) best = { hit, count };
    }
    if(!best) return null;
    // fyll inn manglende kolonner ved interpolasjon
    const xs = best.hit.map(t => t ? t.x : null);
    const known = xs.map((x, k) => x === null ? null : [k, x]).filter(Boolean);
    const step = (known[known.length - 1][1] - known[0][1]) / Math.max(1, known[known.length - 1][0] - known[0][0]);
    for(let k = 0; k < 9; k++){
      if(xs[k] !== null) continue;
      const prev = known.filter(([kk]) => kk < k).pop(), next = known.find(([kk]) => kk > k);
      xs[k] = prev && next ? prev[1] + (next[1] - prev[1]) * (k - prev[0]) / (next[0] - prev[0]) : prev ? prev[1] + step * (k - prev[0]) : next[1] - step * (next[0] - k);
    }
    const y = median(best.hit.filter(Boolean).map(t => t.y));
    const h = median(best.hit.filter(Boolean).map(t => t.h));
    return { cols: xs.map((x, k) => ({ hole: start + k, x })), gap: step, y, h };
  }

  /* Gjør om tesseract-resultat til linjer med ord */
  function linesFromResult(data){
    let lines = [];
    if(data.blocks && data.blocks.length){
      data.blocks.forEach(b => (b.paragraphs || []).forEach(p => (p.lines || []).forEach(l => lines.push(l))));
    } else if(data.lines && data.lines.length){
      lines = data.lines;
    } else {
      lines = String(data.text || '').split('\n').map(t => ({ text: t, words: t.split(/\s+/).map(w => ({ text: w })) }));
    }
    return lines.map(l => ({ text: clean(l.text), words: l.words || [] })).filter(l => l.text);
  }

  /* Slår sammen ordene fra to lesinger av samme bilde (vanlig og invertert) og lager linjer på nytt.
     Vanlig lesing tar mørk tekst på lys bakgrunn, invertert tar lyse tall i mørke ruter. */
  function wordsOf(data){
    const out = [];
    const push = w => { if(w && w.bbox && clean(w.text)) out.push({ text: clean(w.text), bbox: w.bbox, conf: w.confidence ?? 50 }); };
    if(data.blocks && data.blocks.length){
      data.blocks.forEach(b => (b.paragraphs || []).forEach(p => (p.lines || []).forEach(l => (l.words || []).forEach(push))));
    } else if(data.words){
      data.words.forEach(push);
    }
    return out;
  }
  function overlap(a, b){
    const x = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
    const y = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
    const area = Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0)) || 1;
    return (x * y) / area;
  }
  function unionLines(datas){
    let words = [];
    for(const d of datas){
      for(const w of wordsOf(d)){
        // Ord som bare er støy fra den inverterte lesingen har lav sikkerhet
        if(w.conf < 25) continue;
        const clash = words.findIndex(o => overlap(o.bbox, w.bbox) > 0.5);
        if(clash < 0) words.push(w);
        else if(w.conf > words[clash].conf) words[clash] = w;
      }
    }
    if(!words.length) return [];
    const heights = words.map(w => w.bbox.y1 - w.bbox.y0).sort((a, b) => a - b);
    const tol = (heights[Math.floor(heights.length / 2)] || 20) * 0.6;
    words.sort((a, b) => (a.bbox.y0 + a.bbox.y1) - (b.bbox.y0 + b.bbox.y1));
    const lines = [];
    for(const w of words){
      const cy = (w.bbox.y0 + w.bbox.y1) / 2;
      const line = lines.find(l => Math.abs(l.cy - cy) <= tol);
      if(line){ line.words.push(w); line.cy = (line.cy * (line.words.length - 1) + cy) / line.words.length; }
      else lines.push({ cy, words: [w] });
    }
    lines.sort((a, b) => a.cy - b.cy);
    return lines.map(l => {
      l.words.sort((a, b) => a.bbox.x0 - b.bbox.x0);
      return { text: l.words.map(w => w.text).join(' '), words: l.words };
    });
  }

  /* ---------- Tolkning ---------- */
  function seqIndex(nums, seq){
    // finner seq som sammenhengende delsekvens i nums
    for(let i = 0; i + seq.length <= nums.length; i++){
      if(seq.every((v, k) => nums[i + k] === v)) return i;
    }
    return -1;
  }

  // Tabell med hull bortover (1–9 / 10–18) og en rad med slag under.
  // Tallene i hver rad knyttes til hull etter posisjon (kolonne), så et tall som faller bort
  // bare gir et tomt hull i stedet for at resten forskyves.
  function parseHorizontal(lines, holes, playerName){
    const found = {};
    const byNo = Object.fromEntries(holes.map(h => [h.hole, h]));
    const nameParts = String(playerName || '').trim().split(/\s+/).filter(p => p.length > 2);

    for(let i = 0; i < lines.length; i++){
      const headToks = lineTokens(lines[i]).filter(t => t.num !== null);
      const headNums = headToks.map(t => t.num);
      for(const start of [1, 10]){
        const seq = Array.from({ length: 9 }, (_, k) => start + k);
        const at = seqIndex(headNums, seq);
        if(at < 0) continue;

        const cols = seq.map((h, k) => ({ hole: h, x: headToks[at + k].x }));
        const gaps = cols.slice(1).map((c, k) => c.x - cols[k].x).sort((a, b) => a - b);
        const tol = (gaps[4] || 60) * 0.5;
        const candidates = [];

        for(let j = i + 1; j < Math.min(lines.length, i + 14); j++){
          const toks = lineTokens(lines[j]);
          const nums = toks.filter(t => t.num !== null).map(t => t.num);
          if(seqIndex(nums, [1,2,3,4,5,6,7,8,9]) >= 0 || seqIndex(nums, [10,11,12,13,14,15,16,17,18]) >= 0) break;

          const values = {};
          for(const t of toks){
            if(t.num === null) continue;
            let best = null, dist = Infinity;
            for(const c of cols){ const d = Math.abs(c.x - t.x); if(d < dist){ dist = d; best = c; } }
            if(best && dist <= tol && values[best.hole] === undefined) values[best.hole] = t.num;
          }
          const mapped = Object.keys(values).map(Number);
          if(mapped.length < 5) continue;

          const labelWords = toks.filter(t => t.x < cols[0].x - tol).map(t => word(t.text)).filter(Boolean);
          const label = labelWords.join(' ');
          const hasScoreWord = labelWords.some(w => SCORE_WORD.test(w));
          if(!hasScoreWord && labelWords.some(w => PAR_WORD.test(w) || INDEX_WORD.test(w) || SKIP_ROW_WORD.test(w))) continue;
          if(labelWords.some(w => /^(ekstra|extra|netto|net)$/i.test(w))) continue;
          const asPar = mapped.filter(h => values[h] === byNo[h]?.par).length;
          const asIdx = mapped.filter(h => values[h] === byNo[h]?.index).length;
          if(asIdx >= mapped.length - 1) continue;
          if(asPar === mapped.length && !hasScoreWord) continue;
          if(mapped.some(h => values[h] > 15 || values[h] < 1)) continue;
          if(mapped.length >= 5 && mapped.every((h, n) => n === 0 || values[h] > values[mapped[n - 1]])) continue;

          let score = 0;
          if(hasScoreWord) score += 3;
          for(const part of nameParts) if(new RegExp(part.slice(0, 4), 'i').test(label)) score += 2;
          candidates.push({ values, score, order: j, count: mapped.length });
        }

        if(!candidates.length) continue;
        candidates.sort((a, b) => b.score - a.score || a.order - b.order);
        const pick = candidates[0];
        const sure = pick.score > 0 || candidates.length === 1;
        for(const h of seq){
          // første scorekort i bildet vinner (f.eks. runde 1 før runde 2)
          if(pick.values[h] !== undefined && !found[h]) found[h] = { score: pick.values[h], sure };
        }
      }
    }
    return found;
  }

  /* ---------- Les tall rute for rute ---------- */
  // Klipper ut én rute, gjør tallet svart på hvitt uansett farge, fjerner rammer og leser bare sifre.
  async function readCell(src, cx, cy, w, h, digitWorker, digitH, depth = 0){
    const x0 = Math.max(0, Math.round(cx - w / 2)), y0 = Math.max(0, Math.round(cy - h / 2));
    const cw = Math.min(src.width - x0, Math.round(w)), ch = Math.min(src.height - y0, Math.round(h));
    if(cw < 6 || ch < 6) return null;
    const why = msg => { if(root.__cupDebugCrops){ const c = document.createElement('canvas'); c.width = cw; c.height = ch; c.getContext('2d').drawImage(src, x0, y0, cw, ch, 0, 0, cw, ch); root.__cupDebugCrops.push({ msg, src: c.toDataURL() }); } return null; };
    const px = src.getContext('2d', { willReadFrequently: true }).getImageData(x0, y0, cw, ch).data;
    const g = new Uint8Array(cw * ch);
    for(let i = 0; i < g.length; i++) g[i] = px[i * 4];
    // Otsu-terskel
    const hist = new Array(256).fill(0); g.forEach(v => hist[v]++);
    let sum = 0; for(let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0, wB = 0, best = 0, thr = 128;
    for(let t = 0; t < 256; t++){
      wB += hist[t]; if(!wB) continue; const wF = g.length - wB; if(!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB, mF = (sum - sumB) / wF, between = wB * wF * (mB - mF) ** 2;
      if(between > best){ best = between; thr = t; }
    }
    if(best / (g.length * g.length) < 25) return why('flat ' + Math.round(best / (g.length * g.length))); // nesten ensfarget: tom rute
    let ink = new Uint8Array(g.length);
    let dark = 0; for(let i = 0; i < g.length; i++){ ink[i] = g[i] <= thr ? 1 : 0; dark += ink[i]; }
    // Bakgrunnen er fargen langs kanten; tallet er det motsatte
    let edgeInk = 0, edgeN = 0;
    for(let x = 0; x < cw; x++){ edgeInk += ink[x] + ink[(ch - 1) * cw + x]; edgeN += 2; }
    for(let y = 0; y < ch; y++){ edgeInk += ink[y * cw] + ink[y * cw + cw - 1]; edgeN += 2; }
    if(edgeInk / edgeN > 0.5) for(let i = 0; i < ink.length; i++) ink[i] ^= 1;
    // Sammenhengende områder: fjern rammer (berører kanten eller er nesten like store som ruten)
    const label = new Int32Array(ink.length); let n = 0; const keep = []; let box = null;
    for(let i = 0; i < ink.length; i++){
      if(!ink[i] || label[i]) continue;
      n++; const stack = [i]; label[i] = n;
      let minX = cw, maxX = 0, minY = ch, maxY = 0, size = 0, touches = false;
      while(stack.length){
        const k = stack.pop(), x = k % cw, y = (k / cw) | 0; size++;
        if(x < minX) minX = x; if(x > maxX) maxX = x; if(y < minY) minY = y; if(y > maxY) maxY = y;
        if(x === 0 || y === 0 || x === cw - 1 || y === ch - 1) touches = true;
        for(const d of [k - 1, k + 1, k - cw, k + cw]){
          if(d < 0 || d >= ink.length) continue;
          if((d === k - 1 && x === 0) || (d === k + 1 && x === cw - 1)) continue;
          if(ink[d] && !label[d]){ label[d] = n; stack.push(d); }
        }
      }
      const bw = maxX - minX + 1, bh = maxY - minY + 1;
      const frame = touches || bw > cw * 0.7 || (bh > ch * 0.85 && bw > cw * 0.45) || (bw > digitH * 1.5 && bh > digitH * 1.3);
      const speck = size < Math.max(6, digitH * digitH * 0.06) || bh < digitH * 0.45;
      keep[n] = !frame && !speck;
      // En fylt rute (farget bakgrunn bak tallet) blir også borte her; husk den største
      if(frame && !touches && bw > Math.min(cw * 0.4, digitH * 1.2) && (!box || bw * bh > box.bw * box.bh)) box = { minX, minY, bw, bh };
    }
    let any = false, bx0 = cw, bx1 = 0, by0 = ch, by1 = 0;
    for(let i = 0; i < ink.length; i++){
      if(label[i] && keep[label[i]]){ any = true; const x = i % cw, y = (i / cw) | 0; if(x < bx0) bx0 = x; if(x > bx1) bx1 = x; if(y < by0) by0 = y; if(y > by1) by1 = y; }
    }
    if(!any && box && depth === 0){
      // Les innholdet i ruten for seg: lyst tall på farget rute
      return readCell(src, x0 + box.minX + box.bw / 2, y0 + box.minY + box.bh / 2, box.bw * 0.82, box.bh * 0.82, digitWorker, Math.min(digitH, box.bh * 0.55), 1);
    }
    if(!any) return why('noink');
    // Tegn tallet på hvitt, ca. 48 px høyt med god marg
    const bw = bx1 - bx0 + 1, bh = by1 - by0 + 1, scale = 48 / bh, pad = 18;
    const out = document.createElement('canvas');
    out.width = Math.round(bw * scale) + pad * 2; out.height = 48 + pad * 2;
    const octx = out.getContext('2d');
    octx.fillStyle = '#fff'; octx.fillRect(0, 0, out.width, out.height);
    const tmp = document.createElement('canvas'); tmp.width = bw; tmp.height = bh;
    const tctx = tmp.getContext('2d'); const img = tctx.createImageData(bw, bh);
    for(let y = 0; y < bh; y++) for(let x = 0; x < bw; x++){
      const i = (by0 + y) * cw + bx0 + x, on = label[i] && keep[label[i]];
      const o = (y * bw + x) * 4; img.data[o] = img.data[o+1] = img.data[o+2] = on ? 0 : 255; img.data[o+3] = 255;
    }
    tctx.putImageData(img, 0, 0);
    octx.imageSmoothingEnabled = true;
    octx.drawImage(tmp, pad, pad, out.width - pad * 2, 48);
    const { data } = await digitWorker.recognize(out);
    const txt = String(data.text || '').replace(/\D/g, '');
    if(root.__cupDebugCrops) root.__cupDebugCrops.push({ msg: 'read "' + data.text.trim() + '" ' + Math.round(data.confidence), src: out.toDataURL() });
    if(!txt) return null;
    const v = Number(txt.slice(0, 2));
    return v >= 1 && v <= 20 ? { v, conf: data.confidence } : null;
  }

  async function parseCells(lines, canvas, holes, playerName, digitWorker){
    const found = {};
    const byNo = Object.fromEntries(holes.map(h => [h.hole, h]));
    const nameParts = String(playerName || '').trim().split(/\s+/).filter(p => p.length > 2);
    const headerAt = [];
    lines.forEach((l, i) => {
      const toks = lineTokens(l);
      for(const start of [1, 10]){ const hd = findHeader(toks, start); if(hd) headerAt.push({ i, ...hd }); }
    });
    // Mangler hull-raden (f.eks. hvit tekst på mørkt felt), brukes par-raden som anker i stedet
    for(const start of [1, 10]){
      if(headerAt.some(h => h.cols[0].hole === start) || !holes.length) continue;
      const pars = Array.from({ length: 9 }, (_, k) => byNo[start + k]?.par);
      const otherPars = Array.from({ length: 9 }, (_, k) => byNo[(start === 1 ? 10 : 1) + k]?.par);
      lines.forEach((l, i) => {
        const nums = lineTokens(l).filter(t => t.num !== null);
        for(let a = 0; a + 9 <= nums.length; a++){
          const win = nums.slice(a, a + 9);
          const hit = win.filter((t, k) => t.num === pars[k]).length;
          const otherHit = win.filter((t, k) => t.num === otherPars[k]).length;
          if(hit >= 8 && hit > otherHit){
            const xs = win.map(t => t.x);
            headerAt.push({ i, byPar: true, cols: xs.map((x, k) => ({ hole: start + k, x })), gap: (xs[8] - xs[0]) / 8, y: median(win.map(t => t.y)), h: median(win.map(t => t.h)) });
            return;
          }
        }
      });
    }
    headerAt.sort((a, b) => a.i - b.i);

    const dbg = (root.__cupDebug = root.__cupDebug || []);
    dbg.push({ headers: headerAt.map(h => ({ line: h.i, first: h.cols[0].hole, xs: h.cols.map(c => Math.round(c.x)), y: Math.round(h.y) })), rows: [] });
    for(const hd of headerAt){
      const nextHeaderLine = headerAt.filter(o => o.i > hd.i && !o.byPar).map(o => o.i)[0] ?? lines.length;
      const prevHeaderLine = headerAt.filter(o => o.i < hd.i && !o.byPar).map(o => o.i).pop() ?? -1;
      const leftEdge = hd.cols[0].x - hd.gap * 0.6;
      const candidates = [];
      const rowIdx = [];
      if(hd.byPar) for(let j = Math.max(prevHeaderLine + 1, hd.i - 6); j < hd.i; j++) rowIdx.push(j);
      for(let j = hd.i + 1; j < Math.min(nextHeaderLine, hd.i + 10); j++) rowIdx.push(j);
      for(const j of rowIdx){
        const toks = lineTokens(lines[j]);
        if(!toks.length) continue;
        const labelWords = toks.filter(t => t.x < leftEdge).map(t => word(t.text)).filter(Boolean);
        const hasScoreWord = labelWords.some(w => SCORE_WORD.test(w));
        if(!hasScoreWord && labelWords.some(w => PAR_WORD.test(w) || INDEX_WORD.test(w) || SKIP_ROW_WORD.test(w))) continue;
        if(labelWords.some(w => /^(ekstra|extra|netto|net)$/i.test(w))) continue;
        const inRow = toks.filter(t => t.x >= leftEdge);
        const y = median((inRow.length ? inRow : toks).map(t => t.y));
        const h = Math.max(hd.h, median(toks.map(t => t.h)));
        if(Math.abs(y - hd.y) < hd.h * 0.8) continue;

        // Les raden; prøv litt over og under hvis linjeposisjonen er unøyaktig
        let values = {};
        for(const dy of [0, -0.4, 0.4]){
          const vals = {};
          for(const c of hd.cols){
            const r = await readCell(canvas, c.x, y + dy * hd.h, hd.gap * 0.92, hd.h * 2.4, digitWorker, hd.h);
            if(r) vals[c.hole] = r.v;
          }
          if(Object.keys(vals).length > Object.keys(values).length) values = vals;
          if(Object.keys(values).length >= 7) break;
        }
        const mapped = Object.keys(values).map(Number);
        dbg[dbg.length - 1].rows.push({ header: hd.cols[0].hole, line: j, label: labelWords.join(' '), y: Math.round(y), values });
        if(mapped.length < 5) continue;
        const asPar = mapped.filter(k => values[k] === byNo[k]?.par).length;
        const asIdx = mapped.filter(k => values[k] === byNo[k]?.index).length;
        if(asIdx >= mapped.length - 1) continue;
        if(asPar === mapped.length && !hasScoreWord) continue;
        if(mapped.some(k => values[k] > 15)) continue;
        if(mapped.every((k, n) => n === 0 || values[k] > values[mapped[n - 1]])) continue; // stigende 1,2,3 … er en hull-rad

        let score = 0;
        if(hasScoreWord) score += 3;
        const label = labelWords.join(' ');
        for(const part of nameParts) if(new RegExp(part.slice(0, 4), 'i').test(label)) score += 2;
        candidates.push({ values, score, order: j, count: mapped.length });
      }
      if(!candidates.length) continue;
      candidates.sort((a, b) => b.score - a.score || a.order - b.order);
      const pick = candidates[0];
      const sure = pick.score > 0 || candidates.length === 1;
      for(const c of hd.cols){
        if(pick.values[c.hole] !== undefined && !found[c.hole]) found[c.hole] = { score: pick.values[c.hole], sure };
      }
    }
    return found;
  }

  // Tabell med ett hull per rad og egne kolonner for Hull og Slag (GolfBox «Vis score»).
  // Kan ha to tabeller ved siden av hverandre (1–9 og 10–18).
  function parseColumns(lines){
    const found = {};
    for(let i = 0; i < lines.length; i++){
      const toks = lineTokens(lines[i]);
      const heads = toks.map(t => ({ ...t, w: word(t.text) }));
      const hulls = heads.filter(t => /^(hull|hole)$/i.test(t.w));
      const slags = heads.filter(t => /^(slag|strokes|brutto)$/i.test(t.w));
      if(!hulls.length || !slags.length) continue;

      const xs = heads.map(t => t.x).sort((a, b) => a - b);
      const gaps = xs.slice(1).map((x, k) => x - xs[k]).filter(g => g > 5).sort((a, b) => a - b);
      const tol = Math.max(18, (gaps[Math.floor(gaps.length / 2)] || 80) * 0.45);
      const pairs = hulls.map(h => ({ hullX: h.x, slagX: (slags.find(s => s.x > h.x) || {}).x })).filter(p => p.slagX);

      for(let j = i + 1; j < Math.min(lines.length, i + 24); j++){
        const row = lineTokens(lines[j]);
        if(row.some(t => /^(hull|hole)$/i.test(word(t.text)))) break;
        for(const p of pairs){
          const near = x => row.filter(t => t.num !== null && Math.abs(t.x - x) <= tol).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0];
          const h = near(p.hullX), s = near(p.slagX);
          if(h && s && h.num >= 1 && h.num <= 18 && s.num >= 1 && s.num <= 15 && !found[h.num]){
            found[h.num] = { score: s.num, sure: true };
          }
        }
      }
    }
    return found;
  }

  // Liste med ett hull om gangen (Hull 7 · Par 4 · Index 11 · 5)
  function parseVertical(lines, holes){
    const found = {};
    const byNo = Object.fromEntries(holes.map(h => [h.hole, h]));
    let current = null;

    const flush = () => {
      if(!current) return;
      const h = byNo[current.hole];
      const toks = current.tokens;
      let labeled = null;
      const rest = [];
      for(let k = 0; k < toks.length; k++){
        const t = toks[k];
        if(t.num === null) continue;
        const prev = toks[k - 1]?.text || '';
        if(PAR_WORD.test(prev) || INDEX_WORD.test(prev) || SKIP_ROW_WORD.test(prev)) continue;
        if(HOLE_WORD.test(prev)) continue;
        if(SCORE_WORD.test(prev)){ labeled = t.num; continue; }
        rest.push(t.num);
      }
      // fjern hullnummeret selv om det står uten ord foran
      const holePos = rest.indexOf(current.hole);
      if(current.bareHole && holePos === 0) rest.splice(0, 1);
      const plausible = rest.filter(n => n >= 1 && n <= 15);
      const score = labeled ?? plausible[0];
      if(score >= 1 && score <= 15){
        const sure = labeled !== null || plausible.length === 1;
        found[current.hole] = { score, sure };
      }
      current = null;
    };

    for(const line of lines){
      const toks = lineTokens(line);
      let holeNo = null, bare = false;
      for(let k = 0; k < toks.length - 1; k++){
        if(HOLE_WORD.test(toks[k].text) && toks[k + 1].num >= 1 && toks[k + 1].num <= 18){ holeNo = toks[k + 1].num; break; }
      }
      if(holeNo === null && toks[0]?.num >= 1 && toks[0].num <= 18 && toks.some(t => PAR_WORD.test(t.text))){
        holeNo = toks[0].num; bare = true;
      }
      if(holeNo !== null && byNo[holeNo]){
        flush();
        current = { hole: holeNo, tokens: toks, bareHole: bare };
      } else if(current){
        current.tokens.push(...toks);
        if(current.tokens.length > 40) flush();
      }
    }
    flush();
    return found;
  }

  function detectCourse(text){
    for(const [course, re] of Object.entries(COURSE_WORDS)) if(re.test(text)) return course;
    return null;
  }
  const MONTHS = { jan:1, feb:2, mar:3, apr:4, mai:5, may:5, jun:6, jul:7, aug:8, sep:9, okt:10, oct:10, nov:11, des:12, dec:12 };
  function detectDate(text){
    let m = String(text).match(/\b(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})\b/);
    if(!m){
      const n = String(text).match(/\b(\d{1,2})\.?\s*(jan|feb|mar|apr|mai|may|jun|jul|aug|sep|okt|oct|nov|des|dec)[a-zæøå]*\.?\s*(\d{4})\b/i);
      if(n) m = [n[0], n[1], MONTHS[n[2].toLowerCase()], n[3]];
    }
    if(!m) return null;
    let [ , d, mo, y ] = m.map(Number);
    if(y < 100) y += 2000;
    if(mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2020 || y > 2100) return null;
    return `${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
  }

  function parseResult(data, holes, playerName){
    const datas = Array.isArray(data) ? data : [data];
    const lines = datas.length > 1 ? unionLines(datas) : linesFromResult(datas[0]);
    const text = datas.map(d => d.text || '').join('\n');
    const horiz = parseHorizontal(lines, holes, playerName);
    const cols = parseColumns(lines);
    const known = Object.keys({ ...horiz, ...cols }).length;
    const vert = known >= 9 ? {} : parseVertical(lines, holes);
    return { scores: { ...vert, ...cols, ...horiz }, course: detectCourse(text), date: detectDate(text), text };
  }

  /* Slår sammen funn fra flere bilder. Uenighet mellom bilder gir «usikker». */
  function merge(results){
    const scores = {};
    for(const r of results){
      for(const [hole, v] of Object.entries(r.scores)){
        const cur = scores[hole];
        if(!cur) scores[hole] = { ...v };
        else if(cur.score !== v.score){
          if(v.sure && !cur.sure) scores[hole] = { ...v };
          else if(cur.sure === v.sure) scores[hole] = { score: cur.score, sure: false };
        } else if(v.sure) cur.sure = true;
      }
    }
    return scores;
  }

  /* ---------- Bilde og tesseract (bare i nettleseren) ---------- */
  function loadScript(src){
    return new Promise((resolve, reject) => {
      if(root.Tesseract) return resolve();
      const s = document.createElement('script');
      s.src = src; s.onload = () => resolve(); s.onerror = () => reject(new Error('Klarte ikke å laste tekstgjenkjenning. Sjekk nettforbindelsen.'));
      document.head.appendChild(s);
    });
  }

  // Skalerer, gjør grått og snur mørk modus til lys bakgrunn
  async function prepare(file, flip){
    const url = URL.createObjectURL(file);
    try{
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Kunne ikke lese bildet.')); i.src = url; });
      const scale = Math.min(2.5, 2000 / img.naturalWidth);
      const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, w, h);
      const d = ctx.getImageData(0, 0, w, h); const px = d.data;
      let sum = 0;
      for(let i = 0; i < px.length; i += 4) sum += 0.299*px[i] + 0.587*px[i+1] + 0.114*px[i+2];
      const dark = sum / (px.length / 4) < 110;
      for(let i = 0; i < px.length; i += 4){
        let g = 0.299*px[i] + 0.587*px[i+1] + 0.114*px[i+2];
        if(dark !== !!flip) g = 255 - g;
        px[i] = px[i+1] = px[i+2] = g;
      }
      ctx.putImageData(d, 0, 0);
      return c;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function readImages(files, holesForCourse, playerName, onProgress){
    await loadScript(TESSERACT_URL);
    const progress = (msg, frac) => onProgress && onProgress(msg, frac);
    progress('Laster tekstgjenkjenning …', 0.02);
    const page = await root.Tesseract.createWorker('eng', 1, {
      logger: m => { if(m.status === 'recognizing text') progress(null, m.progress); }
    });
    await page.setParameters({ preserve_interword_spaces: '1' });
    const digits = await root.Tesseract.createWorker('eng', 1);
    await digits.setParameters({ tessedit_pageseg_mode: '8', tessedit_char_whitelist: '0123456789' });

    const images = [];
    try{
      for(let i = 0; i < files.length; i++){
        progress(`Leser bilde ${i + 1} av ${files.length} …`, 0);
        const base = await prepare(files[i], false);
        const first = (await page.recognize(base, {}, { blocks: true, text: true })).data;
        progress(`Leser bilde ${i + 1} av ${files.length} (2/3) …`, 0.4);
        const flipped = await prepare(files[i], true);
        const second = (await page.recognize(flipped, {}, { blocks: true, text: true })).data;
        images.push({ base, datas: [first, second] });
      }
      // Finn bane og dato (kan stå i hvilket som helst av bildene), tolk så alle bildene mot den banen
      const allText = images.flatMap(im => im.datas).map(d => d.text || '').join('\n');
      root.__cupScanText = allText; // for feilsøking i konsollen
      const course = detectCourse(allText);
      const date = detectDate(allText);
      const holes = holesForCourse(course);
      const results = [];
      for(let i = 0; i < images.length; i++){
        progress(`Leser tallene i bilde ${i + 1} av ${images.length} (3/3) …`, 0.8);
        const im = images[i];
        const lines = unionLines(im.datas);
        const cells = await parseCells(lines, im.base, holes, playerName, digits);
        const base = parseResult(im.datas, holes, playerName).scores;
        // Rutelesingen er mest pålitelig for tabeller; resten brukes der den ikke fant noe
        // Fant tabellen en hel ni-hulls rad, brukes bare den (unngår løse tall andre steder i bildet)
        const scores = Object.keys(cells).length >= 9 ? { ...cells } : { ...base, ...cells };
        results.push({ scores });
      }
      return { scores: merge(results), course, date, images: results.length };
    } finally {
      await page.terminate();
      await digits.terminate();
    }
  }

  const api = { readImages, parseResult, merge, detectCourse, detectDate, linesFromResult, unionLines };
  if(typeof module !== 'undefined' && module.exports) module.exports = api;
  root.CUPScan = api;
})(typeof window !== 'undefined' ? window : globalThis);
