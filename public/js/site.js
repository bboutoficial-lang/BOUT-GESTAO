// Página pública: links antigos do app (/#convite, /#inicio, retornos de integrações) seguem para /entrar.
if (location.hash && location.hash.length > 1) location.replace('/entrar' + location.hash);
