// Preço de compra: cada nota comprada (Shell/Raízen) comparada com o preço da bandeira branca do mesmo dia.
// Diferença positiva (Shell mais cara que a bandeira branca) fica em vermelho; negativa, em verde.
import { db, ref, get, set, update, serverTimestamp, auth, CAMINHO } from "./firebase.js";
import { configPostos, rotulosProdutos } from "./config.js";
import { estado, buscarCargas, registrarLog, postosVisiveis } from "./dados.js";
import { lerXML } from "./xml-cargas.js";
import { $, esc, num, hojeISO, dataBR, aviso, comEspera, confirmar, janela } from "./util.js";
import { icone } from "./icones.js";

export const LIMITE_DIF_LITRO = 0;   // sem limite de tolerância: só o sinal da diferença
// Postos sem bandeira Shell: não entram no comparativo
export const POSTOS_SEM_SHELL = ['POSTO MATOPIBA', 'GOMES SERPA', 'POSTO CARIPARE'];
// Cenário pedido: preço da Shell (nota cheia) com 7 centavos a menos por litro
export const ACRESCIMO_SHELL = -0.07;
// Base pela chave da NF-e (posições 7 a 20 = CNPJ de quem emitiu): cada base da Raízen tem um CNPJ
export const BASES_POR_CNPJ = { '33453598012563': 'LUIS EDUARDO MAGALHAES/BA', '33453598019304': 'BRASILIA/DF' };
// Bases usadas no comparativo. A cidade da nota (ou da distribuidora) é trazida para uma delas.
export const BASE_LEM = 'LUIS EDUARDO MAGALHAES/BA';
export const BASES = ['LUIS EDUARDO MAGALHAES/BA', 'BRASILIA/DF', 'GOIANIA/GO', 'SALVADOR/BA', 'SAO LUIS/MA', 'SUAPE/PE'];
const ROTULO_BASE = { 'LUIS EDUARDO MAGALHAES/BA': 'LEM/BA (e Barreiras)', 'BRASILIA/DF': 'Brasília/DF', 'GOIANIA/GO': 'Goiânia/GO', 'SALVADOR/BA': 'Salvador/BA', 'SAO LUIS/MA': 'São Luís/MA', 'SUAPE/PE': 'Suape/PE' };
export function baseCanonica(b) {
    const x = String(b || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
    if (!x) return '';
    if (/^(LUIS EDUARDO|LEM\b|BARREIRAS)/.test(x)) return 'LUIS EDUARDO MAGALHAES/BA';
    if (/^BRASILIA/.test(x)) return 'BRASILIA/DF';
    if (/^(GOIANIA|SENADOR CANEDO|APARECIDA DE GOIANIA)/.test(x)) return 'GOIANIA/GO';
    if (/^(SALVADOR|CANDEIAS|SAO FRANCISCO DO CONDE|MADRE DE DEUS|CAMACARI)/.test(x)) return 'SALVADOR/BA';
    if (/^SAO LUIS/.test(x)) return 'SAO LUIS/MA';
    if (/^(SUAPE|IPOJUCA|CABO DE SANTO AGOSTINHO|RECIFE)/.test(x)) return 'SUAPE/PE';
    return x;
}
export function baseDaNota(c, cp, aprendidas = {}) {
    if (cp?.base) return baseCanonica(cp.base);
    const cnpj = String(c.chave || '').length === 44 ? String(c.chave).slice(6, 20) : '';
    return baseCanonica((cnpj && (BASES_POR_CNPJ[cnpj] || aprendidas[cnpj])) || c.base || '');
}
export const PRODUTOS_COMPRA = ['s10', 's500', 'comum', 'vpower', 'etanol'];

const reais = (v) => (v < 0 ? '−' : '') + 'R$ ' + Math.abs(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const reaisL = (v) => (v < 0 ? '−' : '') + 'R$ ' + Math.abs(v).toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
const centavos = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v * 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' ¢/L';
const n = (v) => Number(v) || 0;
const pctTxt = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v * 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%';
const nomeMes = (ym) => { const [a, m] = ym.split('-').map(Number); return new Date(a, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }).replace(/^./, c => c.toUpperCase()); };

// ---------- gravação ----------
// Preço de cada produto de uma NF-e (chamado ao importar o XML)
export async function salvarPrecosNota(d) {
    if (!d?.chave || d.chave.length !== 44 || !d.posto || !d.precos || !Object.keys(d.precos).length) return false;
    const itens = {};
    Object.entries(d.precos).forEach(([p, x]) => { if (PRODUTOS_COMPRA.includes(p) && x.litros > 0 && x.vProd > 0) itens[p] = { litros: Math.round(x.litros), vProd: Math.round(x.vProd * 100) / 100, ...(x.aditivado ? { aditivado: true } : {}) }; });
    if (!Object.keys(itens).length) return false;
    await set(ref(db, `${CAMINHO.compras}/${d.chave}`), {
        posto: d.posto, numero: String(d.numero || '').slice(0, 20), dataEmissao: d.dataEmissao, fornecedor: String(d.fornecedor || '').slice(0, 120),
        vNF: Math.round(n(d.valor) * 100) / 100, itens, ...(d.base ? { base: String(d.base).slice(0, 60) } : {}), em: serverTimestamp(), por: auth.currentUser.email
    });
    return true;
}

// ---------- preços da bandeira branca ----------
// Banco: precos_bb/{dia}/{distribuidora}/{produto}. Lançamentos antigos (sem distribuidora) ficam como SEM_DIST.
export const SEM_DIST = '_sem';
export function precosDoDia(precosBB, dia) {
    const d = precosBB?.[dia]; if (!d) return {};
    const r = {}, velho = {};
    Object.entries(d).forEach(([k, v]) => {
        if (v && typeof v === 'object') { const x = {}; PRODUTOS_COMPRA.forEach(p => { if (n(v[p]) > 0) x[p] = n(v[p]); }); if (Object.keys(x).length) r[k] = x; }
        else if (PRODUTOS_COMPRA.includes(k) && n(v) > 0) velho[k] = n(v);
    });
    if (Object.keys(velho).length) r[SEM_DIST] = { ...velho, ...(r[SEM_DIST] || {}) };
    return r;
}
// Preço usado na comparação: o da distribuidora escolhida ou o menor do dia
// comparar: 'menor' (todas as distribuidoras), 'base' (só as da mesma base da nota) ou o id de uma distribuidora
export function precoBB(precosBB, dia, produto, comparar = 'menor', base = '', baseDaDist = () => '') {
    const dd = precosDoDia(precosBB, dia);
    if (comparar !== 'menor' && comparar !== 'base') return dd[comparar]?.[produto] ? { preco: dd[comparar][produto], dist: comparar } : null;
    // Só a Shell de LEM é comparada só com a bandeira branca de LEM (e Barreiras); as outras bases comparam com todas
    const soLEM = comparar === 'base' && baseCanonica(base) === BASE_LEM;
    let m = null;
    Object.entries(dd).forEach(([dist, x]) => {
        if (soLEM && baseCanonica(baseDaDist(dist)) !== BASE_LEM) return;
        if (x[produto] && (!m || x[produto] < m.preco)) m = { preco: x[produto], dist };
    });
    return m;
}

// ---------- regras de ajuste do preço da Shell (prazo e aditivo) ----------
// A nota vem a prazo e com produto aditivado; para comparar com a bandeira branca, tira-se o custo do prazo
// e o acréscimo do aditivo, comparando produto comum com produto comum.
export const REGRAS_PADRAO = { centavosDia: 0.75, dias: { 0: 4, 1: 4, 2: 4, 3: 3, 4: 2, 5: 4, 6: 4 }, aditivo: { diesel: 3, gasolina: 18, etanol: 0 }, operacao: 12 };
export const DIAS_SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
export const grupoCombustivel = (p) => (p === 's10' || p === 's500') ? 'diesel' : (p === 'comum' || p === 'vpower') ? 'gasolina' : 'etanol';
export function normalizarRegras(r) {
    const d = REGRAS_PADRAO, x = r || {};
    const num0 = (v, pad) => (v === undefined || v === null || v === '' || isNaN(Number(v))) ? pad : Number(v);
    return { centavosDia: num0(x.centavosDia, d.centavosDia), operacao: num0(x.operacao, d.operacao), dias: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(i => [i, num0(x.dias?.[i], d.dias[i])])),
        aditivo: { diesel: num0(x.aditivo?.diesel, d.aditivo.diesel), gasolina: num0(x.aditivo?.gasolina, d.aditivo.gasolina), etanol: num0(x.aditivo?.etanol, d.aditivo.etanol) } };
}
// desconto em R$/L sobre o preço da nota
export function ajusteShell(regras, dia, produto, aditivado) {
    const r = normalizarRegras(regras);
    const dias = r.dias[new Date(dia + 'T12:00:00').getDay()] || 0;
    const prazo = r.centavosDia * dias / 100;
    const aditivo = aditivado ? (r.aditivo[grupoCombustivel(produto)] || 0) / 100 : 0;
    const operacao = (r.operacao || 0) / 100;   // custo de operação fixo, em toda nota
    return { dias, prazo, aditivo, operacao, total: prazo + aditivo + operacao };
}
// a gasolina aditivada é comparada com a gasolina comum da bandeira branca
const produtoBB = (p) => p === 'vpower' ? 'comum' : p;

