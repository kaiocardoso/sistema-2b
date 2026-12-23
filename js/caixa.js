// Tela do caixa / pista: encerrantes e fechamento de turno
import { bicosPostos, rotulosProdutos, getProdutosPermitidos, unidade, HORA_VIRADA_DO_DIA, diaDasVendasPelaHora, turnosDo, ehManual, configPostos } from "./config.js";
import { estado, salvarPosto, escutarDados, buscarHistorico, analisarHistorico, registrarLog, buscarDescargasCaixa, ajustesDoHistorico } from "./dados.js";
import { $, esc, num, temValor, agoraFormatado, aviso, comEspera, hojeISO, dataBR, diaDaSemana, confirmar } from "./util.js";
import { icone } from "./icones.js";
import { abrirSecao } from "./secoes.js";

let produtos = [];
let ultimoFechamento = null;   // { ts, reg } do último fechamento de hoje
let reguaFechamento = {};      // régua de cada produto no último fechamento de turno (ignora atualizações rápidas)
let correcao = null;           // fechamento que está sendo corrigido

const TEXTO_BOTAO = `${icone('mensagem')} Salvar e copiar para o WhatsApp`;
const TEXTO_BOTAO_CORRECAO = `${icone('mensagem')} Salvar correção e copiar para o WhatsApp`;
const horaDe = (ts) => new Date(Number(ts)).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

export function abrirCaixa() {
    const posto = estado.postoAtivo;
    $('tela-caixa').classList.remove('oculto');
    $('caixa-titulo').textContent = posto;
    montarFormularios();
    desenharReferencia();
    estado.aoMudarDados = (p) => { if (p === posto) desenharReferencia(); };
    escutarDados();
    carregarUltimoFechamento();
    carregarCargasTurno();
    clearInterval(relogioCargas);
    relogioCargas = setInterval(carregarCargasTurno, 120000);
}

// ---------- Descarga do turno: vem das cargas registradas pelo gerente ----------
let cargasPosto = [], relogioCargas = null, erroCargas = false;
const H = 3600000;
const meiaNoite = (ms, dias = 0) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + dias).getTime(); };
const nomeTurno = (t) => `${t.unico ? 'Turno único' : 'Turno ' + t.n} · ${String(t.ini).padStart(2, '0')}h às ${String(t.fim % 24).padStart(2, '0')}h`;
// Janela do turno: a mais recente que já terminou (ou termina em até 2 horas)
function janelaTurno(n, ref) {
    const T = turnosDo(estado.postoAtivo), t = T.find(x => x.n === n) || T[0];
    const cands = [-2, -1, 0, 1].map(d => { const base = meiaNoite(ref, d); return { ini: base + t.ini * H, fim: base + t.fim * H }; });
    const passados = cands.filter(c => c.fim <= ref + 2 * H);
    return passados.length ? passados.at(-1) : cands.sort((a, b) => Math.abs(ref - a.fim) - Math.abs(ref - b.fim))[0];
}
// Turno que está sendo fechado: o que contém "uma hora atrás" (fecha no fim do turno, um pouco antes ou depois)
function turnoProvavel(ref) {
    const h = new Date(ref - H).getHours();
    const T = turnosDo(estado.postoAtivo);
    return (T.find(t => h >= t.ini && h < t.fim) || T[0]).n;
}
const msDe = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : 0; };

async function carregarCargasTurno() {
    const desde = new Date(Date.now() - 4 * 86400000);
    const iso = `${desde.getFullYear()}-${String(desde.getMonth() + 1).padStart(2, '0')}-${String(desde.getDate()).padStart(2, '0')}T00:00`;
    try { cargasPosto = await buscarDescargasCaixa(estado.postoAtivo, iso); erroCargas = false; }
    catch (e) { console.warn('Descargas não disponíveis para o caixa', e); erroCargas = true; }
    atualizarDescargas();
}

