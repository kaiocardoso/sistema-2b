// Janela do histórico (LMC e auditoria)
import { bicosPostos, rotulosProdutos, getProdutosPermitidos, unidade } from "./config.js";
import { estado, buscarHistorico, analisarHistorico, anularLancamento, registrarLog, postosVisiveis } from "./dados.js";
import { $, esc, num, temValor, hojeISO, limitesDoDia, aviso, comEspera, confirmar, pedirTexto } from "./util.js";

export function abrirHistorico(soMeuPosto) {
    const select = $('historico-posto');
    const postos = soMeuPosto ? [estado.postoAtivo] : postosVisiveis();
    select.innerHTML = postos.map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
    select.disabled = soMeuPosto;
    const data = $('historico-data');
    data.max = hojeISO(); data.value = hojeISO();
    select.onchange = carregar; data.onchange = carregar;
    $('janela-historico').classList.remove('oculto');
    carregar();
}

export function fecharHistorico() { $('janela-historico').classList.add('oculto'); }

const hora = (ts) => new Date(Number(ts)).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

async function carregar() {
    const posto = $('historico-posto').value, dia = $('historico-data').value;
    if (!posto || !dia) return;
    const lista = $('historico-lista');
    lista.innerHTML = '<div class="esqueleto"></div><div class="esqueleto"></div>';
    try {
        const [inicio, fim] = limitesDoDia(dia);
        const dados = await buscarHistorico(posto, inicio, fim);
        const analise = analisarHistorico(dados);
        const chaves = Object.keys(dados).filter(ts => /^[0-9]+$/.test(ts)).sort((a, b) => b - a);
        dadosAtuais = { posto, dados };
        lista.innerHTML = chaves.length
            ? chaves.map((ts, i) => registro(dados[ts], ts, posto, analise, i)).join('')
            : '<div class="vazio-lista">Nenhum registro neste dia.</div>';
    } catch (e) {
        console.error(e);
        lista.innerHTML = '<div class="vazio-lista">Erro ao buscar o histórico.</div>';
    }
}

// Etiqueta de cada registro: o que ele foi e se conta nas vendas
let dadosAtuais = null;
const ehAdmin = () => estado.perfil?.papel === 'admin';
const litros = (r) => Object.entries(r?.valores || {}).reduce((s, [p, v]) => p === 'arla_b' ? s : s + (Number(v?.vendido) || 0), 0);

function etiqueta(info, ts, analise) {
    if (info.evento === 'anulacao') return [`Anulação do lançamento das ${hora(info.anula)}`, 'chip-vermelho'];
    if (analise.anulados.has(ts)) return ['Anulado pelo administrador', 'chip-vermelho', true];
    if (analise.substituidos.has(ts)) return ['Substituído por correção', 'chip-cinza', true];
    const v = analise.validos.find(x => x.ts === ts);
    const dia = v ? ` · vendas de ${v.dia.split('-').reverse().join('/').slice(0, 5)}` : '';
    switch (info.evento) {
        case 'fechamento': return ['Fechamento de turno' + dia, 'chip-verde'];
        case 'correcao': return [`Correção do fechamento das ${hora(info.substitui)}` + dia, 'chip-azul'];
        case 'encerrantes': return [info.correcaoEncerrantes ? 'Encerrantes corrigidos pelo gerente' : 'Encerrantes', 'chip-amarelo'];
        case 'atualizacao': return ['Atualização do gerente', 'chip-amarelo'];
    }
    if (analise.idsValidos.has(ts)) return ['Fechamento de turno' + dia, 'chip-verde'];
    return [info.tipoEnvio || 'Envio', 'chip-cinza'];
}

// Nos fechamentos, mostra o nome digitado pelo caixa; nos outros, o login que enviou
const quemFez = (info) => ((info.evento === 'fechamento' || info.evento === 'correcao') && info.responsavelFechamento) ? info.responsavelFechamento : info.enviadoPorNome;

