// Estado da sessão + leitura e gravação no banco
import { db, auth, ref, set, get, update, push, serverTimestamp, onValue, query, orderByChild, orderByKey, equalTo, startAt, endAt, limitToLast, CAMINHO } from "./firebase.js";
import { configPostos, DOMINIO_LOGIN, LOGIN_ADMIN, diaDasVendasPelaHora, ehManual } from "./config.js";

export const estado = {
    perfil: null,            // { papel, nome, postos, todos }
    postos: [],              // postos que o usuário pode ver
    postoAtivo: "",          // posto do caixa/gerente
    dados: {},               // { posto: situação atual }
    emprestimos: {},         // { id: empréstimo }
    aoMudarDados: () => {},
    aoMudarEmprestimos: () => {}
};

const escutas = [];
let avisouErro = false;
let aoErroLeitura = () => {};
export const quandoErroLeitura = (fn) => { aoErroLeitura = fn; };

function erroLeitura(e) {
    console.error("Erro de leitura:", e);
    if (!avisouErro) { avisouErro = true; aoErroLeitura(e); }
}

export const chavePerfil = (email) => email.toLowerCase().replace(/\./g, ',');

export async function carregarPerfil(email) {
    if (email.toLowerCase() === `${LOGIN_ADMIN}@${DOMINIO_LOGIN}`) {
        return { papel: 'admin', nome: 'ADMINISTRADOR', todos: true, postos: Object.fromEntries(Object.keys(configPostos).map(p => [p, true])) };
    }
    const snap = await get(ref(db, `${CAMINHO.perfis}/${chavePerfil(email)}`));
    return snap.exists() ? snap.val() : null;
}

export function iniciarEstado(perfil) {
    estado.perfil = perfil;
    estado.postos = Object.keys(perfil.postos || {}).filter(p => perfil.postos[p] === true && configPostos[p]);
    estado.postoAtivo = (perfil.papel === 'gestor' || perfil.papel === 'admin') ? "" : perfil.papel === 'frentista' ? (perfil.posto || '') : estado.postos[0];
}

export function pararEscutas() {
    escutas.splice(0).forEach(f => { try { f(); } catch (e) { /* já parada */ } });
}

// Situação atual de cada posto permitido, em tempo real
export function escutarDados() {
    estado.postos.forEach(p => {
        escutas.push(onValue(ref(db, `${CAMINHO.dados}/${p}`), (snap) => {
            if (snap.exists()) estado.dados[p] = snap.val(); else delete estado.dados[p];
            estado.aoMudarDados(p);
        }, erroLeitura));
    });
}

// ---------- Filtro de postos do painel (guardado no aparelho) ----------
const CHAVE_FILTRO = 'postos2b:filtro-postos';
export function filtroPostos() { try { return JSON.parse(localStorage.getItem(CHAVE_FILTRO) || '[]') || []; } catch (e) { return []; } }
// postos que o painel mostra: os escolhidos no filtro, ou todos quando nada foi escolhido
export function postosVisiveis() {
    const f = filtroPostos(), v = (estado.postos || []).filter(p => f.includes(p));
    return v.length ? v : (estado.postos || []);
}
export const postoVisivel = (p) => postosVisiveis().includes(p);
export function definirFiltroPostos(lista) {
    try { localStorage.setItem(CHAVE_FILTRO, JSON.stringify(lista || [])); } catch (e) { /* sem armazenamento */ }
    window.dispatchEvent(new CustomEvent('postos2b:filtro'));
}

// Sem a escuta em tempo real (ex.: conector do Claude), lê os empréstimos uma vez antes de calcular
export async function garantirEmprestimos() {
    if (estado.emprestimosAoVivo) return;
    try { estado.emprestimos = (await get(ref(db, CAMINHO.emprestimos))).val() || {}; }
    catch (e) { console.warn('empréstimos não lidos', e); }
}

// Empréstimos: gestor geral lê tudo; os demais só os que envolvem seus postos
export function escutarEmprestimos() {
    const partes = {};
    const juntar = () => { estado.emprestimos = Object.assign({}, ...Object.values(partes)); estado.emprestimosAoVivo = true; estado.aoMudarEmprestimos(); };
    const base = ref(db, CAMINHO.emprestimos);
    if (estado.perfil.todos === true) {
        escutas.push(onValue(base, (snap) => { partes.todos = snap.val() || {}; juntar(); }, erroLeitura));
    } else {
        estado.postos.forEach(p => ['origem', 'destino'].forEach(campo => {
            escutas.push(onValue(query(base, orderByChild(campo), equalTo(p)), (snap) => { partes[`${campo}|${p}`] = snap.val() || {}; juntar(); }, erroLeitura));
        }));
    }
}

// Registros do histórico de um posto entre dois horários (ms)
export async function buscarHistorico(posto, inicio, fim) {
    const q = query(ref(db, `${CAMINHO.historico}/${posto}`), orderByKey(), startAt(String(inicio)), endAt(String(fim)));
    const snap = await get(q);
    return snap.val() || {};
}

// Salva a situação do posto e acrescenta um registro no histórico.
// "evento" diz o que gerou o registro: 'fechamento', 'correcao', 'encerrantes' ou 'atualizacao'.
// Só 'fechamento' e 'correcao' contam nas vendas do dia.
// "enviadoPor" é conferido pelas regras do banco.
export async function salvarPosto(dadosNovos, evento, extrasHistorico = {}) {
    const posto = estado.postoAtivo;
    const { evento: _e, substitui: _s, substituiData: _d, ...anterior } = estado.dados[posto] || {};
    const novo = { ...anterior, ...dadosNovos, enviadoPor: auth.currentUser.email, enviadoPorNome: estado.perfil.nome };
    await set(ref(db, `${CAMINHO.dados}/${posto}`), novo);
    estado.dados[posto] = novo;
    const ts = String(Date.now());
    await set(ref(db, `${CAMINHO.historico}/${posto}/${ts}`), { ...novo, evento, ...extrasHistorico });
    return ts;
}

