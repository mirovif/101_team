const menu = document.querySelector('.menu-toggle');
const sidebar = document.querySelector('.sidebar');
const links = [...document.querySelectorAll('.toc-link')];
const search = document.querySelector('#section-search');
const count = document.querySelector('#search-count');
const closeMenu = () => { sidebar.classList.remove('is-open'); menu.setAttribute('aria-expanded', 'false'); };
menu.addEventListener('click', () => { const opened = sidebar.classList.toggle('is-open'); menu.setAttribute('aria-expanded', String(opened)); if (opened) search.focus(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && sidebar.classList.contains('is-open')) { closeMenu(); menu.focus(); } });
links.forEach(link => link.addEventListener('click', () => { if (matchMedia('(max-width:760px)').matches) closeMenu(); }));
const normalize = value => value.toLocaleLowerCase('ru').replaceAll('ё', 'е').trim();
search.addEventListener('input', () => { const query = normalize(search.value); let visible = 0; for (const link of links) { const shown = !query || normalize(link.textContent).includes(query); link.hidden = !shown; if (shown) visible++; } count.textContent = query ? `Найдено разделов: ${visible}` : ''; });
const headings = links.map(link => document.getElementById(link.hash.slice(1))).filter(Boolean);
let scheduled = false;
function updateReading() { const cutoff = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header')) + 65; const current = headings.reduce((last, heading) => heading.getBoundingClientRect().top <= cutoff ? heading : last, null); links.forEach(link => { const active = current && link.hash === '#' + current.id; link.classList.toggle('active', !!active); if (active) link.setAttribute('aria-current', 'location'); else link.removeAttribute('aria-current'); }); const distance = document.documentElement.scrollHeight - innerHeight; document.querySelector('.reading-progress').style.width = `${distance > 0 ? Math.min(100, scrollY / distance * 100) : 0}%`; scheduled = false; }
addEventListener('scroll', () => { if (!scheduled) { scheduled = true; requestAnimationFrame(updateReading); } }, {passive:true});
addEventListener('resize', updateReading);
document.fonts.ready.then(updateReading);
