# Testing against the LHDN sandbox

The public demo uses a simulator. The same code can talk to LHDN's own test system, where nothing counts for tax.
It needs a sandbox client ID and secret, which LHDN gives to a taxpayer.

1. Register on the **preprod** site, `preprod-mytax.hasil.gov.my`. A production login does not work here.
2. In the preprod MyInvois portal, register an ERP system. It shows a client ID and two secrets.
3. Put them in `~/.config/kirim/lhdn-sandbox.json`, then `chmod 600` it:

```json
{
  "clientId": "",
  "clientSecret": "",
  "supplier": {
    "name": "", "tin": "", "idType": "NRIC", "idValue": "", "phone": "+60",
    "address": { "line": "", "city": "", "postcode": "", "state": "" },
    "msic": "00000", "activity": "NOT APPLICABLE"
  }
}
```

4. Run `npm run lhdn:check`. It sends one RM 1.00 invoice to yourself, finds it by its number, waits for the result and cancels it.

Documents are version 1.0, which carries no digital signature. Version 1.1 needs a certificate from a Malaysian certificate authority.
