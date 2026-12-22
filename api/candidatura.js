import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

// A Vercel recusa requisições acima de 4,5 MB, por isso o currículo vai até 4 MB.
const LIMITE_CV = 4 * 1024 * 1024;
const BUCKET = 'curriculos';

const TIPOS = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
const FORMACOES = ['Completo', 'Cursando', 'Completo em outra área', 'Não tenho'];
const ATUACOES = ['Agência', 'Marketing interno', 'Agência e marketing interno', 'Ainda não trabalhei'];
const EXPERIENCIAS = ['Menos de 1 ano', '1 a 2 anos', '3 a 5 anos', 'Mais de 5 anos'];
const AREAS = [
  'Redes sociais', 'Tráfego pago', 'Conteúdo e copy', 'SEO',
  'E-mail e CRM', 'Dados e métricas', 'Design', 'Eventos',
];

const responder = (status, corpo) => Response.json(corpo, { status });

// Confere o começo do arquivo, porque a extensão pode ser trocada.
function conteudoConfere(ext, bytes) {
  if (ext === 'pdf') return bytes.subarray(0, 1024).includes('%PDF-');
  if (ext === 'docx') return bytes.subarray(0, 4).toString('hex') === '504b0304';
  return bytes.subarray(0, 4).toString('hex') === 'd0cf11e0';
}

function validar(form) {
  const texto = campo => {
    const v = form.get(campo);
    return typeof v === 'string' ? v.trim() : '';
  };
  const dados = {
    nome: texto('nome'),
    email: texto('email').toLowerCase(),
    telefone: texto('telefone').replace(/\D/g, ''),
    cidade: texto('cidade'),
    formacao: texto('formacao'),
    atuacao: texto('atuacao'),
    experiencia: texto('experiencia'),
    areas: [...new Set(form.getAll('areas'))],
    linkedin: texto('linkedin') || null,
    portfolio: texto('portfolio') || null,
    mensagem: texto('mensagem') || null,
  };

  let erro = '';
  if (!/\S+\s+\S+/.test(dados.nome) || dados.nome.length > 100) erro = 'Confira o nome completo.';
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(dados.email) || dados.email.length > 150) erro = 'Confira o e-mail.';
  else if (!/^\d{10,11}$/.test(dados.telefone)) erro = 'Confira o WhatsApp com DDD.';
  else if (!dados.cidade || dados.cidade.length > 80) erro = 'Confira a cidade.';
  else if (!FORMACOES.includes(dados.formacao)) erro = 'Escolha sua formação.';
  else if (!ATUACOES.includes(dados.atuacao)) erro = 'Escolha onde você já trabalhou.';
  else if (!EXPERIENCIAS.includes(dados.experiencia)) erro = 'Escolha o tempo de experiência.';
  else if (!dados.areas.length || !dados.areas.every(a => AREAS.includes(a))) erro = 'Escolha pelo menos uma área.';
  else if ((dados.linkedin?.length ?? 0) > 200 || (dados.portfolio?.length ?? 0) > 200) erro = 'Use links com até 200 caracteres.';
  else if ((dados.mensagem?.length ?? 0) > 1000) erro = 'Encurte o texto sobre seu resultado.';
  else if (texto('consentimento') !== 'sim') erro = 'Precisamos da sua autorização para receber o currículo.';
  return { dados, erro };
}

export async function POST(request) {
  let form;
  try {
    form = await request.formData();
  } catch {
    return responder(400, { erro: 'Não foi possível ler o formulário. Tente de novo.' });
  }

  // Campo invisível: só robôs preenchem. Finge sucesso e descarta.
  if (form.get('confirmar_url')) return responder(200, { ok: true });

  const { dados, erro } = validar(form);
  if (erro) return responder(400, { erro });

  const cv = form.get('cv');
  if (!cv || typeof cv === 'string' || !cv.size) return responder(400, { erro: 'Anexe seu currículo.' });
  if (cv.size > LIMITE_CV) return responder(413, { erro: 'O arquivo passa de 4 MB. Envie uma versão menor.' });
  const ext = cv.name.split('.').pop().toLowerCase();
  const bytes = Buffer.from(await cv.arrayBuffer());
  if (!Object.hasOwn(TIPOS, ext) || !conteudoConfere(ext, bytes)) {
    return responder(400, { erro: 'O currículo precisa ser um arquivo PDF, DOC ou DOCX válido.' });
  }

  const { SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
    console.error('Faltam SUPABASE_URL ou SUPABASE_SECRET_KEY nas variáveis de ambiente.');
    return responder(500, { erro: 'O envio está fora do ar no momento. Tente mais tarde.' });
  }
  const falha = () => responder(502, { erro: 'Não foi possível salvar sua candidatura. Tente de novo em instantes.' });

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const agora = new Date().toISOString();
    const apelido = dados.nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
    const caminho = `${agora.slice(0, 7)}/${apelido || 'candidato'}-${randomUUID()}.${ext}`;

    const envio = await supabase.storage.from(BUCKET).upload(caminho, bytes, { contentType: TIPOS[ext] });
    if (envio.error) {
      console.error('Falha ao salvar o currículo:', envio.error.message);
      return falha();
    }

    const registro = await supabase.from('candidaturas').insert({
      ...dados,
      cv_caminho: caminho,
      cv_nome: cv.name.slice(0, 255),
      consentimento_em: agora,
    });
    if (registro.error) {
      console.error('Falha ao salvar a candidatura:', registro.error.message);
      const limpeza = await supabase.storage.from(BUCKET).remove([caminho]);
      if (limpeza.error) console.error('Currículo sem candidatura no bucket:', caminho);
      return falha();
    }
    return responder(201, { ok: true });
  } catch (e) {
    console.error('Erro inesperado:', e.message);
    return falha();
  }
}
