function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderAuthorizePage(input: {
  clientId: string;
  redirectUri: string;
  redirectHost: string;
  state: string;
  codeChallenge: string;
  csrf: string;
  lockedSlug: string | null;
  loopback: boolean;
  error?: string;
}): string {
  const error = input.error ? `<p class="erro">${esc(input.error)}</p>` : '';
  const slug = input.lockedSlug
    ? `<label>Granja<input name="tenantSlug" value="${esc(input.lockedSlug)}" readonly /></label>`
    : '<label>Granja<input name="tenantSlug" autocomplete="organization" required /></label>';
  const loop = input.loopback
    ? '<p class="aviso">O retorno é neste computador. Confira se foi você quem pediu a conexão.</p>'
    : '';
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Conectar o Claude</title>
  <style>
    body { font-family: sans-serif; background: #f8fafc; color: #0f172a; margin: 0; }
    main { max-width: 28rem; margin: 3rem auto; background: #fff; padding: 1.5rem; border-radius: 12px; }
    label { display: block; font-size: 0.875rem; margin-top: 0.75rem; }
    input { width: 100%; box-sizing: border-box; margin-top: 0.25rem; padding: 0.5rem; }
    button { margin-top: 1rem; background: #0f172a; color: #fff; border: 0; padding: 0.6rem 1rem; border-radius: 8px; }
    .erro { color: #b91c1c; } .aviso { color: #92400e; font-size: 0.875rem; }
  </style>
</head>
<body>
  <main>
    <h1>Conectar o Claude</h1>
    <p>O Claude poderá consultar o que este usuário já vê no painel. Lançamentos, quando existirem, pedem confirmação. Nota fiscal, boleto e exclusão não entram.</p>
    <p>O retorno desta conexão é <strong>${esc(input.redirectHost)}</strong>.</p>
    ${loop}
    ${error}
    <form method="post" action="/oauth/authorize">
      <input type="hidden" name="client_id" value="${esc(input.clientId)}" />
      <input type="hidden" name="redirect_uri" value="${esc(input.redirectUri)}" />
      <input type="hidden" name="state" value="${esc(input.state)}" />
      <input type="hidden" name="code_challenge" value="${esc(input.codeChallenge)}" />
      <input type="hidden" name="csrf" value="${esc(input.csrf)}" />
      ${slug}
      <label>Usuário<input name="username" autocomplete="username" required /></label>
      <label>Senha<input name="password" type="password" autocomplete="current-password" required /></label>
      <button type="submit">Entrar e autorizar</button>
    </form>
  </main>
</body>
</html>`;
}
