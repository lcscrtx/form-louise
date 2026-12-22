-- Tabela das candidaturas e bucket privado dos currículos.
-- Só a API (chave secreta) lê e grava. O navegador do candidato não acessa o banco.

create table public.candidaturas (
  id uuid primary key default gen_random_uuid(),
  criado_em timestamptz not null default now(),
  vaga text not null default 'Analista de Marketing',
  nome text not null check (char_length(nome) <= 100),
  email text not null check (char_length(email) <= 150),
  telefone text not null check (telefone ~ '^[0-9]{10,11}$'),
  cidade text not null check (char_length(cidade) <= 80),
  formacao text not null,
  atuacao text not null,
  experiencia text not null,
  areas text[] not null check (cardinality(areas) > 0),
  linkedin text check (char_length(linkedin) <= 200),
  portfolio text check (char_length(portfolio) <= 200),
  mensagem text check (char_length(mensagem) <= 1000),
  cv_caminho text not null unique,
  cv_nome text not null,
  consentimento_em timestamptz not null
);

comment on column public.candidaturas.formacao is 'Superior em Publicidade';
comment on column public.candidaturas.cv_caminho is 'Caminho do arquivo no bucket curriculos';
comment on column public.candidaturas.consentimento_em is 'Quando o candidato autorizou o uso dos dados';

create index candidaturas_criado_em_idx on public.candidaturas (criado_em desc);

-- RLS ligado e sem políticas: acesso público bloqueado.
alter table public.candidaturas enable row level security;
revoke all on public.candidaturas from anon, authenticated;
grant select, insert, update, delete on public.candidaturas to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'curriculos', 'curriculos', false, 4194304,
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
);