function prepararTurno(n = null, ref = Date.now()) {
    const sel = $('turno-fechamento');
    sel.innerHTML = turnosDo(estado.postoAtivo).map(t => `<option value="${t.n}">${nomeTurno(t)}</option>`).join('');
    sel.value = String(n || turnoProvavel(ref));
    sel.onchange = () => atualizarDescargas(true);
}

// Preenche "Descarga" com o que foi descarregado no posto dentro do horário do turno
function atualizarDescargas(forcar = false) {
    if (!$('turno-fechamento')?.value) return;
    const ref = correcao ? Number(correcao.ts) : Date.now();
    const n = Number($('turno-fechamento').value);
    // Desde o último fechamento do posto até agora (se não houver fechamento recente, usa o horário do turno)
    let { ini, fim } = janelaTurno(n, ref);
    // o que já foi declarado no último fechamento corrigido (não pode entrar de novo neste)
    const jaDeclarado = {}, jaDeclaradoSaida = {};
    let iniCorrecao = null;
    if (!correcao && ultimoFechamento) {
        const { ts, reg, anteriorTs } = ultimoFechamento;
        ini = Number(ts);
        // fechamento corrigido: o que foi descarregado entre o fechamento original e a correção
        // só entra aqui se a correção não declarou (ex.: correção feita bem depois)
        if (reg?.evento === 'correcao' && reg.substitui) {
            iniCorrecao = Number(reg.substitui);
            ini = iniCorrecao;
            const antesDoOriginal = {};
            cargasPosto.forEach(d => {
                const ms = msDe(d.data);
                if (d.saida || !(ms >= (Number(anteriorTs) || 0) && ms < iniCorrecao)) return;
                Object.entries(d.itens || {}).forEach(([p, l]) => { antesDoOriginal[p] = (antesDoOriginal[p] || 0) + (Number(l) || 0); });
            });
            Object.entries(reg.valores || {}).forEach(([p, v]) => {
                jaDeclarado[p] = Math.max(0, (Number(v?.descarga) || 0) - (antesDoOriginal[p] || 0));
                jaDeclaradoSaida[p] = Number(v?.saida) || 0;
            });
        }
        fim = Date.now() + 60000;
    }
    const soma = {}, entreOriginalECorrecao = {}, saidas = {}, saidasNaCorrecao = {};
    cargasPosto.forEach(d => {
        const ms = msDe(d.data);
        if (!(ms >= ini && ms < fim)) return;
        const naCorrecao = iniCorrecao !== null && ms < Number(ultimoFechamento.ts);
        Object.entries(d.itens || {}).forEach(([p, l]) => {
            if (!(Number(l) > 0)) return;
            if (d.saida) {   // combustível que saiu do tanque por empréstimo ou devolução
                saidas[p] = (saidas[p] || 0) + Number(l);
                if (naCorrecao) saidasNaCorrecao[p] = (saidasNaCorrecao[p] || 0) + Number(l);
                return;
            }
            soma[p] = (soma[p] || 0) + Number(l);
            if (naCorrecao) entreOriginalECorrecao[p] = (entreOriginalECorrecao[p] || 0) + Number(l);
        });
    });
    Object.keys(entreOriginalECorrecao).forEach(p => { soma[p] -= Math.min(entreOriginalECorrecao[p], jaDeclarado[p] || 0); });
    Object.keys(saidasNaCorrecao).forEach(p => { saidas[p] -= Math.min(saidasNaCorrecao[p], jaDeclaradoSaida[p] || 0); });
    if (!correcao) produtos.forEach(p => definirSaida(p, saidas[p] || 0));
    produtos.forEach(p => {
        const el = $(`${p}-des`);
        if (!el || correcao || ehManual(p)) return;   // ARLA: descarga digitada à mão; na correção fica o que foi salvo (editável)
        // combustível: descarga só automática (notas e empréstimos); o campo não é editável
        const t = soma[p] || 0; el.value = t ? String(t) : ''; el.dataset.auto = '1'; calcularLinha(p);
    });
}

