// Evolução do estoque: estoque inicial + notas recebidas ± empréstimos − vendas = estoque esperado,
// comparado com a régua dos fechamentos. Começa em INICIO_EVOLUCAO (quando todos os postos já usavam o sistema).
import { configPostos, rotulosProdutos, getProdutosPermitidos, INICIO_EVOLUCAO, inicioEvolucao, TOLERANCIA_ESTOQUE, diaDasVendasPelaHora, unidade, ehManual } from "./config.js";
import { estado, buscarHistorico, analisarHistorico, buscarCargas, editarCarga, registrarLog, ajustesDoHistorico, registrarDescarga, garantirEmprestimos, postosVisiveis } from "./dados.js";
import { novoRascunhoCarga, recebidoPorProduto } from "./cargas.js";
import { produtoPelaDescricao } from "./xml-cargas.js";
import { auth, serverTimestamp } from "./firebase.js";
import { esc, num, temValor, hojeISO, somarDias, dataBR, limitesDoDia, aviso, comEspera, confirmar } from "./util.js";
import { icone } from "./icones.js";

const n = (v) => Number(v) || 0;
const sinal = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + num(Math.abs(Math.round(v)));
const pctTxt = (x) => (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x * 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%';
const hora = (ts) => new Date(Number(ts)).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const nomePosto = (s) => String(s || '').toUpperCase().trim().replace(/^POSTO\s+/, '');
const mesmoPosto = (a, b) => nomePosto(a) === nomePosto(b);
const diaDe = (ms) => diaDasVendasPelaHora(new Date(Number(ms)));
const msLocal = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : 0; };
// "2026-11-14T10:30" → dia das vendas (até 04:00 conta no dia anterior)
const diaDaDataHora = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(s || '');
    return m ? diaDasVendasPelaHora(new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 12), +(m[5] || 0))) : '';
};

const PROD_EMPRESTIMO = { 'DIESEL S-10': 's10', 'DIESEL S-500': 's500', 'GAS. COMUM': 'comum', 'GAS. ADITIVADA': 'vpower', 'ETANOL': 'etanol' };
const produtoEmprestimo = (txt) => PROD_EMPRESTIMO[String(txt || '').toUpperCase().trim()] || produtoPelaDescricao(txt);

export const produtosEvolucao = (posto) => getProdutosPermitidos(posto).filter(p => !ehManual(p));

