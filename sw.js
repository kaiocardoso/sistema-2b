// Service worker: permite instalar o app e abre a tela mesmo com internet ruim.
// Sempre busca a versão mais nova na internet; a cópia guardada só é usada sem conexão.
// Os dados do banco (Firebase) nunca são guardados aqui.

const VERSAO = '2026-12-23-v101';
const PREFIXO = 'postos2b:' + new URL(self.registration.scope).pathname + ':';
const CACHE = PREFIXO + VERSAO;

const ARQUIVOS = [
    './', './index.html', './manifest.webmanifest', './css/estilo.css',
    './js/app.js', './js/config.js', './js/firebase.js', './js/dados.js', './js/util.js', './js/icones.js',
    './js/secoes.js', './js/cards.js', './js/caixa.js', './js/gerente.js', './js/gestor.js',
    './js/emprestimos.js', './js/historico.js', './js/instalar.js', './js/log.js', './js/vendas.js', './js/historico-posto.js', './js/historico-estoque.js', './js/relatorio.js', './js/afericoes.js', './js/manutencao.js', './js/cargas.js', './js/xml-cargas.js', './js/evolucao.js', './js/ajuste.js', './js/fechamentos-adm.js', './js/treino.js', './js/evolucao-mensal.js', './js/treino-dados.js', './js/treino-adm.js', './js/vendor/firebase-10.8.0.js', './js/conector.js', './js/compras.js',
    './img/logo-2b.png', './img/icone-192.png', './img/favicon-48.png'
];

self.addEventListener('install', (e) => {
    e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
    e.waitUntil(
        caches.keys()
            .then(chaves => Promise.all(chaves.filter(k => k.startsWith(PREFIXO) && k !== CACHE && k !== PREFIXO + 'firebase').map(k => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (e) => {
    const req = e.request;
    if (req.method !== 'GET') return;
    // biblioteca do Firebase (endereço com versão, nunca muda): usa a cópia guardada e só baixa se não tiver
    if (req.url.startsWith('https://www.gstatic.com/firebasejs/')) {
        e.respondWith(caches.open(PREFIXO + 'firebase').then(c => c.match(req.url).then(r => r || fetch(req.url).then(res => { if (res.ok) c.put(req.url, res.clone()); return res; }))));
        return;
    }
    if (new URL(req.url).origin !== self.location.origin) return;
    // sempre confere com o servidor se há versão nova (não usa cópia velha do navegador)
    e.respondWith(
        fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' })
            .then(res => {
                if (res.ok) { const copia = res.clone(); caches.open(CACHE).then(c => c.put(req, copia)); }
                return res;
            })
            .catch(() => caches.match(req).then(r => r || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error())))
    );
});
