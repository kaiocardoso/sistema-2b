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
// Função no posto (só para identificar: frentista, gerente, caixa...). O login é sempre do portal,
// separado do login de gerente/caixa do sistema, e não dá acesso a estoque e vendas.
// Senha do primeiro acesso (e de quando o administrador zera a senha); no primeiro acesso a pessoa cria a dela
export const SENHA_PADRAO = '12345678';
export const FUNCOES = { frentista: 'Frentista', gerente: 'Gerente', caixa: 'Caixa', outro: 'Outra função' };
const perfilFrentista = (usuario, nome, posto, funcao = 'frentista', senhaPadraoEm = undefined) => ({ papel: 'frentista', nome, usuario, posto, funcao, ...(senhaPadraoEm ? { senhaPadraoEm } : {}) });

export async function cadastrarFrentista({ usuario, nome, posto, senha = SENHA_PADRAO, funcao = 'frentista' }, quem) {
    if (await usuarioExiste(usuario)) throw new Error('Já existe alguém com este usuário no portal. Escolha outro.');
    const versao = 1;
    await criarLogin(emailFrentista(usuario, versao), senha);
    await update(ref(db), {
        [`perfis/${chavePerfil(emailFrentista(usuario, versao))}`]: perfilFrentista(usuario, nome, posto, funcao, senha === SENHA_PADRAO ? serverTimestamp() : undefined),
        [`${T}/frentistas/${usuario}`]: { nome, posto, funcao, versao, ativo: true, ...(senha === SENHA_PADRAO ? { senhaPadraoEm: serverTimestamp() } : {}), criadoEm: serverTimestamp(), criadoPor: quem },
        [`${T}/logins/${usuario}`]: versao
    });
}

// Nova senha = novo login (o antigo deixa de funcionar); aulas e certificados continuam
export async function redefinirSenha(f, senha = SENHA_PADRAO) {
    const versao = Number(f.versao || 1) + 1;
    await criarLogin(emailFrentista(f.usuario, versao), senha);
    await update(ref(db), {
        [`perfis/${chavePerfil(emailFrentista(f.usuario, versao))}`]: perfilFrentista(f.usuario, f.nome, f.posto, f.funcao || 'frentista', senha === SENHA_PADRAO ? serverTimestamp() : undefined),
        [`${T}/frentistas/${f.usuario}/senhaPadraoEm`]: senha === SENHA_PADRAO ? serverTimestamp() : null,
        [`perfis/${chavePerfil(emailFrentista(f.usuario, f.versao || 1))}`]: null,
        [`${T}/frentistas/${f.usuario}/versao`]: versao,
        [`${T}/frentistas/${f.usuario}/ativo`]: true,
        [`${T}/logins/${f.usuario}`]: versao
    });
}

export async function editarFrentista(f, nome, posto, funcao = f.funcao || 'frentista') {
    const atualiza = {
        [`${T}/frentistas/${f.usuario}/nome`]: nome,
        [`${T}/frentistas/${f.usuario}/posto`]: posto,
        [`${T}/frentistas/${f.usuario}/funcao`]: funcao
    };
    if (f.ativo !== false) {
        const k = `perfis/${chavePerfil(emailFrentista(f.usuario, f.versao || 1))}`;
        atualiza[`${k}/nome`] = nome; atualiza[`${k}/posto`] = posto; atualiza[`${k}/funcao`] = funcao;
    }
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

export async function emitirCertificado(usuario, curso, nome, nota = null) {
    const codigo = `2B-${usuario.slice(0, 4).toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;
    const cert = { em: serverTimestamp(), codigo, nome, curso: curso.titulo, horas: Number(curso.horas) || 0, ...(nota !== null ? { nota } : {}) };
    await set(ref(db, `${T}/certificados/${usuario}/${curso.id}`), cert);
    const s = await get(ref(db, `${T}/certificados/${usuario}/${curso.id}`));
    return s.val() || { ...cert, em: Date.now() };
}

// ---------- Módulos: o certificado sai quando a pessoa conclui todos os cursos do módulo ----------
export const MODULO_PADRAO = 'SISTEMA 2B';
export const nomeModulo = (c) => String(c?.modulo || MODULO_PADRAO).trim().replace(/\s+/g, ' ').toUpperCase();
export const idModulo = (nome) => 'm_' + String(nome).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
// cursos publicados agrupados por módulo, na ordem dos cursos
export function modulosDe(cursos) {
    const m = new Map();
    cursos.forEach(c => { const n = nomeModulo(c); if (!m.has(n)) m.set(n, { nome: n, id: idModulo(n), cursos: [] }); m.get(n).cursos.push(c); });
    return [...m.values()];
}
export function andamentoModulo(mod, progressoUsuario, provasUsuario) {
    const and = mod.cursos.map(c => andamento(c, progressoUsuario, provasUsuario));
    const feitos = and.filter(a => a.completo).length;
    const notas = and.filter(a => a.prova && a.nota !== null).map(a => a.nota);
    return { feitos, total: mod.cursos.length, completo: mod.cursos.length > 0 && feitos === mod.cursos.length,
        pct: and.length ? and.reduce((s, a) => s + a.pct, 0) / and.length : 0, media: notas.length ? Math.round(notas.reduce((s, x) => s + x, 0) / notas.length) : null };
}
export async function emitirCertificadoModulo(usuario, mod, nome, media = null) {
    const codigo = `2B-${usuario.slice(0, 4).toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;
    const cert = { em: serverTimestamp(), codigo, nome, curso: mod.nome, modulo: true, cursos: mod.cursos.map(c => c.titulo).slice(0, 30), ...(media !== null ? { nota: media } : {}) };
    await set(ref(db, `${T}/certificados/${usuario}/${mod.id}`), cert);
    const s = await get(ref(db, `${T}/certificados/${usuario}/${mod.id}`));
    return s.val() || { ...cert, em: Date.now() };
}

// ---------- Prova do curso ----------
export const questoesEmOrdem = (curso) => Object.entries(curso?.prova?.questoes || {})
    .map(([id, q]) => ({ id, ...q, alternativas: Array.isArray(q.alternativas) ? q.alternativas : Object.values(q.alternativas || {}) }))
    .sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0));
