// Conector do Claude (MCP): o administrador cria aqui o login somente leitura que o servidor do conector usa.
// Cada vez que cria de novo, sai um login novo (claude.N@...) e o antigo para de funcionar.
import { db, ref, get, update, serverTimestamp, criarLogin, CAMINHO } from "./firebase.js";
import { configPostos, DOMINIO_LOGIN } from "./config.js";
import { estado, chavePerfil, registrarLog } from "./dados.js";
import { $, esc, aviso, comEspera, confirmar } from "./util.js";

const NO = 'postos_2b_conector';
const emailDa = (v) => `claude.${v}@${DOMINIO_LOGIN}`;
let atual = null, iniciado = false;

function senhaForte() {
    const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    const n = crypto.getRandomValues(new Uint32Array(24));
    return Array.from(n, x => a[x % a.length]).join('');
}

async function carregar() {
    try { atual = (await get(ref(db, NO))).val(); } catch (e) { atual = null; }
    $('conector-resumo').textContent = atual?.versao ? 'Criado' : 'Não criado';
    $('conector-situacao').innerHTML = atual?.versao
        ? `<p>Login do conector: <b>${esc(emailDa(atual.versao))}</b> · criado em ${new Date(Number(atual.criadoEm)).toLocaleString('pt-BR')} por ${esc(atual.criadoPor || '')}.</p><p class="dica">Se a senha se perder ou vazar, crie de novo: o login antigo para de funcionar na hora e você coloca a senha nova no servidor.</p>`
        : '<p class="dica">Ainda não foi criado.</p>';
    $('conector-criar').innerHTML = atual?.versao ? 'Criar de novo (senha nova)' : 'Criar acesso do conector';
}

export function iniciarConector() {
    $('secao-conector').classList.remove('oculto');
    if (iniciado) return carregar();
    iniciado = true;
    $('conector-criar').onclick = async (e) => {
        if (atual?.versao && !await confirmar('Criar de novo', 'O login atual do conector para de funcionar. Você vai precisar colocar a senha nova no servidor.', 'Criar de novo', true)) return;
        await comEspera(e.currentTarget, async () => {
            try {
                const versao = Number(atual?.versao || 0) + 1, email = emailDa(versao), senha = senhaForte();
                await criarLogin(email, senha);
                const m = {
                    [`${CAMINHO.perfis}/${chavePerfil(email)}`]: { papel: 'gestor', nome: 'CLAUDE (SOMENTE LEITURA)', conector: true, postos: Object.fromEntries(Object.keys(configPostos).map(p => [p, true])) },
                    [NO]: { versao, criadoEm: serverTimestamp(), criadoPor: estado.perfil.nome }
                };
                if (atual?.versao) m[`${CAMINHO.perfis}/${chavePerfil(emailDa(atual.versao))}`] = null;
                await update(ref(db), m);
                registrarLog('conector', `Criou o acesso do conector do Claude (${email})`);
                await carregar();
                mostrarSenha(email, senha);
            } catch (err) { console.error(err); aviso('Não foi possível criar: ' + (err.code || err.message), 'erro'); }
        });
    };
    return carregar();
}

function mostrarSenha(email, senha) {
    const texto = `Login: ${email}\nSenha: ${senha}`;
    const fundo = document.createElement('div');
    fundo.className = 'janela-fundo';
    fundo.innerHTML = `<div class="janela janela-pequena" role="dialog" aria-modal="true">
        <div class="janela-topo"><div><p class="saudacao-dia">Conector do Claude</p><h2>Acesso criado</h2></div></div>
        <p class="dica">Copie agora: a senha <b>não aparece de novo</b>. Ela vai no instalador do conector no servidor.</p>
        <pre class="acesso-texto">${esc(texto)}</pre>
        <div class="acoes"><button type="button" class="botao botao-claro" data-r="copiar">Copiar</button><button type="button" class="botao botao-primario" data-r="fechar">Já copiei</button></div></div>`;
    document.body.appendChild(fundo);
    fundo.addEventListener('click', async (e) => {
        if (e.target.closest('[data-r="fechar"]')) fundo.remove();
        if (e.target.closest('[data-r="copiar"]')) { try { await navigator.clipboard.writeText(texto); aviso('Copiado!'); } catch (x) { aviso('Selecione o texto e copie.', 'erro'); } }
    });
}
