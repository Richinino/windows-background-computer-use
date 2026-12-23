# Windows Background Computer Use

[English version](README.md)

Služba na Windows notebooku, cez ktorú Claude vidí, čo je na obrazovke, ovláda programy a vie ukázať prstom na miesto, o ktorom hovorí. Beží na notebooku, agenti sa k nej pripájajú z neho aj zo servera cez tailnet.

- **Na pozadí.** Agent kliká a píše priamo do okna, myš ti pri tom neberie.
- **Myš len keď treba.** Agent sa nepýta. Počká, kým 1,5 sekundy nič nerobíš, a pustí ju, len čo sa pohneš.
- **Zastavenie.** `Ctrl+Shift+X` zastaví všetko naraz. Rovnaká skratka ovládanie znova povolí.
- **Kreslenie ti neprekáža.** Zostane, aj keď medzitým pracuješ. Zmažeš ho v ponuke cez **Zmazať kreslenie**.
- **Označenie textu.** Agent vie text v programe naozaj označiť. V okne, v ktorom práve píšeš, najprv počká na pokoj.

## Prvé spustenie

Na notebooku treba Node.js 24 alebo novší. V PowerShelli:

1. Stiahni toto repo (`git clone https://github.com/Richinino/windows-background-computer-use.git`) a v jeho priečinku nainštaluj knižnice:
   ```powershell
   npm ci
   node node_modules\electron\install.js
   ```
   Druhý riadok stiahne Electron, novšie verzie npm to samy nerobia.
