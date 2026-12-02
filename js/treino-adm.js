// Treinamentos: aba do administrador/gestor (cursos e equipe) e seção do gerente (andamento da equipe)
import { slugPostos } from "./config.js";
import { estado, registrarLog } from "./dados.js";
import {
    buscarCursos, salvarCurso, excluirCurso, novoIdCurso, novoIdAula, aulasEmOrdem, andamento, idYoutube, capaYoutube,
    buscarFrentistas, cadastrarFrentista, redefinirSenha, editarFrentista, desligarFrentista, limparUsuario,
    buscarProgresso, buscarCertificados, buscarTodoProgresso, buscarTodosCertificados
} from "./treino-dados.js";
import { abrirAula, imprimirCertificado, pctTxt } from "./treino.js";
import { $, esc, aviso, comEspera, confirmar } from "./util.js";
import { icone } from "./icones.js";

const ehAdmin = () => estado.perfil?.papel === 'admin';
const dataCurta = (ts) => ts ? new Date(Number(ts)).toLocaleDateString('pt-BR') : '';
let cursos = [], equipe = [], progresso = {}, certificados = {};

// ================= Aba "Treinamentos" (gestor e administrador) =================
let iniciada = false;
export function iniciarTreinoGestor() {
    if (iniciada) return carregarTreinoGestor();
    iniciada = true;
    $('treino-admin-cursos').classList.toggle('oculto', !ehAdmin());
    $('treino-admin-equipe').classList.toggle('oculto', !ehAdmin());
    $('treino-novo-curso').onclick = () => editarCurso(null);
    $('treino-posto').innerHTML = '<option value="">Todos os postos</option>' + estado.postos.map(p => `<option>${esc(p)}</option>`).join('');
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
    $('treino-equipe').innerHTML = '<div class="esqueleto"></div><div class="esqueleto"></div>';
    try {
        [cursos, equipe, progresso, certificados] = await Promise.all([buscarCursos(), buscarFrentistas(), buscarTodoProgresso(), buscarTodosCertificados()]);
    } catch (e) {
        console.error(e);
        $('treino-equipe').innerHTML = '<p class="vazio-lista">Não foi possível carregar os treinamentos. Se acabou de atualizar o sistema, as regras do banco precisam ser publicadas.</p>';
        $('treino-cursos').innerHTML = '';
        return;
    }
    equipe = equipe.filter(f => ehAdmin() || estado.postos.includes(f.posto));
    desenharCursos();
    desenharEquipeGestor();
}