// Os campos são montados UMA VEZ, para não apagar o que está sendo digitado
function montarFormularios() {
    const posto = estado.postoAtivo;
    const bicos = bicosPostos[posto] || [];
    produtos = getProdutosPermitidos(posto);
    $('caixa-qtd-bicos').textContent = `${bicos.length} bicos`;
    $('caixa-qtd-produtos').textContent = `${produtos.length} produtos`;

    $('campos-encerrantes').innerHTML = bicos.map(b => `
        <div class="campo-grupo">
            <label class="rotulo" for="bico-${b.id}"><span class="bico-numero">${b.id}</span> ${esc(b.produto)}</label>
            <input type="number" inputmode="decimal" step="any" id="bico-${b.id}" class="campo" placeholder="Leitura atual">
            <small class="dica" id="bico-${b.id}-ant"></small>
        </div>`).join('');

    const campo = (p, tipo, rotulo, dica = '') => `
        <div class="celula">
            <label for="${p}-${tipo}">${rotulo}</label>
            <input type="number" inputmode="decimal" step="any" id="${p}-${tipo}" class="campo" data-produto="${p}">
            ${dica}
        </div>`;
    $('planilha-linhas').innerHTML = produtos.map(p => `
        <div class="linha-produto">
            <div class="produto-nome">${rotulosProdutos[p]} <small>${unidade(p) === 'un' ? 'unidades' : 'litros'}</small></div>
            ${campo(p, 'ini', 'Est. inicial', `<small class="dica" id="${p}-ant"></small>`)}
            ${campo(p, 'des', 'Descarga', `<small class="dica saida-emp" id="${p}-sai"></small>`)}
            ${campo(p, 'ven', 'Vendido')}
            <div class="celula"><label>Est. final</label><div id="${p}-fin" class="resultado">0</div></div>
            ${campo(p, 'reg', 'Régua')}
            <div class="celula"><label>Diferença</label><div id="${p}-dif" class="resultado">0</div></div>
        </div>`).join('');
    // descarga de combustível vem sozinha das notas e empréstimos: só o ARLA é digitado
    travarDescargas(true);
    $('total-vendido').textContent = '0';
    $('botao-fechamento').innerHTML = TEXTO_BOTAO;
    prepararDiaVendas();
    clearInterval(relogioDia);
    relogioDia = setInterval(() => prepararDiaVendas(correcao?.dia), 30000);   // acompanha o relógio

    $('planilha-linhas').oninput = (e) => {
        if (!e.target.dataset.produto) return;
        if (e.target.id.endsWith('-des') || e.target.id.endsWith('-ini')) { e.target.dataset.auto = '0'; }
        calcularLinha(e.target.dataset.produto);
    };
    prepararTurno();
    $('form-encerrantes').onsubmit = salvarEncerrantes;
    $('form-planilha').onsubmit = salvarPlanilha;
    $('ultimo-fechamento').onclick = (e) => { if (e.target.closest('[data-correcao="editar"]')) iniciarCorrecao(); };
    $('modo-correcao').onclick = (e) => { if (e.target.closest('[data-correcao="cancelar"]')) cancelarCorrecao(); };
}

// ---------- Dia das vendas ----------
// Automático, pela hora em que o fechamento é salvo: até 04:00 conta para o dia anterior.
let relogioDia = null;
const diaPadrao = () => diaDasVendasPelaHora(new Date());
const hh = String(HORA_VIRADA_DO_DIA).padStart(2, '0');

function prepararDiaVendas(diaFixo = null) {
    const dia = diaFixo || diaPadrao();
    $('dia-vendas').textContent = `${diaDaSemana(dia, false)}, ${dataBR(dia)}`;
    $('dia-vendas').dataset.dia = dia;
    $('dia-vendas-aviso').textContent = diaFixo
        ? 'Correção: conta no mesmo dia do fechamento original.'
        : dia !== hojeISO()
            ? `Como ainda não passou das ${hh}:00, este fechamento conta para o dia anterior.`
            : `Fechamentos salvos até as ${hh}:00 contam para o dia anterior.`;
}

