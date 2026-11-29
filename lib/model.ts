// Token launch radar model, version "comps-2".
//
// One sealed snapshot in, one ranked board out. A protocol is pre-token when its snapshot record
// carries no market cap, no CoinGecko id and no symbol. The board ranks pre-token protocols only;
// protocols whose token already trades are never ranked, they are the pricing evidence.
//
// Implied value is a comparable-companies estimate built from the snapshot itself:
//
//   multiple   = median market-cap / TVL of live-token protocols in the same category
//                (global median when a category has fewer than three live comps), clamped 0.08..2.5
//   growthAdj  = 1 + clamp(change_7d, -50, 100) / 100 * 0.35     (missing change: 1.0)
//   ageAdj     = 0.85 + 0.30 * min(age_days, 1460) / 1460        (unknown age: 0.97)
//   breadthAdj = 1 + min(chain_count - 1, 4) * 0.02
//   implied    = max(1, round(tvl_usd * multiple * growthAdj * ageAdj * breadthAdj))
//
// Every input is a snapshot figure; no protocol name is special-cased. The watchlist is the floor:
// every watchlist slug is on the board. Wrapped, staked, bridged and exchange products are kept off
// the board with the same exclusion rule the snapshot's watchlist uses, because their token value
// already trades through a parent asset.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'comps-2';

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  implied_value_usd: number;
  model: {
    category_multiple: number;
    comps_used: number;
    growth_multiplier: number;
    age_multiplier: number;
    breadth_multiplier: number;
    confidence: 'high' | 'medium' | 'low';
  };
  farm_steps: string[];
}

export interface CategoryMultiple {
  category: string;
  multiple: number;
  comps: number;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  global_multiple: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  multiples: CategoryMultiple[];
  rows: BoardRow[];
  live: { slug: string; name: string; category: string | null; tvl_usd: number; mcap_usd: number; ratio: number }[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** The watchlist's own exclusion rule: a wrapped, staked, bridged or exchange product is not a launch candidate. */
export function isLaunchCandidate(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (VERSIONED.test(p.name)) return false;
  return true;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Median market-cap / TVL from live-token protocols, per category and globally. */
export function categoryMultiples(snapshot: Snapshot): { global: number; byCategory: Map<string, CategoryMultiple> } {
  const ratios: number[] = [];
  const perCategory = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (isPreToken(p) || p.category === 'CEX') continue;
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio) || ratio <= 0) continue;
    ratios.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const list = perCategory.get(key) ?? [];
    list.push(ratio);
    perCategory.set(key, list);
  }
  const global = ratios.length > 0 ? clamp(median(ratios), 0.08, 2.5) : 0.25;
  const byCategory = new Map<string, CategoryMultiple>();
  for (const [category, list] of perCategory) {
    if (list.length >= 3) byCategory.set(category, { category, multiple: round4(clamp(median(list), 0.08, 2.5)), comps: list.length });
  }
  return { global: round4(global), byCategory };
}

interface Scored {
  p: SnapshotProtocol;
  implied: number;
  multiple: number;
  comps: number;
  growthMult: number;
  ageMult: number;
  breadthMult: number;
  age: number | null;
  confidence: 'high' | 'medium' | 'low';
}

function score(p: SnapshotProtocol, snapshot: Snapshot, multiples: { global: number; byCategory: Map<string, CategoryMultiple> }): Scored {
  const age = ageDays(snapshot.as_of, p.listed_at);
  const cat = multiples.byCategory.get(p.category ?? 'Uncategorised');
  const multiple = cat?.multiple ?? multiples.global;
  const comps = cat?.comps ?? 0;
  const growthMult = p.change_7d === null ? 1 : 1 + (clamp(p.change_7d, -50, 100) / 100) * 0.35;
  const ageMult = age === null ? 0.97 : 0.85 + 0.3 * (clamp(age, 0, 1460) / 1460);
  const breadthMult = 1 + Math.min(Math.max(p.chains.length - 1, 0), 4) * 0.02;
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growthMult * ageMult * breadthMult));
  const missing = (p.change_7d === null ? 1 : 0) + (p.listed_at === null ? 1 : 0) + (comps === 0 ? 1 : 0);
  const confidence = missing === 0 ? 'high' : missing === 1 ? 'medium' : 'low';
  return { p, implied, multiple, comps, growthMult, ageMult, breadthMult, age, confidence };
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 250_000_000) return 150;
  if (p.tvl_usd >= 50_000_000) return 100;
  return 50;
}

