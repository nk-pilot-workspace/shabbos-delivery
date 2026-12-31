# Shabbos Delivery

Weekly box runs: warehouse pickup, Thursday (or Wednesday) evening delivery, volunteer yes/no, coordinator-arranged replacements. Families are never messaged.

Needs Node 22.13 or later. Run `npm install` once.

## Try it with made-up data
    npm run sample
Open http://127.0.0.1:3000. The sign-in code and sample phone numbers are printed in the terminal.
Use SAMPLE_CODE=yourcode (8+ characters) to choose the code. To share a sample online, set SAMPLE=1 and SAMPLE_CODE and run `npm start`.

## Real use
First start: set ADMIN_PHONE and ADMIN_PASSWORD (12+ characters), then `npm start`.
- Data is one file, data/shabbos.db (set DATA_FILE to move it). The host MUST keep that disk between restarts. A free host without a permanent disk will lose everything.
- It must be served over HTTPS. Run one copy only.
- Download a backup from More, and protect it: it holds private household details.
- Maps and Google directions are off until the coordinator turns them on in Settings.
- Do not enter real households until someone responsible has reviewed hosting, access and backups.

## Each week
This week and next week are created automatically from active families (pauses and every-2/4-week families are respected).
1. Volunteers answer yes or no. The coordinator can record answers for them.
2. The coordinator covers anyone who said no.
3. Volunteers confirm pickup, then mark each stop delivered or report a problem. The run stays open through the end of Friday, New York time.
Addresses are shown to a volunteer only after a yes. Changing the delivery day asks everyone to answer again.

## Not included
No offline use, text messages, photos, automatic route optimizing or password self-reset.
Data from the earlier version does not carry over.

## Test
    npm test