// Dia a que as vendas de um fechamento pertencem, sempre pela hora em que foi salvo:
// até HORA_VIRADA_DO_DIA (04:00) conta para o dia anterior; depois, para o dia em curso.
// Uma correção conta no mesmo dia do fechamento que ela substitui.
export function diaDasVendas(ts, r, hist = null, prof = 0) {
    if (r?.evento === 'correcao' && prof < 10) {
        const original = hist?.[String(r.substitui)];
        if (original) return diaDasVendas(r.substitui, original, hist, prof + 1);
        if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(r.diaVendas || '')) return r.diaVendas;
    }
    let d = new Date(Number(ts));
    // registros antigos copiavam o fechamento: a data/hora dele está em "dataFormatada"
    const m = /^([0-9]{2})\/([0-9]{2})\/([0-9]{4}) às ([0-9]{2}):([0-9]{2})/.exec(r?.dataFormatada || '');
    if (!r?.evento && m) d = new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]);
    return diaDasVendasPelaHora(d);
}

// Quais registros do histórico são fechamentos de verdade (e contam nas vendas).
// - Registros novos dizem o próprio "evento".
// - Registros antigos (antes desta versão) copiavam o último fechamento a cada envio de
//   encerrantes. Para não contar a cópia de novo, cada fechamento antigo conta uma vez só
//   (pela data e hora do fechamento).
// - Um fechamento corrigido ("substituído") deixa de contar; vale a correção.
// Com "iso", devolve só os fechamentos cujas vendas são daquele dia.
export function analisarHistorico(hist, iso = null) {
    const entradas = Object.entries(hist || {}).filter(([ts]) => /^[0-9]+$/.test(ts)).sort((x, y) => x[0] - y[0]);
    const substituidosTs = new Set(), substituidasDatas = new Set(), anuladosTs = new Set(), anuladasDatas = new Set();
    entradas.forEach(([, r]) => {
        if (r?.evento === 'anulacao') {
            if (r.anula) anuladosTs.add(String(r.anula));
            if (r.anulaData) anuladasDatas.add(r.anulaData);
            return;
        }
        if (r?.evento !== 'correcao') return;
        if (r.substitui) substituidosTs.add(String(r.substitui));
        if (r.substituiData) substituidasDatas.add(r.substituiData);
    });
    const validos = [], substituidos = new Set(), anulados = new Set(), vistos = new Set();
    entradas.forEach(([ts, r]) => {
        if (!r) return;
        if (anuladosTs.has(ts)) { anulados.add(ts); return; }
        if (r.evento) {
            if (r.evento !== 'fechamento' && r.evento !== 'correcao') return;
            if (substituidosTs.has(ts)) { substituidos.add(ts); return; }
        } else {
            if (r.tipoEnvio !== 'Fechamento de Turno') return;
            const quando = r.dataFormatada || ts;
            if (vistos.has(quando)) return;
            vistos.add(quando);
            if (anuladasDatas.has(quando)) { anulados.add(ts); return; }
            if (substituidosTs.has(ts) || substituidasDatas.has(quando)) { substituidos.add(ts); return; }
        }
        const dia = diaDasVendas(ts, r, hist);
        if (!iso || dia === iso) validos.push({ ts, reg: r, dia });
    });
    return { validos, substituidos, anulados, idsValidos: new Set(validos.map(v => v.ts)) };
}

export function responsavel() {
    if (estado.perfil.papel === 'admin') return 'Administrador';
    return estado.perfil.papel === 'gestor' ? `Gestor: ${estado.perfil.nome}` : `Gerente: ${estado.postoAtivo}`;
}

// Empréstimo: sai do posto que empresta (saída no fechamento dele) e fica "a receber" até o
// outro posto confirmar a chegada (descarga no fechamento dele). saidaEm/chegadaEm = AAAA-MM-DDTHH:MM
export async function criarEmprestimo({ data, origem, destino, produto, volume, saidaEm, chegada }) {
    const timestamp = Date.now();
    const quem = responsavel();
    const email = auth.currentUser.email;
    const id = String(timestamp), p = produtoDoEmprestimo(produto);
    const emp = {
        data, origem, destino, produto, volume, devolvido: 0, status: 'pendente', timestamp,
        criadoPor: quem, atualizadoPor: `Criado por ${quem}`,
        criadoPorEmail: email, atualizadoPorEmail: email, v: 2,
        ...(saidaEm ? { saida: { data: saidaEm } } : {}),
        ...(chegada ? { chegada: { data: chegada.data, conferente: String(chegada.conferente || '').slice(0, 60), por: email } } : {})
    };
    const m = { [`${CAMINHO.emprestimos}/${id}`]: emp };
    if (p && saidaEm && configPostos[origem]) m[`${CAMINHO.descargas}/${origem}/emp_${id}_s`] = { data: saidaEm, itens: { [p]: volume }, emprestimo: id, saida: true };
    if (p && chegada && configPostos[destino]) m[`${CAMINHO.descargas}/${destino}/emp_${id}_c`] = { data: chegada.data, itens: { [p]: volume }, emprestimo: id };
    await update(ref(db), m);
    return id;
}

// O posto que recebeu confirma que o combustível chegou e foi descarregado
export async function confirmarChegada(id, quando, conferente) {
    const emp = estado.emprestimos[id];
    const p = produtoDoEmprestimo(emp.produto);
    const m = {
        [`${CAMINHO.emprestimos}/${id}/chegada`]: { data: quando, conferente: String(conferente || '').slice(0, 60), por: auth.currentUser.email },
        [`${CAMINHO.emprestimos}/${id}/atualizadoPor`]: `Chegada confirmada por ${responsavel()}`.slice(0, 200),
        [`${CAMINHO.emprestimos}/${id}/atualizadoPorEmail`]: auth.currentUser.email
    };
    if (p && configPostos[emp.destino]) m[`${CAMINHO.descargas}/${emp.destino}/emp_${id}_c`] = { data: quando, itens: { [p]: Number(emp.volume) }, emprestimo: String(id) };
    await update(ref(db), m);
}

