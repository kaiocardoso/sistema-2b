// Evolução do estoque MÊS A MÊS: estoque inicial, entradas, vendas e estoque final de cada mês, lado a lado.
// Resumido (rede inteira por produto + diferença por posto) ou detalhado (cada posto, cada produto).
import { rotulosProdutos, TOLERANCIA_ESTOQUE } from "./config.js";
import { estado, postosVisiveis } from "./dados.js";
import { calcularEvolucao, mesesEvolucao } from "./evolucao.js";
import { esc, num, dataBR, aviso, comEspera, hojeISO } from "./util.js";
import { icone } from "./icones.js";

const sinal = (v) => v === null || v === undefined ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + num(Math.abs(Math.round(v)));
const pctTxt = (x) => x === null || x === undefined ? '–' : (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x * 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%';
const L = (v) => v === null || v === undefined ? '–' : num(Math.round(v));
const ORDEM = ['comum', 'vpower', 'etanol', 's500', 's10'];
const ordenar = (ps) => [...ps].sort((a, b) => (ORDEM.indexOf(a) + 99 * (ORDEM.indexOf(a) < 0)) - (ORDEM.indexOf(b) + 99 * (ORDEM.indexOf(b) < 0)));

// ---------- Cálculo ----------
const diasEntre = (a, b) => Math.round((Date.parse(b + 'T12:00:00') - Date.parse(a + 'T12:00:00')) / 86400000) + 1;
const diasDoMes = (mes) => { const [a, b] = mes.valor.split('|'); return diasEntre(a, b); };
const mesCompleto = (mes) => { const [a, b] = mes.valor.split('|'); const d = new Date(+a.slice(0, 4), +a.slice(5, 7), 0).getDate(); return a.endsWith('-01') && Number(b.slice(8)) === d; };
const cache = new Map();
async function evolucaoDoMes(posto, mes) {
    const [ini, fim] = mes.valor.split('|');
    const k = `${posto}|${ini}|${fim}`;
    if (!cache.has(k)) cache.set(k, calcularEvolucao(posto, ini, fim).catch(e => { cache.delete(k); throw e; }));
    return cache.get(k);
}

// números de um produto num mês (null se o posto não tinha régua para comparar)
function numerosProduto(r, semHoje = null) {
    if (!r || r.inicial === null) return null;
    const ate = (k) => semHoje ? (r.linhas || []).filter(l => l.d < semHoje).reduce((t, l) => t + (Number(l[k]) || 0), 0) : r[k];
    const outros = r.empEntrada - r.empSaida + r.devSemData + (r.ajusteTotal || 0) - (r.pendente || 0);
    return {
        inicial: r.inicial, entradas: r.entradas, outros, emp: r.empEntrada - r.empSaida + r.devSemData, ajustes: r.ajusteTotal || 0, pendente: r.pendente || 0,
        vendas: r.vendas, esperado: r.esperado, final: r.ultimaRegua, diferenca: r.diferenca,
        base: r.disponivel || 0, notas: r.notas.length,
        vendasComp: ate('vendas'), entradasComp: ate('entradas')
    };
}
const somar = (lista) => {
    const v = lista.filter(Boolean);
    if (!v.length) return null;
    const s = (k) => v.reduce((t, x) => t + (Number(x[k]) || 0), 0);
    const comFinal = v.filter(x => x.final !== null && x.diferenca !== null);
    return {
        inicial: s('inicial'), entradas: s('entradas'), outros: s('outros'), emp: s('emp'), ajustes: s('ajustes'), pendente: s('pendente'), vendas: s('vendas'), esperado: s('esperado'),
        final: comFinal.length === v.length ? s('final') : null, diferenca: comFinal.length ? comFinal.reduce((t, x) => t + x.diferenca, 0) : null,
        base: s('base'), notas: s('notas'), vendasComp: s('vendasComp'), entradasComp: s('entradasComp')
    };
};
const pctDe = (x) => x && x.diferenca !== null && x.base ? x.diferenca / x.base : null;

// { meses, postos, dados[posto][mesValor] = { produtos: {p: numeros}, isoIni, isoFim } }
export async function calcularMensal(postos, meses, aoAndar = () => {}) {
    const dados = {};
    let feitos = 0;
    for (const posto of postos) {
        dados[posto] = {};
        for (const mes of meses) {
            try {
                const ev = await evolucaoDoMes(posto, mes);
                // mês em andamento: o dia de hoje ainda não fechou, então fica fora da comparação por dia
                const semHoje = ev.isoFim === hojeISO() && ev.isoFim > ev.isoIni ? ev.isoFim : null;
                dados[posto][mes.valor] = { isoIni: ev.isoIni, isoFim: ev.isoFim, dias: diasEntre(ev.isoIni, ev.isoFim), diasComp: diasEntre(ev.isoIni, ev.isoFim) - (semHoje ? 1 : 0), produtos: Object.fromEntries(ev.produtos.map(p => [p, numerosProduto(ev.R[p], semHoje)])) };
            } catch (e) { console.error(e); dados[posto][mes.valor] = { erro: true, produtos: {} }; }
            aoAndar(++feitos, postos.length * meses.length);
        }
    }
    const produtos = ordenar([...new Set(postos.flatMap(p => meses.flatMap(m => Object.keys(dados[p][m.valor]?.produtos || {}))))]);
    // rede: soma dos postos por produto e mês
    const rede = Object.fromEntries(produtos.map(p => [p, Object.fromEntries(meses.map(m => [m.valor, somar(postos.map(po => dados[po][m.valor]?.produtos?.[p]))]))]));
    return { meses, postos, produtos, dados, rede };
}

// ---------- Tabelas (as mesmas na tela e no PDF) ----------
const LINHAS = [
    ['inicial', 'Estoque inicial', L],
    ['entradas', '+ Entradas (notas)', L],
    ['outros', '± Empréstimos e ajustes', sinal],
    ['vendas', '− Vendas', L],
    ['esperado', '= Estoque esperado', L],
    ['final', 'Estoque final (régua)', L]
];
// cor: verde = dentro da tolerância; fora dela, vermelho = falta (−) e laranja = sobra (+)
const classe = (x) => { const p = pctDe(x); return p === null ? '' : Math.abs(p) <= TOLERANCIA_ESTOQUE ? 'ok' : p < 0 ? 'fora falta' : 'fora sobra'; };
const legenda = `<p class="mm-legenda"><span class="ok">● Dentro da tolerância (até ${(TOLERANCIA_ESTOQUE * 100).toLocaleString('pt-BR')}% para mais ou para menos)</span><span class="falta">● Falta acima da tolerância (−)</span><span class="sobra">● Sobra acima da tolerância (+)</span></p>`;

function tabelaProdutoMeses(titulo, porMes, meses) {
    const cols = meses.filter(m => porMes[m.valor]);
    if (!cols.length) return '';
    const primeiro = porMes[cols[0].valor], ultimo = porMes[cols.at(-1).valor];
    const dif = cols.reduce((t, m) => t + (porMes[m.valor].diferenca || 0), 0);
    const base = cols.reduce((t, m) => t + (porMes[m.valor].base || 0), 0);
    const total = cols.length > 1 ? {
        inicial: primeiro.inicial, entradas: cols.reduce((t, m) => t + porMes[m.valor].entradas, 0), outros: cols.reduce((t, m) => t + porMes[m.valor].outros, 0),
        vendas: cols.reduce((t, m) => t + porMes[m.valor].vendas, 0), esperado: null, final: ultimo.final, diferenca: dif, base
    } : null;
    const th = (t) => `<th>${t}</th>`;
    return `<table class="mm-tabela"><thead><tr><th>${esc(titulo)}</th>${cols.map(m => th(esc(m.curto))).join('')}${total ? th('No período') : ''}</tr></thead><tbody>
        ${LINHAS.map(([k, rot, f]) => `<tr class="mm-${k}"><td>${rot}</td>${cols.map(m => `<td>${f(porMes[m.valor][k])}</td>`).join('')}${total ? `<td>${k === 'esperado' ? '' : f(total[k])}</td>` : ''}</tr>`).join('')}
        <tr class="mm-dif"><td><b>Diferença</b> (sobra + / falta −)</td>${cols.map(m => `<td class="${classe(porMes[m.valor])}"><b>${sinal(porMes[m.valor].diferenca)}</b><small>${pctTxt(pctDe(porMes[m.valor]))}</small></td>`).join('')}${total ? `<td class="${classe(total)}"><b>${sinal(total.diferenca)}</b><small>${pctTxt(pctDe(total))}</small></td>` : ''}</tr>
        <tr class="mm-var"><td>Variação do estoque no mês</td>${cols.map(m => `<td>${porMes[m.valor].final === null ? '–' : sinal(porMes[m.valor].final - porMes[m.valor].inicial)}</td>`).join('')}${total ? `<td>${total.final === null ? '–' : sinal(total.final - total.inicial)}</td>` : ''}</tr>
    </tbody></table>`;
}

// ---------- Comparação com o mês anterior: comprou e vendeu mais ou menos? ----------
// Meses com dias diferentes (ou o mês em andamento) são comparados pela média por dia.
const variacao = (atual, anterior) => atual === null || anterior === null || !(anterior > 0) ? null : atual / anterior - 1;
const seta = (v, inverter = false) => v === null ? '<small class="mm-var-nd">–</small>'
    : `<small class="mm-cresc ${Math.abs(v) < 0.005 ? 'igual' : (v > 0) !== inverter ? 'sobe' : 'desce'}">${Math.abs(v) < 0.005 ? '= igual' : (v > 0 ? '▲ ' : '▼ ') + pctTxt(v)}</small>`;
function serieComparacao(porMes, meses, diasDe) {
    // porMes[mes.valor] = { vendas, entradas, final } (soma dos produtos ou de um produto)
    return meses.map((m, i) => {
        const x = porMes[m.valor];
        if (!x) return null;
        const dias = diasDe(m) || 1;
        const ant = i > 0 ? porMes[meses[i - 1].valor] : null, diasAnt = i > 0 ? diasDe(meses[i - 1]) || 1 : 1;
        return {
            vendas: x.vendas, entradas: x.entradas, final: x.final, dias,
            vVendas: ant ? variacao((x.vendasComp ?? x.vendas) / dias, (ant.vendasComp ?? ant.vendas) / diasAnt) : null,
            vEntradas: ant ? variacao((x.entradasComp ?? x.entradas) / dias, (ant.entradasComp ?? ant.entradas) / diasAnt) : null,
            vFinal: ant ? variacao(x.final, ant.final) : null
        };
    });
}
function htmlComparacao(titulo, linhasProd, meses, diasDe) {
    // linhasProd: [{ rotulo, porMes }]
    const cols = meses;
    const bloco = (campo, rot, vcampo, explic) => `<table class="mm-tabela mm-comp"><thead><tr><th>${rot}</th>${cols.map(m => `<th>${esc(m.curto)}${mesCompleto(m) ? '' : ` <small>(${diasDe(m)} dia${diasDe(m) > 1 ? 's' : ''} fechado${diasDe(m) > 1 ? 's' : ''})</small>`}</th>`).join('')}</tr></thead><tbody>
        ${linhasProd.map(({ rotulo, porMes, total }) => { const sr = serieComparacao(porMes, cols, diasDe); return `<tr class="${total ? 'mm-total' : ''}"><td>${esc(rotulo)}</td>${sr.map(x => `<td>${x ? `<b>${L(x[campo])}</b>${seta(x[vcampo])}` : '–'}</td>`).join('')}</tr>`; }).join('')}
        </tbody></table>${explic ? `<p class="mm-nota">${explic}</p>` : ''}`;
    const parcial = cols.some(m => !mesCompleto(m)) || new Set(cols.map(diasDe)).size > 1;
    return `<div class="mm-comparacao"><h3>${esc(titulo)}</h3>
        ${bloco('vendas', 'Vendas (litros)', 'vVendas')}
        ${bloco('entradas', 'Compras recebidas (litros)', 'vEntradas')}
        ${bloco('final', 'Estoque no fim do mês (litros)', 'vFinal', `▲▼ = quanto subiu ou caiu em relação ao mês anterior.${parcial ? ' Vendas e compras de meses com número de dias diferente são comparadas pela <b>média por dia</b>; no mês em andamento, o dia de hoje (ainda aberto) fica fora da comparação.' : ''}`)}
    </div>`;
}
const somaProd = (lista) => { const v = lista.filter(Boolean); return v.length ? { vendas: v.reduce((t, x) => t + x.vendas, 0), entradas: v.reduce((t, x) => t + x.entradas, 0), vendasComp: v.reduce((t, x) => t + (x.vendasComp ?? x.vendas), 0), entradasComp: v.reduce((t, x) => t + (x.entradasComp ?? x.entradas), 0), final: v.every(x => x.final !== null) ? v.reduce((t, x) => t + x.final, 0) : null } : null; };
function comparacaoRede(res) {
    const { meses, postos, produtos, dados, rede } = res;
    const diasDe = (m) => Math.max(0, ...postos.map(po => dados[po][m.valor]?.diasComp || 0)) || diasDoMes(m);
    const linhas = produtos.map(p => ({ rotulo: rotulosProdutos[p], porMes: rede[p] }));
    linhas.push({ rotulo: 'Todos os produtos', total: true, porMes: Object.fromEntries(meses.map(m => [m.valor, somaProd(produtos.map(p => rede[p][m.valor]))])) });
    return htmlComparacao(`Comparação com o mês anterior${postos.length > 1 ? ' · rede' : ' · ' + postos[0]}`, linhas, meses, diasDe);
}
function comparacaoPosto(res, po) {
    const { meses, dados } = res;
    const diasDe = (m) => dados[po][m.valor]?.diasComp || diasDoMes(m);
    const prods = ordenar([...new Set(meses.flatMap(m => Object.keys(dados[po][m.valor]?.produtos || {})))]);
    const linhas = prods.map(p => ({ rotulo: rotulosProdutos[p], porMes: Object.fromEntries(meses.map(m => [m.valor, dados[po][m.valor]?.produtos?.[p] || null])) }));
    linhas.push({ rotulo: 'Todos os produtos', total: true, porMes: Object.fromEntries(meses.map(m => [m.valor, somaProd(prods.map(p => dados[po][m.valor]?.produtos?.[p]))])) });
    return htmlComparacao('Comparação com o mês anterior', linhas, meses, diasDe);
}

// Resumido: a rede por produto + a diferença de cada posto por mês
function htmlResumido(res) {
    const { meses, postos, produtos, dados, rede } = res;
    const blocos = produtos.map(p => tabelaProdutoMeses(`${rotulosProdutos[p]}${postos.length > 1 ? ' · rede' : ''}`, rede[p], meses)).join('');
    const porPosto = postos.length > 1 ? `<h3>Diferença por posto (todos os produtos)</h3>
        <table class="mm-tabela mm-postos"><thead><tr><th>Posto</th>${meses.map(m => `<th>${esc(m.curto)}</th>`).join('')}</tr></thead><tbody>
        ${postos.map(po => `<tr><td>${esc(po)}</td>${meses.map(m => { const t = somar(Object.values(dados[po][m.valor]?.produtos || {})); return `<td class="${classe(t)}">${t ? `<b>${sinal(t.diferenca)}</b><small>${pctTxt(pctDe(t))}</small>` : '–'}</td>`; }).join('')}</tr>`).join('')}
        <tr class="mm-total"><td><b>Rede</b></td>${meses.map(m => { const t = somar(postos.map(po => somar(Object.values(dados[po][m.valor]?.produtos || {})))); return `<td class="${classe(t)}">${t ? `<b>${sinal(t.diferenca)}</b><small>${pctTxt(pctDe(t))}</small>` : '–'}</td>`; }).join('')}</tr>
        </tbody></table>
        <h3>Diferença por posto e produto</h3>
        <table class="mm-tabela mm-postos"><thead><tr><th>Posto</th>${produtos.map(p => `<th>${rotulosProdutos[p]}</th>`).join('')}</tr></thead><tbody>
        ${postos.map(po => `<tr><td>${esc(po)}</td>${produtos.map(p => { const lista = meses.map(m => dados[po][m.valor]?.produtos?.[p]).filter(Boolean); const t = somar(lista); return `<td class="${classe(t)}">${t ? `<b>${sinal(t.diferenca)}</b><small>${pctTxt(pctDe(t))}</small>` : '–'}</td>`; }).join('')}</tr>`).join('')}
        </tbody></table>` : '';
    const vendasPosto = postos.length > 1 && meses.length > 1 ? (() => {
        const diasDe = (po, m) => dados[po][m.valor]?.diasComp || diasDoMes(m);
        return `<h3>Vendas por posto (todos os produtos)</h3>
        <table class="mm-tabela mm-comp"><thead><tr><th>Posto</th>${meses.map(m => `<th>${esc(m.curto)}</th>`).join('')}</tr></thead><tbody>
        ${postos.map(po => `<tr><td>${esc(po)}</td>${serieComparacao(Object.fromEntries(meses.map(m => [m.valor, somaProd(Object.values(dados[po][m.valor]?.produtos || {}))])), meses, (m) => diasDe(po, m)).map(x => `<td>${x ? `<b>${L(x.vendas)}</b>${seta(x.vVendas)}` : '–'}</td>`).join('')}</tr>`).join('')}
        </tbody></table>`;
    })() : '';
    return comparacaoRede(res) + vendasPosto + `<h3 class="mm-titulo-sec">Estoque: entradas, saídas e diferença</h3>` + legenda + blocos + porPosto;
}

// Detalhado: cada posto com cada produto mês a mês
function htmlDetalhado(res) {
    const { meses, postos, dados } = res;
    return (postos.length > 1 ? comparacaoRede(res) : '') + legenda + postos.map(po => {
        const prods = ordenar([...new Set(meses.flatMap(m => Object.keys(dados[po][m.valor]?.produtos || {})))]);
        const tabelas = prods.map(p => tabelaProdutoMeses(rotulosProdutos[p], Object.fromEntries(meses.map(m => [m.valor, dados[po][m.valor]?.produtos?.[p]]).filter(([, v]) => v)), meses)).join('');
        const inicio = meses.map(m => dados[po][m.valor]).find(d => d && !d.erro);
        return `<section class="mm-posto"><h3>${esc(po)}${inicio && inicio.isoIni && !meses.some(m => m.valor.startsWith(inicio.isoIni)) ? ` <small>(conta desde ${dataBR(inicio.isoIni)})</small>` : ''}</h3>${tabelas ? comparacaoPosto(res, po) + tabelas : '<p class="obs">Sem fechamentos com régua no período.</p>'}</section>`;
    }).join('');
}

const explicacao = `Estoque inicial = régua do último fechamento antes do mês. Entradas = notas recebidas no mês. Esperado = inicial + entradas ± empréstimos e ajustes − vendas. Estoque final = régua do último fechamento do mês. Diferença = final − esperado (sobra + / falta −); % sobre o estoque disponível (inicial + entradas). Tolerância: ${(TOLERANCIA_ESTOQUE * 100).toLocaleString('pt-BR')}%.`;

// ---------- Texto e planilha ----------
export function textoMensal(res, detalhado) {
    const { meses, postos, produtos, dados, rede } = res;
    const T = [`EVOLUÇÃO DO ESTOQUE MÊS A MÊS - REDE 2B`, `${meses.map(m => m.curto).join(', ')} · ${postos.length > 1 ? postos.length + ' postos' : postos[0]} · gerado em ${new Date().toLocaleString('pt-BR')}`, ''];
    const linha = (rot, x) => `${rot}: inicial ${L(x.inicial)} | entradas ${L(x.entradas)} | empr./ajustes ${sinal(x.outros)} | vendas ${L(x.vendas)} | final ${L(x.final)} | DIF ${sinal(x.diferenca)} (${pctTxt(pctDe(x))})`;
    const diasRede = (m) => Math.max(0, ...postos.map(po => dados[po][m.valor]?.diasComp || 0)) || diasDoMes(m);
    const vtxt = (v) => v === null ? '' : ` (${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% vs mês anterior)`;
    if (meses.length > 1) {
        T.push(`== Comparação com o mês anterior${postos.length > 1 ? ' (rede)' : ''} ==`);
        const tot = Object.fromEntries(meses.map(m => [m.valor, somaProd(produtos.map(p => rede[p][m.valor]))]));
        [...produtos.map(p => [rotulosProdutos[p], rede[p]]), ['TODOS', tot]].forEach(([rot, porMes]) => {
            const sr = serieComparacao(porMes, meses, diasRede);
            T.push(`${rot}: ` + meses.map((m, i) => sr[i] ? `${m.curto} vendas ${L(sr[i].vendas)}${vtxt(sr[i].vVendas)}, compras ${L(sr[i].entradas)}${vtxt(sr[i].vEntradas)}, estoque final ${L(sr[i].final)}${vtxt(sr[i].vFinal)}` : `${m.curto} –`).join(' | '));
        });
        if (meses.some(m => !mesCompleto(m))) T.push('(vendas e compras comparadas pela média por dia quando o mês está em andamento ou tem dias diferentes)');
        T.push('');
    }
    if (!detalhado) {
        produtos.forEach(p => { T.push(`== ${rotulosProdutos[p]}${postos.length > 1 ? ' (rede)' : ''} ==`); meses.forEach(m => { if (rede[p][m.valor]) T.push(linha(m.curto, rede[p][m.valor])); }); T.push(''); });
        if (postos.length > 1) {
            T.push('== Diferença por posto (todos os produtos) ==');
            postos.forEach(po => T.push(`${po}: ${meses.map(m => { const t = somar(Object.values(dados[po][m.valor]?.produtos || {})); return `${m.curto} ${t ? sinal(t.diferenca) + ' (' + pctTxt(pctDe(t)) + ')' : '–'}`; }).join(' | ')}`));
        }
    } else {
        postos.forEach(po => {
            T.push(`=== ${po} ===`);
            ordenar([...new Set(meses.flatMap(m => Object.keys(dados[po][m.valor]?.produtos || {})))]).forEach(p => {
                meses.forEach(m => { const x = dados[po][m.valor]?.produtos?.[p]; if (x) T.push(linha(`${rotulosProdutos[p]} ${m.curto}`, x)); });
            });
            T.push('');
        });
    }
    return T.join('\n');
}

function planilha(res) {
    const { meses, postos, dados } = res;
    const n = (v) => v === null || v === undefined ? '' : String(Math.round(v)).replace('.', ',');
    const pc = (x) => { const p = pctDe(x); return p === null ? '' : (p * 100).toFixed(2).replace('.', ','); };
    const linhas = [['Posto', 'Produto', 'Mês', 'Estoque inicial', 'Entradas (notas)', 'Qtd notas', 'Empréstimos/devoluções', 'Ajustes', 'Notas após o último fechamento', 'Vendas', 'Estoque esperado', 'Estoque final (régua)', 'Diferença (L)', 'Diferença (%)', 'Situação', 'Dias no mês', 'Vendas por dia', 'Compras por dia']];
    postos.forEach(po => meses.forEach(m => Object.entries(dados[po][m.valor]?.produtos || {}).forEach(([p, x]) => {
        if (!x) return;
        const pp = pctDe(x);
        linhas.push([po, rotulosProdutos[p], m.curto, n(x.inicial), n(x.entradas), x.notas, n(x.emp), n(x.ajustes), n(x.pendente), n(x.vendas), n(x.esperado), n(x.final), n(x.diferenca), pc(x), pp === null ? '' : Math.abs(pp) <= TOLERANCIA_ESTOQUE ? 'OK' : (pp < 0 ? 'FALTA' : 'SOBRA'), dados[po][m.valor].dias || '', n(x.vendas / (dados[po][m.valor].dias || 1)), n(x.entradas / (dados[po][m.valor].dias || 1))]);
    })));
    const csv = '﻿' + linhas.map(l => l.map(c => /[;"\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `evolucao-mes-a-mes-${meses.map(m => m.valor.slice(0, 7)).reverse().join('_')}.csv`;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

function imprimir(res, detalhado) {
    const area = document.createElement('div');
    area.id = 'relatorio-impressao';
    area.className = 'mm-impressao';
    area.innerHTML = `
        <header><img src="img/logo-2b.png" alt=""><div><h1>Evolução do estoque mês a mês</h1><p>${res.postos.length > 1 ? 'Rede 2B · ' + res.postos.length + ' postos' : esc(res.postos[0])} · ${detalhado ? 'detalhado' : 'resumido'}</p></div>
            <div class="periodo"><b>${esc(res.meses.map(m => m.curto).join(' · '))}</b></div></header>
        <p class="obs">${esc(explicacao)}</p>
        ${detalhado ? htmlDetalhado(res) : htmlResumido(res)}
        <footer>Gerado em ${new Date().toLocaleString('pt-BR')} por ${esc(estado.perfil.nome)} · Sistema Postos 2B</footer>`;
    document.getElementById('relatorio-impressao')?.remove();
    document.body.appendChild(area);
    const img = area.querySelector('img');
    const ir = () => { window.print(); setTimeout(() => area.remove(), 1000); };
    if (img.complete) setTimeout(ir, 100); else { img.onload = ir; img.onerror = ir; }
}

async function copiar(texto) {
    try { await navigator.clipboard.writeText(texto); return true; }
    catch (e) {
        const t = document.createElement('textarea'); t.value = texto; t.style.position = 'fixed'; t.style.opacity = '0';
        document.body.appendChild(t); t.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (x) { /* */ }
        t.remove(); return ok;
    }
}

// ---------- Janela ----------
export function abrirEvolucaoMensal() {
    const meses = mesesEvolucao().slice().reverse();   // do mais antigo para o mais novo
    const fundo = document.createElement('div');
    fundo.className = 'janela-fundo';
    fundo.innerHTML = `<div class="janela janela-mensal" role="dialog" aria-modal="true">
        <div class="janela-topo"><div><p class="saudacao-dia">Relatório</p><h2>Evolução do estoque mês a mês</h2></div>
            <button type="button" class="botao-fechar" data-mm="fechar" aria-label="Fechar">&times;</button></div>
        <div class="mm-filtros">
            <div><span class="rotulo">Meses</span><div class="mm-meses">${meses.map(m => `<label class="caixa-marcar"><input type="checkbox" data-mes="${m.valor}" checked> ${esc(m.titulo)}</label>`).join('')}</div></div>
            <div class="grade-2">
                <div><label class="rotulo" for="mm-posto">Postos</label><select id="mm-posto" class="campo">${postosVisiveis().length > 1 ? `<option value="todos">Todos os ${postosVisiveis().length} postos${postosVisiveis().length < estado.postos.length ? ' do filtro' : ''}</option>` : ''}${postosVisiveis().map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join('')}</select></div>
                <div><span class="rotulo">Tipo</span><div class="mm-tipo">
                    <label class="caixa-marcar"><input type="radio" name="mm-tipo" value="resumido" checked> Resumido</label>
                    <label class="caixa-marcar"><input type="radio" name="mm-tipo" value="detalhado"> Detalhado</label></div></div>
            </div>
            <div class="rel-botoes mm-botoes">
                <button type="button" class="botao botao-primario" data-mm="ver">${icone('grafico')} Ver</button>
                <button type="button" class="botao botao-claro" data-mm="pdf">${icone('baixar')} Imprimir / PDF</button>
                <button type="button" class="botao botao-claro" data-mm="csv">${icone('baixar')} Planilha (Excel)</button>
                <button type="button" class="botao botao-claro" data-mm="copiar">${icone('compartilhar')} Copiar texto</button>
            </div>
        </div>
        <p class="dica mm-explica">${esc(explicacao)}</p>
        <div id="mm-resultado" class="mm-resultado"></div>
    </div>`;
    document.body.appendChild(fundo);
    const fechar = () => fundo.remove();
    const escolha = () => {
        const ms = meses.filter(m => fundo.querySelector(`[data-mes="${m.valor}"]`).checked);
        const v = fundo.querySelector('#mm-posto').value;
        return { meses: ms, postos: v === 'todos' ? postosVisiveis() : [v], detalhado: fundo.querySelector('[name="mm-tipo"]:checked').value === 'detalhado' };
    };
    fundo.addEventListener('click', async (e) => {
        if (e.target === fundo || e.target.closest('[data-mm="fechar"]')) return fechar();
        const b = e.target.closest('[data-mm]');
        if (!b) return;
        const { meses: ms, postos, detalhado } = escolha();
        if (!ms.length) return aviso('Escolha pelo menos um mês.', 'erro');
        const saida = fundo.querySelector('#mm-resultado');
        await comEspera(b, async () => {
            try {
                if (b.dataset.mm === 'ver') saida.innerHTML = '<div class="esqueleto esqueleto-grande"></div><p class="dica mm-andamento"></p>';
                const res = await calcularMensal(postos, ms, (f, t) => { const el = saida.querySelector('.mm-andamento'); if (el) el.textContent = `Calculando… ${f} de ${t}`; });
                if (b.dataset.mm === 'ver') saida.innerHTML = detalhado ? htmlDetalhado(res) : htmlResumido(res);
                if (b.dataset.mm === 'pdf') imprimir(res, detalhado);
                if (b.dataset.mm === 'csv') { planilha(res); aviso('Planilha baixada. Abre no Excel.'); }
                if (b.dataset.mm === 'copiar') { const ok = await copiar(textoMensal(res, detalhado)); aviso(ok ? 'Texto copiado! É só colar.' : 'Não foi possível copiar.', ok ? undefined : 'erro'); }
            } catch (err) { console.error(err); saida.innerHTML = ''; aviso('Não foi possível calcular: ' + err.message, 'erro'); }
        });
    });
}
