// Aplicativo instalável (celular e computador)
import { aviso, informar } from "./util.js";
import { icone } from "./icones.js";

let pedidoDeInstalacao = null;

const ehIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const jaInstalado = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function mostrarBotoes(mostrar) {
    document.querySelectorAll('[data-acao="instalar"]').forEach(b => b.classList.toggle('oculto', !mostrar));
}

export function iniciarInstalacao() {
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('sw.js').then(vigiarVersaoNova).catch(e => console.warn('Service worker não registrado', e));
    }
    if (jaInstalado()) return;

    // Chrome, Edge e Android avisam quando o app pode ser instalado
    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        pedidoDeInstalacao = e;
        mostrarBotoes(true);
    });
    window.addEventListener('appinstalled', () => {
        pedidoDeInstalacao = null;
        mostrarBotoes(false);
        aviso('Aplicativo instalado! Agora ele aparece junto dos seus outros apps.');
    });
    // No iPhone a instalação é pelo botão Compartilhar do Safari
    if (ehIOS) mostrarBotoes(true);
}

export async function instalar() {
    if (pedidoDeInstalacao) {
        pedidoDeInstalacao.prompt();
        const { outcome } = await pedidoDeInstalacao.userChoice;
        pedidoDeInstalacao = null;
        if (outcome === 'accepted') mostrarBotoes(false);
        return;
    }
    if (ehIOS) {
        informar('Instalar no iPhone', `
            <ol class="passos-instalar">
                <li>Abra este site no <b>Safari</b>.</li>
                <li>Toque no botão <b>Compartilhar</b> ${icone('compartilhar')} (quadrado com uma seta para cima).</li>
                <li>Role a lista e toque em <b>Adicionar à Tela de Início</b>.</li>
                <li>Toque em <b>Adicionar</b>. O ícone da 2B vai aparecer na tela do celular.</li>
            </ol>`);
        return;
    }
    informar('Instalar o aplicativo', `
        <p>No menu do navegador (os três pontinhos), procure <b>Instalar aplicativo</b> ou <b>Adicionar à tela inicial</b>.</p>`);
}

// ---------- Atualizar o sistema sem fechar e abrir o app ----------
const versaoAoAbrir = navigator.serviceWorker && navigator.serviceWorker.controller ? navigator.serviceWorker.controller.scriptURL : null;

// O que a pessoa digitou e ainda não salvou: campos mexidos à mão que continuam preenchidos na tela
const mexidos = new Set();
let ultimoToque = 0;
document.addEventListener('input', (e) => { if (e.isTrusted && e.target.matches?.('input, textarea, select')) { mexidos.add(e.target); ultimoToque = Date.now(); } }, true);
['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, () => { ultimoToque = Date.now(); }, true));
function ocupado() {
    if (document.querySelector('.janela-dinamica')) return true;                 // janela aberta (confirmação, formulário)
    if (Date.now() - ultimoToque < 60 * 1000) return true;                          // mexeu na tela há menos de 1 minuto
    const a = document.activeElement;
    if (a && a.matches?.('input, textarea, select') && !a.readOnly) return true;   // está com o cursor num campo
    for (const el of mexidos) {
        if (!el.isConnected) { mexidos.delete(el); continue; }
        if (el.type === 'checkbox' || el.type === 'radio' || el.type === 'search' || el.type === 'file') continue;
        if (String(el.value || '').trim() !== '') return true;                       // digitou e ainda não salvou
        mexidos.delete(el);
    }
    return !!document.querySelector('#cargas-rascunhos .carga-editor');             // nota importada esperando lançar
}

// Versão nova publicada: atualiza sozinho assim que a pessoa não estiver no meio de um lançamento
let esperandoAtualizar = false;
export function atualizarQuandoPuder() {
    if (esperandoAtualizar) return;
    esperandoAtualizar = true;
    const tentar = () => {
        if (ocupado()) return setTimeout(tentar, 20 * 1000);
        aviso('Sistema atualizado. Recarregando…');
        setTimeout(() => { if (!ocupado()) location.reload(); else { esperandoAtualizar = false; atualizarQuandoPuder(); } }, 2500);
    };
    tentar();
}

function marcarVersaoNova() {
    document.querySelectorAll('[data-acao="atualizar-sistema"]').forEach(b => {
        b.classList.add('tem-versao-nova');
        b.title = 'Tem versão nova: toque para atualizar';
        const t = b.querySelector('span'); if (t) t.textContent = 'Versão nova';
    });
}

function vigiarVersaoNova(reg) {
    if (!reg) return;
    const conferir = () => reg.update().catch(() => {});
    reg.addEventListener('updatefound', () => {
        const novo = reg.installing;
        if (!novo) return;
        novo.addEventListener('statechange', () => {
            // só avisa se já havia uma versão rodando (primeira instalação não conta)
            if (novo.state === 'activated' && versaoAoAbrir) { marcarVersaoNova(); atualizarQuandoPuder(); }
        });
    });
    setInterval(conferir, 2 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') conferir(); });
}

export async function atualizarSistema() {
    const botoes = document.querySelectorAll('[data-acao="atualizar-sistema"]');
    botoes.forEach(b => { b.disabled = true; b.classList.add('girando'); });
    try {
        if ('serviceWorker' in navigator) {
            const reg = await navigator.serviceWorker.getRegistration();
            if (reg) {
                await reg.update().catch(() => {});
                const novo = reg.installing || reg.waiting;
                if (novo && novo.state !== 'activated') {
                    // espera a versão nova assumir (no máximo 8 segundos)
                    await new Promise(ok => {
                        const fim = setTimeout(ok, 8000);
                        navigator.serviceWorker.addEventListener('controllerchange', () => { clearTimeout(fim); ok(); }, { once: true });
                    });
                }
            }
        }
    } catch (e) { console.warn('Falha ao procurar atualização', e); }
    location.reload();
}
