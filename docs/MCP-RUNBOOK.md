# Conector MCP — operação

O deploy no VPS continua sendo só `cd /var/www/gestorgranja && bash atgranja.sh`. Este arquivo não substitui esse comando.

## Um processo da API

`McpRateLimit` e `RefreshReplay` guardam os contadores na memória do processo. Não há Redis nesses dois mapas.

O app `gestorgranja-api` em `ecosystem.config.cjs` fica com `exec_mode: 'fork'` e `instances: 1`. Não passar a API para `cluster` nem subir mais de uma instância enquanto esses contadores forem locais: cada processo teria o seu limite e a sua janela de refresh.

Se a API for escalada, os contadores do limite de taxa e da janela de repetição do refresh passam para o Redis antes de existir um segundo processo.
