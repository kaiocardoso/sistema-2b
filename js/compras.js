// Preço de compra: cada nota comprada (Shell/Raízen) comparada com o preço da bandeira branca do mesmo dia.
// Diferença por litro até LIMITE_DIF_LITRO é aceitável; acima disso fica em vermelho.
import { db, ref, get, set, update, serverTimestamp, auth, CAMINHO } from "./firebase.js";
import { configPostos, rotulosProdutos } from "./config.js";
import { estado, buscarCargas, registrarLog } from "./dados.js";
import { lerXML } from "./xml-cargas.js";
import { $, esc, num, hojeISO, dataBR, aviso, comEspera } from "./util.js";
import { icone } from "./icones.js";

export const LIMITE_DIF_LITRO = 0.07;
export const PRODUTOS_COMPRA = ['s10', 's500', 'comum', 'vpower', 'etanol'];

const reais = (v) => (v < 0 ? '−' : '') + 'R$ ' + Math.abs(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const reaisL = (v) => (v < 0 ? '−' : '') + 'R$ ' + Math.abs(v).toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
const centavos = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v * 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' ¢/L';
const n = (v) => Number(v) || 0;
const nomeMes = (ym) => { const [a, m] = ym.split('-').map(Number); return new Date(a, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }).replace(/^./, c => c.toUpperCase()); };

// ---------- gravação ----------
// Preço de cada produto de uma NF-e (chamado ao importar o XML)
export async function salvarPrecosNota(d) {
    if (!d?.chave || d.chave.length !== 44 || !d.posto || !d.precos || !Object.keys(d.precos).length) return false;
    const itens = {};
    Object.entries(d.precos).forEach(([p, x]) => { if (PRODUTOS_COMPRA.includes(p) && x.litros > 0 && x.vProd > 0) itens[p] = { litros: Math.round(x.litros), vProd: Math.round(x.vProd * 100) / 100 }; });
    if (!Object.keys(itens).length) return false;
    await set(ref(db, `${CAMINHO.compras}/${d.chave}`), {
        posto: d.posto, numero: String(d.numero || '').slice(0, 20), dataEmissao: d.dataEmissao, fornecedor: String(d.fornecedor || '').slice(0, 120),
        vNF: Math.round(n(d.valor) * 100) / 100, itens, em: serverTimestamp(), por: auth.currentUser.email
    });
    return true;
}

