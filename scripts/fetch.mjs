import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const MAX_PER_FEED = 4;
const MAX_TOTAL = 40; // 50 en total, 10 reservadas para noticias manuales

const pick = (block, tag) => {
  const m = block.match(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)</' + tag + '>'));
  return m ? m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim() : '';
};
// quita entidades HTML de los títulos: &#8217; &#039; &amp; ...
const decode = (s) => s
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&amp;/g, '&');
const linkOf = (block) => {
  const href = block.match(/<link[^>]*href="([^"]+)"/);
  return href ? href[1] : pick(block, 'link');
};

// feeds.csv: fuente,region,tipo,url,activo,estado,ultima_comprobacion (sin comas dentro de los campos)
const rows = readFileSync('feeds.csv', 'utf8').trim().split('\n').slice(1)
  .map((l) => l.split(','))
  .map(([fuente, region, tipo, url, activo]) => ({ fuente, region, tipo, url, activo }))
  .filter((f) => f.activo === 'si');

async function one(f) {
  try {
    const r = await fetch(f.url, { headers: { 'user-agent': 'mal-news-feeds/1.0' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) return { ...f, error: 'HTTP ' + r.status, items: [] };
    const xml = await r.text();
    const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/(item|entry)>/g) || [];
    const items = blocks.map((b) => ({
      fuente: f.fuente,
      region: f.region,
      tipo: f.tipo,
      title: decode(pick(b, 'title')),
      link: linkOf(b),
      date: pick(b, 'pubDate') || pick(b, 'updated') || pick(b, 'published'),
    })).filter((i) => i.link)
      .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0))
      .slice(0, MAX_PER_FEED);
    return { ...f, error: null, items };
  } catch (e) {
    return { ...f, error: String(e), items: [] };
  }
}

const results = await Promise.all(rows.map(one));
const all = results.flatMap((r) => r.items)
  .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0))
  .slice(0, MAX_TOTAL);

mkdirSync('data', { recursive: true });
writeFileSync('data/feeds.json', JSON.stringify({
  generated: new Date().toISOString(),
  max_total: MAX_TOTAL,
  max_per_feed: MAX_PER_FEED,
  items: all,
  feeds_status: results.map((r) => ({ fuente: r.fuente, error: r.error, n: r.items.length })),
}, null, 2));
console.log('items:', all.length, 'feeds con error:', results.filter((r) => r.error).length);
