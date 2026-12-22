import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const BUCKET = 'curriculos';
const COOKIE = 'painel';
const DURACAO = 12 * 60 * 60; // 12 horas, em segundos
const SENHA_MINIMA = 12;
const COLUNAS = 'id, criado_em, nome, email, telefone, cidade, formacao, atuacao, experiencia, areas, linkedin, portfolio, mensagem, cv_nome';

const responder = (status, corpo, extras = {}) =>
  Response.json(corpo, { status, headers: { 'Cache-Control': 'no-store', ...extras } });

const hash = v => createHash('sha256').update(v).digest();
const iguais = (a, b) => timingSafeEqual(hash(a), hash(b));

// A assinatura usa a senha: trocar a senha derruba todos os acessos abertos.
const assinar = expira =>
  createHmac('sha256', `${process.env.SUPABASE_SECRET_KEY}:${process.env.PAINEL_SENHA}`).update(String(expira)).digest('hex');

const cookie = (valor, duracao) =>
  `${COOKIE}=${valor}; Max-Age=${duracao}; Path=/api/painel; HttpOnly; Secure; SameSite=Strict`;

function configurado() {
  const { SUPABASE_URL, SUPABASE_SECRET_KEY, PAINEL_SENHA } = process.env;
  if (SUPABASE_URL && SUPABASE_SECRET_KEY && (PAINEL_SENHA?.length ?? 0) >= SENHA_MINIMA) return true;
  console.error(`Confira SUPABASE_URL, SUPABASE_SECRET_KEY e PAINEL_SENHA (mínimo de ${SENHA_MINIMA} caracteres).`);
  return false;
}
const semConfiguracao = () => responder(500, { erro: 'O painel ainda não foi configurado.' });

function autorizado(request) {
  const par = (request.headers.get('cookie') || '').split(/;\s*/).find(c => c.startsWith(COOKIE + '='));
  const [expira, assinatura] = (par || '').slice(COOKIE.length + 1).split('.');
  if (!/^\d+$/.test(expira) || !assinatura) return false;
  return Number(expira) > Date.now() / 1000 && iguais(assinatura, assinar(expira));
}

// Entrar
export async function POST(request) {
  if (!configurado()) return semConfiguracao();
  const { senha } = await request.json().catch(() => ({})) ?? {};
  if (typeof senha !== 'string' || !iguais(senha, process.env.PAINEL_SENHA)) {
    await new Promise(r => setTimeout(r, 1000)); // atrasa tentativas em série
    return responder(401, { erro: 'Senha incorreta.' });
  }
  const expira = Math.floor(Date.now() / 1000) + DURACAO;
  return responder(200, { ok: true }, { 'Set-Cookie': cookie(`${expira}.${assinar(expira)}`, DURACAO) });
}

// Sair
export function DELETE() {
  return responder(200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
}

// Listar candidaturas ou, com ?cv=<id>, abrir o currículo
export async function GET(request) {
  if (!configurado()) return semConfiguracao();
  if (!autorizado(request)) return responder(401, { erro: 'Entre com a senha para continuar.' });

  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const id = new URL(request.url, 'http://localhost').searchParams.get('cv');

  try {
    if (id !== null) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) return responder(400, { erro: 'Candidatura inválida.' });
      const { data, error } = await supabase.from('candidaturas').select('cv_caminho').eq('id', id).maybeSingle();
      if (error) throw error;
      if (!data) return responder(404, { erro: 'Candidatura não encontrada.' });
      const link = await supabase.storage.from(BUCKET).createSignedUrl(data.cv_caminho, 60);
      if (link.error) throw link.error;
      return new Response(null, {
        status: 302,
        headers: { Location: link.data.signedUrl, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
      });
    }

    const { data, error, count } = await supabase.from('candidaturas')
      .select(COLUNAS, { count: 'exact' })
      .order('criado_em', { ascending: false })
      .limit(1000);
    if (error) throw error;
    return responder(200, { candidaturas: data, total: count ?? data.length });
  } catch (e) {
    console.error('Falha no painel:', e.message);
    return responder(502, { erro: 'Não foi possível buscar os dados no Supabase. Tente de novo.' });
  }
}