// Administrador: marca como recebidos empréstimos que já chegaram mas ninguém confirmou.
// Não lança descarga no fechamento de turno (o caixa já deve ter lançado à mão): só a evolução passa a contar a entrada.
// A chegada fica na hora da saída (ou no dia do empréstimo, ao meio-dia, se não tem saída).
export function chegadaPresumida(emp, agora) {
    const q = emp.saida?.data || `${emp.data}T12:00`;
    return q > agora ? agora : q;
}
export async function marcarRecebidosSemDescarga(ids, agora) {
    const m = {};
    ids.forEach(id => {
        const emp = estado.emprestimos[id];
        if (!aReceber(emp)) return;
        m[`${CAMINHO.emprestimos}/${id}/chegada`] = { data: chegadaPresumida(emp, agora), conferente: 'Marcado pelo administrador', por: auth.currentUser.email, semDescarga: true };
        m[`${CAMINHO.emprestimos}/${id}/atualizadoPor`] = `Marcado como recebido por ${responsavel()} (sem lançar no fechamento)`.slice(0, 200);
        m[`${CAMINHO.emprestimos}/${id}/atualizadoPorEmail`] = auth.currentUser.email;
    });
    if (Object.keys(m).length) await update(ref(db), m);
}

// Empréstimo novo (desta versão) que ainda não teve a chegada confirmada no posto que recebeu
export const aReceber = (emp) => !!emp && emp.v === 2 && !emp.chegada;

// Produto do empréstimo (texto) → código do produto
const PRODUTO_EMP = { 'DIESEL S-10': 's10', 'DIESEL S-500': 's500', 'GAS. COMUM': 'comum', 'GAS. ADITIVADA': 'vpower', 'ETANOL': 'etanol' };
export function produtoDoEmprestimo(txt) {
    const t = String(txt || '').toUpperCase().trim();
    if (PRODUTO_EMP[t]) return PRODUTO_EMP[t];
    if (/S-?10\b/.test(t)) return 's10';
    if (/S-?500/.test(t)) return 's500';
    if (/ADITIV|V-?POWER/.test(t)) return 'vpower';
    if (/ETANOL|ALCOOL/.test(t)) return 'etanol';
    if (/GAS|COMUM/.test(t)) return 'comum';
    return null;
}