// ---------- cálculo ----------
// Linhas do comparativo: uma por produto de cada nota do mês
export function montarComparativo(cargas, compras, precosBB, mes, posto = '') {
    const linhas = [];
    cargas.forEach(c => {
        if (c.status === 'cancelada' || !c.dataEmissao?.startsWith(mes) || (posto && c.posto !== posto)) return;
        const prods = Object.entries(c.itens || {}).filter(([p, l]) => PRODUTOS_COMPRA.includes(p) && n(l) > 0);
        if (!prods.length) return;
        const cp = c.chave ? compras[c.chave] : null;
        const somaProd = cp ? Object.values(cp.itens || {}).reduce((s, x) => s + n(x.vProd), 0) : 0;
        prods.forEach(([p, l]) => {
            const base = { dia: c.dataEmissao, posto: c.posto, numero: c.numero || '', fornecedor: c.fornecedor || '', produto: p, litros: n(l) };
            let total = null;
            if (cp?.itens?.[p] && somaProd > 0) total = n(cp.itens[p].vProd) * (n(cp.vNF) || somaProd) / somaProd;   // impostos e despesas da nota divididos pelo valor de cada produto
            else if (prods.length === 1 && n(c.valor) > 0) total = n(c.valor);
            if (total === null) { linhas.push({ ...base, semPreco: true }); return; }
            const unit = total / base.litros;
            const bb = n(precosBB[c.dataEmissao]?.[p]) || null;
            const linha = { ...base, total, unit, bb };
            if (bb) { linha.totalBB = bb * base.litros; linha.dif = total - linha.totalBB; linha.difL = unit - bb; linha.acima = linha.difL > LIMITE_DIF_LITRO + 1e-9; }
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
        return litros ? { produto: p, litros, total: soma(lp, 'total'), totalBB: soma(lp, 'totalBB'), dif: soma(lp, 'dif'), difL: soma(lp, 'dif') / litros, acima: lp.filter(l => l.acima).length } : null;
    }).filter(Boolean);
    const litros = soma(com, 'litros');
    return {
        compras: linhas.length, comparadas: com.length, semBB: linhas.filter(l => !l.semPreco && !l.bb).length, semPreco: linhas.filter(l => l.semPreco).length,
        litros, total: soma(com, 'total'), totalBB: soma(com, 'totalBB'), dif: soma(com, 'dif'), difL: litros ? soma(com, 'dif') / litros : 0,
        acima: com.filter(l => l.acima).length, porProduto
    };
}

export function textoComparativo(linhas, res, mes, posto = '') {
    const L = [`💲 *PREÇO DE COMPRA × BANDEIRA BRANCA*`, `📅 ${nomeMes(mes)}${posto ? ' · ' + posto : ' · Rede 2B'}`, `Limite aceitável: até ${(LIMITE_DIF_LITRO * 100).toLocaleString('pt-BR')} centavos por litro`, ''];
    res.porProduto.forEach(x => L.push(`⛽ *${rotulosProdutos[x.produto]}*: ${num(x.litros)} L · pago ${reais(x.total)} · bandeira branca ${reais(x.totalBB)} · *diferença ${reais(x.dif)}* (${centavos(x.difL)})${x.acima ? ` 🔴 ${x.acima} compra${x.acima > 1 ? 's' : ''} acima do limite` : ' 🟢'}`));
    L.push('', `*Total*: pago ${reais(res.total)} · bandeira branca ${reais(res.totalBB)} · *diferença ${reais(res.dif)}* (${centavos(res.difL)})`);
    if (res.semBB) L.push(`⚠️ ${res.semBB} compra${res.semBB > 1 ? 's' : ''} sem preço da bandeira branca do dia (fora da conta)`);
    return L.join('\n');
}

const csvNum = (v, d = 2) => v === null || v === undefined || Number.isNaN(v) ? '' : Number(v).toFixed(d).replace('.', ',');
export function csvComparativo(linhas) {
    const cab = ['Data', 'Posto', 'NF', 'Fornecedor', 'Produto', 'Litros', 'Preço Shell R$/L', 'Total Shell R$', 'Preço bandeira branca R$/L', 'Total bandeira branca R$', 'Diferença R$', 'Diferença R$/L', 'Situação'];
    const lin = linhas.map(l => [dataBR(l.dia), l.posto, l.numero, l.fornecedor, rotulosProdutos[l.produto], l.litros, csvNum(l.unit, 4), csvNum(l.total), csvNum(l.bb, 4), csvNum(l.totalBB), csvNum(l.dif), csvNum(l.difL, 4),
        l.semPreco ? 'Sem preço (reimportar XML)' : !l.bb ? 'Sem preço bandeira branca do dia' : l.acima ? 'Acima de 7 centavos' : 'Aceitável']);
    return [cab, ...lin].map(r => r.map(c => { const s = String(c ?? ''); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(';')).join('\r\n');
}

// ---------- tela ----------
let iniciado = false, cargasCache = null, compras = {}, precosBB = {}, ultimo = null;
const ehAdmin = () => estado.perfil?.papel === 'admin';
export const podeVerCompras = () => ehAdmin();   // só o administrador vê esta aba

async function carregarBase(forcar = false) {
    const [c, p, todas] = await Promise.all([
        get(ref(db, CAMINHO.compras)).then(s => s.val() || {}),
        get(ref(db, CAMINHO.precosBB)).then(s => s.val() || {}),
        cargasCache && !forcar ? cargasCache : Promise.all(Object.keys(configPostos).map(p => buscarCargas(p, 400).catch(() => []))).then(l => l.flat())
    ]);
    compras = c; precosBB = p; cargasCache = todas;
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
        $('compras-posto').innerHTML = `<option value="">Todos os postos</option>` + Object.keys(configPostos).map(p => `<option>${esc(p)}</option>`).join('');
        $('compras-mes').onchange = $('compras-posto').onchange = desenhar;
        $('compras-atualizar').onclick = (e) => comEspera(e.currentTarget, async () => { await carregarBase(true); desenhar(); desenharPrecos(); });
        $('compras-csv').onclick = baixarCsv;
        $('compras-copiar').onclick = copiarResumo;
        $('bb-data').value = hojeISO(); $('bb-data').max = hojeISO();
        $('bb-data').onchange = preencherFormPrecos;
        $('form-bb').onsubmit = salvarPrecosDia;
        $('form-bb').classList.toggle('oculto', !ehAdmin());
        $('compras-importar-bloco').classList.toggle('oculto', !ehAdmin());
        $('compras-xml').onchange = importarXmls;
        $('compras-tabela').addEventListener('change', (e) => { if (e.target.matches('[data-bb-linha]')) salvarBBLinha(e.target); });
        $('compras-tabela').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('[data-bb-linha]')) { e.preventDefault(); e.target.blur(); } });
        $('bb-lista').onclick = (e) => { const b = e.target.closest('[data-bb-dia]'); if (b) { $('bb-data').value = b.dataset.bbDia; preencherFormPrecos(); $('form-bb').scrollIntoView({ behavior: 'smooth', block: 'center' }); } };
    }
    $('compras-tabela').innerHTML = '<p class="dica">Carregando…</p>';
    carregarBase().then(() => { desenhar(); desenharPrecos(); }).catch(e => { console.error(e); $('compras-tabela').innerHTML = `<p class="dica dica-alerta">Não foi possível carregar: ${esc(e.code || e.message)}</p>`; });
}

