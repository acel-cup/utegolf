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
  const SCORE_WORD = /^(slag|score|brutto|gross|strokes|resultat)$/i;
  const PAR_WORD = /^par$/i;
  const INDEX_WORD = /^(index|indeks|hcp|si|hcp-index|slagindeks)$/i;
  const SKIP_ROW_WORD = /^(poeng|stableford|netto|net|putts?|points|pts|lengde|meter|m)$/i;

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
      x: w.bbox ? (w.bbox.x0 + w.bbox.x1) / 2 : 0
    })).filter(t => t.text);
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

          const label = toks.filter(t => t.num === null || t.x < cols[0].x - tol).map(t => t.text).join(' ');
          if(PAR_WORD.test(label.split(' ')[0]) || INDEX_WORD.test(label.split(' ')[0]) || SKIP_ROW_WORD.test(label.split(' ')[0])) continue;
          const asPar = mapped.filter(h => values[h] === byNo[h]?.par).length;
          const asIdx = mapped.filter(h => values[h] === byNo[h]?.index).length;
          if(asIdx >= mapped.length - 1) continue;
          if(asPar === mapped.length && !SCORE_WORD.test(label)) continue;
          if(mapped.some(h => values[h] > 20 || values[h] < 1)) continue;

          let score = 0;
          if(SCORE_WORD.test(label.split(' ')[0])) score += 3;
          for(const part of nameParts) if(new RegExp(part.slice(0, 4), 'i').test(label)) score += 2;
          candidates.push({ values, score, order: j, count: mapped.length });
        }

        if(!candidates.length) continue;
        candidates.sort((a, b) => b.score - a.score || a.order - b.order);
        const pick = candidates[0];
        const sure = pick.score > 0 || candidates.length === 1;
        for(const h of seq){
          if(pick.values[h] !== undefined) found[h] = { score: pick.values[h], sure };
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
  function detectDate(text){
    const m = String(text).match(/\b(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})\b/);
    if(!m) return null;
    let [ , d, mo, y ] = m.map(Number);
    if(y < 100) y += 2000;
    if(mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2020 || y > 2100) return null;
    return `${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
  }

  function parseResult(data, holes, playerName){
    const lines = linesFromResult(data);
    const text = lines.map(l => l.text).join('\n');
    const horiz = parseHorizontal(lines, holes, playerName);
    const vert = Object.keys(horiz).length >= 9 ? {} : parseVertical(lines, holes);
    return { scores: { ...vert, ...horiz }, course: detectCourse(text), date: detectDate(text), text };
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
  async function prepare(file){
    const url = URL.createObjectURL(file);
    try{
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Kunne ikke lese bildet.')); i.src = url; });
      const scale = Math.min(2, 1600 / img.naturalWidth);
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
        if(dark) g = 255 - g;
        g = g < 150 ? Math.max(0, g * 0.6) : Math.min(255, g * 1.15);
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
    const worker = await root.Tesseract.createWorker('eng', 1, {
      logger: m => { if(m.status === 'recognizing text') progress(null, m.progress); }
    });
    await worker.setParameters({ preserve_interword_spaces: '1' });
    const raw = [];
    try{
      for(let i = 0; i < files.length; i++){
        progress(`Leser bilde ${i + 1} av ${files.length} …`, 0);
        const canvas = await prepare(files[i]);
        const { data } = await worker.recognize(canvas, {}, { blocks: true, text: true });
        raw.push(data);
      }
    } finally {
      await worker.terminate();
    }
    // Finn bane først (kan stå i hvilket som helst av bildene), tolk så alle bildene mot den banen
    const allText = raw.map(d => d.text || '').join('\n');
    root.__cupScanText = allText; // for feilsøking i konsollen
    const course = detectCourse(allText);
    const date = detectDate(allText);
    const holes = holesForCourse(course);
    const results = raw.map(d => parseResult(d, holes, playerName));
    return { scores: merge(results), course, date, images: results.length };
  }

  const api = { readImages, parseResult, merge, detectCourse, detectDate, linesFromResult };
  if(typeof module !== 'undefined' && module.exports) module.exports = api;
  root.CUPScan = api;
})(typeof window !== 'undefined' ? window : globalThis);
