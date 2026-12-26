// Empréstimos de combustível entre postos (gestor e gerente)
import { configPostos, produtosEmprestimo } from "./config.js";
import { estado, postoVisivel, criarEmprestimo, confirmarChegada, aReceber, marcarRecebidosSemDescarga, chegadaPresumida, desfazerDevolucao, opostosDe, compensarEmprestimos, corrigirChegada, editarEmprestimo, atualizarDevolucao, excluirEmprestimo, responsavel, registrarLog } from "./dados.js";
import { $, esc, num, dataBR, hojeISO, aviso, comEspera, confirmar, pedirCampos, agoraLocal, janela } from "./util.js";
import { icone } from "./icones.js";

export function montarFormEmprestimo(idForm) {
    const form = $(idForm);
    const opcoesPostos = Object.keys(configPostos).map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
    form.innerHTML = `
        <div><label class="rotulo">Data e hora da saída</label><input type="datetime-local" name="saida" class="campo" required value="${agoraLocal()}" max="${agoraLocal()}"></div>
        <div><label class="rotulo">Quem emprestou (saiu de)</label><select name="origem" class="campo" required><option value="">Selecione...</option>${opcoesPostos}</select></div>
        <div><label class="rotulo">Quem recebeu (vai devolver)</label><select name="destino" class="campo" required><option value="">Selecione...</option>${opcoesPostos}</select></div>
        <div><label class="rotulo">Combustível</label><select name="produto" class="campo" required>${produtosEmprestimo.map(p => `<option>${p}</option>`).join('')}</select></div>
        <div><label class="rotulo">Litragem (L)</label><input type="number" inputmode="decimal" step="any" min="1" name="volume" class="campo" placeholder="Ex: 5000" required></div>
        <label class="caixa-marcar"><input type="checkbox" name="chegou"> Já chegou e foi descarregado no posto que recebeu</label>
        <div class="emp-chegada oculto">
            <div><label class="rotulo">Data e hora da chegada</label><input type="datetime-local" name="chegadaEm" class="campo" value="${agoraLocal()}" max="${agoraLocal()}"></div>
            <div><label class="rotulo">Quem conferiu a descarga</label><input type="text" name="conferente" class="campo" maxlength="60" placeholder="Nome de quem acompanhou"></div>
        </div>
        <small class="dica">A saída entra sozinha no fechamento de turno do posto que emprestou. A chegada entra no fechamento do posto que recebeu quando for confirmada.</small>
        <button type="submit" class="botao botao-primario">${icone('check')} Registrar</button>`;
    form.chegou.onchange = () => form.querySelector('.emp-chegada').classList.toggle('oculto', !form.chegou.checked);
    form.onsubmit = async (e) => {
        e.preventDefault();
        const f = new FormData(form);
        const saidaEm = String(f.get('saida') || '').slice(0, 16);
        if (saidaEm.length !== 16) return aviso('Informe a data e a hora da saída.', 'erro');
        const dados = { data: saidaEm.slice(0, 10), saidaEm, origem: f.get('origem'), destino: f.get('destino'), produto: f.get('produto'), volume: Number(f.get('volume')) };
        if (form.chegou.checked) {
            const ch = String(f.get('chegadaEm') || '').slice(0, 16), conf = String(f.get('conferente') || '').trim();
            if (ch.length !== 16) return aviso('Informe a data e a hora da chegada.', 'erro');
            if (ch < saidaEm) return aviso('A chegada não pode ser antes da saída.', 'erro');
            if (!conf) { form.conferente.focus(); return aviso('Informe quem conferiu a descarga.', 'erro'); }
            dados.chegada = { data: ch, conferente: conf };
        }
        if (dados.origem === dados.destino) return aviso('A origem e o destino não podem ser o mesmo posto.', 'erro');
        if (!estado.postos.includes(dados.origem) && !estado.postos.includes(dados.destino)) return aviso('Você só pode registrar empréstimos que envolvam o(s) seu(s) posto(s).', 'erro');
        if (!(dados.volume > 0)) return aviso('Informe uma litragem válida.', 'erro');
        await comEspera(e.submitter, async () => {
            try {
                await criarEmprestimo(dados);
                registrarLog('emprestimo_criado', `Registrou empréstimo: ${num(dados.volume)} L de ${dados.produto} saíram do ${dados.origem} para o ${dados.destino} em ${quandoBR(dados.saidaEm)}${dados.chegada ? `; chegou em ${quandoBR(dados.chegada.data)} (conferido por ${dados.chegada.conferente})` : ' (a receber)'}`);
                aviso(dados.chegada ? 'Empréstimo registrado!' : `Empréstimo registrado! Falta o ${dados.destino} confirmar a chegada.`);
                form.volume.value = ''; form.chegou.checked = false; form.conferente.value = ''; form.querySelector('.emp-chegada').classList.add('oculto');
                form.saida.value = agoraLocal(); form.saida.max = agoraLocal(); form.chegadaEm.value = agoraLocal(); form.chegadaEm.max = agoraLocal();
            } catch (err) { aviso('Erro: ' + err.message, 'erro'); }
        });
    };
}

