// api/concursos.js — Consulta ao vivo as páginas oficiais dos concursos (Vercel, Node.js)
// Só aceita ids da lista abaixo, então a rota não pode ser usada para acessar outros sites.

const SITES = {
  enem: 'https://www.gov.br/inep/pt-br/areas-de-atuacao/avaliacao-e-exames-educacionais/enem',
  ssa: 'http://processodeingresso.upe.pe.gov.br/',
  gm: 'https://www.educacao.pe.gov.br/',
  sisu: 'https://acessounico.mec.gov.br/sisu',
  prouni: 'https://acessounico.mec.gov.br/prouni',
  pec: 'https://www.educacao.pe.gov.br/',
  fies: 'https://acessounico.mec.gov.br/fies',
  uwc: 'https://www.uwc.org.br/',
  afs: 'https://www.afs.org.br/'
};

const RELEVANT = /edital|\.pdf|inscri|resultado|gabarito|isen[cç]|cronograma|calend[aá]rio|manual|comunicado/i;
const CLOSED = /inscri[çc][õo]es\s+(?:est[aã]o\s+)?(?:encerrad|finalizad)|per[ií]odo\s+de\s+inscri[çc][õo]es\s+encerrad/i;
const OPEN = /inscri[çc][õo]es\s+(?:est[aã]o\s+)?abertas|inscreva-se/i;

const strip = (h) =>
  h
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=3600');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: 'method_not_allowed' });
  }

  const id = String((req.query && req.query.id) || '');
  const base = SITES[id];
  if (!base) return res.status(400).json({ ok: false, error: 'unknown_id' });

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);

  try {
    const r = await fetch(base, {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; CorreQueDaBot/1.0; +estudo escolar)',
        Accept: 'text/html,application/xhtml+xml'
      }
    });
    if (!r.ok) return res.status(502).json({ ok: false, error: 'site_unavailable' });

    const html = (await r.text()).slice(0, 1500000);
    const finalUrl = r.url || base;
    const text = strip(html);

    const links = [];
    const seen = new Set();
    const re = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = re.exec(html)) && links.length < 12) {
      const label = strip(m[2]).slice(0, 90);
      if (!label || !(RELEVANT.test(label) || RELEVANT.test(m[1]))) continue;
      let u;
      try {
        u = new URL(m[1], finalUrl);
      } catch (e) {
        continue;
      }
      if (u.protocol !== 'https:' && u.protocol !== 'http:') continue;
      const href = u.toString();
      if (seen.has(href)) continue;
      seen.add(href);
      links.push({ t: label, u: href });
    }

    const status = CLOSED.test(text) ? 'encerrado' : OPEN.test(text) ? 'aberto' : 'indefinido';
    return res.status(200).json({
      ok: true,
      id,
      status,
      links,
      src: new URL(finalUrl).host,
      at: Date.now()
    });
  } catch (e) {
    return res.status(502).json({ ok: false, error: 'fetch_failed' });
  } finally {
    clearTimeout(timer);
  }
};