// "2026-11-14T10:30" → milissegundos
const msDaDataHora = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : 0; };
const dataHoraLocal = (ms) => { const d = new Date(Number(ms)); const z = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`; };

// Calcula tudo de um posto no período
export async function calcularEvolucao(posto, isoIni, isoFim = hojeISO()) {
    if (isoIni < inicioEvolucao(posto)) isoIni = inicioEvolucao(posto);
    const produtos = produtosEvolucao(posto);
    const [inicioBusca] = limitesDoDia(somarDias(isoIni, -35));   // até 35 dias antes, para achar o estoque inicial
    const [, fimBusca] = limitesDoDia(somarDias(isoFim, 2));
    const [hist, cargas] = await Promise.all([buscarHistorico(posto, inicioBusca, Math.min(fimBusca, Date.now() + 60000)), buscarCargas(posto, 300), garantirEmprestimos()]);
    const { validos } = analisarHistorico(hist);
    validos.sort((a, b) => a.ts - b.ts);
    const ajustes = ajustesDoHistorico(hist).map(a => ({ ...a, dia: diaDe(a.ts) }));

    const dias = [];
    for (let d = isoIni; d <= isoFim; d = somarDias(d, 1)) dias.push(d);
    const R = {};   // produto -> resultado
    produtos.forEach(p => R[p] = { inicial: null, inicialDe: '', dias: {}, entradas: 0, notas: [], empEntrada: 0, empSaida: 0, devSemData: 0, vendas: 0, descargaCaixa: 0,
        ultimaRegua: null, ultimaReguaTs: null, descargas: [], empItens: [], devSemDataItens: [], estranhos: [], ajustes: [] });
    const D = (p, d) => R[p].dias[d] ||= { vendas: 0, entradas: 0, emp: 0, descarga: 0, regua: null, fechamentos: 0 };
    // régua impossível (negativa ou bem acima do tanque): fica fora da conta
    const reguaImpossivel = (p, v) => v < 0 || (configPostos[posto]?.[p] > 0 && v > configPostos[posto][p] * 1.5);

    // estoque inicial: régua do último fechamento antes do período; senão o "estoque inicial" do 1º fechamento
    produtos.forEach(p => {
        const antes = [...validos.map(v => ({ ...v, aj: false })), ...ajustes.map(a => ({ ...a, aj: true }))].sort((a, b) => a.ts - b.ts)
            .filter(v => v.dia < isoIni && temValor(v.reg?.valores?.[p]?.regua) && !reguaImpossivel(p, n(v.reg.valores[p].regua)));
        if (antes.length) { const u = antes.at(-1); R[p].inicial = n(u.reg.valores[p].regua); R[p].inicialDe = `${u.aj ? 'ajuste do administrador' : 'régua do fechamento'} de ${hora(u.ts)}`; return; }
        const prim = validos.find(v => v.dia >= isoIni && v.dia <= isoFim && temValor(v.reg?.valores?.[p]?.inicial));
        if (prim) { R[p].inicial = n(prim.reg.valores[p].inicial); R[p].inicialDe = `estoque inicial do 1º fechamento (${hora(prim.ts)})`; }
    });

    // vendas, descarga informada e régua do fim de cada dia (último fechamento ou ajuste do dia)
    [...validos, ...ajustes.map(a => ({ ...a, ajuste: true }))].sort((a, b) => a.ts - b.ts).forEach(({ ts, reg, dia, ajuste }) => {
        if (dia < isoIni || dia > isoFim) return;
        produtos.forEach(p => {
            const v = reg.valores?.[p];
            if (!v) return;
            if (ajuste) {
                if (!temValor(v.regua)) return;
                const x = D(p, dia), rg = n(v.regua);
                R[p].ajustes.push({ dia, ts: Number(ts), valor: rg, motivo: reg.motivo || '' });
                x.regua = rg; x.ajusteDia = true; R[p].ultimaRegua = rg; R[p].ultimaReguaTs = Number(ts);
                return;
            }
            const x = D(p, dia);
            x.fechamentos++;
            x.vendas += n(v.vendido); R[p].vendas += n(v.vendido);
            if (n(v.descarga) > 0) { x.descarga += n(v.descarga); R[p].descargaCaixa += n(v.descarga); R[p].descargas.push({ dia, litros: n(v.descarga), ts: Number(ts) }); }
            if (temValor(v.regua)) {
                const rg = n(v.regua);
                if (reguaImpossivel(p, rg)) { R[p].estranhos.push({ tipo: 'regua', dia, ts: Number(ts), valor: rg }); return; }
                x.regua = rg; R[p].ultimaRegua = rg; R[p].ultimaReguaTs = Number(ts);
            }
        });
    });

    // notas recebidas (pela data e hora da descarga)
    // cada descarga conta no seu dia; o que foi para outro posto entra aqui e sai como empréstimo
    cargas.filter(c => c.status === 'recebida' || c.status === 'parcial').forEach(c => {
        const partes = c.descargas
            ? Object.entries(c.descargas).map(([k, d]) => ({ k, data: d.data, itens: d.itens || {}, transf: d.transferencias || {} }))
            : (c.recebimento?.data ? [{ k: null, data: c.recebimento.data, itens: c.itens || {}, transf: {} }] : []);
        partes.forEach(pt => {
            const dia = diaDaDataHora(pt.data);
            if (dia < isoIni || dia > isoFim) return;
            Object.entries(pt.itens).forEach(([p, l]) => {
                if (!R[p] || !(n(l) > 0)) return;
                D(p, dia).entradas += n(l); R[p].entradas += n(l);
                R[p].notas.push({ produto: p, dia, litros: n(l), numero: c.numero, fornecedor: c.fornecedor, id: c.id, descId: pt.k, chegada: msDaDataHora(pt.data), carga: c });
            });
            Object.entries(pt.transf).forEach(([k, t]) => {
                const p = String(k).split('__')[0];   // s10__2 = segundo posto que recebeu S-10
                if (!R[p]) return;
                D(p, dia).entradas += n(t.litros); R[p].entradas += n(t.litros); R[p].transferido = (R[p].transferido || 0) + n(t.litros);
            });
        });
    });

    // empréstimos: saiu do posto (−) ou entrou no posto (+); devoluções ao contrário
    Object.values(estado.emprestimos || {}).forEach(e => {
        const p = produtoEmprestimo(e.produto);
        if (!p || !R[p]) return;
        const sai = mesmoPosto(e.origem, posto), entra = mesmoPosto(e.destino, posto);
        if (!sai && !entra) return;
        const s = sai ? -1 : 1, vol = n(e.volume);
        // dia em que saiu de um posto e em que chegou no outro (empréstimos novos); antigos: a data do empréstimo.
        // Empréstimo novo ainda não confirmado no posto que recebe: ainda não entrou no tanque dele.
        const diaEmp = sai ? (e.saida?.data ? diaDe(msLocal(e.saida.data)) : e.data)
            : (e.chegada?.data ? diaDe(msLocal(e.chegada.data)) : (e.v === 2 ? null : e.data));
        if (diaEmp && diaEmp >= isoIni && diaEmp <= isoFim) {
            D(p, diaEmp).emp += s * vol;
            if (s < 0) R[p].empSaida += vol; else { R[p].empEntrada += vol; R[p].empItens.push({ dia: diaEmp, litros: vol, texto: `empréstimo do ${e.origem}` }); }
        }
        let comData = 0;
        Object.entries(e.devolucoes || {}).forEach(([ts, l]) => {
            comData += n(l);
            const dia = diaDe(ts);
            if (dia < isoIni || dia > isoFim) return;
            D(p, dia).emp -= s * n(l);
            if (s < 0) { R[p].empEntrada += n(l); R[p].empItens.push({ dia, litros: n(l), texto: `devolução do ${e.destino}` }); } else R[p].empSaida += n(l);
        });
        // compensação entre empréstimos: abate a dívida, mas nenhum combustível andou
        Object.values(e.compensacoes || {}).forEach(l => { comData += n(l); });
        // devoluções antigas não têm data: entram só no total, se o empréstimo é do período
        const semData = Math.max(0, n(e.devolvido) - comData);
        if (semData && e.data >= isoIni && e.data <= isoFim) {
            R[p].devSemData += -s * semData;
            if (s < 0) R[p].devSemDataItens.push({ litros: semData, texto: `devolução do ${e.destino}` });
        }
    });

    // estoque esperado dia a dia e diferença com a régua
    produtos.forEach(p => {
        const r = R[p];
        let livro = r.inicial, difAnterior = 0, disponivelDia = r.inicial;
        r.linhas = dias.map(d => {
            const x = { ...(r.dias[d] || { vendas: 0, entradas: 0, emp: 0, descarga: 0, regua: null, fechamentos: 0 }) };
            if (livro === null) return { d, ...x, esperado: null, difAcum: null, difDia: null };
            // régua zerada sem motivo (o tanque não podia ter esvaziado): fora da conta
            // (sobra no fundo de até 4% do tanque é normal: a bomba para de puxar e a régua marca 0)
            if (x.regua === 0 && (disponivelDia ?? 0) + x.entradas + x.emp - x.vendas > Math.max(300, 0.04 * (configPostos[posto]?.[p] || 0))) { r.estranhos.push({ tipo: 'zero', dia: d }); x.regua = null; }
            const base = (disponivelDia ?? 0) + x.entradas + Math.max(0, x.emp);
            livro += x.entradas + x.emp - x.vendas;
            let difAcum = null, difDia = null, pctDia = null;
            let ajusteDelta = null;
            if (x.regua !== null && x.ajusteDia) {
                // ajuste do administrador: a conta recomeça do estoque informado (a diferença até aqui vira "ajuste")
                ajusteDelta = x.regua - livro;
                r.ajusteTotal = (r.ajusteTotal || 0) + ajusteDelta;
                livro = x.regua; difAcum = 0; difDia = 0; pctDia = 0; difAnterior = 0;
                disponivelDia = x.regua;
            } else if (x.regua !== null) {
                difAcum = x.regua - livro; difDia = difAcum - difAnterior; difAnterior = difAcum;
                pctDia = base > 0 ? difDia / base : 0;
                disponivelDia = x.regua;
            } else disponivelDia = livro;
            return { d, ...x, esperado: livro, difAcum, difDia, pctDia, ajusteDelta, okDia: pctDia === null || Math.abs(pctDia) <= TOLERANCIA_ESTOQUE };
        });
        // a última régua válida pode ter mudado (zero ignorado)
        if (r.ultimaRegua === 0 && r.estranhos.some(e => e.tipo === 'zero')) r.ultimaRegua = r.linhas.filter(l => l.regua !== null).at(-1)?.regua ?? null;
        // notas que chegaram depois do último fechamento ainda não estão na régua: ficam fora da comparação
        r.pendente = r.ultimaReguaTs === null ? 0 : r.notas.filter(x => x.chegada > r.ultimaReguaTs).reduce((t, x) => t + x.litros, 0);
        r.ajusteTotal = r.ajusteTotal || 0;
        r.esperado = r.inicial === null ? null : r.inicial + r.entradas - r.pendente + r.empEntrada - r.empSaida + r.devSemData - r.vendas + r.ajusteTotal;
        r.diferenca = r.esperado === null || r.ultimaRegua === null ? null : r.ultimaRegua - r.esperado;
        r.disponivel = (r.inicial || 0) + r.entradas + r.empEntrada;
        r.pct = r.diferenca === null || !r.disponivel ? null : r.diferenca / r.disponivel;
        r.ok = r.pct === null || Math.abs(r.pct) <= TOLERANCIA_ESTOQUE;
    });
    const ev = { posto, isoIni, isoFim, produtos, R, cargas };
    ev.pontos = conferir(ev);
    return ev;
}

// ---------- Conferência automática: notas × descarga informada pelo caixa, digitação ----------
const perto = (a, b) => Math.abs(a - b) <= Math.max(60, 0.02 * Math.max(a, b));
const soma = (l) => l.reduce((t, x) => t + x.litros, 0);
const mediana = (l) => { const v = l.slice().sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : 0; };

function conferir(ev) {
    const pontos = [];
    ev.produtos.forEach(p => {
        const r = ev.R[p], rot = rotulosProdutos[p];
        const add = (tipo, dia, texto, extra = {}) => pontos.push({ p, rot, tipo, dia, texto, ...extra });
        // 1) digitação
        r.estranhos.forEach(e => {
            if (e.tipo === 'regua') add('digitacao', e.dia, `Régua de ${num(e.valor)} L no fechamento de ${hora(e.ts)} é impossível para o tanque. Ficou fora da conta: corrija esse fechamento.`);
            if (e.tipo === 'zero') add('digitacao', e.dia, `Régua 0 no dia ${dataBR(e.dia).slice(0, 5)} sem o tanque ter esvaziado. Ficou fora da conta: corrija esse fechamento.`);
        });
        const comVenda = r.linhas.filter(l => l.fechamentos && l.vendas > 0).map(l => l.vendas);
        const med = mediana(comVenda);
        r.linhas.forEach(l => { if (med && l.vendas > med * 3 && l.vendas - med > 300) add('digitacao', l.d, `Venda de ${num(l.vendas)} L no dia ${dataBR(l.d).slice(0, 5)}, muito acima do normal (≈ ${num(med)} L/dia). Confira o fechamento: pode ter régua digitada no lugar da venda ou mais de um dia somado.`); });
        const reg = r.linhas.filter(l => l.difDia !== null);
        for (let i = 0; i < reg.length - 1; i++) {
            const a = reg[i], b = reg[i + 1];
            const quieto = (l) => !l.entradas && !l.emp && !l.descarga;
            if (Math.abs(a.difDia) > 300 && Math.abs(a.difDia + b.difDia) < 0.15 * Math.abs(a.difDia) && quieto(a) && quieto(b))
                add('digitacao', a.d, `Régua do dia ${dataBR(a.d).slice(0, 5)} parece errada: ${sinal(a.difDia)} L e no dia seguinte ${sinal(b.difDia)} L, sem descarga. O total não muda.`);
        }
        r.ajustes.forEach(a => add('ajuste', a.dia, `Ajuste do administrador em ${hora(a.ts)}: estoque ${num(a.valor)} ${unidade(p)}${a.motivo ? ' (' + a.motivo + ')' : ''}. A conta recomeçou daqui.`));
        // 2) notas e empréstimos recebidos × descarga do caixa
        const ent = [...r.notas.map(x => ({ ...x, tipo: 'nota', ok: false })), ...r.empItens.map(x => ({ ...x, tipo: 'emp', ok: false }))];
        const desc = r.descargas.map(x => ({ ...x, ok: false }));
        const livres = (lista, d) => lista.filter(x => x.dia === d && !x.ok);
        // a) mesmo dia, soma bate
        new Set([...ent.map(x => x.dia), ...desc.map(x => x.dia)]).forEach(d => {
            const E = livres(ent, d), C = livres(desc, d);
            if (E.length && C.length && perto(soma(E), soma(C))) { E.forEach(x => x.ok = true); C.forEach(x => x.ok = true); }
        });
        // b) uma entrada (ou as do mesmo dia juntas) bate com descarga de até 3 dias antes/depois
        const casar = (grupo, litros, diaRef) => {
            for (const delta of [0, 1, -1, 2, -2, 3, -3]) {
                const d = somarDias(diaRef, delta), C = livres(desc, d);
                const um = C.find(c => perto(c.litros, litros));
                const todos = !um && C.length > 1 && perto(soma(C), litros) ? C : null;
                if (um || todos) { (um ? [um] : todos).forEach(c => c.ok = true); grupo.forEach(x => x.ok = true); return { d, ts: (um || todos.at(-1)).ts, delta }; }
            }
            return null;
        };
        const sugerirData = (grupo, m) => grupo.filter(x => x.tipo === 'nota').forEach(x =>
            add('data', x.dia, `Nota ${x.numero ? 'NF ' + x.numero + ' ' : ''}(${num(x.litros)} L) está com chegada em ${dataBR(x.dia).slice(0, 5)}, mas o caixa registrou a descarga em ${dataBR(m.d).slice(0, 5)}.`, { posto: ev.posto, id: x.id, descId: x.descId, produto: x.produto, novaData: dataHoraLocal(m.ts) }));
        ent.filter(x => !x.ok).forEach(x => { const m = casar([x], x.litros, x.dia); if (m && m.delta !== 0) sugerirData([x], m); });
        new Set(ent.filter(x => !x.ok).map(x => x.dia)).forEach(d => {
            const E = livres(ent, d); if (E.length < 2) return;
            const m = casar(E, soma(E), d); if (m && m.delta !== 0) sugerirData(E, m);
        });
        // c) o que sobrou
        ent.filter(x => !x.ok && x.tipo === 'nota').forEach(x => {
            // compara com a descarga do caixa mais parecida do mesmo dia (as outras continuam livres para vincular)
            const C = livres(desc, x.dia).sort((a, b) => Math.abs(a.litros - x.litros) - Math.abs(b.litros - x.litros));
            const c = C[0];
            if (c && Math.abs(c.litros - x.litros) <= 0.25 * Math.max(c.litros, x.litros)) {
                c.ok = true; x.ok = true;
                add('quantidade', x.dia, `Nota ${x.numero ? 'NF ' + x.numero + ' ' : ''}de ${num(x.litros)} L, mas o caixa registrou ${num(c.litros)} L de descarga no fechamento de ${hora(c.ts)}. Confira quanto chegou.`);
                return;
            }
            if (r.ultimaReguaTs === null || x.chegada > r.ultimaReguaTs) { add('aguardando', x.dia, `Nota ${x.numero ? 'NF ' + x.numero + ' ' : ''}(${num(x.litros)} L) chegou depois do último fechamento: aparece na régua no próximo fechamento.`); return; }
            add('semDescarga', x.dia, `Nota ${x.numero ? 'NF ' + x.numero + ' ' : ''}de ${num(x.litros)} L em ${dataBR(x.dia).slice(0, 5)} sem descarga registrada pelo caixa${r.linhas.find(l => l.d === x.dia)?.difDia < -0.5 * x.litros ? ' e a régua não subiu' : ''}. Confira se a carga chegou neste posto.`);
        });
        const devs = r.devSemDataItens.slice();
        desc.filter(c => !c.ok).forEach(c => {
            const i = devs.findIndex(d => perto(d.litros, c.litros));
            if (i >= 0) { add('devolucao', c.dia, `Descarga de ${num(c.litros)} L em ${dataBR(c.dia).slice(0, 5)} sem nota: provavelmente a ${devs[i].texto} (já está na conta).`); devs.splice(i, 1); return; }
            add('semNota', c.dia, `Caixa registrou descarga de ${num(c.litros)} ${unidade(p)} em ${dataBR(c.dia).slice(0, 5)}, mas não há nota lançada.`, { posto: ev.posto, produto: p, litros: c.litros, novaData: dataHoraLocal(c.ts), ts: c.ts });
        });
    });
    const ordem = { semNota: 0, semDescarga: 1, quantidade: 2, data: 3, digitacao: 4, aguardando: 5, devolucao: 6, ajuste: 7 };
    return pontos.sort((a, b) => (ordem[a.tipo] - ordem[b.tipo]) || a.dia.localeCompare(b.dia));
}

export const TIPOS_PONTO = {
    semNota: { titulo: 'Descarga sem nota', cor: 'vermelho', icone: 'documento' },
    semDescarga: { titulo: 'Nota sem descarga', cor: 'vermelho', icone: 'caminhao' },
    quantidade: { titulo: 'Quantidade diferente', cor: 'amarelo', icone: 'alerta' },
    data: { titulo: 'Data de chegada diferente', cor: 'amarelo', icone: 'relogio' },
    digitacao: { titulo: 'Possível erro de digitação', cor: 'amarelo', icone: 'lapis' },
    aguardando: { titulo: 'Aguardando fechamento', cor: 'cinza', icone: 'relogio' },
    devolucao: { titulo: 'Devolução de empréstimo', cor: 'azul', icone: 'troca' },
    ajuste: { titulo: 'Ajuste de estoque', cor: 'azul', icone: 'lapis' }
};
const pontosQueImportam = (ev) => (ev.pontos || []).filter(x => !['aguardando', 'devolucao', 'ajuste'].includes(x.tipo));

// Empréstimos ainda não quitados que envolvem o posto
export function emprestimosAbertos(posto) {
    return Object.values(estado.emprestimos || {})
        .filter(e => e.status !== 'pago' && (mesmoPosto(e.origem, posto) || mesmoPosto(e.destino, posto)))
        .map(e => ({ ...e, falta: Math.max(0, n(e.volume) - n(e.devolvido)), deve: mesmoPosto(e.destino, posto) }))
        .filter(e => e.falta > 0)
        .sort((a, b) => String(a.data || '').localeCompare(String(b.data || '')));
}

function quadroEmprestimos(posto, isoIni) {
    const lista = emprestimosAbertos(posto);
    if (!lista.length) return `<div class="evo-emprestimos evo-emp-vazio">${icone('check')} Nenhum empréstimo em aberto envolvendo este posto.</div>`;
    return `<div class="evo-emprestimos">
        <p class="evo-emp-titulo">${icone('troca')} <b>${lista.length} empréstimo${lista.length > 1 ? 's' : ''} em aberto</b>: podem explicar parte da diferença</p>
        <ul>${lista.map(e => `<li>
            ${e.deve ? `<b>${esc(posto)}</b> deve <b>${num(e.falta)} L</b> de ${esc(e.produto)} ao <b>${esc(e.origem)}</b>`
                     : `<b>${esc(e.destino)}</b> deve <b>${num(e.falta)} L</b> de ${esc(e.produto)} a este posto`}
            <small>${e.data ? 'emprestado em ' + dataBR(e.data) : 'sem data'} · ${num(n(e.volume))} L${n(e.devolvido) ? `, ${num(n(e.devolvido))} L já devolvidos` : ''} · ${e.data && e.data >= isoIni ? 'já entra na conta acima' : '<b>antes do período: não entra na conta</b>'}</small>
        </li>`).join('')}</ul>
    </div>`;
}

function quadroPontos(ev, comAcoes) {
    const lista = ev.pontos || [];
    if (!lista.length) return `<div class="evo-pontos evo-pontos-ok">${icone('check')} Notas e descargas dos caixas conferem. Nada a conferir.</div>`;
    const admin = comAcoes && estado.perfil?.papel === 'admin';
    const grupos = Object.keys(TIPOS_PONTO).map(t => [t, lista.filter(x => x.tipo === t)]).filter(([, l]) => l.length);
    return `<details class="evo-pontos" ${pontosQueImportam(ev).length ? 'open' : ''}><summary>${icone('alerta')} <b>${pontosQueImportam(ev).length} ponto${pontosQueImportam(ev).length !== 1 ? 's' : ''} a conferir</b><span class="texto-suave"> · notas × descarga do caixa e digitação</span></summary>
        ${grupos.map(([t, l]) => `<div class="evo-grupo evo-grupo-${TIPOS_PONTO[t].cor}"><h5>${icone(TIPOS_PONTO[t].icone)} ${TIPOS_PONTO[t].titulo} · ${l.length}</h5><ul>${l.map(x => `<li><span><b>${esc(x.rot)}</b> · ${esc(x.texto)}</span>
            ${admin && x.tipo === 'data' && x.id ? `<button type="button" class="botao botao-claro botao-mini" data-ponto="data" data-id="${esc(x.id)}" data-desc="${esc(x.descId || '')}" data-produto="${esc(x.produto || '')}" data-nova="${x.novaData}">Usar ${dataBR(x.novaData.slice(0, 10)).slice(0, 5)}</button>` : ''}
            ${admin && x.tipo === 'semNota' ? `<button type="button" class="botao botao-claro botao-mini" data-ponto="nota" data-produto="${x.produto}" data-litros="${x.litros}" data-nova="${x.novaData}">Lançar nota</button>
                <button type="button" class="botao botao-sucesso botao-mini" data-ponto="vincular" data-produto="${x.produto}" data-litros="${x.litros}" data-ts="${x.ts}" data-dia="${x.dia}">Vincular nota</button>` : ''}
        </li>`).join('')}</ul></div>`).join('')}
    </details>`;
}

// Muda a chegada só do produto indicado. Se a descarga tinha outros produtos (ex.: gasolina num dia e
// diesel no outro), ela é dividida: o produto vai para uma descarga nova na data certa e o resto fica onde estava.
export function moverChegada(carga, k, produto, novaData) {
    const origem = k ? carga.descargas[k] : { ...(carga.recebimento || {}), itens: carga.itens || {} };
    const itens = { ...(origem.itens || {}) };
    const sozinho = !produto || Object.keys(itens).filter(p => Number(itens[p]) > 0).length <= 1 || !(Number(itens[produto]) > 0);
    if (sozinho) return k ? { ...carga, descargas: { ...carga.descargas, [k]: { ...origem, data: novaData } } } : { ...carga, recebimento: { ...carga.recebimento, data: novaData } };
    const litros = itens[produto];
    delete itens[produto];
    // descarga nova: registrada agora, pelo administrador (as regras do banco exigem isso)
    const nova = (data, its) => ({
        em: serverTimestamp(), por: auth.currentUser?.email, porNome: String(estado.perfil?.nome || 'Administrador').slice(0, 80),
        data, responsavel: String(origem.responsavel || origem.porNome || 'Administrador').slice(0, 60).padEnd(2, '.'), itens: its,
        obs: `Separada da ${k ? 'descarga' : 'nota'} para acertar a data de chegada${origem.obs ? ' · ' + origem.obs : ''}`.slice(0, 300)
    });
    const chave = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const descargas = k
        ? { ...carga.descargas, [k]: { ...origem, itens }, [chave]: nova(novaData, { [produto]: litros }) }
        : { r: nova(origem.data, itens), [chave]: nova(novaData, { [produto]: litros }) };
    return { ...carga, descargas };
}

// ---------- Janela ----------
function resumoProduto(p, r) {
    const max = configPostos[r.posto]?.[p];
    if (r.inicial === null) return `<div class="evo-produto"><div class="evo-topo"><strong>${rotulosProdutos[p]}</strong></div><p class="texto-suave">Sem fechamento com régua no período.</p></div>`;
    const linha = (rot, v, cls = '', extra = '') => `<div class="evo-linha ${cls}"><span>${rot}${extra ? `<small>${extra}</small>` : ''}</span><b>${v}</b></div>`;
    const chip = r.diferenca === null ? '' : `<span class="chip ${r.ok ? 'chip-verde' : 'chip-vermelho'}">${r.ok ? icone('check') : icone('alerta')} ${r.diferenca < 0 ? 'Falta' : r.diferenca > 0 ? 'Sobra' : 'Sem diferença'} ${sinal(r.diferenca)} L · ${pctTxt(r.pct)}</span>`;
    return `<div class="evo-produto ${r.ok ? '' : 'evo-fora'}">
        <div class="evo-topo"><strong>${rotulosProdutos[p]}</strong>${chip}</div>
        ${linha('Estoque inicial', num(r.inicial) + ' L', '', r.inicialDe)}
        ${linha('+ Compras recebidas', num(r.entradas) + ' L', 'evo-mais', `${new Set(r.notas.map(x => x.id)).size} nota${new Set(r.notas.map(x => x.id)).size !== 1 ? 's' : ''}${r.transferido ? ` · inclui ${num(r.transferido)} L que foram para outro posto (saem como empréstimo)` : ''}${r.descargaCaixa ? ` · caixas informaram ${num(r.descargaCaixa)} L de descarga` : ''}`)}
        ${r.empEntrada ? linha('+ Empréstimos recebidos / devolvidos ao posto', num(r.empEntrada) + ' L', 'evo-mais') : ''}
        ${r.empSaida ? linha('− Emprestado / devolvido a outro posto', num(r.empSaida) + ' L', 'evo-menos') : ''}
        ${r.devSemData ? linha('± Devoluções sem data registrada', sinal(r.devSemData) + ' L', '') : ''}
        ${r.pendente ? linha('− Notas depois do último fechamento', num(r.pendente) + ' L', '', 'ainda não aparecem na régua') : ''}
        ${linha('− Vendas', num(r.vendas) + ' L', 'evo-menos')}
        ${r.ajusteTotal ? linha('± Ajustes de estoque (administrador)', sinal(r.ajusteTotal) + ' L', 'evo-ajuste', 'a conta recomeçou do estoque informado') : ''}
        ${linha('= Estoque esperado', num(Math.round(r.esperado)) + ' L', 'evo-total')}
        ${linha('Régua do último fechamento', r.ultimaRegua === null ? '–' : num(r.ultimaRegua) + ' L', 'evo-regua', r.ultimaReguaTs ? hora(r.ultimaReguaTs) + (max ? ` · ${Math.round(r.ultimaRegua / max * 100)}% do tanque` : '') : '')}
    </div>`;
}

function tabelaProduto(p, r) {
    if (r.inicial === null) return '';
    const linhas = r.linhas.slice().reverse().map(l => `<tr class="${l.okDia ? '' : 'evo-dia-fora'}">
        <td><b>${dataBR(l.d).slice(0, 5)}</b></td>
        <td>${l.vendas ? num(l.vendas) : '–'}</td>
        <td>${l.entradas ? num(l.entradas) : '–'}${l.descarga && l.descarga !== l.entradas ? `<small>caixa: ${num(l.descarga)}</small>` : ''}</td>
        <td>${l.emp ? sinal(l.emp) : '–'}</td>
        <td>${l.esperado === null ? '–' : num(Math.round(l.esperado))}</td>
        <td>${l.regua === null ? '<small>sem fechamento</small>' : num(l.regua)}</td>
        <td>${l.ajusteDelta !== null && l.ajusteDelta !== undefined ? `ajuste<small>${sinal(l.ajusteDelta)}</small>` : l.difDia === null ? '–' : `${sinal(l.difDia)}<small>${pctTxt(l.pctDia)}</small>`}</td>
        <td>${l.difAcum === null ? '–' : sinal(l.difAcum)}</td>
    </tr>`).join('');
    return `<details class="evo-detalhe"><summary>${icone('seta')} Dia a dia · ${rotulosProdutos[p]}</summary>
        <div class="tabela-rolagem"><table class="tabela-estoque tabela-evo">
            <thead><tr><th>Dia</th><th>Vendas</th><th>Compras</th><th>Empr.</th><th>Esperado</th><th>Régua</th><th>Dif. do dia</th><th>Dif. acumulada</th></tr></thead>
            <tbody>${linhas}</tbody></table></div></details>`;
}

// ---------- Meses ----------
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
// Do mês atual até o mês em que a evolução começou. valor = "inicio|fim"
export function mesesEvolucao() {
    const hoje = hojeISO(), lista = [];
    let a = Number(hoje.slice(0, 4)), m = Number(hoje.slice(5, 7));
    while (`${a}-${String(m).padStart(2, '0')}` >= INICIO_EVOLUCAO.slice(0, 7)) {
        const mm = String(m).padStart(2, '0'), ultimo = new Date(a, m, 0).getDate();
        const ini = `${a}-${mm}-01`, fimMes = `${a}-${mm}-${String(ultimo).padStart(2, '0')}`, fim = fimMes > hoje ? hoje : fimMes;
        lista.push({ valor: `${ini}|${fim}`, titulo: `${MESES[m - 1]} de ${a}${fimMes > hoje ? ' (até hoje)' : ''}`, curto: `${MESES[m - 1]}/${a}` });
        if (--m === 0) { m = 12; a--; }
    }
    return lista;
}
let mesEscolhido = null;   // mês escolhido no resumo (vale também para a janela e o relatório)
const periodo = (valor) => { const [ini, fim] = String(valor || '').split('|'); return { ini: ini || INICIO_EVOLUCAO, fim: fim || hojeISO() }; };
const tituloPeriodo = (ev) => mesesEvolucao().find(m => periodo(m.valor).fim === ev.isoFim && periodo(m.valor).ini <= ev.isoIni && ev.isoIni.slice(0, 7) === m.valor.slice(0, 7))?.titulo || `${dataBR(ev.isoIni)} a ${dataBR(ev.isoFim)}`;

export function abrirEvolucao(posto) {
    const fundo = document.createElement('div');
    fundo.className = 'janela-fundo janela-dinamica';
    const hoje = hojeISO(), mes = hoje.slice(0, 8) + '01';
    const ini = inicioEvolucao(posto);
    const opcoes = [...mesesEvolucao().map(m => [m.valor, m.titulo]), [`${somarDias(hoje, -6)}|${hoje}`, 'Últimos 7 dias'], [`${somarDias(hoje, -14)}|${hoje}`, 'Últimos 15 dias'], [`${ini}|${hoje}`, `Tudo desde ${dataBR(ini).slice(0, 5)}`]];
    fundo.innerHTML = `
        <div class="janela janela-estoque janela-evo" role="dialog" aria-modal="true">
            <div class="janela-topo">
                <div><p class="saudacao-dia">Evolução do estoque</p><h2>${esc(posto)}</h2></div>
                <button type="button" class="botao-fechar" data-fechar aria-label="Fechar">&times;</button>
            </div>
            <div class="historico-controle">
                <label class="rotulo" for="evo-periodo">Período</label>
                <select id="evo-periodo" class="campo">${opcoes.map(([d, t]) => `<option value="${d}" ${d === (mesEscolhido || opcoes[0][0]) ? 'selected' : ''}>${t}</option>`).join('')}</select>
            </div>
            <button type="button" class="botao botao-claro botao-mini evo-botao-rel" data-evo-relatorio="${esc(posto)}">${icone('baixar')} Relatório deste posto (PDF ou texto)</button>
            <p class="texto-suave evo-legenda">Estoque inicial + notas recebidas ± empréstimos − vendas = estoque esperado. A diferença para a régua é aceitável até <b>0,6%</b> do estoque disponível (inicial + recebido).</p>
            <div class="evo-conteudo"></div>
        </div>`;
    document.body.appendChild(fundo);
    const fechar = () => { fundo.classList.add('fechando'); document.removeEventListener('keydown', tecla); setTimeout(() => fundo.remove(), 200); };
    const tecla = (e) => { if (e.key === 'Escape') fechar(); };
    document.addEventListener('keydown', tecla);
    fundo.addEventListener('click', (e) => {
        if (e.target === fundo || e.target.closest('[data-fechar]')) fechar();
        if (e.target.closest('[data-evo-relatorio]')) abrirRelatorioEvolucao(posto);
    });
    const sel = fundo.querySelector('#evo-periodo');
    let ultimo = null;
    fundo.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-ponto]');
        if (!b || !ultimo) return;
        if (b.dataset.ponto === 'vincular') return abrirVincular(posto, ultimo, b.dataset, carregar);
        if (b.dataset.ponto === 'nota') {
            fechar();
            novoRascunhoCarga({ posto, produto: b.dataset.produto, litros: Number(b.dataset.litros), dataRecebida: b.dataset.nova });
            return;
        }
        const nota = ultimo.produtos.flatMap(p => ultimo.R[p].notas).find(x => x.id === b.dataset.id && (x.descId || '') === b.dataset.desc && (!b.dataset.produto || x.produto === b.dataset.produto));
        if (!nota) return;
        await comEspera(b, async () => {
            try {
                const { carga } = nota;
                await editarCarga(posto, moverChegada(carga, b.dataset.desc || null, nota.produto, b.dataset.nova), carga);
                registrarLog('carga', `Mudou a chegada de ${rotulosProdutos[nota.produto] || nota.produto} da carga ${carga.numero ? 'NF ' + carga.numero + ' ' : ''}de ${posto} para ${dataBR(b.dataset.nova.slice(0, 10))} ${b.dataset.nova.slice(11)} (data da descarga do caixa)`);
                aviso('Data de chegada ajustada.');
                carregar();
            } catch (err) { console.error(err); aviso('Não foi possível ajustar: ' + err.message, 'erro'); }
        });
    });
    const carregar = async () => {
        const caixa = fundo.querySelector('.evo-conteudo');
        caixa.innerHTML = '<div class="esqueleto esqueleto-grande"></div><div class="esqueleto"></div>';
        try {
            const { ini: pi, fim: pf } = periodo(sel.value);
            const ev = await calcularEvolucao(posto, pi, pf);
            ultimo = ev;
            const lista = ev.produtos.map(p => ({ p, r: { ...ev.R[p], posto } }));
            caixa.innerHTML = `<p class="evo-periodo">${dataBR(ev.isoIni)} a ${dataBR(ev.isoFim)}</p>
                ${quadroPontos(ev, true)}
                ${quadroEmprestimos(posto, ev.isoIni)}
                <div class="evo-produtos">${lista.map(x => resumoProduto(x.p, x.r)).join('')}</div>
                ${lista.map(x => tabelaProduto(x.p, x.r)).join('')}`;
        } catch (e) { console.error(e); caixa.innerHTML = '<div class="vazio-lista">Não foi possível calcular a evolução.</div>'; }
    };
    sel.onchange = carregar;
    carregar();
}

// ---------- Resumo de todos os postos (painel do gestor, aba Cargas) ----------
export async function carregarEvolucaoGestor() {
    const el = document.getElementById('gestor-evolucao');
    if (!el) return;
    const sel = document.getElementById('evo-mes');
    if (sel && !sel.options.length) {
        sel.innerHTML = mesesEvolucao().map(m => `<option value="${m.valor}">${m.titulo}</option>`).join('');
        sel.onchange = () => { mesEscolhido = sel.value; carregarEvolucaoGestor(); };
    }
    mesEscolhido = sel?.value || mesesEvolucao()[0].valor;
    const { ini, fim } = periodo(mesEscolhido);
    el.innerHTML = '<div class="esqueleto"></div><div class="esqueleto"></div>';
    const linhas = [];
    for (const posto of postosVisiveis()) {
        try {
            const ev = await calcularEvolucao(posto, ini, fim);
            const prods = ev.produtos.filter(p => ev.R[p].diferenca !== null);
            const fora = prods.filter(p => !ev.R[p].ok);
            const abertos = emprestimosAbertos(posto).length, conferir = pontosQueImportam(ev).length;
            linhas.push(`<button type="button" class="evo-posto ${fora.length ? 'evo-fora' : ''}" data-evolucao-posto="${esc(posto)}">
                <strong>${esc(posto)}</strong>
                <span class="evo-chips">${prods.map(p => { const r = ev.R[p]; return `<span class="chip ${r.ok ? 'chip-verde' : 'chip-vermelho'}">${rotulosProdutos[p]} ${sinal(r.diferenca)} L</span>`; }).join('') || '<span class="chip chip-cinza">sem dados</span>'}${conferir ? `<span class="chip chip-amarelo">${icone('alerta')} ${conferir} a conferir</span>` : ''}${abertos ? `<span class="chip chip-azul">${icone('troca')} ${abertos} empréstimo${abertos > 1 ? 's' : ''} em aberto</span>` : ''}</span>
                ${icone('flecha')}
            </button>`);
        } catch (e) { console.error(e); linhas.push(`<div class="evo-posto"><strong>${esc(posto)}</strong><span class="chip chip-cinza">não foi possível calcular</span></div>`); }
    }
    el.innerHTML = linhas.join('');
}

// ---------- Relatório da evolução (impressão / PDF e texto para copiar) ----------
async function calcularVarios(postos, valor) {
    const { ini, fim } = periodo(valor);
    const lista = [];
    for (const posto of postos) {
        try { lista.push(await calcularEvolucao(posto, ini, fim)); }
        catch (e) { console.error(e); lista.push({ posto, erro: true }); }
    }
    return lista;
}

const statusTxt = (r) => r.diferenca === null ? 'sem dados' : r.ok ? 'OK' : (r.diferenca < 0 ? 'FALTA' : 'SOBRA') + ' acima de 0,6%';

export function textoEvolucao(lista) {
    const ref = lista.find(x => !x.erro);
    const L = [`EVOLUÇÃO DO ESTOQUE - REDE 2B`, `${ref ? tituloPeriodo(ref) + ' · ' + dataBR(ref.isoIni) + ' a ' + dataBR(ref.isoFim) : ''} · gerado em ${new Date().toLocaleString('pt-BR')}`, `Conta: inicial + compras ± empréstimos − vendas = esperado; diferença = régua − esperado (tolerância 0,6% do inicial + recebido)`, ''];
    lista.forEach(ev => {
        L.push(`=== ${ev.posto} ===${ev.isoIni && ref && ev.isoIni !== ref.isoIni ? ` (desde ${dataBR(ev.isoIni)})` : ''}`);
        if (ev.erro) { L.push('não foi possível calcular', ''); return; }
        const abertos = emprestimosAbertos(ev.posto);
        ev.produtos.forEach(p => {
            const r = ev.R[p];
            if (r.inicial === null) { L.push(`${rotulosProdutos[p]}: sem fechamento com régua`); return; }
            L.push(`${rotulosProdutos[p]}: inicial ${num(r.inicial)} (${r.inicialDe}) | compras ${num(r.entradas)} em ${r.notas.length} nota(s)${r.descargaCaixa ? ` [caixas informaram descarga ${num(r.descargaCaixa)}]` : ''} | empr. +${num(r.empEntrada)} −${num(r.empSaida)}${r.devSemData ? ` | devol. sem data ${sinal(r.devSemData)}` : ''} ${r.pendente ? ` | notas após último fechamento −${num(r.pendente)}` : ''} | vendas ${num(r.vendas)}${r.ajusteTotal ? ` | ajustes do administrador ${sinal(r.ajusteTotal)}` : ''} | esperado ${num(Math.round(r.esperado))} | régua ${r.ultimaRegua === null ? '-' : num(r.ultimaRegua)}${r.ultimaReguaTs ? ' em ' + hora(r.ultimaReguaTs) : ''} | DIF ${r.diferenca === null ? '-' : sinal(r.diferenca) + ' L (' + pctTxt(r.pct) + ')'} ${statusTxt(r)}`);
            if (r.notas.length) L.push(`   notas: ${r.notas.map(x => `${dataBR(x.dia).slice(0, 5)} ${num(x.litros)}L${x.numero ? ' NF' + x.numero : ''}`).join('; ')}`);
            L.push(`   dia a dia (dia: vendas/compras/empr./régua/dif.dia): ${r.linhas.filter(l => l.vendas || l.entradas || l.emp || l.regua !== null).map(l => `${dataBR(l.d).slice(0, 5)}: ${num(l.vendas)}/${num(l.entradas)}/${sinal(l.emp) || 0}/${l.regua === null ? '-' : num(l.regua)}/${l.difDia === null ? '-' : sinal(l.difDia)}${l.descarga && l.descarga !== l.entradas ? ` (caixa desc. ${num(l.descarga)})` : ''}`).join(' · ')}`);
        });
        L.push(abertos.length ? `Empréstimos em aberto: ${abertos.map(e => `${e.deve ? ev.posto + ' deve ' + num(e.falta) + 'L de ' + e.produto + ' ao ' + e.origem : e.destino + ' deve ' + num(e.falta) + 'L de ' + e.produto + ' a este posto'} (${e.data ? dataBR(e.data) : 'sem data'}${e.data && e.data >= ev.isoIni ? ', na conta' : ', antes do período'})`).join('; ')}` : 'Empréstimos em aberto: nenhum');
        L.push('');
    });
    return L.join('\n');
}

function imprimirEvolucao(lista) {
    const ref = lista.find(x => !x.erro);
    const th = (t) => `<th>${t}</th>`;
    const blocos = lista.map(ev => {
        if (ev.erro) return `<h3>${esc(ev.posto)}</h3><p class="obs">Não foi possível calcular.</p>`;
        const abertos = emprestimosAbertos(ev.posto);
        const linhas = ev.produtos.map(p => {
            const r = ev.R[p];
            if (r.inicial === null) return `<tr class="vazio"><td>${rotulosProdutos[p]}</td><td colspan="8">sem fechamento com régua</td></tr>`;
            return `<tr><td>${rotulosProdutos[p]}</td><td>${num(r.inicial)}</td><td>${num(r.entradas)}</td><td>${sinal(r.empEntrada - r.empSaida + r.devSemData) || '0'}</td><td>${num(r.vendas)}</td><td><b>${num(Math.round(r.esperado))}</b></td><td>${r.ultimaRegua === null ? '–' : num(r.ultimaRegua)}</td><td><b>${r.diferenca === null ? '–' : sinal(r.diferenca)}</b></td><td class="${r.ok ? '' : 'fora'}">${r.pct === null ? '–' : pctTxt(r.pct)} ${r.ok ? '' : '⚠'}</td></tr>`;
        }).join('');
        return `<h3>${esc(ev.posto)}${ref && ev.isoIni !== ref.isoIni ? ` <small>(desde ${dataBR(ev.isoIni)})</small>` : ''}</h3>
            <table><thead><tr>${th('Produto')}${th('Inicial')}${th('Compras')}${th('Empr.')}${th('Vendas')}${th('Esperado')}${th('Régua')}${th('Diferença')}${th('%')}</tr></thead><tbody>${linhas}</tbody></table>
            <p class="obs"><b>Empréstimos em aberto:</b> ${abertos.length ? abertos.map(e => esc(e.deve ? `deve ${num(e.falta)} L de ${e.produto} ao ${e.origem}` : `${e.destino} deve ${num(e.falta)} L de ${e.produto}`) + ` (${e.data ? dataBR(e.data) : 'sem data'}${e.data && e.data >= ev.isoIni ? '' : ', fora da conta'})`).join('; ') : 'nenhum'}</p>`;
    }).join('');
    const area = document.createElement('div');
    area.id = 'relatorio-impressao';
    area.innerHTML = `
        <header><img src="img/logo-2b.png" alt=""><div><h1>Evolução do estoque</h1><p>${lista.length > 1 ? 'Rede 2B · ' + lista.length + ' postos' : esc(lista[0].posto)}</p></div>
            <div class="periodo"><b>${ref ? esc(tituloPeriodo(ref)) : ''}</b><span>${ref ? dataBR(ref.isoIni) + ' a ' + dataBR(ref.isoFim) : ''}</span></div></header>
        <p class="obs">Estoque inicial (régua do último fechamento antes do início do período) + compras recebidas ± empréstimos − vendas = estoque esperado. Diferença = régua do último fechamento − esperado. Tolerância: 0,6% do estoque disponível (inicial + recebido).</p>
        ${blocos}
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
        document.body.appendChild(t); t.select();
        let ok = false; try { ok = document.execCommand('copy'); } catch (x) { /* */ }
        t.remove(); return ok;
    }
}

