// Treinamentos: tela do frentista, player das aulas (YouTube) e certificado com a logo 2B
import { ASSINATURA_CERTIFICADO } from "./config.js";
import { estado, registrarLog } from "./dados.js";
import { trocarMinhaSenha } from "./firebase.js";
import {
    buscarCursos, buscarProgresso, buscarCertificados, marcarAssistida, aulasEmOrdem, andamento, capaYoutube,
    modulosDe, andamentoModulo, emitirCertificadoModulo, nomeModulo, idModulo,
    buscarProvas, questoesEmOrdem, notaMinima, corrigirProva, registrarTentativa,
    buscarAvisos, avisoValido, buscarMeusVistos, marcarVisto, precisaTrocarSenha, registrarSenhaTrocada, SENHA_PADRAO
} from "./treino-dados.js";
import { $, esc, aviso, comEspera } from "./util.js";
import { icone } from "./icones.js";

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const dataExtenso = (ts) => { const d = new Date(Number(ts)); return `${d.getDate()} de ${MESES[d.getMonth()]} de ${d.getFullYear()}`; };
const horasTxt = (h) => { const n = Number(h) || 0; return n ? `${String(n).replace('.', ',')} ${n === 1 ? 'hora' : 'horas'}` : ''; };
export const pctTxt = (p) => Math.round(p * 100) + '%';

// ---------- Player do YouTube: só conta o tempo realmente assistido ----------
let apiYT = null;
function carregarApiYoutube() {
    if (window.YT?.Player) return Promise.resolve(window.YT);
    if (apiYT) return apiYT;
    apiYT = new Promise((ok, falha) => {
        const antes = window.onYouTubeIframeAPIReady;
        window.onYouTubeIframeAPIReady = () => { try { antes?.(); } catch (e) { /* */ } ok(window.YT); };
        const s = document.createElement('script');
        s.src = 'https://www.youtube.com/iframe_api';
        s.onerror = () => { apiYT = null; falha(new Error('YouTube indisponível')); };
        document.head.appendChild(s);
        setTimeout(() => { if (!window.YT?.Player) { apiYT = null; falha(new Error('YouTube demorou')); } }, 12000);
    });
    return apiYT;
}