function registro(info, ts, posto, analise, i = 0) {
    const [texto, cor, riscado] = etiqueta(info, ts, analise);
    const tanques = getProdutosPermitidos(posto).map(p => {
        const v = info?.valores?.[p]?.regua;
        return `<div class="registro-linha"><span>${rotulosProdutos[p]}</span>${temValor(v) ? `<strong>${num(Number(v))} ${unidade(p)}</strong>` : '<span class="sem-info">–</span>'}</div>`;
    }).join('');
    const bicos = info?.encerrantes
        ? (bicosPostos[posto] || []).map(b => {
            const e = info.encerrantes[b.id];
            return `<div class="registro-linha"><span>Bico ${b.id}</span>${temValor(e) ? `<strong>${num(Number(e))}</strong>` : '<span class="sem-info">–</span>'}</div>`;
        }).join('')
        : '<p class="texto-suave">Sem encerrantes.</p>';
    if (info.evento === 'anulacao') {
        return `<div class="registro registro-anulacao entrar" style="--i:${Math.min(i, 8)}">
            <div class="registro-topo"><span>${new Date(Number(ts)).toLocaleTimeString('pt-BR')}${info.enviadoPorNome ? ' · ' + esc(info.enviadoPorNome) : ''}</span><span class="chip ${cor}">${esc(texto)}</span></div>
            <p class="texto-suave"><b>Motivo:</b> ${esc(info.motivo || '–')}</p>
        </div>`;
    }
    const podeAnular = ehAdmin() && !riscado && (analise.idsValidos.has(ts) || info.evento === 'atualizacao' || /Atualiza/.test(info.tipoEnvio || ''));
    return `<div class="registro ${riscado ? 'substituido' : ''} entrar" style="--i:${Math.min(i, 8)}">
        <div class="registro-topo"><span>${new Date(Number(ts)).toLocaleTimeString('pt-BR')}${quemFez(info) ? ' · ' + esc(quemFez(info)) : ''}</span><span class="chip ${cor}">${esc(texto)}</span></div>
        <div class="registro-corpo">
            <div><h4 class="titulo-tanques">Tanques</h4>${tanques}</div>
            <div><h4 class="titulo-encerrantes">Encerrantes</h4>${bicos}</div>
        </div>
        ${info.correcaoEncerrantes && info.motivoCorrecao ? `<p class="registro-motivo"><b>Motivo:</b> ${esc(info.motivoCorrecao)}</p>` : ''}
        ${podeAnular ? `<div class="registro-acoes"><button type="button" class="botao botao-texto" data-anular="${ts}">Excluir este lançamento</button></div>` : ''}
    </div>`;
}

// Botão "Anular este lançamento" (só administrador)
document.addEventListener('click', async (e) => {
    const botao = e.target.closest('[data-anular]');
    if (!botao || !ehAdmin() || !dadosAtuais) return;
    const ts = botao.dataset.anular, { posto, dados } = dadosAtuais, reg = dados[ts];
    if (!reg) return;
    const quando = `${new Date(Number(ts)).toLocaleDateString('pt-BR')} às ${hora(ts)}`;
    const resumo = litros(reg) ? `${num(litros(reg))} L` : 'atualização de estoque';
    if (!await confirmar('Anular lançamento', `${posto}: lançamento de ${quando} (${resumo}${reg.responsavelFechamento ? ', ' + reg.responsavelFechamento : ''}). Ele deixa de contar nas vendas e no estoque, mas continua no histórico, riscado.`, 'Continuar', true)) return;
    const motivo = await pedirTexto('Motivo da anulação', 'Escreva rapidamente por que este lançamento está sendo anulado.', 'Ex.: lançado no posto errado');
    if (motivo === null) return;
    if (!motivo) return aviso('Escreva o motivo da anulação.', 'erro');
    await comEspera(botao, async () => {
        try {
            await anularLancamento(posto, ts, reg, motivo);
            registrarLog('lancamento_anulado', `Anulou o lançamento de ${posto} de ${quando} (${resumo}). Motivo: ${motivo}`);
            aviso('Lançamento anulado.');
            carregar();
        } catch (err) { console.error(err); aviso('Não foi possível anular: ' + err.message, 'erro'); }
    });
});