2. Z oficiálnych vydaní [trycua/cua](https://github.com/trycua/cua/releases) stiahni Cua Driver **0.84.1**, súbor `cua-driver-rs-0.84.1-windows-x86_64-cli.zip`. Over ho; výsledok musí byť `31780f43beae61b25a8f20d0af99fb7e19c0fcfd016c5ff9d08211d3a161f4a7`:
   ```powershell
   (Get-FileHash .\cua-driver-rs-0.84.1-windows-x86_64-cli.zip).Hash.ToLower()
   ```
3. Rozbaľ zip a všetky súbory z priečinka v ňom skopíruj do `%APPDATA%\Computer Use\driver\`. Inú verziu služba odmietne spustiť.
4. Spusti dvojklikom `src\service\start.cmd`. Pri hodinách sa objaví bodka.

Služba sa nespúšťa sama so štartom Windows. Nepotrebuje práva správcu, a nespúšťaj ju s nimi.

| Bodka | Význam |
|---|---|
| sivá | vypnuté, nič sa nečíta |
| zelená | pozerá: vie, čo je na obrazovke, a agent môže pracovať na pozadí |
| oranžová | agent práve drží myš a klávesnicu |
| červená | ovládanie si zastavil |

## Pripojenie Claude Code

Doplnok pre Claude Code je v priečinku `plugin`, inštaláciu popisuje [plugin/README.sk.md](plugin/README.sk.md). Číta súbor `~/.config/computer-use/client.json` s adresou a tokenom.

**Na notebooku:** klikni na bodku, **Pripojené počítače → Pripojiť tento notebook**. Súbor sa vytvorí sám.

**Na serveri:**

1. Na notebooku raz spusti `tailscale serve --bg --https=7820 http://127.0.0.1:7820`. Služba bude dostupná len v tvojom tailnete. Port `7820` nemeň na 443, 8443 ani 10000: tie vie Tailscale Funnel zverejniť na internete a na 443 už môže byť niečo iné.
2. Príkaz vypíše adresu, napríklad `https://notebook.priklad.ts.net:7820`. V ponuke zvoľ **Otvoriť nastavenia**, doplň ju bez `https://` a potom zvoľ **Načítať nastavenia znova**:
   ```json
   "allowedHosts": ["notebook.priklad.ts.net:7820"]
   ```
3. Zvoľ **Pripojiť iný počítač…**, skopíruj text a na serveri ho ulož do `~/.config/computer-use/client.json`. Potom spusti `chmod 600 ~/.config/computer-use/client.json`.

Sedenie, ktoré už beží a doplnok nemá, môže nástroje volať aj z príkazového riadka: `node tools/cu/cu.mjs tools`.

Token sa ukáže len raz a na notebooku ostane iba jeho odtlačok. Prístup zrušíš v ponuke cez **Zrušiť prístup**, platí to hneď. Sprístupnenie v tailnete vypneš príkazom `tailscale serve --https=7820 off`.

## Vypnutie

- **Vypnúť** v ponuke: služba prestane čokoľvek čítať a motor sa ukončí. Správy v Claude Code pôjdu bez kontextu.
- **Ukončiť** v ponuke: zavrie celú aplikáciu.
- **Zakázané programy** v ponuke: program, ktorý máš práve vpredu, sa odteraz hlási len ako súkromné okno.

Keď beží VALORANT, Fortnite, Rocket League, League of Legends, Minecraft, Vanguard, EasyAntiCheat alebo BattlEye, motor sa sám vypne a zapne sa až po ich skončení. Ďalšie programy pridáš v nastaveniach do `games`.

## Čo z notebooku neodíde

- názvy ostatných kariet, záložky a história prehliadača, názvy ostatných poznámok v Poznámkovom bloku
- heslá v poliach na heslo a časť adresy za otáznikom
- anonymné okná, správcovia hesiel, slovenské a české banky, platobné stránky
- programy, weby a názvy, ktoré pridáš (`privateApps`, `privateDomains`, `privateTitles`)
- obrázok okna, pri ktorom sa nedá určiť, čo v ňom je; z prehliadača ide vždy len plocha stránky

História posledných desiatich minút je iba v pamäti. Záznam **Čo agenti robili** je v `%APPDATA%\Computer Use\actions.log`, bez obrázkov a napísaného textu.

**Čo odíde:** krátky opis obrazovky pri každej správe a všetko, čo si agent z okna prečíta alebo odfotí. Ide to do Claudu a ostáva to v histórii konverzácie.

## Nastavenia

Súbor `%APPDATA%\Computer Use\settings.json`:

| Kľúč | Význam | Predvolené |
|---|---|---|
| `port` | port na tomto počítači | `7820` |
| `allowedHosts` | názvy notebooku v tailnete | prázdne |
| `askBeforeMouse` | pýtať sa pred použitím myši | `false` |
| `privateApps`, `privateDomains`, `privateTitles` | čo má byť súkromné navyše | prázdne |
| `games` | ďalšie programy, pri ktorých sa motor vypne | prázdne |
| `driverPath` | iná cesta k `cua-driver.exe` | `driver\cua-driver.exe` vedľa nastavení |

Port a cesta k motoru platia až po novom spustení, ostatné po **Načítať nastavenia znova**.

## Známe limity

- Služba neovláda zamknutú obrazovku, okná správcu ani hry a neovláda terminály, Orcu, Claude ani editory s terminálom. Tie len číta a môže v nich ukazovať.
- Program podľa cesty služba spustí len z `C:\Program Files`, `C:\Program Files (x86)` a `C:\Windows`. Ostatné nainštalované programy otvára podľa názvu; stiahnutý súbor `.exe` spusti sám.
- V Prieskumníkovi agent myšou len označuje, presúva a posúva. Dvojklik, Enter ani kontextovú ponuku tam nepoužije a súbory otvára cez ich úplnú cestu. Ak máš vo Windows zapnuté otváranie jedným klikom, súbor otvorí aj obyčajný klik.
- Dialógy na otvorenie a uloženie súboru patria programu, ktorý ich ukázal. Tie pravidlá pre Prieskumníka v nich neplatia.
- Dokument môže mať vlastné makrá. Služba ho otvorí v jeho programe a ten rozhodne, či ich spustí.
- Zo stránky v prehliadači sa text aj výsledok skriptu pošle, len keď motor vie, z akej adresy pochádza. Inak agent dostane odmietnutie.
- To, že sa agent pred odoslaním, mazaním alebo platbou opýta, je pokyn pre neho. Služba to nevie v každom programe vynútiť.
- **neoverené** znamená, že krok odišiel, ale jeho účinok nebolo vidieť. Patrí sem aj to, čo bolo v okne už predtým.
- Keď sa ovládanie preruší, časť krokov sa už mohla vykonať. Ďalší agent na to dostane upozornenie.
- Naraz ovláda len jeden agent. Ostatní môžu čítať a kresliť, miesto na ovládanie dostanú po dvoch minútach jeho nečinnosti.
- Keď motor nebeží, z prehliadača je známy len názov programu.
- Banku, ktorá nie je v zozname, služba nepozná. Doplň jej adresu do `privateDomains`.
- Po troch pádoch motora za sebou treba v ponuke zvoliť **Reštartovať motor**.

## Vývoj

`npx tsc --noEmit` a `npx vitest run`. Testy bežia aj na Linuxe, bez Windows a bez motora. Spoločné rozhranie častí je v `src/contract.ts`. Prevzaté časti sú uvedené v `NOTICE`.

Meranie na notebooku: `node src/service/laptop-check.ts CESTA_K_ELECTRON.EXE CESTA_K_CUA-DRIVER.EXE`. Otvorí jedno vlastné okno a vypíše len čísla.
