// Tela do gerente de posto
import { configPostos, rotulosProdutos, getProdutosPermitidos, bicosPostos } from "./config.js";
import { carregarTreinoGerente } from "./treino-adm.js";
import { estado, salvarPosto, escutarDados, escutarEmprestimos, registrarLog } from "./dados.js";
import { cardPosto } from "./cards.js";
import { montarFormEmprestimo, desenharEmprestimosGerente } from "./emprestimos.js";
import { $, num, temValor, agoraFormatado, aviso, comEspera, esc } from "./util.js";
import { abrirAfericoesGerente } from "./afericoes.js";
import { abrirManutencaoGerente } from "./manutencao.js";
import { carregarCargasGerente } from "./cargas.js";

export function abrirGerente() {
    const posto = estado.postoAtivo;
    $('tela-gerente').classList.remove('oculto');
    $('gerente-titulo').textContent = posto;
    carregarTreinoGerente();

    const produtos = getProdutosPermitidos(posto);
    $('campos-rapidos').innerHTML = produtos.map(p => {
        const max = configPostos[posto][p];
        const info = p === 'arla_b' ? 'unidades' : (max ? `máx. ${num(max)} L` : 'litros');
        return `<div class="campo-grupo"><label class="rotulo" for="rapido-${p}">${rotulosProdutos[p]} <small>${info}</small></label>
            <input type="number" inputmode="decimal" step="any" id="rapido-${p}" class="campo" placeholder="Volume atual">
            <small class="dica" id="rapido-${p}-ant"></small></div>`;
    }).join('');

    $('form-rapido').onsubmit = async (e) => {
        e.preventDefault();
        const valores = {};
        produtos.forEach(p => { valores[p] = { regua: $(`rapido-${p}`).value }; });
        await comEspera(e.submitter, async () => {
            try {
                await salvarPosto({ dataFormatada: agoraFormatado(), tipoEnvio: `Atualização Gerente (${posto})`, valores }, 'atualizacao');
                registrarLog('atualizacao_estoque', 'Atualização rápida de estoque: ' + (produtos.filter(p => valores[p].regua !== '').map(p => `${rotulosProdutos[p]} ${num(Number(valores[p].regua))}`).join(', ') || 'sem valores'));
                aviso('Atualização de estoque salva!');
                $('form-rapido').reset();
            } catch (err) { aviso('Não foi salvo: ' + err.message, 'erro'); }
        });
    };

    // ----- Corrigir encerrantes: vem preenchido com a última leitura; só muda o que estiver errado -----
    const bicos = bicosPostos[posto] || [];
    $('campos-enc-gerente').innerHTML = bicos.map(b => `<div class="campo-grupo">
        <label class="rotulo" for="encg-${b.id}"><span class="bico-numero">${b.id}</span> ${esc(b.produto)}</label>
        <input type="number" inputmode="decimal" step="any" id="encg-${b.id}" class="campo" placeholder="Leitura">
        <small class="dica" id="encg-${b.id}-ant"></small></div>`).join('') || '<p class="texto-suave">Este posto não tem bicos cadastrados.</p>';
    let encMexido = false;
    $('campos-enc-gerente').oninput = () => { encMexido = true; };
    const preencherEnc = (forcar = false) => {
        const enc = estado.dados[posto]?.encerrantes || {};
        bicos.forEach(b => {
            const el = $(`encg-${b.id}`), ant = $(`encg-${b.id}-ant`);
            if (!el) return;
            if (forcar || !encMexido) { el.value = enc[b.id] ?? ''; el.classList.remove('mudou'); }
            if (ant) ant.textContent = temValor(enc[b.id]) ? `Salvo: ${num(Number(enc[b.id]))}` : 'Sem leitura salva';
        });
        $('gerente-enc-data').textContent = estado.dados[posto]?.dataEncerrantes ? 'Última: ' + String(estado.dados[posto].dataEncerrantes).replace(' às ', ' ') : '';
    };
    $('campos-enc-gerente').addEventListener('input', (e) => {
        const b = e.target.id?.replace('encg-', ''), enc = estado.dados[posto]?.encerrantes || {};
        e.target.classList.toggle('mudou', String(e.target.value) !== String(enc[b] ?? ''));
    });
    $('form-enc-gerente').onsubmit = async (e) => {
        e.preventDefault();
        const antigo = estado.dados[posto]?.encerrantes || {};
        const enc = {}, mudancas = [];
        bicos.forEach(b => {
            const v = $(`encg-${b.id}`).value.trim();
            enc[b.id] = v;
            if (String(v) !== String(antigo[b.id] ?? '')) mudancas.push(`bico ${b.id}: ${temValor(antigo[b.id]) ? num(Number(antigo[b.id])) : 'vazio'} → ${v === '' ? 'vazio' : num(Number(v))}`);
        });
        if (!mudancas.length) return aviso('Nenhuma leitura foi alterada.', 'erro');
        const motivo = $('enc-gerente-motivo').value.trim();
        if (motivo.length < 3) return aviso('Escreva o motivo da correção.', 'erro');
        await comEspera(e.submitter, async () => {
            try {
                await salvarPosto({ dataEncerrantes: agoraFormatado(), encerrantes: enc }, 'encerrantes',
                    { correcaoEncerrantes: true, motivoCorrecao: motivo, encerrantesAntes: antigo });
                registrarLog('encerrantes', `Corrigiu encerrantes (${mudancas.join('; ')}). Motivo: ${motivo}`);
                aviso('Encerrantes corrigidos!');
                encMexido = false; $('enc-gerente-motivo').value = '';
                preencherEnc(true);
            } catch (err) { aviso('Não foi salvo: ' + err.message, 'erro'); }
        });
    };

    montarFormEmprestimo('form-emprestimo-gerente');
    estado.aoMudarDados = () => {
        const info = estado.dados[posto];
        $('gerente-card').innerHTML = cardPosto(posto, info, { comEncerrantesAbertos: true });
        produtos.forEach(p => {
            const r = info?.valores?.[p]?.regua, el = $(`rapido-${p}-ant`);
            if (el) el.textContent = temValor(r) ? `Atual: ${num(Number(r))}` : '';
        });
        preencherEnc();
    };
    estado.aoMudarEmprestimos = desenharEmprestimosGerente;
    estado.aoMudarDados();
    desenharEmprestimosGerente();
    escutarDados();
    escutarEmprestimos();
    abrirAfericoesGerente();
    abrirManutencaoGerente();
    carregarCargasGerente();
}
