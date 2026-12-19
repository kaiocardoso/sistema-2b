// Fechamentos de turno de cada posto, para o administrador ver e corrigir.
import { configPostos, rotulosProdutos, getProdutosPermitidos, unidade } from "./config.js";
import { estado, buscarHistorico, analisarHistorico, anularLancamento, corrigirFechamentoAdmin, registrarLog, postosVisiveis } from "./dados.js";
import { $, esc, num, temValor, hojeISO, somarDias, dataBR, diaDaSemana, limitesDoDia, aviso, comEspera, confirmar, pedirTexto } from "./util.js";
import { icone } from "./icones.js";

const hora = (ts) => new Date(Number(ts)).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const n = (v) => Number(v) || 0;
let lista = [], posto = '', dia = '', editando = null;

export function iniciarFechamentosAdm() {
    if (estado.perfil?.papel !== 'admin') return;
    $('secao-fechamentos').classList.remove('oculto');
    const opcoes = () => { const v = $('fech-posto').value; $('fech-posto').innerHTML = postosVisiveis().map(p => `<option>${esc(p)}</option>`).join(''); if (postosVisiveis().includes(v)) $('fech-posto').value = v; };
    opcoes();
    window.addEventListener('postos2b:filtro', () => { const antes = $('fech-posto').value; opcoes(); if ($('fech-posto').value !== antes) carregar(); });
    $('fech-dia').value = hojeISO();
    $('fech-posto').onchange = carregar;
    $('fech-dia').onchange = carregar;
    $('fech-lista').onclick = clique;
    carregar();
}

async function carregar() {
    posto = $('fech-posto').value; dia = $('fech-dia').value || hojeISO(); editando = null;
    $('fech-lista').innerHTML = '<div class="esqueleto"></div><div class="esqueleto"></div>';
    try {
        const [ini] = limitesDoDia(dia), [, fim] = limitesDoDia(somarDias(dia, 2));
        const hist = await buscarHistorico(posto, ini, Math.min(fim, Date.now() + 60000));
        lista = analisarHistorico(hist, dia).validos.sort((a, b) => a.ts - b.ts);
    } catch (e) { console.error(e); $('fech-lista').innerHTML = '<div class="vazio-lista">Não foi possível carregar.</div>'; return; }
    desenhar();
}

function desenhar() {
    const total = lista.reduce((s, f) => s + litros(f.reg), 0);
    $('fech-resumo').textContent = lista.length ? `${lista.length} fechamento${lista.length > 1 ? 's' : ''} · ${num(total)} L vendidos em ${diaDaSemana(dia, false)}, ${dataBR(dia)}` : '';
    $('fech-lista').innerHTML = lista.map((f, i) => cartao(f, i)).join('') || `<div class="vazio-lista">Nenhum fechamento de ${esc(posto)} com vendas de ${dataBR(dia)}.</div>`;
}

const litros = (reg) => Object.entries(reg?.valores || {}).reduce((s, [p, v]) => p === 'arla_b' ? s : s + n(v?.vendido), 0);

function cartao(f, i) {
    const { ts, reg } = f;
    const ed = editando === String(ts);
    const prods = getProdutosPermitidos(posto).filter(p => ed || reg.valores?.[p]);
    const cel = (p, campo) => {
        const v = reg.valores?.[p]?.[campo];
        return ed ? `<td><input type="number" step="any" inputmode="decimal" class="campo campo-mini" data-fe="${p}" data-campo="${campo}" value="${temValor(v) ? esc(v) : ''}"></td>` : `<td>${temValor(v) ? num(n(v)) : '–'}</td>`;
    };
    const linhas = prods.map(p => {
        const v = reg.valores?.[p] || {};
        const fin = n(v.inicial) + n(v.descarga) - n(v.vendido) - n(v.saida), dif = n(v.regua) - fin;
        return `<tr data-saida-p="${p}" data-saida="${n(v.saida)}"><td><b>${rotulosProdutos[p]}</b><small>${unidade(p)}</small>${n(v.saida) ? `<small class="saida-emp">− ${num(n(v.saida))} saiu por empréstimo</small>` : ''}</td>${cel(p, 'inicial')}${cel(p, 'descarga')}${cel(p, 'vendido')}
            <td class="fe-calc" data-fin="${p}">${num(fin)}</td>${cel(p, 'regua')}<td class="fe-calc ${dif < 0 ? 'negativo' : dif > 0 ? 'positivo' : ''}" data-dif="${p}">${num(dif)}</td></tr>`;
    }).join('');
    return `<article class="fech-card ${ed ? 'editando' : ''}">
        <header class="oc-topo">
            <div class="oc-chips">
                <span class="chip chip-cinza">${icone('relogio')} ${new Date(Number(ts)).toLocaleDateString('pt-BR').slice(0, 5)} às ${hora(ts)}</span>
                ${reg.turno ? `<span class="chip chip-azul">Turno ${reg.turno}</span>` : ''}
                ${reg.evento === 'correcao' ? `<span class="chip chip-amarelo">corrigido${reg.corrigidoPorAdmin ? ' pelo administrador' : ''}</span>` : ''}
            </div>
            <b>${num(litros(reg))} L</b>
        </header>
        <p class="fech-quem">${icone('usuario')} ${esc(reg.responsavelFechamento || reg.enviadoPorNome || '–')}${reg.motivoCorrecao ? ` · <i>correção: ${esc(reg.motivoCorrecao)}</i>` : ''}</p>
        <div class="tabela-rolagem"><table class="tabela-estoque tabela-fech">
            <thead><tr><th>Produto</th><th>Inicial</th><th>Descarga</th><th>Vendido</th><th>Est. final</th><th>Régua</th><th>Diferença</th></tr></thead>
            <tbody>${linhas}</tbody></table></div>
        ${ed ? `<div class="fech-editar"><input id="fech-motivo" class="campo" maxlength="300" placeholder="Motivo da correção (ex.: vendido digitado errado)">
            <div class="acoes"><button type="button" class="botao botao-claro" data-fech="cancelar">Cancelar</button>
            <button type="button" class="botao botao-sucesso" data-fech="salvar" data-ts="${ts}">${icone('check')} Salvar correção</button></div></div>`
        : `<footer class="oc-rodape"><span></span><span class="oc-acoes">
            <button type="button" class="botao botao-claro botao-mini" data-fech="editar" data-ts="${ts}">${icone('lapis')} Editar</button>
            <button type="button" class="botao botao-perigo botao-mini" data-fech="excluir" data-ts="${ts}">Excluir</button></span></footer>`}
    </article>`;
}