function preencherFormPrecos() {
    const d = precosBB[$('bb-data').value] || {};
    PRODUTOS_COMPRA.forEach(p => { $(`bb-${p}`).value = d[p] ? String(d[p]) : ''; });
}

function desenharPrecos() {
    preencherFormPrecos();
    const dias = Object.keys(precosBB).sort().reverse().slice(0, 15);
    $('bb-resumo').textContent = precosBB[hojeISO()] ? 'Preço de hoje lançado' : 'Falta o preço de hoje';
    $('bb-resumo').className = `chip secao-resumo ${precosBB[hojeISO()] ? 'chip-verde' : 'chip-amarelo'}`;
    $('bb-lista').innerHTML = dias.length ? `<div class="tabela-rolagem"><table class="tabela-estoque"><thead><tr><th>Dia</th>${PRODUTOS_COMPRA.map(p => `<th>${rotulosProdutos[p]}</th>`).join('')}<th></th></tr></thead><tbody>
        ${dias.map(d => `<tr><td>${dataBR(d)}</td>${PRODUTOS_COMPRA.map(p => `<td>${precosBB[d][p] ? reaisL(n(precosBB[d][p])) : '–'}</td>`).join('')}<td>${ehAdmin() ? `<button type="button" class="botao botao-texto" data-bb-dia="${d}">Editar</button>` : ''}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="dica">Nenhum preço lançado ainda.</p>';
}

async function salvarPrecosDia(e) {
    e.preventDefault();
    const dia = $('bb-data').value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) { aviso('Escolha o dia.', 'erro'); return; }
    const v = {};
    for (const p of PRODUTOS_COMPRA) {
        const t = $(`bb-${p}`).value.trim().replace(',', '.');
        if (!t) continue;
        const x = Number(t);
        if (!(x > 1 && x < 20)) { aviso(`Preço de ${rotulosProdutos[p]} parece errado (use R$ por litro, ex.: 5,89).`, 'erro'); return; }
        v[p] = Math.round(x * 10000) / 10000;
    }
    if (!Object.keys(v).length) { aviso('Digite ao menos um preço.', 'erro'); return; }
    await comEspera(e.submitter, async () => {
        try {
            await set(ref(db, `${CAMINHO.precosBB}/${dia}`), { ...v, em: serverTimestamp(), por: auth.currentUser.email });
            precosBB[dia] = v;
            registrarLog('compras', `Lançou o preço da bandeira branca de ${dataBR(dia)}: ${Object.entries(v).map(([p, x]) => `${rotulosProdutos[p]} ${reaisL(x)}`).join(', ')}`);
            aviso('Preços salvos!');
            desenharPrecos(); desenhar();
        } catch (err) { console.error(err); aviso('Não foi salvo: ' + (err.code || err.message), 'erro'); }
    });
}