// Saída por empréstimo/devolução: vem sozinha (registrada no empréstimo) e entra na conta do estoque final
function definirSaida(p, litros) {
    const el = $(`${p}-sai`);
    if (!el) return;
    el.dataset.valor = litros > 0 ? String(litros) : '';
    el.textContent = litros > 0 ? `− ${num(litros)} ${unidade(p)} saiu por empréstimo` : '';
    calcularLinha(p);
}
const saidaDe = (p) => Number($(`${p}-sai`)?.dataset.valor) || 0;

function calcularLinha(p) {
    const v = (t) => Number($(`${p}-${t}`).value) || 0;
    const fin = v('ini') + v('des') - v('ven') - saidaDe(p);
    const dif = v('reg') - fin;
    $(`${p}-fin`).textContent = num(fin);
    const difEl = $(`${p}-dif`);
    difEl.textContent = num(dif);
    difEl.className = 'resultado ' + (dif < 0 ? 'negativo' : dif > 0 ? 'positivo' : '');
    difEl.dataset.valor = dif;
    atualizarTotal();
}

// Total em litros (o ARLA balde é contado em unidades, por isso fica à parte)
function totais() {
    const litros = produtos.filter(p => p !== 'arla_b').reduce((s, p) => s + (Number($(`${p}-ven`).value) || 0), 0);
    const balde = produtos.includes('arla_b') ? (Number($('arla_b-ven').value) || 0) : 0;
    return { litros, balde };
}

function atualizarTotal() {
    const { litros, balde } = totais();
    const el = $('total-vendido');
    el.textContent = num(litros);
    $('total-balde').textContent = balde ? `+ ${num(balde)} un de ARLA balde` : '';
    const barra = el.closest('.total-vendido');
    barra.classList.remove('pulso'); void barra.offsetWidth; barra.classList.add('pulso');
}

function limparPlanilha() {
    $('form-planilha').reset();
    prepararDiaVendas();
    produtos.forEach(p => {
        $(`${p}-fin`).textContent = '0';
        const d = $(`${p}-dif`); d.textContent = '0'; d.className = 'resultado'; d.dataset.valor = 0;
    });
    $('total-vendido').textContent = '0';
    $('total-balde').textContent = '';
    produtos.forEach(p => { ['des', 'ini'].forEach(t => { const el = $(`${p}-${t}`); if (el) el.dataset.auto = '1'; }); });
    if (!correcao) { travarDescargas(true); prepararTurno(); atualizarDescargas(true); preencherIniciais(true); }
}

// Régua do último fechamento de turno; sem fechamento recente, a última régua registrada
const reguaDe = (p) => temValor(reguaFechamento[p]) ? reguaFechamento[p] : estado.dados[estado.postoAtivo]?.valores?.[p]?.regua;

// Fora da correção, a descarga de combustível é só automática. "Editar último fechamento" libera tudo (para corrigir erro de lançamento).
function travarDescargas(travar) {
    produtos.filter(p => !ehManual(p)).forEach(p => {
        const el = $(`${p}-des`); if (!el) return;
        el.readOnly = travar; el.tabIndex = travar ? -1 : 0; el.classList.toggle('campo-auto', travar);
        el.title = travar ? 'Automático: vem das notas e empréstimos' : '';
    });
}

function travarInicial(el, travar) {
    el.readOnly = !!travar; el.tabIndex = travar ? -1 : 0; el.classList.toggle('campo-auto', !!travar);
    el.title = travar ? 'Automático: régua do último fechamento' : '';
}

// Estoque inicial preenchido sozinho com a régua do último fechamento (o caixa pode mudar)
function preencherIniciais(forcar = false) {
    if (correcao) return;
    produtos.forEach(p => {
        const el = $(`${p}-ini`), r = reguaDe(p);
        if (!el) return;
        // estoque inicial = régua do último fechamento, sem edição; só fica livre se não houver régua anterior
        travarInicial(el, temValor(r));
        if (forcar || el.value === '' || el.dataset.auto === '1' || el.readOnly) { el.value = temValor(r) ? String(Number(r)) : ''; el.dataset.auto = '1'; calcularLinha(p); }
    });
}

