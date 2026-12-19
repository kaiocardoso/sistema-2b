// Portal do Frentista: aba do administrador/gestor (andamento, anúncios, cursos e equipe) e seção do gerente
import { slugPostos } from "./config.js";
import { estado, registrarLog, postosVisiveis, postoVisivel } from "./dados.js";
import {
    buscarCursos, salvarCurso, excluirCurso, novoIdCurso, novoIdAula, aulasEmOrdem, andamento, idYoutube, capaYoutube,
    buscarFrentistas, cadastrarFrentista, redefinirSenha, editarFrentista, desligarFrentista, limparUsuario,
    buscarProgresso, buscarCertificados, buscarTodoProgresso, buscarTodosCertificados,
    questoesEmOrdem, notaMinima, FUNCOES, SENHA_PADRAO, buscarSenhasTrocadas, buscarProvas, buscarTodasProvas,
    buscarAvisos, salvarAviso, excluirAviso, novoIdAviso, buscarTodosVistos, avisoValido,
    MODULO_PADRAO, nomeModulo, modulosDe, andamentoModulo
} from "./treino-dados.js";
import { abrirAula, imprimirCertificado, pctTxt, abrirAviso } from "./treino.js";
import { $, esc, aviso, comEspera, confirmar } from "./util.js";
import { icone } from "./icones.js";

const ehAdmin = () => estado.perfil?.papel === 'admin';
const dataCurta = (ts) => ts ? new Date(Number(ts)).toLocaleDateString('pt-BR') : '';
let cursos = [], equipe = [], progresso = {}, certificados = {}, provas = {}, avisos = [], vistos = {}, senhas = {};

