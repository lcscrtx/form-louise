import { createHash, timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

// O plano Free do Supabase pausa projetos com pouca atividade no banco.
// Os crons do vercel.json chamam esta rota algumas vezes por dia para evitar isso.

const responder = (status, corpo) =>
  Response.json(corpo, { status, headers: { 'Cache-Control': 'no-store' } });

const hash = v => createHash('sha256').update(v).digest();
const iguais = (a, b) => timingSafeEqual(hash(a), hash(b));

export async function GET(request) {
  const { SUPABASE_URL, SUPABASE_SECRET_KEY, CRON_SECRET } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY || !CRON_SECRET) {
    console.error('Faltam SUPABASE_URL, SUPABASE_SECRET_KEY ou CRON_SECRET nas variáveis de ambiente.');
    return responder(500, { ok: false });
  }
  // A Vercel envia o CRON_SECRET neste cabeçalho.
  if (!iguais(request.headers.get('authorization') || '', `Bearer ${CRON_SECRET}`)) {
    return responder(401, { ok: false });
  }

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await supabase.from('candidaturas').select('id').limit(1);
    if (error) throw error;
    console.log('Supabase ativo.');
    return responder(200, { ok: true });
  } catch (e) {
    console.error('Supabase não respondeu:', e.message);
    return responder(502, { ok: false });
  }
}