function desenhar() {
    const mes = $('compras-mes').value, posto = $('compras-posto').value;
    const linhas = montarComparativo(cargasCache || [], compras, precosBB, mes, posto);
    const res = resumoComparativo(linhas);
    ultimo = { linhas, res, mes, posto };
    $('compras-resumo').textContent = res.comparadas ? `${reais(res.dif)} (${centavos(res.difL)})` : `${linhas.length} compras`;
    $('compras-resumo').className = `chip secao-resumo ${!res.comparadas ? 'chip-cinza' : res.difL > LIMITE_DIF_LITRO ? 'chip-vermelho' : 'chip-verde'}`;
    const card = (t, v, s, alerta) => `<div class="resumo-card ${alerta ? 'alerta' : ''}"><span>${t}</span><strong>${v}</strong><small>${s}</small></div>`;
    $('compras-cards').innerHTML = res.comparadas
        ? card('Pago (Shell)', reais(res.total), `${num(res.litros)} L em ${res.comparadas} compra${res.comparadas > 1 ? 's' : ''}`)
        + card('Se fosse bandeira branca', reais(res.totalBB), 'mesma data e mesma quantidade')
        + card('Diferença', reais(res.dif), `${centavos(res.difL)} na média`, res.difL > LIMITE_DIF_LITRO)
        + card('Acima de 7 centavos', String(res.acima), res.acima ? 'compras fora do aceitável' : 'todas dentro do aceitável', res.acima > 0)
        : '';
    const avisos = [];
    if (res.semBB) avisos.push(`${res.semBB} compra${res.semBB > 1 ? 's' : ''} sem o preço da bandeira branca: digite o preço na coluna "B. branca R$/L" da linha (vale para o produto naquele dia).`);
    if (res.semPreco) avisos.push(`${res.semPreco} produto${res.semPreco > 1 ? 's' : ''} de notas com mais de um produto, lançadas antes de 10/12, sem o preço de cada um. O sistema só passou a guardar o preço por produto agora: importe de novo o XML dessas notas (em Cargas ou aqui embaixo). A carga não é lançada de novo, só o preço é guardado.`);
    $('compras-avisos').innerHTML = avisos.map(a => `<p class="dica dica-alerta">${esc(a)}</p>`).join('');
    $('compras-produtos').innerHTML = res.porProduto.length ? `<div class="tabela-rolagem"><table class="tabela-estoque"><thead><tr><th>Produto</th><th>Litros</th><th>Pago</th><th>Bandeira branca</th><th>Diferença</th><th>Por litro</th></tr></thead><tbody>
        ${res.porProduto.map(x => `<tr><td>${rotulosProdutos[x.produto]}</td><td>${num(x.litros)}</td><td>${reais(x.total)}</td><td>${reais(x.totalBB)}</td><td class="${x.difL > LIMITE_DIF_LITRO ? 'compra-acima' : 'compra-ok'}">${reais(x.dif)}</td><td class="${x.difL > LIMITE_DIF_LITRO ? 'compra-acima' : 'compra-ok'}">${centavos(x.difL)}</td></tr>`).join('')}
        </tbody></table></div>` : '';
    $('compras-tabela').innerHTML = linhas.length ? `<div class="tabela-rolagem"><table class="tabela-estoque"><thead><tr><th>Dia · posto</th><th>Produto</th><th>Litros</th><th>Shell R$/L</th><th>Total Shell</th><th>B. branca R$/L</th><th>Total B. branca</th><th>Diferença</th></tr></thead><tbody>
        ${linhas.map(l => `<tr class="${l.acima ? 'compra-linha-acima' : ''}"><td>${dataBR(l.dia).slice(0, 5)} · ${esc(l.posto.replace(/^POSTO /, ''))}<small>${l.numero ? 'NF ' + esc(l.numero) : ''}</small></td><td>${rotulosProdutos[l.produto]}</td><td>${num(l.litros)}</td>
            ${l.semPreco ? `<td colspan="5" class="compra-falta">importe o XML de novo para separar o preço de cada produto</td>`
            : `<td>${reaisL(l.unit)}</td><td>${reais(l.total)}</td><td>${campoBB(l)}</td>${l.bb ? `<td>${reais(l.totalBB)}</td><td class="${l.acima ? 'compra-acima' : 'compra-ok'}">${reais(l.dif)}<small>${centavos(l.difL)}</small></td>` : `<td colspan="2" class="compra-falta">digite o preço da bandeira branca</td>`}`}</tr>`).join('')}
        </tbody></table></div>
        <p class="legenda-compras"><span class="compra-ok">■ até 7 centavos por litro: aceitável</span> <span class="compra-acima">■ acima de 7 centavos: não aceitável</span></p>`
        : `<p class="dica">Nenhuma compra lançada em ${nomeMes(mes)}${posto ? ' para ' + esc(posto) : ''}.</p>`;
}

