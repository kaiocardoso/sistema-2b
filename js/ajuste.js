// Ajuste de estoque pelo administrador: corrige a régua de um ou mais produtos.
// O próximo fechamento do caixa começa deste valor; fica no histórico com o motivo.
import { rotulosProdutos, getProdutosPermitidos, unidade } from "./config.js";
import { estado, ajustarEstoque, registrarLog } from "./dados.js";
import { $, esc, num, temValor, agoraFormatado, aviso, comEspera } from "./util.js";
import { icone } from "./icones.js";

export function abrirAjuste(posto) {
    if (estado.perfil?.papel !== 'admin') return;
    const info = estado.dados[posto] || {};
    const prods = getProdutosPermitidos(posto);
    const fundo = document.createElement('div');
    fundo.className = 'janela-fundo';
    fundo.innerHTML = `<div class="janela janela-carga janela-ajuste" role="dialog" aria-modal="true">
        <div class="janela-topo"><div><p class="saudacao-dia">Ajustar estoque</p><h2>${esc(posto)}</h2></div>
            <button type="button" class="botao-fechar" data-r="fechar" aria-label="Fechar">&times;</button></div>
        <p class="dica">Preencha só o produto que vai corrigir. O próximo fechamento do caixa começa deste valor, e a evolução do estoque recomeça a conta daqui (a diferença até agora fica registrada como ajuste). Fica no histórico e no registro de atividades.</p>
        <form id="form-ajuste">
            <div class="ajuste-linhas">${prods.map(p => {
                const r = info.valores?.[p]?.regua;
                return `<div class="ajuste-linha"><label class="rotulo" for="aj-${p}">${rotulosProdutos[p]} <small>atual: ${temValor(r) ? num(Number(r)) + ' ' + unidade(p) : 'sem leitura'}</small></label>
                    <input type="number" min="0" step="any" inputmode="decimal" id="aj-${p}" class="campo" data-aj="${p}" placeholder="Novo valor"></div>`;
            }).join('')}</div>
            <div><label class="rotulo" for="aj-motivo">Motivo</label><input id="aj-motivo" class="campo" maxlength="300" placeholder="Ex.: ARLA conferido no tanque, régua estava errada" required></div>
            <div class="acoes">
                <button type="button" class="botao botao-claro" data-r="fechar">Voltar</button>
                <button type="submit" class="botao botao-primario">${icone('check')} Salvar ajuste</button>
            </div>
        </form></div>`;
    document.body.appendChild(fundo);
    const fechar = () => fundo.remove();
    fundo.addEventListener('click', (e) => { if (e.target === fundo || e.target.closest('[data-r="fechar"]')) fechar(); });
    $('form-ajuste').onsubmit = async (e) => {
        e.preventDefault();
        const novos = {};
        fundo.querySelectorAll('[data-aj]').forEach(i => { if (i.value.trim() !== '') novos[i.dataset.aj] = Math.max(0, Number(i.value)); });
        if (!Object.keys(novos).length) return aviso('Informe o novo valor de pelo menos um produto.', 'erro');
        const motivo = $('aj-motivo').value.trim();
        if (motivo.length < 3) return aviso('Escreva o motivo do ajuste.', 'erro');
        const resumo = Object.entries(novos).map(([p, v]) => {
            const r = info.valores?.[p]?.regua;
            return `${rotulosProdutos[p]}: ${temValor(r) ? num(Number(r)) : '–'} → ${num(v)} ${unidade(p)}`;
        }).join(', ');
        await comEspera(e.submitter, async () => {
            try {
                await ajustarEstoque(posto, novos, motivo, agoraFormatado());
                registrarLog('ajuste_estoque', `Ajustou o estoque de ${posto}: ${resumo}. Motivo: ${motivo}`, { posto });
                aviso('Estoque ajustado!');
                fechar();
            } catch (err) { console.error(err); aviso('Não foi salvo: ' + err.message, 'erro'); }
        });
    };
}
