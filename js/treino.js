// Treinamentos: tela do frentista, player das aulas (YouTube) e certificado com a logo 2B
import { ASSINATURA_CERTIFICADO } from "./config.js";
import { estado, registrarLog } from "./dados.js";
import { trocarMinhaSenha } from "./firebase.js";
import { buscarCursos, buscarProgresso, buscarCertificados, marcarAssistida, emitirCertificado, aulasEmOrdem, andamento, capaYoutube } from "./treino-dados.js";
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
            <p class="cert-texto">${posto ? `colaborador(a) do ${esc(posto)}, ` : ''}concluiu o treinamento</p>
            <p class="cert-curso">${esc(cert.curso)}</p>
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

// ---------- Tela do frentista ----------
let cursos = [], progresso = {}, certificados = {};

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
    await carregarFrentista();
}

async function carregarFrentista() {
    const u = estado.perfil.usuario;
    $('frentista-cursos').innerHTML = '<div class="esqueleto esqueleto-grande"></div><div class="esqueleto esqueleto-grande"></div>';
    try {
        [cursos, progresso, certificados] = await Promise.all([buscarCursos(), buscarProgresso(u), buscarCertificados(u)]);
    } catch (e) {
        console.error(e);
        $('frentista-cursos').innerHTML = '<p class="vazio-lista">Não foi possível carregar os cursos. Verifique a internet e toque em Atualizar.</p>';
        return;
    }
    cursos = cursos.filter(c => c.ativo !== false && aulasEmOrdem(c).length);
    desenharFrentista();
}

function desenharFrentista() {
    const lista = cursos.map(c => ({ c, a: andamento(c, progresso) }));
    const feitos = lista.filter(x => x.a.completo).length;
    $('frentista-resumo').textContent = cursos.length ? `${feitos} de ${cursos.length} concluído${cursos.length > 1 ? 's' : ''}` : '';
    $('frentista-cursos').innerHTML = lista.length ? lista.map(({ c, a }) => {
        const capa = aulasEmOrdem(c)[0]?.video;
        return `<button type="button" class="curso-card ${a.completo ? 'completo' : ''}" data-curso="${esc(c.id)}">
            <span class="curso-capa" ${capa ? `style="background-image:url('${capaYoutube(capa)}')"` : ''}><span class="curso-play">${icone(a.completo ? 'check' : 'play')}</span></span>
            <span class="curso-info">
                <strong>${esc(c.titulo)}</strong>
                ${c.descricao ? `<small>${esc(c.descricao)}</small>` : ''}
                <span class="curso-meta">${a.total} aula${a.total > 1 ? 's' : ''}${c.horas ? ' · ' + horasTxt(c.horas) : ''}</span>
                <span class="curso-progresso"><span style="width:${pctTxt(a.pct)}"></span></span>
                <span class="curso-estado">${a.completo ? `${icone('medalha')} Concluído` : a.feitas ? `${a.feitas} de ${a.total} aulas · continuar` : 'Começar'}</span>
            </span>
        </button>`;
    }).join('') : '<p class="vazio-lista">Nenhum curso disponível ainda. Quando o responsável pelos treinamentos publicar, eles aparecem aqui.</p>';

    const certs = Object.entries(certificados).sort((a, b) => (b[1].em || 0) - (a[1].em || 0));
    $('frentista-certificados').innerHTML = certs.length ? certs.map(([id, c]) => `<div class="cert-item">
        <span class="cert-item-icone">${icone('medalha')}</span>
        <span><strong>${esc(c.curso)}</strong><small>Concluído em ${dataExtenso(c.em)}${c.horas ? ' · ' + horasTxt(c.horas) : ''}</small></span>
        <button type="button" class="botao botao-secundario botao-mini" data-cert="${esc(id)}">${icone('baixar')} Baixar</button></div>`).join('')
        : '<p class="vazio-lista">Conclua um curso para ganhar o certificado.</p>';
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
        const a = andamento(curso, progresso);
        const cert = certificados[curso.id];
        fundo.innerHTML = `<div class="janela janela-curso" role="dialog" aria-modal="true">
            <div class="janela-topo"><div><p class="saudacao-dia">Curso${curso.horas ? ' · ' + horasTxt(curso.horas) : ''}</p><h2>${esc(curso.titulo)}</h2></div>
                <button type="button" class="botao-fechar" data-r="fechar" aria-label="Fechar">&times;</button></div>
            ${curso.descricao ? `<p class="dica">${esc(curso.descricao)}</p>` : ''}
            <div class="curso-andamento"><span class="curso-progresso"><span style="width:${pctTxt(a.pct)}"></span></span><b>${a.feitas} de ${a.total} aulas</b></div>
            ${a.completo ? `<div class="curso-parabens">${icone('medalha')}<span><strong>Parabéns! Você concluiu este curso.</strong><small>${cert ? 'Seu certificado está pronto.' : 'Gerando o certificado…'}</small></span>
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
        if (!andamento(curso, progresso).completo || certificados[curso.id]) return;
        try {
            certificados[curso.id] = await emitirCertificado(u, curso, estado.perfil.nome);
            registrarLog('treino_certificado', `Concluiu o curso "${curso.titulo}" e recebeu o certificado`);
            aviso('Parabéns! Curso concluído. Seu certificado está pronto.');
        } catch (e) { console.error(e); aviso('Curso concluído, mas o certificado não foi gerado: ' + e.message, 'erro'); }
        if (document.body.contains(fundo)) desenhar();
        desenharFrentista();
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
        if (e.target.closest('[data-r="cert"]')) imprimirCertificado(certificados[curso.id], estado.postoAtivo);
    });
    desenhar();
    verificarCertificado();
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