// Campo do preço da bandeira branca na própria linha (vale para o produto naquele dia)
const campoBB = (l) => ehAdmin()
    ? `<input type="text" inputmode="decimal" class="campo campo-bb" data-bb-linha="${l.dia}|${l.produto}" value="${l.bb ? String(l.bb).replace('.', ',') : ''}" placeholder="R$/L" aria-label="Preço bandeira branca de ${rotulosProdutos[l.produto]} em ${dataBR(l.dia)}">`
    : (l.bb ? reaisL(l.bb) : '–');

async function salvarBBLinha(inp) {
    const [dia, p] = inp.dataset.bbLinha.split('|');
    const t = inp.value.trim().replace(',', '.');
    const atual = n(precosBB[dia]?.[p]) || null;
    if (!t) { inp.value = atual ? String(atual).replace('.', ',') : ''; return; }
    const x = Math.round(Number(t) * 10000) / 10000;
    if (!(x > 1 && x < 20)) { aviso(`Preço parece errado: use R$ por litro, ex.: 5,89.`, 'erro'); inp.focus(); return; }
    if (x === atual) return;
    inp.disabled = true;
    try {
        await update(ref(db, `${CAMINHO.precosBB}/${dia}`), { [p]: x, em: serverTimestamp(), por: auth.currentUser.email });
        precosBB[dia] = { ...(precosBB[dia] || {}), [p]: x };
        registrarLog('compras', `Preço da bandeira branca de ${rotulosProdutos[p]} em ${dataBR(dia)}: ${reaisL(x)}`);
        aviso(`Bandeira branca de ${rotulosProdutos[p]} em ${dataBR(dia).slice(0, 5)}: ${reaisL(x)}`);
        const y = window.scrollY; desenhar(); desenharPrecos(); window.scrollTo(0, y);
    } catch (err) { console.error(err); aviso('Não foi salvo: ' + (err.code || err.message), 'erro'); inp.disabled = false; }
}

function baixarCsv() {
    if (!ultimo?.linhas.length) { aviso('Nada para baixar neste mês.', 'erro'); return; }
    const blob = new Blob(['﻿' + csvComparativo(ultimo.linhas)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `compras-x-bandeira-branca-${ultimo.mes}${ultimo.posto ? '-' + ultimo.posto.toLowerCase().replace(/\s+/g, '-') : ''}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

async function copiarResumo() {
    if (!ultimo?.res.comparadas) { aviso('Ainda não há compras com o preço da bandeira branca neste mês.', 'erro'); return; }
    const t = textoComparativo(ultimo.linhas, ultimo.res, ultimo.mes, ultimo.posto);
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