export function abrirRelatorioEvolucao(postoFixo = null) {
    const fundo = document.createElement('div');
    fundo.className = 'janela-fundo janela-dinamica';
    fundo.innerHTML = `
        <div class="janela janela-pequena janela-relatorio" role="dialog" aria-modal="true">
            <h3>Relatório da evolução do estoque</h3>
            <div><label class="rotulo" for="relevo-mes">Mês</label>
                <select id="relevo-mes" class="campo">${mesesEvolucao().map(m => `<option value="${m.valor}" ${m.valor === mesEscolhido ? 'selected' : ''}>${m.titulo}</option>`).join('')}</select></div>
            ${!postoFixo && postosVisiveis().length > 1 ? `<div><label class="rotulo" for="relevo-posto">Postos</label>
                <select id="relevo-posto" class="campo"><option value="todos">Todos os ${postosVisiveis().length} postos${postosVisiveis().length < estado.postos.length ? ' do filtro' : ''}</option>${postosVisiveis().map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join('')}</select></div>` : ''}
            <div class="rel-botoes">
                <button type="button" class="botao botao-primario" data-relevo="pdf">Imprimir / salvar PDF</button>
                <button type="button" class="botao botao-sucesso" data-relevo="copiar">Copiar texto (WhatsApp ou análise)</button>
            </div>
            <textarea id="relevo-texto" class="campo oculto" rows="8" readonly></textarea>
            <div class="acoes"><button type="button" class="botao botao-claro" data-relevo="fechar">Fechar</button></div>
        </div>`;
    document.body.appendChild(fundo);
    const fechar = () => fundo.remove();
    fundo.addEventListener('click', async (e) => {
        if (e.target === fundo || e.target.closest('[data-relevo="fechar"]')) return fechar();
        const botao = e.target.closest('[data-relevo="pdf"], [data-relevo="copiar"]');
        if (!botao) return;
        const escolha = postoFixo || fundo.querySelector('#relevo-posto')?.value || 'todos';
        const postos = escolha === 'todos' ? postosVisiveis() : [escolha];
        await comEspera(botao, async () => {
            try {
                const lista = await calcularVarios(postos, fundo.querySelector('#relevo-mes').value);
                if (botao.dataset.relevo === 'pdf') { fechar(); imprimirEvolucao(lista); return; }
                const texto = textoEvolucao(lista);
                const area = fundo.querySelector('#relevo-texto');
                area.value = texto; area.classList.remove('oculto');
                aviso(await copiar(texto) ? 'Texto copiado! É só colar.' : 'Selecione o texto abaixo e copie.');
            } catch (err) { console.error(err); aviso('Não foi possível gerar o relatório.', 'erro'); }
        });
    });
}