// ================= Aba "Treinamentos" (gestor e administrador) =================
let iniciada = false;
export function iniciarTreinoGestor() {
    if (iniciada) return carregarTreinoGestor();
    iniciada = true;
    $('treino-admin-cursos').classList.toggle('oculto', !ehAdmin());
    $('treino-admin-equipe').classList.toggle('oculto', !ehAdmin());
    $('treino-admin-avisos').classList.toggle('oculto', !ehAdmin());
    $('treino-novo-curso').onclick = () => editarCurso(null);
    $('treino-novo-anuncio').onclick = () => editarAviso(null, 'anuncio');
    $('treino-nova-info').onclick = () => editarAviso(null, 'info');
    $('treino-avisos').onclick = (e) => {
        const b = e.target.closest('[data-av]');
        if (!b) return;
        const a = avisos.find(x => x.id === b.dataset.id);
        if (b.dataset.av === 'ver') abrirAviso(a);
        if (b.dataset.av === 'editar') editarAviso(a, a.tipo);
        if (b.dataset.av === 'excluir') apagarAviso(a);
    };
    $('treino-painel').onclick = (e) => {
        const b = e.target.closest('[data-posto-painel]');
        if (!b) return;
        $('treino-posto').value = b.dataset.postoPainel;
        desenharEquipeGestor();
        document.querySelector('[data-secao="gestor-treino-equipe"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    const opcoesPosto = () => { const v = $('treino-posto').value; $('treino-posto').innerHTML = '<option value="">Todos os postos</option>' + postosVisiveis().map(p => `<option>${esc(p)}</option>`).join(''); if (postoVisivel(v)) $('treino-posto').value = v; };
    opcoesPosto();
    window.addEventListener('postos2b:filtro', () => { opcoesPosto(); if (equipe.length || cursos.length) { desenharPainel(); desenharEquipeGestor(); } });
    $('treino-posto').onchange = desenharEquipeGestor;
    $('treino-desligados').onchange = desenharEquipeGestor;
    $('treino-atualizar').onclick = (e) => comEspera(e.currentTarget, carregarTreinoGestor);
    prepararCadastro();
    $('treino-cursos').onclick = (e) => {
        const b = e.target.closest('[data-c]');
        if (!b) return;
        const curso = cursos.find(c => c.id === b.dataset.id);
        if (b.dataset.c === 'editar') editarCurso(curso);
        if (b.dataset.c === 'ver') verCurso(curso);
        if (b.dataset.c === 'excluir') apagarCurso(curso);
    };
    $('treino-equipe').onclick = acaoEquipe;
    return carregarTreinoGestor();
}

async function carregarTreinoGestor() {
    $('treino-cursos').innerHTML = '<div class="esqueleto"></div>';
    $('treino-painel').innerHTML = '<div class="esqueleto esqueleto-grande"></div>';
    $('treino-equipe').innerHTML = '<div class="esqueleto"></div><div class="esqueleto"></div>';
    try {
        [cursos, equipe, progresso, certificados, provas, avisos, vistos] = await Promise.all([buscarCursos(), buscarFrentistas(), buscarTodoProgresso(), buscarTodosCertificados(),
            buscarTodasProvas(), buscarAvisos(), buscarTodosVistos()]);
        senhas = await buscarSenhasTrocadas().catch(() => ({}));
    } catch (e) {
        console.error(e);
        $('treino-equipe').innerHTML = '<p class="vazio-lista">Não foi possível carregar os treinamentos. Se acabou de atualizar o sistema, as regras do banco precisam ser publicadas.</p>';
        $('treino-cursos').innerHTML = ''; $('treino-painel').innerHTML = ''; $('treino-avisos').innerHTML = '';
        return;
    }
    equipe = equipe.filter(f => ehAdmin() || estado.postos.includes(f.posto));
    desenharPainel();
    desenharAvisosAdm();
    desenharCursos();
    desenharEquipeGestor();
}

// ---------- Andamento por posto ----------
const publicadosAgora = () => cursos.filter(c => c.ativo !== false && aulasEmOrdem(c).length);
function desenharPainel() {
    const pub = publicadosAgora();
    const ativos = equipe.filter(f => f.ativo !== false);
    const postos = postosVisiveis().filter(p => ativos.some(f => f.posto === p));
    const conta = (lista) => {
        let feitos = 0, meio = 0;
        lista.forEach(f => pub.forEach(c => { const a = andamento(c, progresso[f.usuario], provas[f.usuario]); if (a.completo) feitos++; else meio += a.pct; }));
        const total = lista.length * pub.length;
        return { feitos, total, pct: total ? feitos / total : 0, andamento: total ? (feitos + meio) / total : 0 };
    };
    const geral = conta(ativos);
    $('treino-painel-resumo').textContent = ativos.length && pub.length ? `Rede: ${pctTxt(geral.pct)} concluído` : '';
    if (!ativos.length || !pub.length) {
        $('treino-painel').innerHTML = `<p class="vazio-lista">${!pub.length ? 'Publique um curso' : 'Cadastre os frentistas'} para ver o andamento aqui.</p>`;
        return;
    }
    $('treino-painel').innerHTML = `<div class="painel-postos">${postos.map(p => {
        const lista = ativos.filter(f => f.posto === p), r = conta(lista);
        return `<button type="button" class="painel-posto" data-posto-painel="${esc(p)}">
            <span class="painel-posto-topo"><strong>${esc(p)}</strong><b class="${r.pct >= 0.8 ? 'bom' : r.pct >= 0.4 ? 'medio' : 'baixo'}">${pctTxt(r.pct)}</b></span>
            <span class="curso-progresso"><span style="width:${pctTxt(r.pct)}"></span></span>
            <small>${lista.length} frentista${lista.length === 1 ? '' : 's'} · ${r.feitos} de ${r.total} curso${r.total === 1 ? '' : 's'} concluído${r.total === 1 ? '' : 's'}</small>
            <span class="painel-cursos">${pub.map(c => {
                const n = lista.filter(f => andamento(c, progresso[f.usuario], provas[f.usuario]).completo).length;
                return `<span><i>${esc(c.titulo)}</i><em>${n}/${lista.length}</em></span>`;
            }).join('')}</span>
        </button>`;
    }).join('')}</div>
    <div class="tabela-rolagem"><table class="tabela-painel"><thead><tr><th>Curso</th>${postos.map(p => `<th>${esc(p.replace(/^POSTO /, ''))}</th>`).join('')}<th>Rede</th></tr></thead><tbody>
        ${pub.map(c => {
            const cel = (lista) => { const n = lista.filter(f => andamento(c, progresso[f.usuario], provas[f.usuario]).completo).length; const pc = lista.length ? n / lista.length : 0; return `<td class="${pc >= 0.8 ? 'bom' : pc >= 0.4 ? 'medio' : 'baixo'}">${pctTxt(pc)}<small>${n}/${lista.length}</small></td>`; };
            return `<tr><th>${esc(c.titulo)}</th>${postos.map(p => cel(ativos.filter(f => f.posto === p))).join('')}${cel(ativos)}</tr>`;
        }).join('')}
    </tbody></table></div>
    <p class="dica">Toque em um posto para ver os frentistas dele.</p>`;
}

// ---------- Anúncios e informações ----------
function desenharAvisosAdm() {
    const hoje = new Date().toISOString().slice(0, 10);
    const ativos = equipe.filter(f => f.ativo !== false);
    const noAr = avisos.filter(a => avisoValido(a, null, hoje)).length;
    $('treino-avisos-resumo').textContent = avisos.length ? `${noAr} no ar` : 'Nenhum';
    $('treino-avisos').innerHTML = avisos.length ? avisos.map(a => {
        const alvo = ativos.filter(f => !a.postos || a.postos[f.posto]);
        const viram = alvo.filter(f => vistos[f.usuario]?.[a.id]).length;
        const expirado = a.ate && a.ate < hoje;
        return `<div class="treino-curso ${a.ativo === false || expirado ? 'inativo' : ''}">
            <span class="treino-capa ${a.imagem || a.video ? '' : 'sem-capa'}" ${a.imagem ? `style="background-image:url('${esc(a.imagem)}')"` : a.video ? `style="background-image:url('${capaYoutube(a.video)}')"` : ''}>${a.imagem || a.video ? '' : icone(a.tipo === 'info' ? 'info' : 'megafone')}</span>
            <span class="treino-curso-info"><strong>${esc(a.titulo)}</strong>
                <small>${a.tipo === 'info' ? 'Informação' : 'Anúncio'} · ${dataCurta(a.criadoEm)}${a.ate ? ` · até ${a.ate.split('-').reverse().join('/')}` : ''} · ${a.postos ? Object.keys(a.postos).length + ' posto(s)' : 'todos os postos'} · visto por ${viram} de ${alvo.length}</small>
                <span class="evo-chips">${a.destaque ? '<span class="chip chip-amarelo">Abre primeiro</span>' : ''}${a.ativo === false ? '<span class="chip chip-cinza">Rascunho</span>' : ''}${expirado ? '<span class="chip chip-cinza">Vencido</span>' : ''}</span></span>
            <span class="treino-curso-acoes">
                <button type="button" class="botao botao-claro botao-mini" data-av="ver" data-id="${esc(a.id)}">Ver</button>
                ${ehAdmin() ? `<button type="button" class="botao botao-claro botao-mini" data-av="editar" data-id="${esc(a.id)}">${icone('lapis')} Editar</button>
                <button type="button" class="botao botao-claro botao-mini perigo" data-av="excluir" data-id="${esc(a.id)}">Excluir</button>` : ''}
            </span></div>`;
    }).join('') : `<p class="vazio-lista">Nenhum anúncio ainda.${ehAdmin() ? ' Use "Novo anúncio" para dar um recado aos frentistas.' : ''}</p>`;
}

async function apagarAviso(a) {
    if (!await confirmar('Excluir', `Excluir "${a.titulo}"? Some do portal dos frentistas.`, 'Excluir', true)) return;
    try { await excluirAviso(a.id); registrarLog('portal_aviso', `Excluiu "${a.titulo}"`); aviso('Excluído.'); carregarTreinoGestor(); }
    catch (e) { aviso('Não foi excluído: ' + e.message, 'erro'); }
}

// foto reduzida (no máximo 1280 px, em JPEG) para caber no banco
function lerImagem(arquivo, max = 1280) {
    return new Promise((ok, falha) => {
        const img = new Image(), url = URL.createObjectURL(arquivo);
        img.onload = () => {
            const k = Math.min(1, max / Math.max(img.width, img.height));
            const c = document.createElement('canvas');
            c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
            const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
            URL.revokeObjectURL(url);
            let q = 0.85, d = c.toDataURL('image/jpeg', q);
            while (d.length > 600000 && q > 0.35) { q -= 0.1; d = c.toDataURL('image/jpeg', q); }
            ok(d);
        };
        img.onerror = () => { URL.revokeObjectURL(url); falha(new Error('Não é uma imagem válida.')); };
        img.src = url;
    });
}

function editarAviso(atual, tipo) {
    if (!ehAdmin()) return;
    const info = tipo === 'info';
    const id = atual?.id || novoIdAviso();
    let imagem = atual?.imagem || '';
    const todosPostos = Object.keys(slugPostos);
    const fundo = document.createElement('div');
    fundo.className = 'janela-fundo';
    fundo.innerHTML = `<div class="janela janela-carga" role="dialog" aria-modal="true">
        <div class="janela-topo"><div><p class="saudacao-dia">${atual ? 'Editar' : 'Novo'} ${info ? 'informação' : 'anúncio'}</p><h2>${info ? 'Informação para os frentistas' : 'Anúncio no portal'}</h2></div>
            <button type="button" class="botao-fechar" data-r="fechar" aria-label="Fechar">&times;</button></div>
        <form id="form-aviso" class="pilha">
            <div><label class="rotulo" for="av-titulo">Título</label><input id="av-titulo" class="campo" maxlength="120" required placeholder="${info ? 'Ex.: Telefones úteis' : 'Ex.: Feliz Natal e um próspero Ano Novo!'}" value="${esc(atual?.titulo || '')}"></div>
            <div><label class="rotulo" for="av-texto">Mensagem</label><textarea id="av-texto" class="campo" rows="5" maxlength="4000" placeholder="Escreva o recado. Links (https://...) viram clicáveis.">${esc(atual?.texto || '')}</textarea></div>
            <div class="grade-2">
                <div><label class="rotulo" for="av-imagem">Foto ou cartão (opcional)</label><input id="av-imagem" type="file" accept="image/*" class="campo"></div>
                <div><label class="rotulo" for="av-video">Vídeo do YouTube (opcional)</label><input id="av-video" class="campo" maxlength="300" placeholder="https://youtu.be/..." value="${atual?.video ? 'https://youtu.be/' + esc(atual.video) : ''}"></div>
            </div>
            <div id="av-previa" class="av-previa"></div>
            <div class="grade-2">
                <div><label class="rotulo" for="av-ate">Mostrar até (opcional)</label><input id="av-ate" type="date" class="campo" value="${esc(atual?.ate || '')}"></div>
                <div class="pilha-pequena">
                    ${info ? '' : `<label class="caixa-marcar"><input type="checkbox" id="av-destaque" ${atual?.destaque || (!atual && !info) ? 'checked' : ''}> <b>Abrir primeiro</b> quando o frentista entrar no portal</label>`}
                    <label class="caixa-marcar"><input type="checkbox" id="av-ativo" ${atual?.ativo === false ? '' : 'checked'}> Publicado</label>
                </div>
            </div>
            <div><span class="rotulo">Para quais postos</span>
                <div class="av-postos">
                    <label class="caixa-marcar"><input type="checkbox" id="av-todos" ${!atual?.postos ? 'checked' : ''}> <b>Todos</b></label>
                    ${todosPostos.map(p => `<label class="caixa-marcar"><input type="checkbox" data-av-posto="${esc(p)}" ${!atual?.postos || atual.postos[p] ? 'checked' : ''}> ${esc(p)}</label>`).join('')}
                </div></div>
            <div class="acoes">
                <button type="button" class="botao botao-claro" data-r="fechar">Voltar</button>
                <button type="button" class="botao botao-claro" id="av-ver">Pré-visualizar</button>
                <button type="submit" class="botao botao-primario">${icone('check')} Publicar</button>
            </div>
        </form></div>`;
    document.body.appendChild(fundo);
    const fechar = () => fundo.remove();
    fundo.addEventListener('click', (e) => { if (e.target === fundo || e.target.closest('[data-r="fechar"]')) fechar(); });
    const previa = () => { $('av-previa').innerHTML = imagem ? `<img src="${esc(imagem)}" alt=""><button type="button" class="botao botao-claro botao-mini perigo" id="av-tira-img">Tirar foto</button>` : ''; };
    previa();
    $('av-previa').addEventListener('click', (e) => { if (e.target.id === 'av-tira-img') { imagem = ''; $('av-imagem').value = ''; previa(); } });
    $('av-imagem').onchange = async () => {
        const f = $('av-imagem').files[0];
        if (!f) return;
        try { imagem = await lerImagem(f); previa(); } catch (e) { aviso(e.message, 'erro'); }
    };
    $('av-todos').onchange = () => fundo.querySelectorAll('[data-av-posto]').forEach(c => { c.checked = $('av-todos').checked; });
    fundo.querySelectorAll('[data-av-posto]').forEach(c => c.onchange = () => { $('av-todos').checked = [...fundo.querySelectorAll('[data-av-posto]')].every(x => x.checked); });
    const montar = () => {
        const postos = [...fundo.querySelectorAll('[data-av-posto]:checked')].map(c => c.dataset.avPosto);
        const linkVideo = $('av-video').value.trim();
        return {
            tipo: info ? 'info' : 'anuncio', titulo: $('av-titulo').value.trim(), texto: $('av-texto').value.trim(),
            imagem: imagem || null, video: linkVideo ? idYoutube(linkVideo) : null,
            destaque: !info && !!$('av-destaque')?.checked, ativo: $('av-ativo').checked, ate: $('av-ate').value || null,
            postos: postos.length === todosPostos.length ? null : Object.fromEntries(postos.map(p => [p, true])),
            criadoEm: atual?.criadoEm || Date.now(), editadoEm: Date.now(), criadoPor: atual?.criadoPor || estado.perfil.nome
        };
    };
    $('av-ver').onclick = () => { const a = montar(); if (!a.titulo) return aviso('Escreva o título.', 'erro'); abrirAviso(a, { primeiro: a.destaque }); };
    $('form-aviso').onsubmit = async (e) => {
        e.preventDefault();
        const a = montar();
        if (a.titulo.length < 3) return aviso('Escreva o título.', 'erro');
        if ($('av-video').value.trim() && !a.video) return aviso('O link do YouTube não foi reconhecido.', 'erro');
        if (!a.texto && !a.imagem && !a.video) return aviso('Escreva a mensagem ou coloque uma foto ou vídeo.', 'erro');
        if (a.postos && !Object.keys(a.postos).length) return aviso('Escolha pelo menos um posto.', 'erro');
        await comEspera(e.submitter, async () => {
            try {
                await salvarAviso(id, a, a.destaque ? avisos.filter(x => x.destaque).map(x => x.id) : []);
                registrarLog('portal_aviso', `${atual ? 'Editou' : 'Publicou'} ${info ? 'a informação' : 'o anúncio'} "${a.titulo}"`);
                aviso(atual ? 'Atualizado!' : 'Publicado no portal!');
                fechar(); carregarTreinoGestor();
            } catch (err) { console.error(err); aviso('Não foi salvo: ' + err.message, 'erro'); }
        });
    };
}

function desenharCursos() {
    const ativos = cursos.filter(c => c.ativo !== false).length;
    $('treino-cursos-resumo').textContent = cursos.length ? `${ativos} curso${ativos === 1 ? '' : 's'} publicado${ativos === 1 ? '' : 's'}` : 'Nenhum curso';
    $('treino-cursos').innerHTML = cursos.length ? cursos.map(c => {
        const aulas = aulasEmOrdem(c);
        const ativosEq = equipe.filter(f => f.ativo !== false);
        const concl = ativosEq.filter(f => andamento(c, progresso[f.usuario], provas[f.usuario]).completo).length;
        const nq = questoesEmOrdem(c).length;
        return `<div class="treino-curso ${c.ativo === false ? 'inativo' : ''}">
            <span class="treino-capa" ${aulas[0] ? `style="background-image:url('${capaYoutube(aulas[0].video)}')"` : ''}></span>
            <span class="treino-curso-info"><small class="modulo-tag">Módulo ${esc(nomeModulo(c))}</small><strong>${esc(c.titulo)}</strong>
                <small>${aulas.length} aula${aulas.length === 1 ? '' : 's'}${nq ? ` · prova com ${nq} pergunta${nq === 1 ? '' : 's'} (mín. ${notaMinima(c)}%)` : ' · sem prova'} · ${concl} de ${ativosEq.length} frentista${ativosEq.length === 1 ? '' : 's'} concluíram</small>
                ${c.ativo === false ? '<span class="chip chip-cinza">Rascunho (escondido dos frentistas)</span>' : ''}</span>
            <span class="treino-curso-acoes">
                <button type="button" class="botao botao-claro botao-mini" data-c="ver" data-id="${esc(c.id)}">${icone('play')} Ver</button>
                ${ehAdmin() ? `<button type="button" class="botao botao-claro botao-mini" data-c="editar" data-id="${esc(c.id)}">${icone('lapis')} Editar</button>
                <button type="button" class="botao botao-claro botao-mini perigo" data-c="excluir" data-id="${esc(c.id)}">Excluir</button>` : ''}
            </span></div>`;
    }).join('') : `<p class="vazio-lista">Nenhum curso criado ainda.${ehAdmin() ? ' Toque em "Novo curso" para começar.' : ''}</p>`;
}

function verCurso(curso) {
    const aulas = aulasEmOrdem(curso);
    if (!aulas.length) return aviso('Este curso ainda não tem aulas.', 'erro');
    const tocar = (i) => abrirAula({ curso, aula: aulas[i], numero: i + 1, total: aulas.length, previa: true, aoProxima: i + 1 < aulas.length ? () => tocar(i + 1) : null });
    tocar(0);
}

async function apagarCurso(curso) {
    if (!await confirmar('Excluir curso', `Excluir o curso "${curso.titulo}"? Ele some para os frentistas. Os certificados já emitidos continuam valendo.`, 'Excluir', true)) return;
    try {
        await excluirCurso(curso.id);
        registrarLog('treino_curso', `Excluiu o curso "${curso.titulo}"`);
        aviso('Curso excluído.');
        carregarTreinoGestor();
    } catch (e) { aviso('Não foi excluído: ' + e.message, 'erro'); }
}

// ---------- Criar / editar curso ----------
function editarCurso(curso) {
    if (!ehAdmin()) return;
    const id = curso?.id || novoIdCurso();
    let aulas = curso ? aulasEmOrdem(curso).map(a => ({ ...a })) : [];
    if (!aulas.length) aulas.push({ id: novoIdAula(id), titulo: '', video: '' });
    const fundo = document.createElement('div');
    fundo.className = 'janela-fundo';
    fundo.innerHTML = `<div class="janela janela-carga janela-curso-edit" role="dialog" aria-modal="true">
        <div class="janela-topo"><div><p class="saudacao-dia">${curso ? 'Editar curso' : 'Novo curso'}</p><h2>${curso ? esc(curso.titulo) : 'Treinamento em vídeo'}</h2></div>
            <button type="button" class="botao-fechar" data-r="fechar" aria-label="Fechar">&times;</button></div>
        <form id="form-curso" class="pilha">
            <div><label class="rotulo" for="cur-titulo">Nome do curso</label><input id="cur-titulo" class="campo" maxlength="100" required placeholder="Ex.: Atendimento na pista" value="${esc(curso?.titulo || '')}"></div>
            <div><label class="rotulo" for="cur-desc">Descrição (opcional)</label><input id="cur-desc" class="campo" maxlength="300" placeholder="O que o frentista vai aprender" value="${esc(curso?.descricao || '')}"></div>
            <div class="grade-2">
                <div><label class="rotulo" for="cur-modulo">Módulo</label><input id="cur-modulo" class="campo" maxlength="40" list="cur-modulos" placeholder="Ex.: SISTEMA 2B, ATENDIMENTO" value="${esc(curso ? nomeModulo(curso) : (cursos.length ? nomeModulo(cursos.at(-1)) : MODULO_PADRAO))}">
                    <datalist id="cur-modulos">${[...new Set([MODULO_PADRAO, ...cursos.map(nomeModulo)])].map(m => `<option value="${esc(m)}">`).join('')}</datalist>
                    <small class="dica">O certificado sai quando a pessoa conclui todos os cursos do módulo.</small></div>
                <label class="caixa-marcar cur-ativo"><input type="checkbox" id="cur-ativo" ${curso?.ativo === false ? '' : 'checked'}> Publicado (os frentistas já veem)</label>
            </div>
            <h4 class="rotulo-lista">Aulas <small>cole o link do vídeo no YouTube (pode ser "não listado")</small></h4>
            <div id="cur-aulas" class="cur-aulas"></div>
            <button type="button" class="botao botao-claro" id="cur-mais">${icone('mais')} Adicionar aula</button>
            <h4 class="rotulo-lista">Prova no final <small>perguntas de marcar; sem perguntas, o curso conta como concluído só assistindo as aulas</small></h4>
            <div class="grade-2"><div><label class="rotulo" for="cur-minimo">Nota mínima para passar (%)</label><input id="cur-minimo" type="number" min="10" max="100" step="5" inputmode="numeric" class="campo" value="${esc(curso?.prova?.minimo ?? 70)}"></div></div>
            <div id="cur-questoes" class="cur-questoes"></div>
            <button type="button" class="botao botao-claro" id="cur-mais-q">${icone('mais')} Adicionar pergunta</button>
            <div class="acoes">
                <button type="button" class="botao botao-claro" data-r="fechar">Voltar</button>
                <button type="submit" class="botao botao-primario">${icone('check')} Salvar curso</button>
            </div>
        </form></div>`;
    document.body.appendChild(fundo);
    const fechar = () => fundo.remove();
    fundo.addEventListener('click', (e) => { if (e.target === fundo || e.target.closest('[data-r="fechar"]')) fechar(); });

    const lerCampos = () => fundo.querySelectorAll('[data-aula-i]').forEach(row => {
        const a = aulas[Number(row.dataset.aulaI)];
        a.titulo = row.querySelector('[data-f="titulo"]').value;
        a.link = row.querySelector('[data-f="link"]').value;
    });
    const desenhar = () => {
        $('cur-aulas').innerHTML = aulas.map((a, i) => {
            const vid = idYoutube(a.link ?? a.video);
            return `<div class="cur-aula" data-aula-i="${i}">
                <span class="cur-aula-capa" ${vid ? `style="background-image:url('${capaYoutube(vid)}')"` : ''}>${vid ? '' : i + 1}</span>
                <div class="cur-aula-campos">
                    <input class="campo" data-f="titulo" maxlength="120" placeholder="Título da aula ${i + 1}" value="${esc(a.titulo || '')}">
                    <input class="campo" data-f="link" maxlength="300" placeholder="https://youtu.be/..." value="${esc(a.link ?? (a.video ? 'https://youtu.be/' + a.video : ''))}">
                    <small class="erro-campo ${(a.link ?? a.video) && !vid ? '' : 'oculto'}">Link do YouTube não reconhecido</small>
                </div>
                <div class="cur-aula-botoes">
                    <button type="button" class="botao botao-claro botao-mini" data-m="sobe" ${i === 0 ? 'disabled' : ''} aria-label="Subir">↑</button>
                    <button type="button" class="botao botao-claro botao-mini" data-m="desce" ${i === aulas.length - 1 ? 'disabled' : ''} aria-label="Descer">↓</button>
                    <button type="button" class="botao botao-claro botao-mini perigo" data-m="tira" aria-label="Tirar aula">&times;</button>
                </div></div>`;
        }).join('');
    };
    desenhar();
    // ao colar o link: atualiza só a capa e o aviso daquela aula (sem redesenhar a lista)
    $('cur-aulas').addEventListener('input', (e) => {
        if (e.target.dataset.f !== 'link') return;
        const row = e.target.closest('[data-aula-i]'), vid = idYoutube(e.target.value);
        const capa = row.querySelector('.cur-aula-capa');
        capa.style.backgroundImage = vid ? `url('${capaYoutube(vid)}')` : '';
        capa.textContent = vid ? '' : Number(row.dataset.aulaI) + 1;
        row.querySelector('.erro-campo')?.classList.toggle('oculto', !!vid || !e.target.value.trim());
    });
    $('cur-aulas').addEventListener('click', (e) => {
        const b = e.target.closest('[data-m]');
        if (!b) return;
        lerCampos();
        const i = Number(b.closest('[data-aula-i]').dataset.aulaI);
        if (b.dataset.m === 'sobe') [aulas[i - 1], aulas[i]] = [aulas[i], aulas[i - 1]];
        if (b.dataset.m === 'desce') [aulas[i + 1], aulas[i]] = [aulas[i], aulas[i + 1]];
        if (b.dataset.m === 'tira') aulas.splice(i, 1);
        desenhar();
    });
    $('cur-mais').onclick = () => { lerCampos(); aulas.push({ id: novoIdAula(id), titulo: '', video: '' }); desenhar(); fundo.querySelector('[data-aula-i]:last-child [data-f="titulo"]')?.focus(); };

    // ----- perguntas da prova -----
    const novoIdQ = () => 'q' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    let questoes = questoesEmOrdem(curso).map(q => ({ id: q.id, texto: q.texto, alternativas: [...q.alternativas, '', '', '', ''].slice(0, Math.max(4, q.alternativas.length)), correta: Number(q.correta) }));
    const lerQuestoes = () => fundo.querySelectorAll('[data-q-i]').forEach(row => {
        const q = questoes[Number(row.dataset.qI)];
        q.texto = row.querySelector('[data-q="texto"]').value;
        q.alternativas = [...row.querySelectorAll('[data-q="alt"]')].map(x => x.value);
        const m = row.querySelector('[data-q="certa"]:checked'); q.correta = m ? Number(m.value) : -1;
    });
    const desenharQuestoes = () => {
        $('cur-questoes').innerHTML = questoes.map((q, i) => `<div class="cur-questao" data-q-i="${i}">
            <div class="cur-questao-topo"><b>Pergunta ${i + 1}</b><button type="button" class="botao botao-claro botao-mini perigo" data-qm="tira" aria-label="Tirar pergunta">&times;</button></div>
            <textarea class="campo" data-q="texto" rows="2" maxlength="400" placeholder="Ex.: Qual o primeiro passo ao receber o cliente na pista?">${esc(q.texto || '')}</textarea>
            <small class="dica">Escreva as alternativas e marque a <b>correta</b>:</small>
            ${q.alternativas.map((t, j) => `<label class="cur-alt"><input type="radio" name="certa-${i}" data-q="certa" value="${j}" ${q.correta === j ? 'checked' : ''}><span>${String.fromCharCode(65 + j)}</span><input class="campo" data-q="alt" maxlength="200" placeholder="Alternativa ${String.fromCharCode(65 + j)}${j >= 2 ? ' (opcional)' : ''}" value="${esc(t || '')}"></label>`).join('')}
        </div>`).join('') || '<p class="vazio-lista">Sem prova. Toque em "Adicionar pergunta" para criar.</p>';
    };
    desenharQuestoes();
    $('cur-mais-q').onclick = () => { lerQuestoes(); questoes.push({ id: novoIdQ(), texto: '', alternativas: ['', '', '', ''], correta: -1 }); desenharQuestoes(); fundo.querySelector('[data-q-i]:last-child [data-q="texto"]')?.focus(); };
    $('cur-questoes').addEventListener('click', (e) => {
        const b = e.target.closest('[data-qm="tira"]');
        if (!b) return;
        lerQuestoes(); questoes.splice(Number(b.closest('[data-q-i]').dataset.qI), 1); desenharQuestoes();
    });

    $('form-curso').onsubmit = async (e) => {
        e.preventDefault();
        lerCampos();
        const titulo = $('cur-titulo').value.trim();
        if (titulo.length < 3) return aviso('Escreva o nome do curso.', 'erro');
        const validas = aulas.filter(a => (a.titulo || '').trim() || (a.link || '').trim());
        if (!validas.length) return aviso('Adicione pelo menos uma aula.', 'erro');
        const ruim = validas.findIndex(a => !idYoutube(a.link));
        if (ruim >= 0) return aviso(`Aula ${ruim + 1}: o link do YouTube não foi reconhecido.`, 'erro');
        const semTitulo = validas.findIndex(a => !(a.titulo || '').trim());
        if (semTitulo >= 0) return aviso(`Aula ${semTitulo + 1}: escreva o título.`, 'erro');
        lerQuestoes();
        const usadas = questoes.filter(q => (q.texto || '').trim() || q.alternativas.some(t => (t || '').trim()));
        const qProva = {};
        for (let i = 0; i < usadas.length; i++) {
            const q = usadas[i];
            const alts = q.alternativas.map((t, j) => ({ t: (t || '').trim(), j })).filter(x => x.t);
            if (!(q.texto || '').trim()) return aviso(`Pergunta ${i + 1}: escreva a pergunta.`, 'erro');
            if (alts.length < 2) return aviso(`Pergunta ${i + 1}: escreva pelo menos 2 alternativas.`, 'erro');
            const certa = alts.findIndex(x => x.j === q.correta);
            if (certa < 0) return aviso(`Pergunta ${i + 1}: marque qual alternativa é a correta.`, 'erro');
            qProva[q.id] = { texto: q.texto.trim(), alternativas: alts.map(x => x.t), correta: certa, ordem: i + 1 };
        }
        const minimo = Math.min(100, Math.max(10, Number($('cur-minimo').value) || 70));
        const novo = {
            titulo, descricao: $('cur-desc').value.trim(), modulo: ($('cur-modulo').value.trim().replace(/\s+/g, ' ').toUpperCase() || MODULO_PADRAO).slice(0, 40),
            prova: usadas.length ? { minimo, questoes: qProva } : null,
            ativo: $('cur-ativo').checked, ordem: curso?.ordem ?? Date.now(),
            criadoEm: curso?.criadoEm || Date.now(), editadoEm: Date.now(),
            aulas: Object.fromEntries(validas.map((a, i) => [a.id, { titulo: a.titulo.trim(), video: idYoutube(a.link), ordem: i + 1 }]))
        };
        await comEspera(e.submitter, async () => {
            try {
                await salvarCurso(id, novo);
                registrarLog('treino_curso', `${curso ? 'Editou' : 'Criou'} o curso "${titulo}" (${validas.length} aula${validas.length === 1 ? '' : 's'})`);
                aviso(curso ? 'Curso atualizado!' : 'Curso criado!');
                fechar();
                carregarTreinoGestor();
            } catch (err) { console.error(err); aviso('Não foi salvo: ' + err.message, 'erro'); }
        });
    };
}

// ---------- Equipe ----------
function prepararCadastro() {
    $('fr-posto').innerHTML = Object.keys(slugPostos).map(p => `<option>${esc(p)}</option>`).join('');
    $('fr-funcao').innerHTML = Object.entries(FUNCOES).map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
    let usuarioMexido = false;
    $('fr-usuario').oninput = () => { usuarioMexido = true; $('fr-usuario').value = limparUsuario($('fr-usuario').value); };
    $('fr-nome').oninput = () => {
        if (usuarioMexido) return;
        const partes = limparUsuario($('fr-nome').value.trim().split(/\s+/).filter(Boolean).filter((p, i, l) => i === 0 || i === l.length - 1).join('_').replace(/\s/g, '')).slice(0, 30);
        $('fr-usuario').value = partes;
    };
    $('form-frentista').onsubmit = async (e) => {
        e.preventDefault();
        const nome = $('fr-nome').value.trim().replace(/\s+/g, ' ').toUpperCase();
        const usuario = limparUsuario($('fr-usuario').value);
        const posto = $('fr-posto').value, senha = SENHA_PADRAO;
        if (nome.length < 3) return aviso('Escreva o nome completo do frentista.', 'erro');
        if (!/^[a-z0-9_]{3,30}$/.test(usuario)) return aviso('O usuário precisa ter de 3 a 30 letras ou números, sem espaço.', 'erro');
        await comEspera(e.submitter, async () => {
            try {
                await cadastrarFrentista({ usuario, nome, posto, senha, funcao: $('fr-funcao').value }, estado.perfil.nome);
                registrarLog('treino_frentista', `Cadastrou o frentista ${nome} (${usuario}) no ${posto}`, { posto });
                await mostrarAcesso(nome, usuario, senha, 'Frentista cadastrado!');
                $('form-frentista').reset(); usuarioMexido = false;
                carregarTreinoGestor();
            } catch (err) { console.error(err); aviso(erroLogin(err), 'erro'); }
        });
    };
}

const erroLogin = (err) => ({
    'auth/email-already-in-use': 'Esse usuário já foi usado antes. Escolha outro (ex.: acrescente um número).',
    'auth/weak-password': 'Senha fraca: use pelo menos 6 caracteres.',
    'auth/operation-not-allowed': 'O login por e-mail e senha está desligado no Firebase.',
    'auth/network-request-failed': 'Sem conexão com a internet.'
}[err?.code] || ('Não foi possível: ' + (err?.message || err)));

function mostrarAcesso(nome, usuario, senha, titulo) {
    const texto = `Olá, ${nome.split(' ')[0]}! Seu acesso ao Portal do Frentista da Rede 2B:\n\nSite: ${location.origin}${location.pathname}\nNa tela de entrada, toque em "Frentista".\nUsuário: ${usuario}\nSenha do primeiro acesso: ${senha}\n\nNo primeiro acesso você cria a sua senha.`;
    return new Promise(ok => {
        const fundo = document.createElement('div');
        fundo.className = 'janela-fundo';
        fundo.innerHTML = `<div class="janela janela-pequena" role="dialog" aria-modal="true">
            <div class="janela-topo"><div><p class="saudacao-dia">${esc(titulo)}</p><h2>${esc(nome)}</h2></div><button type="button" class="botao-fechar" data-r="fechar" aria-label="Fechar">&times;</button></div>
            <p class="dica">Envie estes dados pelo WhatsApp. No primeiro acesso a pessoa troca a senha ${esc(SENHA_PADRAO)} pela dela.</p>
            <pre class="acesso-texto">${esc(texto)}</pre>
            <div class="acoes"><button type="button" class="botao botao-claro" data-r="fechar">Fechar</button>
                <button type="button" class="botao botao-primario" data-r="copiar">${icone('compartilhar')} Copiar mensagem</button></div></div>`;
        document.body.appendChild(fundo);
        const fechar = () => { fundo.remove(); ok(); };
        fundo.addEventListener('click', async (e) => {
            if (e.target === fundo || e.target.closest('[data-r="fechar"]')) fechar();
            if (e.target.closest('[data-r="copiar"]')) {
                try { await navigator.clipboard.writeText(texto); aviso('Mensagem copiada! Cole no WhatsApp.'); } catch (x) { aviso('Não deu para copiar: selecione o texto.', 'erro'); }
            }
        });
    });
}

function desenharEquipeGestor() {
    const posto = $('treino-posto').value;
    const verDesligados = $('treino-desligados').checked;
    const lista = equipe.filter(f => (!posto || f.posto === posto) && (verDesligados || f.ativo !== false));
    const ativos = equipe.filter(f => f.ativo !== false);
    $('treino-equipe-resumo').textContent = `${ativos.length} no portal`;
    $('treino-equipe').innerHTML = desenharEquipe(lista, { admin: ehAdmin(), mostrarPosto: !posto });
}

// usado também pelo gerente
export function desenharEquipe(lista, { admin = false, mostrarPosto = false } = {}) {
    const publicados = cursos.filter(c => c.ativo !== false && aulasEmOrdem(c).length);
    if (!lista.length) return '<p class="vazio-lista">Nenhum frentista cadastrado.</p>';
    return lista.map(f => {
        const prog = progresso[f.usuario] || {}, certs = certificados[f.usuario] || {}, prv = provas[f.usuario] || {};
        const feitos = publicados.filter(c => andamento(c, prog, prv).completo).length;
        const pctGeral = publicados.length ? publicados.reduce((s, c) => s + andamento(c, prog, prv).pct, 0) / publicados.length : 0;
        return `<details class="frentista ${f.ativo === false ? 'desligado' : ''}">
            <summary>
                <span class="avatar">${esc(String(f.nome).charAt(0))}</span>
                <span class="frentista-nome"><strong>${esc(f.nome)}</strong><small>${f.funcao && f.funcao !== 'frentista' ? `<b class="funcao-tag">${esc(FUNCOES[f.funcao] || f.funcao)}</b> · ` : ''}${mostrarPosto ? esc(f.posto) + ' · ' : ''}usuário: ${esc(f.usuario)}${f.ativo === false ? ' · desligado' : f.senhaPadraoEm && !(Number(senhas[f.usuario]) >= Number(f.senhaPadraoEm)) && (ehAdmin() || estado.perfil?.papel === 'gestor') ? ' · <span class="ainda-padrao">ainda não fez o 1º acesso</span>' : ''}</small></span>
                <span class="frentista-progresso"><span class="curso-progresso"><span style="width:${pctTxt(pctGeral)}"></span></span><small>${feitos} de ${publicados.length} curso${publicados.length === 1 ? '' : 's'}</small></span>
            </summary>
            <div class="frentista-detalhe">
                ${publicados.length ? `<ul class="frentista-cursos">${publicados.map(c => {
                    const a = andamento(c, prog, prv), cert = certs[c.id];
                    const rot = a.completo ? `Concluído${a.prova && a.nota !== null ? ` · nota ${a.nota}%` : ''}` : a.faltaProva ? (a.tentativas ? `Prova: ${a.tentativas} tentativa${a.tentativas > 1 ? 's' : ''}, melhor ${a.nota}%` : 'Falta a prova') : `${a.feitas}/${a.total} aulas`;
                    return `<li><span>${esc(c.titulo)}</span><span class="chip ${a.completo ? 'chip-verde' : a.feitas ? 'chip-amarelo' : 'chip-cinza'}">${rot}</span>
                        ${cert ? `<button type="button" class="botao botao-claro botao-mini" data-cert-u="${esc(f.usuario)}" data-cert-c="${esc(c.id)}" title="Certificado de ${dataCurta(cert.em)}">${icone('medalha')} Certificado</button>` : ''}</li>`;
                }).join('')}</ul>
                <ul class="frentista-cursos frentista-modulos">${modulosDe(publicados).map(m => {
                    const am = andamentoModulo(m, prog, prv), cert = certs[m.id];
                    return `<li><span><b>Módulo ${esc(m.nome)}</b></span><span class="chip ${cert ? 'chip-verde' : am.feitos ? 'chip-amarelo' : 'chip-cinza'}">${cert ? 'Certificado' : `${am.feitos} de ${am.total} cursos`}</span>
                        ${cert ? `<button type="button" class="botao botao-claro botao-mini" data-cert-u="${esc(f.usuario)}" data-cert-c="${esc(m.id)}" title="Certificado de ${dataCurta(cert.em)}">${icone('medalha')} Certificado</button>` : ''}</li>`;
                }).join('')}</ul>` : '<p class="vazio-lista">Nenhum curso publicado.</p>'}
                ${admin ? `<div class="acoes frentista-acoes">
                    <button type="button" class="botao botao-claro botao-mini" data-f="editar" data-u="${esc(f.usuario)}">${icone('lapis')} Nome / posto / função</button>
                    <button type="button" class="botao botao-claro botao-mini" data-f="senha" data-u="${esc(f.usuario)}">${f.ativo === false ? 'Reativar acesso' : 'Zerar senha'}</button>
                    ${f.ativo === false ? '' : `<button type="button" class="botao botao-claro botao-mini perigo" data-f="desligar" data-u="${esc(f.usuario)}">Desligar</button>`}
                </div>` : ''}
            </div></details>`;
    }).join('');
}

function certificadoDe(u, c) {
    const cert = certificados[u]?.[c];
    const f = equipe.find(x => x.usuario === u);
    if (cert) imprimirCertificado(cert, f?.posto || '');
}

async function acaoEquipe(e) {
    const cb = e.target.closest('[data-cert-u]');
    if (cb) return certificadoDe(cb.dataset.certU, cb.dataset.certC);
    const b = e.target.closest('[data-f]');
    if (!b || !ehAdmin()) return;
    const f = equipe.find(x => x.usuario === b.dataset.u);
    if (!f) return;
    if (b.dataset.f === 'desligar') {
        if (!await confirmar('Desligar frentista', `${f.nome} perde o acesso aos treinamentos. As aulas assistidas e os certificados ficam guardados.`, 'Desligar', true)) return;
        try { await desligarFrentista(f); registrarLog('treino_frentista', `Desligou o frentista ${f.nome} (${f.usuario})`, { posto: f.posto }); aviso('Frentista desligado.'); carregarTreinoGestor(); }
        catch (err) { aviso('Não foi possível: ' + err.message, 'erro'); }
    }
    if (b.dataset.f === 'senha') pedirSenha(f);
    if (b.dataset.f === 'editar') editarDados(f);
}

function janelaSimples(titulo, sub, corpo, aoSalvar) {
    const fundo = document.createElement('div');
    fundo.className = 'janela-fundo';
    fundo.innerHTML = `<div class="janela janela-pequena" role="dialog" aria-modal="true">
        <div class="janela-topo"><div><p class="saudacao-dia">${esc(sub)}</p><h2>${esc(titulo)}</h2></div><button type="button" class="botao-fechar" data-r="fechar" aria-label="Fechar">&times;</button></div>
        <form class="pilha" id="form-janela-treino">${corpo}
            <div class="acoes"><button type="button" class="botao botao-claro" data-r="fechar">Voltar</button><button type="submit" class="botao botao-primario">${icone('check')} Salvar</button></div>
        </form></div>`;
    document.body.appendChild(fundo);
    const fechar = () => fundo.remove();
    fundo.addEventListener('click', (e) => { if (e.target === fundo || e.target.closest('[data-r="fechar"]')) fechar(); });
    $('form-janela-treino').onsubmit = async (e) => { e.preventDefault(); await comEspera(e.submitter, () => aoSalvar(fechar)); };
}

function pedirSenha(f) {
    janelaSimples(f.nome, f.ativo === false ? 'Reativar o acesso' : 'Esqueceu a senha',
        `<p class="dica">A senha volta a ser <b>${esc(SENHA_PADRAO)}</b> e, ao entrar, a pessoa cria uma nova. A senha atual deixa de funcionar. As aulas, provas e certificados continuam.</p>`,
        async (fechar) => {
            const senha = SENHA_PADRAO;
            try {
                await redefinirSenha(f, senha);
                registrarLog('treino_frentista', `Nova senha para o frentista ${f.nome} (${f.usuario})`, { posto: f.posto });
                fechar();
                await mostrarAcesso(f.nome, f.usuario, senha, 'Senha voltou para a padrão');
                carregarTreinoGestor();
            } catch (err) { console.error(err); aviso(erroLogin(err), 'erro'); }
        });
}

function editarDados(f) {
    janelaSimples(f.nome, 'Nome, posto e função',
        `<div><label class="rotulo" for="fr-ed-nome">Nome</label><input id="fr-ed-nome" class="campo" maxlength="80" required value="${esc(f.nome)}"></div>
        <div><label class="rotulo" for="fr-ed-posto">Posto</label><select id="fr-ed-posto" class="campo">${Object.keys(slugPostos).map(p => `<option ${p === f.posto ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></div>
        <div><label class="rotulo" for="fr-ed-funcao">Função</label><select id="fr-ed-funcao" class="campo">${Object.entries(FUNCOES).map(([v, t]) => `<option value="${v}" ${v === (f.funcao || 'frentista') ? 'selected' : ''}>${t}</option>`).join('')}</select></div>`,
        async (fechar) => {
            const nome = $('fr-ed-nome').value.trim().replace(/\s+/g, ' ').toUpperCase();
            const posto = $('fr-ed-posto').value;
            if (nome.length < 3) return aviso('Escreva o nome.', 'erro');
            try {
                await editarFrentista(f, nome, posto, $('fr-ed-funcao').value);
                registrarLog('treino_frentista', `Alterou o frentista ${f.usuario}: ${nome}, ${posto}`, { posto });
                aviso('Dados atualizados!'); fechar(); carregarTreinoGestor();
            } catch (err) { aviso('Não foi salvo: ' + err.message, 'erro'); }
        });
}

// ================= Gerente: andamento da equipe do posto =================
export async function carregarTreinoGerente() {
    const caixa = $('gerente-treino');
    if (!caixa) return;
    caixa.innerHTML = '<div class="esqueleto"></div>';
    try {
        const posto = estado.postoAtivo;
        [cursos, equipe] = await Promise.all([buscarCursos(), buscarFrentistas(posto)]);
        equipe = equipe.filter(f => f.ativo !== false);
        const dados = await Promise.all(equipe.map(f => Promise.all([buscarProgresso(f.usuario), buscarCertificados(f.usuario), buscarProvas(f.usuario).catch(() => ({}))])));
        progresso = {}; certificados = {}; provas = {};
        equipe.forEach((f, i) => { progresso[f.usuario] = dados[i][0]; certificados[f.usuario] = dados[i][1]; provas[f.usuario] = dados[i][2]; });
    } catch (e) {
        console.error(e);
        caixa.innerHTML = '<p class="vazio-lista">Não foi possível carregar os treinamentos.</p>';
        return;
    }
    const publicados = cursos.filter(c => c.ativo !== false && aulasEmOrdem(c).length);
    const emDia = equipe.filter(f => publicados.length && publicados.every(c => andamento(c, progresso[f.usuario], provas[f.usuario]).completo)).length;
    $('gerente-treino-resumo').textContent = equipe.length ? `${emDia} de ${equipe.length} em dia` : '';
    caixa.innerHTML = equipe.length ? desenharEquipe(equipe) : '<p class="vazio-lista">Nenhum frentista deste posto foi cadastrado nos treinamentos ainda. Fale com o responsável pelos treinamentos.</p>';
    caixa.onclick = (e) => { const cb = e.target.closest('[data-cert-u]'); if (cb) certificadoDe(cb.dataset.certU, cb.dataset.certC); };
}