const idsOrdenados = () => Object.keys(estado.emprestimos).filter(id => /^[0-9]+$/.test(id)).sort((a, b) => b - a);

const jaDesenhou = new Set();   // anima só na primeira vez

// Dia e hora da quitação: a última devolução registrada (empréstimos quitados antes de 18/11 não têm o horário)
const momentoQuitacao = (emp) => Math.max(0, ...Object.keys(emp.devolucoes || {}).map(Number).filter(Boolean));
function quitadoEm(emp) {
    const ts = momentoQuitacao(emp);
    if (!ts) return '<br><small class="emp-quitado">Dia da quitação não registrado</small>';
    const d = new Date(ts);
    return `<br><b class="emp-quitado">Quitado em ${d.toLocaleDateString('pt-BR')} às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</b>`;
}

const quandoBR = (s) => s ? `${s.slice(8, 10)}/${s.slice(5, 7)} às ${s.slice(11, 16)}` : '';
const podeNoPosto = (posto) => estado.perfil?.papel === 'admin' || estado.perfil?.todos === true || (estado.postos || []).includes(posto);

function linhaTrajeto(emp) {
    const saida = emp.saida?.data ? `Saiu do ${esc(emp.origem)} em ${quandoBR(emp.saida.data)}` : emp.semSaida ? `Restante de nota, foi direto para o ${esc(emp.destino)}` : `Saiu do ${esc(emp.origem)} e foi para o ${esc(emp.destino)}`;
    const chegada = emp.chegada?.data ? (emp.chegada.semDescarga ? ' · marcado como recebido pelo administrador (descarga lançada à mão no caixa)' : ` · chegou em ${quandoBR(emp.chegada.data)}${emp.chegada.conferente ? ` (conferido por ${esc(emp.chegada.conferente)})` : ''}`) : '';
    const comp = Object.values(emp.compensacoes || {}).reduce((t, l) => t + Number(l || 0), 0);
    return `<p class="emp-origem">${icone('troca')} ${saida}${chegada}</p>`
        + (comp ? `<p class="emp-origem">${icone('troca')} ${num(comp)} L acertados por compensação com outro empréstimo (sem combustível andar)</p>` : '')
        + (aReceber(emp) ? `<p class="emp-a-receber">${icone('relogio')} A caminho: falta o <b>${esc(emp.destino)}</b> confirmar que chegou e foi descarregado</p>` : '');
}

function cartaoEmprestimo(id, emp, acoes, i, animar) {
    const devolvido = Number(emp.devolvido) || 0;
    const volume = Number(emp.volume) || 0;
    const pct = volume > 0 ? Math.min(100, Math.round((devolvido / volume) * 100)) : 0;
    const pago = emp.status === 'pago';
    const auditoria = emp.atualizadoPor || emp.criadoPor || 'Sistema';
    return `<article class="emprestimo ${pago ? 'pago' : ''} ${animar ? 'entrar' : ''}" style="--i:${Math.min(i, 8)}">
        <div class="emp-cabeca">
            <span class="chip chip-azul">${esc(emp.produto)}</span>
            <span class="emp-data">${esc(dataBR(emp.data))}</span>
        </div>
        <p class="emp-frase">${pago
            ? `<b class="devedor">${esc(emp.destino)}</b> devolveu <b>${num(volume)} L</b> para <b class="credor">${esc(emp.origem)}</b>`
            : `<b class="devedor">${esc(emp.destino)}</b> deve <b>${num(volume - devolvido)} L</b> para <b class="credor">${esc(emp.origem)}</b>`}</p>
        ${linhaTrajeto(emp)}
        <div class="emp-progresso">
            <div class="barra"><div class="nivel-${pago ? 'ok' : 'azul'}" style="--pct:${pct}%"></div></div>
            <p>${pago ? `${icone('check')} Quitado · ${num(volume)} L devolvidos${quitadoEm(emp)}`
                      : `<strong>${num(devolvido)}</strong> de ${num(volume)} L devolvidos · <span class="falta">faltam ${num(volume - devolvido)} L</span>`}</p>
        </div>
        <div class="emp-rodape">
            <span class="emp-auditoria">${esc(auditoria)}</span>
            ${acoes ? `<div class="emp-acoes">${acoes}</div>` : ''}
        </div>
    </article>`;
}

