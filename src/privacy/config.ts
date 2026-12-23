import type { PrivacyConfig } from '../contract.ts';

/** Apps and titles match whole words without case or accents; a trailing * also accepts word endings. Domains include subdomains. */
export const defaultPrivacy: PrivacyConfig = {
  apps: [
    'nordpass*', 'bitwarden*', '1password*', 'keepass*', 'lastpass*', 'dashlane*', 'protonpass*', 'proton pass*', 'enpass*', 'roboform*',
    'credentialuibroker', 'consent',
    'tatra banka', 'tatrabanka*', 'slsp', 'vub', 'csob*', '365bank*', '365.bank', 'mbank*', 'fio', 'fiobanka*', 'revolut', 'wise',
  ],
  domains: [
    // Slovak and Czech banks
    'tatrabanka.sk', 'slsp.sk', 'vub.sk', 'csob.sk', 'csob.cz', '365.bank', 'mbank.sk', 'mbank.cz', 'mbank.pl', 'fio.sk', 'fio.cz',
    'unicreditbank.sk', 'unicreditbank.cz', 'primabanka.sk', 'postovabanka.sk', 'csas.cz', 'kb.cz', 'rb.cz', 'moneta.cz', 'airbank.cz',
    'raiffeisen.sk', 'bks.sk', 'jtbanka.sk', 'jtbank.cz', 'revolut.com', 'revolut.me', 'wise.com', 'n26.com',
    // payment pages
    'paypal.com', 'checkout.stripe.com', 'pay.stripe.com', 'buy.stripe.com', 'invoice.stripe.com', 'gopay.com', 'gopay.cz', 'comgate.cz', 'besteron.com', 'besteron.sk',
    'trustpay.eu', 'payu.com', 'payu.cz', 'payu.sk', 'barion.com', 'adyen.com', 'klarna.com', 'pay.google.com', 'pay.amazon.com', 'worldpay.com', '24-pay.eu',
    // password managers
    'nordpass.com', 'nordaccount.com', 'vault.bitwarden.com', 'vault.bitwarden.eu', '1password.com', '1password.eu', 'lastpass.com', 'app.dashlane.com', 'pass.proton.me', 'passwords.google.com',
  ],
  titles: [
    'inprivate', 'incognito', 'inkognito', 'private browsing', 'sukromne prehliadanie', 'sukromne okno', 'anonymni prohlizeni', 'anonymni okno', 'anonymne okno',
    'secret mode', 'tajny rezim',
    'tatra bank*', 'slovensk* sporiteln*', 'vub bank*', 'csob*', '365.bank', 'mbank*', 'fio bank*', 'revolut', 'internet banking', 'internetbanking*',
    'nordpass', 'bitwarden', '1password', 'keepass*', 'lastpass', 'dashlane', 'proton pass',
  ],
};
/** Address segments of a shop's payment step. Not applied to addresses on this computer, so own apps can be tested. */
export const paymentSegments = new Set(['checkout', 'payment', 'platba', 'pokladna', 'pokladnica']);
