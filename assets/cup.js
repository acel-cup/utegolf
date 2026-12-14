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