const ehAdmin = () => estado.perfil?.papel === 'admin';
// ações de correção que só o administrador vê
const botoesAdmin = (id) => {
    if (!ehAdmin()) return '';
    const emp = estado.emprestimos[id];
    const b = [`<button type="button" class="botao botao-texto" data-emp-acao="editar" data-id="${id}">Editar</button>`];
    if ((emp.status || 'pendente') === 'pendente' && !aReceber(emp) && opostosDe(id).length) b.push(`<button type="button" class="botao botao-texto" data-emp-acao="compensar" data-id="${id}">Compensar</button>`);
    if (emp.chegada?.data && !emp.chegada.semDescarga) b.push(`<button type="button" class="botao botao-texto" data-emp-acao="hora" data-id="${id}">Corrigir hora da chegada</button>`);
    if (Object.keys(emp.devolucoes || {}).length) b.push(`<button type="button" class="botao botao-texto" data-emp-acao="desfazer" data-id="${id}">Desfazer devolução</button>`);
    return b.join('');
};

const botoesPendente = (id, podeExcluir) => {
    const emp = estado.emprestimos[id];
    const excluir = podeExcluir ? `<button type="button" class="botao botao-texto" data-emp-acao="excluir" data-id="${id}">Excluir</button>` : '';
    if (aReceber(emp)) return (podeNoPosto(emp.destino) ? `<button type="button" class="botao botao-sucesso botao-mini" data-emp-acao="chegou" data-id="${id}">${icone('check')} Confirmar chegada</button>` : '') + excluir + (podeExcluir ? botoesAdmin(id) : '');
    return `<button type="button" class="botao botao-claro botao-mini" data-emp-acao="parcial" data-id="${id}">Devolução parcial</button>
    <button type="button" class="botao botao-sucesso botao-mini" data-emp-acao="quitar" data-id="${id}">${icone('check')} Quitar</button>${excluir}${podeExcluir ? botoesAdmin(id) : ''}`;
};

const resumo = (el, n) => { el.textContent = n ? `${n} pendente${n > 1 ? 's' : ''}` : 'Nenhum pendente'; el.classList.toggle('chip-amarelo', n > 0); el.classList.toggle('chip-cinza', !n); };

export function desenharEmprestimosGestor() {
    const pend = [], pagos = [];
    const animar = !jaDesenhou.has('gestor');
    const ids = idsOrdenados().filter(id => postoVisivel(estado.emprestimos[id].origem) || postoVisivel(estado.emprestimos[id].destino));
    ids.forEach(id => {
        const emp = estado.emprestimos[id];
        if ((emp.status || 'pendente') === 'pendente') pend.push(cartaoEmprestimo(id, emp, botoesPendente(id, true), pend.length, animar));
    });
    // quitados: os mais recentemente quitados primeiro
    ids.filter(id => estado.emprestimos[id].status === 'pago')
        .sort((a, b) => (momentoQuitacao(estado.emprestimos[b]) - momentoQuitacao(estado.emprestimos[a])) || (b - a))
        .slice(0, 5).forEach(id => pagos.push(cartaoEmprestimo(id, estado.emprestimos[id], botoesAdmin(id), pagos.length, animar)));
    if (pend.length || pagos.length) jaDesenhou.add('gestor');
    const aCaminho = ids.filter(id => aReceber(estado.emprestimos[id]));
    const barra = $('gestor-marcar-recebidos');
    if (barra) {
        barra.classList.toggle('oculto', !aCaminho.length || estado.perfil?.papel !== 'admin');
        barra.querySelector('b').textContent = `${aCaminho.length} a caminho`;
    }
    $('gestor-pendentes').innerHTML = pend.join('') || '<div class="vazio-lista">Nenhum empréstimo pendente.</div>';
    $('gestor-pagos').innerHTML = pagos.join('') || '<div class="vazio-lista">Nenhum empréstimo quitado ainda.</div>';
    resumo($('gestor-emp-qtd'), pend.length);
}