export async function atualizarDevolucao(id, novoDevolvido, log, quandoMs = null) {
    const emp = estado.emprestimos[id];
    const volume = Number(emp.volume);
    // momento da devolução: o informado (data e hora em que chegou) ou agora; nunca repetido
    let agora = Math.min(Number(quandoMs) || Date.now(), Date.now());
    while ((emp.devolucoes || {})[agora]) agora++;
    const litros = novoDevolvido - (Number(emp.devolvido) || 0);
    // mantém os campos do jeito que foram gravados (empréstimos antigos podem ter outro formato)
    const mudancas = { [`${CAMINHO.emprestimos}/${id}`]: {
        ...emp,
        devolvido: novoDevolvido,
        // data de cada devolução (para a evolução do estoque)
        ...(litros > 0 ? { devolucoes: { ...(emp.devolucoes || {}), [agora]: litros } } : {}),
        status: novoDevolvido >= volume ? 'pago' : 'pendente',
        atualizadoPor: log,
        atualizadoPorEmail: auth.currentUser.email
    } };
    // o combustível devolvido entra como descarga no próximo fechamento do posto que emprestou
    const p = produtoDoEmprestimo(emp.produto);
    if (litros > 0 && p && configPostos[emp.origem]) {
        const d = new Date(agora), z = (x) => String(x).padStart(2, '0');
        const quando = `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;
        mudancas[`${CAMINHO.descargas}/${emp.origem}/emp_${id}_${agora}`] = { data: quando, itens: { [p]: litros }, emprestimo: String(id) };
        // e sai do posto que devolveu (saída no fechamento dele)
        if (configPostos[emp.destino]) mudancas[`${CAMINHO.descargas}/${emp.destino}/emp_${id}_${agora}_s`] = { data: quando, itens: { [p]: litros }, emprestimo: String(id), saida: true };
    }
    await update(ref(db), mudancas);
}

// ---------- Correções de empréstimo (só administrador) ----------
// Desfaz uma devolução lançada por engano: tira do empréstimo e apaga a entrada/saída que ela lançou nos fechamentos
export async function desfazerDevolucao(id, ts) {
    const emp = estado.emprestimos[id];
    const litros = Number(emp.devolucoes?.[ts]) || 0;
    if (!litros) throw new Error('Devolução não encontrada');
    const devolucoes = { ...emp.devolucoes }; delete devolucoes[ts];
    const devolvido = Math.max(0, (Number(emp.devolvido) || 0) - litros);
    const novo = { ...emp, devolucoes, devolvido, status: devolvido >= Number(emp.volume) ? 'pago' : 'pendente',
        atualizadoPor: `Devolução de ${litros} L desfeita por ${responsavel()}`.slice(0, 200), atualizadoPorEmail: auth.currentUser.email };
    if (!Object.keys(devolucoes).length) delete novo.devolucoes;
    await update(ref(db), {
        [`${CAMINHO.emprestimos}/${id}`]: novo,
        [`${CAMINHO.descargas}/${emp.origem}/emp_${id}_${ts}`]: null,
        [`${CAMINHO.descargas}/${emp.destino}/emp_${id}_${ts}_s`]: null
    });
}
// Corrige a data e hora da chegada (e da descarga que ela lançou no fechamento do posto que recebeu)
export async function corrigirChegada(id, quando) {
    const emp = estado.emprestimos[id];
    const m = { [`${CAMINHO.emprestimos}/${id}/chegada/data`]: quando,
        [`${CAMINHO.emprestimos}/${id}/atualizadoPor`]: `Hora da chegada corrigida por ${responsavel()}`.slice(0, 200),
        [`${CAMINHO.emprestimos}/${id}/atualizadoPorEmail`]: auth.currentUser.email };
    const p = produtoDoEmprestimo(emp.produto);
    if (!emp.chegada?.semDescarga && p && configPostos[emp.destino]) m[`${CAMINHO.descargas}/${emp.destino}/emp_${id}_c`] = { data: quando, itens: { [p]: Number(emp.volume) }, emprestimo: String(id) };
    await update(ref(db), m);
}
// Empréstimos em sentidos opostos do mesmo produto (A deve a B e B deve a A): um abate o outro, sem combustível andar.
// Não lança nada nos fechamentos nem na evolução do estoque.
export const opostosDe = (id) => {
    const e = estado.emprestimos[id];
    return Object.entries(estado.emprestimos).filter(([k, o]) => k !== id && (o.status || 'pendente') === 'pendente' && o.origem === e.destino && o.destino === e.origem
        && produtoDoEmprestimo(o.produto) === produtoDoEmprestimo(e.produto) && !aReceber(o)).sort((a, b) => a[0] - b[0]);
};
export async function compensarEmprestimos(idA, idB) {
    const quem = responsavel(), email = auth.currentUser.email, m = {};
    const falta = (e) => Number(e.volume) - (Number(e.devolvido) || 0);
    const A = estado.emprestimos[idA], B = estado.emprestimos[idB];
    const litros = Math.min(falta(A), falta(B));
    if (!(litros > 0)) throw new Error('Nada a compensar');
    let ts = Date.now();
    [[idA, A, idB], [idB, B, idA]].forEach(([id, e, outro]) => {
        while ((e.compensacoes || {})[ts] || (e.devolucoes || {})[ts]) ts++;
        const devolvido = (Number(e.devolvido) || 0) + litros;
        m[`${CAMINHO.emprestimos}/${id}`] = { ...e, devolvido, status: devolvido >= Number(e.volume) ? 'pago' : 'pendente',
            compensacoes: { ...(e.compensacoes || {}), [ts]: litros },
            atualizadoPor: `Compensado ${litros} L com o empréstimo de ${dataBRcurta(estado.emprestimos[outro].data)} por ${quem}`.slice(0, 200), atualizadoPorEmail: email };
    });
    await update(ref(db), m);
    return litros;
}
const dataBRcurta = (d) => String(d || '').split('-').reverse().join('/');

// ---------- Anular lançamento (só administrador) ----------
// Não apaga nada: grava um registro de anulação no histórico. O lançamento anulado deixa de
// contar nas vendas e no estoque. Se ele era a situação atual do posto, volta a leitura anterior.
export async function anularLancamento(posto, ts, reg, motivo) {
    const agora = Date.now();
    await set(ref(db, `${CAMINHO.historico}/${posto}/${agora}`), {
        evento: 'anulacao', tipoEnvio: 'Anulação', anula: String(ts),
        ...(reg.dataFormatada && !reg.evento ? { anulaData: reg.dataFormatada } : {}),
        motivo: String(motivo).slice(0, 300), dataFormatada: new Date(agora).toLocaleString('pt-BR'),
        enviadoPor: auth.currentUser.email, enviadoPorNome: estado.perfil.nome
    });
    // estoque atual: refaz a partir do último lançamento que continua valendo
    const hist = await buscarHistorico(posto, Number(ts) - 45 * 86400000, agora + 1000);
    const { substituidos, anulados } = analisarHistorico(hist);
    const restantes = Object.entries(hist).filter(([k, r]) => /^[0-9]+$/.test(k) && r && r.evento !== 'anulacao' && !anulados.has(k) && !substituidos.has(k)).sort((a, b) => a[0] - b[0]);
    const ultimo = restantes.at(-1);
    if (!ultimo || Number(ultimo[0]) < Number(ts)) {
        const atual = (await get(ref(db, `${CAMINHO.dados}/${posto}`))).val() || {};
        if (ultimo) {
            const { evento, substitui, substituiData, ...base } = ultimo[1];
            await set(ref(db, `${CAMINHO.dados}/${posto}`), { ...base, enviadoPor: auth.currentUser.email, enviadoPorNome: base.enviadoPorNome || estado.perfil.nome });
        } else if (atual.dataFormatada === reg.dataFormatada) {
            const { valores, tipoEnvio, dataFormatada, responsavelFechamento, diaVendas, ...resto } = atual;
            await set(ref(db, `${CAMINHO.dados}/${posto}`), { ...resto, enviadoPor: auth.currentUser.email, enviadoPorNome: estado.perfil.nome });
        }
    }
}

// ---------- Correção de fechamento pelo administrador ----------
// Grava uma correção que substitui o fechamento (o original continua no histórico, riscado).
export async function corrigirFechamentoAdmin(posto, ts, reg, dia, valores, motivo) {
    const agora = Date.now();
    const { evento, substitui, substituiData, motivoCorrecao, corrigidoPorAdmin, ...base } = reg || {};
    const quem = { enviadoPor: auth.currentUser.email, enviadoPorNome: estado.perfil.nome };
    await set(ref(db, `${CAMINHO.historico}/${posto}/${agora}`), {
        ...base, valores, evento: 'correcao', substitui: String(ts),
        ...(reg?.dataFormatada && !reg.evento ? { substituiData: reg.dataFormatada } : {}),
        diaVendas: dia, motivoCorrecao: String(motivo).slice(0, 300), corrigidoPorAdmin: true, ...quem
    });
    // se não houve lançamento depois dele, a situação atual do posto passa a ter as réguas corrigidas
    const depois = await buscarHistorico(posto, Number(ts) + 1, agora - 1);
    const maisNovo = Object.entries(depois || {}).some(([k, r]) => /^[0-9]+$/.test(k) && r && r.evento !== 'anulacao' && Number(k) > Number(ts));
    if (!maisNovo) {
        const atual = (await get(ref(db, `${CAMINHO.dados}/${posto}`))).val() || {};
        const v = { ...(atual.valores || {}) };
        Object.entries(valores).forEach(([p, x]) => { v[p] = { ...(v[p] || {}), ...x }; });
        await set(ref(db, `${CAMINHO.dados}/${posto}`), { ...atual, valores: v, ...quem });
    }
}

// ---------- Ajuste de estoque (só administrador) ----------
// Vale como novo ponto de partida: o próximo fechamento do caixa começa deste valor.
export async function ajustarEstoque(posto, novos, motivo, dataFormatada) {
    const { evento: _e, substitui: _s, substituiData: _d, ...anterior } = estado.dados[posto] || {};
    const valores = { ...(anterior.valores || {}) };
    Object.entries(novos).forEach(([p, r]) => { valores[p] = { ...(valores[p] || {}), regua: String(r) }; });
    const quem = { enviadoPor: auth.currentUser.email, enviadoPorNome: estado.perfil.nome };
    await set(ref(db, `${CAMINHO.dados}/${posto}`), { ...anterior, valores, dataFormatada, tipoEnvio: 'Ajuste do administrador', ...quem });
    await set(ref(db, `${CAMINHO.historico}/${posto}/${Date.now()}`), {
        evento: 'ajuste', tipoEnvio: 'Ajuste do administrador', dataFormatada, motivo: String(motivo).slice(0, 300),
        valores: Object.fromEntries(Object.entries(novos).map(([p, r]) => [p, { regua: String(r) }])), ...quem
    });
}

// Ajustes do administrador no histórico (os anulados ficam de fora)
export function ajustesDoHistorico(hist) {
    const { anulados } = analisarHistorico(hist);
    return Object.entries(hist || {}).filter(([ts, r]) => /^[0-9]+$/.test(ts) && r?.evento === 'ajuste' && !anulados.has(ts)).map(([ts, reg]) => ({ ts, reg }));
}

// ---------- Aferições dos bicos ----------
export async function salvarAfericao(posto, dados) {
    await set(push(ref(db, `${CAMINHO.afericoes}/${posto}`)), {
        ...dados, quando: serverTimestamp(), enviadoPor: auth.currentUser.email, enviadoPorNome: estado.perfil.nome
    });
}

export async function buscarAfericoes(posto, limite = 12) {
    const snap = await get(query(ref(db, `${CAMINHO.afericoes}/${posto}`), orderByChild('quando'), limitToLast(limite)));
    return Object.entries(snap.val() || {}).map(([id, r]) => ({ id, ...r })).sort((a, b) => b.quando - a.quando);
}

// ---------- Manutenção e ocorrências ----------
export async function criarOcorrencia(posto, dados) {
    await set(push(ref(db, `${CAMINHO.manutencao}/${posto}`)), {
        ...dados, status: 'aberto', criadoEm: serverTimestamp(),
        criadoPor: auth.currentUser.email, criadoPorNome: String(estado.perfil.nome).slice(0, 80)
    });
}

export async function atualizarOcorrencia(posto, ocorrencia, mudanca) {
    const { id, ...atual } = ocorrencia;
    await set(ref(db, `${CAMINHO.manutencao}/${posto}/${id}`), {
        ...atual, ...mudanca, atualizadoEm: serverTimestamp(),
        atualizadoPor: auth.currentUser.email, atualizadoPorNome: String(estado.perfil.nome).slice(0, 80)
    });
}

export async function buscarOcorrencias(posto, limite = 100) {
    const snap = await get(query(ref(db, `${CAMINHO.manutencao}/${posto}`), orderByChild('criadoEm'), limitToLast(limite)));
    return Object.entries(snap.val() || {}).map(([id, r]) => ({ id, ...r }));
}

// ---------- Cargas (notas de compra de combustível) ----------
// id = chave da NF (44 dígitos) quando houver: a mesma nota não entra duas vezes
export async function cargaExiste(posto, id) {
    return (await get(ref(db, `${CAMINHO.cargas}/${posto}/${id}`))).exists();
}
// A carga já gravada com esta chave (ou null)
export async function cargaGravada(posto, id) {
    const snap = await get(ref(db, `${CAMINHO.cargas}/${posto}/${id}`));
    return snap.exists() ? { id, posto, ...snap.val() } : null;
}

// ---------- Descargas para o caixa: só data e litros, guardadas à parte (o caixa não lê as notas) ----------
// chave = <id da carga>_<id da descarga> (ou _r quando a carga foi recebida de uma vez)
export function entradasCaixa(posto, id, c) {
    const out = {};
    if (!c || c.status === 'cancelada' || c.status === 'a_caminho') return out;
    const fisico = (itens) => Object.fromEntries(Object.entries(itens || {}).filter(([p, l]) => Number(l) > 0 && !ehManual(p)).map(([p, l]) => [p, Number(l)]));
    if (c.descargas) Object.entries(c.descargas).forEach(([k, d]) => { const itens = fisico(d.itens); if (d.data && Object.keys(itens).length) out[`${CAMINHO.descargas}/${posto}/${id}_${k}`] = { data: d.data, itens }; });
    else if (c.recebimento?.data) { const itens = fisico(c.itens); if (Object.keys(itens).length) out[`${CAMINHO.descargas}/${posto}/${id}_r`] = { data: c.recebimento.data, itens }; }
    return out;
}
// Troca as entradas de uma carga (apaga as antigas, grava as novas)
const trocaEntradas = (posto, id, antiga, nova) => {
    const m = {};
    Object.keys(entradasCaixa(posto, id, antiga)).forEach(k => { m[k] = null; });
    return Object.assign(m, entradasCaixa(posto, id, nova));
};

export async function buscarDescargasCaixa(posto, desdeISO) {
    const snap = await get(query(ref(db, `${CAMINHO.descargas}/${posto}`), orderByChild('data'), startAt(desdeISO)));
    return Object.values(snap.val() || {});
}

// Confere se as entradas do caixa batem com as cargas. O administrador acerta tudo;
// gerente e gestor só acrescentam as que faltam (as regras não deixam alterar nem apagar).
export async function sincronizarDescargasCaixa(posto, cargas) {
    const admin = estado.perfil?.papel === 'admin';
    const atual = (await get(ref(db, `${CAMINHO.descargas}/${posto}`))).val() || {};
    const esperado = {};
    cargas.forEach(c => Object.assign(esperado, entradasCaixa(posto, c.id, c)));
    const m = {}, base = `${CAMINHO.descargas}/${posto}/`;
    Object.entries(esperado).forEach(([k, v]) => { const a = atual[k.slice(base.length)]; if (!a || (admin && (a.data !== v.data || JSON.stringify(a.itens) !== JSON.stringify(v.itens)))) m[k] = v; });
    const ids = new Set(cargas.map(c => c.id));
    if (admin) Object.keys(atual).forEach(k => { if (!esperado[base + k] && ids.has(k.split('_')[0])) m[base + k] = null; });
    if (Object.keys(m).length) await update(ref(db), m);
    return Object.keys(m).length;
}

// cancelada: nota cancelada com a mesma chave que volta a valer (mantém quando e quem lançou da primeira vez)
export async function lancarCarga(posto, carga, recebimento = null, cancelada = null) {
    const r = carga.chave ? ref(db, `${CAMINHO.cargas}/${posto}/${carga.chave}`) : push(ref(db, `${CAMINHO.cargas}/${posto}`));
    const extra = recebimento ? { status: 'recebida', recebimento: { ...recebimento, em: serverTimestamp(), por: auth.currentUser.email, porNome: String(estado.perfil.nome).slice(0, 80) } } : { status: 'a_caminho' };
    const nova = cancelada
        ? { ...carga, ...extra, criadoEm: cancelada.criadoEm, criadoPor: cancelada.criadoPor, editadoEm: serverTimestamp() }
        : { ...carga, ...extra, criadoEm: serverTimestamp(), criadoPor: auth.currentUser.email };
    await update(ref(db), { [`${CAMINHO.cargas}/${posto}/${r.key}`]: nova, ...entradasCaixa(posto, r.key, nova) });
    return r.key;
}

// Grava a carga inteira (as regras conferem o que cada um pode mudar)
export async function gravarCarga(posto, carga) {
    const { id, posto: _p, ...resto } = carga;
    await set(ref(db, `${CAMINHO.cargas}/${posto}/${id}`), resto);
}

// Descarga (parcial ou completa). Se parte foi para outro posto, o empréstimo é gravado junto (tudo ou nada).
export async function registrarDescarga(posto, carga, descarga, novoStatus, emprestimos = {}, devolucoes = {}) {
    const base = `${CAMINHO.cargas}/${posto}/${carga.id}`;
    const id = push(ref(db, `${base}/descargas`)).key;
    // restante que pagou um empréstimo: devolução no empréstimo (entra no fechamento de quem emprestou;
    // não sai do posto da nota, porque o combustível foi direto do caminhão)
    const devMud = {};
    const [a, mm, d, h, mi] = [descarga.data.slice(0, 4), descarga.data.slice(5, 7), descarga.data.slice(8, 10), descarga.data.slice(11, 13), descarga.data.slice(14, 16)];
    let ts = Math.min(new Date(+a, +mm - 1, +d, +h, +mi).getTime(), Date.now());
    Object.entries(devolucoes).forEach(([chave, dv]) => {
        const emp = estado.emprestimos[dv.id]; if (!emp) throw new Error('Empréstimo não encontrado');
        while ((emp.devolucoes || {})[ts]) ts++;
        const devolvido = (Number(emp.devolvido) || 0) + dv.litros;
        devMud[`${CAMINHO.emprestimos}/${dv.id}`] = { ...emp, devolvido, devolucoes: { ...(emp.devolucoes || {}), [ts]: dv.litros }, status: devolvido >= Number(emp.volume) ? 'pago' : 'pendente',
            atualizadoPor: `Pago com o restante da ${carga.numero ? 'NF ' + carga.numero : 'nota'} por ${responsavel()}`.slice(0, 200), atualizadoPorEmail: auth.currentUser.email };
        const p = produtoDoEmprestimo(emp.produto);
        if (p && configPostos[emp.origem]) devMud[`${CAMINHO.descargas}/${emp.origem}/emp_${dv.id}_${ts}`] = { data: descarga.data, itens: { [p]: dv.litros }, emprestimo: String(dv.id) };
        descarga.transferencias[chave] = { ...descarga.transferencias[chave], devolucao: ts };
        ts++;
    });
    const mudancas = { ...devMud,
        [`${base}/descargas/${id}`]: { ...descarga, em: serverTimestamp(), por: auth.currentUser.email, porNome: String(estado.perfil.nome).slice(0, 80) },
        [`${base}/status`]: novoStatus,
        ...entradasCaixa(posto, carga.id, { status: novoStatus, descargas: { [id]: descarga } })
    };
    Object.entries(emprestimos).forEach(([eid, e]) => { mudancas[`${CAMINHO.emprestimos}/${eid}`] = e; });
    await update(ref(db), mudancas);
}

// Desfaz as transferências de uma descarga: apaga o empréstimo criado ou tira a devolução que pagou um empréstimo
function desfazerTransferencias(transfs, m) {
    const acum = {};
    transfs.forEach(t => {
        if (!t.emprestimo) return;
        if (!t.devolucao) { m[`${CAMINHO.emprestimos}/${t.emprestimo}`] = null; return; }
        const emp = acum[t.emprestimo] || estado.emprestimos[t.emprestimo]; if (!emp) return;
        const litros = Number(emp.devolucoes?.[t.devolucao]) || 0;
        const devolucoes = { ...(emp.devolucoes || {}) }; delete devolucoes[t.devolucao];
        const devolvido = Math.max(0, (Number(emp.devolvido) || 0) - litros);
        const novo = { ...emp, devolucoes, devolvido, status: devolvido >= Number(emp.volume) ? 'pago' : 'pendente', atualizadoPor: `Devolução desfeita (nota estornada) por ${responsavel()}`.slice(0, 200), atualizadoPorEmail: auth.currentUser.email };
        if (!Object.keys(devolucoes).length) delete novo.devolucoes;
        acum[t.emprestimo] = novo;
        m[`${CAMINHO.emprestimos}/${t.emprestimo}`] = novo;
        m[`${CAMINHO.descargas}/${emp.origem}/emp_${t.emprestimo}_${t.devolucao}`] = null;
    });
}

// Estorno (administrador): a carga volta para "a caminho" e os empréstimos criados nas descargas são apagados
export async function estornarRecebimento(posto, carga, motivo) {
    const { id, posto: _p, recebimento, descargas, ...resto } = carga;
    const mudancas = { [`${CAMINHO.cargas}/${posto}/${id}`]: { ...resto, status: 'a_caminho', editadoEm: serverTimestamp(), estorno: { em: serverTimestamp(), por: auth.currentUser.email, motivo: String(motivo).slice(0, 300) } }, ...trocaEntradas(posto, id, carga, null) };
    desfazerTransferencias(Object.values(descargas || {}).flatMap(d => Object.values(d.transferencias || {})), mudancas);
    await update(ref(db), mudancas);
}

// ---------- Editar empréstimo (só administrador) ----------
// Corrige postos (inclusive invertidos), produto, volume, datas. Refaz as entradas e saídas que ele lançou nos fechamentos.
// Empréstimo que veio de nota (restante que foi para outro posto): só muda o destino e as datas; a nota acompanha.
export async function editarEmprestimo(id, n) {
    const e = estado.emprestimos[id];
    if (!e) throw new Error('Empréstimo não encontrado');
    const deNota = !!e.semSaida;
    const origem = deNota ? e.origem : n.origem, produto = deNota ? e.produto : n.produto, volume = deNota ? Number(e.volume) : Number(n.volume);
    const destino = n.destino;
    if (!origem || !destino || origem === destino) throw new Error('Escolha postos diferentes');
    if (!(volume > 0)) throw new Error('Volume inválido');
    const devolvido = Number(e.devolvido) || 0;
    if (volume < devolvido) throw new Error(`Já foram devolvidos ${devolvido} L: o volume não pode ser menor`);
    const pNovo = produtoDoEmprestimo(produto), pVelho = produtoDoEmprestimo(e.produto);
    const novo = { ...e, data: n.data || e.data, origem, destino, produto, volume, status: devolvido >= volume ? 'pago' : 'pendente',
        atualizadoPor: `Editado por ${responsavel()}`.slice(0, 200), atualizadoPorEmail: auth.currentUser.email };
    if (!deNota) { if (n.saida) novo.saida = { data: n.saida }; else delete novo.saida; }
    if (n.chegada) novo.chegada = { ...(e.chegada || {}), data: n.chegada, por: e.chegada?.por || auth.currentUser.email, conferente: e.chegada?.conferente || 'Administrador' };
    else if (e.v === 2) delete novo.chegada;
    const m = { [`${CAMINHO.emprestimos}/${id}`]: novo };
    // apaga o que ele tinha lançado nos fechamentos
    m[`${CAMINHO.descargas}/${e.origem}/emp_${id}_s`] = null;
    m[`${CAMINHO.descargas}/${e.destino}/emp_${id}_c`] = null;
    const devs = Object.entries(e.devolucoes || {});
    const antigas = await Promise.all(devs.map(([ts]) => get(ref(db, `${CAMINHO.descargas}/${e.origem}/emp_${id}_${ts}`)).then(x => x.val()).catch(() => null)));
    devs.forEach(([ts]) => { m[`${CAMINHO.descargas}/${e.origem}/emp_${id}_${ts}`] = null; m[`${CAMINHO.descargas}/${e.destino}/emp_${id}_${ts}_s`] = null; });
    // e lança de novo com os dados certos
    if (pNovo) {
        if (!deNota && novo.saida && configPostos[origem]) m[`${CAMINHO.descargas}/${origem}/emp_${id}_s`] = { data: novo.saida.data, itens: { [pNovo]: volume }, emprestimo: String(id), saida: true };
        if (novo.chegada && !novo.chegada.semDescarga && configPostos[destino]) m[`${CAMINHO.descargas}/${destino}/emp_${id}_c`] = { data: novo.chegada.data, itens: { [pNovo]: volume }, emprestimo: String(id) };
        devs.forEach(([ts, litros], i) => {
            const q = antigas[i]?.data; if (!q) return;   // devolução antiga sem lançamento no fechamento continua sem
            if (configPostos[origem]) m[`${CAMINHO.descargas}/${origem}/emp_${id}_${ts}`] = { data: q, itens: { [pNovo]: Number(litros) }, emprestimo: String(id) };
            if (configPostos[destino]) m[`${CAMINHO.descargas}/${destino}/emp_${id}_${ts}_s`] = { data: q, itens: { [pNovo]: Number(litros) }, emprestimo: String(id), saida: true };
        });
    }
    // empréstimo de nota: a transferência da nota passa a apontar para o novo destino
    if (deNota && destino !== e.destino) {
        const cs = (await get(ref(db, `${CAMINHO.cargas}/${e.origem}`)).catch(() => null))?.val() || {};
        Object.entries(cs).forEach(([cid, c]) => Object.entries(c.descargas || {}).forEach(([dk, d]) => Object.entries(d.transferencias || {}).forEach(([tk, t]) => {
            if (String(t.emprestimo) === String(id)) m[`${CAMINHO.cargas}/${e.origem}/${cid}/descargas/${dk}/transferencias/${tk}/posto`] = destino;
        })));
    }
    void pVelho;
    await update(ref(db), m);
    return novo;
}

// Desfaz só a última descarga registrada (administrador): as anteriores ficam. A nota volta para "parcial".
export const ultimaDescarga = (carga) => Object.entries(carga.descargas || {}).sort((a, b) => (Number(a[1].em) || 0) - (Number(b[1].em) || 0) || a[0].localeCompare(b[0])).at(-1);
export async function desfazerUltimaDescarga(posto, carga) {
    const ult = ultimaDescarga(carga);
    if (!ult) throw new Error('A nota não tem descarga');
    const [chave, d] = ult;
    const descargas = { ...carga.descargas }; delete descargas[chave];
    const resta = Object.keys(descargas).length;
    const { id, posto: _p, recebimento, ...resto } = carga;
    const nova = { ...resto, descargas, status: resta ? 'parcial' : 'a_caminho', editadoEm: serverTimestamp() };
    if (!resta) delete nova.descargas;
    else if (recebimento) nova.recebimento = recebimento;
    const m = { [`${CAMINHO.cargas}/${posto}/${id}`]: nova, ...trocaEntradas(posto, id, carga, { ...carga, ...nova }) };
    desfazerTransferencias(Object.values(d.transferencias || {}), m);
    await update(ref(db), m);
    return d;
}

// Dados para gravar um empréstimo (mesmo formato do formulário de empréstimos)
export function dadosEmprestimo({ data, origem, destino, produto, volume }) {
    const timestamp = Date.now() + Math.floor(Math.random() * 1000);
    const quem = responsavel();
    const email = auth.currentUser.email;
    // o restante da nota vai direto do caminhão para o outro posto: não sai do tanque deste; o outro confirma a chegada
    return { id: String(timestamp), dados: { data, origem, destino, produto, volume, devolvido: 0, status: 'pendente', timestamp, criadoPor: quem, atualizadoPor: `Criado por ${quem} (descarga de nota)`, criadoPorEmail: email, atualizadoPorEmail: email, v: 2, semSaida: true } };
}

// Grava a carga inteira (administrador) e acerta as entradas do caixa junto
async function gravarComEntradas(posto, antiga, nova) {
    const { id, posto: _p, ...resto } = nova;
    await update(ref(db), { [`${CAMINHO.cargas}/${posto}/${id}`]: resto, ...trocaEntradas(posto, id, antiga, nova) });
}

export async function editarCarga(posto, carga, antiga = carga) {
    await gravarComEntradas(posto, antiga, { ...carga, editadoEm: serverTimestamp() });
}

export async function cancelarCarga(posto, carga, motivo) {
    await gravarComEntradas(posto, carga, { ...carga, status: 'cancelada', cancelamento: { em: serverTimestamp(), por: auth.currentUser.email, motivo: String(motivo).slice(0, 300) } });
}

export async function buscarCargas(posto, limite = 200) {
    const snap = await get(query(ref(db, `${CAMINHO.cargas}/${posto}`), orderByChild('criadoEm'), limitToLast(limite)));
    return Object.entries(snap.val() || {}).map(([id, r]) => ({ id, posto, ...r }));
}

// ---------- Registro de atividades (log) ----------
// Grava quem fez, o quê e quando (hora do servidor). Se falhar, não atrapalha a ação principal.
export async function registrarLog(acao, detalhe, extras = {}) {
    try {
        if (!auth.currentUser || !estado.perfil) return;
        await set(push(ref(db, CAMINHO.log)), {
            quando: serverTimestamp(),
            email: auth.currentUser.email,
            nome: String(estado.perfil.nome || '').slice(0, 80),
            papel: estado.perfil.papel || '',
            posto: estado.postoAtivo || '',
            acao,
            detalhe: String(detalhe || '').slice(0, 500),
            ...extras
        });
    } catch (e) {
        console.warn('Não foi possível gravar no registro de atividades', e);
    }
}

export async function buscarLog(inicio, fim) {
    const snap = await get(query(ref(db, CAMINHO.log), orderByChild('quando'), startAt(inicio), endAt(fim)));
    return Object.entries(snap.val() || {}).map(([id, r]) => ({ id, ...r })).sort((a, b) => b.quando - a.quando);
}

export async function excluirEmprestimo(id) {
    const emp = estado.emprestimos[id] || {};
    const mudancas = { [`${CAMINHO.emprestimos}/${id}`]: null };
    // tira também as descargas que as devoluções deste empréstimo tinham mandado para o caixa
    if (configPostos[emp.origem]) Object.keys(emp.devolucoes || {}).forEach(ts => { mudancas[`${CAMINHO.descargas}/${emp.origem}/emp_${id}_${ts}`] = null; });
    if (configPostos[emp.destino]) Object.keys(emp.devolucoes || {}).forEach(ts => { mudancas[`${CAMINHO.descargas}/${emp.destino}/emp_${id}_${ts}_s`] = null; });
    if (emp.saida && configPostos[emp.origem]) mudancas[`${CAMINHO.descargas}/${emp.origem}/emp_${id}_s`] = null;
    if (emp.chegada && configPostos[emp.destino]) mudancas[`${CAMINHO.descargas}/${emp.destino}/emp_${id}_c`] = null;
    await update(ref(db), mudancas);
}