function desenharCursos() {
    const ativos = cursos.filter(c => c.ativo !== false).length;
    $('treino-cursos-resumo').textContent = cursos.length ? `${ativos} curso${ativos === 1 ? '' : 's'} publicado${ativos === 1 ? '' : 's'}` : 'Nenhum curso';
    $('treino-cursos').innerHTML = cursos.length ? cursos.map(c => {
        const aulas = aulasEmOrdem(c);
        const ativosEq = equipe.filter(f => f.ativo !== false);
        const concl = ativosEq.filter(f => andamento(c, progresso[f.usuario]).completo).length;
        return `<div class="treino-curso ${c.ativo === false ? 'inativo' : ''}">
            <span class="treino-capa" ${aulas[0] ? `style="background-image:url('${capaYoutube(aulas[0].video)}')"` : ''}></span>
            <span class="treino-curso-info"><strong>${esc(c.titulo)}</strong>
                <small>${aulas.length} aula${aulas.length === 1 ? '' : 's'}${c.horas ? ` · ${String(c.horas).replace('.', ',')} h` : ''} · ${concl} de ${ativosEq.length} frentista${ativosEq.length === 1 ? '' : 's'} concluíram</small>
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
                <div><label class="rotulo" for="cur-horas">Carga horária (horas, vai no certificado)</label><input id="cur-horas" type="number" min="0" max="200" step="0.5" inputmode="decimal" class="campo" placeholder="Ex.: 2" value="${esc(curso?.horas ?? '')}"></div>
                <label class="caixa-marcar cur-ativo"><input type="checkbox" id="cur-ativo" ${curso?.ativo === false ? '' : 'checked'}> Publicado (os frentistas já veem)</label>
            </div>
            <h4 class="rotulo-lista">Aulas <small>cole o link do vídeo no YouTube (pode ser "não listado")</small></h4>
            <div id="cur-aulas" class="cur-aulas"></div>
            <button type="button" class="botao botao-claro" id="cur-mais">${icone('mais')} Adicionar aula</button>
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
        const novo = {
            titulo, descricao: $('cur-desc').value.trim(), horas: Number($('cur-horas').value) || 0,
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
        const posto = $('fr-posto').value, senha = $('fr-senha').value;
        if (nome.length < 3) return aviso('Escreva o nome completo do frentista.', 'erro');
        if (!/^[a-z0-9_]{3,30}$/.test(usuario)) return aviso('O usuário precisa ter de 3 a 30 letras ou números, sem espaço.', 'erro');
        if (senha.length < 6) return aviso('A senha precisa ter pelo menos 6 caracteres.', 'erro');
        await comEspera(e.submitter, async () => {
            try {
                await cadastrarFrentista({ usuario, nome, posto, senha }, estado.perfil.nome);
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
    const texto = `Olá, ${nome.split(' ')[0]}! Seu acesso aos treinamentos da Rede 2B:\n\nSite: ${location.origin}${location.pathname}\nNa tela de entrada, toque em "Frentista".\nUsuário: ${usuario}\nSenha: ${senha}\n\nDepois de entrar você pode trocar a senha.`;
    return new Promise(ok => {
        const fundo = document.createElement('div');
        fundo.className = 'janela-fundo';
        fundo.innerHTML = `<div class="janela janela-pequena" role="dialog" aria-modal="true">
            <div class="janela-topo"><div><p class="saudacao-dia">${esc(titulo)}</p><h2>${esc(nome)}</h2></div><button type="button" class="botao-fechar" data-r="fechar" aria-label="Fechar">&times;</button></div>
            <p class="dica">Envie estes dados para o frentista. A senha não fica guardada no sistema, então anote ou envie agora.</p>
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
    $('treino-equipe-resumo').textContent = `${ativos.length} frentista${ativos.length === 1 ? '' : 's'}`;
    $('treino-equipe').innerHTML = desenharEquipe(lista, { admin: ehAdmin(), mostrarPosto: !posto });
}

// usado também pelo gerente
export function desenharEquipe(lista, { admin = false, mostrarPosto = false } = {}) {
    const publicados = cursos.filter(c => c.ativo !== false && aulasEmOrdem(c).length);
    if (!lista.length) return '<p class="vazio-lista">Nenhum frentista cadastrado.</p>';
    return lista.map(f => {
        const prog = progresso[f.usuario] || {}, certs = certificados[f.usuario] || {};
        const feitos = publicados.filter(c => andamento(c, prog).completo).length;
        const pctGeral = publicados.length ? publicados.reduce((s, c) => s + andamento(c, prog).pct, 0) / publicados.length : 0;
        return `<details class="frentista ${f.ativo === false ? 'desligado' : ''}">
            <summary>
                <span class="avatar">${esc(String(f.nome).charAt(0))}</span>
                <span class="frentista-nome"><strong>${esc(f.nome)}</strong><small>${mostrarPosto ? esc(f.posto) + ' · ' : ''}usuário: ${esc(f.usuario)}${f.ativo === false ? ' · desligado' : ''}</small></span>
                <span class="frentista-progresso"><span class="curso-progresso"><span style="width:${pctTxt(pctGeral)}"></span></span><small>${feitos} de ${publicados.length} curso${publicados.length === 1 ? '' : 's'}</small></span>
            </summary>
            <div class="frentista-detalhe">
                ${publicados.length ? `<ul class="frentista-cursos">${publicados.map(c => {
                    const a = andamento(c, prog), cert = certs[c.id];
                    return `<li><span>${esc(c.titulo)}</span><span class="chip ${a.completo ? 'chip-verde' : a.feitas ? 'chip-amarelo' : 'chip-cinza'}">${a.completo ? 'Concluído' : `${a.feitas}/${a.total} aulas`}</span>
                        ${cert ? `<button type="button" class="botao botao-claro botao-mini" data-cert-u="${esc(f.usuario)}" data-cert-c="${esc(c.id)}" title="Certificado de ${dataCurta(cert.em)}">${icone('medalha')} Certificado</button>` : ''}</li>`;
                }).join('')}</ul>` : '<p class="vazio-lista">Nenhum curso publicado.</p>'}
                ${admin ? `<div class="acoes frentista-acoes">
                    <button type="button" class="botao botao-claro botao-mini" data-f="editar" data-u="${esc(f.usuario)}">${icone('lapis')} Nome / posto</button>
                    <button type="button" class="botao botao-claro botao-mini" data-f="senha" data-u="${esc(f.usuario)}">${f.ativo === false ? 'Reativar com nova senha' : 'Nova senha'}</button>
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
    janelaSimples(f.nome, f.ativo === false ? 'Reativar com nova senha' : 'Nova senha',
        `<p class="dica">A senha antiga deixa de funcionar. As aulas assistidas e os certificados continuam.</p>
        <div><label class="rotulo" for="fr-nova">Nova senha</label><input id="fr-nova" class="campo" minlength="6" required autocomplete="off" placeholder="Pelo menos 6 caracteres"></div>`,
        async (fechar) => {
            const senha = $('fr-nova').value;
            if (senha.length < 6) return aviso('A senha precisa ter pelo menos 6 caracteres.', 'erro');
            try {
                await redefinirSenha(f, senha);
                registrarLog('treino_frentista', `Nova senha para o frentista ${f.nome} (${f.usuario})`, { posto: f.posto });
                fechar();
                await mostrarAcesso(f.nome, f.usuario, senha, 'Nova senha criada');
                carregarTreinoGestor();
            } catch (err) { console.error(err); aviso(erroLogin(err), 'erro'); }
        });
}

function editarDados(f) {
    janelaSimples(f.nome, 'Nome e posto',
        `<div><label class="rotulo" for="fr-ed-nome">Nome</label><input id="fr-ed-nome" class="campo" maxlength="80" required value="${esc(f.nome)}"></div>
        <div><label class="rotulo" for="fr-ed-posto">Posto</label><select id="fr-ed-posto" class="campo">${Object.keys(slugPostos).map(p => `<option ${p === f.posto ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></div>`,
        async (fechar) => {
            const nome = $('fr-ed-nome').value.trim().replace(/\s+/g, ' ').toUpperCase();
            const posto = $('fr-ed-posto').value;
            if (nome.length < 3) return aviso('Escreva o nome.', 'erro');
            try {
                await editarFrentista(f, nome, posto);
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
        const dados = await Promise.all(equipe.map(f => Promise.all([buscarProgresso(f.usuario), buscarCertificados(f.usuario)])));
        progresso = {}; certificados = {};
        equipe.forEach((f, i) => { progresso[f.usuario] = dados[i][0]; certificados[f.usuario] = dados[i][1]; });
    } catch (e) {
        console.error(e);
        caixa.innerHTML = '<p class="vazio-lista">Não foi possível carregar os treinamentos.</p>';
        return;
    }
    const publicados = cursos.filter(c => c.ativo !== false && aulasEmOrdem(c).length);
    const emDia = equipe.filter(f => publicados.length && publicados.every(c => andamento(c, progresso[f.usuario]).completo)).length;
    $('gerente-treino-resumo').textContent = equipe.length ? `${emDia} de ${equipe.length} em dia` : '';
    caixa.innerHTML = equipe.length ? desenharEquipe(equipe) : '<p class="vazio-lista">Nenhum frentista deste posto foi cadastrado nos treinamentos ainda. Fale com o responsável pelos treinamentos.</p>';
    caixa.onclick = (e) => { const cb = e.target.closest('[data-cert-u]'); if (cb) certificadoDe(cb.dataset.certU, cb.dataset.certC); };
}