// ---------- cálculo ----------
// Linhas do comparativo: uma por produto de cada nota do mês
export function montarComparativo(cargas, compras, precosBB, mes, posto = '', comparar = 'menor', regras = REGRAS_PADRAO, baseDaDist = () => '') {
    const linhas = [];
    // CNPJ → base aprendido das notas que já têm a base gravada pelo XML
    const aprendidas = {};
    Object.entries(compras || {}).forEach(([ch, x]) => { if (x?.base && ch.length === 44) aprendidas[ch.slice(6, 20)] = x.base; });
    cargas.forEach(c => {
        if (c.status === 'cancelada' || !c.dataEmissao?.startsWith(mes) || (posto && c.posto !== posto) || POSTOS_SEM_SHELL.includes(c.posto)) return;
        // a gasolina aditivada não entra: a bandeira branca não tem o produto e o aditivo já é tratado pelas regras
        const prods = Object.entries(c.itens || {}).filter(([p, l]) => PRODUTOS_COMPRA.includes(p) && p !== 'vpower' && n(l) > 0);
        if (!prods.length) return;
        const cp = c.chave ? compras[c.chave] : null;
        const somaProd = cp ? Object.values(cp.itens || {}).reduce((s, x) => s + n(x.vProd), 0) : 0;
        prods.forEach(([p, l]) => {
            const base = { dia: c.dataEmissao, posto: c.posto, numero: c.numero || '', fornecedor: c.fornecedor || '', produto: p, litros: n(l) };
            let total = null;
            if (cp?.itens?.[p] && somaProd > 0) total = n(cp.itens[p].vProd) * (n(cp.vNF) || somaProd) / somaProd;   // impostos e despesas da nota divididos pelo valor de cada produto
            else if (prods.length === 1 && n(c.valor) > 0) total = n(c.valor);
            if (total === null) { linhas.push({ ...base, semPreco: true }); return; }
            const unitNota = total / base.litros;
            // aditivado: pela descrição do XML; a gasolina V-Power é sempre aditivada; sem XML não dá para saber
            const aditivado = cp?.itens?.[p] ? !!cp.itens[p].aditivado || p === 'vpower' : (p === 'vpower' ? true : null);
            const aj = ajusteShell(regras, c.dataEmissao, p, aditivado);
            const unit = unitNota - aj.total;
            const baseShell = baseDaNota(c, cp, aprendidas);
            const pb = precoBB(precosBB, c.dataEmissao, produtoBB(p), comparar, baseShell, baseDaDist);
            const bb = pb ? pb.preco : null;
            const linha = { ...base, totalNota: total, unitNota, total: unit * base.litros, unit, aj, aditivado, bb, dist: pb?.dist || null, base: baseShell };
            // diferença sempre sobre o preço Shell AJUSTADO (sem prazo, aditivo e operação), igual à coluna "Pago"
            if (bb) { linha.totalBB = bb * base.litros; linha.dif = linha.total - linha.totalBB; linha.difL = unit - bb; linha.acima = linha.difL > LIMITE_DIF_LITRO + 1e-9; }
            linhas.push(linha);
        });
    });
    return linhas.sort((a, b) => b.dia.localeCompare(a.dia) || a.posto.localeCompare(b.posto));
}

export function resumoComparativo(linhas) {
    const com = linhas.filter(l => l.bb);
    const soma = (lst, k) => lst.reduce((s, x) => s + n(x[k]), 0);
    const porProduto = PRODUTOS_COMPRA.map(p => {
        const lp = com.filter(l => l.produto === p);
        const litros = soma(lp, 'litros');
        return litros ? { produto: p, litros, total: soma(lp, 'total'), totalBB: soma(lp, 'totalBB'), dif: soma(lp, 'dif'), difL: soma(lp, 'dif') / litros, pct: soma(lp, 'totalBB') ? soma(lp, 'dif') / soma(lp, 'totalBB') : 0, acima: lp.filter(l => l.acima).length, n: lp.length } : null;
    }).filter(Boolean);
    const porPosto = [...new Set(com.map(l => l.posto))].sort().map(po => {
        const lp = com.filter(l => l.posto === po), litros = soma(lp, 'litros'), bb = soma(lp, 'totalBB');
        return { posto: po, litros, total: soma(lp, 'total'), totalBB: bb, dif: soma(lp, 'dif'), difL: soma(lp, 'dif') / litros, pct: bb ? soma(lp, 'dif') / bb : 0, acima: lp.filter(l => l.acima).length, n: lp.length };
    });
    const porBase = [...new Set(com.map(l => l.base || ''))].sort().map(b => {
        const lp = com.filter(l => (l.base || '') === b), litros = soma(lp, 'litros'), bb = soma(lp, 'totalBB');
        return { base: b, litros, total: soma(lp, 'total'), totalNota: soma(lp, 'totalNota'), totalBB: bb, dif: soma(lp, 'dif'), difL: soma(lp, 'dif') / litros, pct: bb ? soma(lp, 'dif') / bb : 0, n: lp.length };
    });
    const litros = soma(com, 'litros');
    return {
        porBase, semBaseShell: linhas.filter(l => l.semBase).length,
        compras: linhas.length, comparadas: com.length, semBB: linhas.filter(l => !l.semPreco && !l.bb && !l.semBase).length, semPreco: linhas.filter(l => l.semPreco).length,
        litros, total: soma(com, 'total'), totalNota: soma(com, 'totalNota'), totalBB: soma(com, 'totalBB'), dif: soma(com, 'dif'), difL: litros ? soma(com, 'dif') / litros : 0,
        semAditivoVerificado: linhas.filter(l => !l.semPreco && l.aditivado === null).length,
        acima: com.filter(l => l.acima).length, porProduto, porPosto, pct: soma(com, 'totalBB') ? soma(com, 'dif') / soma(com, 'totalBB') : 0
    };
}

export function textoComparativo(linhas, res, mes, posto = '', comparadoCom = 'menor preço do dia entre as distribuidoras') {
    const L = [`💲 *PREÇO DE COMPRA × BANDEIRA BRANCA*`, `📅 ${nomeMes(mes)}${posto ? ' · ' + posto : ' · Rede 2B'}`, `Comparado com: ${comparadoCom}`, ''];
    L.splice(4, 0, 'Shell sem o custo do prazo e sem o acréscimo do aditivo (produto comum × produto comum)');
    res.porProduto.forEach(x => L.push(`⛽ *${rotulosProdutos[x.produto]}*: ${num(x.litros)} L · Shell ${reais(x.total)} · bandeira branca ${reais(x.totalBB)} · *diferença ${reais(x.dif)}* (${centavos(x.difL)}) ${x.dif > 0 ? '🔴' : '🟢'}`));
    L.push('', `*Total*: Shell ${reais(res.total)} (nas notas ${reais(res.totalNota)}) · bandeira branca ${reais(res.totalBB)} · *diferença ${reais(res.dif)}* (${centavos(res.difL)})`);
    if (res.semBB) L.push(`⚠️ ${res.semBB} compra${res.semBB > 1 ? 's' : ''} sem preço da bandeira branca do dia (fora da conta)`);
    return L.join('\n');
}