export function desenharEmprestimosGerente() {
    const posto = estado.postoAtivo;
    const animar = !jaDesenhou.has('gerente');
    const ids = idsOrdenados().filter(id => { const e = estado.emprestimos[id]; return (e.origem === posto || e.destino === posto) && (e.status || 'pendente') === 'pendente'; });
    if (ids.length) jaDesenhou.add('gerente');
    $('gerente-pendentes').innerHTML = ids.map((id, i) => cartaoEmprestimo(id, estado.emprestimos[id], botoesPendente(id, false), i, animar)).join('')
        || '<div class="vazio-lista">Nenhum empréstimo pendente envolvendo o seu posto.</div>';
    resumo($('gerente-emp-qtd'), ids.length);
    // quitados em que o posto aparece (emprestou ou recebeu), os mais recentes primeiro
    const pagos = idsOrdenados().filter(id => { const e = estado.emprestimos[id]; return (e.origem === posto || e.destino === posto) && e.status === 'pago'; })
        .sort((a, b) => (momentoQuitacao(estado.emprestimos[b]) - momentoQuitacao(estado.emprestimos[a])) || (b - a)).slice(0, 10);
    $('gerente-pagos').innerHTML = pagos.map((id, i) => cartaoEmprestimo(id, estado.emprestimos[id], '', i, false)).join('')
        || '<div class="vazio-lista">Nenhum empréstimo quitado envolvendo o seu posto.</div>';
}

async function marcarTodosRecebidos(botao) {
    const ids = idsOrdenados().filter(id => aReceber(estado.emprestimos[id]) && (postoVisivel(estado.emprestimos[id].origem) || postoVisivel(estado.emprestimos[id].destino)));
    if (!ids.length) return;
    const agora = agoraLocal();
    const lista = ids.map(id => { const e = estado.emprestimos[id]; return `• ${num(e.volume)} L de ${e.produto}: ${e.origem} → ${e.destino} (${quandoBR(chegadaPresumida(e, agora))})`; }).join('\n');
    if (!await confirmar('Marcar como recebidos', `Estes ${ids.length} empréstimos passam a contar como recebidos, na data e hora mostradas. NÃO lança descarga nos fechamentos de turno (use quando o caixa já lançou a descarga à mão). Exclua antes os que estiverem em dobro.\n\n${lista}`, 'Marcar recebidos')) return;
    try {
        await comEspera(botao, () => marcarRecebidosSemDescarga(ids, agora));
        ids.forEach(id => { const e = estado.emprestimos[id]; registrarLog('emprestimo_chegada', `Marcou como recebido (sem lançar no fechamento): ${num(e.volume)} L de ${e.produto} do ${e.origem} no ${e.destino}`, { emprestimo: id }); });
        aviso(`${ids.length} empréstimo${ids.length > 1 ? 's' : ''} marcado${ids.length > 1 ? 's' : ''} como recebido${ids.length > 1 ? 's' : ''}. Os fechamentos não mudaram.`);
    } catch (err) {
        console.error(err);
        aviso(/permission/i.test(err.message) ? 'Sem permissão. Publique as regras novas do Firebase.' : 'Erro: ' + err.message, 'erro');
    }
}