export const temProva = (curso) => questoesEmOrdem(curso).length > 0;
export const notaMinima = (curso) => Number(curso?.prova?.minimo) || 70;

export async function buscarProvas(usuario) {
    const s = await get(ref(db, `${T}/provas/${usuario}`));
    return s.val() || {};
}
export async function buscarTodasProvas() {
    const s = await get(ref(db, `${T}/provas`));
    return s.val() || {};
}

// corrige as respostas ({idQuestao: índice da alternativa}) e guarda a tentativa
export function corrigirProva(curso, respostas) {
    const qs = questoesEmOrdem(curso);
    const acertos = qs.filter(q => Number(respostas[q.id]) === Number(q.correta)).length;
    const nota = qs.length ? Math.round(acertos / qs.length * 100) : 0;
    return { acertos, total: qs.length, nota, aprovado: nota >= notaMinima(curso) };
}
export async function registrarTentativa(usuario, curso, r) {
    const base = `${T}/provas/${usuario}/${curso.id}`;
    const chave = push(ref(db, `${base}/tentativas`)).key;
    const m = { [`${base}/tentativas/${chave}`]: { em: serverTimestamp(), acertos: r.acertos, total: r.total, nota: r.nota, aprovado: r.aprovado } };
    if (r.aprovado) Object.assign(m, { [`${base}/aprovado`]: true, [`${base}/nota`]: r.nota, [`${base}/aprovadoEm`]: serverTimestamp() });
    await update(ref(db), m);
}

// Situação da pessoa no curso: aulas assistidas, prova e conclusão
export function andamento(curso, progressoUsuario, provasUsuario) {
    const aulas = aulasEmOrdem(curso);
    const feitas = aulas.filter(a => progressoUsuario?.[curso.id]?.[a.id]).length;
    const assistiu = aulas.length > 0 && feitas === aulas.length;
    const prova = temProva(curso);
    const p = provasUsuario?.[curso.id];
    const aprovado = !!p?.aprovado;
    const tentativas = Object.values(p?.tentativas || {});
    const completo = assistiu && (!prova || aprovado);
    const passos = aulas.length + (prova ? 1 : 0);
    const pct = passos ? (feitas + (prova && aprovado ? 1 : 0)) / passos : 0;
    const melhor = tentativas.length ? Math.max(...tentativas.map(t => Number(t.nota) || 0)) : null;
    return { total: aulas.length, feitas, pct, assistiu, prova, aprovado, faltaProva: assistiu && prova && !aprovado, completo, tentativas: tentativas.length, nota: aprovado ? (p.nota ?? melhor) : melhor };
}

// ---------- Anúncios e informações do portal ----------
export const avisoValido = (a, posto, hoje = new Date().toISOString().slice(0, 10)) =>
    a.ativo !== false && (!a.ate || a.ate >= hoje) && (!a.postos || !posto || a.postos[posto] === true);

export async function buscarAvisos() {
    const s = await get(ref(db, `${T}/avisos`));
    return Object.entries(s.val() || {}).map(([id, a]) => ({ id, ...a }))
        .sort((a, b) => (b.destaque ? 1 : 0) - (a.destaque ? 1 : 0) || (b.criadoEm || 0) - (a.criadoEm || 0));
}
export function novoIdAviso() { return push(ref(db, `${T}/avisos`)).key; }
// salva o anúncio; se ele for o destaque, os outros deixam de ser (só um abre primeiro)
export async function salvarAviso(id, a, tirarDestaqueDe = []) {
    const m = { [`${T}/avisos/${id}`]: a };
    tirarDestaqueDe.forEach(x => { if (x !== id) m[`${T}/avisos/${x}/destaque`] = false; });
    await update(ref(db), m);
}
export async function excluirAviso(id) { await set(ref(db, `${T}/avisos/${id}`), null); }

export async function buscarMeusVistos(usuario) {
    const s = await get(ref(db, `${T}/vistos/${usuario}`));
    return s.val() || {};
}
export async function buscarTodosVistos() {
    const s = await get(ref(db, `${T}/vistos`));
    return s.val() || {};
}
export async function marcarVisto(usuario, id) {
    await set(ref(db, `${T}/vistos/${usuario}/${id}`), serverTimestamp());
}

// ---------- Primeiro acesso: a pessoa troca a senha padrão pela dela ----------
export async function precisaTrocarSenha(perfil) {
    if (!perfil?.senhaPadraoEm) return false;
    const s = await get(ref(db, `${T}/senhas/${perfil.usuario}`));
    return !(Number(s.val()) >= Number(perfil.senhaPadraoEm));
}
export async function registrarSenhaTrocada(usuario) {
    await set(ref(db, `${T}/senhas/${usuario}`), serverTimestamp());
}
export async function buscarSenhasTrocadas() {
    const s = await get(ref(db, `${T}/senhas`));
    return s.val() || {};
}