// abre uma aula; aoConcluir() é chamado uma vez quando a pessoa assiste 90% do vídeo
export function abrirAula({ curso, aula, numero, total, jaAssistida = false, previa = false, aoConcluir = null, aoProxima = null }) {
    const fundo = document.createElement('div');
    fundo.className = 'janela-fundo';
    fundo.innerHTML = `<div class="janela janela-aula" role="dialog" aria-modal="true">
        <div class="janela-topo"><div><p class="saudacao-dia">${esc(curso.titulo)} · aula ${numero} de ${total}</p><h2>${esc(aula.titulo)}</h2></div>
            <button type="button" class="botao-fechar" data-r="fechar" aria-label="Fechar">&times;</button></div>
        <div class="aula-video"><div id="yt-aula"></div></div>
        ${aula.descricao ? `<p class="aula-descricao">${esc(aula.descricao)}</p>` : ''}
        <div class="aula-rodape">
            <div class="aula-status" id="aula-status">${previa ? 'Pré-visualização (não conta como assistida)' : jaAssistida ? `${icone('check')} Aula já concluída` : 'Assista o vídeo até o final para concluir a aula.'}</div>
            <div class="aula-barra ${jaAssistida || previa ? 'oculto' : ''}"><span id="aula-barra"></span></div>
            <div class="acoes">
                <button type="button" class="botao botao-claro" data-r="fechar">Fechar</button>
                ${aoProxima ? `<button type="button" class="botao botao-primario ${jaAssistida || previa ? '' : 'oculto'}" id="aula-proxima">Próxima aula ${icone('flecha')}</button>` : ''}
            </div>
        </div></div>`;
    document.body.appendChild(fundo);
    let player = null, relogio = null, concluida = jaAssistida, assistido = 0, ultimo = 0;
    const fechar = () => { clearInterval(relogio); try { player?.destroy(); } catch (e) { /* */ } fundo.remove(); };
    fundo.addEventListener('click', (e) => { if (e.target === fundo || e.target.closest('[data-r="fechar"]')) fechar(); });
    fundo.querySelector('#aula-proxima')?.addEventListener('click', () => { fechar(); aoProxima(); });

    const concluir = async () => {
        if (concluida || previa) return;
        concluida = true;
        clearInterval(relogio);
        $('aula-status').innerHTML = `${icone('check')} Aula concluída!`;
        $('aula-status').classList.add('ok');
        fundo.querySelector('.aula-barra')?.classList.add('oculto');
        fundo.querySelector('#aula-proxima')?.classList.remove('oculto');
        try { await aoConcluir?.(); } catch (e) { console.error(e); aviso('Não foi possível salvar a aula: ' + e.message, 'erro'); concluida = false; }
    };

    const id = aula.video;
    carregarApiYoutube().then(YT => {
        if (!document.body.contains(fundo)) return;
        player = new YT.Player('yt-aula', {
            videoId: id, host: 'https://www.youtube-nocookie.com',
            playerVars: { rel: 0, modestbranding: 1, playsinline: 1 },
            events: {
                onStateChange: (e) => {
                    if (e.data === 0 && !concluida && !previa) {   // terminou
                        const d = player.getDuration?.() || 0;
                        if (d && assistido >= d * 0.8) concluir();
                    }
                }
            }
        });
        if (concluida || previa) return;
        relogio = setInterval(() => {
            try {
                if (!player?.getPlayerState) return;
                const t = player.getCurrentTime() || 0, d = player.getDuration() || 0;
                if (player.getPlayerState() === 1) {
                    // só soma quando o vídeo andou normalmente (pular para frente não conta)
                    if (ultimo !== null && t > ultimo && t - ultimo <= 2.6) assistido += t - ultimo;
                    ultimo = t;
                } else ultimo = t;
                if (d > 0) {
                    const p = Math.min(1, assistido / (d * 0.9));
                    const barra = $('aula-barra'); if (barra) barra.style.width = pctTxt(p);
                    if (p >= 1) concluir();
                }
            } catch (e) { /* player ainda carregando */ }
        }, 1000);
    }).catch(() => {
        // sem a API do YouTube: mostra o vídeo e libera o botão de concluir
        const caixa = $('yt-aula');
        if (!caixa) return;
        caixa.outerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?rel=0&playsinline=1" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen title="${esc(aula.titulo)}"></iframe>`;
        if (concluida || previa) return;
        $('aula-status').innerHTML = `Depois de assistir até o final, toque em <button type="button" class="botao botao-secundario botao-mini" id="aula-concluir">${icone('check')} Já assisti</button>`;
        $('aula-concluir').onclick = concluir;
    });
}

// ---------- Certificado (A4 deitado, com a logo 2B) ----------
export function imprimirCertificado(cert, posto = '') {
    const area = document.createElement('div');
    area.id = 'certificado-impressao';
    area.innerHTML = `<div class="cert">
        <div class="cert-faixa"></div>
        <div class="cert-conteudo">
            <img src="img/logo-2b.png" alt="Rede 2B" class="cert-logo">
            <p class="cert-rede">Rede 2B de Postos</p>
            <h1>Certificado</h1>
            <p class="cert-sub">de conclusão de treinamento</p>
            <p class="cert-texto">Certificamos que</p>
            <p class="cert-nome">${esc(cert.nome)}</p>
            <p class="cert-texto">${posto ? `colaborador(a) do ${esc(posto)}, ` : ''}concluiu ${cert.modulo ? 'o módulo de treinamento' : 'o treinamento'}</p>
            <p class="cert-curso">${esc(cert.curso)}</p>
            ${cert.modulo && cert.cursos?.length ? `<p class="cert-cursos">${Object.values(cert.cursos).map(esc).join(' · ')}</p>` : ''}
            <p class="cert-texto">${cert.horas ? `com carga horária de ${horasTxt(cert.horas)}, ` : ''}em ${dataExtenso(cert.em)}.</p>
            <div class="cert-assinatura"><span></span><b>${esc(ASSINATURA_CERTIFICADO.nome)}</b><small>${esc(ASSINATURA_CERTIFICADO.cargo)}</small></div>
            <p class="cert-codigo">Código de verificação: ${esc(cert.codigo)}</p>
        </div>
    </div>`;
    document.getElementById('certificado-impressao')?.remove();
    document.body.appendChild(area);
    const img = area.querySelector('img');
    const ir = () => { window.print(); setTimeout(() => area.remove(), 1000); };
    if (img.complete) setTimeout(ir, 100); else { img.onload = ir; img.onerror = ir; }
}