function desenharReferencia() {
    const posto = estado.postoAtivo;
    const info = estado.dados[posto];

    // Valores anteriores ao lado de cada campo
    (bicosPostos[posto] || []).forEach(b => {
        const e = info?.encerrantes?.[b.id];
        const el = $(`bico-${b.id}-ant`);
        if (el) el.textContent = temValor(e) ? `Anterior: ${num(Number(e))}` : '';
    });
    produtos.forEach(p => {
        const r = reguaDe(p);
        const el = $(`${p}-ant`);
        if (el) el.textContent = temValor(r) ? `Anterior: ${num(Number(r))}` : '';
    });
    preencherIniciais();

    if (!info) {
        $('caixa-referencia').innerHTML = '<p class="vazio-lista">Nenhum registro anterior para este posto.</p>';
        $('caixa-ref-data').textContent = 'Sem registros';
        return;
    }
    $('caixa-ref-data').textContent = info.dataFormatada || info.dataEncerrantes || 'Registrado';

    const tanques = getProdutosPermitidos(posto).map(p => {
        const r = reguaDe(p);
        return `<div class="ref-linha"><span>${rotulosProdutos[p]}</span><strong>${temValor(r) ? num(Number(r)) + ' ' + unidade(p) : '–'}</strong></div>`;
    }).join('');
    const bicos = info.encerrantes
        ? (bicosPostos[posto] || []).map(b => {
            const e = info.encerrantes[b.id];
            return `<div class="ref-linha"><span>Bico ${b.id} · ${esc(b.produto)}</span><strong>${temValor(e) ? num(Number(e)) : '–'}</strong></div>`;
        }).join('')
        : '<p class="texto-suave">Sem encerrantes salvos.</p>';

    $('caixa-referencia').innerHTML = `
        <div class="ref-bloco"><h4>Estoque final anterior</h4>${tanques}</div>
        <div class="ref-bloco"><h4>Encerrantes anteriores</h4><div class="ref-rolagem">${bicos}</div></div>`;
}

// ---------- Último fechamento e correção ----------
const litrosDe = (reg) => Object.entries(reg?.valores || {}).reduce((s, [p, v]) => p === 'arla_b' ? s : s + (Number(v?.vendido) || 0), 0);

async function carregarUltimoFechamento() {
    const caixa = $('ultimo-fechamento');
    try {
        const fim = Date.now(), inicio = fim - 7 * 86400000;   // últimos 7 dias
        const hist = await buscarHistorico(estado.postoAtivo, inicio, fim);
        const { validos } = analisarHistorico(hist);
        validos.sort((a, b) => a.ts - b.ts);
        const ultimo = validos.at(-1) || null;
        ultimoFechamento = ultimo && Number(ultimo.ts) >= fim - 30 * 3600 * 1000 ? ultimo : null;
        if (ultimoFechamento?.reg?.substitui) {   // fechamento anterior ao que foi corrigido
            const ant = validos.filter(v => Number(v.ts) < Number(ultimoFechamento.reg.substitui)).at(-1);
            ultimoFechamento = { ...ultimoFechamento, anteriorTs: ant ? Number(ant.ts) : 0 };
        }   // editar: só das últimas 30 horas
        // régua de cada produto: último fechamento ou ajuste do administrador (o que for mais recente)
        reguaFechamento = {};
        [...validos, ...ajustesDoHistorico(hist)].sort((a, b) => a.ts - b.ts)
            .forEach(({ reg }) => Object.entries(reg.valores || {}).forEach(([p, v]) => { if (temValor(v?.regua)) reguaFechamento[p] = v.regua; }));
    } catch (e) {
        console.error(e);
        ultimoFechamento = null;
    }
    desenharUltimoFechamento();
    desenharReferencia();
    atualizarDescargas();
    caixa.classList.remove('oculto');
}