// Administrador: editar um empréstimo (postos invertidos, produto, volume, datas)
function abrirEdicao(id) {
    const e = estado.emprestimos[id];
    const deNota = !!e.semSaida;
    const postos = Object.keys(configPostos);
    const opP = (sel) => postos.map(p => `<option value="${esc(p)}" ${p === sel ? 'selected' : ''}>${esc(p)}</option>`).join('');
    const opProd = produtosEmprestimo.map(p => `<option ${p === e.produto ? 'selected' : ''}>${esc(p)}</option>`).join('');
    const tranca = deNota ? 'disabled' : '';
    const fundo = janela(`
        <h3>Editar empréstimo</h3>
        <p class="texto-suave">${deNota ? 'Este empréstimo veio da descarga de uma nota: origem, produto e volume seguem a nota (para mudar, use "Desfazer última descarga" na nota). Destino e datas podem ser corrigidos.' : 'As entradas e saídas que ele lançou nos fechamentos são refeitas com os dados novos.'}</p>
        <form class="pedir-campos form-editar-emp">
            <div class="grade-2">
                <div><label class="rotulo">Saiu de (emprestou)</label><select class="campo" name="origem" ${tranca}>${opP(e.origem)}</select></div>
                <div><label class="rotulo">Foi para (recebeu)</label><select class="campo" name="destino">${opP(e.destino)}</select></div>
            </div>
            ${deNota ? '' : '<button type="button" class="botao botao-texto" data-inverter>⇄ Inverter postos</button>'}
            <div class="grade-2">
                <div><label class="rotulo">Produto</label><select class="campo" name="produto" ${tranca}>${opProd}</select></div>
                <div><label class="rotulo">Volume (L)</label><input type="number" class="campo" name="volume" min="1" step="1" value="${Number(e.volume)}" ${tranca}></div>
            </div>
            <div class="grade-2">
                <div><label class="rotulo">Data do empréstimo</label><input type="date" class="campo" name="data" value="${esc(e.data || '')}"></div>
                ${deNota ? '' : `<div><label class="rotulo">Saída (data e hora)</label><input type="datetime-local" class="campo" name="saida" value="${esc(e.saida?.data || '')}"></div>`}
            </div>
            <div><label class="rotulo">Chegada (data e hora)${e.chegada?.semDescarga ? ' · marcado como recebido sem lançar no fechamento' : ''}</label><input type="datetime-local" class="campo" name="chegada" value="${esc(e.chegada?.data || '')}"><small class="dica">Em branco: ainda não chegou.</small></div>
            <div class="acoes">
                <button type="button" class="botao botao-claro" data-r="cancelar">Cancelar</button>
                <button type="submit" class="botao botao-sucesso">Salvar</button>
            </div>
        </form>`, (ev, fechar) => {
            if (ev.target === ev.currentTarget || ev.target.closest('[data-r="cancelar"]')) fechar();
            if (ev.target.closest('[data-inverter]')) { const f = fundo.querySelector('form'), o = f.elements.origem.value; f.elements.origem.value = f.elements.destino.value; f.elements.destino.value = o; }
        });
    const form = fundo.querySelector('form');
    form.onsubmit = async (ev) => {
        ev.preventDefault();
        const f = form.elements;
        const n = { origem: f.origem.value, destino: f.destino.value, produto: f.produto.value, volume: Math.round(Number(f.volume.value)), data: f.data.value,
            saida: f.saida ? f.saida.value.slice(0, 16) : '', chegada: f.chegada.value.slice(0, 16) };
        if (n.origem === n.destino) return aviso('Os dois postos são iguais.', 'erro');
        if (!(n.volume > 0)) return aviso('Informe o volume.', 'erro');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(n.data)) return aviso('Informe a data do empréstimo.', 'erro');
        const antes = `${num(e.volume)} L de ${e.produto} do ${e.origem} para o ${e.destino}`;
        await comEspera(ev.submitter, async () => {
            try {
                const novo = await editarEmprestimo(id, n);
                registrarLog('emprestimo_editado', `Editou empréstimo: antes ${antes}; agora ${num(novo.volume)} L de ${novo.produto} do ${novo.origem} para o ${novo.destino}`, { emprestimo: id });
                fundo.classList.add('fechando'); setTimeout(() => fundo.remove(), 200);
                aviso('Empréstimo corrigido.');
            } catch (err) { console.error(err); aviso('Não foi salvo: ' + err.message, 'erro'); }
        });
    };
}