// ---------- Vincular uma nota já lançada a uma descarga que o caixa registrou à mão ----------
// Registra a descarga na nota com a hora do fechamento (um minuto antes), sem lançar nota nova.
// Como fica antes do fechamento, não entra de novo na descarga do caixa.
function abrirVincular(posto, ev, dados, recarregar) {
    const produto = dados.produto, litros = Number(dados.litros), ts = Number(dados.ts), dia = dados.dia;
    const falta = (c) => { const r = recebidoPorProduto(c); return Object.fromEntries(Object.entries(c.itens || {}).map(([p, l]) => [p, Math.max(0, Number(l) - (r[p] || 0))])); };
    // outras descargas sem nota do mesmo fechamento (ex.: nota com gasolina e diesel)
    const mesmas = (ev.pontos || []).filter(x => x.tipo === 'semNota' && x.ts === ts);
    const candidatas = (ev.cargas || []).filter(c => (c.status === 'a_caminho' || c.status === 'parcial') && falta(c)[produto] > 0)
        .map(c => ({ c, f: falta(c), perto: Math.abs(falta(c)[produto] - litros) <= Math.max(60, litros * 0.02) }))
        .sort((a, b) => (b.perto - a.perto) || String(b.c.dataEmissao).localeCompare(String(a.c.dataEmissao)));
    const fundo = document.createElement('div');
    fundo.className = 'janela-fundo';
    fundo.innerHTML = `<div class="janela janela-carga" role="dialog" aria-modal="true">
        <div class="janela-topo"><div><p class="saudacao-dia">Vincular nota</p><h2>${esc(posto)}</h2></div>
            <button type="button" class="botao-fechar" data-v="fechar" aria-label="Fechar">&times;</button></div>
        <p class="dica">O caixa registrou <b>${num(litros)} ${unidade(produto)} de ${rotulosProdutos[produto]}</b> no fechamento de ${hora(ts)}. Escolha a nota que chegou nessa descarga: ela fica como recebida nesse horário, sem lançar nota nova.</p>
        <div class="vinc-lista">${candidatas.length ? candidatas.map(({ c, f, perto }) => `<button type="button" class="vinc-nota ${perto ? 'vinc-perto' : ''}" data-v="escolher" data-id="${esc(c.id)}">
            <span><b>${c.numero ? 'NF ' + esc(c.numero) : 'Carga sem número'}</b> · ${esc(c.fornecedor)} · emitida em ${dataBR(c.dataEmissao)}${c.status === 'parcial' ? ' · <i>descarga parcial</i>' : ''}</span>
            <small>${Object.entries(f).filter(([, l]) => l > 0).map(([p, l]) => `${rotulosProdutos[p]} ${num(l)} ${unidade(p)}`).join(' · ')}${c.transporte ? ' · ' + esc(c.transporte.slice(0, 60)) : ''}</small>
            ${perto ? '<span class="chip chip-verde">mesma quantidade</span>' : ''}
        </button>`).join('') : '<div class="vazio-lista">Nenhuma nota a caminho com este produto. Use "Lançar nota".</div>'}</div>
        <div class="acoes"><button type="button" class="botao botao-claro" data-v="fechar">Voltar</button></div>
    </div>`;
    document.body.appendChild(fundo);
    const fechar = () => fundo.remove();
    fundo.addEventListener('click', async (e) => {
        if (e.target === fundo || e.target.closest('[data-v="fechar"]')) return fechar();
        const b = e.target.closest('[data-v="escolher"]');
        if (!b) return;
        const c = candidatas.find(x => x.c.id === b.dataset.id)?.c;
        if (!c) return;
        const f = falta(c);
        // este produto + as outras descargas sem nota do mesmo fechamento que a nota também tem
        const itens = {};
        mesmas.filter(x => f[x.produto] > 0).forEach(x => { itens[x.produto] = Math.min(f[x.produto], (itens[x.produto] || 0) + x.litros); });
        itens[produto] = itens[produto] || Math.min(f[produto], litros);
        const completa = Object.entries(f).every(([p, l]) => l <= (itens[p] || 0));
        const resumo = Object.entries(itens).map(([p, l]) => `${rotulosProdutos[p]} ${num(l)} ${unidade(p)}`).join(', ');
        if (!await confirmar('Vincular nota', `${c.numero ? 'NF ' + c.numero : 'Carga'} (${c.fornecedor}) recebida no fechamento de ${hora(ts)}: ${resumo}.${completa ? '' : ' O restante da nota continua a caminho.'}`, 'Vincular')) return;
        await comEspera(b, async () => {
            try {
                const data = dataHoraLocal(ts - 60000);
                await registrarDescarga(posto, c, { data, responsavel: 'Vinculada pelo administrador', itens, obs: `Descarga registrada pelo caixa no fechamento de ${hora(ts)}` }, completa ? 'recebida' : 'parcial');
                registrarLog('carga', `Vinculou a nota ${c.numero ? 'NF ' + c.numero + ' ' : ''}de ${posto} à descarga do caixa de ${hora(ts)}: ${resumo}`);
                aviso('Nota vinculada à descarga.');
                fechar();
                recarregar();
            } catch (err) { console.error(err); aviso('Não foi possível vincular: ' + err.message, 'erro'); }
        });
    });
}
