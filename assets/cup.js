/* ACEL CUP – felles oppførsel for menyen.
   Markerer aktiv side og viser hvem som er innlogget, uten ekstra kall mot Supabase. */
(function(){
  const AUTH_KEY = 'sb-geduwhzlwdphouslxhsd-auth-token';

  function currentPage(){
    const file = (location.pathname.split('/').pop() || 'index.html').replace('.html','');
    return file || 'index';
  }

  function readSession(){
    try{
      const raw = localStorage.getItem(AUTH_KEY);
      if(!raw) return null;
      const data = JSON.parse(raw);
      const session = data.currentSession || data;
      if(!session || !session.user) return null;
      return session;
    }catch(e){ return null; }
  }

  function firstName(){
    try{
      const name = localStorage.getItem('cup.profileName') || '';
      return name.trim().split(/\s+/)[0] || '';
    }catch(e){ return ''; }
  }

  function updateNav(){
    const page = currentPage();
    document.querySelectorAll('[data-page]').forEach(a => {
      if(a.dataset.page === page) a.setAttribute('aria-current','page');
      else a.removeAttribute('aria-current');
    });

    const session = readSession();
    const raw = session ? (firstName() || (session.user.email || "Konto").split("@")[0]) : "Logg inn";
    const label = raw.charAt(0).toUpperCase() + raw.slice(1);
    document.querySelectorAll('[data-auth-label]').forEach(n => { n.textContent = label; });
    document.querySelectorAll('[data-auth-link]').forEach(a => {
      a.setAttribute('title', session ? `Innlogget som ${session.user.email}` : 'Logg inn');
    });
  }

  window.CUP = window.CUP || {};
  window.CUP.refreshNav = updateNav;
  window.CUP.escape = function(value){
    return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  };

  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', updateNav);
  else updateNav();
  window.addEventListener('storage', updateNav);
})();

/* ---------- Sesong og baneåpning ----------
   data/baneapning.json styrer hvilken sesong som vises og nedtellingen til baneåpning.
   Filen oppdateres når nye åpningsdatoer blir kjent. */
(function(){
  const CUP = window.CUP = window.CUP || {};
  let configPromise = null;

  CUP.loadSeasonConfig = function(){
    if(!configPromise){
      configPromise = fetch('data/baneapning.json', { cache: 'no-cache' })
        .then(r => r.ok ? r.json() : null)
        .catch(() => null)
        .then(cfg => cfg || { sesong: new Date().getFullYear(), baner: [] });
    }
    return configPromise;
  };

  const yearOf = r => Number(String(r?.date || '').slice(0, 4)) || null;
  CUP.yearOf = yearOf;

  CUP.seasonYears = function(rounds, cfg){
    const years = new Set((rounds || []).map(yearOf).filter(Boolean));
    if(cfg?.sesong) years.add(Number(cfg.sesong));
    return [...years].sort((a, b) => b - a);
  };

  // Velger sesong: ?sesong= i adressen, ellers inneværende sesong hvis den har runder, ellers siste sesong med runder.
  CUP.pickSeason = function(rounds, cfg){
    const fromUrl = Number(new URLSearchParams(location.search).get('sesong'));
    if(fromUrl) return fromUrl;
    return Number(cfg?.sesong) || new Date().getFullYear();
  };

  // Arkivknapp: lenker til tidligere sesonger (?sesong=ÅÅÅÅ), og tilbake til inneværende.
  CUP.archiveHtml = function(rounds, cfg, active){
    const current = Number(cfg?.sesong) || new Date().getFullYear();
    const past = CUP.seasonYears(rounds, cfg).filter(y => y < current);
    const base = location.pathname.split('/').pop() || 'index.html';
    const keep = new URLSearchParams(location.search);
    const url = y => { const q = new URLSearchParams(keep); if(y === current) q.delete('sesong'); else q.set('sesong', y); const qs = q.toString(); return base + (qs ? '?' + qs : ''); };
    const items = past.length
      ? past.map(y => `<a href="${url(y)}"${y === active ? ' aria-current="true"' : ''}>Sesong ${y}</a>`).join('')
      : '<span class="cup-archive__empty">Ingen tidligere sesonger ennå</span>';
    const back = active !== current ? `<a class="cup-archive__back" href="${url(current)}">← Til sesong ${current}</a>` : '';
    return `${back}<details class="cup-archive"><summary>Arkiv</summary><div class="cup-archive__menu">${items}</div></details>`;
  };

  CUP.daysUntil = function(isoDate){
    if(!isoDate) return null;
    const [y, m, d] = isoDate.split('-').map(Number);
    const target = new Date(y, m - 1, d);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((target - today) / 86400000);
  };
})();