function desenharUltimoFechamento() {
    const caixa = $('ultimo-fechamento');
    if (correcao) { caixa.classList.add('oculto'); return; }
    caixa.classList.remove('oculto');
    if (!ultimoFechamento) {
        caixa.innerHTML = `<span class="ultimo-texto">${icone('relogio')} Nenhum fechamento enviado nas últimas horas.</span>`;
        return;
    }
    const { ts, reg, dia } = ultimoFechamento;
    caixa.innerHTML = `
        <span class="ultimo-texto">${icone('check')} Último fechamento: <b>${new Date(Number(ts)).toLocaleDateString('pt-BR').slice(0, 5)} às ${horaDe(ts)}</b> · vendas de ${dataBR(dia).slice(0, 5)} · ${num(litrosDe(reg))} L${reg.responsavelFechamento ? ' · ' + esc(reg.responsavelFechamento) : ''}${reg.evento === 'correcao' ? ' <span class="chip chip-azul">corrigido</span>' : ''}</span>
        <button type="button" class="botao botao-claro botao-mini" data-correcao="editar">${icone('lapis')} Editar último fechamento</button>`;
}

function iniciarCorrecao() {
    if (!ultimoFechamento) return;
    correcao = ultimoFechamento;
    limparPlanilha();
    travarDescargas(false);
    produtos.forEach(p => {
        const v = correcao.reg.valores?.[p] || {};
        $(`${p}-ini`).value = v.inicial ?? '';
        travarInicial($(`${p}-ini`), false);
        definirSaida(p, Number(v.saida) || 0);
        $(`${p}-des`).value = v.descarga ?? '';
        $(`${p}-ven`).value = v.vendido ?? '';
        $(`${p}-reg`).value = v.regua ?? '';
        calcularLinha(p);
    });
    $('responsavel-fechamento').value = correcao.reg.responsavelFechamento || '';
    prepararTurno(Number(correcao.reg.turno) || null, Number(correcao.ts));
    atualizarDescargas();
    prepararDiaVendas(correcao.dia);
    $('modo-correcao').innerHTML = `
        <div class="correcao-texto">${icone('lapis')}<div><b>Corrigindo o fechamento das ${horaDe(correcao.ts)}</b>
        <span>Os valores enviados foram carregados abaixo. Corrija o que estiver errado e salve: o fechamento anterior será substituído e não soma de novo nas vendas do dia.</span></div></div>
        <button type="button" class="botao botao-claro botao-mini" data-correcao="cancelar">Cancelar correção</button>`;
    $('modo-correcao').classList.remove('oculto');
    $('botao-fechamento').innerHTML = TEXTO_BOTAO_CORRECAO;
    desenharUltimoFechamento();
    abrirSecao('caixa-fechamento');
    $('modo-correcao').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function cancelarCorrecao() {
    correcao = null;
    limparPlanilha();
    $('modo-correcao').classList.add('oculto');
    $('botao-fechamento').innerHTML = TEXTO_BOTAO;
    desenharUltimoFechamento();
}

// ---------- Salvar ----------
async function salvarEncerrantes(e) {
    e.preventDefault();
    const enc = {};
    (bicosPostos[estado.postoAtivo] || []).forEach(b => enc[b.id] = $(`bico-${b.id}`).value);
    await comEspera(e.submitter, async () => {
        try {
            await salvarPosto({ dataEncerrantes: agoraFormatado(), encerrantes: enc }, 'encerrantes');
            registrarLog('encerrantes', `Salvou as leituras dos encerrantes (${Object.values(enc).filter(v => v !== '').length} bicos preenchidos)`);
            aviso('Leituras dos encerrantes salvas!');
            $('form-encerrantes').reset();
        } catch (err) {
            aviso('Não foi salvo: ' + err.message, 'erro');
        }
    });
}

async function salvarPlanilha(e) {
    e.preventDefault();
    const posto = estado.postoAtivo;
    const corrigindo = correcao;
    const responsavel = $('responsavel-fechamento').value.trim().replace(/\s+/g, ' ');
    if (!responsavel) { aviso('Digite o nome de quem está fazendo o fechamento.', 'erro'); $('responsavel-fechamento').focus(); return; }
    // Régua obrigatória em todo combustível; ARLA (manual) só pede confirmação
    const semRegua = produtos.filter(p => $(`${p}-reg`) && $(`${p}-reg`).value.trim() === '');
    const combSemRegua = semRegua.filter(p => !ehManual(p));
    if (combSemRegua.length) {
        aviso(`Falta a régua de ${combSemRegua.map(p => rotulosProdutos[p]).join(', ')}. Meça e preencha a régua de todos os tanques antes de salvar.`, 'erro');
        $(`${combSemRegua[0]}-reg`).focus();
        return;
    }
    // Valores impossíveis travam o fechamento (erro de digitação, vírgula no lugar errado, régua no campo da venda…)
    const cap = configPostos[estado.postoAtivo] || {};
    const impossivel = [];
    produtos.filter(p => !ehManual(p)).forEach(p => {
        const n = (t) => Number($(`${p}-${t}`)?.value) || 0;
        const tem = n('ini') + n('des') - saidaDe(p), ven = n('ven'), reg = n('reg'), nome = rotulosProdutos[p];
        if (ven < 0 || reg < 0) impossivel.push(`${nome}: valor negativo`);
        else if (cap[p] && reg > cap[p] * 1.05) impossivel.push(`${nome}: régua ${num(reg)} L, mas o tanque cabe ${num(cap[p])} L`);
        else if ($(`${p}-ini`)?.value !== '' && ven > Math.max(tem * 1.05, tem + 300)) impossivel.push(`${nome}: vendido ${num(ven)} L, mas o tanque só tinha ${num(tem)} L (inicial + descarga). Se chegou caminhão, a descarga da nota precisa ser registrada antes`);
    });
    if (impossivel.length) {
        await confirmar('Não dá para salvar assim', `Tem número impossível no fechamento:\n\n• ${impossivel.join('\n• ')}\n\nCorrija e salve de novo.`, 'Vou corrigir', true);
        return;
    }
    // Diferença grande pede confirmação
    const grandes = produtos.filter(p => !ehManual(p)).map(p => {
        const base = (Number($(`${p}-ini`)?.value) || 0) + (Number($(`${p}-des`)?.value) || 0);
        const dif = Number($(`${p}-dif`)?.dataset.valor) || 0;
        // sem estoque inicial (primeiro fechamento do produto) a diferença não quer dizer nada
        return { p, dif, grande: $(`${p}-ini`)?.value !== '' && Math.abs(dif) > Math.max(500, base * 0.05) };
    }).filter(x => x.grande);
    const arlaSemRegua = semRegua.filter(p => ehManual(p));
    const diaVendas = corrigindo ? corrigindo.dia : diaPadrao();   // calculado na hora de salvar
    prepararDiaVendas(corrigindo?.dia);
    const valores = {};
    let txt = corrigindo ? `✏️ *CORREÇÃO do fechamento das ${horaDe(corrigindo.ts)}*\n` : '';
    const turno = Number($('turno-fechamento').value) || null;
    txt += `📊 *FECHAMENTO - 2B*\n🏢 Posto: ${posto}\n🕒 Horário: ${new Date().toLocaleString('pt-BR')}\n${turno ? `🔄 ${nomeTurno(turnosDo(posto).find(t => t.n === turno) || turnosDo(posto)[0])}\n` : ''}📅 Vendas do dia: ${dataBR(diaVendas)}\n👤 Responsável: ${responsavel}\n\n`;

    produtos.forEach(p => {
        const s = (t) => $(`${p}-${t}`).value;
        const [iStr, dStr, vStr, rStr] = [s('ini'), s('des'), s('ven'), s('reg')];
        const sai = saidaDe(p);
        valores[p] = { regua: rStr, vendido: vStr, inicial: iStr, descarga: dStr, ...(sai > 0 ? { saida: String(sai) } : {}) };
        const i = Number(iStr) || 0, d = Number(dStr) || 0, v = Number(vStr) || 0, r = Number(rStr) || 0;
        const dif = Number($(`${p}-dif`).dataset.valor) || 0;
        if (i > 0 || d > 0 || v > 0 || rStr !== "") {
            const u = unidade(p);
            txt += `⛽ *${rotulosProdutos[p]}*\nInicial: ${i} ${u} | Descarga: ${d} ${u}${sai > 0 ? ` | Saída (empréstimo): ${sai} ${u}` : ''}\nVendido: ${v} ${u} | Régua: ${r} ${u}\n*Diferença:* ${dif < 0 ? '🔴' : '🟢'} ${dif} ${u}\n\n`;
        }
    });

    let txtEnc = `🔢 *ENCERRANTES DOS BICOS*\n`, temEnc = false;
    (bicosPostos[posto] || []).forEach(b => {
        let val = ($(`bico-${b.id}`)?.value || '').trim();
        if (val === '' && estado.dados[posto]?.encerrantes) val = estado.dados[posto].encerrantes[b.id] || '';
        if (val !== '') { temEnc = true; txtEnc += `Bico ${b.id}: ${val}\n`; }
    });
    if (temEnc) txt += txtEnc + '\n';
    const { litros, balde } = totais();
    txt += `💧 *TOTAL VENDIDO (LITROS):* ${num(litros)} L`;
    if (balde) txt += `\n🪣 *ARLA BALDE:* ${num(balde)} un`;

    // Copia primeiro: o navegador só deixa copiar logo após o clique
    let copiou = false;
    try { await navigator.clipboard.writeText(txt); copiou = true; } catch (err) { /* sem permissão */ }

    if (grandes.length && !(await confirmar('Diferença grande', `${grandes.map(x => `${rotulosProdutos[x.p]}: ${x.dif > 0 ? 'sobra' : 'falta'} de ${num(Math.abs(x.dif))} L`).join('\n')}\n\nConfira a régua, o vendido (encerrantes) e se toda descarga de nota foi registrada. Uma vírgula ou um número a mais estraga a evolução do estoque do mês inteiro.`, 'Está certo, salvar', true))) return;
    if (arlaSemRegua.length && !(await confirmar('ARLA sem régua', `${arlaSemRegua.map(p => rotulosProdutos[p]).join(' e ')} sem régua (estoque final). Salvar mesmo assim?`, 'Salvar mesmo assim'))) return;

    await comEspera(e.submitter, async () => {
        try {
            const extras = corrigindo ? { substitui: String(corrigindo.ts), ...(corrigindo.reg.dataFormatada ? { substituiData: corrigindo.reg.dataFormatada } : {}) } : {};
            await salvarPosto({ dataFormatada: agoraFormatado(), tipoEnvio: "Fechamento de Turno", valores, responsavelFechamento: responsavel, diaVendas, ...(turno ? { turno } : {}) }, corrigindo ? 'correcao' : 'fechamento', extras);
            if (corrigindo) registrarLog('correcao', `Corrigiu o fechamento das ${horaDe(corrigindo.ts)}: era ${num(litrosDe(corrigindo.reg))} L, ficou ${num(litros)} L. Responsável: ${responsavel}`);
            else registrarLog('fechamento', `Fechamento de turno: ${num(litros)} L vendidos${balde ? ` + ${num(balde)} un de ARLA balde` : ''} (vendas de ${dataBR(diaVendas)}). Responsável: ${responsavel}`);
        } catch (err) {
            aviso('A planilha NÃO foi salva: ' + err.message + '\nNão apague os dados e tente de novo.', 'erro');
            return;
        }
        const msg = corrigindo ? 'Correção salva! O fechamento anterior foi substituído.' : 'Fechamento salvo!';
        aviso(copiou ? `${msg} O texto foi copiado, é só colar no WhatsApp.` : `${msg} Mas não deu para copiar o texto.`, copiou ? 'ok' : 'info');
        cancelarCorrecao();
        carregarUltimoFechamento();
    });
}