export function ativarAcoesEmprestimo() {
    document.addEventListener('click', (e) => { const b = e.target.closest('[data-emp-acao="editar"]'); if (b && estado.emprestimos[b.dataset.id]) abrirEdicao(b.dataset.id); });
    document.addEventListener('click', (e) => { const b = e.target.closest('#gestor-marcar-recebidos button'); if (b) marcarTodosRecebidos(b); });
    document.addEventListener('click', async (e) => {
        const botao = e.target.closest('[data-emp-acao]');
        if (!botao) return;
        const id = botao.dataset.id;
        const emp = estado.emprestimos[id];
        if (!emp) return;
        const volume = Number(emp.volume), devolvido = Number(emp.devolvido) || 0;
        try {
            const quandoValido = (q) => { const s = String(q || '').slice(0, 16); return s.length === 16 && s <= agoraLocal() ? s : null; };
            const msDe = (s) => new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13), +s.slice(14, 16)).getTime();
            if (botao.dataset.empAcao === 'chegou') {
                const r = await pedirCampos('Confirmar chegada', `${num(volume)} L de ${emp.produto} do ${emp.origem} chegaram e foram descarregados no ${emp.destino}?`, [
                    { nome: 'quando', rotulo: 'Data e hora da descarga', tipo: 'datetime-local', valor: agoraLocal(), obrigatorio: true },
                    { nome: 'conferente', rotulo: 'Quem conferiu', placeholder: 'Nome de quem acompanhou', obrigatorio: true }], 'Confirmar chegada');
                if (!r) return;
                const q = quandoValido(r.quando);
                if (!q) return aviso('Data e hora inválidas (não pode ser no futuro).', 'erro');
                if (emp.saida?.data && q < emp.saida.data) return aviso('A chegada não pode ser antes da saída.', 'erro');
                await comEspera(botao, () => confirmarChegada(id, q, r.conferente));
                registrarLog('emprestimo_chegada', `Confirmou a chegada de ${num(volume)} L de ${emp.produto} do ${emp.origem} no ${emp.destino} em ${quandoBR(q)} (conferido por ${r.conferente})`, { emprestimo: id });
                aviso('Chegada confirmada! A descarga entra no fechamento de turno.');
            } else if (botao.dataset.empAcao === 'parcial' || botao.dataset.empAcao === 'quitar') {
                const quitar = botao.dataset.empAcao === 'quitar';
                const campos = [
                    ...(quitar ? [] : [{ nome: 'litros', rotulo: `Litros devolvidos (faltam ${num(volume - devolvido)} L)`, tipo: 'number', obrigatorio: true }]),
                    { nome: 'quando', rotulo: `Data e hora em que chegou no ${emp.origem}`, tipo: 'datetime-local', valor: agoraLocal(), obrigatorio: true },
                    { nome: 'conferente', rotulo: 'Quem conferiu', placeholder: 'Nome de quem acompanhou', obrigatorio: true }];
                const r = await pedirCampos(quitar ? 'Quitar empréstimo' : 'Devolução parcial',
                    quitar ? `Os ${num(volume - devolvido)} L de ${emp.produto} que faltavam voltaram do ${emp.destino} para o ${emp.origem}?` : `Quantos litros de ${emp.produto} voltaram do ${emp.destino} para o ${emp.origem}?`, campos, quitar ? 'Quitar' : 'Registrar');
                if (!r) return;
                const q = quandoValido(r.quando);
                if (!q) return aviso('Data e hora inválidas (não pode ser no futuro).', 'erro');
                const litros = quitar ? volume - devolvido : Number(String(r.litros).replace(',', '.'));
                if (!(litros > 0)) return aviso('Valor inválido.', 'erro');
                const novo = Math.min(devolvido + litros, volume);
                await comEspera(botao, () => atualizarDevolucao(id, novo, `${quitar ? 'Quitado' : `Devol. parcial de ${num(litros)}L`} por ${responsavel()} · conferido por ${r.conferente}`.slice(0, 200), msDe(q)));
                if (quitar) registrarLog('emprestimo_quitado', `Quitou empréstimo: ${emp.destino} devolveu ${num(litros)} L de ${emp.produto} para ${emp.origem} em ${quandoBR(q)} (conferido por ${r.conferente}; empréstimo de ${dataBR(emp.data)})`, { emprestimo: id });
                else registrarLog('emprestimo_devolucao', `Devolução parcial de ${num(litros)} L de ${emp.produto}: ${emp.destino} devolveu para ${emp.origem} em ${quandoBR(q)} (conferido por ${r.conferente}). Faltavam ${num(volume - devolvido)} L, agora faltam ${num(volume - novo)} L`, { emprestimo: id });
                aviso(quitar ? 'Empréstimo quitado. A devolução entra no fechamento dos dois postos.' : 'Devolução registrada. Entra no fechamento dos dois postos.');
            } else if (botao.dataset.empAcao === 'desfazer') {
                const devs = Object.entries(emp.devolucoes || {}).sort((a, b) => b[0] - a[0]);
                const [ts, litros] = devs[0];
                const d = new Date(Number(ts)), quando = `${d.toLocaleDateString('pt-BR')} às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
                if (!await confirmar('Desfazer devolução', `Desfazer a devolução de ${num(litros)} L de ${emp.produto} do ${emp.destino} para o ${emp.origem} em ${quando}?\n\nUse quando ela foi lançada por engano. Sai a entrada de ${num(litros)} L do fechamento do ${emp.origem} e a saída do fechamento do ${emp.destino}, e o empréstimo volta a ficar pendente.${devs.length > 1 ? `\n\n(Desfaz só a mais recente; o empréstimo tem ${devs.length} devoluções.)` : ''}`, 'Desfazer', true)) return;
                await comEspera(botao, () => desfazerDevolucao(id, ts));
                registrarLog('emprestimo_devolucao_desfeita', `Desfez a devolução de ${num(litros)} L de ${emp.produto} do ${emp.destino} para o ${emp.origem} (${quando})`, { emprestimo: id });
                aviso('Devolução desfeita. Os fechamentos ficaram sem essa entrada e saída.');
            } else if (botao.dataset.empAcao === 'hora') {
                const r = await pedirCampos('Corrigir hora da chegada', `${num(volume)} L de ${emp.produto} do ${emp.origem} no ${emp.destino}. Hoje está: ${quandoBR(emp.chegada.data)}. A descarga muda junto para o turno dessa hora.`, [
                    { nome: 'quando', rotulo: 'Data e hora real da descarga', tipo: 'datetime-local', valor: emp.chegada.data, obrigatorio: true }], 'Corrigir');
                if (!r) return;
                const q = quandoValido(r.quando);
                if (!q) return aviso('Data e hora inválidas (não pode ser no futuro).', 'erro');
                await comEspera(botao, () => corrigirChegada(id, q));
                registrarLog('emprestimo_chegada', `Corrigiu a chegada de ${num(volume)} L de ${emp.produto} do ${emp.origem} no ${emp.destino}: de ${quandoBR(emp.chegada.data)} para ${quandoBR(q)}`, { emprestimo: id });
                aviso('Hora da chegada corrigida.');
            } else if (botao.dataset.empAcao === 'compensar') {
                const [idB, B] = opostosDe(id)[0] || [];
                if (!B) return aviso('Não há empréstimo no sentido contrário para compensar.', 'erro');
                const faltaA = volume - devolvido, faltaB = Number(B.volume) - (Number(B.devolvido) || 0), litros = Math.min(faltaA, faltaB);
                const sobra = faltaA > faltaB ? `O ${emp.destino} continua devendo ${num(faltaA - faltaB)} L ao ${emp.origem}.` : faltaB > faltaA ? `O ${B.destino} continua devendo ${num(faltaB - faltaA)} L ao ${B.origem}.` : 'Os dois ficam quitados.';
                if (!await confirmar('Compensar empréstimos', `${emp.destino} deve ${num(faltaA)} L de ${emp.produto} ao ${emp.origem} (empréstimo de ${dataBR(emp.data)}).\n${B.destino} deve ${num(faltaB)} L ao ${B.origem} (empréstimo de ${dataBR(B.data)}).\n\nUm abate o outro em ${num(litros)} L. ${sobra}\n\nNão lança nada nos fechamentos nem na evolução: nenhum combustível andou.`, 'Compensar')) return;
                await comEspera(botao, () => compensarEmprestimos(id, idB));
                registrarLog('emprestimo_compensado', `Compensou ${num(litros)} L de ${emp.produto} entre ${emp.origem} e ${emp.destino} (empréstimos de ${dataBR(emp.data)} e ${dataBR(B.data)})`, { emprestimo: id });
                aviso(`Compensados ${num(litros)} L. ${sobra}`);
            } else if (botao.dataset.empAcao === 'excluir') {
                if (!await confirmar('Excluir empréstimo', 'Use só para lançamentos feitos por engano. Essa ação não pode ser desfeita.', 'Excluir', true)) return;
                await comEspera(botao, () => excluirEmprestimo(id));
                registrarLog('emprestimo_excluido', `Excluiu empréstimo: ${emp.destino} devia ${num(volume - devolvido)} L de ${emp.produto} para ${emp.origem} (empréstimo de ${num(volume)} L em ${dataBR(emp.data)})`, { emprestimo: id, copia: emp });
                aviso('Empréstimo excluído.');
            }
        } catch (err) {
            console.error(err);
            aviso(/permission/i.test(err.message) ? 'Sem permissão para alterar este empréstimo. Avise o gestor do sistema.' : 'Erro: ' + err.message, 'erro');
        }
    });
}