// recalcula estoque final e diferença enquanto edita
document.addEventListener('input', (e) => {
    const el = e.target.closest('[data-fe]');
    if (!el) return;
    const p = el.dataset.fe, card = el.closest('.fech-card'), val = (c) => n(card.querySelector(`[data-fe="${p}"][data-campo="${c}"]`)?.value);
    const fin = val('inicial') + val('descarga') - val('vendido') - n(el.closest('tr')?.dataset.saida), dif = val('regua') - fin;
    card.querySelector(`[data-fin="${p}"]`).textContent = num(fin);
    const d = card.querySelector(`[data-dif="${p}"]`); d.textContent = num(dif); d.className = 'fe-calc ' + (dif < 0 ? 'negativo' : dif > 0 ? 'positivo' : '');
});

async function clique(e) {
    const b = e.target.closest('[data-fech]');
    if (!b) return;
    const acao = b.dataset.fech, f = lista.find(x => String(x.ts) === b.dataset.ts);
    if (acao === 'cancelar') { editando = null; return desenhar(); }
    if (acao === 'editar') { editando = String(f.ts); return desenhar(); }
    const quando = f ? `${new Date(Number(f.ts)).toLocaleDateString('pt-BR')} às ${hora(f.ts)}` : '';
    if (acao === 'excluir') {
        if (!await confirmar('Excluir fechamento', `${posto}: fechamento de ${quando} (${num(litros(f.reg))} L). Ele deixa de contar nas vendas e no estoque.`, 'Excluir', true)) return;
        const motivo = await pedirTexto('Motivo', 'Por que este fechamento está sendo excluído?', 'Ex.: lançado em duplicidade');
        if (motivo === null) return;
        if (!motivo) return aviso('Escreva o motivo.', 'erro');
        return comEspera(b, async () => {
            try {
                await anularLancamento(posto, String(f.ts), f.reg, motivo);
                registrarLog('lancamento_anulado', `Excluiu o fechamento de ${posto} de ${quando} (${num(litros(f.reg))} L). Motivo: ${motivo}`);
                aviso('Fechamento excluído.'); carregar();
            } catch (err) { console.error(err); aviso('Não foi possível excluir: ' + err.message, 'erro'); }
        });
    }
    if (acao === 'salvar') {
        const card = b.closest('.fech-card');
        const motivo = card.querySelector('#fech-motivo').value.trim();
        if (motivo.length < 3) return aviso('Escreva o motivo da correção.', 'erro');
        const valores = {};
        card.querySelectorAll('[data-fe]').forEach(i => { (valores[i.dataset.fe] ||= {})[i.dataset.campo] = i.value.trim(); });
        // produtos totalmente vazios ficam de fora
        Object.keys(valores).forEach(p => { if (Object.values(valores[p]).every(v => v === '')) delete valores[p]; });
        // a saída por empréstimo não é digitada aqui: continua a do fechamento
        Object.keys(valores).forEach(p => { const sai = f.reg.valores?.[p]?.saida; if (temValor(sai)) valores[p].saida = sai; });
        const mudou = Object.entries(valores).filter(([p, v]) => ['inicial', 'descarga', 'vendido', 'regua'].some(c => String(f.reg.valores?.[p]?.[c] ?? '') !== v[c])).map(([p]) => rotulosProdutos[p]);
        if (!mudou.length) return aviso('Nada foi alterado.', 'erro');
        await comEspera(b, async () => {
            try {
                await corrigirFechamentoAdmin(posto, String(f.ts), f.reg, f.dia, valores, motivo);
                registrarLog('correcao', `Corrigiu o fechamento de ${posto} de ${quando} (${mudou.join(', ')}). Motivo: ${motivo}`);
                aviso('Fechamento corrigido.'); carregar();
            } catch (err) { console.error(err); aviso('Não foi salvo: ' + err.message, 'erro'); }
        });
    }
}