// ---------- Anúncios e informações ----------
const linkar = (t) => esc(t).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
export function conteudoAviso(a) {
    return `${a.imagem ? `<img class="aviso-imagem" src="${esc(a.imagem)}" alt="">` : ''}
        ${a.video ? `<div class="aula-video"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(a.video)}?rel=0&playsinline=1" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen title="${esc(a.titulo)}"></iframe></div>` : ''}
        ${a.texto ? `<div class="aviso-texto">${linkar(a.texto)}</div>` : ''}`;
}
// abre o anúncio em tela cheia; aoVer() marca como visto
export function abrirAviso(a, { aoVer = null, primeiro = false } = {}) {
    const fundo = document.createElement('div');
    fundo.className = 'janela-fundo';
    fundo.innerHTML = `<div class="janela janela-aviso ${a.tipo === 'info' ? 'info' : ''}" role="dialog" aria-modal="true">
        <div class="janela-topo"><div><p class="saudacao-dia">${a.tipo === 'info' ? 'Informação' : primeiro ? 'Anúncio em destaque' : 'Anúncio'} · Rede 2B</p><h2>${esc(a.titulo)}</h2></div>
            <button type="button" class="botao-fechar" data-r="fechar" aria-label="Fechar">&times;</button></div>
        ${conteudoAviso(a)}
        <div class="acoes"><button type="button" class="botao botao-primario" data-r="fechar">${primeiro ? 'Entrar no portal' : 'Fechar'}</button></div></div>`;
    document.body.appendChild(fundo);
    fundo.addEventListener('click', (e) => { if (e.target === fundo || e.target.closest('[data-r="fechar"]')) fundo.remove(); });
    try { aoVer?.(); } catch (e) { /* */ }
    return fundo;
}

// ---------- Tela do frentista ----------
let cursos = [], progresso = {}, certificados = {}, provas = {}, avisos = [], vistos = {};

export async function abrirFrentista() {
    $('tela-frentista').classList.remove('oculto');
    const primeiro = String(estado.perfil.nome || '').split(' ')[0].toLowerCase();
    $('frentista-titulo').textContent = primeiro.charAt(0).toUpperCase() + primeiro.slice(1);
    $('frentista-posto').textContent = estado.postoAtivo || '';
    $('frentista-cursos').onclick = (e) => {
        const c = e.target.closest('[data-curso]');
        if (c) abrirCurso(c.dataset.curso);
    };
    $('frentista-certificados').onclick = (e) => {
        const b = e.target.closest('[data-cert]');
        if (b) imprimirCertificado(certificados[b.dataset.cert], estado.postoAtivo);
    };
    $('frentista-senha').onclick = trocarSenha;
    const clicarAviso = (e) => {
        const b = e.target.closest('[data-aviso]');
        if (!b) return;
        const a = avisos.find(x => x.id === b.dataset.aviso);
        if (a) abrirAviso(a, { aoVer: () => verAviso(a) });
    };
    $('frentista-avisos').onclick = clicarAviso;
    $('frentista-infos').onclick = clicarAviso;
    let trocar = false;
    try { trocar = await precisaTrocarSenha(estado.perfil); } catch (e) { console.warn(e); }
    if (trocar) await primeiraSenha();
    await carregarFrentista();
    mostrarDestaque();
}

async function carregarFrentista() {
    const u = estado.perfil.usuario;
    $('frentista-cursos').innerHTML = '<div class="esqueleto esqueleto-grande"></div><div class="esqueleto esqueleto-grande"></div>';
    try {
        [cursos, progresso, certificados, provas, avisos, vistos] = await Promise.all([
            buscarCursos(), buscarProgresso(u), buscarCertificados(u), buscarProvas(u).catch(() => ({})),
            buscarAvisos().catch(() => []), buscarMeusVistos(u).catch(() => ({}))]);
    } catch (e) {
        console.error(e);
        $('frentista-cursos').innerHTML = '<p class="vazio-lista">Não foi possível carregar os cursos. Verifique a internet e toque em Atualizar.</p>';
        return;
    }
    cursos = cursos.filter(c => c.ativo !== false && aulasEmOrdem(c).length);
    avisos = avisos.filter(a => avisoValido(a, estado.postoAtivo));
    desenharFrentista();
    await conferirModulos();
}

// Emite o certificado de cada módulo que a pessoa já concluiu (todos os cursos publicados do módulo)
async function conferirModulos(cursoAtual = null) {
    const u = estado.perfil.usuario;
    for (const mod of modulosDe(cursos)) {
        const am = andamentoModulo(mod, progresso, provas);
        if (!am.completo || certificados[mod.id]) continue;
        try {
            certificados[mod.id] = await emitirCertificadoModulo(u, mod, estado.perfil.nome, am.media);
            registrarLog('treino_certificado', `Concluiu o módulo "${mod.nome}" (${mod.cursos.length} curso${mod.cursos.length > 1 ? 's' : ''}) e recebeu o certificado`);
            aviso(`Parabéns! Você concluiu o módulo ${mod.nome}. Seu certificado está pronto.`);
        } catch (e) { console.error(e); if (cursoAtual) aviso('Módulo concluído, mas o certificado não foi gerado: ' + e.message, 'erro'); }
    }
    desenharFrentista();
}

async function verAviso(a) {
    if (vistos[a.id]) return;
    vistos[a.id] = Date.now();
    desenharAvisos();
    try { await marcarVisto(estado.perfil.usuario, a.id); } catch (e) { console.warn('visto não salvo', e); }
}

// O anúncio em destaque é a primeira coisa que aparece ao abrir o portal (uma vez por entrada)
function mostrarDestaque() {
    const d = avisos.find(a => a.destaque && a.tipo !== 'info');
    if (!d) return;
    const chave = 'portal-destaque-' + d.id;
    try { if (sessionStorage.getItem(chave)) return; sessionStorage.setItem(chave, '1'); } catch (e) { /* */ }
    abrirAviso(d, { aoVer: () => verAviso(d), primeiro: true });
}

function cartaoAviso(a) {
    const novo = !vistos[a.id];
    return `<button type="button" class="aviso-card ${a.destaque ? 'destaque' : ''}" data-aviso="${esc(a.id)}">
        ${a.imagem ? `<span class="aviso-card-img" style="background-image:url('${esc(a.imagem)}')"></span>` : a.video ? `<span class="aviso-card-img" style="background-image:url('${capaYoutube(a.video)}')"><span class="curso-play">${icone('play')}</span></span>` : ''}
        <span class="aviso-card-info">
            <span class="aviso-card-topo">${novo ? '<span class="chip chip-vermelho">Novo</span>' : ''}${a.destaque ? '<span class="chip chip-amarelo">Destaque</span>' : ''}<small>${new Date(Number(a.criadoEm || Date.now())).toLocaleDateString('pt-BR')}</small></span>
            <strong>${esc(a.titulo)}</strong>
            ${a.texto ? `<small class="aviso-card-texto">${esc(a.texto.slice(0, 140))}${a.texto.length > 140 ? '…' : ''}</small>` : ''}
        </span></button>`;
}

function desenharAvisos() {
    const anuncios = avisos.filter(a => a.tipo !== 'info'), infos = avisos.filter(a => a.tipo === 'info');
    const novos = anuncios.filter(a => !vistos[a.id]).length;
    $('frentista-avisos-resumo').textContent = novos ? `${novos} novo${novos > 1 ? 's' : ''}` : '';
    $('frentista-avisos-resumo').classList.toggle('oculto', !novos);
    $('frentista-avisos').innerHTML = anuncios.length ? anuncios.map(cartaoAviso).join('') : '<p class="vazio-lista">Nenhum anúncio no momento.</p>';
    $('frentista-infos').innerHTML = infos.length ? infos.map(cartaoAviso).join('') : '<p class="vazio-lista">Nenhuma informação publicada ainda.</p>';
}

function desenharFrentista() {
    desenharAvisos();
    const lista = cursos.map(c => ({ c, a: andamento(c, progresso, provas) }));
    const feitos = lista.filter(x => x.a.completo).length;
    $('frentista-resumo').textContent = cursos.length ? `${feitos} de ${cursos.length} concluído${cursos.length > 1 ? 's' : ''}` : '';
    const cartao = ({ c, a }) => {
        const capa = aulasEmOrdem(c)[0]?.video;
        return `<button type="button" class="curso-card ${a.completo ? 'completo' : ''}" data-curso="${esc(c.id)}">
            <span class="curso-capa" ${capa ? `style="background-image:url('${capaYoutube(capa)}')"` : ''}><span class="curso-play">${icone(a.completo ? 'check' : 'play')}</span></span>
            <span class="curso-info">
                <strong>${esc(c.titulo)}</strong>
                ${c.descricao ? `<small>${esc(c.descricao)}</small>` : ''}
                <span class="curso-meta">${a.total} aula${a.total > 1 ? 's' : ''}</span>
                <span class="curso-progresso"><span style="width:${pctTxt(a.pct)}"></span></span>
                <span class="curso-estado">${a.completo ? `${icone('medalha')} Concluído` : a.faltaProva ? `${icone('lapis')} Falta a prova` : a.feitas ? `${a.feitas} de ${a.total} aulas · continuar` : 'Começar'}</span>
            </span>
        </button>`;
    };
    $('frentista-cursos').innerHTML = lista.length ? modulosDe(cursos).map(mod => {
        const am = andamentoModulo(mod, progresso, provas);
        return `<div class="modulo-bloco"><div class="modulo-cabeca"><span><small>Módulo</small><strong>${esc(mod.nome)}</strong></span>
            <span class="chip ${am.completo ? 'chip-verde' : am.feitos ? 'chip-amarelo' : 'chip-cinza'}">${am.completo ? `${icone('medalha')} Certificado conquistado` : `${am.feitos} de ${am.total} curso${am.total > 1 ? 's' : ''} · certificado ao concluir todos`}</span></div>
            <div class="modulo-cursos">${mod.cursos.map(c => cartao(lista.find(x => x.c === c))).join('')}</div></div>`;
    }).join('') : '<p class="vazio-lista">Nenhum curso disponível ainda. Quando o responsável pelos treinamentos publicar, eles aparecem aqui.</p>';

    const certs = Object.entries(certificados).sort((a, b) => (b[1].em || 0) - (a[1].em || 0));
    $('frentista-certificados').innerHTML = certs.length ? certs.map(([id, c]) => `<div class="cert-item">
        <span class="cert-item-icone">${icone('medalha')}</span>
        <span><strong>${c.modulo ? 'Módulo ' : ''}${esc(c.curso)}</strong><small>Concluído em ${dataExtenso(c.em)}${c.horas ? ' · ' + horasTxt(c.horas) : ''}${c.nota !== undefined ? ` · nota ${c.nota}${c.modulo ? ' (média)' : ''}` : ''}</small></span>
        <button type="button" class="botao botao-secundario botao-mini" data-cert="${esc(id)}">${icone('baixar')} Baixar</button></div>`).join('')
        : '<p class="vazio-lista">Conclua todos os cursos de um módulo para ganhar o certificado.</p>';
}

function abrirCurso(idCurso) {
    const curso = cursos.find(c => c.id === idCurso);
    if (!curso) return;
    const u = estado.perfil.usuario;
    const fundo = document.createElement('div');
    fundo.className = 'janela-fundo';
    document.body.appendChild(fundo);
    const fechar = () => fundo.remove();
    fundo.addEventListener('click', (e) => { if (e.target === fundo || e.target.closest('[data-r="fechar"]')) fechar(); });

    const desenhar = () => {
        const aulas = aulasEmOrdem(curso);
        const a = andamento(curso, progresso, provas);
        const mod = modulosDe(cursos).find(m => m.nome === nomeModulo(curso));
        const am = mod ? andamentoModulo(mod, progresso, provas) : null;
        const cert = mod ? certificados[mod.id] : null;
        const faltam = am ? am.total - am.feitos : 0;
        const nq = questoesEmOrdem(curso).length;
        fundo.innerHTML = `<div class="janela janela-curso" role="dialog" aria-modal="true">
            <div class="janela-topo"><div><p class="saudacao-dia">Módulo ${esc(nomeModulo(curso))}</p><h2>${esc(curso.titulo)}</h2></div>
                <button type="button" class="botao-fechar" data-r="fechar" aria-label="Fechar">&times;</button></div>
            ${curso.descricao ? `<p class="dica">${esc(curso.descricao)}</p>` : ''}
            <div class="curso-andamento"><span class="curso-progresso"><span style="width:${pctTxt(a.pct)}"></span></span><b>${a.feitas} de ${a.total} aulas${a.prova ? (a.aprovado ? ' · prova ✓' : ' · prova') : ''}</b></div>
            ${a.faltaProva ? `<div class="curso-prova">${icone('lapis')}<span><strong>Aulas assistidas! Agora faça a prova.</strong><small>${nq} pergunta${nq > 1 ? 's' : ''} · precisa acertar ${notaMinima(curso)}%${a.tentativas ? ` · você já tentou ${a.tentativas} vez${a.tentativas > 1 ? 'es' : ''} (melhor nota ${a.nota}%)` : ''}</small></span>
                <button type="button" class="botao botao-primario" data-r="prova">Fazer a prova</button></div>` : ''}
            ${a.prova && !a.assistiu ? `<p class="dica">${icone('lapis')} No final tem uma prova com ${nq} pergunta${nq > 1 ? 's' : ''}. Assista com atenção.</p>` : ''}
            ${a.completo ? `<div class="curso-parabens">${icone('medalha')}<span><strong>Parabéns! Você concluiu este curso.</strong><small>${a.prova && a.nota !== null ? `Nota na prova: ${a.nota}%. ` : ''}${cert ? `Você concluiu o módulo ${esc(mod.nome)}: o certificado está pronto.` : am?.completo ? 'Gerando o certificado do módulo…' : `Falta${faltam > 1 ? 'm' : ''} ${faltam} curso${faltam > 1 ? 's' : ''} do módulo ${esc(nomeModulo(curso))} para o certificado.`}</small></span>
                ${cert ? `<button type="button" class="botao botao-primario" data-r="cert">${icone('baixar')} Baixar certificado</button>` : ''}</div>` : ''}
            <ol class="aulas-lista">${aulas.map((x, i) => {
                const feita = !!progresso[curso.id]?.[x.id];
                return `<li><button type="button" class="aula-item ${feita ? 'feita' : ''}" data-aula="${esc(x.id)}">
                    <span class="aula-capa" style="background-image:url('${capaYoutube(x.video)}')"><span>${icone(feita ? 'check' : 'play')}</span></span>
                    <span class="aula-nome"><small>Aula ${i + 1}</small><strong>${esc(x.titulo)}</strong></span>
                    <span class="chip ${feita ? 'chip-verde' : 'chip-cinza'}">${feita ? 'Assistida' : 'Assistir'}</span>
                </button></li>`;
            }).join('')}</ol></div>`;
    };
    const verificarCertificado = async () => {
        const a = andamento(curso, progresso, provas);
        if (!a.completo) return;
        const mod = modulosDe(cursos).find(m => m.nome === nomeModulo(curso));
        if (mod && !andamentoModulo(mod, progresso, provas).completo) {
            const am = andamentoModulo(mod, progresso, provas), f = am.total - am.feitos;
            registrarLog('treino_curso_concluido', `Concluiu o curso "${curso.titulo}" (módulo ${mod.nome}: ${am.feitos} de ${am.total})`);
            aviso(`Curso concluído! Falta${f > 1 ? 'm' : ''} ${f} curso${f > 1 ? 's' : ''} do módulo ${mod.nome} para o certificado.`);
        }
        await conferirModulos(curso);
        if (document.body.contains(fundo)) desenhar();
    };
    const tocar = (i) => {
        const aulas = aulasEmOrdem(curso);
        const aula = aulas[i];
        if (!aula) return;
        abrirAula({
            curso, aula, numero: i + 1, total: aulas.length,
            jaAssistida: !!progresso[curso.id]?.[aula.id],
            aoConcluir: async () => {
                await marcarAssistida(u, curso.id, aula.id);
                progresso[curso.id] = { ...(progresso[curso.id] || {}), [aula.id]: Date.now() };
                if (document.body.contains(fundo)) desenhar();
                desenharFrentista();
                await verificarCertificado();
            },
            aoProxima: i + 1 < aulas.length ? () => tocar(i + 1) : null
        });
    };
    fundo.addEventListener('click', (e) => {
        const b = e.target.closest('[data-aula]');
        if (b) tocar(aulasEmOrdem(curso).findIndex(x => x.id === b.dataset.aula));
        if (e.target.closest('[data-r="cert"]')) imprimirCertificado(certificados[idModulo(nomeModulo(curso))], estado.postoAtivo);
        if (e.target.closest('[data-r="prova"]')) abrirProva(curso, async (r) => {
            await registrarTentativa(u, curso, r);
            const p = provas[curso.id] ||= {};
            p.tentativas = { ...(p.tentativas || {}), ['t' + Date.now()]: { ...r, em: Date.now() } };
            if (r.aprovado) Object.assign(p, { aprovado: true, nota: r.nota });
            registrarLog('treino_prova', `Prova do curso "${curso.titulo}": ${r.nota}% (${r.aprovado ? 'aprovado' : 'não passou'})`);
            if (document.body.contains(fundo)) desenhar();
            desenharFrentista();
            if (r.aprovado) await verificarCertificado();
        });
    });
    desenhar();
    verificarCertificado();
}

// ---------- Prova (perguntas e alternativas em ordem embaralhada) ----------
const embaralhar = (l) => { const a = [...l]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
function abrirProva(curso, aoTerminar) {
    const qs = embaralhar(questoesEmOrdem(curso)).map(q => ({ ...q, ordemAlt: embaralhar(q.alternativas.map((t, i) => ({ t, i })).filter(x => String(x.t).trim())) }));
    const fundo = document.createElement('div');
    fundo.className = 'janela-fundo';
    fundo.innerHTML = `<div class="janela janela-prova" role="dialog" aria-modal="true">
        <div class="janela-topo"><div><p class="saudacao-dia">Prova · ${esc(curso.titulo)}</p><h2>${qs.length} pergunta${qs.length > 1 ? 's' : ''}</h2></div>
            <button type="button" class="botao-fechar" data-r="fechar" aria-label="Fechar">&times;</button></div>
        <p class="dica">Marque uma resposta em cada pergunta. Para passar, acerte pelo menos ${notaMinima(curso)}%.</p>
        <form id="form-prova" class="prova">
            ${qs.map((q, n) => `<fieldset class="prova-questao" data-q="${esc(q.id)}">
                <legend><b>${n + 1}.</b> ${esc(q.texto)}</legend>
                ${q.ordemAlt.map(x => `<label class="prova-alt"><input type="radio" name="q-${esc(q.id)}" value="${x.i}"><span>${esc(x.t)}</span></label>`).join('')}
            </fieldset>`).join('')}
            <div class="acoes"><button type="button" class="botao botao-claro" data-r="fechar">Sair</button><button type="submit" class="botao botao-primario">${icone('check')} Enviar respostas</button></div>
        </form></div>`;
    document.body.appendChild(fundo);
    const fechar = () => fundo.remove();
    fundo.addEventListener('click', (e) => { if (e.target === fundo || e.target.closest('[data-r="fechar"]')) fechar(); });
    fundo.querySelector('#form-prova').addEventListener('change', (e) => e.target.closest('.prova-questao')?.classList.remove('falta'));
    fundo.querySelector('#form-prova').onsubmit = async (e) => {
        e.preventDefault();
        const resp = {};
        qs.forEach(q => { const m = fundo.querySelector(`input[name="q-${CSS.escape(q.id)}"]:checked`); if (m) resp[q.id] = Number(m.value); });
        const falta = qs.findIndex(q => !(q.id in resp));
        if (falta >= 0) {
            fundo.querySelectorAll('.prova-questao').forEach(f => f.classList.toggle('falta', !(f.dataset.q in resp)));
            fundo.querySelectorAll('.prova-questao')[falta].scrollIntoView({ behavior: 'smooth', block: 'center' });
            return aviso(`Responda a pergunta ${falta + 1}.`, 'erro');
        }
        const r = corrigirProva(curso, resp);
        await comEspera(e.submitter, async () => {
            try { await aoTerminar(r); }
            catch (err) { console.error(err); return aviso('A prova não foi salva: ' + err.message, 'erro'); }
            fundo.querySelector('.janela').innerHTML = `<div class="prova-resultado ${r.aprovado ? 'ok' : ''}">
                <span class="prova-nota">${r.nota}%</span>
                <h2>${r.aprovado ? 'Aprovado! 🎉' : 'Ainda não foi dessa vez'}</h2>
                <p>Você acertou ${r.acertos} de ${r.total} pergunta${r.total > 1 ? 's' : ''}.${r.aprovado ? ' Seu certificado já está pronto.' : ` Para passar precisa de ${notaMinima(curso)}%. Reveja as aulas e tente de novo.`}</p>
                <div class="acoes"><button type="button" class="botao botao-primario" data-r="fechar">${r.aprovado ? 'Ver certificado' : 'Voltar ao curso'}</button></div></div>`;
        });
    };
}

// Primeiro acesso: só entra no portal depois de criar a própria senha
function primeiraSenha() {
    return new Promise(ok => {
        const fundo = document.createElement('div');
        fundo.className = 'janela-fundo';
        fundo.innerHTML = `<div class="janela janela-pequena" role="dialog" aria-modal="true">
            <div class="janela-topo"><div><p class="saudacao-dia">Primeiro acesso</p><h2>Crie a sua senha</h2></div></div>
            <p class="dica">Bem-vindo(a) ao Portal do Frentista! Para continuar, troque a senha ${esc(SENHA_PADRAO)} por uma só sua. Guarde bem: é com ela que você vai entrar daqui pra frente.</p>
            <form id="form-primeira" class="pilha">
                <div><label class="rotulo" for="p-senha">Nova senha</label><input type="password" id="p-senha" class="campo" minlength="6" required autocomplete="new-password" placeholder="Pelo menos 6 caracteres"></div>
                <div><label class="rotulo" for="p-conf">Repita a nova senha</label><input type="password" id="p-conf" class="campo" minlength="6" required autocomplete="new-password"></div>
                <div class="acoes"><button type="button" class="botao botao-claro" data-acao="sair">Sair</button><button type="submit" class="botao botao-primario">${icone('check')} Criar senha e entrar</button></div>
            </form></div>`;
        document.body.appendChild(fundo);
        $('form-primeira').onsubmit = async (e) => {
            e.preventDefault();
            const a = $('p-senha').value, b = $('p-conf').value;
            if (a.length < 6) return aviso('A senha precisa ter pelo menos 6 caracteres.', 'erro');
            if (a === SENHA_PADRAO) return aviso('Escolha uma senha diferente da senha do primeiro acesso.', 'erro');
            if (a !== b) return aviso('As duas senhas não são iguais.', 'erro');
            await comEspera(e.submitter, async () => {
                try {
                    await trocarMinhaSenha(a);
                    await registrarSenhaTrocada(estado.perfil.usuario);
                    registrarLog('treino_senha', 'Criou a própria senha no primeiro acesso');
                    aviso('Senha criada! Use ela nas próximas vezes.');
                    fundo.remove(); ok();
                } catch (err) {
                    console.error(err);
                    aviso(err?.code === 'auth/requires-recent-login' ? 'Saia e entre de novo para criar a senha.' : 'Não foi possível criar a senha: ' + (err.code || err.message), 'erro');
                }
            });
        };
    });
}

function trocarSenha() {
    const fundo = document.createElement('div');
    fundo.className = 'janela-fundo';
    fundo.innerHTML = `<div class="janela janela-pequena" role="dialog" aria-modal="true">
        <div class="janela-topo"><div><h2>Trocar minha senha</h2></div><button type="button" class="botao-fechar" data-r="fechar" aria-label="Fechar">&times;</button></div>
        <form id="form-senha" class="pilha">
            <div><label class="rotulo" for="senha-nova">Nova senha</label><input type="password" id="senha-nova" class="campo" minlength="6" required autocomplete="new-password" placeholder="Pelo menos 6 caracteres"></div>
            <div><label class="rotulo" for="senha-conf">Repita a nova senha</label><input type="password" id="senha-conf" class="campo" minlength="6" required autocomplete="new-password"></div>
            <div class="acoes"><button type="button" class="botao botao-claro" data-r="fechar">Voltar</button><button type="submit" class="botao botao-primario">${icone('check')} Salvar</button></div>
        </form></div>`;
    document.body.appendChild(fundo);
    const fechar = () => fundo.remove();
    fundo.addEventListener('click', (e) => { if (e.target === fundo || e.target.closest('[data-r="fechar"]')) fechar(); });
    $('form-senha').onsubmit = async (e) => {
        e.preventDefault();
        const a = $('senha-nova').value, b = $('senha-conf').value;
        if (a.length < 6) return aviso('A senha precisa ter pelo menos 6 caracteres.', 'erro');
        if (a !== b) return aviso('As duas senhas não são iguais.', 'erro');
        await comEspera(e.submitter, async () => {
            try { await trocarMinhaSenha(a); registrarLog('treino_senha', 'Trocou a própria senha'); aviso('Senha trocada!'); fechar(); }
            catch (err) {
                console.error(err);
                aviso(err?.code === 'auth/requires-recent-login' ? 'Por segurança, saia e entre de novo no sistema antes de trocar a senha.' : 'Não foi possível trocar a senha: ' + (err.code || err.message), 'erro');
            }
        });
    };
}
