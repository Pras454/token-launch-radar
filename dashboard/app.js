'use strict';
const R = window.RADAR;
const $ = (id) => document.getElementById(id);
const money = (n) => '$' + Math.round(n).toLocaleString('en-US');
const compact = (n) => {
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
  return '$' + Math.round(n);
};
const pct = (v) => (v === null ? 'n/a' : (v >= 0 ? '+' : '') + v.toFixed(1) + '%');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

$('modelVersion').textContent = R.model_version;
$('stats').innerHTML = [
  [R.board_size, 'protocols ranked'],
  [R.watchlist_size + '/' + R.watchlist_size, 'watchlist covered'],
  [R.early_size, 'early finds'],
  [R.global_multiple + 'x', 'global comp multiple'],
].map(([v, l]) => '<div class="stat"><b>' + v + '</b><span>' + l + '</span></div>').join('');

const cats = [...new Set(R.rows.map((r) => r.category || 'Uncategorised'))].sort();
$('cat').innerHTML = '<option value="">All categories</option>' + cats.map((c) => '<option>' + esc(c) + '</option>').join('');
const chains = [...new Set(R.rows.flatMap((r) => r.chains))].sort();
$('chain').innerHTML = '<option value="">All chains</option>' + chains.map((c) => '<option>' + esc(c) + '</option>').join('');

let shown = 60;
let selected = R.rows[0];

function filtered() {
  const q = $('q').value.trim().toLowerCase();
  const cat = $('cat').value;
  const chain = $('chain').value;
  const wl = $('wlOnly').checked;
  let list = R.rows.filter((r) =>
    (!q || r.name.toLowerCase().includes(q) || r.slug.includes(q)) &&
    (!cat || (r.category || 'Uncategorised') === cat) &&
    (!chain || r.chains.includes(chain)) &&
    (!wl || r.watchlist));
  const sort = $('sort').value;
  if (sort === 'tvl') list = [...list].sort((a, b) => b.tvl_usd - a.tvl_usd);
  if (sort === 'growth') list = [...list].sort((a, b) => (b.change_7d ?? -999) - (a.change_7d ?? -999));
  if (sort === 'age') list = [...list].sort((a, b) => (b.age_days ?? -1) - (a.age_days ?? -1));
  return list;
}

function bar(label, value, max) {
  const w = Math.max(3, Math.min(100, (value / max) * 100));
  return '<div class="blabel"><span>' + label + '</span><b>' + value + '</b></div><div class="bar"><i style="width:' + w + '%"></i></div>';
}

function renderDetail(r) {
  if (!r) { $('detail').innerHTML = '<p class="meta">No protocol matches the current filter.</p>'; return; }
  const m = r.model;
  $('detail').innerHTML =
    '<h2>#' + r.rank + ' ' + esc(r.name) + (r.watchlist ? '<span class="tag">watchlist</span>' : '<span class="tag">early</span>') + '</h2>' +
    '<div class="meta">' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.join(', ') || 'chain unlisted') + ' · slug ' + esc(r.slug) + '</div>' +
    '<div class="kv">' +
    '<span>Implied launch value</span><b>' + money(r.implied_value_usd) + '</b>' +
    '<span>TVL</span><b>' + money(r.tvl_usd) + '</b>' +
    '<span>7-day TVL change</span><b>' + pct(r.change_7d) + '</b>' +
    '<span>Tracked since</span><b>' + (r.listed_at || 'unreported') + (r.age_days !== null ? ' (' + r.age_days + ' days)' : '') + '</b>' +
    '<span>Model confidence</span><b>' + m.confidence + '</b></div>' +
    '<h3>Why this value</h3>' +
    bar('Category multiple (' + (m.comps_used ? m.comps_used + ' live comps' : 'global median') + ')', m.category_multiple + 'x', 2.5) +
    bar('Growth adjustment', m.growth_multiplier + 'x', 1.6) +
    bar('Age adjustment', m.age_multiplier + 'x', 1.3) +
    bar('Chain-breadth adjustment', m.breadth_multiplier + 'x', 1.2) +
    '<p class="meta">' + money(r.tvl_usd) + ' TVL x ' + m.category_multiple + ' x ' + m.growth_multiplier + ' x ' + m.age_multiplier + ' x ' + m.breadth_multiplier + ' = ' + money(r.implied_value_usd) + '.</p>' +
    '<h3>Farm plan</h3><ol class="steps">' + r.farm_steps.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>';
}

function render() {
  const list = filtered();
  $('count').textContent = list.length + ' of ' + R.rows.length + ' protocols';
  const page = list.slice(0, shown);
  $('rows').innerHTML = page.map((r) =>
    '<div class="row' + (selected && r.slug === selected.slug ? ' sel' : '') + '" data-slug="' + esc(r.slug) + '">' +
    '<span class="rank">' + r.rank + '</span>' +
    '<span class="name"><b>' + esc(r.name) + (r.watchlist ? '<span class="tag">watchlist</span>' : '') + '</b><small>' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains[0] || '') + '</small></span>' +
    '<span class="num">' + compact(r.tvl_usd) + '</span>' +
    '<span class="num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg') + '">' + pct(r.change_7d) + '</span>' +
    '<span class="num"><b>' + compact(r.implied_value_usd) + '</b></span>' +
    '<span class="dot ' + r.model.confidence + '" title="confidence ' + r.model.confidence + '"></span></div>'
  ).join('') || '<div class="row">No matches. Loosen the filter.</div>';
  $('more').style.display = list.length > shown ? '' : 'none';
  for (const el of document.querySelectorAll('.row[data-slug]')) {
    el.addEventListener('click', () => {
      selected = R.rows.find((r) => r.slug === el.dataset.slug);
      render();
    });
  }
  if (selected && !list.some((r) => r.slug === selected.slug)) selected = list[0];
  renderDetail(selected);
}

for (const id of ['q', 'cat', 'chain', 'sort', 'wlOnly']) {
  $(id).addEventListener('input', () => { shown = 60; render(); });
  $(id).addEventListener('change', () => { shown = 60; render(); });
}
$('more').addEventListener('click', () => { shown += 60; render(); });

$('multiples').innerHTML = R.multiples.map((m) =>
  '<div class="mrow"><span>' + esc(m.category) + '</span><b>' + m.multiple + 'x</b><span>' + m.comps + ' comps</span></div>'
).join('') + '<div class="mrow"><span>Global fallback</span><b>' + R.global_multiple + 'x</b><span>all live</span></div>';

$('live').innerHTML = R.live.map((p) =>
  '<div class="mrow"><span>' + esc(p.name) + '</span><b>' + compact(p.mcap_usd) + '</b><span>' + p.ratio + 'x TVL</span></div>'
).join('');

$('foot').textContent = 'Snapshot as of ' + R.as_of + ' (' + R.source + '). Watchlist floor ' + money(R.floor_usd) + ' TVL. Board: ' + R.board_size + ' pre-token protocols (' + R.watchlist_size + ' watchlist + ' + R.early_size + ' early).';

render();