const csvNum = (v, d = 2) => v === null || v === undefined || Number.isNaN(v) ? '' : Number(v).toFixed(d).replace('.', ',');
export function csvComparativo(linhas, nomeDist = (id) => id || '') {
    const cab = ['Data', 'Posto', 'NF', 'Fornecedor', 'Produto', 'Aditivado', 'Litros', 'Preço da nota R$/L', 'Dias de prazo', 'Desconto prazo R$/L', 'Desconto aditivo R$/L', 'Desconto custo de operação R$/L', 'Preço Shell ajustado R$/L', 'Total Shell ajustado R$', 'Distribuidora bandeira branca', 'Preço bandeira branca R$/L', 'Total bandeira branca R$', 'Diferença R$', 'Diferença R$/L', 'Situação'];
    const lin = linhas.map(l => [dataBR(l.dia), l.posto, l.numero, l.fornecedor, rotulosProdutos[l.produto], l.aditivado === null || l.aditivado === undefined ? 'sem XML' : l.aditivado ? 'sim' : 'não', l.litros, csvNum(l.unitNota, 4), l.aj ? l.aj.dias : '', csvNum(l.aj?.prazo, 4), csvNum(l.aj?.aditivo, 4), csvNum(l.aj?.operacao, 4), csvNum(l.unit, 4), csvNum(l.total), l.dist ? nomeDist(l.dist) : '', csvNum(l.bb, 4), csvNum(l.totalBB), csvNum(l.dif), csvNum(l.difL, 4),
        l.semPreco ? 'Sem preço (reimportar XML)' : !l.bb ? 'Sem preço bandeira branca do dia' : l.dif > 0 ? 'Shell mais cara' : 'Shell mais barata ou igual']);
    return [cab, ...lin].map(r => r.map(c => { const s = String(c ?? ''); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(';')).join('\r\n');
}

// ---------- tela ----------
let iniciado = false, cargasCache = null, compras = {}, precosBB = {}, distribuidoras = {}, regras = REGRAS_PADRAO, ultimo = null;
const nomeDist = (id) => id === SEM_DIST ? 'Sem distribuidora' : (distribuidoras[id]?.nome || 'Distribuidora removida');
const listaDist = () => Object.entries(distribuidoras).filter(([, d]) => d && d.ativa !== false).sort((a, b) => a[1].nome.localeCompare(b[1].nome));
const comparando = () => $('compras-comparar')?.value || 'base';
const baseDaDist = (id) => distribuidoras[id]?.base || '';
export const nomeBase = (b) => !b ? 'sem base' : ROTULO_BASE[baseCanonica(b)] || b;
// bases da Shell que apareceram nas notas importadas
const basesShell = () => [...new Set([...BASES, ...Object.values(compras).map(c => baseCanonica(c.base))].filter(Boolean))];
// distribuidora em que o preço digitado na linha é gravado
const distDaLinha = () => { const c = comparando(); if (c !== 'menor' && c !== 'base') return c; const l = listaDist(); return l.length === 1 ? l[0][0] : null; };
const textoContra = (c) => c === 'base' ? 'Shell de LEM × bandeira branca de LEM/Barreiras; demais bases × menor preço do dia' : c === 'menor' ? 'menor preço do dia entre as distribuidoras (todas as bases)' : nomeDist(c);
const ehAdmin = () => estado.perfil?.papel === 'admin';
export const podeVerCompras = () => ehAdmin();   // só o administrador vê esta aba

async function carregarBase(forcar = false) {
    const [c, p, ds, rg, todas] = await Promise.all([
        get(ref(db, CAMINHO.compras)).then(s => s.val() || {}),
        get(ref(db, CAMINHO.precosBB)).then(s => s.val() || {}),
        get(ref(db, CAMINHO.distribuidoras)).then(s => s.val() || {}),
        get(ref(db, CAMINHO.comprasRegras)).then(s => s.val()).catch(() => null),
        cargasCache && !forcar ? cargasCache : Promise.all(Object.keys(configPostos).map(p => buscarCargas(p, 400).catch(() => []))).then(l => l.flat())
    ]);
    compras = c; precosBB = p; distribuidoras = ds; cargasCache = todas;
    regras = normalizarRegras(rg);
    opcoesDistribuidoras(); preencherRegras();
}

function opcoesDistribuidoras() {
    const l = listaDist();
    const sel = $('compras-comparar'), atual = sel.value || 'base';
    sel.innerHTML = `<option value="base">LEM só com LEM/Barreiras; as outras bases com o menor preço do dia</option><option value="menor">Menor preço do dia (todas as bases)</option>` + l.map(([id, d]) => `<option value="${id}">${esc(d.nome)}${d.base ? ' · ' + esc(nomeBase(d.base)) : ''}</option>`).join('');
    // padrão: por base, assim que alguma distribuidora tiver base escolhida
    const temBase = l.some(([, d]) => d.base);
    sel.value = sel.dataset.escolhido && [...sel.options].some(o => o.value === atual) ? atual : (temBase ? 'base' : 'menor');
    desenharBases();
    const fd = $('bb-dist'), atualF = fd.value;
    fd.innerHTML = l.map(([id, d]) => `<option value="${id}">${esc(d.nome)}</option>`).join('') + `<option value="__nova">+ Nova distribuidora…</option>`;
    if ([...fd.options].some(o => o.value === atualF && atualF !== '__nova')) fd.value = atualF; else fd.value = l.length ? l[0][0] : '__nova';
    $('bb-nova').classList.toggle('oculto', fd.value !== '__nova');
}

// Base de cada distribuidora (a cidade da base da Shell com que ela é comparada)
function desenharBases() {
    const el = $('bb-bases'); if (!el) return;
    const bs = basesShell(), l = listaDist();
    el.innerHTML = !l.length ? '' : `<p class="dica">${bs.length ? 'Escolha a base de cada distribuidora: aparece no comparativo e no relatório para saber com quem cada compra foi comparada. Só LEM/BA muda a conta: as compras da Shell de LEM são comparadas só com as distribuidoras de LEM/Barreiras; as de outras bases, com o menor preço do dia entre todas.' : 'Ainda não há base da Shell: importe os XMLs das notas (botão "Importar XML" acima) para o sistema saber de que base saiu cada compra.'}</p>
        <div class="bases-lista">${l.map(([id, d]) => `<label class="base-linha"><b>${esc(d.nome)}</b>
            <select class="campo" data-base-dist="${id}"><option value="">Sem base</option>${[...new Set([...bs, baseCanonica(d.base)].filter(Boolean))].map(b => `<option value="${esc(b)}" ${baseCanonica(d.base) === b ? 'selected' : ''}>${esc(nomeBase(b))}</option>`).join('')}</select></label>`).join('')}</div>`;
}
async function salvarBaseDist(sel) {
    const id = sel.dataset.baseDist, d = distribuidoras[id]; if (!d) return;
    const base = sel.value;
    try {
        const novo = { nome: d.nome, ...(d.ativa === false ? { ativa: false } : {}), ...(base ? { base } : {}), em: serverTimestamp(), por: auth.currentUser.email };
        await set(ref(db, `${CAMINHO.distribuidoras}/${id}`), novo);
        distribuidoras[id] = { ...d, base: base || undefined };
        registrarLog('compras', `Base da distribuidora ${d.nome}: ${base ? nomeBase(base) : 'sem base'}`);
        aviso(`${d.nome}: base ${base ? nomeBase(base) : 'removida'}.`);
        opcoesDistribuidoras(); desenhar();
    } catch (err) { console.error(err); aviso('Não foi salvo: ' + (err.code || err.message) + '. Publique as regras novas do Firebase.', 'erro'); }
}

function mesesOpcoes() {
    const h = hojeISO(), [a, m] = h.split('-').map(Number), r = [];
    for (let i = 0; i < 12; i++) { const d = new Date(a, m - 1 - i, 1); const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; if (ym < '2026-11') break; r.push(ym); }
    return r;
}

export function iniciarCompras() {
    if (!podeVerCompras()) return;
    if (!iniciado) {
        iniciado = true;
        $('compras-mes').innerHTML = mesesOpcoes().map(m => `<option value="${m}">${nomeMes(m)}</option>`).join('');
        const opcoesPosto = () => { const v = $('compras-posto').value; $('compras-posto').innerHTML = `<option value="">Todos os postos${postosVisiveis().length < Object.keys(configPostos).length ? ' do filtro' : ''}</option>` + postosVisiveis().filter(p => !POSTOS_SEM_SHELL.includes(p)).map(p => `<option>${esc(p)}</option>`).join(''); if (postosVisiveis().includes(v) && !POSTOS_SEM_SHELL.includes(v)) $('compras-posto').value = v; };
        opcoesPosto();
        window.addEventListener('postos2b:filtro', () => { opcoesPosto(); if (cargasCache) desenhar(); });
        $('compras-mes').onchange = () => { desenhar(); desenharPrecos(); };
        $('compras-posto').onchange = desenhar;
        $('compras-comparar').onchange = () => { $('compras-comparar').dataset.escolhido = '1'; desenhar(); };
        $('bb-bases')?.addEventListener('change', (e) => { if (e.target.matches('[data-base-dist]')) salvarBaseDist(e.target); });
        $('bb-dist').onchange = () => { $('bb-nova').classList.toggle('oculto', $('bb-dist').value !== '__nova'); if ($('bb-dist').value === '__nova') $('bb-nova-nome').focus(); preencherFormPrecos(); };
        $('compras-atualizar').onclick = (e) => comEspera(e.currentTarget, async () => { await carregarBase(true); desenhar(); desenharPrecos(); });
        $('compras-csv').onclick = baixarCsv;
        $('compras-copiar').onclick = copiarResumo;
        $('compras-pdf').onclick = () => imprimirRelatorio('resumido');
        $('compras-pdf-det').onclick = () => imprimirRelatorio('detalhado');
        $('bb-data').value = hojeISO(); $('bb-data').max = hojeISO();
        $('bb-data').onchange = preencherFormPrecos;
        $('form-bb').onsubmit = salvarPrecosDia;
        $('form-regras').onsubmit = salvarRegras;
        $('bb-repetir').onclick = abrirRepetirPrecos;
        $('bb-ate').max = hojeISO();
        $('form-bb').classList.toggle('oculto', !ehAdmin());
        $('compras-importar-bloco').classList.toggle('oculto', !ehAdmin());
        $('compras-xml').onchange = importarXmls;
        $('compras-tabela').addEventListener('change', (e) => { if (e.target.matches('[data-bb-linha]')) salvarBBLinha(e.target); });
        $('compras-tabela').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('[data-bb-linha]')) { e.preventDefault(); e.target.blur(); } });
        $('bb-lista').addEventListener('click', async (e) => {
            const x = e.target.closest('[data-bb-exc]'); if (!x) return;
            const dia = x.dataset.bbExc, dist = x.dataset.bbDist, nome = nomeDist(dist);
            if (!await confirmar('Excluir preço', `Excluir o preço da ${nome} do dia ${dataBR(dia)}? As compras desse dia deixam de ser comparadas com ela.`, 'Excluir', true)) return;
            await comEspera(x, async () => {
                try {
                    await set(ref(db, `${CAMINHO.precosBB}/${dia}/${dist}`), null);
                    if (precosBB[dia]) { delete precosBB[dia][dist]; if (!Object.keys(precosBB[dia]).length) delete precosBB[dia]; }
                    registrarLog('compras', `Excluiu o preço da bandeira branca de ${nome} do dia ${dataBR(dia)}`);
                    aviso(`Preço da ${nome} de ${dataBR(dia).slice(0, 5)} excluído.`);
                    desenharPrecos(); desenhar();
                } catch (err) { console.error(err); aviso('Não foi excluído: ' + (err.code || err.message), 'erro'); }
            });
        });
        $('bb-lista').addEventListener('click', (e) => {
            const r = e.target.closest('[data-bb-rep]'); if (!r) return;
            // copia os preços daquele dia para o formulário, a partir do dia seguinte até hoje
            const x = precosDoDia(precosBB, r.dataset.bbRep)[r.dataset.bbDist] || {};
            $('bb-dist').value = r.dataset.bbDist; $('bb-nova').classList.add('oculto');
            PRODUTOS_COMPRA.forEach(p => { $(`bb-${p}`).value = x[p] ? String(x[p]).replace('.', ',') : ''; });
            const seg = diasEntre(r.dataset.bbRep, hojeISO())[1] || hojeISO();
            $('bb-data').value = seg; $('bb-ate').value = seg < hojeISO() ? hojeISO() : '';
            aviso(`Preços de ${nomeDist(r.dataset.bbDist)} de ${dataBR(r.dataset.bbRep).slice(0, 5)} copiados. Confira os dias, mude o que precisar e salve.`);
            $('form-bb').scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
        $('bb-lista').onclick = (e) => { const b = e.target.closest('[data-bb-dia]'); if (b) { $('bb-data').value = b.dataset.bbDia; if (b.dataset.bbDist && b.dataset.bbDist !== SEM_DIST) $('bb-dist').value = b.dataset.bbDist; $('bb-nova').classList.add('oculto'); preencherFormPrecos(); $('form-bb').scrollIntoView({ behavior: 'smooth', block: 'center' }); } };
    }
    $('compras-tabela').innerHTML = '<p class="dica">Carregando…</p>';
    carregarBase().then(() => { desenhar(); desenharPrecos(); }).catch(e => { console.error(e); $('compras-tabela').innerHTML = `<p class="dica dica-alerta">Não foi possível carregar: ${esc(e.code || e.message)}</p>`; });
}

function preencherFormPrecos() {
    const d = precosDoDia(precosBB, $('bb-data').value)[$('bb-dist').value] || {};
    PRODUTOS_COMPRA.forEach(p => { $(`bb-${p}`).value = d[p] ? String(d[p]).replace('.', ',') : ''; });
}

function desenharPrecos() {
    preencherFormPrecos();
    // todos os dias do mês escolhido no comparativo (antes mostrava só os 15 últimos dias)
    const mesSel = $('compras-mes')?.value || hojeISO().slice(0, 7);
    const dias = Object.keys(precosBB).filter(d => d.startsWith(mesSel)).sort().reverse();
    const hoje = Object.keys(precosDoDia(precosBB, hojeISO())).length;
    $('bb-resumo').textContent = hoje ? `Hoje: ${hoje} distribuidora${hoje > 1 ? 's' : ''}` : 'Falta o preço de hoje';
    $('bb-resumo').className = `chip secao-resumo ${hoje ? 'chip-verde' : 'chip-amarelo'}`;
    const linhas = [];
    dias.forEach(d => Object.entries(precosDoDia(precosBB, d)).sort((a, b) => nomeDist(a[0]).localeCompare(nomeDist(b[0]))).forEach(([dist, x]) => linhas.push({ d, dist, x })));
    $('bb-lista').innerHTML = linhas.length ? `<div class="tabela-rolagem"><table class="tabela-estoque"><thead><tr><th>Dia · distribuidora</th>${PRODUTOS_COMPRA.map(p => `<th>${rotulosProdutos[p]}</th>`).join('')}<th></th></tr></thead><tbody>
        ${linhas.map(({ d, dist, x }) => `<tr><td>${dataBR(d).slice(0, 5)}<small>${esc(nomeDist(dist))}</small></td>${PRODUTOS_COMPRA.map(p => `<td>${x[p] ? reaisL(x[p]) : '–'}</td>`).join('')}<td>${ehAdmin() && dist !== SEM_DIST ? `<button type="button" class="botao botao-texto" data-bb-dia="${d}" data-bb-dist="${dist}">Editar</button><button type="button" class="botao botao-texto" data-bb-rep="${d}" data-bb-dist="${dist}">Repetir</button><button type="button" class="botao botao-texto texto-perigo" data-bb-exc="${d}" data-bb-dist="${dist}">Excluir</button>` : ''}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="dica">Nenhum preço lançado ainda.</p>';
}

// dias de "de" até "ate" (inclusive), no máximo 62
function diasEntre(de, ate) {
    const r = [], d = new Date(de + 'T12:00:00'), fim = new Date((ate || de) + 'T12:00:00');
    while (d <= fim && r.length < 62) { r.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`); d.setDate(d.getDate() + 1); }
    return r;
}

// Último preço lançado da distribuidora antes do dia escolhido (para repetir)
function ultimoPrecoAntes(dist, dia) {
    const dias = Object.keys(precosBB).filter(d => d < dia).sort().reverse();
    for (const d of dias) { const x = precosDoDia(precosBB, d)[dist]; if (x && Object.keys(x).length) return { dia: d, precos: x }; }
    return null;
}

// Preço mais recente da distribuidora até o dia (inclusive)
function precoVigente(dist, dia) {
    const dias = Object.keys(precosBB).filter(d => d <= dia).sort().reverse();
    for (const d of dias) { const x = precosDoDia(precosBB, d)[dist]; if (x && Object.keys(x).length) return { dia: d, precos: x }; }
    return null;
}

// Plano de "repetir preços": para cada distribuidora e cada dia SEM preço no período, usa o último preço lançado antes.
// Se no meio do período já tem um preço lançado, os dias seguintes passam a usar esse.
export function planoRepetir(precos, dists, de, ate) {
    const ant = precosBB; precosBB = precos;
    try {
        const novos = [], semBase = [];
        dists.forEach(dist => {
            let ultimo = ultimoPrecoAntes(dist, de);
            diasEntre(de, ate).forEach(d => {
                const ja = precosDoDia(precos, d)[dist];
                if (ja && Object.keys(ja).length) { ultimo = { dia: d, precos: ja }; return; }
                if (!ultimo) { if (!semBase.includes(dist)) semBase.push(dist); return; }
                const v = {}; PRODUTOS_COMPRA.forEach(p => { if (ultimo.precos[p]) v[p] = ultimo.precos[p]; });
                novos.push({ dia: d, dist, precos: v, de: ultimo.dia });
            });
        });
        return { novos, semBase };
    } finally { precosBB = ant; }
}

function abrirRepetirPrecos() {
    const dists = listaDist();
    if (!dists.length) { aviso('Cadastre uma distribuidora primeiro.', 'erro'); return; }
    // sugestão: do dia seguinte ao último preço lançado (de qualquer base) até hoje
    const ultimoDia = Object.keys(precosBB).sort().at(-1);
    const de = ultimoDia && ultimoDia < hojeISO() ? diasEntre(ultimoDia, hojeISO())[1] : hojeISO();
    const fundo = janela(`
        <h3>Repetir preços</h3>
        <p class="texto-suave">Os dias sem preço recebem o último preço lançado de cada distribuidora. Dias que já têm preço não mudam.</p>
        <form class="pedir-campos form-repetir">
            <div><span class="rotulo">Distribuidoras</span>
                <div class="repetir-dists">${dists.map(([id, d]) => {
                    const u = precoVigente(id, hojeISO());
                    return `<label class="repetir-dist"><input type="checkbox" name="dist" value="${id}" ${u ? 'checked' : ''}> <b>${esc(d.nome)}</b> <small>${u ? `último: ${dataBR(u.dia).slice(0, 5)}` : 'sem preço'}</small></label>`;
                }).join('')}</div>
                <button type="button" class="botao botao-texto" data-marcar>Marcar todas</button>
            </div>
            <div class="grade-2">
                <div><label class="rotulo">Do dia</label><input type="date" class="campo" name="de" value="${de}" max="${hojeISO()}"></div>
                <div><label class="rotulo">Até o dia</label><input type="date" class="campo" name="ate" value="${hojeISO()}" max="${hojeISO()}"></div>
            </div>
            <p class="dica repetir-previa"></p>
            <div class="acoes">
                <button type="button" class="botao botao-claro" data-r="cancelar">Cancelar</button>
                <button type="submit" class="botao botao-sucesso">Repetir preços</button>
            </div>
        </form>`, (e, fechar) => {
            if (e.target === e.currentTarget || e.target.closest('[data-r="cancelar"]')) fechar();
            if (e.target.closest('[data-marcar]')) { form.querySelectorAll('[name=dist]').forEach(c => { c.checked = true; }); previa(); }
        });
    const form = fundo.querySelector('form');
    const ler = () => ({ dists: [...form.querySelectorAll('[name=dist]:checked')].map(c => c.value), de: form.elements.de.value, ate: form.elements.ate.value });
    const previa = () => {
        const { dists: ds, de, ate } = ler(), el = form.querySelector('.repetir-previa');
        if (!ds.length || !de || !ate || ate < de) { el.textContent = 'Escolha as distribuidoras e os dias.'; return; }
        const { novos, semBase } = planoRepetir(precosBB, ds, de, ate);
        el.textContent = (novos.length ? `Vai preencher ${novos.length} dia${novos.length > 1 ? 's' : ''} sem preço.` : 'Todos esses dias já têm preço.')
            + (semBase.length ? ` Sem preço anterior: ${semBase.map(nomeDist).join(', ')}.` : '');
    };
    form.addEventListener('change', previa); previa();
    form.onsubmit = async (e) => {
        e.preventDefault();
        const { dists: ds, de, ate } = ler();
        if (!ds.length) return aviso('Marque ao menos uma distribuidora.', 'erro');
        if (!de || !ate || ate < de) return aviso('O "até o dia" tem que ser depois do "do dia".', 'erro');
        if (ate > hojeISO()) return aviso('O "até o dia" não pode passar de hoje.', 'erro');
        if (diasEntre(de, ate).at(-1) !== ate) return aviso('No máximo 62 dias de uma vez.', 'erro');
        const { novos } = planoRepetir(precosBB, ds, de, ate);
        if (!novos.length) return aviso('Nada para preencher: esses dias já têm preço.', 'erro');
        await comEspera(e.submitter, async () => {
            try {
                const mud = {};
                novos.forEach(n => { mud[`${CAMINHO.precosBB}/${n.dia}/${n.dist}`] = { ...n.precos, em: serverTimestamp(), por: auth.currentUser.email }; });
                await update(ref(db), mud);
                novos.forEach(n => { precosBB[n.dia] = { ...(precosBB[n.dia] || {}), [n.dist]: n.precos }; });
                registrarLog('compras', `Repetiu preços da bandeira branca de ${dataBR(de)} a ${dataBR(ate)} (${novos.length} dias): ${[...new Set(novos.map(n => nomeDist(n.dist)))].join(', ')}`);
                fundo.classList.add('fechando'); setTimeout(() => fundo.remove(), 200);
                aviso(`Preços repetidos em ${novos.length} dia${novos.length > 1 ? 's' : ''}!`);
                desenharPrecos(); desenhar();
            } catch (err) { console.error(err); aviso('Não foi salvo: ' + (err.code || err.message), 'erro'); }
        });
    };
}

async function salvarPrecosDia(e) {
    e.preventDefault();
    const dia = $('bb-data').value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) { aviso('Escolha o dia.', 'erro'); return; }
    const ate = $('bb-ate').value && $('bb-ate').value !== dia ? $('bb-ate').value : '';
    if (ate && ate < dia) { aviso('O "até o dia" tem que ser depois do dia escolhido.', 'erro'); $('bb-ate').focus(); return; }
    if (ate && ate > hojeISO()) { aviso('O "até o dia" não pode passar de hoje.', 'erro'); $('bb-ate').focus(); return; }
    const dias = diasEntre(dia, ate);
    if (ate && dias.at(-1) !== ate) { aviso('No máximo 62 dias de uma vez.', 'erro'); return; }
    const v = {};
    for (const p of PRODUTOS_COMPRA) {
        const t = $(`bb-${p}`).value.trim().replace(',', '.');
        if (!t) continue;
        const x = Number(t);
        if (!(x > 1 && x < 20)) { aviso(`Preço de ${rotulosProdutos[p]} parece errado (use R$ por litro, ex.: 5,89).`, 'erro'); return; }
        v[p] = Math.round(x * 10000) / 10000;
    }
    if (!Object.keys(v).length) { aviso('Digite ao menos um preço.', 'erro'); return; }
    let dist = $('bb-dist').value;
    const nomeNovo = $('bb-nova-nome').value.trim().replace(/\s+/g, ' ').toUpperCase();
    if (dist === '__nova' && !nomeNovo) { aviso('Digite o nome da distribuidora.', 'erro'); $('bb-nova-nome').focus(); return; }
    if (dist === '__nova') { const ja = listaDist().find(([, d]) => d.nome === nomeNovo); if (ja) dist = ja[0]; }
    if (dias.length > 1 && dist !== '__nova') {
        const ja = dias.filter(d => Object.keys(precosDoDia(precosBB, d)[dist] || {}).length);
        if (ja.length && !(await confirmar('Substituir preços?', `${nomeDist(dist)} já tem preço em ${ja.length} desses dias (${ja.map(d => dataBR(d).slice(0, 5)).join(', ')}). Eles serão trocados pelos preços deste formulário.`, 'Substituir'))) return;
    }
    await comEspera(e.submitter, async () => {
        try {
            if (dist === '__nova') dist = await criarDistribuidora(nomeNovo);
            const mud = {};
            dias.forEach(d => { mud[`${CAMINHO.precosBB}/${d}/${dist}`] = { ...v, em: serverTimestamp(), por: auth.currentUser.email }; });
            await update(ref(db), mud);
            dias.forEach(d => { precosBB[d] = { ...(precosBB[d] || {}), [dist]: v }; });
            $('bb-nova-nome').value = ''; $('bb-ate').value = ''; opcoesDistribuidoras(); $('bb-dist').value = dist; $('bb-nova').classList.add('oculto');
            const quando = dias.length > 1 ? `de ${dataBR(dias[0])} a ${dataBR(dias.at(-1))} (${dias.length} dias)` : `em ${dataBR(dia)}`;
            registrarLog('compras', `Lançou o preço da bandeira branca de ${nomeDist(dist)} ${quando}: ${Object.entries(v).map(([p, x]) => `${rotulosProdutos[p]} ${reaisL(x)}`).join(', ')}`);
            aviso(dias.length > 1 ? `Preços salvos em ${dias.length} dias!` : 'Preços salvos!');
            desenharPrecos(); desenhar();
        } catch (err) { console.error(err); aviso('Não foi salvo: ' + (err.code || err.message), 'erro'); }
    });
}

// ---------- regras do ajuste (prazo e aditivo) ----------
function preencherRegras() {
    const r = normalizarRegras(regras);
    $('rg-centavos').value = String(r.centavosDia).replace('.', ',');
    $('rg-operacao').value = String(r.operacao).replace('.', ',');
    DIAS_SEMANA.forEach((_, i) => { $(`rg-dia-${i}`).value = r.dias[i]; });
    ['diesel', 'gasolina', 'etanol'].forEach(g => { $(`rg-${g}`).value = String(r.aditivo[g]).replace('.', ','); });
    const ex = ajusteShell(r, '2026-12-14', 's10', true);   // uma segunda-feira, diesel aditivado
    $('rg-resumo').textContent = `${String(r.centavosDia).replace('.', ',')}¢/dia · aditivo ${r.aditivo.diesel}/${r.aditivo.gasolina}/${r.aditivo.etanol}¢ · operação ${String(r.operacao).replace('.', ',')}¢`;
    $('rg-exemplo').textContent = `Exemplo: S-10 aditivado comprado numa segunda tem ${c1(ex.total)} centavos descontados do preço da nota (${c1(ex.prazo)} de prazo em ${ex.dias} dias + ${c1(ex.aditivo)} de aditivo + ${c1(ex.operacao)} de custo de operação).`;
}

async function salvarRegras(e) {
    e.preventDefault();
    const nu = (id, max) => { const v = Number(String($(id).value).trim().replace(',', '.')); return isNaN(v) || v < 0 || v > max ? null : v; };
    const r = { centavosDia: nu('rg-centavos', 5), operacao: nu('rg-operacao', 100), dias: {}, aditivo: { diesel: nu('rg-diesel', 100), gasolina: nu('rg-gasolina', 100), etanol: nu('rg-etanol', 100) } };
    DIAS_SEMANA.forEach((_, i) => { r.dias[i] = nu(`rg-dia-${i}`, 30); });
    if (r.centavosDia === null || r.operacao === null || Object.values(r.dias).some(v => v === null) || Object.values(r.aditivo).some(v => v === null)) { aviso('Confira os números: centavos por dia até 5, dias até 30, aditivo até 100 centavos.', 'erro'); return; }
    await comEspera(e.submitter, async () => {
        try {
            await set(ref(db, CAMINHO.comprasRegras), { ...r, em: serverTimestamp(), por: auth.currentUser.email });
            regras = normalizarRegras(r);
            registrarLog('compras', `Alterou as regras do comparativo: ${r.centavosDia}¢ por dia de prazo; custo de operação ${r.operacao}¢; dias ${DIAS_SEMANA.map((d, i) => `${d.slice(0, 3)} ${r.dias[i]}`).join(', ')}; aditivo diesel ${r.aditivo.diesel}¢, gasolina ${r.aditivo.gasolina}¢, etanol ${r.aditivo.etanol}¢`);
            aviso('Regras salvas! O comparativo já foi recalculado.');
            preencherRegras(); desenhar();
        } catch (err) { console.error(err); aviso('Não foi salvo: ' + (err.code || err.message), 'erro'); }
    });
}

async function criarDistribuidora(nome) {
    const id = 'd' + Date.now().toString(36);
    await set(ref(db, `${CAMINHO.distribuidoras}/${id}`), { nome: nome.slice(0, 60), em: serverTimestamp(), por: auth.currentUser.email });
    distribuidoras[id] = { nome: nome.slice(0, 60) };
    registrarLog('compras', `Cadastrou a distribuidora ${nome}`);
    return id;
}

function desenhar() {
    const mes = $('compras-mes').value, posto = $('compras-posto').value, comparar = comparando();
    const linhas = montarComparativo(cargasCache || [], compras, precosBB, mes, posto, comparar, regras, baseDaDist).filter(l => posto || postosVisiveis().includes(l.posto));
    const res = resumoComparativo(linhas);
    ultimo = { linhas, res, mes, posto, comparar };
    $('compras-resumo').textContent = res.comparadas ? `${reais(res.dif)} (${centavos(res.difL)})` : `${linhas.length} compras`;
    $('compras-resumo').className = `chip secao-resumo ${!res.comparadas ? 'chip-cinza' : res.difL > LIMITE_DIF_LITRO ? 'chip-vermelho' : 'chip-verde'}`;
    const card = (t, v, s, alerta) => `<div class="resumo-card ${alerta ? 'alerta' : ''}"><span>${t}</span><strong>${v}</strong><small>${s}</small></div>`;
    $('compras-cards').innerHTML = res.comparadas
        ? `<p class="compra-grupo">Com todos os custos, como vem na nota fiscal</p>`
        + card('Pago nas notas', reais(res.totalNota), `${num(res.litros)} L em ${res.comparadas} compra${res.comparadas > 1 ? 's' : ''}`)
        + card('Se fosse bandeira branca', reais(res.totalBB), 'mesma data e mesma quantidade')
        + card('Diferença pela nota', reais(res.totalNota - res.totalBB), `${centavos(res.litros ? (res.totalNota - res.totalBB) / res.litros : 0)} na média`, res.totalNota - res.totalBB > 0)
        + `<p class="compra-grupo">Shell com 7 centavos a menos por litro (sobre o preço da nota)</p>`
        + card('Shell − 7 centavos', reais(res.totalNota + ACRESCIMO_SHELL * res.litros), `nas notas ${reais(res.totalNota)} − ${reais(-ACRESCIMO_SHELL * res.litros)}`)
        + card('Se fosse bandeira branca', reais(res.totalBB), 'mesma data e mesma quantidade')
        + card('Diferença com −7 centavos', reais(res.totalNota + ACRESCIMO_SHELL * res.litros - res.totalBB), `${centavos(res.litros ? (res.totalNota - res.totalBB) / res.litros + ACRESCIMO_SHELL : 0)} na média`, res.totalNota + ACRESCIMO_SHELL * res.litros - res.totalBB > 0)
        + `<p class="compra-grupo">Só o produto, sem prazo do boleto, aditivo e operação</p>`
        + card('Shell ajustado', reais(res.total), `descontados ${reais(res.totalNota - res.total)} de prazo, aditivo e operação`)
        + card('Se fosse bandeira branca', reais(res.totalBB), 'mesma data e mesma quantidade')
        + card('Diferença do produto', reais(res.dif), `${centavos(res.difL)} na média`, res.difL > LIMITE_DIF_LITRO)
        : '';
    const avisos = [];
    const dl = distDaLinha();
    if (!listaDist().length) avisos.push('Cadastre a distribuidora de bandeira branca em "Preço da bandeira branca" (aqui embaixo) para lançar os preços.');
    else if (res.semBB) avisos.push(dl ? `${res.semBB} compra${res.semBB > 1 ? 's' : ''} sem o preço da bandeira branca: digite o preço de ${nomeDist(dl)} na coluna "B. branca R$/L" da linha (vale para o produto naquele dia).`
        : `${res.semBB} compra${res.semBB > 1 ? 's' : ''} sem o preço da bandeira branca. Para digitar na linha, escolha a distribuidora em "Comparar com"; ou lance o dia em "Preço da bandeira branca".`);
    if (res.semBaseShell) avisos.push(`${res.semBaseShell} compra${res.semBaseShell > 1 ? 's' : ''} sem a base da Shell: a nota foi lançada sem XML ou é de uma base nova. Importe o XML de uma delas no botão "Importar XML" aqui embaixo (as outras da mesma base passam a ser reconhecidas sozinhas). Enquanto isso ficam fora da conta.`);
    const basesSemDist = [...new Set(linhas.filter(l => !l.bb && l.base === BASE_LEM && !l.semPreco).map(l => l.base))].filter(b => !listaDist().some(([, d]) => baseCanonica(d.base) === b));
    if (comparar === 'base' && basesSemDist.length) avisos.push(`Nenhuma distribuidora cadastrada na base ${basesSemDist.map(nomeBase).join(', ')}: escolha a base das distribuidoras em "Preço da bandeira branca".`);
    if (res.semAditivoVerificado) avisos.push(`${res.semAditivoVerificado} compra${res.semAditivoVerificado > 1 ? 's' : ''} sem o XML guardado: não dá para saber se o produto é aditivado, então só o prazo foi descontado. Importe de novo o XML dessas notas (em Cargas) para conferir.`);
    if (res.semPreco) avisos.push(`${res.semPreco} produto${res.semPreco > 1 ? 's' : ''} de notas com mais de um produto, lançadas antes de 10/12, sem o preço de cada um. O sistema só passou a guardar o preço por produto agora: importe de novo o XML dessas notas (em Cargas ou aqui embaixo). A carga não é lançada de novo, só o preço é guardado.`);
    $('compras-avisos').innerHTML = avisos.map(a => `<p class="dica dica-alerta">${esc(a)}</p>`).join('');
    $('compras-produtos').innerHTML = res.porProduto.length ? `<div class="tabela-rolagem"><table class="tabela-estoque"><thead><tr><th>Produto</th><th>Litros</th><th>Pago</th><th>Bandeira branca</th><th>Diferença</th><th>Por litro</th><th>%</th></tr></thead><tbody>
        ${res.porProduto.map(x => { const c = x.difL > LIMITE_DIF_LITRO ? 'compra-acima' : 'compra-ok'; return `<tr><td>${rotulosProdutos[x.produto]}</td><td>${num(x.litros)}</td><td>${reais(x.total)}</td><td>${reais(x.totalBB)}</td><td class="${c}">${reais(x.dif)}</td><td class="${c}">${centavos(x.difL)}</td><td class="${c}">${pctTxt(x.pct)}</td></tr>`; }).join('')}
        </tbody></table></div>`
        + (res.porBase.length > 1 || (res.porBase[0] && res.porBase[0].base) ? `<div class="tabela-rolagem"><table class="tabela-estoque"><thead><tr><th>Base da Shell</th><th>Litros</th><th>Pago nas notas</th><th>Shell ajustado</th><th>Bandeira branca</th><th>Diferença do produto</th><th>Por litro</th></tr></thead><tbody>
        ${res.porBase.map(x => { const c = x.difL > LIMITE_DIF_LITRO ? 'compra-acima' : 'compra-ok'; return `<tr><td>${esc(nomeBase(x.base))}</td><td>${num(x.litros)}</td><td>${reais(x.totalNota)}</td><td>${reais(x.total)}</td><td>${reais(x.totalBB)}</td><td class="${c}">${reais(x.dif)}</td><td class="${c}">${centavos(x.difL)}</td></tr>`; }).join('')}
        </tbody></table></div>` : '') : '';
    $('compras-tabela').innerHTML = linhas.length ? `<div class="tabela-rolagem"><table class="tabela-estoque"><thead><tr><th>Dia · posto</th><th>Produto</th><th>Litros</th><th>Shell ajustado R$/L</th><th>Total Shell</th><th>B. branca R$/L</th><th>Total B. branca</th><th>Diferença</th></tr></thead><tbody>
        ${linhas.map(l => `<tr class="${l.acima ? 'compra-linha-acima' : ''}"><td>${dataBR(l.dia).slice(0, 5)} · ${esc(l.posto.replace(/^POSTO /, ''))}<small>${l.numero ? 'NF ' + esc(l.numero) : ''}</small></td><td>${rotulosProdutos[l.produto]}</td><td>${num(l.litros)}</td>
            ${l.semPreco ? `<td colspan="5" class="compra-falta">importe o XML de novo para separar o preço de cada produto</td>`
            : `<td>${reaisL(l.unit)}${detalheAjuste(l)}</td><td>${reais(l.total)}</td><td>${campoBB(l, dl)}</td>${l.bb ? `<td>${reais(l.totalBB)}</td><td class="${l.acima ? 'compra-acima' : 'compra-ok'}">${reais(l.dif)}<small>${centavos(l.difL)}</small></td>` : `<td colspan="2" class="compra-falta">${dl ? 'digite o preço da bandeira branca' : 'sem preço da bandeira branca'}</td>`}`}</tr>`).join('')}
        </tbody></table></div>
        <p class="legenda-compras"><span class="compra-ok">■ Shell mais barata</span> <span class="compra-acima">■ Shell mais cara</span></p>`
        : `<p class="dica">Nenhuma compra lançada em ${nomeMes(mes)}${posto ? ' para ' + esc(posto) : ''}.</p>`;
}

// Campo do preço da bandeira branca na própria linha (vale para o produto naquele dia, na distribuidora escolhida)
const campoBB = (l, dl) => {
    const nome = (l.dist ? `<small class="compra-dist">${esc(nomeDist(l.dist))}${baseDaDist(l.dist) ? ' · ' + esc(nomeBase(baseDaDist(l.dist))) : ''}</small>` : '') + (l.base ? `<small class="compra-dist">base Shell: ${esc(nomeBase(l.base))}</small>` : '');
    if (!ehAdmin() || !dl) return (l.bb ? reaisL(l.bb) : '–') + nome;
    const pbb = produtoBB(l.produto);   // a gasolina aditivada é comparada com a comum: o preço digitado é o da comum
    const atual = precosDoDia(precosBB, l.dia)[dl]?.[pbb];
    return `<input type="text" inputmode="decimal" class="campo campo-bb" data-bb-linha="${l.dia}|${pbb}|${dl}" value="${atual ? String(atual).replace('.', ',') : ''}" placeholder="R$/L" aria-label="Preço de ${esc(nomeDist(dl))} para ${rotulosProdutos[pbb]} em ${dataBR(l.dia)}">${pbb !== l.produto ? `<small class="compra-dist">${rotulosProdutos[pbb]}</small>` : ''}${nome}`;
};

async function salvarBBLinha(inp) {
    const [dia, p, dist] = inp.dataset.bbLinha.split('|');
    const t = inp.value.trim().replace(',', '.');
    const atual = n(precosDoDia(precosBB, dia)[dist]?.[p]) || null;
    if (!t) { inp.value = atual ? String(atual).replace('.', ',') : ''; return; }
    const x = Math.round(Number(t) * 10000) / 10000;
    if (!(x > 1 && x < 20)) { aviso(`Preço parece errado: use R$ por litro, ex.: 5,89.`, 'erro'); inp.focus(); return; }
    if (x === atual) return;
    inp.disabled = true;
    try {
        await update(ref(db, `${CAMINHO.precosBB}/${dia}/${dist}`), { [p]: x, em: serverTimestamp(), por: auth.currentUser.email });
        const dd = (precosBB[dia] && typeof precosBB[dia][dist] === 'object') ? precosBB[dia][dist] : {};
        precosBB[dia] = { ...(precosBB[dia] || {}), [dist]: { ...dd, [p]: x } };
        registrarLog('compras', `Preço da bandeira branca de ${rotulosProdutos[p]} (${nomeDist(dist)}) em ${dataBR(dia)}: ${reaisL(x)}`);
        aviso(`${nomeDist(dist)} · ${rotulosProdutos[p]} em ${dataBR(dia).slice(0, 5)}: ${reaisL(x)}`);
        const y = window.scrollY; desenhar(); desenharPrecos(); window.scrollTo(0, y);
    } catch (err) { console.error(err); aviso('Não foi salvo: ' + (err.code || err.message), 'erro'); inp.disabled = false; }
}

// "nota 5,9577 · −2,0¢ prazo (4 dias) · −3,0¢ aditivo"
const c1 = (v) => (v * 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
function detalheAjuste(l) {
    if (!l.aj) return '';
    const partes = [`nota ${String(l.unitNota.toFixed(4)).replace('.', ',')}`];
    if (l.aj.prazo) partes.push(`−${c1(l.aj.prazo)}¢ prazo (${l.aj.dias} dia${l.aj.dias > 1 ? 's' : ''})`);
    if (l.aj.aditivo) partes.push(`−${c1(l.aj.aditivo)}¢ aditivo`);
    if (l.aj.operacao) partes.push(`−${c1(l.aj.operacao)}¢ operação`);
    if (l.aditivado === null) partes.push('aditivo? sem XML');
    return `<small class="compra-ajuste">${partes.join(' · ')}</small>`;
}

function baixarCsv() {
    if (!ultimo?.linhas.length) { aviso('Nada para baixar neste mês.', 'erro'); return; }
    const blob = new Blob(['﻿' + csvComparativo(ultimo.linhas, nomeDist)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `compras-x-bandeira-branca-${ultimo.mes}${ultimo.posto ? '-' + ultimo.posto.toLowerCase().replace(/\s+/g, '-') : ''}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------- relatório em PDF (impressão) ----------
function imprimirRelatorio(modo = 'detalhado') {
    if (!ultimo?.res.comparadas) { aviso('Ainda não há compras com o preço da bandeira branca neste mês.', 'erro'); return; }
    const resumido = modo === 'resumido';
    const { linhas, res, mes, posto, comparar } = ultimo;
    const com = linhas.filter(l => l.bb);
    const classe = (difL) => difL > LIMITE_DIF_LITRO ? 'cp-acima' : 'cp-ok';
    const contra = textoContra(comparar);
    const linhaTot = (rot, x) => `<tr><td>${rot}</td><td>${num(x.litros)}</td><td>${reais(x.total)}</td><td>${reais(x.totalBB)}</td><td class="${classe(x.difL)}">${reais(x.dif)}</td><td class="${classe(x.difL)}"><b>${centavos(x.difL)}</b></td><td class="${classe(x.difL)}">${pctTxt(x.pct)}</td></tr>`;
    const cab = `<thead><tr><th></th><th>Litros</th><th>Shell ajustado</th><th>Bandeira branca</th><th>Diferença</th><th>Por litro</th><th>%</th></tr></thead>`;
    const totalLinha = `<tr class="cp-total"><td>Total</td><td>${num(res.litros)}</td><td>${reais(res.total)}</td><td>${reais(res.totalBB)}</td><td class="${classe(res.difL)}">${reais(res.dif)}</td><td class="${classe(res.difL)}"><b>${centavos(res.difL)}</b></td><td class="${classe(res.difL)}">${pctTxt(res.pct)}</td></tr>`;
    const area = document.createElement('div');
    area.id = 'relatorio-impressao';
    area.className = 'cp-impressao';
    const piores = com.filter(l => l.acima).sort((a, b) => b.difL - a.difL);
    const blocoAcima = piores.length ? `<h3>Maiores diferenças: Shell mais cara (${piores.length})</h3>
        <table class="cp-tab cp-det"><thead><tr><th>Dia</th><th>Posto</th><th>Produto</th><th>Litros</th><th>Shell ajustado R$/L</th><th>Bandeira branca R$/L</th><th>Diferença ¢/L</th><th>Diferença R$</th></tr></thead><tbody>
        ${piores.slice(0, 15).map(l => `<tr class="cp-linha-acima"><td>${dataBR(l.dia).slice(0, 5)}</td><td>${esc(l.posto.replace(/^POSTO /, ''))}</td><td>${rotulosProdutos[l.produto]}</td><td>${num(l.litros)}</td><td>${reaisL(l.unit)}<small>nota ${reaisL(l.unitNota)}</small></td><td>${reaisL(l.bb)}<small>${esc(nomeDist(l.dist))}${baseDaDist(l.dist) ? ' · ' + esc(nomeBase(baseDaDist(l.dist))) : ''}</small></td><td class="cp-acima"><b>${centavos(l.difL)}</b></td><td class="cp-acima">${reais(l.dif)}</td></tr>`).join('')}
        </tbody></table>${piores.length > 15 ? `<p class="obs">E mais ${piores.length - 15}: veja o relatório detalhado.</p>` : ''}`
        : `<h3>Maiores diferenças</h3><p class="cp-tudo-ok">Nenhuma compra da Shell saiu mais cara que a bandeira branca neste período.</p>`;
    // Compra a compra em ordem de data, com a diferença acumulada até chegar no total do período
    let soma = 0;
    const comAcum = [...com].sort((a, b) => a.dia.localeCompare(b.dia) || a.posto.localeCompare(b.posto) || String(a.numero).localeCompare(String(b.numero))).map(l => ({ ...l, acum: (soma += l.dif) }));
    // Comparativo pelo preço cheio da nota, com a abertura de onde vem a diferença
    const cheio = {};
    com.forEach(l => {
        const x = cheio[l.produto] ||= { litros: 0, nota: 0, bb: 0, prazo: 0, aditivo: 0, operacao: 0 };
        x.litros += l.litros; x.nota += l.totalNota; x.bb += l.totalBB;
        x.prazo += (l.aj?.prazo || 0) * l.litros; x.aditivo += (l.aj?.aditivo || 0) * l.litros; x.operacao += (l.aj?.operacao || 0) * l.litros;
    });
    const somaC = Object.values(cheio).reduce((t, x) => { Object.keys(x).forEach(k => { t[k] = (t[k] || 0) + x[k]; }); return t; }, {});
    const linhaCheio = (rot, x, cls = '') => { const dif = x.nota - x.bb, prod = dif - x.prazo - x.aditivo - x.operacao; return `<tr class="${cls}"><td>${rot}</td><td>${num(x.litros)}</td><td>${reais(x.nota)}</td><td>${reais(x.bb)}</td><td class="${classe(dif / x.litros)}"><b>${reais(dif)}</b></td><td class="${classe(dif / x.litros)}">${centavos(dif / x.litros)}</td><td class="${classe(dif / x.litros)}">${pctTxt(x.bb ? dif / x.bb : 0)}</td><td>${reais(x.prazo)}</td><td>${reais(x.aditivo)}</td><td>${reais(x.operacao)}</td><td class="${classe(prod / x.litros)}"><b>${reais(prod)}</b></td></tr>`; };
    const blocoCheio = `<h3>Pelo preço cheio da nota (com prazo do boleto, aditivo e custo de operação)</h3>
        <table class="cp-tab"><thead><tr><th></th><th>Litros</th><th>Pago nas notas</th><th>Bandeira branca</th><th>Diferença</th><th>Por litro</th><th>%</th><th>Prazo (boleto)</th><th>Aditivo</th><th>Operação</th><th>Produto</th></tr></thead><tbody>
        ${PRODUTOS_COMPRA.filter(p => cheio[p]).map(p => linhaCheio(rotulosProdutos[p], cheio[p])).join('')}${linhaCheio('Total', somaC, 'cp-total')}</tbody></table>
        <p class="obs">Diferença = pago nas notas − bandeira branca do mesmo dia. Ela se divide em: custo do prazo do boleto + acréscimo do aditivo + custo de operação + produto (o que a Shell cobrou a mais ou a menos pelo combustível em si).</p>`;
    area.innerHTML = `<style>@page { size: A4 ${resumido ? 'portrait' : 'landscape'}; margin: 10mm; }</style>
        <header><img src="img/logo-2b.png" alt=""><div><h1>Preço de compra × bandeira branca</h1><p>${resumido ? 'Resumo · ' : 'Detalhado · '}${posto ? esc(posto) : 'Rede 2B · todos os postos'} · ${nomeMes(mes)}</p></div>
            <div class="periodo"><span>Comparado com</span><b>${esc(contra)}</b></div></header>
        <p class="cp-grupo">Com todos os custos, como vem na nota fiscal</p>
        <div class="cp-cards">
            <div><span>Pago nas notas</span><b>${reais(res.totalNota)}</b><small>${num(res.litros)} L em ${res.comparadas} compra${res.comparadas > 1 ? 's' : ''} · com prazo do boleto, aditivo e operação</small></div>
            <div><span>Se fosse bandeira branca</span><b>${reais(res.totalBB)}</b><small>mesma data e mesma quantidade</small></div>
            <div class="${(res.totalNota - res.totalBB) > 0 ? 'alerta' : 'bom'}"><span>Diferença pela nota</span><b>${reais(res.totalNota - res.totalBB)}</b><small><b>${centavos(res.litros ? (res.totalNota - res.totalBB) / res.litros : 0)}</b> · ${pctTxt(res.totalBB ? (res.totalNota - res.totalBB) / res.totalBB : 0)} sobre a bandeira branca</small></div>
        </div>
        <p class="cp-grupo">Shell com 7 centavos a menos por litro (sobre o preço da nota)</p>
        <div class="cp-cards">
            <div><span>Shell − 7 centavos</span><b>${reais(res.totalNota + ACRESCIMO_SHELL * res.litros)}</b><small>nas notas ${reais(res.totalNota)} − ${reais(-ACRESCIMO_SHELL * res.litros)}</small></div>
            <div><span>Se fosse bandeira branca</span><b>${reais(res.totalBB)}</b><small>mesma data e mesma quantidade</small></div>
            <div class="${res.totalNota + ACRESCIMO_SHELL * res.litros - res.totalBB > 0 ? 'alerta' : 'bom'}"><span>Diferença com −7 centavos</span><b>${reais(res.totalNota + ACRESCIMO_SHELL * res.litros - res.totalBB)}</b><small><b>${centavos(res.litros ? (res.totalNota - res.totalBB) / res.litros + ACRESCIMO_SHELL : 0)}</b> · ${pctTxt(res.totalBB ? (res.totalNota + ACRESCIMO_SHELL * res.litros - res.totalBB) / res.totalBB : 0)} sobre a bandeira branca</small></div>
        </div>
        <p class="cp-grupo">Só o produto, sem prazo do boleto, aditivo e operação</p>
        <div class="cp-cards">
            <div><span>Shell ajustado</span><b>${reais(res.total)}</b><small>descontados ${reais(res.totalNota - res.total)} de prazo, aditivo e operação</small></div>
            <div><span>Se fosse bandeira branca</span><b>${reais(res.totalBB)}</b><small>mesma data e mesma quantidade</small></div>
            <div class="${res.difL > LIMITE_DIF_LITRO ? 'alerta' : 'bom'}"><span>Diferença do produto</span><b>${reais(res.dif)}</b><small><b>${centavos(res.difL)}</b> · ${pctTxt(res.pct)} sobre a bandeira branca</small></div>
        </div>
        ${blocoCheio}
        <h3>Por produto (preço do produto, sem prazo, aditivo e operação)</h3>
        <table class="cp-tab">${cab}<tbody>${res.porProduto.map(x => linhaTot(rotulosProdutos[x.produto], x)).join('')}${totalLinha}</tbody></table>
        ${res.porBase.length > 1 || res.porBase[0]?.base ? `<h3>Por base da Shell</h3><table class="cp-tab">${cab}<tbody>${res.porBase.map(x => linhaTot(esc(nomeBase(x.base)), x)).join('')}${totalLinha}</tbody></table>` : ''}
        ${!posto && res.porPosto.length > 1 ? `<h3>Por posto</h3><table class="cp-tab">${cab}<tbody>${res.porPosto.map(x => linhaTot(esc(x.posto), x)).join('')}${totalLinha}</tbody></table>` : ''}
        ${resumido ? blocoAcima : `<h3>Compra a compra</h3>
        <table class="cp-tab cp-det"><thead><tr><th>Dia</th><th>Posto</th><th>NF</th><th>Produto</th><th>Litros</th><th>Nota R$/L</th><th>Desconto ¢/L</th><th>Shell ajustado R$/L</th><th>Bandeira branca R$/L</th><th>Diferença ¢/L</th><th>%</th><th>Diferença R$</th><th>Acumulado R$</th></tr></thead><tbody>
            ${comAcum.map(l => `<tr class="${l.acima ? 'cp-linha-acima' : ''}"><td>${dataBR(l.dia).slice(0, 5)}</td><td>${esc(l.posto.replace(/^POSTO /, ''))}</td><td>${esc(l.numero)}</td><td>${rotulosProdutos[l.produto]}</td><td>${num(l.litros)}</td><td>${reaisL(l.unitNota)}${l.base ? `<small>base ${esc(nomeBase(l.base))}</small>` : ''}</td><td>−${c1(l.aj.total)}<small>${[l.aj.prazo ? `prazo ${l.aj.dias}d` : '', l.aj.aditivo ? 'aditivo' : '', l.aj.operacao ? 'operação' : '', l.aditivado === null ? 'sem XML' : ''].filter(Boolean).join(' · ')}</small></td><td>${reaisL(l.unit)}</td><td>${reaisL(l.bb)}<small>${esc(nomeDist(l.dist))}${baseDaDist(l.dist) ? ' · ' + esc(nomeBase(baseDaDist(l.dist))) : ''}</small></td><td class="${classe(l.difL)}"><b>${centavos(l.difL)}</b></td><td class="${classe(l.difL)}">${pctTxt(l.bb ? (l.unit - l.bb) / l.bb : 0)}</td><td class="${classe(l.difL)}">${reais(l.dif)}</td><td class="${classe(l.acum)}"><b>${reais(l.acum)}</b></td></tr>`).join('')}
        </tbody></table>`}
        <p class="cp-legenda"><span class="cp-ok">■ Shell mais barata que a bandeira branca</span><span class="cp-acima">■ Shell mais cara que a bandeira branca</span></p>
        <p class="obs">Shell ajustado = preço da nota − custo do prazo (${c1(normalizarRegras(regras).centavosDia / 100)}¢ por dia) − acréscimo do aditivo (diesel ${normalizarRegras(regras).aditivo.diesel}¢, gasolina ${normalizarRegras(regras).aditivo.gasolina}¢, etanol ${normalizarRegras(regras).aditivo.etanol}¢) − custo de operação (${normalizarRegras(regras).operacao}¢), para comparar produto comum com produto comum. Diferença = Shell ajustado − bandeira branca do mesmo dia, para a mesma quantidade. Positiva: a Shell saiu mais cara; negativa: saiu mais barata. A gasolina aditivada não entra: a bandeira branca não tem esse produto. Porcentagem calculada sobre o valor da bandeira branca.${res.semBB ? ` ${res.semBB} compra${res.semBB > 1 ? 's' : ''} sem preço da bandeira branca do dia ficaram fora da conta.` : ''}${res.semPreco ? ` ${res.semPreco} produto${res.semPreco > 1 ? 's' : ''} sem o preço separado na nota ficaram fora.` : ''}</p>
        <footer>Gerado em ${new Date().toLocaleString('pt-BR')} · Sistema Postos 2B</footer>`;
    document.getElementById('relatorio-impressao')?.remove();
    document.body.appendChild(area);
    const img = area.querySelector('img');
    const ir = () => { window.print(); setTimeout(() => area.remove(), 1000); };
    if (img.complete) setTimeout(ir, 100); else { img.onload = ir; img.onerror = ir; }
}

async function copiarResumo() {
    if (!ultimo?.res.comparadas) { aviso('Ainda não há compras com o preço da bandeira branca neste mês.', 'erro'); return; }
    const t = textoComparativo(ultimo.linhas, ultimo.res, ultimo.mes, ultimo.posto, textoContra(ultimo.comparar));
    try { await navigator.clipboard.writeText(t); aviso('Resumo copiado! Cole no grupo do WhatsApp.'); }
    catch (e) { aviso('Não foi possível copiar.', 'erro'); }
}

async function importarXmls(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    let ok = 0, fora = 0;
    for (const f of files) {
        const d = lerXML(await f.text(), f.name);
        if (d.erro || d.tipo !== 'nfe') { fora++; continue; }
        try { if (await salvarPrecosNota(d)) ok++; else fora++; } catch (err) { console.error(err); fora++; }
    }
    if (ok) { registrarLog('compras', `Importou os preços de ${ok} nota${ok > 1 ? 's' : ''} pelo XML`); await carregarBase(); desenhar(); }
    aviso(`${ok} nota${ok !== 1 ? 's' : ''} com preço importado${fora ? `, ${fora} arquivo${fora > 1 ? 's' : ''} ignorado${fora > 1 ? 's' : ''} (não é NF-e de combustível de posto)` : ''}.`, ok ? 'ok' : 'erro');
}