function gasFor(chain: string): string {
  if (chain === 'Ethereum') return 'about $6 to $15 of gas';
  if (chain === 'Bitcoin') return 'about $2 to $6 of network fees';
  return 'about $0.10 to $2 of gas';
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

function mainAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain}, then borrow a small amount against it and repay it the same week.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged')) return `Add $${capital} of liquidity to ${name}'s deepest pool on ${chain} and leave the position in place.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Deposit $${capital} of USDC as margin on ${name}, open one small position, and close it after a day.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the vault shares in the same wallet.`;
  if (c.includes('rwa')) return `Buy or mint $${capital} of ${name}'s yield asset on ${chain} and hold it in the farming wallet.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and keep it there.`;
  if (c.includes('prediction')) return `Fund the wallet with $${capital} and take one small position in a ${name} market.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover through ${name} on ${chain} and keep the policy active.`;
  if (c.includes('nft')) return `Buy one floor item through ${name} on ${chain} for under $${capital} and keep it in the wallet.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} through its own app and keep the position open.`;
}

function secondAction(p: SnapshotProtocol, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp')) return `Vote once in ${name}'s governance or gauge system if the app offers it, from the same wallet.`;
  if (c.includes('dex') || c.includes('yield')) return `Make three small swaps on ${name} on ${chain} across different weeks so the wallet reads as a returning user.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Trade once more on ${name} two weeks later with the same margin wallet, win or lose.`;
  return `Use a second ${name} feature on ${chain} (a second pool, vault or market) so the wallet is not a one-transaction account.`;
}

function step(text: string, cost: string, time: string): string {
  let s = `${text} Cost: ${cost}. Time: ${time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Keep the position and recheck the protocol's own page.`;
  return s;
}

export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = gasFor(chain);
  return [
    step(`Open ${p.name} only from its official site or app link, and use a fresh wallet that holds just the farming funds.`, `${gas} for the first transaction`, '5 minutes'),
    step(mainAction(p, capital, chain), `$${capital} of capital plus ${gas}`, '15 minutes to set up'),
    step(secondAction(p, chain), gas, '10 minutes'),
    step(`Repeat one qualifying action every week (a deposit, swap, vote or trade) so activity spans several snapshots.`, `${gas} a week`, '10 minutes a week'),
    step(`Hold the position at least ${hold} days before withdrawing, and avoid round-tripping the same funds in and out.`, `the $${capital} stays deployed`, `${hold} days`),
    step(`Check rewards only on the protocol's own points page, log every transaction, and never pay a fee to claim.`, 'nothing to check or log', '10 minutes'),
  ];
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const multiples = categoryMultiples(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isLaunchCandidate(p)) chosen.set(p.slug, p);
  }
  const scored = [...chosen.values()].map((p) => score(p, snapshot, multiples));
  scored.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1));
  const board: BoardRow[] = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.age,
    watchlist: watchlist.has(s.p.slug),
    implied_value_usd: s.implied,
    model: {
      category_multiple: s.multiple,
      comps_used: s.comps,
      growth_multiplier: round4(s.growthMult),
      age_multiplier: round4(s.ageMult),
      breadth_multiplier: round4(s.breadthMult),
      confidence: s.confidence,
    },
    farm_steps: farmSteps(s.p, s.age),
  }));
  const live = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX' && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, 12)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd!, ratio: round4(p.mcap_usd! / p.tvl_usd) }));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    global_multiple: multiples.global,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !r.watchlist).length,
    live_size: live.length,
    multiples: [...multiples.byCategory.values()].sort((a, b) => b.comps - a.comps || (a.category < b.category ? -1 : 1)),
    rows: board,
    live,
  };
  return { board, radar };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100) return `the board holds ${board.length} rows, under the 100-row floor`;
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (r.rank !== i + 1) return `rank ${i + 1} is ${r.rank}`;
    if (i > 0 && r.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'all rows share one implied value';
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
