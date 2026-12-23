# Plugin computer-use pre Claude Code

Pridáva do Claude Code tri veci:

1. **Kontext obrazovky** k správam, ktoré píšeš (najviac 600 znakov). Keď notebook spí alebo je služba vypnutá, správa odíde bez neho a bez chyby, zdrží sa najviac o pol sekundy.
2. **Nástroje** služby na notebooku (MCP server `laptop`).
3. **Návod** (skill), ako s nimi pracovať.

Potrebuje Node 24 alebo novší (príkaz `node` musí byť dostupný). Iné závislosti nemá.

## Nastavenie

Vytvor súbor `~/.config/computer-use/client.json`, na Windows `%USERPROFILE%\.config\computer-use\client.json` (kódovanie UTF-8):

```json
{ "url": "http://127.0.0.1:7820", "token": "SEM_TOKEN_ZO_SLUZBY" }
```

- Na notebooku nechaj `url` tak, ako je. Na inom počítači zadaj adresu, pod ktorou je služba dostupná v tailnete.
- Na Linuxe: `chmod 600 ~/.config/computer-use/client.json`.
- Token neposielaj do chatu a nedávaj ho do gitu.
- Premenné `COMPUTER_USE_URL` a `COMPUTER_USE_TOKEN` majú prednosť pred súborom.

## Inštalácia

Na jedno spustenie:

```
claude --plugin-dir /cesta/k/repu/plugin
```

Natrvalo:

```
claude plugin marketplace add /cesta/k/repu/plugin
claude plugin install computer-use@computer-use-local
```

Kontext sa pridáva v každom projekte, kde je plugin zapnutý, a **ostáva v histórii konverzácie** na tom počítači.
Pridá sa len k správe, ktorú napíšeš sám (v termináli, v Orce, v aplikácii Claude až od druhej správy), nie k správam od agentov, v pracovných (worker) sedeniach, pri naplánovaných behoch, systémových oznámeniach, `claude -p` ani vtedy, keď sa pôvod správy nedá určiť.
Pravidelné automatizácie Orcy a chaty, ktoré za teba otvorí agent obyčajným textom, sa však od tvojich rozoznať nedajú.

Ak ho chceš pri každej správe, pridaj do `client.json` `"contextAlways": true`, alebo pre jedno spustenie nastav `COMPUTER_USE_CONTEXT_ALWAYS=1`.
V projekte, kde ho nechceš, ho vypni v `.claude/settings.local.json`:

```json
{ "enabledPlugins": { "computer-use@computer-use-local": false } }
```
