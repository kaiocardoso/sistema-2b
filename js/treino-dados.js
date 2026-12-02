// Treinamentos: dados (cursos, equipe de frentistas, aulas assistidas e certificados)
import { db, ref, get, set, update, push, query, orderByChild, equalTo, serverTimestamp, CAMINHO, criarLogin } from "./firebase.js";
import { DOMINIO_LOGIN } from "./config.js";
import { chavePerfil } from "./dados.js";

const T = CAMINHO.treino;

// ---------- Usuário e login do frentista ----------
// "João da Silva" → "joaodasilva" (só letras sem acento, números e _)
export const limparUsuario = (u) => String(u || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/\s+/g, '').replace(/[^a-z0-9_]/g, '');
export const emailFrentista = (usuario, versao) => `f.${usuario}.${versao}@${DOMINIO_LOGIN}`;

// Antes de entrar: descobre a versão atual do login (muda quando a senha é redefinida)
export async function emailDoLoginFrentista(usuario) {
    const u = limparUsuario(usuario);
    if (!u) return null;
    const s = await get(ref(db, `${T}/logins/${u}`));
    return s.exists() ? emailFrentista(u, s.val()) : null;
}

// ---------- YouTube ----------
export function idYoutube(texto) {
    const t = String(texto || '').trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(t)) return t;
    const m = t.match(/(?:youtu\.be\/|[?&]v=|\/embed\/|\/shorts\/|\/live\/|\/v\/)([A-Za-z0-9_-]{11})/);
    return m ? m[1] : null;
}
export const capaYoutube = (id) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

// ---------- Cursos ----------
export const aulasEmOrdem = (curso) => Object.entries(curso?.aulas || {})
    .map(([id, a]) => ({ id, ...a })).sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0));

export async function buscarCursos() {
    const s = await get(ref(db, `${T}/cursos`));
    return Object.entries(s.val() || {}).map(([id, c]) => ({ id, ...c }))
        .sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0) || (a.criadoEm || 0) - (b.criadoEm || 0));
}

export function novoIdCurso() { return push(ref(db, `${T}/cursos`)).key; }
export function novoIdAula(curso) { return push(ref(db, `${T}/cursos/${curso}/aulas`)).key; }

export async function salvarCurso(id, curso) {
    await set(ref(db, `${T}/cursos/${id}`), curso);
}
export async function excluirCurso(id) {
    await set(ref(db, `${T}/cursos/${id}`), null);
}

// ---------- Equipe (frentistas) ----------
export async function buscarFrentistas(posto = null) {
    const r = posto ? query(ref(db, `${T}/frentistas`), orderByChild('posto'), equalTo(posto)) : ref(db, `${T}/frentistas`);
    const s = await get(r);
    return Object.entries(s.val() || {}).map(([usuario, f]) => ({ usuario, ...f }))
        .sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
}

export async function usuarioExiste(usuario) {
    const [a, b] = await Promise.all([get(ref(db, `${T}/frentistas/${usuario}`)), get(ref(db, `${T}/logins/${usuario}`))]);
    return a.exists() || b.exists();
}

// sem a lista "postos": o frentista não tem acesso aos dados de estoque e vendas do posto
const perfilFrentista = (usuario, nome, posto) => ({ papel: 'frentista', nome, usuario, posto });

export async function cadastrarFrentista({ usuario, nome, posto, senha }, quem) {
    if (await usuarioExiste(usuario)) throw new Error('Já existe um frentista com este usuário. Escolha outro.');
    const versao = 1;
    await criarLogin(emailFrentista(usuario, versao), senha);
    await update(ref(db), {
        [`perfis/${chavePerfil(emailFrentista(usuario, versao))}`]: perfilFrentista(usuario, nome, posto),
        [`${T}/frentistas/${usuario}`]: { nome, posto, versao, ativo: true, criadoEm: serverTimestamp(), criadoPor: quem },
        [`${T}/logins/${usuario}`]: versao
    });
}

// Nova senha = novo login (o antigo deixa de funcionar); aulas e certificados continuam
export async function redefinirSenha(f, senha) {
    const versao = Number(f.versao || 1) + 1;
    await criarLogin(emailFrentista(f.usuario, versao), senha);
    await update(ref(db), {
        [`perfis/${chavePerfil(emailFrentista(f.usuario, versao))}`]: perfilFrentista(f.usuario, f.nome, f.posto),
        [`perfis/${chavePerfil(emailFrentista(f.usuario, f.versao || 1))}`]: null,
        [`${T}/frentistas/${f.usuario}/versao`]: versao,
        [`${T}/frentistas/${f.usuario}/ativo`]: true,
        [`${T}/logins/${f.usuario}`]: versao
    });
}

export async function editarFrentista(f, nome, posto) {
    const atualiza = {
        [`${T}/frentistas/${f.usuario}/nome`]: nome,
        [`${T}/frentistas/${f.usuario}/posto`]: posto
    };
    if (f.ativo !== false) atualiza[`perfis/${chavePerfil(emailFrentista(f.usuario, f.versao || 1))}`] = perfilFrentista(f.usuario, nome, posto);
    await update(ref(db), atualiza);
}

// Desligado: perde o acesso; o histórico de aulas e certificados fica guardado
export async function desligarFrentista(f) {
    await update(ref(db), {
        [`perfis/${chavePerfil(emailFrentista(f.usuario, f.versao || 1))}`]: null,
        [`${T}/frentistas/${f.usuario}/ativo`]: false,
        [`${T}/logins/${f.usuario}`]: null
    });
}

// ---------- Aulas assistidas e certificados ----------
export async function buscarProgresso(usuario) {
    const s = await get(ref(db, `${T}/progresso/${usuario}`));
    return s.val() || {};
}
export async function buscarTodoProgresso() {
    const s = await get(ref(db, `${T}/progresso`));
    return s.val() || {};
}
export async function buscarCertificados(usuario) {
    const s = await get(ref(db, `${T}/certificados/${usuario}`));
    return s.val() || {};
}
export async function buscarTodosCertificados() {
    const s = await get(ref(db, `${T}/certificados`));
    return s.val() || {};
}

export async function marcarAssistida(usuario, curso, aula) {
    await set(ref(db, `${T}/progresso/${usuario}/${curso}/${aula}`), serverTimestamp());
}

export async function emitirCertificado(usuario, curso, nome) {
    const codigo = `2B-${usuario.slice(0, 4).toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;
    const cert = { em: serverTimestamp(), codigo, nome, curso: curso.titulo, horas: Number(curso.horas) || 0 };
    await set(ref(db, `${T}/certificados/${usuario}/${curso.id}`), cert);
    const s = await get(ref(db, `${T}/certificados/${usuario}/${curso.id}`));
    return s.val() || { ...cert, em: Date.now() };
}

// Quantas aulas de um curso a pessoa já assistiu (só conta aulas que ainda existem)
export function andamento(curso, progressoUsuario) {
    const aulas = aulasEmOrdem(curso);
    const feitas = aulas.filter(a => progressoUsuario?.[curso.id]?.[a.id]).length;
    return { total: aulas.length, feitas, pct: aulas.length ? feitas / aulas.length : 0, completo: aulas.length > 0 && feitas === aulas.length };
}
